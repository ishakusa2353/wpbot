'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — Common media storage, tmpfs shield &
 * zero-OOM resource governor (Media v4.0 §1).
 *
 * Every media/APK download in the bot must go through this module first:
 *  - tmpfs (RAM-disk) shield: big files are NEVER written to a tmpfs dir.
 *  - 2.5x free-disk gate: freeDiskBytes >= fileSize * 2.5 + 200MB
 *    (Baileys creates a second temp file while encrypting the upload).
 *  - Live RSS watchdog: downloads/uploads > 50MB are watched every 1s;
 *    RSS past 75% of the container limit aborts the stream cleanly.
 *  - Concurrency mutex: max 1 big APK (>100MB) + max 2 video/audio jobs;
 *    extra requests wait in a FIFO queue (120s max wait).
 *  - Orphan sweeper: boot sweep + 15-min interval deletes temp files older
 *    than 30 min.
 *  - 200MB disk LRU audio cache under the media dir.
 *
 * Pure Node (fs/os/crypto) — no new dependencies. All functions are
 * defensive: any probe failure degrades to a safe default, never a crash.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const TMPFS_MAGIC = 0x1021994; // Linux tmpfs statfs type
const DISK_HEADROOM_BYTES = 200 * 1024 * 1024; // 200MB
const DISK_MULTIPLIER = 2.5;
const ORPHAN_MAX_AGE_MS = 30 * 60 * 1000; // 30 min
const ORPHAN_SWEEP_INTERVAL_MS = 15 * 60 * 1000; // 15 min
// v8.0 U1 (§1.1, D3 — approved) — 10 মিনিটের কম বয়সী অ্যাক্টিভ
// ফাইল কখনো মোছা যাবে না (maxAge যাই হোক)। বয়স-ভিত্তিক সুইপার
// অ্যাক্টিভ ডাউনলোড চিনতে পারে না — লেখা চলমান ফাইলের mtime
// আপডেট হতেই থাকে, তাই mtime-গার্ডই অ্যাক্টিভ-ফাইল গার্ড।
const ACTIVE_MIN_AGE_MS = 10 * 60 * 1000; // 10 min
const RSS_WATCH_INTERVAL_MS = 1000; // 1s
const RSS_LIMIT_FRACTION = 0.75; // 75% of container limit
const BIG_JOB_BYTES = 50 * 1024 * 1024; // >50MB gets the RSS watchdog
const QUEUE_MAX_WAIT_MS = 120 * 1000; // 120s
const CACHE_MAX_BYTES = 200 * 1024 * 1024; // 200MB disk LRU cache
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // v5.0 §2 — entries expire after 24h
const CACHE_INDEX_NAME = 'cache-index.json';
// v8.0 U16 A2.4 — APK cache on DISK (Prime's requirement): SEPARATE cap
// (one PUBG is 1.48 GB; 4 GB holds ~2 giant + several small) + 7-day TTL.
// It shares the media cache's directory + index (scope 'apk:…'), but has
// its OWN cap/TTL — the media prune never evicts APK entries (below).
// Railway's disk is EPHEMERAL — every redeploy wipes the cache (cold
// after a redeploy, stated honestly; Railway Volume is an OPEN DECISION).
const APK_CACHE_MAX_BYTES = 4 * 1024 * 1024 * 1024; // 4GB
const APK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const APK_CACHE_SCOPE_PREFIX = 'apk:';
// v8.0 U16 A2.5 — send-phase disk gate: Baileys creates a second temp
// file while encrypting the upload (~1× the file), so a giant send
// needs 1× free (not the download's 2.5× — the file already exists).
const SEND_DISK_MULTIPLIER = 1;

let cachedMediaDir = null;
let cachedContainerLimit = null;
let sweeperTimer = null;

// v8.0 U1 (§1.1, D3 — approved) — in-use মার্কার: 10 মিনিট পেরিয়ে
// গেলেও যে ফাইল এখনো কোনো জবের হাতে আছে (লেখা থেমে গেছে কিন্তু
// জব চলছে — যেমন মার্জ-ফেজের `.part`), সুইপার সেটা ছোঁবে না।
// mark/unmark জবের জীবনচক্রে বসে; ভুলে গেলে সেটে থেকে যায় বলে
// unmark সবসময় finally-তে করতে হয়।
const inUseFiles = new Set();

/** Mark `filePath` in-use (sweeper-proof until unmarked). Never throws. */
function markFileInUse(filePath) {
    try {
        const p = String(filePath || '').trim();
        if (p) inUseFiles.add(path.resolve(p));
    } catch {}
}

/** Unmark `filePath` (sweeper may delete it again once old enough). Never throws. */
function unmarkFileInUse(filePath) {
    try {
        const p = String(filePath || '').trim();
        if (p) inUseFiles.delete(path.resolve(p));
    } catch {}
}

