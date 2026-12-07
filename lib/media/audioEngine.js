'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — .play / .song audio engine v4.0
 * (Media v4.0 §3.1, §3.3, §3.4).
 *
 * Kills the old "memory-safe link-only" behaviour: every audio result is
 * delivered as a REAL file on disk through the resource governor and sent
 * directly in WhatsApp — never a link card because of RAM.
 *
 *  - resolve: lib/mediaResolve.resolveAudio (Wave+Tail chain) → URL or
 *    file. URL results are stream-downloaded to the governor media dir
 *    (never a whole Buffer in RAM); file results (yt-dlp / SoundCloud)
 *    are moved into the governor media dir.
 *  - 200MB disk LRU cache: the same song again costs <1s (cache hit
 *    skips the whole resolve chain).
 *  - VOICE NOTE: ffmpeg converts the track to WhatsApp-native Opus PTT
 *    (48k / mono / 48kHz) — never an MP3 labelled as a voice note.
 *  - All sends use a disk path ({audio:{url: diskPath}}), so Baileys
 *    streams from disk instead of the bot buffering the whole file.
 */

const axios = require('axios');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const netGuard = (() => {
    try { return require('../core/netGuard'); } catch { return null; }
})();

const governor = require('./resourceGovernor');
const ffmpeg = require('./ffmpeg');
const mediaResolve = require('../mediaResolve');

// v8.0 U16 A5 — shared size/quality gate (G0 decimal MB, G3 audio MAX).
const sizeGate = (() => {
    try { return require('./sizeGate'); } catch { return null; }
})();

const MAX_AUDIO_BYTES = sizeGate ? 16 * sizeGate.MB : 16 * 1000000; // 16MB decimal SI (G0; was 16 MiB)
// v8.0 U14 (§6) — ন্যূনতম বিটরেট: এর নিচের অডিও (লাইভ: Paisa ~47kbps,
// FormatAPI) আরেক প্রোভাইডার দিয়ে একবার রিট্রাই হয়।
const MIN_AUDIO_BITRATE_KBPS = 64;
// v8.0 U16 A5 (G3) — সর্বোচ্চ বিটরেট: এর বেশি হলে 128k-এ নামিয়ে
// পাঠানো হয় (লাইভ Banjaara 329kbps → 13.8MB; 128k-এ ~5.4MB)।
const MAX_AUDIO_BITRATE_KBPS = sizeGate ? sizeGate.MAX_AUDIO_BITRATE_KBPS : 128;
const AUDIO_DOWNLOAD_TIMEOUT_MS = 90 * 1000;
// v6.0 Unit 6 (§6) — স্ট্রিমের ভেতরে onProgress টিকের থ্রটল
// (videoEngine/apkEngine-এর মতো; এডিট-গেট ট্র্যাকারের নিজের)।
const PROGRESS_THROTTLE_MS = 2500;
const OPUS_TIMEOUT_MS = 120 * 1000;

/** Move a file into `dir` (rename, copy+unlink fallback for EXDEV). */
function moveIntoDir(srcPath, dir, nameHint) {
    // v8.0 U1 (§1.1) — `.part` সোর্স কখনো কপি করা যাবে না (21:30
    // ENOENT-এর ক্লাস): rename/copy — কোনোটাই নয়, সৎভাবে থামো।
    // ytdlp-র after_move + ফিল্টার করা finder মানে `.part` এখানে
    // আসার কথা নয় — এটা ডিফেন্স-ইন-ডেপথ গার্ড।
    if (/\.part/i.test(String(srcPath || ''))) {
        throw Object.assign(new Error('অডিও .part ফাইল কপি করা যাবে না'), { code: 'PART_FILE_REFUSED' });
    }
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const dest = path.join(dir, nameHint || path.basename(srcPath));
    try {
        fs.renameSync(srcPath, dest);
        return dest;
    } catch {
        fs.copyFileSync(srcPath, dest);
        try { fs.unlinkSync(srcPath); } catch {}
        return dest;
    }
}

function unlinkQuiet(p) {
    try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {}
}

