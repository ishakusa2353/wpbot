'use strict';
/**
 * Maya — yt-dlp audio provider (lib/ytdlp.js).
 *
 * v7.5 U2 (2026-12-02) — android-only উল্টে গেল: ডিরেক্টিভ §1.1
 * player_client=web,mweb,android_vr + YT_COOKIES_B64 + bgutil
 * PO-token (pip প্লাগইন + loopback সার্ভার 127.0.0.1:4416)।
 * VM-প্রোব 2026-12-01-এ কুকি/PO-token ছাড়া android-ই শুধু চলত,
 * কিন্তু কুকি+PO-token থাকলে web/mweb/android_vr-ই নির্দেশিত
 * কম্বিনেশন; লাইভ-প্রমাণ Railway-তেই হবে (VM-এ YouTube egress
 * বট-চেক/বন্ধ — ভিডিও -J প্রোব VM-এ ফেল করে)।
 *
 * - বাইনারি রেজোলিউশন: env YTDLP_PATH → data/yt-dlp → GitHub
 *   releases থেকে latest ডাউনলোড (data/-তে, chmod +x, --version যাচাই)।
 *   বাইনারি না পেলে graceful provider failure — কখনো crash নয়।
 * - YT_COOKIES_B64 → temp cookies ফাইল (mode 600, --cookies, পরে মুছে
 *   ফেলা); কুকির মান কখনো লগ হয় না (redactForLog: URL → host মাত্র)।
 * - আউটপুট ≤16MB (--max-filesize 16M + stat যাচাই); ffmpeg থাকলে
 *   mp4→m4a রিমাক্স (না থাকলে mp4-ই audio/mp4 হিসেবে যায়)।
 * - কোনো নতুন npm নির্ভরতা নেই (child_process + built-in fetch)।
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { getFetch } = require('./mayaFetch');

const YTDLP_MAX_MB = 16;
// v6.0 Unit 2 — asset MUST be `yt-dlp_linux` (PyInstaller one-file ELF):
// the plain `yt-dlp` release asset is a Python zipapp, and the ELF-magic
// check below rejects it — every genuine download failed on Railway
// (v6.0 audit root cause; VM tests passed only because the VM has
// python3). Same asset baked in the Dockerfile. Verified on VM:
// ELF 64-bit LSB x86-64, magic 7f 45 4c 46, --version 2026.11.23.
const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
const BINARY_NAME = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
// v5.0 §2 — binary-broken negative cache: ডাউনলোড/--version ব্যর্থ হলে
// ১০ মিনিট resolveBinary ফাস্ট-fail করে (YTDLP_BINARY_BROKEN) —
// প্রতিটি .play-চেষ্টায় ~3MB আবার নামানো হয় না, আর YtDlp-র ব্যর্থতা
// cooldown-বিষও ছড়ায় না (mediaResolve.isBinaryBrokenError দেখো)।
const YTDLP_BINARY_BROKEN_TTL_MS = 10 * 60 * 1000;
let binaryBrokenUntil = 0;
let downloadPromise = null;

// v7.5 U2 — শেয়ার্ড অ্যান্টি-বট ফ্ল্যাগ (ডিরেক্টিভ §1.1):
// force IPv4 (Railway-র IPv6 রুট googlevideo-তে ব্যর্থ হয়েছে),
// 15s সকেট টাইমআউট, 2 রিট্রাই, player clients web+mweb+android_vr,
// DASH-এ 4 concurrent fragment, Node JS রানটাইম (yt-dlp 2025.11.12
// থেকে YouTube-এর জন্য JS রানটাইম লাগে; Deno ডিফল্ট, Node চাইলে
// --js-runtimes node দিতে হয় — VM-যাচাই: node-24.22.1 দেখায়)।
const YTDLP_PLAYER_CLIENTS = 'web,mweb,android_vr';
function baseAntiBotArgs() {
    return [
        '--force-ipv4', '--socket-timeout', '15', '--retries', '2',
        '--concurrent-fragments', '4',
        '--js-runtimes', 'node',
        '--extractor-args', `youtube:player_client=${YTDLP_PLAYER_CLIENTS}`,
    ];
}

// v7.5 U4 (§3) — yt-dlp লাইভ প্রোগ্রেস (ডিরেক্টিভ §3):
// --newline --progress + এই টেমপ্লেটে yt-dlp stdout-এ প্রতি আপডেটে
// এক লাইন ছাপে: " 12.3%|1234567|12345678|1234567.0"
// (percent | downloaded bytes | total bytes | speed bytes/s; total
// বা speed অজানা থাকলে "NA")। "download:" প্রিফিক্স সেকশন-সিলেক্টর —
// yt-dlp ছাঁটে, ছাপা লাইন %-দিয়ে শুরু হয় (VM-প্রমাণ 2026-12-02:
// লোকাল HTTP সার্ভারে 5MB ফাইলে এই ফরম্যাটেই লাইন এসেছে; --quiet-ও
// --progress-এর লাইন আটকায় না)।
const YTDLP_PROGRESS_TEMPLATE = 'download:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s';
function progressArgs() {
    return ['--newline', '--progress', '--progress-template', YTDLP_PROGRESS_TEMPLATE];
}

/**
 * এক yt-dlp প্রোগ্রেস লাইন পার্স করো → { percent, downloadedBytes,
 * totalBytes, speedBps } (total/speed অজানা হলে null); প্রোগ্রেস
 * লাইন না হলে null। Pure — বাইনারি ছাড়া টেস্ট করা যায়।
 */
