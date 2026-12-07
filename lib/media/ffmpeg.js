'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — FFmpeg helper (Media v4.0 §3).
 *
 * The bot shells out to the system `ffmpeg` binary (same as
 * lib/converter.js / lib/voiceEngine.js / lib/waVideo.js). Presence on the
 * host is NOT guaranteed — Railway's Nixpacks Node image does not install
 * it by default, so `nixpacks.toml` declares it AND every call here
 * degrades gracefully: `probeFfmpeg()` tells the engines whether the
 * binary exists, and a missing binary rejects with FFMPEG_UNAVAILABLE
 * instead of crashing the process.
 *
 * No new dependencies (child_process only).
 */

const { spawn } = require('node:child_process');

let cachedProbe = null; // null = unprobed, true/false = probed result
let probePromise = null;

let cachedVersion = null; // null = unprobed, { available, version } = probed
let versionPromise = null;

/**
 * AUDIT-FIX (2026-12-01) — `ffmpeg -version`-এর প্রথম লাইন ফেরত দেয়:
 * `{ available: true, version: 'ffmpeg version 6.1.1-…' }` বা
 * `{ available: false, version: null }` — কখনো throw করে না, কখনো
 * silent নয় (বুট লগ + `.doctor --deep` এই তথ্য দেখায়)।
 */
function getFfmpegVersion() {
    if (cachedVersion !== null) return Promise.resolve(cachedVersion);
    if (versionPromise) return versionPromise;
    versionPromise = new Promise((resolve) => {
        let done = false;
        let out = '';
        const finish = (result) => {
            if (done) return;
            done = true;
            cachedVersion = result;
            // version জানা থাকলে probe-ও জানা: একই বাইনারি, দ্বিতীয় spawn নয়।
            if (result.available && cachedProbe === null) cachedProbe = true;
            resolve(result);
        };
        let child = null;
        try {
            child = spawn('ffmpeg', ['-version'], { windowsHide: true });
        } catch {
            return finish({ available: false, version: null });
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            finish({ available: false, version: null });
        }, 5000);
        if (timer.unref) timer.unref();
        child.stdout?.on('data', (chunk) => { out += chunk.toString(); if (out.length > 4096) out = out.slice(0, 4096); });
        child.on('error', () => { clearTimeout(timer); finish({ available: false, version: null }); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return finish({ available: false, version: null });
            const first = String(out || '').split('\n')[0]?.trim() || '';
            finish({ available: first.length > 0, version: first || null });
        });
    });
    return versionPromise;
}

/** For tests only: forget the cached version result. */
function _resetVersionCache() {
    cachedVersion = null;
    versionPromise = null;
}

/** True when a working `ffmpeg` binary answers `-version` (cached). */
function probeFfmpeg() {
    if (cachedProbe !== null) return Promise.resolve(cachedProbe);
    if (probePromise) return probePromise;
    probePromise = new Promise((resolve) => {
        let done = false;
        const finish = (ok) => {
            if (done) return;
            done = true;
            cachedProbe = ok;
            resolve(ok);
        };
        let child = null;
        try {
            child = spawn('ffmpeg', ['-version'], { windowsHide: true });
        } catch {
            return finish(false);
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            finish(false);
        }, 5000);
        if (timer.unref) timer.unref();
        child.on('error', () => { clearTimeout(timer); finish(false); });
        child.on('close', (code) => {
            clearTimeout(timer);
            finish(code === 0);
        });
    });
    return probePromise;
}

/** For tests only: forget the cached probe result. */
function _resetProbeCache() {
    cachedProbe = null;
    probePromise = null;
}

/**
 * Run ffmpeg with `args`. Resolves on exit 0; rejects with an Error
 * (code FFMPEG_UNAVAILABLE when the binary is missing, FFMPEG_FAILED
 * otherwise) carrying the last stderr lines. `timeoutMs` kills the run.
 */
