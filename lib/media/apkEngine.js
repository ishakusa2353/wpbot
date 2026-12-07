'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — .APK engine v4.0 (Media v4.0 §2).
 *
 * Replaces the old 100MB hard limit (commands/apk.js MAX_APK_DIRECT_BYTES)
 * with adaptive delivery over the resource governor, on the ONE tier
 * table in lib/media/sizeGate.js (v8.0 U16 A5 — decimal SI):
 *
 *   auto (<= 100MB): 100% disk-streaming + direct WhatsApp document.
 *   confirm (100–500MB): হ্যাঁ/না card first — never silent.
 *   confirm-strong (500MB–1.8GB): same card, stronger wording.
 *   link-only (> 1.8GB): no download at all — premium high-speed
 *     download card + OBB/Split install guide.
 *   unknown (no size from HEAD or API metadata): blind stream capped
 *     at 25MB (SIZE_UNKNOWN_CAP) — unknown is never "small".
 *
 * Safety: pre-flight HEAD (redirects followed) for the REAL Content-Length
 * + Content-Type (API metadata size is never trusted alone); axios stream
 * → fs.createWriteStream (NEVER arraybuffer / whole Buffer); first 4 bytes
 * must be the ZIP/APK magic `PK\x03\x04` (an HTML 403 / Cloudflare page is
 * rejected, never sent as an .apk); the temp file is unlinked in `finally`.
 */

const axios = require('axios');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const netGuard = (() => {
    try { return require('../core/netGuard'); } catch { return null; }
})();

const governor = (() => {
    try { return require('./resourceGovernor'); } catch { return null; }
})();

// v8.0 U16 A3.7-11 — error logs carry the failing call site (one file:line).
const { callSite } = (() => {
    try { return require('../logSite'); } catch { return { callSite: () => 'unknown' }; }
})();

// v8.0 U16 A5 — the ONE tier table lives in sizeGate.js (decimal SI);
// these two exports keep their historic names as aliases:
// TIER1 = auto max (100MB), TIER2 = hard max (1.8GB, link-only above).
const sizeGate = (() => {
    try { return require('./sizeGate'); } catch { return null; }
})();

const TIER1_MAX_BYTES = sizeGate ? sizeGate.AUTO_MAX_BYTES : 100 * 1000000; // 100MB
const TIER2_MAX_BYTES = sizeGate ? sizeGate.HARD_MAX_BYTES : 1800 * 1000000; // 1.8GB
const APK_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // "PK\x03\x04"
const HEAD_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 300 * 1000; // 5 min overall (execMod caps at 65s anyway)
const PROGRESS_THROTTLE_MS = 2500; // max 1 progress edit / 2.5s
// v5.5-A §3 — Range-resume: at most 2 resumes (3 GETs total) after a
// mid-download drop, only when the HEAD preflight saw Accept-Ranges.
const MAX_RESUMES = 2;

/**
 * v8.0 U16 A5 — delegates to sizeGate.tierFor (the ONE table):
 * 'unknown' | 'auto' | 'confirm' | 'confirm-strong' | 'link-only'.
 * Unknown size is its own tier — the old `tierFor(0) = 1` equation
 * is dead (SIZE-ROOT-CAUSE-AUDIT §1: 0 was treated as "small").
 */
function tierFor(sizeBytes) {
    if (sizeGate && typeof sizeGate.tierFor === 'function') return sizeGate.tierFor(sizeBytes);
    const n = Number(sizeBytes) || 0;
    if (!(n > 0)) return 'unknown';
    if (n <= TIER1_MAX_BYTES) return 'auto';
    if (n <= 500 * 1000000) return 'confirm';
    if (n <= TIER2_MAX_BYTES) return 'confirm-strong';
    return 'link-only';
}

/**
 * Pre-flight HEAD (redirects followed). Returns
 * { sizeBytes|null, contentType, finalUrl, acceptRanges } — never
 * throws; on any failure the size is null and the caller falls back
 * to the API size, then to live accounting. acceptRanges is the
 * v5.5-A §3 Range-resume probe (Aptoide/APKPure support is per-host —
 * a missing header simply means "no resume", never an error).
 */