function parseYtDlpProgressLine(line) {
    const m = String(line || '').match(/^\s*([\d.]+)%\|(\d+)\|(\d+|NA)\|([\d.]+|NA)\s*$/);
    if (!m) return null;
    const percent = Number(m[1]);
    const downloadedBytes = Number(m[2]);
    const totalBytes = m[3] === 'NA' ? null : Number(m[3]);
    const speedBps = m[4] === 'NA' ? null : Number(m[4]);
    if (!Number.isFinite(percent) || !Number.isFinite(downloadedBytes)) return null;
    return {
        percent,
        downloadedBytes,
        totalBytes: Number.isFinite(totalBytes) ? totalBytes : null,
        speedBps: Number.isFinite(speedBps) ? speedBps : null,
    };
}

/** yt-dlp প্রোগ্রেস লাইন → onProgress(received, total) কল (total অজানা হলে 0)। */
function makeProgressSink(onProgress) {
    if (typeof onProgress !== 'function') return null;
    return (line) => {
        const p = parseYtDlpProgressLine(line);
        if (!p) return;
        try { onProgress(p.downloadedBytes, p.totalBytes || 0); } catch {}
    };
}

// v8.0 U1 (§1.1) — `.part` ফাইল কখনো কপি/রিড করবে না (21:30 ENOENT)।
// yt-dlp ডাউনলোড চলাকালে `.part` ফাইল বানায়, শেষ হলে রিনেম করে
// আসল ফাইলে নেয়। findDownloaded/findDownloadedIn আগে প্রিফিক্স-ম্যাচ
// করা সবচেয়ে বড় ফাইলটা নিত — `.part` হলেও। এখন শুধু ফাইনাল
// মিডিয়া এক্সটেনশনের ফাইলই গোনা হয়, আর `--print
// after_move:filepath` (buildYoutubeArgs/buildYoutubeVideoArgs)
// থেকে আসা আসল ফাইনাল পাথই প্রথম পছন্দ।
const FINAL_MEDIA_EXTS = Object.freeze([
    '.mp4', '.m4a', '.mp3', '.opus', '.ogg', '.webm', '.mkv', '.mov', '.flac',
]);

/** True when `name` is a finished download (never a `.part` / fragment). Pure.
 * Two final forms exist here: dotted (`video.mp4`) and the bare form
 * from `-o ...%(ext)s` (no dot — `maya-ytdlp-…-mp4`, `maya-ytv-…-m4a`).
 * The 21:30 error path (`…-mp4.part`) proves the bare form is real.
 * Rejected: any `.part` (incl. `.part-FragN`) and DASH merge
 * intermediates (`.f136.`). */
function isFinalDownloadName(name) {
    const n = String(name || '');
    if (!n) return false;
    if (/\.part/i.test(n)) return false;
    if (/\.f\d+\./i.test(n)) return false;
    if (FINAL_MEDIA_EXTS.includes(path.extname(n).toLowerCase())) return true;
    const bare = n.split('-').pop().toLowerCase();
    return FINAL_MEDIA_EXTS.some((e) => e.slice(1) === bare);
}

/**
 * এক stdout লাইন থেকে `--print after_move:filepath`-এর ফাইনাল পাথ
 * বের করো; প্রোগ্রেস লাইন / আপেক্ষিক পাথ / `.part` হলে null। Pure —
 * বাইনারি ছাড়া টেস্ট করা যায়।
 */
function parseAfterMoveLine(line) {
    const s = String(line || '').trim();
    if (!s) return null;
    if (parseYtDlpProgressLine(s)) return null;
    if (!path.isAbsolute(s)) return null;
    if (!isFinalDownloadName(s)) return null;
    return s;
}

/**
 * yt-dlp stdout কালেক্টর: প্রোগ্রেস লাইন onProgress-এ যায়,
 * after_move লাইন state.afterMovePath-এ জমে (শেষেরটাই জেতে)।
 * downloadYouTubeAudio/Video-তে runBinary-র onStdoutLine হিসেবে বসে।
 */
function createStdoutCollector(onProgress) {
    const progressSink = makeProgressSink(onProgress);
    const state = { afterMovePath: null };
    return {
        state,
        onLine: (line) => {
            if (progressSink) progressSink(line);
            const p = parseAfterMoveLine(line);
            if (p) state.afterMovePath = p;
        },
    };
}

/**
 * after_move পাথ (ডিস্কে থাকলে) নাহলে finder-ফলাফল — ফাইনাল ফাইল
 * বাছাইয়ের একটাই জায়গা। after_move পাথ না থাকলে / ডিস্কে না
 * মিললে finder-এর ফলাফলই ফেরে (null-ও হতে পারে)।
 */
function pickDownloadedFile({ afterMovePath = null, finderResult = null } = {}) {
    const p = String(afterMovePath || '').trim();
    if (p && !/\.part/i.test(p)) {
        try {
            const st = fs.statSync(p);
            if (st.isFile()) return { filePath: p, sizeBytes: st.size };
        } catch {}
    }
    return finderResult || null;
}

