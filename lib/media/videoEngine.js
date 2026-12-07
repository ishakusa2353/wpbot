'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — .video / .vd video engine v4.0
 * (Media v4.0 §3.2).
 *
 *  - yt-dlp FIRST with H.264 (avc1) + AAC selection (android client,
 *    format: bestvideo[avc1][<=720p]+bestaudio[m4a] / best[mp4][avc1]) —
 *    the file WhatsApp plays natively, no black screen, no wasted CPU.
 *  - ffmpeg remux (`-c copy -movflags +faststart`, ~zero CPU) when the
 *    file is already H.264+AAC; fast encode (libx264 ultrafast, crf 28,
 *    aac) only when H.264 is unavailable. ffmpeg missing → send the
 *    yt-dlp file as-is (android fmt18 is already H.264+AAC), never crash.
 *  - Fallback: the existing mediaProviders chain (MahiruAPI → Knight →
 *    Hector) → URL → disk-streamed through the governor.
 *  - Tiers (v5.0 §2): <= 95MB → direct playable WhatsApp {video};
 *    95–450MB → {document} video/mp4 + a clear note. >450MB → link
 *    card only (no wasted download). Video-first: never {document}
 *    unless the user taps HD FILE (DOC) or the file is >95MB.
 *  - Everything streams to disk (never arraybuffer / whole Buffer).
 */

const axios = require('axios');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const netGuard = (() => {
    try { return require('../core/netGuard'); } catch { return null; }
})();

const governor = require('./resourceGovernor');
const ffmpeg = require('./ffmpeg');
const ytdlp = require('../ytdlp');
const mediaProviders = require('../mediaProviders');
// v8.0 U16 A5 — shared size/quality gate (tier + drift + re-encode).
const sizeGate = (() => {
    try { return require('./sizeGate'); } catch { return null; }
})();
// v7.5 U1 — unified [MEDIA] structured log (same tag as the audio path).
const mediaLog = require('./mediaLog');

const VIDEO_DIRECT_MAX_BYTES = 95 * 1000000; // v5.0 §2 — 95MB: <=95MB playable {video}, above it {document} (video-first: never document unless the user taps HD FILE (DOC) or the file is >95MB)
const VIDEO_DOC_MAX_BYTES = 1800 * 1000000; // v8.0 U16 A5 (G2) — 1.8GB hard cap, decimal SI (was 450MB MiB: 450MB–1.8GB now asks first instead of rejecting; TOO_BIG above 1.8GB)
const VIDEO_DOWNLOAD_TIMEOUT_MS = 300 * 1000;
// v6.0 Unit 6 (§6) — স্ট্রিমের ভেতরে onProgress টিকের থ্রটল (apkEngine-এর
// PROGRESS_THROTTLE_MS-এর মতো; ট্র্যাকারের ২.৮s এডিট-গেটই চূড়ান্ত বাধা)।
const PROGRESS_THROTTLE_MS = 2500;

// v7.5 U3 (§2) — ffprobe hard-assertion.
// HD_GATE_MIN_HEIGHT (650) is the directive's 720p selector floor:
// a ≥720p request is only served by a file whose REAL height is ≥650.
// probedQualityOf maps a real height to its honest bucket using the
// §1.4 selector floors (>=1200 → 1440p, >=900 → 1080p, >=650 → 720p,
// >=400 → 480p, >=360 → 360p); below 360 the raw height is kept
// ('240p') — never rounded UP. 0/unknown → null (caller keeps the
// requested label for SD, rejects for HD — see gateFile).
const HD_GATE_MIN_HEIGHT = 650;
function probedQualityOf(height) {
    const h = Number(height) || 0;
    if (h >= 1200) return '1440p';
    if (h >= 900) return '1080p';
    if (h >= 650) return '720p';
    if (h >= 400) return '480p';
    if (h >= 360) return '360p';
    if (h > 0) return `${Math.floor(h)}p`;
    return null;
}

/**
 * v7.5 U3 (§2) — strict cache-key contract:
 * `${videoId}:${targetHeight}p:${mode}` (e.g. `0NFxcNheoLc:1080p:video`
 * vs `0NFxcNheoLc:360p:video`). The videoId comes from lib/innertube's
 * extractVideoId (watch/youtu.be/shorts/embed/live/bare ID); a
 * non-YouTube URL falls back to a stable `url-<sha1-12>` id so the key
 * is still deterministic. Mode is 'video' here — a DOC send reuses the
 * same bytes (kind is derived from size at send time, not the cache).
 */