async function preflightHead(url, { timeoutMs = HEAD_TIMEOUT_MS, httpImpl } = {}) {
    const get = httpImpl || axios.head;
    try {
        const res = await get(url, {
            ...(netGuard ? netGuard.axiosConfig({ timeoutMs }) : { timeout: timeoutMs }),
            maxRedirects: 5,
            validateStatus: (s) => s >= 200 && s < 400,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0.0; Win64; x64) PRIME-MONIR-APK/4.0' },
        });
        const headers = res?.headers || {};
        const len = Number(headers['content-length']);
        return {
            sizeBytes: Number.isFinite(len) && len > 0 ? len : null,
            contentType: String(headers['content-type'] || ''),
            finalUrl: String((res?.request?.res?.responseUrl) || res?.config?.url || url),
            acceptRanges: String(headers['accept-ranges'] || '').toLowerCase().trim() === 'bytes',
        };
    } catch {
        return { sizeBytes: null, contentType: '', finalUrl: url, acceptRanges: false };
    }
}

/** 10-block progress bar: "📥 ডাউনলোড হচ্ছে... [████░░░░░░] 42% • 65/155 MB". */
function progressBar(receivedBytes, totalBytes) {
    const total = Number(totalBytes) || 0;
    const pct = total > 0 ? Math.min(100, Math.floor((Number(receivedBytes) / total) * 100)) : 0;
    const filled = Math.round(pct / 10);
    const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
    // v5.5-A §3 — decimal SI (caption parity): 163,400,000 B renders
    // "163.4 MB" here exactly as in the caption — the old MiB bar said
    // "155.8 MB" for the same file (4.8% disagreement).
    const sizePart = total > 0
        ? ` • ${fmtSizeDecimal(receivedBytes)}/${fmtSizeDecimal(total)}`
        : ` • ${fmtSizeDecimal(receivedBytes)}`;
    return `📥 ডাউনলোড হচ্ছে... [${bar}] ${pct}%${sizePart}`;
}

/**
 * v8.0 U16 A5 (G0) — ONE MB definition: decimal SI, like
 * fmtSizeDecimal below. The old MiB fmtSize (÷1,048,576) is dead:
 * it printed "155.8 MB" for the same file the caption called
 * "163.4 MB" — the 4.8% disagreement Prime caught live. Both names
 * stay exported (callers use either); both print decimal now.
 */