// v7.5 U2 — PO-token (bgutil) প্লাগইন + সার্ভার।
// প্লাগইন: pip `bgutil-ytdlp-pot-provider==2.0.2`, Docker-এ বেক করা
// হয় /opt/yt-dlp-plugins/bgutil-তে (নেস্টেড লেআউট জরুরি:
// --plugin-dirs-এর প্রতিটি CHILD ডিরেক্টরিতে yt_dlp_plugins/
// প্যাকেজ থাকতে হয় — ফ্ল্যাট --target লেআউটে yt-dlp বলে
// "Plugin directories: none"; নেস্টেড লেআউটে -v দেখায়
// "PO Token Providers: bgutil:http-2.0.2 (external)" — VM-প্রমাণ
// 2026-12-02, standalone yt-dlp_linux 2026.11.23)।
// সার্ভার: bgutil সার্ভার (TypeScript, npm ci + npx tsc) একই
// ইমেজে /opt/pot-server-এ বিল্ড করা হয়; start wrapper লুপব্যাকেই
// চালায় (127.0.0.1:4416 — সার্ভার unauthenticated, তাই লুপব্যাক
// ছাড়া বাঁধা নিষেধ)। দুটোই env-ওভাররাইডযোগ্য।
// প্লাগইন ডিরেক্টরি ডিস্কে না থাকলে (লোকাল/VM রান) PO-token আর্গ
// একদম বাদ যায় — yt-dlp আগের মতোই চলে (unknown-arg ওয়ার্নিং নয়)।
const POT_PLUGIN_DIR_DEFAULT = '/opt/yt-dlp-plugins';
const POT_SERVER_URL_DEFAULT = 'http://127.0.0.1:4416';
function potPluginDir() {
    return String(process.env.YTDLP_PLUGIN_DIRS || POT_PLUGIN_DIR_DEFAULT).trim();
}
function potServerUrl() {
    return String(process.env.PO_TOKEN_SERVER_URL || POT_SERVER_URL_DEFAULT).trim();
}
function getPotPluginArgs({ pluginDir = null, serverUrl = null } = {}) {
    const dir = String(pluginDir || potPluginDir()).trim();
    if (!dir) return [];
    try { if (!fs.existsSync(dir)) return []; } catch { return []; }
    const url = String(serverUrl || potServerUrl()).trim() || POT_SERVER_URL_DEFAULT;
    return ['--plugin-dirs', dir, '--extractor-args', `youtubepot-bgutilhttp:base_url=${url}`];
}

/** v7.5 U2 — YT_COOKIES_B64 সেট আছে কি? (boolean মাত্র — মান/দৈর্ঘ্য কখনো লগ হয় না)। */
function hasYtCookies() {
    return String(process.env.YT_COOKIES_B64 || '').trim().length > 0;
}

/** Test hook: forget the binary-broken negative cache. */
function _resetBinaryBrokenCache() {
    binaryBrokenUntil = 0;
}

function _binaryBrokenError(message) {
    const err = new Error(message || 'yt-dlp binary unavailable on this host');
    err.code = 'YTDLP_BINARY_BROKEN';
    return err;
}

function repoDataPath() {
    return path.join(__dirname, '..', 'data', BINARY_NAME);
}