/** True when `filePath` is currently marked in-use. Never throws. */
function isFileInUse(filePath) {
    try {
        const p = String(filePath || '').trim();
        return Boolean(p) && inUseFiles.has(path.resolve(p));
    } catch {
        return false;
    }
}

/**
 * True when a file is ACTIVE and must never be swept: in-use-marked,
 * or younger than ACTIVE_MIN_AGE_MS (10 min). Pure apart from the
 * marker set — `nowMs` is injectable for tests.
 */
function isFileActive(filePath, mtimeMs, nowMs = Date.now()) {
    if (isFileInUse(filePath)) return true;
    return (Number(nowMs) - Number(mtimeMs || 0)) < ACTIVE_MIN_AGE_MS;
}

// ---------------------------------------------------------------------------
// tmpfs detection + media dir resolution
// ---------------------------------------------------------------------------

/** True when `dir` lives on a tmpfs (RAM-disk) mount. Never throws. */
function isTmpfs(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return false;
        const st = fs.statfsSync(dir);
        if (st && typeof st.type === 'number') return st.type === TMPFS_MAGIC;
    } catch {}
    try {
        // Fallback: /proc/mounts (Linux only).
        const mounts = fs.readFileSync('/proc/mounts', 'utf8');
        const target = path.resolve(dir);
        let best = null;
        for (const line of mounts.split('\n')) {
            const parts = line.split(/\s+/);
            if (parts.length < 3) continue;
            const mountPoint = parts[1].replace(/\\040/g, ' ');
            if (target === mountPoint || target.startsWith(mountPoint + '/')) {
                if (!best || mountPoint.length > best.mountPoint.length) {
                    best = { mountPoint, fstype: parts[2] };
                }
            }
        }
        return Boolean(best && best.fstype === 'tmpfs');
    } catch {}
    return false;
}

/** Free bytes on the filesystem holding `dir`. -1 when unknown. */
function getFreeDiskBytes(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return -1;
        const st = fs.statfsSync(dir);
        const bavail = Number(st.bavail);
        const bsize = Number(st.bsize);
        if (!Number.isFinite(bavail) || !Number.isFinite(bsize)) return -1;
        return bavail * bsize;
    } catch {
        return -1;
    }
}

/**
 * Resolve the media temp dir, honouring the directive's priority:
 * MEDIA_TMP_DIR -> DATA_DIR/media_tmp -> /var/tmp -> /tmp (only if not tmpfs).
 * The chosen dir is created (recursive) and cached for the process life.
 * A dir that does not exist yet is treated as usable (mkdir will create it).
 */
function resolveMediaDir() {
    if (cachedMediaDir) return cachedMediaDir;
    const candidates = [];
    if (process.env.MEDIA_TMP_DIR) candidates.push(process.env.MEDIA_TMP_DIR);
    if (process.env.DATA_DIR) candidates.push(path.join(process.env.DATA_DIR, 'media_tmp'));
    candidates.push('/var/tmp');
    candidates.push('/tmp');
    let fallback = '/tmp';
    for (const dir of candidates) {
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch {
            continue; // cannot create/use — try the next candidate
        }
        if (dir === '/tmp' && isTmpfs(dir)) {
            fallback = dir; // last resort only
            continue;
        }
        if (isTmpfs(dir)) continue; // never write big files to tmpfs
        cachedMediaDir = dir;
        return dir;
    }
    cachedMediaDir = fallback;
    return fallback;
}

/** For tests only: forget the cached dir so a new env is honoured. */
function _resetMediaDirCache() {
    cachedMediaDir = null;
}

// ---------------------------------------------------------------------------
// Container memory limit + RSS
// ---------------------------------------------------------------------------

/** Container memory limit in bytes (cgroup v2/v1, else os.totalmem()). */
function getContainerLimitBytes() {
    if (cachedContainerLimit) return cachedContainerLimit;
    let limit = 0;
    try {
        const v2 = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
        if (v2 && v2 !== 'max') limit = Number(v2);
    } catch {}
    if (!limit) {
        try {
            const v1 = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim();
            if (v1) limit = Number(v1);
        } catch {}
    }
    if (!limit || !Number.isFinite(limit) || limit <= 0) limit = os.totalmem();
    // Sanity: a cgroup "unlimited" sentinel is astronomically large.
    if (limit > 64 * 1024 * 1024 * 1024) limit = os.totalmem();
    cachedContainerLimit = limit;
    return limit;
}

/** Current process RSS in bytes. */
function getRssBytes() {
    return process.memoryUsage().rss;
}