/**
 * v8.0 U10 — লগের জন্য URL-এর নিরাপদ রূপ: host + path মাত্র।
 * প্রোভাইডারের ডাউনলোড-URL-এ সই করা query (টোকেন/মেয়াদ) থাকতে
 * পারে বলে query + fragment কখনো লগ হয় না। mediaProviders-এ
 * একই নিয়মের জমজ আছে (দুটোই ছোট, স্থিতিশীল সহায়ক)।
 */
function urlHostPathForLog(rawUrl) {
    try {
        const u = new URL(String(rawUrl || ''));
        return `${u.host}${u.pathname || '/'}`;
    } catch {
        return String(rawUrl || '').split(/[?#]/)[0].slice(0, 120) || '(no-url)';
    }
}

/**
 * Stream-download a remote media URL to the governor media dir.
 * Guards: 2.5x disk gate (known size), RSS watchdog (>50MB n/a here —
 * audio is <=16MB), content-type must be audio/* (or octet-stream with a
 * non-HTML first chunk), hard 16MB cap, never a whole Buffer in RAM.
 * Returns { filePath, sizeBytes, mime }.
 */
/**
 * Stream-download a remote media URL to the governor media dir.
 * Guards: 2.5x disk gate (known size), RSS watchdog (>50MB n/a here —
 * audio is <=16MB), content-type must be audio/* (or octet-stream with a
 * non-HTML first chunk), hard 16MB cap, never a whole Buffer in RAM.
 * Returns { filePath, sizeBytes, mime }.
 *
 * v5.5-A §3 — pipeline() replaces the hand-rolled stream wiring
 * (data/drain/end/error listeners + writeDone promise). The gate
 * Transform does the 16MB cap + HTML guard + lease heartbeat;
 * pipeline destroys both streams on any error/abort. signal/lease
 * feed the same controller (a stall abort or job timeout destroys
 * the stream mid-flight — the old race never cancelled anything).
 */
async function downloadAudioToDisk(url, { title = '', timeoutMs = AUDIO_DOWNLOAD_TIMEOUT_MS, signal, lease, httpGet, onProgress } = {}) {
    const dir = governor.resolveMediaDir();
    const safeName = `audio-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`;
    const diskPath = path.join(dir, safeName);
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
            throw Object.assign(new Error('অডিও স্ট্রিম পাওয়া যায়নি'), { code: 'DOWNLOAD_FAILED' });
        }
        const contentType = String(res?.headers?.['content-type'] || '').toLowerCase();
        const knownLen = Number(res?.headers?.['content-length']) || 0;
        if (knownLen > MAX_AUDIO_BYTES) {
            throw Object.assign(new Error('অডিও 16MB-এর বেশি'), { code: 'TOO_BIG' });
        }
        if (knownLen > 0) {
            const gate = governor.checkDiskFor(knownLen, dir);
            if (!gate.ok) throw Object.assign(new Error('ডিস্কে জায়গা কম'), { code: 'DISK_FULL' });
        }
        if (contentType && !/^(audio\/|video\/|application\/octet-stream)/.test(contentType)) {
            throw Object.assign(new Error(`অডিও নয় (content-type: ${contentType})`), { code: 'NOT_AUDIO' });
        }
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
                // v6.0 Unit 6 (§6) — ট্র্যাকার টিক (২.৫s থ্রটল)।
                const now = Date.now();
                if (typeof onProgress === 'function' && now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
                    lastProgressAt = now;
                    try { onProgress(received, knownLen); } catch {}
                }
                if (received > MAX_AUDIO_BYTES) {
                    return cb(Object.assign(new Error('অডিও 16MB-এর বেশি'), { code: 'TOO_BIG' }));
                }
                // v8.0 U16 A5 (G6) — in-stream drift: expected-এর চেয়ে
                // 10% বেশি এলেই থামো (অডিও 16MB ক্যাপের ভেতরেও)।
                const drift = sizeGate ? sizeGate.checkDrift({ received, expected: knownLen }) : null;
                if (drift) {
                    return cb(Object.assign(
                        new Error(`অডিও ডাউনলোডে সাইজ মিলছে না — পাওয়া ${drift.received} বাইট, দরকার ${drift.expected} বাইট`),
                        { code: 'SIZE_DRIFT', received: drift.received, expected: drift.expected }
                    ));
                }
                if (!headChecked) {
                    headBuf = Buffer.concat([headBuf, buf]);
                    if (headBuf.length < 64) return cb(); // hold until 64 bytes
                    headChecked = true;
                    const head = headBuf.subarray(0, 64).toString('utf8').toLowerCase();
                    if (head.includes('<html') || head.includes('<!doctype')) {
                        return cb(Object.assign(new Error('সার্ভার অডিওর বদলে HTML পাঠিয়েছে'), { code: 'NOT_AUDIO' }));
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
                        return cb(Object.assign(new Error('সার্ভার অডিওর বদলে HTML পাঠিয়েছে'), { code: 'NOT_AUDIO' }));
                    }
                    if (headBuf.length > 0) this.push(headBuf);
                    headBuf = Buffer.alloc(0);
                }
                cb();
            },
        });
        await pipeline(stream, gate, writeStream, { signal: controller.signal });
        if (received < 4096) {
            throw Object.assign(new Error('অডিও ফাইলটি খুব ছোট (4KB-এর কম)'), { code: 'TOO_SMALL' });
        }
        // v6.0 Unit 6 (§6) — শেষ টিক (১০০%)।
        if (typeof onProgress === 'function') {
            try { onProgress(received, knownLen || received); } catch {}
        }
        return {
            filePath: diskPath,
            sizeBytes: received,
            mime: contentType.startsWith('audio/') ? contentType.split(';')[0] : 'audio/mpeg',
        };
    } catch (e) {
        unlinkQuiet(diskPath);
        // v8.0 U10 — HTTP-এররে (যেমন FormatAPI ফাইলে 403) আসল URL
        // লগে: শুধু 'Request failed with status code 403' থাকলে
        // কোন ফাইল 403 দিল তা ধরা যায় না। host+path মাত্র
        // (query-তে টোকেন থাকতে পারে বলে বাদ); এররে httpStatus /
        // downloadUrl বসে যাতে কলারও দেখতে পায়।
        const httpStatus = Number(e?.response?.status) || 0;
        if (httpStatus) {
            const safeUrl = urlHostPathForLog(url);
            try { console.log(`[MEDIA] download HTTP ${httpStatus} url=${safeUrl}`); } catch {}
            try { e.httpStatus = httpStatus; e.downloadUrl = safeUrl; } catch {}
        }
        // v5.5-A §3 — pipeline() rejects with Node's ABORT_ERR when
        // the controller aborts (timeout / stall / watchdog / lease):
        // that IS the timeout outcome, not a generic download failure.
        if (e && e.code === 'ABORT_ERR' && controller.signal.aborted) {
            const err = new Error('ডাউনলোড সময়সীমা শেষ হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (e && e.code) throw e;
        const err = new Error(`অডিও ডাউনলোড ব্যর্থ: ${String((e && e.message) || e || 'অজানা').slice(0, 120)}`);
        err.code = controller.signal.aborted ? 'DOWNLOAD_TIMEOUT' : 'DOWNLOAD_FAILED';
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Resolve + fetch an audio track to a disk file.
 * { url, title, query, deps } — `deps` is forwarded to mediaResolve
 * (tests inject fake providers). Cache key: the video URL.
 * Returns { kind:'file', filePath, sizeBytes, mime, provider, title,
 *   cacheHit, cleanupFile }.
 */
async function fetchAudio({ url, title = '', query = '', deps = null, signal = null, lease = null, onProgress = null } = {}) {
    const videoUrl = String(url || '').trim();
    if (!videoUrl) throw Object.assign(new Error('অডিও URL নেই'), { code: 'NO_URL' });
    const cacheKey = governor.cacheKeyFor(`audio:${videoUrl}`);
    // v5.5-A §3 — the job lease signal reaches the URL download via
    // downloadAudioToDisk; yt-dlp file results already completed
    // before this point (mediaResolve owns their timeouts).
    const jobSignal = lease?.signal || signal || null;
    const cached = governor.cacheGet(cacheKey);
    if (cached) {
        // v8.0 U14 (§6) — cached low-bitrate file is NOT served: fall
        // through to a fresh resolve (its cachePut overwrites this entry
        // with the same key). Probe unknown (0) → serve as before.
        const cachedKbps = await probeAudioBitrateKbps(cached.filePath);
        if (!(cachedKbps > 0 && cachedKbps < MIN_AUDIO_BITRATE_KBPS)) {
            // v8.0 U16 A5 (G3) — cached high-bitrate ফাইলও normalize
            // হয় (128k-এর বেশি হলে 128k-এ নামিয়ে ক্যাশ আপডেট)।
            if (cachedKbps > MAX_AUDIO_BITRATE_KBPS) {
                const normalized = await normalizeAudioBitrate(cached.filePath, { bitrateKbps: cachedKbps });
                if (normalized.transcoded) {
                    try { governor.cachePut(cacheKey, normalized.filePath, { mime: 'audio/mpeg', scope: 'audio' }); } catch {}
                    return {
                        kind: 'file',
                        filePath: normalized.filePath,
                        sizeBytes: normalized.sizeBytes,
                        mime: 'audio/mpeg',
                        provider: 'Cache',
                        title,
                        cacheHit: true,
                        bitrateKbps: normalized.bitrateKbps,
                        cleanupFile: async () => {},
                    };
                }
            }
            return {
                kind: 'file',
                filePath: cached.filePath,
                sizeBytes: cached.sizeBytes,
                // v5.0 §2 — stored mime, never hardcoded 'audio/mpeg'
                // (m4a/webm hits used to lie about their container).
                mime: cached.mime || 'audio/mpeg',
                provider: 'Cache',
                title,
                cacheHit: true,
                bitrateKbps: cachedKbps,
                cleanupFile: async () => {},
            };
        }
        console.log(`[AUDIO] cached file low-bitrate bitrateKbps=${cachedKbps} — re-resolving instead of serving it`);
    }

    const release = await governor.acquireSlot('media');
    try {
        // v8.0 U14 (§6) — resolve → local file, one attempt (extracted so
        // the bitrate gate can retry it once with a provider excluded).
        async function resolveToFile(excludeProviders) {
            // v5.0 §2 — resultCache: a repeat resolve of the same videoId
            // within 10 min returns from the in-memory cache (<1s, no
            // provider calls). Disk cache above already covers the URL hit.
            // A retry MUST bypass it (resolveCacheKey does not include
            // exclusions — a cached hit would return the excluded
            // provider's result again).
            const result = await mediaResolve.resolveAudio(videoUrl, {
                title: title || query,
                query,
                deps: deps || undefined,
                resultCache: !excludeProviders.length,
                excludeProviders: excludeProviders.length ? excludeProviders : undefined,
                // v8.0 U16 A1.7d — lease রেজলভারেও যায়: ধীর রেজলভে
                // (প্রোভাইডার-সারি) heartbeat-ই stall-টাইমার রি-আর্ম
                // করে — শুধু ডাউনলোড-বাইটে নয়।
                lease: lease || null,
                // v7.5 U4 (§3) — yt-dlp/SoundCloud ফাইল-ফলাফলেও লাইভ টিক
                // (আগে শুধু URL-ডাউনলোড ধাপে টিক ছিল)।
                onProgress,
            });
            if (!result) throw Object.assign(new Error('কোনো সার্ভার অডিও দেয়নি'), { code: 'NO_PROVIDER' });

            const dir = governor.resolveMediaDir();
            let filePath;
            let sizeBytes;
            let mime = result.mime || 'audio/mpeg';

            if (result.kind === 'file' && result.filePath) {
                // yt-dlp / SoundCloud already wrote a disk file (possibly in
                // os.tmpdir() — tmpfs on Railway). Move it under the governor.
                const ext = path.extname(result.filePath) || '.mp3';
                filePath = moveIntoDir(result.filePath, dir, `audio-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`);
                try {
                    sizeBytes = fs.statSync(filePath).size;
                } catch {
                    sizeBytes = Number(result.sizeBytes) || 0;
                }
                if (result.cleanupFile) { try { await result.cleanupFile(); } catch {} }
            } else if (result.kind === 'url' && result.url) {
                // v6.0 Unit 6 (§6) — onProgress শুধু এই URL-ডাউনলোড ধাপে
                // টিক করে; yt-dlp/SoundCloud ফাইল-ফলাফল আগেই ডিস্কে লেখা
                // থাকে, তাই সেই সময় ট্র্যাকার অনির্দিষ্ট অবস্থা দেখায়।
                const dl = await downloadAudioToDisk(result.url, { title, signal: jobSignal, lease, onProgress });
                filePath = dl.filePath;
                sizeBytes = dl.sizeBytes;
                mime = dl.mime;
            } else {
                throw Object.assign(new Error('অডিও রেজলভ ব্যর্থ'), { code: 'NO_PROVIDER' });
            }

            if (!sizeBytes || sizeBytes < 4096) {
                unlinkQuiet(filePath);
                throw Object.assign(new Error('অডিও ফাইলটি খুব ছোট'), { code: 'TOO_SMALL' });
            }
            if (sizeBytes > MAX_AUDIO_BYTES) {
                unlinkQuiet(filePath);
                throw Object.assign(new Error('অডিও 16MB-এর বেশি'), { code: 'TOO_BIG' });
            }
            return {
                filePath, sizeBytes, mime,
                provider: result.provider || 'FormatAPI',
                title: result.title || title,
                cleanupFile: async () => { unlinkQuiet(filePath); },
            };
        }

        let out = await resolveToFile([]);
        let bitrateKbps = await probeAudioBitrateKbps(out.filePath);
        // v8.0 U14 (§6) — <64kbps (and >0 — 0 means the probe could not
        // tell) → retry ONCE with the offending provider excluded. The
        // retry failing or also low → deliver the ORIGINAL, best-effort.
        if (bitrateKbps > 0 && bitrateKbps < MIN_AUDIO_BITRATE_KBPS) {
            console.log(`[AUDIO] low-bitrate provider=${out.provider} bitrateKbps=${bitrateKbps} — retrying without it`);
            try {
                const retry = await resolveToFile([out.provider]);
                const retryKbps = await probeAudioBitrateKbps(retry.filePath);
                if (retryKbps === 0 || retryKbps >= MIN_AUDIO_BITRATE_KBPS) {
                    try { await out.cleanupFile(); } catch {}
                    out = retry;
                    bitrateKbps = retryKbps;
                } else {
                    console.log(`[AUDIO] retry also low-bitrate provider=${retry.provider} bitrateKbps=${retryKbps} — delivering the original (best-effort)`);
                    try { await retry.cleanupFile(); } catch {}
                }
            } catch (retryErr) {
                console.log(`[AUDIO] low-bitrate retry failed (${retryErr?.message || 'error'}) — delivering the original (best-effort)`);
            }
        }

        // v8.0 U16 A5 (G3) — MAX bitrate: 128kbps-এর বেশি হলে 128k-এ
        // নামিয়ে পাঠানো হয় (লাইভ Banjaara 329kbps → 13.8MB; 128k-এ
        // ~5.4MB)। ffmpeg না থাকলে / normalize ব্যর্থ হলে আসল ফাইলই
        // যায় (best-effort — কখনো ব্লক নয়)। ক্যাশে normalized ফাইলই ওঠে।
        const normalized = await normalizeAudioBitrate(out.filePath, { bitrateKbps });
        if (normalized.transcoded) {
            try { await out.cleanupFile(); } catch {}
            out = { ...out, filePath: normalized.filePath, sizeBytes: normalized.sizeBytes, mime: 'audio/mpeg' };
            bitrateKbps = normalized.bitrateKbps;
        }

        // v7.5 U3 (§2) — audio key `audio:<url>` is KEPT un-scoped by
        // mode on purpose: ptt/file/url are delivery modes of the SAME
        // bytes, so a `:<mode>` suffix would triple-store identical
        // audio. `scope: 'audio'` marks the entry as post-U3 so the
        // boot purge keeps it.
        governor.cachePut(cacheKey, out.filePath, { mime: out.mime, scope: 'audio' });
        return {
            kind: 'file',
            filePath: out.filePath,
            sizeBytes: out.sizeBytes,
            mime: out.mime,
            provider: out.provider,
            title: out.title,
            cacheHit: false,
            bitrateKbps,
            cleanupFile: async () => { unlinkQuiet(out.filePath); },
        };
    } finally {
        try { release(); } catch {}
    }
}

// v8.0 U16 A5 (G3) — normalize an audio file DOWN to MAX bitrate.
// Returns { filePath, sizeBytes, bitrateKbps, transcoded }. Never
// throws, never up-encodes: below-or-at MAX, unknown bitrate (0),
// missing ffmpeg, or any transcode failure → the original file,
// transcoded:false (caller serves it best-effort).
async function normalizeAudioBitrate(filePath, { bitrateKbps = 0 } = {}) {
    const kbps = Number(bitrateKbps) || 0;
    if (!(kbps > MAX_AUDIO_BITRATE_KBPS)) return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
    try {
        if (typeof ffmpeg?.toAudioAtBitrate !== 'function') return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
        if (!(await ffmpeg.probeFfmpeg())) return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
    } catch {
        return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
    }
    const dir = governor.resolveMediaDir();
    const outPath = path.join(dir, `audio-128k-${Date.now()}-${Math.random().toString(16).slice(2)}.mp3`);
    try {
        await ffmpeg.toAudioAtBitrate(filePath, outPath, { bitrateKbps: MAX_AUDIO_BITRATE_KBPS });
        const st = fs.statSync(outPath);
        if (!st.isFile() || st.size < 4096) {
            unlinkQuiet(outPath);
            return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
        }
        const newKbps = await probeAudioBitrateKbps(outPath);
        try { console.log(`[AUDIO] normalized bitrate ${kbps} -> ${newKbps || MAX_AUDIO_BITRATE_KBPS}kbps size=${st.size}`); } catch {}
        return { filePath: outPath, sizeBytes: st.size, bitrateKbps: newKbps || MAX_AUDIO_BITRATE_KBPS, transcoded: true };
    } catch (e) {
        unlinkQuiet(outPath);
        try { console.log(`[AUDIO] normalize failed (${String((e && e.message) || e).slice(0, 80)}) — serving original`); } catch {}
        return { filePath, sizeBytes: 0, bitrateKbps: kbps, transcoded: false };
    }
}

// v8.0 U14 (§6) — ffprobe bitrate, never throws (0 = unknown → gate skips).
async function probeAudioBitrateKbps(filePath) {
    try {
        if (typeof ffmpeg?.probeAudio !== 'function') return 0;
        const p = await ffmpeg.probeAudio(filePath);
        return Number(p?.bitrateKbps) || 0;
    } catch {
        return 0;
    }
}

/**
 * Convert a local audio file to WhatsApp-native voice-note Opus.
 * Returns { filePath, sizeBytes, seconds } or { ok:false, code } when
 * ffmpeg is unavailable (caller falls back to a normal audio send + one
 * honest line — never a crash, never an MP3 labelled as a voice note).
 */
async function toVoiceNote({ filePath, durationSec = 0 } = {}) {
    if (!filePath || !fs.existsSync(filePath)) {
        return { ok: false, code: 'NO_FILE' };
    }
    const hasFfmpeg = await ffmpeg.probeFfmpeg();
    if (!hasFfmpeg) return { ok: false, code: 'FFMPEG_UNAVAILABLE' };
    const dir = governor.resolveMediaDir();
    const outPath = path.join(dir, `ptt-${Date.now()}-${Math.random().toString(16).slice(2)}.opus`);
    try {
        await ffmpeg.toOpusPtt(filePath, outPath, { timeoutMs: OPUS_TIMEOUT_MS });
        const sizeBytes = fs.statSync(outPath).size;
        if (!sizeBytes) {
            unlinkQuiet(outPath);
            return { ok: false, code: 'CONVERT_FAILED' };
        }
        return {
            ok: true,
            filePath: outPath,
            sizeBytes,
            seconds: Math.max(1, Math.round(Number(durationSec) || 0)),
            cleanupFile: async () => { unlinkQuiet(outPath); },
        };
    } catch (e) {
        unlinkQuiet(outPath);
        return { ok: false, code: 'CONVERT_FAILED', error: String((e && e.message) || e).slice(0, 120) };
    }
}

module.exports = {
    MAX_AUDIO_BYTES,
    MAX_AUDIO_BITRATE_KBPS,
    AUDIO_DOWNLOAD_TIMEOUT_MS,
    OPUS_TIMEOUT_MS,
    moveIntoDir,
    downloadAudioToDisk,
    fetchAudio,
    toVoiceNote,
    // v8.0 U16 A5 — test hook: 128kbps নরমালাইজেশন (MAX gate)।
    normalizeAudioBitrate,
};