function redactForLog(text) {
    let out = String(text || '').replace(/https?:\/\/[^\s'"]+/g, (m) => {
        try { return new URL(m).host; } catch { return '[url]'; }
    });
    // v8.0 U16 A1.9 — `key=value` আকৃতির সিক্রেট (কুকি/সেশন/টোকেন):
    // লাইভ 2026-12-03: yt-dlp-র কুকি-ওয়ার্নিং লাইনে সেশন-কুকির
    // ভ্যালু উঠে গিয়েছিল — সেই মান Railway লগে আর কখনো নয়।
    out = out.replace(/(cookie|session|token|secret|password|api[-_]?key|auth)[=:]\s*[^\s'";,]+/gi, '$1=[redacted]');
    return out;
}

/** yt-dlp stderr লাইনগুলোকে ভাগ করা: কুকি-লাইন আলাদা করা হয়।
 * কুকি-ওয়ার্নিংয়ের ডায়াগনস্টিক ভ্যালু শুধু "একটা এন্ট্রি বাদ গেছে" —
 * সংখ্যাটাই যথেষ্ট, ভ্যালু নয়। */
function splitCookieLines(stderrText) {
    const lines = String(stderrText || '').split(/\r?\n/);
    const kept = [];
    let dropped = 0;
    for (const line of lines) {
        if (/cookie/i.test(line)) {
            dropped++;
            continue;
        }
        kept.push(line);
    }
    return { kept, dropped };
}

function mapYtDlpError(stderr, timedOut) {
    if (timedOut) return 'YtDlp timeout';
    // v8.0 U16 A1.9 — কুকি-লাইন স্কিপ করে প্রথম লাইন নেওয়া হয়
    // (কুকি-ওয়ার্নিং কখনো আসল কারণ নয়) + ফেরত-মান redact।
    const lines = String(stderr || '').split('\n').map((l) => l.trim()).filter(Boolean).filter((l) => !/cookie/i.test(l));
    const first = lines[0] || '';
    const low = first.toLowerCase();
    if (/sign in|bot|confirm.*robot|not a robot|po token|login required/.test(low)) return 'YTDLP bot-check (cookies needed?)';
    if (/file is larger|too large|filesize|exceeds.*16/.test(low)) return 'audio exceeds 16MB';
    if (/unsupported url|no video|video unavailable|private video/.test(low)) return 'video unavailable';
    if (/network|econn|enotfound|timed out|connection/.test(low)) return 'YtDlp network error';
    return redactForLog(first.slice(0, 120)) || 'YtDlp failed';
}

/**
 * v5.5-A §2 — stderr last-N-lines: mapYtDlpError maps from the FIRST
 * line, but the real cause lives in the LAST lines (retry exhaustion /
 * 403 on the last chunk / IPv6 route failure). Callers log the
 * redacted tail on every failure; the message mapping is unchanged.
 */
function stderrTail(stderr, n = 3) {
    // v8.0 U16 A1.9 — কুকি-লাইন পুরো বাদ (ভ্যালু-সহ); সংখ্যা logFailureTail-এ।
    const lines = splitCookieLines(stderr).kept.map((l) => l.trim()).filter(Boolean);
    return lines.slice(-Math.max(1, n)).join('\n');
}

function logFailureTail(stderr) {
    try {
        const { dropped } = splitCookieLines(stderr);
        const tail = stderrTail(stderr, 3);
        if (tail) console.log(`[ytdlp] fail tail: ${redactForLog(tail)}`);
        // কুকি-ওয়ার্নিংয়ের ডায়াগনস্টিক ভ্যালু শুধু সংখ্যাটা — ভ্যালু নয়।
        if (dropped > 0) console.log(`[ytdlp] +${dropped} cookie warning(s) suppressed`);
    } catch {}
}

function runBinary(bin, args, timeoutMs, { signal = null, onStdoutLine = null } = {}) {
    return new Promise((resolve, reject) => {
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let aborted = false;
        let settled = false;
        let child;
        // v7.5 U4 (§3) — প্রোগ্রেস লাইনের আংশিক বাফার (onStdoutLine
        // থাকলে stdout জমা হয় না — শুধু লাইন ধরে কলারকে দেওয়া হয়)।
        let lineBuf = '';
        const timer = setTimeout(() => {
            timedOut = true;
            try { child.kill('SIGKILL'); } catch {}
        }, timeoutMs);
        if (timer.unref) timer.unref();
        // v5.5-A §3 — settled guards: abort/timeout/error/close can
        // all fire for one child; exactly one outcome leaves here.
        const settle = (fn, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            fn(val);
        };
        try {
            child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (err) {
            return settle(reject, err);
        }
        // v5.5-A §3 — optional AbortSignal (heartbeat lease / execMod
        // timeout): abort kills the child (SIGKILL) and rejects with
        // an ABORTED error instead of waiting for the process to die.
        const onAbort = () => {
            aborted = true;
            try { child.kill('SIGKILL'); } catch {}
            const err = new Error('yt-dlp aborted');
            err.code = 'ABORTED';
            settle(reject, err);
        };
        if (signal) {
            if (signal.aborted) return onAbort();
            signal.addEventListener('abort', onAbort, { once: true });
        }
        child.stdout.on('data', (d) => {
            const s = String(d);
            if (typeof onStdoutLine === 'function') {
                lineBuf += s;
                let idx;
                while ((idx = lineBuf.indexOf('\n')) >= 0) {
                    const line = lineBuf.slice(0, idx);
                    lineBuf = lineBuf.slice(idx + 1);
                    try { onStdoutLine(line); } catch {}
                }
                return;
            }
            if (stdout.length < 256 * 1024) stdout += s;
        });
        child.stderr.on('data', (d) => { if (stderr.length < 256 * 1024) stderr += String(d); });
        child.on('error', (err) => {
            settle(reject, err);
        });
        child.on('close', (code) => {
            if (typeof onStdoutLine === 'function' && lineBuf.trim()) {
                const tail = lineBuf;
                lineBuf = '';
                try { onStdoutLine(tail); } catch {}
            }
            settle(resolve, { code, stdout, stderr, timedOut, aborted });
        });
    });
}

async function binaryWorks(bin) {
    try {
        const r = await runBinary(bin, ['--version'], 15000);
        return r.code === 0 && /^\d+\.\d+\.\d+/.test(String(r.stdout || '').trim());
    } catch {
        return false;
    }
}

let cachedYtDlpVersion = null; // null = unprobed, { available, version } = probed
let ytdlpVersionPromise = null;

/**
 * v6.0 Unit 2 — বুট ব্যানারের জন্য yt-dlp ভার্সন (ffmpeg-এর
 * getFfmpegVersion-এর মতো: cached, কখনো throw নয়)।
 * বুটে ডাউনলোড নয় — শুধু YTDLP_PATH (বেকড বাইনারি) বা data/yt-dlp
 * থাকলে --version চালায় (5s টাইমআউট); না থাকলে
 * { available: false, version: null }।
 */
async function getYtDlpVersion() {
    if (cachedYtDlpVersion !== null) return Promise.resolve(cachedYtDlpVersion);
    if (ytdlpVersionPromise) return ytdlpVersionPromise;
    ytdlpVersionPromise = (async () => {
        const candidates = [];
        const fromEnv = String(process.env.YTDLP_PATH || '').trim();
        if (fromEnv) candidates.push(fromEnv);
        candidates.push(repoDataPath());
        for (const bin of candidates) {
            try {
                if (!fs.existsSync(bin)) continue;
                const r = await runBinary(bin, ['--version'], 5000);
                const ver = String(r.stdout || '').trim().match(/^(\d+\.\d+\.\d+)/)?.[1] || '';
                if (r.code === 0 && ver) {
                    cachedYtDlpVersion = { available: true, version: ver };
                    return cachedYtDlpVersion;
                }
            } catch {}
        }
        cachedYtDlpVersion = { available: false, version: null };
        return cachedYtDlpVersion;
    })();
    return ytdlpVersionPromise;
}

/** For tests only: forget the cached yt-dlp version result. */
function _resetYtDlpVersionCache() {
    cachedYtDlpVersion = null;
    ytdlpVersionPromise = null;
}

async function downloadLatestBinary({ fetchImpl = null } = {}) {
    // v5.0 §2 — single-flight: দুটি .play একসাথে yt-dlp নামাতে গেলে
    // একই data/yt-dlp ফাইলে দুটি write মিশে corrupt বাইনারি বানাত
    // (Railway-এ "--version check" ব্যর্থতার সম্ভাব্য কারণ)। দ্বিতীয়
    // কলার প্রথম ডাউনলোডের promise-ই পায়।
    if (downloadPromise) return downloadPromise;
    downloadPromise = _downloadLatestBinaryOnce({ fetchImpl });
    try {
        return await downloadPromise;
    } finally {
        downloadPromise = null;
    }
}

async function _downloadLatestBinaryOnce({ fetchImpl = null } = {}) {
    const f = fetchImpl || getFetch();
    if (!f) throw new Error('fetch unavailable for yt-dlp download');
    const target = repoDataPath();
    const res = await f(YTDLP_RELEASE_URL, {
        headers: { Accept: 'application/octet-stream', 'User-Agent': 'MayaBot/1.0' },
        redirect: 'follow',
        signal: AbortSignal.timeout(60000)
    });
    if (!res.ok) throw new Error(`yt-dlp download HTTP ${res.status}`);
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length < 1024 * 1024) throw _binaryBrokenError('yt-dlp download too small (not a binary)');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // v5.0 §2 — atomic write (tmp + rename): আধা-লেখা ফাইল কখনো
    // data/yt-dlp নামে থাকে না; ELF magic যাচাই: HTML এরর-পেজ বা
    // ছাঁটা ডাউনলোড আগেই ধরা পড়ে (--version-এর আগেই)।
    // v6.0 Unit 2 — এই চেক এখন সঠিক: yt-dlp_linux আসল ELF, তাই
    // genuine ডাউনলোডে magic মিলবেই (zipapp-এ মিলত না — সেটাই ছিল
    // Railway-র .play ব্যর্থতার মূল কারণ)।
    const tmpTarget = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmpTarget, buf, { mode: 0o755 });
        if (process.platform !== 'win32') {
            const magic = Buffer.alloc(4);
            const fd = fs.openSync(tmpTarget, 'r');
            try { fs.readSync(fd, magic, 0, 4, 0); } finally { fs.closeSync(fd); }
            if (magic[0] !== 0x7f || magic[1] !== 0x45 || magic[2] !== 0x4c || magic[3] !== 0x46) {
                throw _binaryBrokenError('yt-dlp download is not a valid binary (bad ELF magic)');
            }
        }
        try { fs.chmodSync(tmpTarget, 0o755); } catch {}
        fs.renameSync(tmpTarget, target);
    } catch (e) {
        try { fs.unlinkSync(tmpTarget); } catch {}
        throw e;
    }
    if (!(await binaryWorks(target))) {
        // Corrupt binary must NOT stay on disk: নইলে পরের resolveBinary
        // একই ভাঙা ফাইল দেখে আবার ডাউনলোড-চক্রে ঘোরে।
        try { fs.unlinkSync(target); } catch {}
        throw _binaryBrokenError('downloaded yt-dlp failed --version check');
    }
    return target;
}