/**
 * v8.0 U16 A2.2 — memory backpressure (the RSS-watchdog pattern, as a
 * sync probe): { pressured, rss, limit, threshold, fraction }. A heavy
 * job starts only when pressured === false; when true it waits with a
 * position message instead of starting. Never throws (unknown → false).
 */
function memoryPressure() {
    try {
        const limit = getContainerLimitBytes();
        const rss = getRssBytes();
        const threshold = Math.floor(limit * RSS_LIMIT_FRACTION);
        return { pressured: rss > threshold, rss, limit, threshold, fraction: RSS_LIMIT_FRACTION };
    } catch {
        return { pressured: false, rss: 0, limit: 0, threshold: 0, fraction: RSS_LIMIT_FRACTION };
    }
}

// ---------------------------------------------------------------------------
// 2.5x free-disk gate
// ---------------------------------------------------------------------------

/**
 * Check the 2.5x gate for a download of `sizeBytes` into `dir`
 * (default: the resolved media dir). Returns
 * { ok, freeBytes, requiredBytes, dir }.
 * Unknown size (<= 0) passes the gate (live accounting aborts mid-stream).
 * Unknown free space fails CLOSED only when a size is known — the caller
 * then falls back to the link card instead of risking the disk.
 * v8.0 U16 A2.5 — `multiplier` is injectable: the SEND gate (1×, the
 * encrypted temp copy) reuses this check with multiplier 1.
 */
function checkDiskFor(sizeBytes, dir, multiplier = DISK_MULTIPLIER) {
    const d = dir || resolveMediaDir();
    const size = Number(sizeBytes) || 0;
    const free = getFreeDiskBytes(d);
    const mult = Number.isFinite(Number(multiplier)) && Number(multiplier) > 0 ? Number(multiplier) : DISK_MULTIPLIER;
    const required = size > 0 ? Math.ceil(size * mult) + DISK_HEADROOM_BYTES : 0;
    if (size <= 0) return { ok: true, freeBytes: free, requiredBytes: 0, dir: d };
    if (free < 0) return { ok: false, freeBytes: free, requiredBytes: required, dir: d };
    return { ok: free >= required, freeBytes: free, requiredBytes: required, dir: d };
}

/**
 * v8.0 U16 A2.5 — send-phase disk gate: the file already exists on disk,
 * Baileys needs ~1× more for the encrypted temp copy while uploading.
 * Call before a giant send (> 500 MB); on !ok the caller sends an honest
 * "disk full" message instead of starting an upload that dies mid-way.
 */
function checkDiskForSend(sizeBytes, dir) {
    return checkDiskFor(sizeBytes, dir, SEND_DISK_MULTIPLIER);
}

// ---------------------------------------------------------------------------
// RSS watchdog
// ---------------------------------------------------------------------------

/**
 * Watch RSS every 1s while a big job runs. When RSS exceeds
 * `fraction` (default 0.75) of the container limit, `onBreach(rss, limit)`
 * fires ONCE and the watcher stops. Returns a `stop()` function.
 * The caller aborts its stream (AbortController) inside onBreach.
 */
function startRssWatchdog(onBreach, { fraction = RSS_LIMIT_FRACTION, intervalMs = RSS_WATCH_INTERVAL_MS } = {}) {
    const limit = getContainerLimitBytes();
    const threshold = Math.floor(limit * fraction);
    let fired = false;
    const timer = setInterval(() => {
        let rss = 0;
        try { rss = getRssBytes(); } catch { return; }
        if (rss > threshold && !fired) {
            fired = true;
            clearInterval(timer);
            try { onBreach(rss, limit); } catch {}
        }
    }, intervalMs);
    if (timer.unref) timer.unref();
    return () => clearInterval(timer);
}

// ---------------------------------------------------------------------------
// Concurrency mutex (FIFO queue)
// ---------------------------------------------------------------------------

const SLOT_LIMITS = Object.freeze({
    // v8.0 U16 A2.2 — apk 1→2, media 2→3 (env-overridable, same pattern
    // as the settings.js queue block; Prime's 10–12 concurrent commands
    // need more than one giant APK downloading at once).
    apk: Math.max(1, Number(process.env.APK_SLOT_LIMIT) || 2),
    media: Math.max(1, Number(process.env.MEDIA_SLOT_LIMIT) || 3),
});
const slotState = {
    apk: { active: 0, queue: [] },
    media: { active: 0, queue: [] },
};

function _pump(kind) {
    const st = slotState[kind];
    if (!st) return;
    while (st.active < SLOT_LIMITS[kind] && st.queue.length) {
        const waiter = st.queue.shift();
        clearTimeout(waiter.timer);
        st.active += 1;
        let released = false;
        waiter.resolve(() => {
            if (released) return;
            released = true;
            st.active = Math.max(0, st.active - 1);
            _pump(kind);
        });
    }
}