function fmtSize(bytes) {
    if (sizeGate && typeof sizeGate.fmtSizeDecimal === 'function') return sizeGate.fmtSizeDecimal(bytes);
    const n = Number(bytes) || 0;
    if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
    if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

/**
 * v5.0 — দশমিক (SI) সাইজ: ক্যাপশন/কার্ডের সব সাইজে এটাই ব্যবহৃত হয়।
 * 163,400,000 বাইট = 163.4 MB (÷1,000,000), MiB-এর "155.8 MB" নয়।
 * (A5: fmtSize-ও এখন একই দশমিক — duality শেষ।)
 */
function fmtSizeDecimal(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
    if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

/** v5.0 — ডিস্কের আসল সাইজ (স্ট্রিমের গোনা বাইট নয়); না পেলে null। */
function statSize(diskPath) {
    try { return fs.statSync(diskPath).size; } catch { return null; }
}

/**
 * Detect an OBB / Split APK / XAPK descriptor inside a raw Aptoide item.
 * Real Aptoide shape (live-probed 2026-12-01, PUBG Mobile):
 *   item.obb = { main: { path, filesize, filename }, patch: {...} }
 * Older shape: item.obb = { path | url, filesize | size } (or a string).
 * Returns { kind: 'OBB'|'SPLIT'|'XAPK', sizeBytes, url } | null.
 * Only reports what the API actually reports — never guessed.
 */
function detectObb(rawObb) {
    if (!rawObb || typeof rawObb !== 'object') {
        if (typeof rawObb === 'string' && rawObb) return { kind: 'OBB', sizeBytes: 0, url: rawObb };
        return null;
    }
    // Aptoide v7 shape: obb.main / obb.patch (each { path, filesize }).
    const main = rawObb.main || rawObb.patch || null;
    if (main && typeof main === 'object' && (main.path || main.url)) {
        return {
            kind: 'OBB',
            sizeBytes: Number(main.filesize || main.size || 0) || 0,
            url: String(main.path || main.url),
        };
    }
    if (rawObb.path || rawObb.url) {
        return {
            kind: 'OBB',
            sizeBytes: Number(rawObb.filesize || rawObb.size || 0) || 0,
            url: String(rawObb.path || rawObb.url),
        };
    }
    const split = rawObb.split || rawObb.splits || rawObb.xapk || null;
    if (Array.isArray(split) && split.length) {
        return { kind: 'XAPK', sizeBytes: 0, url: '', count: split.length };
    }
    if (split && typeof split === 'object' && (split.path || split.url)) {
        return { kind: 'SPLIT', sizeBytes: Number(split.filesize || 0) || 0, url: String(split.path || split.url) };
    }
    return null;
}

/**
 * Stream-download an APK to the governor media dir.
 * Options: { url, fileName, sizeBytes (known or 0), onProgress(received, total),
 *   signal (external AbortSignal), httpGet (injectable for tests) }.
 * Returns { diskPath, sizeBytes, tier, contentType, sha256, cleanupFile }.
 * v8.0 U16 A2.4 — sha256 is the SHA-256 of the downloaded bytes,
 * hashed while streaming (the caller caches the APK under it).
 * Throws with .code: 'DISK_FULL' | 'MAGIC_BYTE' | 'TIER3_OVERFLOW' |
 * 'DOWNLOAD_TIMEOUT' | 'WATCHDOG_ABORT' | 'DOWNLOAD_FAILED' |
 * 'SHORT_FILE' | 'SIZE_DRIFT' | 'SIZE_UNKNOWN_CAP'. The partial file is always
 * deleted on error; the caller unlinks `diskPath` after sending.
 */
/**
 * Stream-download an APK to the governor media dir.
 * Options: { url, fileName, sizeBytes (known or 0), onProgress(received, total),
 *   signal (external AbortSignal), httpGet (injectable for tests),
 *   acceptRanges (from preflightHead — resume only when true),
 *   lease (v5.5-A heartbeat lease — heartbeat() per chunk, signal aborts) }.
 * Returns { diskPath, sizeBytes, tier, contentType, sha256, cleanupFile }.
 * v8.0 U16 A2.4 — sha256 is the SHA-256 of the downloaded bytes,
 * hashed while streaming (the caller caches the APK under it).
 * Throws with .code: 'DISK_FULL' | 'MAGIC_BYTE' | 'TIER3_OVERFLOW' |
 * 'DOWNLOAD_TIMEOUT' | 'WATCHDOG_ABORT' | 'DOWNLOAD_FAILED' |
 * 'SHORT_FILE' | 'SIZE_DRIFT' | 'SIZE_UNKNOWN_CAP'. The partial file is always
 * deleted on error; the caller unlinks `diskPath` after sending.
 *
 * v5.5-A §3:
 *   - stream/promises.pipeline() replaces the hand-rolled stream wiring
 *     (one error path instead of six; both streams are destroyed on any
 *     error/abort). A Transform in the middle does the magic-byte check,
 *     the Tier-3 cutoff, progress + lease heartbeat.
 *   - Range-resume: a mid-download network drop resumes with
 *     `Range: bytes=<received>-` (max 2 resumes) when the preflight saw
 *     Accept-Ranges. A server that answers 200 to a Range request
 *     (ignoring it) fails honestly — appending a full body would
 *     corrupt the file.
 *   - Per-package single-flight (see downloadApk below): two concurrent
 *     downloads of the SAME package share ONE download + ONE disk file
 *     (refcounted cleanup). The governor's apk-1 mutex serializes big
 *     downloads globally; this shares the same package.
 */
async function downloadApkOnce({ url, fileName, sizeBytes = 0, onProgress, signal, httpGet, acceptRanges = false, lease } = {}) {
    const gov = governor;
    const dir = gov ? gov.resolveMediaDir() : require('node:os').tmpdir();
    const safeName = String(fileName || 'app.apk').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'app.apk';
    const diskPath = path.join(dir, `apk-${Date.now()}-${Math.random().toString(16).slice(2)}-${safeName}`);
    const tier = tierFor(sizeBytes);
    // v5.0 — Railway-ডিবাগ লগ (আগে ইঞ্জিন সম্পূর্ণ নীরব ছিল)।
    try { console.log(`[apkEngine] download start tier=${tier} size=${Number(sizeBytes) || 0}`); } catch {}

    // 2.5x disk gate (known size only).
    if (gov && Number(sizeBytes) > 0) {
        const gate = gov.checkDiskFor(Number(sizeBytes), dir);
        if (!gate.ok) {
            const err = new Error(
                `ডিস্কে জায়গা কম — দরকার ${fmtSize(gate.requiredBytes)}, খালি ${fmtSize(Math.max(0, gate.freeBytes))}`
            );
            err.code = 'DISK_FULL';
            err.freeBytes = gate.freeBytes;
            err.requiredBytes = gate.requiredBytes;
            throw err;
        }
    }

    const release = gov ? await gov.acquireSlot('apk') : null;
    const controller = new AbortController();
    let watchdogBreached = false;
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    // v5.5-A §3 — the lease signal feeds the same controller: a stall
    // abort, or an execMod/queue timeout aborting the lease, destroys
    // the stream mid-flight (the old race never cancelled anything).
    const leaseSignal = lease?.signal || null;
    if (leaseSignal) {
        if (leaseSignal.aborted) controller.abort();
        else leaseSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const stopWatchdog = gov
        ? gov.startRssWatchdog(() => { watchdogBreached = true; controller.abort(); }, {})
        : null;
    const overallTimer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    if (overallTimer.unref) overallTimer.unref();

    const cleanup = () => {
        clearTimeout(overallTimer);
        if (stopWatchdog) { try { stopWatchdog(); } catch {} }
        if (release) { try { release(); } catch {} }
    };
    const deletePartial = () => { try { if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath); } catch {} };

    const total = Number(sizeBytes) || 0;
    let received = 0;
    let magicChecked = false;
    let magicBuf = Buffer.alloc(0);
    let lastProgressAt = 0;
    let resumes = 0;
    let lastContentType = '';
    // v8.0 U16 A2.4 — SHA-256 hashed WHILE streaming (one pass, no
    // re-read): the gate Transform updates this per chunk, so the
    // returned hash covers exactly the bytes on disk (across Range
    // resumes too — the hash lives outside makeGate, which is rebuilt
    // per attempt). The caller caches the APK under this hash.
    const sha256 = crypto.createHash('sha256');

    // Gate Transform: magic-byte check (first 4 bytes, held until they
    // arrive), Tier-3 cutoff, progress + lease heartbeat per chunk.
    // pipeline() owns backpressure + error propagation + destroying
    // both streams — the six manual destroy paths are gone.
    const makeGate = () => new Transform({
        transform(chunk, _enc, cb) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            received += buf.length;
            // v8.0 U16 A2.4 — hash every byte as it arrives (the magic
            // hold below only delays the push, never the bytes: hashing
            // here covers the whole file exactly once).
            try { sha256.update(buf); } catch {}
            // Lease heartbeat on EVERY chunk (not the 2.5s-throttled
            // onProgress) — this is what resets the 45s stall timer.
            try { lease?.heartbeat?.(received); } catch {}
            // v8.0 U16 A5 (G6) — in-stream drift: expected সাইজের চেয়ে
            // 10%-এর বেশি এলে আগেই থামো (1.8GB hard-kill-এর অপেক্ষা
            // নয় — লাইভ 1.27GB কার্ডের স্ট্রিম ২.৫ মিনিট অন্ধভাবে
            // চলেছিল)। (G1) সাইজ অজানা থাকলে (total 0) blind স্ট্রিম
            // 25MB-এ থামে — অজানা ফাইল কখনো "ছোট" ধরে চলতে পারে না।
            const drift = sizeGate ? sizeGate.checkDrift({ received, expected: total }) : null;
            if (drift) {
                return cb(Object.assign(
                    new Error(`ডাউনলোডে সাইজ মিলছে না — পাওয়া ${drift.received} বাইট, দরকার ${drift.expected} বাইট`),
                    { code: 'SIZE_DRIFT', received: drift.received, expected: drift.expected }
                ));
            }
            if (total === 0 && received > (sizeGate ? sizeGate.UNKNOWN_SIZE_STREAM_CAP_BYTES : 25 * 1000000)) {
                return cb(Object.assign(
                    new Error('ফাইলের সাইজ জানা যায়নি — 25MB-এর বেশি blind ডাউনলোড বন্ধ করা হয়েছে'),
                    { code: 'SIZE_UNKNOWN_CAP', received }
                ));
            }
            if (received > TIER2_MAX_BYTES) {
                return cb(Object.assign(
                    new Error('ফাইলটি 1.8GB-এর বেশি — ডাউনলোড বন্ধ করা হয়েছে'),
                    { code: 'TIER3_OVERFLOW' }
                ));
            }
            if (!magicChecked) {
                magicBuf = Buffer.concat([magicBuf, buf]);
                if (magicBuf.length < 4) return cb(); // hold until 4 bytes
                magicChecked = true;
                if (!magicBuf.subarray(0, 4).equals(APK_MAGIC)) {
                    const head = magicBuf.subarray(0, 80).toString('utf8').replace(/\s+/g, ' ').slice(0, 120);
                    return cb(Object.assign(
                        new Error(`ফাইলটি APK নয় (ম্যাজিক-বাইট মেলেনি): ${head || '(খালি)'}`),
                        { code: 'MAGIC_BYTE', head }
                    ));
                }
                this.push(magicBuf);
                magicBuf = Buffer.alloc(0);
            } else {
                this.push(buf);
            }
            const now = Date.now();
            if (typeof onProgress === 'function' && now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
                lastProgressAt = now;
                try { onProgress(received, total); } catch {}
            }
            cb();
        },
        flush(cb) {
            if (!magicChecked) {
                return cb(Object.assign(
                    new Error('ফাইলটি APK নয় (মাত্র ৪ বাইটেরও ছোট)'),
                    { code: 'MAGIC_BYTE', head: '' }
                ));
            }
            cb();
        },
    });

    try {
        const get = httpGet || axios.get;
        for (let attempt = 0; ; attempt++) {
            const isResume = attempt > 0;
            const res = await get(url, {
                ...(netGuard ? netGuard.axiosConfig() : {}),
                responseType: 'stream',
                signal: controller.signal,
                maxRedirects: 5,
                timeout: 0,
                validateStatus: (s) => (isResume ? s === 206 : (s >= 200 && s < 400)),
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0.0; Win64; x64) PRIME-MONIR-APK/4.0',
                    Accept: 'application/vnd.android.package-archive,application/octet-stream,*/*;q=0.8',
                    ...(isResume ? { Range: `bytes=${received}-` } : {}),
                },
            });
            // A mock httpGet may not enforce validateStatus — enforce the
            // Range contract ourselves: a resume that did not come back
            // as 206 would append a full body and corrupt the file.
            if (isResume && res?.status != null && res.status !== 206) {
                throw Object.assign(
                    new Error('সার্ভার Range-রিজিউম মানেনি (206 আসেনি)'),
                    { code: 'DOWNLOAD_FAILED' }
                );
            }
            lastContentType = String(res?.headers?.['content-type'] || '');
            const stream = res?.data;
            if (!stream || typeof stream.on !== 'function') {
                throw Object.assign(new Error('APK ডাউনলোড স্ট্রিম পাওয়া যায়নি'), { code: 'DOWNLOAD_FAILED' });
            }
            const writeStream = fs.createWriteStream(diskPath, { flags: isResume ? 'a' : 'w' });
            try {
                await pipeline(stream, makeGate(), writeStream, { signal: controller.signal });
                // v8.0 U16 A1.5 — SIZE-VERIFICATION GATE (live 2026-12-03:
                // `.apk free fire` downloaded 18% then was ABANDONED with
                // NO error line — a clean-EOF short file used to be
                // returned as a success, because no gate compared the
                // received bytes to the preflight size). Received bytes
                // MUST reach the preflight size (when known); a short
                // file resumes once (MAX_RESUMES) and then fails WITH a
                // log line naming the shortfall.
                // v8.0 U16 A5 (G6) — end-gate drift: received > total
                // মানে preflight stale — 10%-এর মধ্যে হলে মেনে নেওয়া
                // হয়, তার বেশি হলে SIZE_DRIFT (আগে যেকোনো excess
                // মেনে নেওয়া হতো — 15.6→54MB কেসেরই ছায়া)।
                if (total > 0 && received < total) {
                    const canResumeShort = acceptRanges === true
                        && resumes < MAX_RESUMES
                        && !controller.signal.aborted;
                    if (canResumeShort) {
                        resumes++;
                        try { console.log(`[apkEngine] short file received=${received} expected=${total} — resume ${resumes}/${MAX_RESUMES} from=${received}`); } catch {}
                        continue;
                    }
                    throw Object.assign(
                        new Error(`ডাউনলোড অসম্পূর্ণ — পাওয়া ${received} বাইট, দরকার ${total} বাইট`),
                        { code: 'SHORT_FILE', received, expected: total }
                    );
                }
                const endDrift = sizeGate ? sizeGate.checkDrift({ received, expected: total }) : null;
                if (endDrift) {
                    throw Object.assign(
                        new Error(`ডাউনলোডে সাইজ মিলছে না — পাওয়া ${endDrift.received} বাইট, দরকার ${endDrift.expected} বাইট`),
                        { code: 'SIZE_DRIFT', received: endDrift.received, expected: endDrift.expected }
                    );
                }
                break; // success
            } catch (e) {
                const canResume = acceptRanges === true
                    && received > 0
                    && resumes < MAX_RESUMES
                    && !controller.signal.aborted
                    && !(e && (e.code === 'MAGIC_BYTE' || e.code === 'TIER3_OVERFLOW'
                        || e.code === 'WATCHDOG_ABORT' || e.code === 'DISK_FULL'
                        || e.code === 'SHORT_FILE' || e.code === 'SIZE_DRIFT'
                        || e.code === 'SIZE_UNKNOWN_CAP'));
                if (canResume) {
                    resumes++;
                    try { console.log(`[apkEngine] resume ${resumes}/${MAX_RESUMES} from=${received}`); } catch {}
                    continue;
                }
                throw e;
            }
        }

        if (typeof onProgress === 'function') {
            try { onProgress(received, total || received); } catch {}
        }
        return {
            diskPath,
            // v5.0 — ক্যাপশনে ডিস্কের আসল সাইজ (fs.statSync); স্ট্রিমের
            // গোনা বাইট শুধু ফলব্যাক (stat ব্যর্থ হলে)।
            sizeBytes: statSize(diskPath) ?? received,
            tier,
            contentType: lastContentType,
            // v8.0 U16 A2.4 — SHA-256 of the downloaded bytes (streamed
            // during the download, not re-read from disk).
            sha256: (() => { try { return sha256.digest('hex'); } catch { return null; } })(),
            cleanupFile: () => { try { if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath); } catch {} },
        };
    } catch (e) {
        deletePartial();
        // v6.0 Unit 5 — log the EFFECTIVE code: a watchdog breach
        // arrives as ABORT_ERR (pipeline abort), so logging e.code
        // would hide the cause. One determination serves the log
        // and the throw below.
        const effectiveCode = (watchdogBreached && controller.signal.aborted
            && (!e || !e.code || e.code === 'ABORT_ERR'))
            ? 'WATCHDOG_ABORT'
            : ((e && e.code) || 'DOWNLOAD_FAILED');
        // v5.5-A §3 — ব্যর্থতার কোড লগ হয় (আগে শুধু কলার outer-catch-এ আসত)।
        try {
            const stall = leaseSignal?.aborted ? ` stall=${String(leaseSignal.reason || 'aborted')}` : '';
            console.log(`[apkEngine] download fail code=${effectiveCode}${stall} site=${callSite()}`);
        } catch {}
        // v6.0 Unit 5 — a watchdog breach MUST keep its own code:
        // before this, every abort collapsed to DOWNLOAD_TIMEOUT and
        // `watchdogBreached` was set but never read, so the
        // WATCHDOG_ABORT branches below and in commands/apk.js were
        // dead for a real breach and the log hid the cause. The
        // fallback card fires either way (both codes are in the
        // apk.js list), but the code + log must name the watchdog
        // when it fired. Stall/timeout aborts keep DOWNLOAD_TIMEOUT.
        if (effectiveCode === 'WATCHDOG_ABORT') {
            const err = new Error('RAM ওয়াচডগ (75%) — ডাউনলোড বাতিল, সরাসরি লিংক দেওয়া হচ্ছে');
            err.code = 'WATCHDOG_ABORT';
            throw err;
        }
        // v5.5-A §3 — pipeline() rejects with Node's ABORT_ERR when
        // the controller aborts (timeout / stall / watchdog / lease):
        // that IS the timeout outcome, not a generic download failure.
        if (e && e.code === 'ABORT_ERR' && controller.signal.aborted) {
            const err = new Error('ডাউনলোড সময়সীমা/ওয়াচডগে বাতিল হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (controller.signal.aborted && !(e && e.code)) {
            const err = new Error('ডাউনলোড সময়সীমা/ওয়াচডগে বাতিল হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (e && e.code === 'MAGIC_BYTE') throw e;
        if (e && e.code === 'TIER3_OVERFLOW') throw e;
        if (e && e.code === 'WATCHDOG_ABORT') throw e;
        if (e && e.code === 'DISK_FULL') throw e;
        if (e && e.code === 'SHORT_FILE') throw e;
        if (e && e.code === 'SIZE_DRIFT') throw e;
        if (e && e.code === 'SIZE_UNKNOWN_CAP') throw e;
        const err = new Error(`APK ডাউনলোড ব্যর্থ: ${String((e && e.message) || e || 'অজানা').slice(0, 140)}`);
        err.code = 'DOWNLOAD_FAILED';
        err.cause = e;
        throw err;
    } finally {
        cleanup();
    }
}

// v5.5-A §3 — per-package single-flight (governor-adjacent, NOT the
// global apk-1 mutex): two concurrent downloads of the SAME package
// share ONE download + ONE disk file (refcounted cleanup). Progress
// callbacks from all waiters are fanned out to the shared download.
// The SECOND caller's lease/signal does NOT steer the shared download
// (its own timeout still rejects its await via its queue race) —
// killing the shared download on one caller's timeout would punish
// the other caller, so only the FIRST caller's lease is wired in.
const apkFlights = new Map(); // key -> { promise, refcount, diskPath, progressFns:Set }

function flightKey({ url, fileName }) {
    return `${String(fileName || '')}|${String(url || '')}`;
}

function releaseFlight(key, entry) {
    entry.refcount = Math.max(0, entry.refcount - 1);
    if (entry.refcount === 0) {
        if (apkFlights.get(key) === entry) apkFlights.delete(key);
        try { if (entry.diskPath && fs.existsSync(entry.diskPath)) fs.unlinkSync(entry.diskPath); } catch {}
    }
}

async function downloadApk(opts = {}) {
    const url = opts?.url;
    if (!url || typeof url !== 'string') {
        const err = new Error('APK URL missing');
        err.code = 'DOWNLOAD_FAILED';
        throw err;
    }
    const key = flightKey(opts);
    let entry = apkFlights.get(key);
    if (!entry) {
        entry = { refcount: 0, diskPath: null, progressFns: new Set(), promise: null };
        // v8.0 U16 A2.6 — the fan-out passes a 3rd arg `shared`: true
        // while more than one caller waits on this flight (refcount > 1).
        // The caller renders the "⚡ শেয়ার্ড ডাউনলোড" line from it —
        // two chats asking for the same APK share ONE download.
        const fanOut = (received, total) => {
            const shared = entry.refcount > 1;
            for (const fn of Array.from(entry.progressFns)) {
                try { fn(received, total, shared); } catch {}
            }
        };
        entry.promise = downloadApkOnce({ ...opts, onProgress: fanOut })
            .then((res) => { entry.diskPath = res.diskPath; return res; });
        // v8.0 U16 A1.5 — settlement tap: log EVEN IF the handler has
        // moved on (a timeout race resolving while the download continues
        // orphaned must leave a line, not silence — the Free Fire 18%
        // abandonment had NO line at all). Attaching handlers does not
        // affect the original promise; the tap never throws.
        entry.promise.then(
            (res) => { try { console.log(`[apkEngine] flight settled ok key=${key} received=${res && res.sizeBytes} expected=${Number(opts.sizeBytes) || 0}`); } catch {} },
            (e) => { try { console.log(`[apkEngine] flight settled fail key=${key} code=${(e && e.code) || 'DOWNLOAD_FAILED'} expected=${Number(opts.sizeBytes) || 0}`); } catch {} },
        );
        apkFlights.set(key, entry);
    }
    if (typeof opts.onProgress === 'function') entry.progressFns.add(opts.onProgress);
    entry.refcount++;
    try {
        const res = await entry.promise;
        return { ...res, cleanupFile: () => releaseFlight(key, entry) };
    } catch (e) {
        entry.refcount--;
        if (entry.refcount <= 0 && apkFlights.get(key) === entry) apkFlights.delete(key);
        throw e;
    }
}

/** Test hook: how many single-flight entries are live right now. */
function _flightSize() {
    return apkFlights.size;
}

module.exports = {
    TIER1_MAX_BYTES,
    TIER2_MAX_BYTES,
    APK_MAGIC,
    HEAD_TIMEOUT_MS,
    DOWNLOAD_TIMEOUT_MS,
    PROGRESS_THROTTLE_MS,
    MAX_RESUMES,
    tierFor,
    preflightHead,
    progressBar,
    fmtSize,
    fmtSizeDecimal,
    statSize,
    detectObb,
    downloadApk,
    _flightSize,
};