/**
 * resolveBinary() — YTDLP_PATH env → data/yt-dlp → GitHub latest ডাউনলোড।
 * কোনো ধাপে ব্যর্থ হলে পরের ধাপ; সব ব্যর্থ হলে throw (কলার graceful
 * provider failure হিসেবে ধরে — crash নয়)।
 * v5.0 §2 — binary-broken negative cache: একবার ডাউনলোড/--version
 * ব্যর্থ হলে ১০ মিনিট ফাস্ট-fail (YTDLP_BINARY_BROKEN) — প্রতিটি
 * চেষ্টায় আবার ৩MB নামানো হয় না।
 */
async function resolveBinary(opts = {}) {
    if (Date.now() < binaryBrokenUntil) {
        throw _binaryBrokenError('yt-dlp binary unavailable on this host (cached failure)');
    }
    const fromEnv = String(process.env.YTDLP_PATH || '').trim();
    if (fromEnv && fs.existsSync(fromEnv) && (await binaryWorks(fromEnv))) return fromEnv;
    const local = repoDataPath();
    if (fs.existsSync(local) && (await binaryWorks(local))) return local;
    if (opts.allowDownload === false) throw new Error('yt-dlp binary unavailable');
    try {
        return await downloadLatestBinary(opts);
    } catch (e) {
        // Integrity ব্যর্থতা (bad magic / ছোট ফাইল / --version check) =
        // হোস্ট-পরিবেশের সমস্যা: ১০ মিনিটের নেগেটিভ ক্যাশ — পরের
        // চেষ্টাগুলো ফাস্ট-fail, re-download নয়। Fetch/HTTP ব্যর্থতা
        // (transient নেটওয়ার্ক) ক্যাশ পায় না — আগের আচরণই থাকে।
        if (e && e.code === 'YTDLP_BINARY_BROKEN') {
            binaryBrokenUntil = Date.now() + YTDLP_BINARY_BROKEN_TTL_MS;
            throw e;
        }
        throw e;
    }
}