function runFfmpeg(args, { timeoutMs = 120000 } = {}) {
    return new Promise((resolve, reject) => {
        let child = null;
        try {
            child = spawn('ffmpeg', args, { windowsHide: true });
        } catch (e) {
            const err = new Error('ffmpeg binary not available');
            err.code = 'FFMPEG_UNAVAILABLE';
            return reject(err);
        }
        let errText = '';
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            const err = new Error('ffmpeg timed out');
            err.code = 'FFMPEG_TIMEOUT';
            reject(err);
        }, timeoutMs);
        if (timer.unref) timer.unref();
        child.stderr.on('data', (chunk) => {
            errText += chunk.toString();
            if (errText.length > 8192) errText = errText.slice(-8192);
        });
        child.on('error', (e) => {
            clearTimeout(timer);
            const err = new Error(
                e && e.code === 'ENOENT' ? 'ffmpeg binary not available' : `ffmpeg spawn failed: ${e.message}`
            );
            err.code = e && e.code === 'ENOENT' ? 'FFMPEG_UNAVAILABLE' : 'FFMPEG_FAILED';
            reject(err);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) return resolve();
            const tail = errText.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`;
            const err = new Error(tail);
            err.code = 'FFMPEG_FAILED';
            reject(err);
        });
    });
}

/**
 * v7.5 U3 (§2) — ffprobe truth-gate: the REAL width/height of a file.
 * `ffprobe -v error -select_streams v:0 -show_entries
 * stream=width,height -of json <file>` — the exact command the
 * directive mandates. Never throws: any failure (missing binary,
 * timeout, bad JSON, no video stream, not a video at all) resolves
 * `{ width: 0, height: 0 }` — callers treat 0 as "unknown", never as
 * a real resolution. No caching: the probe must reflect the file as
 * it is right now (a converted file can differ from its source).
 * Lives HERE (not a new truthGate.js): ffmpeg.js already owns every
 * media probe (inspectMedia) and the spawn/timeout/graceful-degrade
 * patterns, and ffprobe ships inside the same Debian `ffmpeg`
 * package — one module owns "what is this file".
 */
function probeVideo(filePath, { timeoutMs = 10000 } = {}) {
    const file = String(filePath || '').trim();
    if (!file) return Promise.resolve({ width: 0, height: 0 });
    return new Promise((resolve) => {
        const done = (result) => resolve(result);
        let out = '';
        let child = null;
        try {
            child = spawn('ffprobe', [
                '-v', 'error', '-select_streams', 'v:0',
                '-show_entries', 'stream=width,height',
                '-of', 'json', file,
            ], { windowsHide: true });
        } catch {
            return done({ width: 0, height: 0 });
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            done({ width: 0, height: 0 });
        }, timeoutMs);
        if (timer.unref) timer.unref();
        child.stdout?.on('data', (chunk) => {
            out += chunk.toString();
            if (out.length > 8192) out = out.slice(0, 8192);
        });
        child.on('error', () => { clearTimeout(timer); done({ width: 0, height: 0 }); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return done({ width: 0, height: 0 });
            try {
                const parsed = JSON.parse(out || '{}');
                const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
                const width = Number(stream?.width) || 0;
                const height = Number(stream?.height) || 0;
                if (!Number.isFinite(width) || !Number.isFinite(height)) return done({ width: 0, height: 0 });
                return done({ width: Math.max(0, Math.floor(width)), height: Math.max(0, Math.floor(height)) });
            } catch {
                return done({ width: 0, height: 0 });
            }
        });
    });
}

/**
 * v8.0 U14 (§6) — ffprobe audio-bitrate gate: the REAL bit_rate of an
 * audio file. `ffprobe -v error -select_streams a:0 -show_entries
 * stream=bit_rate,duration -of json <file>` — probeVideo-র আয়না।
 * Never throws: any failure (missing binary, timeout, bad JSON, no
 * audio stream) resolves `{ bitrateKbps: 0, durationSec: 0 }` — callers
 * treat 0 as "unknown", never as a real bitrate (unknown → gate skips,
 * never blocks). No caching: the probe must reflect the file as it is
 * right now.
 */
function probeAudio(filePath, { timeoutMs = 10000 } = {}) {
    const file = String(filePath || '').trim();
    if (!file) return Promise.resolve({ bitrateKbps: 0, durationSec: 0 });
    return new Promise((resolve) => {
        const done = (result) => resolve(result);
        let out = '';
        let child = null;
        try {
            child = spawn('ffprobe', [
                '-v', 'error', '-select_streams', 'a:0',
                '-show_entries', 'stream=bit_rate,duration',
                '-of', 'json', file,
            ], { windowsHide: true });
        } catch {
            return done({ bitrateKbps: 0, durationSec: 0 });
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            done({ bitrateKbps: 0, durationSec: 0 });
        }, timeoutMs);
        if (timer.unref) timer.unref();
        child.stdout?.on('data', (chunk) => {
            out += chunk.toString();
            if (out.length > 8192) out = out.slice(0, 8192);
        });
        child.on('error', () => { clearTimeout(timer); done({ bitrateKbps: 0, durationSec: 0 }); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return done({ bitrateKbps: 0, durationSec: 0 });
            try {
                const parsed = JSON.parse(out || '{}');
                const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
                const bitrateKbps = Math.round((Number(stream?.bit_rate) || 0) / 1000);
                const durationSec = Number(stream?.duration) || 0;
                if (!Number.isFinite(bitrateKbps) || !Number.isFinite(durationSec)) return done({ bitrateKbps: 0, durationSec: 0 });
                return done({ bitrateKbps: Math.max(0, bitrateKbps), durationSec: Math.max(0, durationSec) });
            } catch {
                return done({ bitrateKbps: 0, durationSec: 0 });
            }
        });
    });
}

/**
 * MOVIEXN (2026-12-05) — ffprobe container truth-gate: the REAL
 * container + codecs + duration of a file.
 * `ffprobe -v error -show_format -show_streams -of json <file>`.
 * Never throws: any failure (missing binary, timeout, bad JSON, not a
 * media file at all) resolves safe defaults — callers treat an empty
 * `video` as "not a video", never as a real codec. No caching: the
 * probe must reflect the file as it is right now.
 * Returns { format, durationSec, video, audio, width, height } where
 * `format` is ffprobe's format_name (e.g. 'mov,mp4,m4a,3gp,3g2,mj2'
 * or 'matroska,webm'), `video`/`audio` are codec names ('h264',
 * 'hevc', 'aac', 'opus', …).
 */
/**
 * ffprobe spawn + JSON parse — probeContainer (লোকাল ফাইল) আর
 * probeContainerUrl (HTTP URL) — দুটোরই ভিত্তি। কখনো throw করে না:
 * ব্যর্থতা/টাইমআউট/খারাপ JSON → খালি ফলাফল (কলার "অজানা" ধরে)।
 * URL-প্রোব: ffprobe HTTP Range-রিকোয়েস্ট করে moov খোঁজে — মাপা
 * (LEO M1-e, 2026-12-06): faststart-এ ~5.1 MB, non-faststart-এ
 * ~3.9 MB (টেইল-সিক সহ) — probesize 5 MB + analyzeduration 5s-এর
 * সীমায়; 1.5 GB ফাইলে ~0.3% — পুরো ফাইল কখনো নয়, তবে "কয়েক KB"-ও
 * নয় (আগের কমেন্টের দাবি ভুল ছিল — মাপা সত্যে সংশোধিত)।
 */
function runFfprobeProbe(input, { timeoutMs = 10000 } = {}) {
    const target = String(input || '').trim();
    const empty = { format: '', durationSec: 0, video: '', audio: '', width: 0, height: 0 };
    if (!target) return Promise.resolve({ ...empty });
    return new Promise((resolve) => {
        const done = (result) => resolve(result);
        let out = '';
        let child = null;
        try {
            child = spawn('ffprobe', [
                '-v', 'error', '-show_format', '-show_streams',
                '-of', 'json', target,
            ], { windowsHide: true });
        } catch {
            return done({ ...empty });
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            done({ ...empty });
        }, timeoutMs);
        if (timer.unref) timer.unref();
        child.stdout?.on('data', (chunk) => {
            out += chunk.toString();
            if (out.length > 16384) out = out.slice(0, 16384);
        });
        child.on('error', () => { clearTimeout(timer); done({ ...empty }); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) return done({ ...empty });
            try {
                const parsed = JSON.parse(out || '{}');
                const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
                const v = streams.find((s) => s?.codec_type === 'video') || null;
                const a = streams.find((s) => s?.codec_type === 'audio') || null;
                const format = String(parsed?.format?.format_name || '');
                const durationSec = Number(parsed?.format?.duration) || 0;
                return done({
                    format,
                    durationSec: Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0,
                    video: String(v?.codec_name || '').toLowerCase(),
                    audio: String(a?.codec_name || '').toLowerCase(),
                    width: Math.max(0, Math.floor(Number(v?.width) || 0)),
                    height: Math.max(0, Math.floor(Number(v?.height) || 0)),
                });
            } catch {
                return done({ ...empty });
            }
        });
    });
}

function probeContainer(filePath, { timeoutMs = 10000 } = {}) {
    return runFfprobeProbe(filePath, { timeoutMs });
}

/**
 * MOVIE-LEO U-M1 — লোকাল ফাইলের বদলে HTTP(S) URL-এ ffprobe।
 * presigned R2 URL-এ Range-প্রোব — পুরো ফাইল নামে না। http(s) ছাড়া
 * URL-এ খালি ফলাফল (কখনো throw নয়)। probeContainer-এর মতোই আকৃতি।
 */
function probeContainerUrl(url, { timeoutMs = 15000 } = {}) {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) {
        return Promise.resolve({ format: '', durationSec: 0, video: '', audio: '', width: 0, height: 0 });
    }
    return runFfprobeProbe(u, { timeoutMs });
}

/**
 * Parse `ffmpeg -i <file>` stderr into { video, audio, height }.
 * Never throws — returns empty strings / 0 when probing fails.
 */
function inspectMedia(file) {
    return new Promise((resolve) => {
        let child = null;
        try {
            child = spawn('ffmpeg', ['-hide_banner', '-i', file], { windowsHide: true });
        } catch {
            return resolve({ video: '', audio: '', height: 0 });
        }
        let errText = '';
        child.stderr.on('data', (chunk) => { errText += chunk.toString(); });
        child.on('error', () => resolve({ video: '', audio: '', height: 0 }));
        child.on('close', () => {
            const video = /Stream #\d+:\d+.*Video:\s*([a-z0-9]+)/i.exec(errText)?.[1]?.toLowerCase() || '';
            const audio = /Stream #\d+:\d+.*Audio:\s*([a-z0-9]+)/i.exec(errText)?.[1]?.toLowerCase() || '';
            const size = /Video:.*?(\d{2,5})x(\d{2,5})/i.exec(errText);
            resolve({ video, audio, height: size ? Number(size[2]) : 0 });
        });
    });
}

/**
 * Remux to a faststart MP4 without re-encoding (~zero CPU):
 * `-c copy -movflags +faststart`.
 */
function remuxFaststart(input, output, { timeoutMs = 120000 } = {}) {
    return runFfmpeg(['-y', '-i', input, '-c', 'copy', '-movflags', '+faststart', output], { timeoutMs });
}

/**
 * Convert any video to a WhatsApp-playable H.264 + AAC MP4.
 * H.264 + AAC input is remuxed (copy); otherwise fast-encoded
 * (`libx264 -preset ultrafast -crf 28`, `aac`).
 * Media v5.0 §2 — QUALITY-AWARE downscale: the old code always capped
 * at 720p (`scale=-2:720`). Now the cap follows the requested quality
 * (`quality`: '360p'|'480p'|'720p'|'1080p'|'1440p', default '720p'):
 * a 1080p request keeps 1080p, a 360p request caps at 360p.
 * Returns { remuxed: true|false }.
 */
async function toWhatsAppMp4(input, output, { timeoutMs = 300000, quality = '720p' } = {}) {
    const formatPicker = require('./formatPicker');
    const targetHeight = formatPicker.heightOfQuality(quality);
    // v8.0 U16 A5 (G3) — video bitrate ceiling: crf-28 re-encode-এ
    // -maxrate/-bufsize বেঁধে দেওয়া হয় (360p ≤ ~800 kbps) — সিলিং
    // ছাড়া ultrafast এনকোডার সোর্সের চেয়ে ৩ গুণ বড় ফাইল বানাত
    // (লাইভ 15.6→54.4MB)। sizeGate না থাকলে পুরোনো আচরণ।
    let maxrateArgs = [];
    try {
        const sizeGate = require('./sizeGate');
        const maxV = sizeGate?.videoBitrateCeilingKbps?.(quality) || 0;
        if (maxV > 0) maxrateArgs = ['-maxrate:v', `${maxV}k`, '-bufsize:v', `${maxV * 2}k`];
    } catch {}
    const info = await inspectMedia(input);
    const h264 = info.video === 'h264';
    const aac = !info.audio || info.audio === 'aac';
    if (h264 && aac) {
        // Remux path: only re-scale when the file is TALLER than the
        // requested quality; otherwise copy untouched (faststart only).
        if (info.height > targetHeight) {
            const args = ['-y', '-i', input, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
                ...maxrateArgs,
                '-pix_fmt', 'yuv420p', '-vf', `scale=-2:${targetHeight}`, '-c:a', 'copy',
                '-movflags', '+faststart', output];
            await runFfmpeg(args, { timeoutMs });
            return { remuxed: false, downscaled: true, ...info };
        }
        await remuxFaststart(input, output, { timeoutMs });
        return { remuxed: true, ...info };
    }
    const args = ['-y', '-i', input];
    if (!h264) {
        args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', ...maxrateArgs, '-pix_fmt', 'yuv420p');
        if (info.height > targetHeight) args.push('-vf', `scale=-2:${targetHeight}`);
    } else {
        args.push('-c:v', 'copy');
    }
    if (info.audio && !aac) args.push('-c:a', 'aac', '-b:a', '128k');
    else if (info.audio) args.push('-c:a', 'copy');
    else args.push('-an');
    args.push('-movflags', '+faststart', output);
    await runFfmpeg(args, { timeoutMs });
    return { remuxed: false, ...info };
}

/**
 * Media v5.0 §2 — merge separate video+audio streams (1080p/1440p
 * where no combined format exists): `-i v -i a -c copy -movflags
 * +faststart` (~zero CPU, no re-encode). Used by videoEngine when a
 * yt-dlp download lands video-only.
 */
function mergeVideoAudio(videoPath, audioPath, output, { timeoutMs = 300000 } = {}) {
    return runFfmpeg([
        '-y', '-i', videoPath, '-i', audioPath,
        '-c', 'copy', '-movflags', '+faststart', output,
    ], { timeoutMs });
}

/**
 * Convert any audio to WhatsApp-native voice-note Opus:
 * `-c:a libopus -b:a 48k -ac 1 -ar 48000 -vbr on`.
 */
function toOpusPtt(input, output, { timeoutMs = 120000 } = {}) {
    return runFfmpeg(
        ['-y', '-i', input, '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', '-ar', '48000', '-vbr', 'on', output],
        { timeoutMs }
    );
}

/**
 * v8.0 U16 A5 (G3) — normalize an audio file DOWN to a target
 * bitrate (MP3, libmp3lame): a 329 kbps JioSaavn file becomes 128k
 * (~5.4 MB for 5:36 instead of 13.8 MB). Only ever used to LOWER
 * the bitrate — never to up-encode. Throws FFMPEG_UNAVAILABLE /
 * FFMPEG_FAILED like the other converters (caller falls back to
 * sending the original, best-effort).
 */
async function toAudioAtBitrate(input, output, { bitrateKbps = 128, timeoutMs = 120000 } = {}) {
    const kbps = Math.max(32, Math.min(320, Math.round(Number(bitrateKbps) || 128)));
    await runFfmpeg(['-y', '-i', input, '-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-vn', output], { timeoutMs });
    return { bitrateKbps: kbps };
}

/** The yt-dlp format selector for H.264 + AAC first (Media v4.0 §3.2).
 * v7.5 U2 — ডিরেক্টিভের 720p সিলেক্টর (height floor [height>=650]-সহ);
 * formatPicker.formatSelectorForQuality('720p')-র সাথে একই স্ট্রিং
 * থাকতে হবে (M4/6.1 পিন করে)। */
const YTDLP_H264_FORMAT =
    'bv*[height<=720][height>=650][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=720][height>=650]+ba';

module.exports = {
    YTDLP_H264_FORMAT,
    probeFfmpeg,
    getFfmpegVersion,
    runFfmpeg,
    inspectMedia,
    probeVideo,
    probeAudio,
    probeContainer,
    probeContainerUrl,
    remuxFaststart,
    toWhatsAppMp4,
    mergeVideoAudio,
    toOpusPtt,
    toAudioAtBitrate,
    _resetProbeCache,
    _resetVersionCache,
};