/**
 * Acquire a slot of `kind` ('apk' | 'media'). Resolves with a `release()`
 * function when a slot is free. Rejects with QUEUE_TIMEOUT after 120s.
 */
function acquireSlot(kind) {
    const k = SLOT_LIMITS[kind] ? kind : 'media';
    const st = slotState[k];
    return new Promise((resolve, reject) => {
        const waiter = { resolve, reject, timer: null };
        waiter.timer = setTimeout(() => {
            const idx = st.queue.indexOf(waiter);
            if (idx >= 0) st.queue.splice(idx, 1);
            const err = new Error('media queue timeout (120s)');
            err.code = 'QUEUE_TIMEOUT';
            reject(err);
        }, QUEUE_MAX_WAIT_MS);
        if (waiter.timer.unref) waiter.timer.unref();
        st.queue.push(waiter);
        _pump(k);
    });
}

/** Test/observability helper: current slot usage. */
function slotUsage() {
    return {
        apk: { active: slotState.apk.active, queued: slotState.apk.queue.length },
        media: { active: slotState.media.active, queued: slotState.media.queue.length },
    };
}

// ---------------------------------------------------------------------------
// Orphan sweeper
// ---------------------------------------------------------------------------

/**
 * Delete files older than `maxAgeMs` (default 30 min) directly under `dir`
 * (non-recursive, temp files only). Returns { deleted, kept, dir }.
 * Never throws.
 */
function sweepOrphans(dir, maxAgeMs = ORPHAN_MAX_AGE_MS) {
    const d = dir || resolveMediaDir();
    const out = { deleted: 0, kept: 0, dir: d };
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return out; }
    const now = Date.now();
    for (const entry of entries) {
        if (!entry.isFile()) { out.kept += 1; continue; }
        // The cache index + token files are managed by their owners, not here.
        if (entry.name === CACHE_INDEX_NAME) { out.kept += 1; continue; }
        const full = path.join(d, entry.name);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch { continue; }
        // v8.0 U1 (§1.1, D3) — অ্যাক্টিভ ফাইল (<10 মিনিট বা
        // in-use-মার্কড) কখনো মোছা যাবে না, maxAge যাই হোক।
        if (isFileActive(full, mtime, now)) { out.kept += 1; continue; }
        if (now - mtime > maxAgeMs) {
            try { fs.unlinkSync(full); out.deleted += 1; } catch { out.kept += 1; }
        } else {
            out.kept += 1;
        }
    }
    return out;
}

/**
 * v8.0 U1 (§1.1, D3 — approved) — os.tmpdir() (/app/temp — yt-dlp
 * আসলে এখানেই লেখে) সুইপ: শুধু বটের নিজের টেম্প ফাইল (`maya-`
 * প্রিফিক্স বা `.part`) — /tmp-এর অন্য ফাইল ছোঁয়া হয় না।
 * একই বয়স + অ্যাক্টিভ গার্ড (10 মিনিট / in-use)। Never throws.
 * Returns { deleted, kept, dir }.
 */
function isTempSweepCandidate(name) {
    const n = String(name || '');
    return n.startsWith('maya-') || /\.part/i.test(n);
}

function sweepTempDir(maxAgeMs = ORPHAN_MAX_AGE_MS) {
    const d = os.tmpdir();
    const out = { deleted: 0, kept: 0, dir: d };
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return out; }
    const now = Date.now();
    for (const entry of entries) {
        if (!entry.isFile()) { out.kept += 1; continue; }
        if (!isTempSweepCandidate(entry.name)) { out.kept += 1; continue; }
        const full = path.join(d, entry.name);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch { continue; }
        if (isFileActive(full, mtime, now)) { out.kept += 1; continue; }
        if (now - mtime > maxAgeMs) {
            try { fs.unlinkSync(full); out.deleted += 1; } catch { out.kept += 1; }
        } else {
            out.kept += 1;
        }
    }
    return out;
}

/** Boot sweep + 15-min interval. Safe to call twice (single timer). */
function startOrphanSweeper({ dir, intervalMs = ORPHAN_SWEEP_INTERVAL_MS, maxAgeMs = ORPHAN_MAX_AGE_MS } = {}) {
    const d = dir || resolveMediaDir();
    sweepOrphans(d, maxAgeMs); // boot sweep
    sweepTempDir(maxAgeMs); // v8.0 U1 (§1.1, D3) — /app/temp-ও বুটে সুইপ
    if (sweeperTimer) return sweeperTimer;
    sweeperTimer = setInterval(() => { sweepOrphans(d, maxAgeMs); sweepTempDir(maxAgeMs); }, intervalMs);
    if (sweeperTimer.unref) sweeperTimer.unref();
    return sweeperTimer;
}