function writeCookiesTemp(b64) {
    const raw = String(b64 || '').trim();
    if (!raw) return null;
    let decoded;
    try {
        decoded = Buffer.from(raw, 'base64');
    } catch {
        throw new Error('YT_COOKIES_B64 is not valid base64');
    }
    if (!decoded.length) throw new Error('YT_COOKIES_B64 decoded empty');
    // Netscape হেডার না থাকলেও চালিয়ে দেওয়া হয় (yt-dlp নিজে ভুল
    // ফরম্যাটে এরর দেবে) — শুধু খালি মান নয়।
    const file = path.join(os.tmpdir(), `maya-cookies-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`);
    fs.writeFileSync(file, decoded, { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
    return file;
}

function buildYoutubeArgs(videoUrl, outTemplate, { cookiesFile = null } = {}) {
    const args = [
        '--no-playlist', '--quiet', '--no-warnings',
        ...progressArgs(),
        ...baseAntiBotArgs(),
        ...getPotPluginArgs(),
        '-f', '18', '--max-filesize', `${YTDLP_MAX_MB}M`,
        '-o', outTemplate,
        // v8.0 U1 (§1.1) — ডাউনলোড শেষে আসল ফাইনাল পাথ ছাপাও
        // (after_move): `.part` ফাইল আর অনুমান করে খুঁজতে হবে না।
        // --quiet-ও --print-এর লাইন আটকায় না।
        '--print', 'after_move:filepath'
    ];
    if (cookiesFile) args.push('--cookies', cookiesFile);
    args.push(String(videoUrl));
    return args;
}

function buildSoundCloudArgs(query, outTemplate, { cookiesFile = null } = {}) {
    const args = [
        '--no-playlist', '--quiet', '--no-warnings',
        ...progressArgs(),
        // SoundCloud YouTube নয় — player_client/PO-token আর্গ নেই;
        // শুধু শেয়ার্ড ট্রান্সপোর্ট ফ্ল্যাগ (IPv4/টাইমআউট/রিট্রাই/
        // concurrent-fragments/Node রানটাইম)।
        '--force-ipv4', '--socket-timeout', '15', '--retries', '2',
        '--concurrent-fragments', '4',
        '--js-runtimes', 'node',
        '-f', 'bestaudio', '--max-filesize', `${YTDLP_MAX_MB}M`,
        '-o', outTemplate
    ];
    if (cookiesFile) args.push('--cookies', cookiesFile);
    args.push(`scsearch1:${String(query || '').trim()}`);
    return args;
}

function findDownloaded(prefix) {
    const dir = os.tmpdir();
    let best = null;
    for (const f of fs.readdirSync(dir)) {
        if (!f.startsWith(prefix)) continue;
        // v8.0 U1 (§1.1) — `.part` / ফ্র্যাগমেন্ট কখনো ফাইনাল ফাইল নয়।
        if (!isFinalDownloadName(f)) continue;
        const full = path.join(dir, f);
        try {
            const st = fs.statSync(full);
            if (st.isFile() && (!best || st.size > best.size)) best = { filePath: full, sizeBytes: st.size };
        } catch {}
    }
    return best;
}

async function ffmpegAvailable() {
    try {
        const r = await runBinary('ffmpeg', ['-version'], 8000);
        return r.code === 0;
    } catch {
        return false;
    }
}

async function remuxToM4a(srcPath) {
    const out = `${srcPath}.m4a`;
    const r = await runBinary('ffmpeg', ['-y', '-i', srcPath, '-vn', '-c:a', 'copy', out], 30000);
    if (r.code !== 0 || !fs.existsSync(out)) return null;
    const st = fs.statSync(out);
    if (!st.size) { try { fs.unlinkSync(out); } catch {} return null; }
    return { filePath: out, sizeBytes: st.size };
}

function mimeForFile(filePath) {
    const ext = String(path.extname(filePath || '')).toLowerCase();
    if (ext === '.mp3') return 'audio/mpeg';
    if (ext === '.opus') return 'audio/ogg; codecs=opus';
    if (ext === '.m4a') return 'audio/mp4';
    if (ext === '.ogg') return 'audio/ogg';
    if (ext === '.webm') return 'audio/webm';
    if (ext === '.mp4') return 'audio/mp4';
    return 'audio/mpeg';
}

async function downloadYouTubeAudio(videoUrl, { timeoutMs = 30000, cookiesB64 = null, fetchImpl = null, signal = null, onProgress = null } = {}) {
    const bin = await resolveBinary({ fetchImpl });
    const prefix = `maya-ytdlp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}-`;
    const outTemplate = path.join(os.tmpdir(), `${prefix}%(ext)s`);
    let cookiesFile = null;
    try {
        const envCookies = cookiesB64 || process.env.YT_COOKIES_B64 || '';
        if (String(envCookies).trim()) cookiesFile = writeCookiesTemp(envCookies);
        const args = buildYoutubeArgs(videoUrl, outTemplate, { cookiesFile });
        const collector = createStdoutCollector(onProgress);
        const r = await runBinary(bin, args, timeoutMs, { signal, onStdoutLine: collector.onLine });
        if (r.timedOut) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, true)); }
        if (r.code !== 0) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, false)); }
        // v8.0 U1 (§1.1) — after_move ফাইনাল পাথই প্রথম পছন্দ;
        // না থাকলে ফিল্টার করা finder (`.part` কখনো নয়)।
        let found = pickDownloadedFile({ afterMovePath: collector.state.afterMovePath, finderResult: findDownloaded(prefix) });
        // v8.0 U10 — exit 0 কিন্তু ফাইল নেই (Ek Villain কেস): আসল
        // stderr-টেইল ছাড়া কেন ফাইল হলো না তা লগে ধরা যায় না।
        if (!found) { logFailureTail(r.stderr); throw new Error('YtDlp finished but produced no file'); }
        if (found.sizeBytes > YTDLP_MAX_MB * 1024 * 1024) {
            try { fs.unlinkSync(found.filePath); } catch {}
            throw new Error('audio exceeds 16MB');
        }
        // ffmpeg থাকলে mp4→m4a রিমাক্স (অডিও-অনলি কনটেইনার, WhatsApp-সেফ)।
        if (/\.mp4$/i.test(found.filePath) && (await ffmpegAvailable())) {
            const remuxed = await remuxToM4a(found.filePath);
            if (remuxed) {
                try { fs.unlinkSync(found.filePath); } catch {}
                found = remuxed;
            }
        }
        const filePath = found.filePath;
        return {
            kind: 'file', filePath, mime: mimeForFile(filePath),
            sizeBytes: found.sizeBytes, provider: 'YtDlp', title: null,
            cleanupFile: async () => { try { fs.unlinkSync(filePath); } catch {} }
        };
    } finally {
        if (cookiesFile) { try { fs.unlinkSync(cookiesFile); } catch {} }
    }
}