function videoIdOf(url) {
    const text = String(url || '').trim();
    try {
        const { extractVideoId } = require('../innertube');
        const id = extractVideoId(text);
        if (id) return id;
    } catch {}
    const crypto = require('node:crypto');
    return `url-${crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)}`;
}
function buildVideoCacheKey(url, quality, mode = 'video') {
    const q = parseQuality(quality);
    const h = Number(q.replace(/\D/g, '')) || 360;
    return `${videoIdOf(url)}:${h}p:${mode}`;
}

function unlinkQuiet(p) {
    try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {}
}

/**
 * Stream-download a remote video URL to the governor media dir.
 * Guards: 2.5x disk gate (known size), RSS watchdog (jobs >50MB),
 * content-type must be video/* (or octet-stream with a non-HTML first
 * chunk), hard 450MB cap. Returns { filePath, sizeBytes, mime }.
 */
/**
 * Stream-download a remote video URL to the governor media dir.
 * Guards: 2.5x disk gate (known size), RSS watchdog (jobs >50MB),
 * content-type must be video/* (or octet-stream with a non-HTML first
 * chunk), hard 450MB cap. Returns { filePath, sizeBytes, mime }.
 *
 * v5.5-A §3 — pipeline() replaces the hand-rolled stream wiring
 * (data/drain/end/error listeners + writeDone promise). The gate
 * Transform does the 450MB cap + HTML guard + lease heartbeat;
 * pipeline destroys both streams on any error/abort. signal/lease
 * feed the same controller (a stall abort or job timeout destroys
 * the stream mid-flight — the old race never cancelled anything).
 * ffmpeg conversions keep their own 300s timeouts (not lease-aborted).
 */