// ---------------------------------------------------------------------------
// 200MB disk LRU audio cache (under the media dir)
// ---------------------------------------------------------------------------

function cacheDir() {
    const dir = path.join(resolveMediaDir(), 'cache');
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    return dir;
}

function cacheIndexPath() {
    return path.join(cacheDir(), CACHE_INDEX_NAME);
}

function readCacheIndex() {
    try {
        const raw = JSON.parse(fs.readFileSync(cacheIndexPath(), 'utf8'));
        if (raw && typeof raw === 'object' && Array.isArray(raw.entries)) return raw;
    } catch {}
    return { entries: [] };
}

function writeCacheIndex(index) {
    try {
        const tmp = `${cacheIndexPath()}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(index), 'utf8');
        fs.renameSync(tmp, cacheIndexPath());
    } catch {}
}

function cacheKeyFor(parts) {
    return crypto.createHash('sha1').update(String(parts)).digest('hex');
}

/**
 * Look up a cached file. Returns { filePath, sizeBytes, mime, createdAt,
 * probedHeight, probedWidth, scope } or null. Media v5.0 §2 — TTL:
 * entries older than CACHE_TTL_MS (24h) are stale: the file + index
 * entry are deleted and null is returned, so a stale song/video is
 * re-fetched instead of served forever.
 * v7.5 U3 (§2) — probedHeight/probedWidth/scope ride along when the
 * entry stored them (video entries do; pre-U3 entries have none and
 * read back as null — the boot purge removes those).
 */
function cacheGet(key) {
    const index = readCacheIndex();
    const entry = index.entries.find((e) => e.key === key);
    if (!entry) return null;
    const full = path.join(cacheDir(), entry.file);
    let size = 0;
    try { size = fs.statSync(full).size; } catch { return null; }
    const createdAt = Number(entry.createdAt) || Number(entry.lastUsed) || 0;
    if (createdAt && (Date.now() - createdAt) > CACHE_TTL_MS) {
        // Stale — drop file + entry (never serve a day-old cache entry).
        try { fs.unlinkSync(full); } catch {}
        index.entries = index.entries.filter((e) => e.key !== key);
        writeCacheIndex(index);
        return null;
    }
    // Touch for LRU.
    entry.lastUsed = Date.now();
    writeCacheIndex(index);
    return {
        filePath: full, sizeBytes: size, mime: entry.mime || null, createdAt,
        probedHeight: Number(entry.probedHeight) || null,
        probedWidth: Number(entry.probedWidth) || null,
        scope: typeof entry.scope === 'string' ? entry.scope : null,
    };
}

/**
 * Store `srcPath` in the cache under `key` (copy). Prunes LRU entries
 * until total <= 200MB. `meta.mime` is stored with the entry (v5.0 §2 —
 * cache hits return the REAL mime, never a hardcoded 'audio/mpeg').
 * v7.5 U3 (§2) — `meta.scope` is the RAW contract key
 * (`<videoId>:<height>p:video` for video, `'audio'` for audio) and
 * `meta.probedHeight`/`meta.probedWidth` are the ffprobe truth stored
 * at put time, so a cache hit never has to trust the request.
 * Returns { filePath, sizeBytes } or null on failure.
 */
function cachePut(key, srcPath, meta = {}) {
    let size = 0;
    try { size = fs.statSync(srcPath).size; } catch { return null; }
    if (size <= 0 || size > CACHE_MAX_BYTES) return null;
    const dir = cacheDir();
    const dest = path.join(dir, `${key}.bin`);
    try { fs.copyFileSync(srcPath, dest); } catch { return null; }
    const index = readCacheIndex();
    index.entries = index.entries.filter((e) => e.key !== key);
    index.entries.push({
        key, file: `${key}.bin`, sizeBytes: size, lastUsed: Date.now(),
        createdAt: Date.now(),
        mime: typeof meta.mime === 'string' && meta.mime ? meta.mime : null,
        probedHeight: Number(meta.probedHeight) > 0 ? Math.floor(Number(meta.probedHeight)) : null,
        probedWidth: Number(meta.probedWidth) > 0 ? Math.floor(Number(meta.probedWidth)) : null,
        scope: typeof meta.scope === 'string' && meta.scope ? meta.scope : null,
    });
    // Prune oldest-first until under the cap.
    // v8.0 U16 A2.4 — the APK cache (4 GB, scope 'apk:…') shares this
    // index but has its OWN cap: the media prune counts/prunes MEDIA
    // entries only, never APK entries (a media put must not evict a
    // cached PUBG to get under 200 MB).
    const mediaEntries = index.entries
        .filter((e) => !(typeof e.scope === 'string' && e.scope.startsWith(APK_CACHE_SCOPE_PREFIX)))
        .sort((a, b) => (a.lastUsed || 0) - (b.lastUsed || 0));
    let total = mediaEntries.reduce((s, e) => s + (Number(e.sizeBytes) || 0), 0);
    while (total > CACHE_MAX_BYTES && mediaEntries.length) {
        const victim = mediaEntries.shift();
        total -= Number(victim.sizeBytes) || 0;
        index.entries = index.entries.filter((e) => e !== victim);
        try { fs.unlinkSync(path.join(dir, victim.file)); } catch {}
    }
    writeCacheIndex(index);
    return { filePath: dest, sizeBytes: size };
}

/**
 * v7.5 U3 (§2) — boot purge of old un-scoped cache files.
 * The index stores only the sha1 of the raw key, so a pre-U3 entry
 * cannot be told apart from a scoped one by its hash — instead every
 * entry written since U3 carries a `scope` field (the raw contract
 * key for video, `'audio'` for audio). Entries WITHOUT a scope are
 * pre-U3: their file + index row are deleted. Orphan `.bin` files
 * with no index row are deleted too. Runs once at boot (main.js);
 * a cache is a cache — worst case one cold re-download per video.
 * Never throws. Returns { purgedEntries, purgedFiles, kept }.
 */
function purgeUnscopedCache({ dir = null } = {}) {
    const out = { purgedEntries: 0, purgedFiles: 0, kept: 0 };
    try {
        const d = dir || cacheDir();
        const index = readCacheIndex();
        const keptEntries = [];
        for (const entry of index.entries) {
            if (typeof entry.scope === 'string' && entry.scope) {
                keptEntries.push(entry);
                out.kept += 1;
                continue;
            }
            out.purgedEntries += 1;
            try { fs.unlinkSync(path.join(d, entry.file)); out.purgedFiles += 1; } catch {}
        }
        if (out.purgedEntries) {
            index.entries = keptEntries;
            writeCacheIndex(index);
        }
        // Orphan .bin files: on disk but in no index row.
        const indexedFiles = new Set(keptEntries.map((e) => e.file));
        let names = [];
        try { names = fs.readdirSync(d); } catch { names = []; }
        for (const name of names) {
            if (!name.endsWith('.bin') || indexedFiles.has(name)) continue;
            if (name === CACHE_INDEX_NAME) continue;
            try { fs.unlinkSync(path.join(d, name)); out.purgedFiles += 1; } catch {}
        }
    } catch {}
    return out;
}

// ---------------------------------------------------------------------------
// v8.0 U16 A2.4 — APK cache on DISK (shares the media cache's directory +
// index, own 4 GB cap + 7-day TTL, scope 'apk:…'). Railway's disk is
// EPHEMERAL — every redeploy wipes the cache (cold after a redeploy,
// stated honestly; Railway Volume is an OPEN DECISION, §6.2).
// ---------------------------------------------------------------------------

/** Raw contract key for an APK: `apk:<package>@<version>` (store) or
 * `apk:github:<owner>/<repo>@<version>` (GitHub, no package). Null when
 * neither a package nor a repo is known — such an APK is not cacheable. */
function apkCacheKeyFor(apk) {
    const version = String((apk && apk.version) || 'latest').trim() || 'latest';
    const pkg = String((apk && apk.package) || '').trim();
    if (pkg) return `${APK_CACHE_SCOPE_PREFIX}${pkg}@${version}`;
    const fullName = String((apk && apk.fullName) || '').trim();
    if (fullName) return `${APK_CACHE_SCOPE_PREFIX}github:${fullName}@${version}`;
    return null;
}

/** Streaming SHA-256 of a file (1 MB chunks — never a whole file in RAM). */
function sha256File(filePath) {
    return new Promise((resolve) => {
        try {
            const hash = crypto.createHash('sha256');
            const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
            stream.on('data', (chunk) => hash.update(chunk));
            stream.on('error', () => resolve(null));
            stream.on('end', () => { try { resolve(hash.digest('hex')); } catch { resolve(null); } });
        } catch { resolve(null); }
    });
}

/** True when an index entry is an APK entry (scope 'apk:…'). */
function _isApkEntry(e) {
    return Boolean(e && typeof e.scope === 'string' && e.scope.startsWith(APK_CACHE_SCOPE_PREFIX));
}

/** APK entries (scope 'apk:…') in the shared index. */
function _apkEntries() {
    try { return readCacheIndex().entries.filter(_isApkEntry); } catch { return []; }
}

/** Total bytes held by APK entries (for the 4 GB cap). */
function _apkTotalBytes(entries) {
    return (entries || _apkEntries()).reduce((s, e) => s + (Number(e.sizeBytes) || 0), 0);
}

/**
 * Look up a cached APK by its raw contract key (apkCacheKeyFor).
 * Returns { filePath, sizeBytes, sha256, packageName, version, query,
 * createdAt, scope } or null. A hit is verified: the file must exist,
 * the size must match, the entry must be younger than 7 days, and the
 * streaming SHA-256 must match the stored hash (a mismatch invalidates
 * the entry — the file + row are deleted, never served). A verified hit
 * is marked in-use (the prune never evicts a file being sent) and its
 * lastUsed is touched (LRU). The caller unmarks after the send.
 */
async function apkCacheGet(rawKey) {
    const key = String(rawKey || '').trim();
    if (!key) return null;
    const index = readCacheIndex();
    const entry = index.entries.find((e) => e.key === cacheKeyFor(key));
    if (!entry || !_isApkEntry(entry)) return null;
    const full = path.join(cacheDir(), entry.file);
    let size = 0;
    try { size = fs.statSync(full).size; } catch { return null; }
    if (Number(entry.sizeBytes) > 0 && size !== Number(entry.sizeBytes)) return null;
    const createdAt = Number(entry.createdAt) || Number(entry.lastUsed) || 0;
    if (createdAt && (Date.now() - createdAt) > APK_CACHE_TTL_MS) {
        try { fs.unlinkSync(full); } catch {}
        index.entries = index.entries.filter((e) => e !== entry);
        writeCacheIndex(index);
        return null;
    }
    // SHA-256 verification (streaming — a corrupt/partial cache file is
    // never sent as an APK).
    if (entry.sha256) {
        const actual = await sha256File(full);
        if (!actual || actual !== String(entry.sha256).toLowerCase()) {
            try { fs.unlinkSync(full); } catch {}
            index.entries = index.entries.filter((e) => e !== entry);
            writeCacheIndex(index);
            return null;
        }
    }
    entry.lastUsed = Date.now();
    writeCacheIndex(index);
    markFileInUse(full);
    return {
        filePath: full, sizeBytes: size, sha256: entry.sha256 || null,
        packageName: entry.packageName || null, version: entry.version || null,
        query: entry.query || null, createdAt, scope: entry.scope,
    };
}

/**
 * Store `srcPath` in the APK cache under `rawKey`. The file is HARD-LINKED
 * into the cache dir when possible (same filesystem — instant, no extra
 * disk), falling back to a copy. `sha256` (from the download — the engine
 * hashes while streaming) avoids a re-hash; without it the file is hashed
 * here (streaming). LRU eviction, oldest-first, until the APK total is
 * under 4 GB; a file currently being sent (in-use) is never evicted.
 * Returns { filePath, sizeBytes } or null on failure (a single file larger
 * than the 4 GB cap is never cached).
 */
async function apkCachePut(rawKey, srcPath, { sha256 = null, query = '', packageName = '', version = '', maxBytes = 0 } = {}) {
    const key = String(rawKey || '').trim();
    if (!key) return null;
    // v8.0 U16 A2.4 — `maxBytes` is TEST-ONLY (eviction tests pass a
    // tiny cap instead of creating 4 GB of files); production callers
    // never pass it and always get APK_CACHE_MAX_BYTES.
    const capBytes = Number(maxBytes) > 0 ? Math.floor(Number(maxBytes)) : APK_CACHE_MAX_BYTES;
    let size = 0;
    try { size = fs.statSync(srcPath).size; } catch { return null; }
    if (size <= 0 || size > capBytes) return null;
    const hash = sha256 ? String(sha256).toLowerCase() : await sha256File(srcPath);
    if (!hash) return null;
    const dir = cacheDir();
    const dest = path.join(dir, `${cacheKeyFor(key)}.bin`);
    try {
        try { fs.linkSync(srcPath, dest); }
        catch (linkErr) {
            if (linkErr && (linkErr.code === 'EXDEV' || linkErr.code === 'EPERM' || linkErr.code === 'EEXIST')) {
                // Different filesystem / no link permission / stale dest — copy.
                try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch {}
                fs.copyFileSync(srcPath, dest);
            } else { throw linkErr; }
        }
    } catch { return null; }
    const index = readCacheIndex();
    const entryKey = cacheKeyFor(key);
    index.entries = index.entries.filter((e) => e.key !== entryKey);
    index.entries.push({
        key: entryKey, file: `${entryKey}.bin`, sizeBytes: size,
        lastUsed: Date.now(), createdAt: Date.now(),
        mime: 'application/vnd.android.package-archive',
        scope: key, sha256: hash,
        packageName: String(packageName || ''), version: String(version || ''),
        query: String(query || '').trim().toLowerCase(),
    });
    // LRU eviction (APK entries only, oldest-first, never in-use).
    const apkEntries = index.entries.filter(_isApkEntry).sort((a, b) => (a.lastUsed || 0) - (b.lastUsed || 0));
    let total = _apkTotalBytes(index.entries.filter(_isApkEntry));
    for (const victim of apkEntries) {
        if (total <= capBytes) break;
        if (victim.key === entryKey) continue; // never evict the just-added entry
        const victimPath = path.join(dir, victim.file);
        if (isFileInUse(victimPath)) continue;
        total -= Number(victim.sizeBytes) || 0;
        index.entries = index.entries.filter((e) => e !== victim);
        try { fs.unlinkSync(victimPath); } catch {}
    }
    writeCacheIndex(index);
    return { filePath: dest, sizeBytes: size };
}

/**
 * Newest cached APK for a user query (the version-probe-failed fallback):
 * matches the stored normalized query OR the package name. Returns the
 * entry ({ scope, filePath, sizeBytes, sha256, packageName, version,
 * query, createdAt }) or null. The caller verifies it via apkCacheGet
 * (SHA + TTL) before serving — this only FINDS the candidate.
 * v8.0 U16 .apk git LAW (§3.7) — scope-ফিল্টার বাধ্যতামূলক:
 *   source 'github' → শুধু `apk:github:` প্রিফিক্সের এন্ট্রি;
 *   source 'store' → শুধু non-github `apk:` এন্ট্রি;
 *   source না দিলে (পুরনো কলার) ফিল্টার ছাড়া — আগের আচরণ।
 * ফিল্টার ছাড়া fallback ডাকাই যাবে না — নইলে GitHub-পথে
 * Aptoide-ফাইল চুপচাপ চলে আসে (আইনের নীরব লঙ্ঘন)।
 */
function apkCacheLatestForQuery(query, { source } = {}) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return null;
    const entries = _apkEntries().filter((e) =>
        (String(e.query || '').trim().toLowerCase() === q)
        || (String(e.packageName || '').trim().toLowerCase() === q));
    if (!entries.length) return null;
    const scoped = entries.filter((e) => {
        const scope = String(e.scope || '');
        if (source === 'github') return scope.startsWith(`${APK_CACHE_SCOPE_PREFIX}github:`);
        if (source === 'store') return scope.startsWith(APK_CACHE_SCOPE_PREFIX) && !scope.startsWith(`${APK_CACHE_SCOPE_PREFIX}github:`);
        return true;
    });
    if (!scoped.length) return null;
    scoped.sort((a, b) => (Number(b.lastUsed) || 0) - (Number(a.lastUsed) || 0));
    const best = scoped[0];
    return {
        scope: best.scope, filePath: path.join(cacheDir(), best.file),
        sizeBytes: Number(best.sizeBytes) || 0, sha256: best.sha256 || null,
        packageName: best.packageName || null, version: best.version || null,
        query: best.query || null, createdAt: Number(best.createdAt) || 0,
    };
}

/** Observability: APK cache entries + bytes vs the 4 GB cap. */
function apkCacheStats() {
    const entries = _apkEntries();
    return { entries: entries.length, totalBytes: _apkTotalBytes(entries), capBytes: APK_CACHE_MAX_BYTES, ttlMs: APK_CACHE_TTL_MS };
}

module.exports = {
    TMPFS_MAGIC,
    DISK_HEADROOM_BYTES,
    DISK_MULTIPLIER,
    SEND_DISK_MULTIPLIER,
    ORPHAN_MAX_AGE_MS,
    ORPHAN_SWEEP_INTERVAL_MS,
    ACTIVE_MIN_AGE_MS,
    SLOT_LIMITS,
    APK_CACHE_MAX_BYTES,
    APK_CACHE_TTL_MS,
    APK_CACHE_SCOPE_PREFIX,
    markFileInUse,
    unmarkFileInUse,
    isFileInUse,
    isFileActive,
    isTempSweepCandidate,
    sweepTempDir,
    RSS_WATCH_INTERVAL_MS,
    RSS_LIMIT_FRACTION,
    BIG_JOB_BYTES,
    QUEUE_MAX_WAIT_MS,
    CACHE_MAX_BYTES,
    CACHE_TTL_MS,
    isTmpfs,
    getFreeDiskBytes,
    resolveMediaDir,
    getContainerLimitBytes,
    getRssBytes,
    memoryPressure,
    checkDiskFor,
    checkDiskForSend,
    startRssWatchdog,
    acquireSlot,
    slotUsage,
    sweepOrphans,
    startOrphanSweeper,
    cacheDir,
    cacheKeyFor,
    cacheGet,
    cachePut,
    purgeUnscopedCache,
    apkCacheKeyFor,
    sha256File,
    apkCacheGet,
    apkCachePut,
    apkCacheLatestForQuery,
    apkCacheStats,
    _resetMediaDirCache,
};