async function downloadSoundCloud(query, { timeoutMs = 40000, cookiesB64 = null, fetchImpl = null, signal = null, onProgress = null } = {}) {
    const q = String(query || '').trim();
    if (!q) throw new Error('SoundCloud query empty');
    const bin = await resolveBinary({ fetchImpl });
    const prefix = `maya-sc-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}-`;
    const outTemplate = path.join(os.tmpdir(), `${prefix}%(ext)s`);
    let cookiesFile = null;
    try {
        const envCookies = cookiesB64 || process.env.YT_COOKIES_B64 || '';
        if (String(envCookies).trim()) cookiesFile = writeCookiesTemp(envCookies);
        const args = buildSoundCloudArgs(q, outTemplate, { cookiesFile });
        const r = await runBinary(bin, args, timeoutMs, { signal, onStdoutLine: makeProgressSink(onProgress) });
        if (r.timedOut) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, true)); }
        if (r.code !== 0) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, false)); }
        const found = findDownloaded(prefix);
        // v8.0 U10 — exit 0 কিন্তু ফাইল নেই: আসল stderr-টেইল লগে।
        if (!found) { logFailureTail(r.stderr); throw new Error('SoundCloud finished but produced no file'); }
        if (found.sizeBytes > YTDLP_MAX_MB * 1024 * 1024) {
            try { fs.unlinkSync(found.filePath); } catch {}
            throw new Error('audio exceeds 16MB');
        }
        const filePath = found.filePath;
        return {
            kind: 'file', filePath, mime: mimeForFile(filePath),
            sizeBytes: found.sizeBytes, provider: 'SoundCloud', title: null,
            cleanupFile: async () => { try { fs.unlinkSync(filePath); } catch {} }
        };
    } finally {
        if (cookiesFile) { try { fs.unlinkSync(cookiesFile); } catch {} }
    }
}

function buildYoutubeVideoArgs(videoUrl, outTemplate, { cookiesFile = null, maxMb = 450, quality = '720p', combinedOnly = false } = {}) {
    // Media v5.0 §2 — selector comes from the REQUESTED quality
    // (lib/media/formatPicker.js), not a hardcoded height<=720.
    const formatPicker = require('./media/formatPicker');
    const selector = combinedOnly
        ? formatPicker.combinedSelectorForQuality(quality)
        : formatPicker.formatSelectorForQuality(quality);
    const args = [
        '--no-playlist', '--quiet', '--no-warnings',
        ...progressArgs(),
        ...baseAntiBotArgs(),
        ...getPotPluginArgs(),
        // Media v4.0 §3.2 — H.264 (avc1) + AAC first (WhatsApp black-screen
        // এড়াতে + 1.3 vCPU বাঁচাতে); না মিললে best mp4।
        '-f', selector,
        // v7.5 U2 (§1.4) — DASH মার্জ সবসময় mp4-এ; faststart রিমাক্স
        // ffmpeg.toWhatsAppMp4()-এ আলাদা করে থাকল — এটা প্রথম সুরক্ষা।
        '--merge-output-format', 'mp4',
        '--max-filesize', `${maxMb}M`,
        '-o', outTemplate,
        // v8.0 U1 (§1.1) — ডাউনলোড+মার্জ শেষে আসল ফাইনাল পাথ ছাপাও
        // (after_move): DASH মার্জ-ইন্টারমিডিয়েট আর `.part` অনুমান
        // করে খুঁজতে হবে না। --quiet-ও --print-এর লাইন আটকায় না।
        '--print', 'after_move:filepath'
    ];
    if (cookiesFile) args.push('--cookies', cookiesFile);
    args.push(String(videoUrl));
    return args;
}

function findDownloadedIn(dir, prefix) {
    let best = null;
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { return null; }
    for (const f of entries) {
        if (!f.startsWith(prefix)) continue;
        // v8.0 U1 (§1.1) — `.part` / ফ্র্যাগমেন্ট কখনো ফাইনাল ফাইল নয়।
        if (!isFinalDownloadName(f)) continue;
        const full = path.join(dir, f);
        try {
            const st = fs.statSync(full);
            if (st.isFile() && (!best || st.size > best.size)) best = { filePath: full, sizeBytes: st.size };
        } catch {}
    }
    return best;
}

/**
 * Media v4.0 §3.2 — yt-dlp দিয়ে H.264+AAC ভিডিও ডিস্কে নামানো।
 * outDir: গভর্নর মিডিয়া ডিরেক্টরি (ডিফল্ট os.tmpdir())।
 * quality: '360p'|'480p'|'720p'|'1080p'|'1440p' — selector এখন
 * formatPicker থেকে আসে (v5.0 §2)। combinedOnly: ffmpeg না থাকলে
 * merge ছাড়া combined mp4-ই নেওয়া হয় (1080p/1440p merge-path
 * ব্যর্থ হলে videoEngine এটাই retry করে)।
 * Returns { kind:'file', filePath, mime:'video/mp4', sizeBytes, provider:'YtDlp', cleanupFile }.
 */