async function downloadVideoToDisk(url, { timeoutMs = VIDEO_DOWNLOAD_TIMEOUT_MS, signal, lease, httpGet, onProgress, declaredSizeBytes = 0 } = {}) {
    const dir = governor.resolveMediaDir();
    const diskPath = path.join(dir, `video-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (timer.unref) timer.unref();
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const leaseSignal = lease?.signal || null;
    if (leaseSignal) {
        if (leaseSignal.aborted) controller.abort();
        else leaseSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    let stopWatchdog = null;
    try {
        const get = httpGet || axios.get;
        const res = await get(url, {
            ...(netGuard ? netGuard.axiosConfig() : {}),
            responseType: 'stream',
            signal: controller.signal,
            maxRedirects: 5,
            timeout: 0,
            validateStatus: (s) => s >= 200 && s < 400,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0.0; Win64; x64) PRIME-MONIR/4.0' },
        });
        const stream = res?.data;
        if (!stream || typeof stream.on !== 'function') {
            throw Object.assign(new Error('ভিডিও স্ট্রিম পাওয়া যায়নি'), { code: 'DOWNLOAD_FAILED' });
        }
        const contentType = String(res?.headers?.['content-type'] || '').toLowerCase();
        const knownLen = Number(res?.headers?.['content-length']) || 0;
        if (knownLen > VIDEO_DOC_MAX_BYTES) {
            throw Object.assign(new Error('ভিডিও 1.8GB-এর বেশি'), { code: 'TOO_BIG' });
        }
        // v8.0 U16 A5 (G5) — declared-vs-actual, হেডারেই ধরা: প্রোব
        // যে সাইজ বলেছিল (declaredSizeBytes) তার ২ গুণের বেশি/কম
        // content-length হলে বডি স্ট্রিম শুরুর আগেই থামো।
        if (sizeGate && Number(declaredSizeBytes) > 0 && knownLen > 0) {
            const mm = sizeGate.checkDeclaredVsActual({ declared: Number(declaredSizeBytes), actual: knownLen });
            if (mm) {
                throw Object.assign(
                    new Error(`ভিডিওর সাইজ মিলছে না — ঘোষিত ${mm.declared} বাইট, আসল ${mm.actual} বাইট`),
                    { code: 'SIZE_MISMATCH', declared: mm.declared, actual: mm.actual }
                );
            }
        }
        if (knownLen > 0) {
            const gate = governor.checkDiskFor(knownLen, dir);
            if (!gate.ok) throw Object.assign(new Error('ডিস্কে জায়গা কম'), { code: 'DISK_FULL' });
        }
        if (contentType && !/^(video\/|application\/octet-stream)/.test(contentType)) {
            throw Object.assign(new Error(`ভিডিও নয় (content-type: ${contentType})`), { code: 'NOT_VIDEO' });
        }
        stopWatchdog = governor.startRssWatchdog(() => controller.abort(), {});
        let received = 0;
        let lastProgressAt = 0;
        let headChecked = false;
        let headBuf = Buffer.alloc(0);
        const writeStream = fs.createWriteStream(diskPath);
        const gate = new Transform({
            transform(chunk, _enc, cb) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                received += buf.length;
                try { lease?.heartbeat?.(received); } catch {}
                // v6.0 Unit 6 (§6) — ট্র্যাকার টিক (২.৫s থ্রটল; এডিট-গেট
                // ট্র্যাকারের নিজের ২.৮s নিয়মে হয়)।
                const now = Date.now();
                if (typeof onProgress === 'function' && now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
                    lastProgressAt = now;
                    try { onProgress(received, knownLen); } catch {}
                }
                if (received > VIDEO_DOC_MAX_BYTES) {
                    return cb(Object.assign(new Error('ভিডিও 1.8GB-এর বেশি'), { code: 'TOO_BIG' }));
                }
                // v8.0 U16 A5 (G6) — in-stream drift: expected-এর চেয়ে
                // 10% বেশি এলেই থামো। (G1) সাইজ অজানা থাকলে (knownLen
                // 0) blind স্ট্রিম 25MB-এ থামে।
                const drift = sizeGate ? sizeGate.checkDrift({ received, expected: knownLen }) : null;
                if (drift) {
                    return cb(Object.assign(
                        new Error(`ভিডিও ডাউনলোডে সাইজ মিলছে না — পাওয়া ${drift.received} বাইট, দরকার ${drift.expected} বাইট`),
                        { code: 'SIZE_DRIFT', received: drift.received, expected: drift.expected }
                    ));
                }
                if (knownLen === 0 && received > (sizeGate ? sizeGate.UNKNOWN_SIZE_STREAM_CAP_BYTES : 25 * 1000000)) {
                    return cb(Object.assign(
                        new Error('ভিডিওর সাইজ জানা যায়নি — 25MB-এর বেশি blind ডাউনলোড বন্ধ করা হয়েছে'),
                        { code: 'SIZE_UNKNOWN_CAP', received }
                    ));
                }
                if (!headChecked) {
                    headBuf = Buffer.concat([headBuf, buf]);
                    if (headBuf.length < 64) return cb(); // hold until 64 bytes
                    headChecked = true;
                    const head = headBuf.subarray(0, 64).toString('utf8').toLowerCase();
                    if (head.includes('<html') || head.includes('<!doctype')) {
                        return cb(Object.assign(new Error('সার্ভার ভিডিওর বদলে HTML পাঠিয়েছে'), { code: 'NOT_VIDEO' }));
                    }
                    this.push(headBuf);
                    headBuf = Buffer.alloc(0);
                } else {
                    this.push(buf);
                }
                cb();
            },
            flush(cb) {
                if (!headChecked) {
                    headChecked = true;
                    const head = headBuf.subarray(0, 64).toString('utf8').toLowerCase();
                    if (headBuf.length > 0 && (head.includes('<html') || head.includes('<!doctype'))) {
                        return cb(Object.assign(new Error('সার্ভার ভিডিওর বদলে HTML পাঠিয়েছে'), { code: 'NOT_VIDEO' }));
                    }
                    if (headBuf.length > 0) this.push(headBuf);
                    headBuf = Buffer.alloc(0);
                }
                cb();
            },
        });
        await pipeline(stream, gate, writeStream, { signal: controller.signal });
        if (received < 4096) {
            throw Object.assign(new Error('ভিডিও ফাইলটি খুব ছোট'), { code: 'TOO_SMALL' });
        }
        // v6.0 Unit 6 (§6) — শেষ টিক (১০০%): ট্র্যাকার যেন পূর্ণ বার দেখায়।
        if (typeof onProgress === 'function') {
            try { onProgress(received, knownLen || received); } catch {}
        }
        return {
            filePath: diskPath,
            sizeBytes: received,
            mime: contentType.startsWith('video/') ? contentType.split(';')[0] : 'video/mp4',
        };
    } catch (e) {
        unlinkQuiet(diskPath);
        // v5.5-A §3 — pipeline() rejects with Node's ABORT_ERR when
        // the controller aborts (timeout / stall / watchdog / lease):
        // that IS the timeout outcome, not a generic download failure.
        if (e && e.code === 'ABORT_ERR' && controller.signal.aborted) {
            const err = new Error('ডাউনলোড সময়সীমা শেষ হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (e && e.code) throw e;
        const err = new Error(`ভিডিও ডাউনলোড ব্যর্থ: ${String((e && e.message) || e || 'অজানা').slice(0, 120)}`);
        err.code = controller.signal.aborted ? 'DOWNLOAD_TIMEOUT' : 'DOWNLOAD_FAILED';
        throw err;
    } finally {
        clearTimeout(timer);
        if (stopWatchdog) { try { stopWatchdog(); } catch {} }
    }
}

/**
 * Media v5.0 §2 — quality is no longer collapsed (the old
 * `720?720:360` threw 1080p AND 480p away). Accepted: 360/480/720/
 * 1080/1440 (with or without the 'p'); anything else → '360p'.
 */
function parseQuality(quality) {
    const m = String(quality || '').trim().toLowerCase().match(/^(360|480|720|1080|1440)\s*p?$/);
    return m ? `${m[1]}p` : '360p';
}

/**
 * Fetch a YouTube video to a WhatsApp-playable disk file.
 * { url, quality ('360p'|'480p'|'720p'|'1080p'|'1440p'), title, deps } —
 * `deps` lets tests inject a fake yt-dlp / mediaProviders chain.
 * v5.0 §2:
 *  - quality passes through to yt-dlp (real selector, formatPicker) —
 *    1080p/1440p merge via yt-dlp+ffmpeg when no combined format
 *    exists; when the merge path fails, one combined-only retry.
 *  - provider titles are KEPT (yt-dlp/chain `title` beats the input
 *    title; the input title beats nothing — never 'YouTube Video').
 *  - video disk cache (`video:<url>|<quality>` keys, 24h TTL via the
 *    governor): a repeat download is a cache hit, no re-download.
 * Returns { kind:'video'|'document', filePath, sizeBytes, mime, provider,
 *   title, quality, remuxed, cacheHit, cleanupFile }.
 */
async function fetchVideo({ url, quality = '360p', title = '', deps = null, signal = null, lease = null, onProgress = null, onStep = null, confirmed = false } = {}) {
    const videoUrl = String(url || '').trim();
    if (!videoUrl) throw Object.assign(new Error('ভিডিও URL নেই'), { code: 'NO_URL' });
    const q = parseQuality(quality);
    // v5.5-A §3 — the job lease signal (execMod/queue timeout or stall
    // abort) reaches the yt-dlp child via runBinary's signal, and the
    // provider-chain download via downloadVideoToDisk. ffmpeg
    // conversions keep their own 300s timeouts (not lease-aborted).
    const jobSignal = lease?.signal || signal || null;
    // v8.0 U16 A1.7d — fetch-শুরুতে heartbeat: ধীর রেজলভ (yt-dlp
    // প্রাইমারি 120s + merge + chain) stall-টাইমার রি-আর্ম করে —
    // ডাউনলোড-বাইট আসার আগেই।
    try { lease?.heartbeat?.(); } catch {}

    // v7.5 U1 — unified [MEDIA] log: every attempt logs the structured
    // line (provider/req/size/ms; ffprobe/edits are '-' until U3/U4).
    // v7.5 U3 — ffprobe is now REAL (probed WxH per attempt, '-' only
    // when the probe could not read the file). lastProvider rides on
    // the thrown error so the command's fail summary can name the
    // provider.
    const started = Date.now();
    const reqHeight = Number(q.replace(/\D/g, '')) || 360;
    let lastProvider = null;
    let probedWidth = 0;
    let probedHeight = 0;
    const logAttempt = (provider, sizeBytes, ms, ffprobeStr = null) => {
        mediaLog.logMediaLine({
            cmd: '.video', provider, req: q, ffprobe: ffprobeStr || null,
            sizeBytes: sizeBytes || null, edits: null, ms,
        });
    };
    // v7.5 U4 (§3) — ধাপ-সংকেত (merge): কমান্ডের ট্র্যাকারকে জানায়
    // ffmpeg ধাপ শুরু হয়েছে; না থাকলে no-op।
    const step = (s) => { try { if (typeof onStep === 'function') onStep(s); } catch {} };
    // v7.5 U3 — probe one file (deps-injectable for tests, real ffprobe
    // otherwise). Never throws — a failed probe is { width: 0, height: 0 }.
    const probeFile = async (filePath) => {
        try {
            const fn = deps?.probeVideo || ffmpeg.probeVideo;
            const r = await fn(filePath);
            const w = Number(r?.width) || 0;
            const h = Number(r?.height) || 0;
            return { width: w > 0 ? w : 0, height: h > 0 ? h : 0 };
        } catch {
            return { width: 0, height: 0 };
        }
    };
    // v7.5 U3 — the ffprobe truth-gate (§2.2): req >= 720 && actual < 650
    // → REJECT that result (the caller tries the next HD provider).
    // The first PROVEN file (height > 0) is kept as the honest 360p
    // fallback candidate instead of being deleted; an unprovable file
    // (height 0 — not a readable video) is deleted, never served.
    // Returns { accepted, width, height }.
    let fallback = null;
    const gateFile = async (candidatePath, candidateSize, candidateProvider) => {
        const probe = await probeFile(candidatePath);
        // v8.0 U16 A1.7d — ফরম্যাট-প্রোবের পর heartbeat (প্রোব শেষ =
        // রেজলভ এগোচ্ছে — stall-টাইমার রি-আর্ম)।
        try { lease?.heartbeat?.(); } catch {}
        const ffprobeStr = probe.width > 0 && probe.height > 0 ? `${probe.width}x${probe.height}` : null;
        if (reqHeight >= 720 && probe.height < HD_GATE_MIN_HEIGHT) {
            if (probe.height > 0 && !fallback) {
                fallback = { filePath: candidatePath, sizeBytes: candidateSize, provider: candidateProvider, width: probe.width, height: probe.height };
            } else {
                unlinkQuiet(candidatePath);
            }
            return { accepted: false, width: probe.width, height: probe.height, ffprobeStr };
        }
        return { accepted: true, width: probe.width, height: probe.height, ffprobeStr };
    };
    const lastProviderFromError = (e) => {
        const f = e && Array.isArray(e.failures) ? e.failures : null;
        if (f && f.length) return String(f[f.length - 1]?.provider || '-') || '-';
        return '-';
    };

    // v5.0 §2 — video disk cache (was ZERO cache for video).
    // v7.5 U3 (§2) — strict contract key `${videoId}:${height}p:video`
    // (the old `video:<url>|<quality>` key is gone; pre-U3 entries are
    // purged at boot by purgeUnscopedCache). A hit is probed again
    // (cheap, local) so the log + caption carry the REAL height; the
    // stored meta is the fallback when the probe cannot read the file.
    const rawCacheKey = buildVideoCacheKey(videoUrl, q);
    const cacheKey = governor.cacheKeyFor(rawCacheKey);
    const cached = governor.cacheGet(cacheKey);
    if (cached) {
        const hitProbe = await probeFile(cached.filePath);
        const hitHeight = hitProbe.height > 0 ? hitProbe.height
            : (Number(cached.probedHeight) > 0 ? Number(cached.probedHeight) : 0);
        const hitWidth = hitProbe.width > 0 ? hitProbe.width
            : (Number(cached.probedWidth) > 0 ? Number(cached.probedWidth) : 0);
        const hitQuality = probedQualityOf(hitHeight) || q;
        logAttempt('Cache', cached.sizeBytes, Date.now() - started,
            hitWidth > 0 && hitHeight > 0 ? `${hitWidth}x${hitHeight}` : null);
        return {
            kind: cached.sizeBytes <= VIDEO_DIRECT_MAX_BYTES ? 'video' : 'document',
            filePath: cached.filePath,
            sizeBytes: cached.sizeBytes,
            mime: cached.mime || 'video/mp4',
            provider: 'Cache',
            title: title || '',
            quality: hitQuality,
            probedWidth: hitWidth,
            probedHeight: hitHeight,
            honestFallback: reqHeight >= 720 && hitHeight > 0 && hitHeight <= 360,
            remuxed: false,
            ffmpegAvailable: await ffmpeg.probeFfmpeg(),
            cacheHit: true,
            cleanupFile: async () => {},
        };
    }

    const release = await governor.acquireSlot('media');
    try {
        const dir = governor.resolveMediaDir();
        let filePath = null;
        let sizeBytes = 0;
        let provider = 'YtDlp';
        let resolvedTitle = String(title || '').trim();
        let lastError = null;

        // Primary: yt-dlp H.264+AAC straight to the governor media dir.
        // v7.5 U3 — the file is ffprobe-gated before it is accepted.
        const tYt = Date.now();
        try {
            const ytdlpImpl = deps?.ytdlpVideo || ytdlp.downloadYouTubeVideo;
            const r = await ytdlpImpl(videoUrl, {
                timeoutMs: 120000,
                outDir: dir,
                maxMb: 450,
                quality: q,
                signal: jobSignal,
                // v7.5 U4 (§3) — yt-dlp লাইভ টিক (প্রোগ্রেস-টেমপ্লেট)
                // এখন ট্র্যাকারে যায় — প্রাইমারি ধাপে আর অনির্দিষ্ট নয়।
                onProgress,
            });
            if (r && r.kind === 'file' && r.filePath && fs.existsSync(r.filePath)) {
                const sz = Number(r.sizeBytes) || fs.statSync(r.filePath).size;
                // v5.0 §2 — keep the provider title (was discarded).
                if (r.title && String(r.title).trim()) resolvedTitle = String(r.title).trim();
                const gate = await gateFile(r.filePath, sz, 'YtDlp');
                logAttempt('YtDlp', sz, Date.now() - tYt, gate.ffprobeStr);
                lastProvider = 'YtDlp';
                if (gate.accepted) {
                    filePath = r.filePath;
                    sizeBytes = sz;
                    provider = 'YtDlp';
                    probedWidth = gate.width;
                    probedHeight = gate.height;
                }
            } else {
                logAttempt('YtDlp', null, Date.now() - tYt);
            }
        } catch (e) {
            lastError = e;
            lastProvider = 'YtDlp';
            logAttempt('YtDlp', null, Date.now() - tYt);
        }

        // 1080p/1440p merge-path retry: when the bestvideo+bestaudio
        // merge fails (typically: no ffmpeg on the host to merge with),
        // one combined-only attempt before falling to the providers.
        // v7.5 U3 — gated like the primary attempt.
        if (!filePath && (q === '1080p' || q === '1440p')) {
            const tMerge = Date.now();
            try {
                const ytdlpImpl = deps?.ytdlpVideo || ytdlp.downloadYouTubeVideo;
                const r = await ytdlpImpl(videoUrl, {
                    timeoutMs: 120000,
                    outDir: dir,
                    maxMb: 450,
                    quality: q,
                    combinedOnly: true,
                    signal: jobSignal,
                    onProgress,
                });
                if (r && r.kind === 'file' && r.filePath && fs.existsSync(r.filePath)) {
                    const sz = Number(r.sizeBytes) || fs.statSync(r.filePath).size;
                    if (r.title && String(r.title).trim()) resolvedTitle = String(r.title).trim();
                    const gate = await gateFile(r.filePath, sz, 'YtDlp');
                    logAttempt('YtDlp', sz, Date.now() - tMerge, gate.ffprobeStr);
                    lastProvider = 'YtDlp';
                    if (gate.accepted) {
                        filePath = r.filePath;
                        sizeBytes = sz;
                        provider = 'YtDlp';
                        probedWidth = gate.width;
                        probedHeight = gate.height;
                    }
                } else {
                    logAttempt('YtDlp', null, Date.now() - tMerge);
                }
            } catch (e) {
                lastError = e;
                lastProvider = 'YtDlp';
                logAttempt('YtDlp', null, Date.now() - tMerge);
            }
        }

        // Fallback: existing mediaProviders chain → URL → disk stream.
        // v6.0 Unit 6 (§6) — onProgress শুধু এই URL-ডাউনলোড ধাপে টিক
        // করে; উপরের yt-dlp প্রাইমারি ধাপে কোনো টিক-সোর্স নেই, তাই
        // সেই সময় ট্র্যাকার অনির্দিষ্ট অবস্থা (বাইট + সময়) দেখায়।
        if (!filePath) {
            const tChain = Date.now();
            let chainProvider = null;
            try {
                const chain = deps?.mediaProviders || mediaProviders;
                const r = await chain.resolveYouTubeVideo(videoUrl, q, deps?.chainDeps || {});
                chainProvider = (r && r.provider) || 'FormatAPI';
                // v8.0 U16 A1.7d — chain-রেজলভের পর heartbeat (রেজলভ
                // এগোচ্ছে — stall-টাইমার রি-আর্ম, ডাউনলোডের আগে)।
                try { lease?.heartbeat?.(); } catch {}
                const dlUrl = r && (r.download || r.url);
                if (dlUrl) {
                    // v8.0 U16 A5 (G5) — প্রোবের ঘোষিত সাইজ (decimal
                    // MB → bytes): downloadVideoToDisk হেডারেই মেলায়।
                    const declaredSizeBytes = Number(r.sizeMb || 0) > 0 ? Math.round(Number(r.sizeMb) * 1000000) : 0;
                    const dl = await downloadVideoToDisk(dlUrl, { signal: jobSignal, lease, onProgress, declaredSizeBytes });
                    if (r.title && String(r.title).trim()) resolvedTitle = String(r.title).trim();
                    // v7.5 U3 — the chain's file is gated too: a 360p
                    // FormatAPI file can never satisfy a ≥720p request.
                    const gate = await gateFile(dl.filePath, dl.sizeBytes, chainProvider);
                    logAttempt(chainProvider, dl.sizeBytes, Date.now() - tChain, gate.ffprobeStr);
                    lastProvider = chainProvider;
                    if (gate.accepted) {
                        filePath = dl.filePath;
                        sizeBytes = dl.sizeBytes;
                        provider = chainProvider;
                        probedWidth = gate.width;
                        probedHeight = gate.height;
                    }
                } else {
                    lastProvider = chainProvider;
                    logAttempt(chainProvider, null, Date.now() - tChain);
                }
            } catch (e) {
                // v8.0 U16 A5 — step-named size errors are NOT chain
                // failures: they propagate with their code (the caller
                // sends the honest message / confirm card for them).
                if (e && ['SIZE_MISMATCH', 'SIZE_DRIFT', 'SIZE_UNKNOWN_CAP', 'TOO_BIG'].includes(e.code)) throw e;
                lastError = e;
                const lp = chainProvider || lastProviderFromError(e);
                lastProvider = lp;
                logAttempt(lp, null, Date.now() - tChain);
            }
        }

        // v7.5 U3 (§2) — every HD attempt was rejected, but a proven
        // low-quality file exists: send it HONESTLY (probed quality +
        // `আসল কোয়ালিটি` caption) instead of failing the user. The
        // caption never claims the requested HD.
        if (!filePath && fallback) {
            filePath = fallback.filePath;
            sizeBytes = fallback.sizeBytes;
            provider = fallback.provider;
            lastProvider = fallback.provider;
            probedWidth = fallback.width;
            probedHeight = fallback.height;
        }

        if (!filePath) {
            const err = new Error(
                `ভিডিও ডাউনলোড ব্যর্থ: ${String((lastError && lastError.message) || lastError || 'কোনো উৎস পাওয়া যায়নি').slice(0, 120)}`
            );
            err.code = 'NO_PROVIDER';
            err.lastProvider = lastProvider;
            throw err;
        }

        // v8.0 U16 A5 (G2) — ফাইল ডিস্কে আসার পর আসল সাইজে গেট:
        // 100MB-এর বেশি হলে (yt-dlp পথে সাইজ ডাউনলোডের আগেই জানা
        // যায় না — -J প্রোব hot path-এ সিরিয়াল করা হয়নি) ফাইল মুছে
        // হ্যাঁ/না কার্ড — কখনো বিনা-জিজ্ঞাসায় পাঠানো নয়। Resume-এ
        // কমান্ডটি আবার চলে (confirmed=true) — ২ গুণ ব্যান্ডউইথের
        // ট্রেড-অফ, A2-র ডিস্ক-ক্যাশ এলে মিটবে (নোট)।
        if (sizeGate) {
            const decision = sizeGate.decideDownload({ sizeBytes, confirmed });
            if (decision.action === 'confirm') {
                unlinkQuiet(filePath);
                throw sizeGate.sizeConfirmError({
                    kind: 'video',
                    label: resolvedTitle || title,
                    source: provider,
                    sizeBytes,
                    strong: decision.strong,
                    resume: { kind: 'video', url: videoUrl, quality: q, title: resolvedTitle || title },
                });
            }
        }

        // ffmpeg: remux (H.264+AAC) or fast-encode; missing ffmpeg → as-is.
        // v5.0 §2 — conversion is QUALITY-AWARE (no 720p downscale on a
        // 1080p/1440p request); a video-only 1080p/1440p file gets its
        // audio merged in with ffmpeg when one can be fetched.
        // v7.5 U3 — the conversion cap is the PROBED quality, never the
        // requested one (a 720p file fetched for a 1080p request is
        // never upscaled, never re-labelled).
        const probedQuality = probedQualityOf(probedHeight) || q;
        let remuxed = false;
        let convertedInfo = null;
        let reencodeBloated = false; // v8.0 U16 A5 (G3) — re-encode 2×+ বড় হলে আসল ফাইল রাখা হয়েছে
        const hasFfmpeg = await ffmpeg.probeFfmpeg();
        if (hasFfmpeg) {
            const outPath = path.join(dir, `video-final-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
            try {
                // v7.5 U4 (§3) — ffmpeg ধাপ: ট্র্যাকার HD মার্জ দেখায়।
                step('merge');
                const beforeConvertBytes = sizeBytes;
                const conv = await ffmpeg.toWhatsAppMp4(filePath, outPath, { timeoutMs: 300000, quality: probedQuality });
                remuxed = Boolean(conv.remuxed);
                convertedInfo = conv;
                const afterConvertBytes = fs.statSync(outPath).size;
                // v8.0 U16 A5 (G3) — re-encode growth: আউটপুট ইনপুটের
                // 2×+ হলে (লাইভ 15.6→54.4MB) ব্লোটেড ফাইল ফেলে আসলটাই
                // রাখা হয় — কখনো বড় করা ফাইল পাঠানো হয় না।
                const growth = sizeGate
                    ? sizeGate.checkReencodeGrowth({ beforeBytes: beforeConvertBytes, afterBytes: afterConvertBytes })
                    : { grew2x: false, ratio: 0 };
                if (growth.grew2x) {
                    try { console.log(`[VIDEO] re-encode grew ${growth.ratio}x (${beforeConvertBytes} -> ${afterConvertBytes}) — keeping original`); } catch {}
                    unlinkQuiet(outPath);
                    reencodeBloated = true;
                } else {
                    unlinkQuiet(filePath);
                    filePath = outPath;
                    sizeBytes = afterConvertBytes;
                }
            } catch {
                // Conversion failed — keep the original file, never crash.
            }
        }

        // v7.5 U3 — final truth check on the file that will actually be
        // sent (conversion can change it). A readable probe replaces
        // the attempt values; an unreadable one keeps them.
        const finalProbe = await probeFile(filePath);
        if (finalProbe.height > 0) {
            probedWidth = finalProbe.width;
            probedHeight = finalProbe.height;
        }

        if (!sizeBytes || sizeBytes < 4096) {
            unlinkQuiet(filePath);
            throw Object.assign(new Error('ভিডিও ফাইলটি খুব ছোট'), { code: 'TOO_SMALL', lastProvider: provider });
        }
        if (sizeBytes > VIDEO_DOC_MAX_BYTES) {
            unlinkQuiet(filePath);
            throw Object.assign(new Error('ভিডিও 1.8GB-এর বেশি'), { code: 'TOO_BIG', lastProvider: provider });
        }

        // v5.0 §2 — video-only 1080p/1440p: fetch audio and merge
        // (`-i v -i a -c copy -movflags +faststart`). Best-effort: a
        // failed merge keeps the playable video-only file, never crashes.
        // v7.5 U3 — the merge runs on the PROBED quality (a 720p file
        // fetched for a 1080p request needs no 1080p audio merge).
        const finalQuality = probedQualityOf(probedHeight) || q;
        if (hasFfmpeg && (finalQuality === '1080p' || finalQuality === '1440p') && convertedInfo && !convertedInfo.audio) {
            try {
                const ytdlpAudio = deps?.ytdlpAudio || ytdlp.downloadYouTubeAudio;
                const audio = await ytdlpAudio(videoUrl, { timeoutMs: 60000, signal: jobSignal });
                if (audio && audio.filePath && fs.existsSync(audio.filePath)) {
                    const mergedPath = path.join(dir, `video-merged-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
                    await ffmpeg.mergeVideoAudio(filePath, audio.filePath, mergedPath, { timeoutMs: 300000 });
                    if (fs.existsSync(mergedPath) && fs.statSync(mergedPath).size >= 4096) {
                        unlinkQuiet(filePath);
                        filePath = mergedPath;
                        sizeBytes = fs.statSync(mergedPath).size;
                    } else {
                        unlinkQuiet(mergedPath);
                    }
                    try { await audio.cleanupFile?.(); } catch {}
                }
            } catch (e) {
                console.warn('[VIDEO] 1080p+ audio merge skipped:', String((e && e.message) || e).slice(0, 100));
            }
        }

        // v5.0 §2 — store in the video disk cache (copy; the working
        // file is still the caller's to clean up). >200MB never caches
        // (governor cap) — cachePut just returns null then.
        // v7.5 U3 (§2) — stored under the PROBED height's contract key
        // (a 360p file fetched for a 1080p request is filed as 360p,
        // so a later 1080p request retries HD instead of re-serving
        // the 360p file), with the ffprobe truth in the entry meta.
        const storeKey = buildVideoCacheKey(videoUrl, finalQuality);
        try {
            governor.cachePut(governor.cacheKeyFor(storeKey), filePath, {
                mime: 'video/mp4', scope: storeKey, probedHeight, probedWidth,
            });
        } catch {}
        // An unused fallback candidate is temp trash — remove it now
        // (the sweeper would get it within 30 min anyway).
        if (fallback && fallback.filePath !== filePath) unlinkQuiet(fallback.filePath);

        const kind = sizeBytes <= VIDEO_DIRECT_MAX_BYTES ? 'video' : 'document';
        return {
            kind,
            filePath,
            sizeBytes,
            mime: 'video/mp4',
            provider,
            title: resolvedTitle,
            quality: finalQuality,
            probedWidth,
            probedHeight,
            honestFallback: reqHeight >= 720 && probedHeight > 0 && probedHeight <= 360,
            remuxed,
            reencodeBloated,
            ffmpegAvailable: hasFfmpeg,
            cacheHit: false,
            cleanupFile: async () => { unlinkQuiet(filePath); },
        };
    } finally {
        try { release(); } catch {}
    }
}

module.exports = {
    VIDEO_DIRECT_MAX_BYTES,
    VIDEO_DOC_MAX_BYTES,
    VIDEO_DOWNLOAD_TIMEOUT_MS,
    HD_GATE_MIN_HEIGHT,
    probedQualityOf,
    buildVideoCacheKey,
    videoIdOf,
    parseQuality,
    downloadVideoToDisk,
    fetchVideo,
};