async function downloadYouTubeVideo(videoUrl, { timeoutMs = 120000, cookiesB64 = null, fetchImpl = null, outDir = null, maxMb = 450, quality = '720p', combinedOnly = false, signal = null, onProgress = null } = {}) {
    const bin = await resolveBinary({ fetchImpl });
    const dir = outDir || os.tmpdir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const prefix = `maya-ytv-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}-`;
    const outTemplate = path.join(dir, `${prefix}%(ext)s`);
    let cookiesFile = null;
    try {
        const envCookies = cookiesB64 || process.env.YT_COOKIES_B64 || '';
        if (String(envCookies).trim()) cookiesFile = writeCookiesTemp(envCookies);
        const args = buildYoutubeVideoArgs(videoUrl, outTemplate, { cookiesFile, maxMb, quality, combinedOnly });
        const collector = createStdoutCollector(onProgress);
        const r = await runBinary(bin, args, timeoutMs, { signal, onStdoutLine: collector.onLine });
        if (r.timedOut) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, true)); }
        if (r.code !== 0) { logFailureTail(r.stderr); throw new Error(mapYtDlpError(r.stderr, false)); }
        // v8.0 U1 (§1.1) — after_move ফাইনাল পাথই প্রথম পছন্দ;
        // না থাকলে ফিল্টার করা finder (`.part` কখনো নয়)।
        const found = pickDownloadedFile({ afterMovePath: collector.state.afterMovePath, finderResult: findDownloadedIn(dir, prefix) });
        // v8.0 U10 — exit 0 কিন্তু ফাইল নেই: আসল stderr-টেইল লগে।
        if (!found) { logFailureTail(r.stderr); throw new Error('YtDlp finished but produced no video file'); }
        if (found.sizeBytes > maxMb * 1024 * 1024) {
            try { fs.unlinkSync(found.filePath); } catch {}
            throw new Error(`video exceeds ${maxMb}MB`);
        }
        const filePath = found.filePath;
        return {
            kind: 'file', filePath, mime: 'video/mp4',
            sizeBytes: found.sizeBytes, provider: 'YtDlp', title: null,
            cleanupFile: async () => { try { fs.unlinkSync(filePath); } catch {} }
        };
    } finally {
        if (cookiesFile) { try { fs.unlinkSync(cookiesFile); } catch {} }
    }
}

/**
 * Media v5.0 §2 — `yt-dlp -J` probe: real title / upload_date / format
 * list for a URL, WITHOUT downloading. Best-effort: any failure throws
 * (caller falls back to the default quality ladder). No cookies needed.
 * Returns formatPicker.parseFormatsJson() shape.
 */
async function getVideoFormats(videoUrl, { timeoutMs = 15000, cookiesB64 = null, fetchImpl = null, signal = null } = {}) {
    const bin = await resolveBinary({ fetchImpl });
    const formatPicker = require('./media/formatPicker');
    let cookiesFile = null;
    try {
        const envCookies = cookiesB64 || process.env.YT_COOKIES_B64 || '';
        if (String(envCookies).trim()) cookiesFile = writeCookiesTemp(envCookies);
        const args = [
            '--no-playlist', '--quiet', '--no-warnings', '--no-download',
            ...baseAntiBotArgs(),
            ...getPotPluginArgs(),
            '-J',
        ];
        if (cookiesFile) args.push('--cookies', cookiesFile);
        args.push(String(videoUrl));
        const r = await runBinary(bin, args, timeoutMs, { signal });
        if (r.timedOut || r.code !== 0) {
            logFailureTail(r.stderr);
            throw new Error(mapYtDlpError(r.stderr, r.timedOut));
        }
        return formatPicker.parseFormatsJson(r.stdout);
    } finally {
        if (cookiesFile) { try { fs.unlinkSync(cookiesFile); } catch {} }
    }
}

module.exports = {
    YTDLP_MAX_MB,
    YTDLP_BINARY_BROKEN_TTL_MS,
    resolveBinary,
    downloadYouTubeAudio,
    downloadYouTubeVideo,
    downloadSoundCloud,
    getVideoFormats,
    buildYoutubeArgs,
    buildYoutubeVideoArgs,
    buildSoundCloudArgs,
    baseAntiBotArgs,
    getPotPluginArgs,
    progressArgs,
    parseYtDlpProgressLine,
    YTDLP_PROGRESS_TEMPLATE,
    FINAL_MEDIA_EXTS,
    isFinalDownloadName,
    parseAfterMoveLine,
    createStdoutCollector,
    pickDownloadedFile,
    findDownloaded,
    findDownloadedIn,
    potPluginDir,
    potServerUrl,
    hasYtCookies,
    YTDLP_PLAYER_CLIENTS,
    POT_PLUGIN_DIR_DEFAULT,
    POT_SERVER_URL_DEFAULT,
    mapYtDlpError,
    stderrTail,
    writeCookiesTemp,
    redactForLog,
    splitCookieLines,
    logFailureTail,
    getYtDlpVersion,
    _resetYtDlpVersionCache,
    _resetBinaryBrokenCache,
    // v8.0 U3 — টেস্ট হুক: abort-এ চাইল্ড SIGKILL প্রমাণ করতে।
    _runBinary: runBinary
};
