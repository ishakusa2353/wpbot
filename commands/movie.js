'use strict';
/**
 * Maya M3a — .movie
 *
 * (1) সিনেমার তথ্য (OMDb, চাবি .env থেকে) — `.movie info <নাম>`
 *     আগের মতোই আছে, কোনো পরিবর্তন নেই।
 * (2) v8.0 movielinkbd ডাউনলোড — `.movie <নাম>` (ডিফল্ট):
 *     movielinkbd → /file/ টোকেন (LCG-XOR ডিকোড) → One Click / FSL →
 *     presigned R2 URL (+ TURBO fnckcdn মিরর) → স্ট্রিম ডাউনলোড →
 *     WhatsApp-এ সরাসরি ফাইল। Prime-এর নিয়ম (2026-12-05 21:33):
 *     <1 GB → ভিডিও মেসেজ (faststart রিমাক্স + প্রোগ্রেসিভ প্লে —
 *     চালাতে চালাতে দেখা যায়), বড় ফাইল → ডকুমেন্ট; >1.8GB → লিংক
 *     কার্ড (ডাউনলোড নয়)। পাঠানোর আগে integrity গেট (MOVIEXN F1):
 *     ffprobe দিয়ে কনটেইনার/কোডেক যাচাই + faststart রিমাক্স — সোর্স
 *     যা-ই দিক, যাচাই না করে ভুল mime-এ আর পাঠানো হয় না।
 *     মিরর ল্যাডার (tricks): MP4 /stream.mp4 → TURBO fnckcdn → R2 →
 *     GP (শেষ উপায়, একবারের অনুরোধ) → HLS রিমাক্স। সাজেশন ড্রয়ার:
 *     "Also Download" রেল + /filter টপ-আপ (cap 8)। থাম্বনেইল 320px
 *     JPEG, ভাষা info-line থেকে (সাইটের শব্দ "Bangla")।
 *     Telegram লিংক শুধু তথ্য, ডাউনলোড-পথ নয়।
 *     ডোমেইন রোটেট করে (fbhnxc → 8werw2 → akrgcn) — কোথাও হার্ডকোড
 *     করা হয় না; lib/media/movieLink.js রেজোলভার প্রতিবার resolve করে।
 *     লগে কখনো টোকেন বা presigned URL আসে না — শুধু host/আকার/আকৃতি।
 *
 * অগ্রগতি: .play/.video-র স্টাইল নয় — আলাদা ১২-ঘর ▰/▱ বার +
 * ধাপের শব্দ (🔍 খোঁজা → 📄 পেজ → 🔗 লিংক → ⬇ ডাউনলোড → 📤 পাঠানো)।
 */
const fs = require('node:fs');
const path = require('node:path');
const S = require('../lib/origStore');
const movieLink = (() => { try { return require('../lib/media/movieLink'); } catch { return null; } })();
const apkEngine = (() => { try { return require('../lib/media/apkEngine'); } catch { return null; } })();
const progressEngine = (() => { try { return require('../lib/ui/progressEngine'); } catch { return null; } })();
const buttonEngine = (() => { try { return require('../lib/buttonEngine'); } catch { return null; } })();
const mediaTimeout = (() => { try { return require('../lib/mediaTimeout'); } catch { return null; } })();

const USAGE = 'ব্যবহার: `.movie <সিনেমার নাম>` — যেমন `.movie Rusty Blade` • তথ্য দেখতে `.movie info <নাম>`';
// OMDb NO_KEY — M3a থেকে verbatim (আগের movie.js-এর মতোই)।
const NO_KEY = 'OMDb চাবি সেট করা নেই — বসকে .env-এ OMDB_API_KEY যোগ করতে বলো, তারপর আবার চেষ্টা করো।';
const NO_RESULTS = '❌ কিছু পাওয়া যায়নি।\n\nআরেকভাবে লিখে দেখো, বা `.movie info <নাম>` দিয়ে শুধু তথ্য দেখো।';

// U9/9 — BRAND_FOOTER_TEXT শুধু canonical import থেকে (lib/ui/brandFooter)।
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');

// ── test seam (video.js-এর মতো: হ্যান্ডলার-টেস্টে রেজোলভার স্টাব করা যায়) ──
let testDeps = {};
function getMovieLink() { return testDeps.movieLink || movieLink; }
function getApkEngine() { return testDeps.apkEngine || apkEngine; }
function getButtonEngine() { return testDeps.buttonEngine || buttonEngine; }
function getProgressEngine() { return testDeps.progressEngine || progressEngine; }
// MOVIE-LEO U-M7c — mediaTimeout seam (guard-fire observation);
const mediaTimeoutMod = (() => { try { return require('../lib/mediaTimeout'); } catch { return null; } })();
function getMediaTimeout() { return testDeps.mediaTimeout || mediaTimeoutMod; }
// MOVIEXN F1 — ffmpeg seam (probe + remux); tests inject a fake, live
// code lazily requires the real module.
const ffmpegMod = (() => { try { return require('../lib/media/ffmpeg'); } catch { return null; } })();
function getFfmpeg() { return testDeps.ffmpeg || ffmpegMod; }

// ── D1 (Prime 2026-12-05 13:28) — "নীরবে আবার পাঠাও" ─────────────────────
// একই চ্যাটে একই মুভি+কোয়ালিটি উইন্ডোর মধ্যে আবার চাইলে আগের পাঠানো
// ফাইলটাই নীরবে আবার পাঠানো হয় — নতুন ডাউনলোড নয়, কোনো নোট নয়,
// কোনো প্রগ্রেস কার্ড নয়। উইন্ডো শেষ হলে ফাইল মুছে যায়। রেজিস্ট্রি
// in-memory (প্রসেস রিস্টার্টে হারায় — সৎ সীমা)।
const MOVIE_RESEND_WINDOW_MS = 10 * 60 * 1000;
const resendStore = new Map(); // key: chatId\0slug\0quality → entry

function resendKey(chatId, slug, quality) {
    return `${String(chatId || '')}\u0000${String(slug || '').toLowerCase()}\u0000${String(quality || '').toLowerCase()}`;
}

function clearResendEntry(entry, { deleteFile = true } = {}) {
    if (!entry) return;
    if (entry.timer) { try { clearTimeout(entry.timer); } catch {} }
    resendStore.delete(entry.key);
    if (deleteFile && entry.diskPath) {
        try { if (fs.existsSync(entry.diskPath)) fs.unlinkSync(entry.diskPath); } catch {}
    }
}

function registerResend({ chatId, slug, quality, diskPath, fileName, mime, isVideo, caption, thumb, sizeBytes }) {
    const key = resendKey(chatId, slug, quality);
    const prev = resendStore.get(key);
    if (prev) clearResendEntry(prev); // পুরনো ফাইল মুছে নতুনটা রাখো
    const entry = {
        key, chatId, slug, quality, diskPath, fileName, mime, isVideo,
        caption, thumb, sizeBytes, sentAt: Date.now(), timer: null,
    };
    entry.timer = setTimeout(() => clearResendEntry(entry), MOVIE_RESEND_WINDOW_MS);
    if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref();
    resendStore.set(key, entry);
    return entry;
}

function findResend(chatId, slug, quality) {
    const entry = resendStore.get(resendKey(chatId, slug, quality));
    if (!entry) return null;
    if (Date.now() - entry.sentAt > MOVIE_RESEND_WINDOW_MS) { clearResendEntry(entry); return null; }
    try {
        if (!entry.diskPath || !fs.existsSync(entry.diskPath)) { clearResendEntry(entry, { deleteFile: false }); return null; }
    } catch { return null; }
    return entry;
}

async function resendStoredFile(sock, chatId, message, entry) {
    const media = buildMovieMedia({
        diskPath: entry.diskPath, fileName: entry.fileName, mime: entry.mime,
        caption: entry.caption, thumb: entry.thumb, isVideo: entry.isVideo,
    });
    await sock.sendMessage(chatId, media, { quoted: message });
    // উইন্ডো শেষ পাঠানো থেকে আবার গোনা হয় (ট্যাপ-ট্যাপ ১০ মিনিটের মধ্যে
    // থাকলে বারবার নীরবে যাবে, প্রতিবার নতুন ডাউনলোড নয়)।
    entry.sentAt = Date.now();
    if (entry.timer) { try { clearTimeout(entry.timer); } catch {} }
    entry.timer = setTimeout(() => clearResendEntry(entry), MOVIE_RESEND_WINDOW_MS);
    if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref();
    try { console.log(`[movie] resend kind=${entry.isVideo ? 'video' : 'document'} size=${entry.sizeBytes} quality=${entry.quality}`); } catch {}
}

/** Pure: ডিস্কের ফাইল → Baileys মিডিয়া-মেসেজ (ভিডিও/ডকুমেন্ট)। */
function buildMovieMedia({ diskPath, fileName, mime, caption, thumb, isVideo }) {
    const media = isVideo
        ? { video: { url: diskPath }, mimetype: mime, fileName, caption }
        : { document: { url: diskPath }, mimetype: mime, fileName, caption };
    if (thumb) media.jpegThumbnail = thumb;
    return media;
}

// ── MOVIEXN F1/F2 — integrity gate + size truth ─────────────────────────
// F2: সাইট-ঘোষিত সাইজ কখনোই নিশ্চিত নয় (লাইভ-প্রমাণ: 349 MB বলেছিল,
// আসল 335.8 MB; আগের টেস্টে উল্টো — 415 বলেছিল, আসল 439 MB)।
// ড্রয়ার/কোয়ালিটি-কার্ড/টপ-মেটা লেবেল তাই `≈` চিহ্ন পায় — এই
// লেবেলগুলোতে প্রিফ্লাইট-যাচাই করা সাইজ আসে না (সরাসরি URL না খুলে
// প্রিফ্লাইট করা যায় না); আসল সাইজ শুধু ডাউনলোডের পরের ক্যাপশনে।
// MOVIE-LEO A6 (§13.2): একটাই ফরম্যাটার — sizeBytes থাকলে fmtSize
// (progressEngine.fmtSize ≡ apkEngine.fmtSizeDecimal: GB-তে ২ দশমিক,
// MB-তে ১) দিয়ে বানাও; সাইট-লেবেলের কাঁচা স্ট্রিং ("2.7 GB" বনাম
// "2.80 GB" অমিল) আর ব্যবহার হয় না। sizeBytes না থাকলে (পুরনো
// স্টাব/টেস্ট) কাঁচা লেবেলই ফলব্যাক।
function displaySizeLabel(q) {
    const label = String(q?.sizeLabel || '').trim();
    const bytes = Number(q?.sizeBytes) || 0;
    if (bytes > 0) return `≈${fmtSize(bytes)}`;
    if (!label) return '';
    return `≈${label}`;
}

/** Pure (M1-c): সাইট-সাইজ থেকেই ডেলিভারি-ধরন — প্রোব লাগে না। */
function deliveryLabelFor(sizeBytes, streamMaxBytes) {
    const n = Number(sizeBytes) || 0;
    if (!(n > 0)) return '';
    const streamMax = Number(streamMaxBytes) || 1024 * 1000 * 1000;
    if (n < streamMax) return '🎬 ভিডিও';
    if (n <= 1800 * 1000 * 1000) return '📄 ডকুমেন্ট';
    return '🔗 লিংক only';
}

/** Pure: সেকেন্ড → বাংলা সময় (9692s → "2ঘ 41মি"; 120s → "2মি")। */
function formatDurationBn(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (hh > 0) return `${hh}ঘ ${mm}মি`;
    if (mm > 0) return ss > 0 ? `${mm}মি ${ss}সে` : `${mm}মি`;
    return `${ss}সে`;
}

function toBnDigits(n) {
    return String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}

/**
 * Pure (M4-d): ডাউনলোডের মোটামুটি সময় — লাইভ-মাপা ~10 MB/s egress
 * (720p 1.57 GB ≈ 143s) ধরে; "মতো" শব্দে মোটামুটি-ভাব স্পষ্ট।
 */
function estimateDownloadMinutes(totalBytes) {
    const n = Number(totalBytes) || 0;
    if (!(n > 0)) return 0;
    return Math.max(1, Math.ceil(n / (10 * 1000 * 1000) / 60));
}

/**
 * Pure (U-M5): প্রোব-মেটাডেটা → ক্যাপশন-লাইন; অজানা হলে '' (অনুমান নয়)।
 * 9692s + 1280×720 → "▸ সময়: 2ঘ 41মি • রেজোলিউশন: 1280×720" (§13.2 A5)।
 */
function formatProbeMeta(probe) {
    const dur = Math.round(Number(probe?.durationSec) || 0);
    const w = Math.floor(Number(probe?.width) || 0);
    const h = Math.floor(Number(probe?.height) || 0);
    const parts = [];
    if (dur > 0) parts.push(`সময়: ${formatDurationBn(dur)}`);
    if (w > 0 && h > 0) parts.push(`রেজোলিউশন: ${w}×${h}`);
    if (!parts.length) return '';
    return `▸ ${parts.join(' • ')}`;
}

// ── U-M3 — ডিসপ্লে-টাইটেল ক্লিনিং (movieLink.cleanDisplayTitle-এর পাতলা
// মোড়ক; স্টাব-সুরক্ষা: স্টাবে হেল্পার না থাকলে আসল মডিউলের pure
// হেল্পার — কাঁচা টাইটেল নয়, কারণ ক্লিনিং ডিসপ্লে-স্তরের নিয়ম,
// নেটওয়ার্ক-সিম নয়) ────────────────────────────────────────────────
function cleanTitle(t) {
    const ml = getMovieLink();
    if (ml && typeof ml.cleanDisplayTitle === 'function') return ml.cleanDisplayTitle(t);
    if (movieLink && typeof movieLink.cleanDisplayTitle === 'function') return movieLink.cleanDisplayTitle(t);
    return String(t || '');
}
function titleHasYear(t) {
    const ml = getMovieLink();
    if (ml && typeof ml.displayTitleHasYear === 'function') return ml.displayTitleHasYear(t);
    if (movieLink && typeof movieLink.displayTitleHasYear === 'function') return movieLink.displayTitleHasYear(t);
    return /\(\s*(19|20)\d{2}\s*\)/.test(String(t || ''));
}

/** Pure: ঘোষিত বনাম আসল সাইজে 1%-এর বেশি পার্থক্য থাকলে সৎ নোট-লাইন, নইলে ''। */
function sizeMismatchNote(declaredBytes, actualBytes) {
    const d = Number(declaredBytes) || 0;
    const a = Number(actualBytes) || 0;
    if (!(d > 0) || !(a > 0) || d === a) return '';
    if (Math.abs(d - a) / d <= 0.01) return '';
    return `▸ সাইট বলেছিল ${fmtSize(d)}, আসল ${fmtSize(a)}`;
}

/** '.mkv'/'.avi'/… → '.mp4' (রিমাক্স-আউটপুটের নাম — কনটেইনার এখন MP4)। */
function toMp4FileName(name) {
    const base = String(name || 'movie').trim() || 'movie';
    if (/\.mp4$/i.test(base)) return base;
    return `${base.replace(/\.(mkv|avi|mov|webm|m4v)$/i, '')}.mp4`;
}

// F1: ডাউনলোড-পরবর্তী integrity গেট — পাঠানোর আগে ফাইলটা আসলে কী,
// সেটা ffprobe দিয়ে জেনে নাও (mime আর ফাইলনাম দেখে নয়)।
//   - ffmpeg নেই → FFMPEG_UNAVAILABLE (fail-closed — যাচাই ছাড়া পাঠিও না)
//   - ভিডিও স্ট্রিম নেই / প্রোব ব্যর্থ → NOT_A_VIDEO
//   - h264 নয় (HEVC/AV1/VP9…) → UNSUPPORTED_VIDEO — এই ইউনিটে
//     ৩০০MB+ ফাইলের ফুল রি-এনকোড করা হয় না (600s বাজেট); সৎ মেসেজ।
//   - h264 + AAC/নো-অডিও → faststart রিমাক্স (copy, প্রায় শূন্য CPU)
//   - h264 + অন্য অডিও → ভিডিও copy + অডিও AAC 128k (faststart) —
//     toWhatsAppMp4-র একই প্যাটার্ন, কিন্তু ডাউনস্কেল-শাখা ছাড়া:
//     সাইট কোয়ালিটি নিয়ে মিথ্যে বললে toWhatsAppMp4 পুরো ভিডিও
//     রি-এনকোড করত (336MB-তে বাজেট ফুরোয়); এখানে কখনো ভিডিও
//     রি-এনকোড হয় না।
// alreadyFaststart (HLS পথ — ffmpeg দিয়েই faststart রিমাক্স করা):
// প্রোব-যাচাই শুধু, আবার রিমাক্স নয়।
// সফলে { diskPath, sizeBytes, contentType: 'video/mp4', cleanupFile }
// ফেরত দেয় (diskPath = রিমাক্স-আউটপুট; মূল ডাউনলোড কলার মুছবে)।
async function prepareMovieForSend(result, { alreadyFaststart = false } = {}) {
    const ff = getFfmpeg();
    const diskPath = result?.diskPath || '';
    if (!diskPath) {
        const err = new Error('ডাউনলোড করা ফাইল পাওয়া যায়নি');
        err.code = 'NOT_A_VIDEO';
        throw err;
    }
    if (!ff || typeof ff.probeFfmpeg !== 'function' || typeof ff.probeContainer !== 'function') {
        const err = new Error('ffmpeg মডিউল পাওয়া যায়নি');
        err.code = 'FFMPEG_UNAVAILABLE';
        throw err;
    }
    const hasFfmpeg = await ff.probeFfmpeg().catch(() => false);
    if (!hasFfmpeg) {
        const err = new Error('ffmpeg binary not available');
        err.code = 'FFMPEG_UNAVAILABLE';
        throw err;
    }
    const probe = await ff.probeContainer(diskPath).catch(() => null);
    const videoCodec = String(probe?.video || '').toLowerCase();
    const audioCodec = String(probe?.audio || '').toLowerCase();
    try {
        console.log(`[movie] probe container=${probe?.format || '?'} video=${videoCodec || '?'} audio=${audioCodec || 'none'} duration=${Math.round(Number(probe?.durationSec) || 0)}s size=${Number(result?.sizeBytes) || 0}`);
    } catch {}
    if (!videoCodec) {
        const err = new Error('ফাইলে কোনো ভিডিও স্ট্রিম নেই');
        err.code = 'NOT_A_VIDEO';
        throw err;
    }
    if (videoCodec !== 'h264') {
        const err = new Error(`অসমর্থিত ভিডিও কোডেক: ${videoCodec}`);
        err.code = 'UNSUPPORTED_VIDEO';
        err.videoCodec = videoCodec;
        throw err;
    }
    let diskSize = 0;
    try { diskSize = fs.statSync(diskPath).size; } catch {}
    // U-M5 — ক্যাপশনের মেটাডেটা: প্রোব ইতিমধ্যে duration/resolution জানে।
    const probeMeta = {
        durationSec: Math.round(Number(probe?.durationSec) || 0),
        width: Math.max(0, Math.floor(Number(probe?.width) || 0)),
        height: Math.max(0, Math.floor(Number(probe?.height) || 0)),
    };
    if (alreadyFaststart) {
        return { diskPath, sizeBytes: diskSize || Number(result?.sizeBytes) || 0, contentType: 'video/mp4', cleanupFile: result.cleanupFile, probe: probeMeta };
    }
    const outPath = path.join(path.dirname(diskPath), `movie-fs-${Date.now()}-${Math.floor(Math.random() * 1e6)}.mp4`);
    try {
        if (!audioCodec || audioCodec === 'aac') {
            if (typeof ff.remuxFaststart !== 'function') throw Object.assign(new Error('remuxFaststart missing'), { code: 'FFMPEG_UNAVAILABLE' });
            await ff.remuxFaststart(diskPath, outPath, { timeoutMs: 120000 });
        } else {
            if (typeof ff.runFfmpeg !== 'function') throw Object.assign(new Error('runFfmpeg missing'), { code: 'FFMPEG_UNAVAILABLE' });
            await ff.runFfmpeg(['-y', '-i', diskPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath], { timeoutMs: 120000 });
        }
    } catch (e) {
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
        const err = new Error(`রিমাক্স ব্যর্থ: ${String(e?.message || e).slice(0, 80)}`);
        err.code = (e && e.code) || 'FFMPEG_FAILED';
        throw err;
    }
    let outSize = 0;
    try { outSize = fs.statSync(outPath).size; } catch {}
    if (!(outSize > 0)) {
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
        const err = new Error('রিমাক্স খালি ফাইল দিয়েছে');
        err.code = 'FFMPEG_FAILED';
        throw err;
    }
    try { console.log(`[movie] remux in=${diskSize} out=${outSize} audio=${audioCodec || 'none'} -> faststart mp4`); } catch {}
    return {
        diskPath: outPath,
        sizeBytes: outSize,
        contentType: 'video/mp4',
        cleanupFile: () => { try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {} },
        probe: probeMeta,
    };
}

// ── OMDb info (M3a — আগের commands/movie.js থেকে verbatim) ─────────────────
/** Pure: OMDb রেকর্ড → কার্ড-সারি। */
function formatMovie(d) {
    const rows = [];
    if (d && d.Title) rows.push(`*${d.Title}* (${d.Year || '?'})`);
    if (d && d.Genre) rows.push(`ধরন: ${d.Genre}`);
    if (d && d.Director) rows.push(`পরিচালক: ${d.Director}`);
    if (d && d.Actors) rows.push(`অভিনেতা: ${d.Actors}`);
    if (d && d.imdbRating) rows.push(`IMDb: ${d.imdbRating}/10`);
    if (d && d.Runtime) rows.push(`সময়: ${d.Runtime}`);
    if (d && d.Plot && d.Plot !== 'N/A') rows.push(String(d.Plot).slice(0, 500));
    return rows;
}

async function movieInfoCommand(sock, chatId, message, query) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    const key = process.env.OMDB_API_KEY;
    if (!key) {
        await S.reply(sock, chatId, message, NO_KEY);
        return;
    }
    try {
        const res = await axios.get('https://www.omdbapi.com/', {
            params: { apikey: key, t: query, plot: 'short' },
            timeout: 8000,
        });
        const d = res && res.data;
        if (!d || d.Response === 'False') {
            await S.reply(sock, chatId, message, `“${query}” নামে সিনেমা পাওয়া যায়নি — বানান দেখে আবার চেষ্টা করো।`);
            return;
        }
        await S.reply(sock, chatId, message, S.card('🎬 সিনেমার তথ্য', formatMovie(d)));
    } catch (e) {
        console.error('[movie] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'সিনেমার তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

// ── distinct movie progress: 12-cell ▰/▱ bar + stage words ────────────────
const MOVIE_STAGES = [
    { id: 'search', label: '🔍 খোঁজা' },
    { id: 'page', label: '📄 পেজ' },
    { id: 'link', label: '🔗 লিংক' },
    { id: 'download', label: '⬇ ডাউনলোড' },
    { id: 'send', label: '📤 পাঠানো' },
];

function movieBar(pct) {
    const filled = Math.max(0, Math.min(12, Math.round((Number(pct) || 0) / 100 * 12)));
    return '▰'.repeat(filled) + '▱'.repeat(12 - filled);
}

function fmtSize(n) {
    const pe = getProgressEngine();
    if (pe && typeof pe.fmtSize === 'function') return pe.fmtSize(n);
    const x = Number(n) || 0;
    if (x >= 1e9) return `${(x / 1e9).toFixed(1)} GB`;
    if (x >= 1e6) return `${(x / 1e6).toFixed(1)} MB`;
    if (x >= 1e3) return `${(x / 1e3).toFixed(1)} KB`;
    return `${x} B`;
}

function fmtEta(sec) {
    const pe = getProgressEngine();
    if (pe && typeof pe.formatEta === 'function') return pe.formatEta(sec);
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return s >= 60 ? `${Math.floor(s / 60)} মি ${s % 60} সে` : `${s} সে`;
}

/** পালস বার — progressEngine-র pulseBar (v7.5 U4 §3), না থাকলে একই আকৃতির ফলব্যাক। */
function moviePulseBar(elapsedSec) {
    const pe = getProgressEngine();
    if (pe && typeof pe.pulseBar === 'function') return pe.pulseBar(Math.floor(Number(elapsedSec) || 0));
    const start = Math.floor(Number(elapsedSec) || 0) % 7;
    return '▱'.repeat(start) + '▰'.repeat(4) + '▱'.repeat(6 - start);
}

/** Pure text builder — exported for tests. */
function buildMovieProgressText({ title, quality, stage, pct = 0, received = 0, total = 0, speedBps = 0, etaSec = 0, elapsedSec = 0, guardNote = false } = {}) {
    const stageLine = MOVIE_STAGES.map((s) => (s.id === stage ? `*${s.label}*` : s.label)).join(' → ');
    const lines = [
        `🎬 *${String(title || 'মুভি').slice(0, 60)}*${quality ? ` • ${quality}` : ''}`,
        '',
        stageLine,
        '',
    ];
    // M4-d (§13.4): ডাউনলোড-শুরুর লাইন — সাইজ + মোটামুটি সময় + "আবার
    // ট্যাপ নয়" (তিনটেই আসল ডেটা থেকে; total অজানা হলে লাইন নেই)।
    if (stage === 'download' && total > 0) {
        lines.push(`⏳ ${fmtSize(total)} ডাউনলোড হচ্ছে — ${toBnDigits(estimateDownloadMinutes(total))} মিনিটের মতো লাগবে, আবার ট্যাপ করতে হবে না।`);
    }
    if (stage === 'send') {
        // পাঠানোর ধাপে % ভুয়া হতো (Baileys আপলোড-কলব্যাক দেয় না) —
        // বার/% নয়, আসল আকার দেখাও।
        lines.push(`📤 পাঠানো হচ্ছে${received > 0 ? ` • ${fmtSize(received)}` : ''}`);
    } else if (!(total > 0)) {
        // মোট আকার অজানা (প্রিফ্লাইট ব্যর্থ / সাইট-লেবেল ভুল প্রমাণিত):
        // পালস বার + লাইভ বাইট — কখনো "0 B / 0 B" নয় (F9; progressEngine-র
        // ZERO `0 B` RULE-এর একই কনভেনশন)।
        const frame = moviePulseBar(elapsedSec);
        if (received > 0) lines.push(`${frame} *${fmtSize(received)}* • মোট আকার অজানা`);
        else lines.push(`${frame}`);
        if (speedBps > 0) lines.push(`▸ গতি: ${fmtSize(speedBps)}/s`);
    } else {
        lines.push(`${movieBar(pct)} ${Math.max(0, Math.min(100, Math.round(Number(pct) || 0)))}%`);
        lines.push(`▸ ${fmtSize(received)} / ${fmtSize(total)}`);
        if (speedBps > 0) lines.push(`▸ গতি: ${fmtSize(speedBps)}/s • বাকি: ${fmtEta(etaSec)}`);
    }
    if (elapsedSec > 0) lines.push(`▸ সময়: ${fmtEta(elapsedSec)}`);
    // U-M7c (D-M7): কিউ-গার্ড ফায়ার করলে নীরব force-release নয় — এক
    // লাইনে সৎ জানানো (ডাউনলোড তখনো চলছে বলেই লাইনটা রেন্ডার হয়)।
    if (guardNote) lines.push(`⏳ ডাউনলোড চলছে — কিউ-গার্ড ছেড়ে দিয়েছে, ফাইল আসছে।`);
    return lines.join('\n');
}

function createMovieProgress(sock, chatId, { title, quality, quoted } = {}) {
    const pe = getProgressEngine();
    const state = {
        stage: 'search',
        pct: 0,
        received: 0,
        total: 0,
        speedBps: 0,
        etaSec: 0,
        startedAt: Date.now(),
        lastEditAt: 0,
        lastPct: -1,
        key: null,
        guardNote: false,
    };
    let ema = 0;
    let lastBytes = 0;
    let lastAt = 0;
    // U-M7c — গার্ড-ফায়ার পোল: এই চ্যাটে গার্ড ফায়ার করলে একবারই নোট
    // তোলো (takeGuardFire একবার true দেয়, তারপর মুছে যায়)।
    const pollGuardFire = () => {
        if (state.guardNote) return;
        try {
            const mt = getMediaTimeout();
            if (mt && typeof mt.takeGuardFire === 'function' && mt.takeGuardFire(chatId)) state.guardNote = true;
        } catch {}
    };
    const render = () => buildMovieProgressText({
        title, quality,
        stage: state.stage,
        pct: state.pct,
        received: state.received,
        total: state.total,
        speedBps: state.speedBps,
        etaSec: state.etaSec,
        elapsedSec: Math.floor((Date.now() - state.startedAt) / 1000),
        guardNote: state.guardNote,
    });
    async function edit(force) {
        if (!state.key) return;
        const now = Date.now();
        const pct = state.pct;
        // shouldEdit-এ `now` পাস করা বাধ্যতামূলক — না পাস করলে now=0 ধরে
        // `now - lastEditAt` সবসময় ঋণাত্মক হয়, মাঝ-ডাউনলোড tick-এডিট
        // কখনোই ফায়ার হতো না (শুধু force / 100% ফায়ার হতো)।
        const should = force || !pe || typeof pe.shouldEdit !== 'function'
            ? true
            : pe.shouldEdit({ lastEditAt: state.lastEditAt, lastPct: state.lastPct, pct, now, unknownTotal: !(state.total > 0) });
        if (!should) return;
        state.lastEditAt = now;
        state.lastPct = pct;
        try {
            // P0-1: `edit` কনটেন্টে — Baileys `edit` দেখে শুধু কনটেন্টে
            // (messages-send.js:1091, messages.js:514-522); অপশনে দিলে
            // প্রতিটি আপডেট নতুন মেসেজ হয়ে যেত (লাইভ-টেস্ট: ৪× 0% + ২× 100%)।
            await sock.sendMessage(chatId, { text: render(), edit: state.key });
        } catch (err) {
            // P0-2: নীরব catch নয় — এডিট ব্যর্থ হলে লগে আসবে।
            try { console.error('[movie] progress edit failed:', err && err.message); } catch {}
        }
    }
    return {
        async start(stage) {
            if (stage) state.stage = stage;
            try {
                const sent = await sock.sendMessage(chatId, { text: render() }, quoted ? { quoted } : undefined);
                state.key = sent?.key || null;
            } catch (err) {
                try { console.error('[movie] progress start failed:', err && err.message); } catch {}
            }
        },
        setStage(stage, { total } = {}) {
            state.stage = stage;
            // M4-d: ডাউনলোড-ধাপে প্রিফ্লাইট-যাচাই করা total বসে — প্রগ্রেস
            // টেক্সটে "আবার ট্যাপ নয়" লাইন আসে (total অজানা হলে নয়)।
            if (stage === 'download' && Number(total) > 0) state.total = Number(total);
            if (stage === 'download') { state.pct = 0; state.received = 0; }
            pollGuardFire();
            edit(true);
        },
        tick(received, total) {
            const now = Date.now();
            const prev = state.received;
            state.received = Number(received) || 0;
            const t = Number(total) || 0;
            if (t > 0) {
                // সাইজ-সত্য (F3): ঘোষিত total ভুল প্রমাণিত হলে (আসল বাইট
                // বেশি) total-কে অজানা ধরে নাও — received > total কখনো
                // দেখিয়ো না, বার 100%-এ আটকে দিয়ো না।
                state.total = state.received > t ? 0 : t;
            }
            if (state.total > 0) state.pct = Math.min(100, Math.round(state.received / state.total * 100));
            if (pe && typeof pe.emaSpeed === 'function') {
                const out = pe.emaSpeed(ema, state.received, lastBytes, now, lastAt);
                ema = out.ema; lastBytes = out.lastBytes; lastAt = out.lastAt;
                state.speedBps = ema;
                if (ema > 0 && state.total > state.received) state.etaSec = (state.total - state.received) / ema;
            } else if (lastAt && now > lastAt) {
                state.speedBps = (state.received - prev) / ((now - lastAt) / 1000);
            }
            lastAt = now;
            pollGuardFire();
            edit(false);
        },
        uploading() { this.setStage('send'); },
        async finish() {
            if (!state.key) return;
            // P0-1-এর পর এডিট একই মেসেজ বদলায় — state.key-ই শেষ-দেখানো
            // কার্ড, তাই finish() সেটাই মোছে (আগে শুধু প্রথম কার্ডের key ছিল)।
            try { await sock.sendMessage(chatId, { delete: state.key }); } catch (err) {
                try { await sock.sendMessage(chatId, { delete: state.key }); } catch (err2) {
                    try { console.error('[movie] progress delete failed:', err2 && err2.message); } catch {}
                }
            }
            state.key = null;
        },
        async fail(text) {
            const msg = String(text || '❌ কিছু একটা ভুল হয়েছে।');
            if (state.key) {
                try { await sock.sendMessage(chatId, { text: msg, edit: state.key }); state.key = null; return; } catch (err) {
                    try { console.error('[movie] progress fail-edit failed:', err && err.message); } catch {}
                }
            }
            try { await sock.sendMessage(chatId, { text: msg }, quoted ? { quoted } : undefined); } catch {}
        },
        _state: state,
    };
}

// ── cards ───────────────────────────────────────────────────────────────────
function qualityButtons(slug, qualities, codecLabels) {
    return (qualities || []).map((q) => ({
        // P2-2: small-caps নয় — plain লেবেল (Tecno-তে small-caps ALL-CAPS
        // হয়ে রেন্ডার হয়; বাটন-অডিটের সিদ্ধান্ত)।
        // MOVIEXN F2: সাইজ সাইট-ঘোষিত — `≈` চিহ্ন সহ (আসল সাইজ
        // ডাউনলোডের পরের ক্যাপশনে)।
        // MOVIE-LEO M1-a: ট্যাপের আগেই কোডেক-লেবেল (✅ H.264 / ⚠️ HEVC / ?)
        // — লেবেল না থাকলে (প্রোব হয়নি) "?" — কখনো অনুমান নয়।
        text: `${q.quality} • ${displaySizeLabel(q)} • ${(codecLabels && codecLabels.get(q.quality)?.label) || '?'}`,
        id: `.movie get ${slug} ${q.quality}`,
        type: 'quick_reply',
    }));
}

/** interim লোডিং মেসেজ (F5) — কার্ড এলে ডিলিট হয়। ব্যর্থ হলে null, ফ্লো থামে না।
 * MOVIE-LEO M4-a (লেজি লোডিং): মেসেজ শুধু তখনই পাঠানো হয় যখন কাজ
 * LOADING_DELAY_MS (2.5s) ছাড়ায় — দ্রুত সার্চ/পিক-এ লোডিং মেসেজই
 * আসে না, তাই D1/D2 ডিলিট-মার্কারও থাকে না। showLoading এখন হ্যান্ডেল
 * ফেরত দেয় (সিঙ্ক); hideLoading-এ হ্যান্ডেল দিলে দেখানো হয়ে থাকলে
 * ডিলিট হয়, না হলে কিছুই পাঠানো হয় না। টেস্টে loadingDelayMs
 * (__setTestDeps) দিয়ে ডিলে ছোট করা যায়। */
const LOADING_DELAY_MS = 2500;
function loadingDelayMs() {
    const d = Number(testDeps.loadingDelayMs);
    return Number.isFinite(d) && d >= 0 ? d : LOADING_DELAY_MS;
}
function showLoading(sock, chatId, message, text) {
    const state = { fired: false, done: false, key: null, resolve: null };
    const keyPromise = new Promise((resolve) => { state.resolve = resolve; });
    const timer = setTimeout(() => {
        state.fired = true;
        (async () => {
            let k = null;
            try { const sent = await sock.sendMessage(chatId, { text }, { quoted: message }); k = sent?.key || null; } catch { k = null; }
            state.key = k; state.done = true; state.resolve(k);
        })();
    }, loadingDelayMs());
    if (timer.unref) timer.unref();
    return {
        keyPromise,
        async takeKey() {
            if (state.done) return state.key;
            if (state.fired) return keyPromise; // পাঠানো চলছে — শেষের অপেক্ষা
            clearTimeout(timer);
            state.done = true; state.resolve(null);
            return null;
        },
    };
}
async function hideLoading(sock, chatId, loadingOrKey) {
    let key = null;
    if (loadingOrKey && typeof loadingOrKey.takeKey === 'function') {
        try { key = await loadingOrKey.takeKey(); } catch { key = null; }
    } else if (loadingOrKey) {
        key = loadingOrKey;
    }
    if (!key) return;
    try { await sock.sendMessage(chatId, { delete: key }); } catch {}
}

async function sendResultsCard(sock, chatId, message, query, results, base, loadingKey) {
    const be = getButtonEngine();
    const top = results[0];
    let topQualities = [];
    let topMovie = null;
    const ml = getMovieLink();
    if (ml && top) {
        try {
            topMovie = await ml.getMovieQualities(top.slug, { base });
            topQualities = (topMovie && topMovie.qualities) || [];
        } catch {}
    }
    // SUGGESTIONS drawer: the top movie's "Also Download" rail (+ /filter
    // top-up when the rail is thin), cap 8, numbering continues past the
    // search results. One single_select, two sections (MOVIES + SUGGESTIONS).
    let suggestions = [];
    if (ml && typeof ml.suggestForMovie === 'function' && topMovie) {
        try {
            suggestions = await ml.suggestForMovie({
                slug: top.slug,
                genre: topMovie.genre || '',
                year: (topMovie.info && topMovie.info.year) || '',
                language: topMovie.language || '',
                rail: topMovie.rail || [],
                shownSlugs: results.map((r) => r.slug),
            }, { base });
        } catch {}
    }
    const rows = results.map((r, i) => ({
        header: '',
        // U-M3: ড্রয়ার-রো-তেও পরিষ্কার টাইটেল (slug/ম্যাচ অপরিবর্তিত)।
        title: `❖ ${i + 1}. ${cleanTitle(r.title).slice(0, 48)}`,
        description: `${r.type || 'movie'} • ${r.year || ''}`.trim(),
        id: `.movie pick ${r.slug}`,
    }));
    const suggestionRows = (suggestions || []).map((s, i) => ({
        header: '',
        title: `❖ ${results.length + i + 1}. ${cleanTitle(s.title).slice(0, 48)}`,
        description: `${s.language || ''}${s.rating ? ` • ⭐${s.rating}` : ''}`.trim(),
        id: `.movie pick ${s.slug}`,
    }));
    // P2-1: টপ মুভির ভাষা/ধরন/IMDb + সেরা কোয়ালিটির সাইজ + সোর্স — ডেটা
    // আগেই আনা হয় (getMovieQualities), শুধু রেন্ডার বাকি ছিল। যা নেই তা
    // বাদ যায় (সৎ omission); নায়ক/নায়িকা OMDb ছাড়া পাওয়া যায় না —
    // D2 খোলা, বানানো হয় না।
    let topMetaLine = '';
    if (topMovie) {
        const parts = [];
        const lang = topMovie.languageBn || topMovie.language;
        if (lang) parts.push(`ভাষা: ${lang}`);
        if (topMovie.genre) parts.push(`ধরন: ${topMovie.genre}`);
        if (topMovie.imdb) parts.push(`IMDb: ${topMovie.imdb}/10`);
        const topQ = (topMovie.qualities || [])[0];
        if (topQ) parts.push(`${topQ.quality} • ${displaySizeLabel(topQ)}`);
        parts.push('সোর্স: MovieLinkBD');
        if (parts.length) topMetaLine = `▸ ${parts.join(' • ')}`;
    }
    // U-M3 — বডি-লাইনে সাল-ডিডুপ: টাইটেলে (YYYY) থাকলে আর জুড়ো না
    // ("Good Luck to You Leo Grande(2022) (2022)" হতো)।
    const resultLine = (r, i) => {
        const shown = cleanTitle(r.title).slice(0, 50);
        const yearSuffix = (r.year && !titleHasYear(shown)) ? ` (${r.year})` : '';
        return `*${i + 1}.* ${shown}${yearSuffix}`;
    };
    const body = [
        `🎬 *MOVIELINKBD • সার্চ*`,
        `▸ খোঁজ: _${String(query).slice(0, 50)}_`,
        ...(topMetaLine ? [topMetaLine] : []),
        ...results.map((r, i) => resultLine(r, i)),
        ...(suggestions.length ? [
            '',
            `▸ আরও সাজেশন:`,
            ...suggestions.map((s, i) => resultLine(s, results.length + i)),
        ] : []),
        '',
        `👇 _পছন্দের মুভিটা নিচের তালিকা থেকে ট্যাপ করো — তারপর কোয়ালিটি বেছে নাও।_`,
    ].join('\n');
    await hideLoading(sock, chatId, loadingKey);
    if (be && typeof be.sendInteractiveCard === 'function') {
        await be.sendInteractiveCard(sock, chatId, {
            body,
            // U-M5: হেডার বাংলায় একরকম (বডির "সার্চ"-এর সাথে মিলিয়ে)।
            headerTitle: '🎬 MOVIELINKBD • সার্চ',
            headerSubtitle: '✦ মুভি বেছে নাও',
            headerType: 'text',
            useVerifiedQuote: true,
            buttons: [
                {
                    // F4: সার্চ-কার্ডে শুধু ড্রয়ার (মুভি + সাজেশন) — কোয়ালিটি
                    // চিপ শুধু কোয়ালিটি-কার্ডে। হেডারের সংখ্যায় সাজেশন ধরা।
                    text: `❖ মুভি বেছে নাও (${results.length + suggestionRows.length}টি)`,
                    type: 'single_select',
                    sections: [
                        { title: 'MOVIES', rows },
                        ...(suggestionRows.length ? [{ title: 'SUGGESTIONS', rows: suggestionRows }] : []),
                    ],
                },
            ],
            quoted: message,
        });
        return;
    }
    const fallback = [
        body,
        '',
        ...results.map((r, i) => `${i + 1}. \`.movie pick ${r.slug}\``),
        ...(suggestions.length ? suggestions.map((s, i) => `${results.length + i + 1}. \`.movie pick ${s.slug}\``) : []),
        topQualities.length ? `দ্রুত: ${topQualities.map((q) => `\`.movie get ${top.slug} ${q.quality}\``).join(' • ')}` : '',
    ].join('\n');
    return sock.sendMessage(chatId, { text: fallback }, { quoted: message });
}

async function sendQualityCard(sock, chatId, message, movie, loadingKey, base) {
    const be = getButtonEngine();
    const ml = getMovieLink();
    const slug = String(movie.slug || movie.pageUrl || '').split('/movie/').pop().split('/')[0];
    const qualities = movie.qualities || [];
    const streamMax = Number(ml?.VIDEO_STREAM_MAX_BYTES) || 1024 * 1000 * 1000;
    // MOVIE-LEO M1-a — কার্ড পাঠানোর আগেই কোডেক-লেবেল (লোডিং তখনো
    // দৃশ্যমান, তাই +5–15s লেটেন্সি ঢাকা থাকে)। প্রোব ব্যর্থ/সময়-ফুরানো
    // → লেবেল "?" (অনুমান নয়); রেজোলভার না থাকলে (স্টাব) সব "?"।
    let codecLabels = new Map();
    if (ml && typeof ml.probeQualities === 'function' && qualities.length) {
        try { codecLabels = await ml.probeQualities(slug, qualities, { base }); } catch { codecLabels = new Map(); }
    }
    const codecLabel = (q) => (codecLabels.get(q.quality)?.label) || '?';
    const firstQuality = qualities.length ? qualities[0].quality : '480p';
    const body = [
        // U-M5: কোয়ালিটি-বডির শুরুতে বাংলা হেডার-লাইন (সার্চ-বডির ধাঁচে)।
        `🎬 *MOVIELINKBD • কোয়ালিটি*`,
        `🎬 *${cleanTitle(movie.title || 'মুভি').slice(0, 60)}*`,
        ...(movie.languageBn ? [`▸ ভাষা: ${movie.languageBn}`] : []),
        ...(movie.imdb ? [`▸ IMDb: ${movie.imdb}/10`] : []),
        // MOVIEXN F6 (Prime 2026-12-05 21:33) — 1 GB-এর কম হলে ভিডিও
        // মেসেজ হিসেবে যাবে (faststart + প্রোগ্রেসিভ প্লে — চালাতে
        // চালাতে দেখা যাবে), বড় ফাইল ডকুমেন্ট হিসেবে।
        `▸ কোয়ালিটি বেছে নাও — 1 GB-এর কম হলে ভিডিও হিসেবে যাবে, বড় ফাইল ডকুমেন্ট হিসেবে।`,
        // MOVIEXN F2 — আকার সাইটের হিসাব (≈) — আসল আকার ডাউনলোডের পর।
        `▸ আকার সাইটের হিসাব (≈) — আসল আকার ডাউনলোডের পর জানা যাবে।`,
        '',
        // M1-a + M1-c: প্রতি সারিতে কোডেক-লেবেল + ডেলিভারি-ধরন।
        ...qualities.map((q, i) => `*${i + 1}.* ${q.quality} • ${displaySizeLabel(q)} • ${codecLabel(q)}${deliveryLabelFor(q.sizeBytes, streamMax) ? ` • ${deliveryLabelFor(q.sizeBytes, streamMax)}` : ''}`),
        '',
        `👇 _নিচের বোতাম থেকে ট্যাপ করো, বা লিখো: \`.movie get ${slug} ${firstQuality}\`_`,
    ].join('\n');
    await hideLoading(sock, chatId, loadingKey);
    if (be && typeof be.sendInteractiveCard === 'function' && qualities.length) {
        await be.sendInteractiveCard(sock, chatId, {
            body,
            // U-M5: হেডার বাংলায় একরকম।
            headerTitle: '🎬 MOVIELINKBD • কোয়ালিটি',
            headerSubtitle: '✦ কোয়ালিটি বেছে নাও',
            headerType: 'text',
            useVerifiedQuote: true,
            buttons: qualityButtons(slug, qualities, codecLabels),
            quoted: message,
        });
        return;
    }
    return sock.sendMessage(chatId, { text: body }, { quoted: message });
}

function buildLinkCard(resolved, sizeBytes) {
    const ml = getMovieLink();
    const size = ml ? ml.fmtSizeDecimal(sizeBytes) : `${sizeBytes} B`;
    const mirrorName = { mp4: 'MP4', turbo: 'TURBO', r2: 'Fast Cloud', gp: 'GP', hls: 'HLS' }[resolved.mirror] || '';
    const lines = [
        // U-M3: লিংক-কার্ডের টাইটেলও পরিষ্কার (slug/URL অপরিবর্তিত)।
        `🎬 *${cleanTitle(resolved.title || 'মুভি').slice(0, 60)}* • ${resolved.quality}`,
        `▸ আকার: ${size} — 1.8GB-এর বেশি, তাই সরাসরি ডাউনলোড দেওয়া যাচ্ছে না।`,
        ...(mirrorName ? [`▸ মিরর: ${mirrorName}`] : []),
        `▸ লিংক ৪৮ ঘণ্টা চলবে — এই সময়ের মধ্যে নামিয়ে নাও।`,
        '',
    ];
    if (resolved.mp4Url) lines.push(`▸ MP4: ${resolved.mp4Url}`);
    if (resolved.r2Url) lines.push(`▸ Fast Cloud: ${resolved.r2Url}`);
    if (resolved.turboUrl) lines.push(`▸ TURBO: ${resolved.turboUrl}`);
    if (resolved.gpUrl) lines.push(`▸ GP: ${resolved.gpUrl}`);
    lines.push(BRAND_FOOTER_TEXT);
    return lines.join('\n');
}

/**
 * MOVIE-LEO M1-b/M1-c — পরের playable কোয়ালিটি খুঁজো: পেজের
 * কোয়ালিটি-তালিকা (getMovieQualities) + probeQualities; রেজোলিউশন
 * ধরে বর্তমানের নিচে সবচেয়ে বড় H.264-টাই ফলব্যাক, না পেলে সবচেয়ে
 * ছোট playable-টা, তাও না পেলে null (অনুমানে বাটন নয়)। Never throws.
 */
async function findPlayableFallback(slug, currentQuality, base) {
    const ml = getMovieLink();
    if (!ml || typeof ml.getMovieQualities !== 'function' || typeof ml.probeQualities !== 'function') return null;
    try {
        const movie = await ml.getMovieQualities(slug, { base });
        const qualities = (movie?.qualities || []).filter((q) => q?.quality);
        if (!qualities.length) return null;
        const labels = await ml.probeQualities(slug, qualities, { base });
        const playable = qualities.filter((q) => labels.get(q.quality)?.codec === 'h264');
        if (!playable.length) return null;
        const resOf = (q) => { const m = /(\d{3,4})\s*p/i.exec(String(q.quality || '')); return m ? Number(m[1]) : 0; };
        const curRes = resOf({ quality: currentQuality });
        if (curRes > 0) {
            const below = playable.filter((q) => resOf(q) > 0 && resOf(q) < curRes).sort((a, b) => resOf(b) - resOf(a));
            if (below.length) return below[0].quality;
            const above = playable.filter((q) => resOf(q) > 0 && resOf(q) > curRes).sort((a, b) => resOf(a) - resOf(b));
            if (above.length) return above[0].quality;
            return null;
        }
        const idx = qualities.findIndex((q) => q.quality === currentQuality);
        for (let i = idx + 1; i < qualities.length; i++) {
            if (labels.get(qualities[i].quality)?.codec === 'h264') return qualities[i].quality;
        }
        return null;
    } catch { return null; }
}

/**
 * MOVIE-LEO M1-b / M1-c — কোডেক-অসমর্থন এক জায়গায়: ট্যাপে HEVC ধরা
 * পড়লে (GET-স্তরের গেট) বা ডাউনলোডের পর remux-এ ধরা পড়লে (F1),
 * ডকুমেন্ট হিসেবে যাবে না — পরের playable কোয়ালিটির one-tap বাটন
 * (D-M2: `▶️ 720p (H.264) নাও`)। one-tap-কেই "পড়া" গণ্য করা হয় —
 * লুপ-গার্ড: isFallback ফ্লোতে ফলব্যাক-বাটন আর দেওয়া হয় না (একবারই)।
 * @returns {Promise<boolean>} true = রিফিউজ-কার্ড পাঠানো হয়েছে (ফ্লো থামবে)।
 */
async function handleUnsupportedVideo(sock, chatId, message, { slug, movie, fallbackQuality, unsupportedLabel, isFallback }) {
    const be = getButtonEngine();
    const header = `${unsupportedLabel || '⚠️ HEVC (H.265)'} — এই ফোনে সরাসরি চালানো যাবে না।`;
    const noFallbackLine = isFallback
        ? `😔 এই কোয়ালিটিও চালানো যাবে না — আর ফলব্যাক নয় (লুপ-গার্ড), অন্য মুভি চেষ্টা করো।`
        : `😔 এই মুভির অন্য কোয়ালিটিতে H.264 পাওয়া যায়নি — অন্য মুভি চেষ্টা করো।`;
    const body = [
        `🎬 *${cleanTitle(movie?.title || 'মুভি').slice(0, 60)}*`,
        '',
        header,
        ...(fallbackQuality
            ? [`👇 নিচের বাটনে ট্যাপ করলেই ${fallbackQuality} (H.264) ডাউনলোড শুরু হবে — আবার টাইপ করতে হবে না।`]
            : [noFallbackLine]),
    ].join('\n');
    const buttons = fallbackQuality ? [{
        text: `▶️ ${fallbackQuality} (H.264) নাও`,
        id: `.movie get ${slug} ${fallbackQuality} fb`,
        type: 'quick_reply',
    }] : [];
    if (be && typeof be.sendInteractiveCard === 'function') {
        await be.sendInteractiveCard(sock, chatId, {
            body, headerTitle: '🎬 MOVIELINKBD • কোয়ালিটি', headerSubtitle: '✦ অন্য কোয়ালিটি নাও',
            headerType: 'text', useVerifiedQuote: true, buttons, quoted: message,
        });
        return true;
    }
    await sock.sendMessage(chatId, { text: body }, { quoted: message });
    return true;
}

// ── download pipeline ───────────────────────────────────────────────────────
async function downloadAndDeliver(sock, chatId, message, slug, quality, base, isFallback) {
    const ml = getMovieLink();
    if (!ml) return sock.sendMessage(chatId, { text: '❌ মুভি ডাউনলোড ইঞ্জিন এখন পাওয়া যাচ্ছে না।' }, { quoted: message });
    // D1: উইন্ডোর মধ্যে আবার চাইলে স্টোর করা ফাইল নীরবে আবার পাঠাও —
    // নতুন ডাউনলোড নয়, কোনো নোট নয়, কোনো প্রগ্রেস কার্ড নয়।
    const stored = findResend(chatId, slug, quality);
    if (stored) {
        try {
            await resendStoredFile(sock, chatId, message, stored);
            return;
        } catch (err) {
            try { console.error('[movie] resend failed, falling back to download:', err && err.message); } catch {}
            clearResendEntry(stored);
        }
    }
    const progress = createMovieProgress(sock, chatId, { title: slug, quality, quoted: message });
    await progress.start('page');
    let resolved;
    try {
        resolved = await ml.resolveMovieFile(slug, quality, { base, onStage: (s) => progress.setStage(s) });
    } catch (err) {
        await progress.fail(`❌ মুভির পেজ খুলতে পারছি না: ${String(err?.message || 'error').slice(0, 120)}`);
        return;
    }
    if (!resolved || resolved.code === 'NEED_QUALITY') {
        await progress.finish();
        const movie = { title: resolved?.title || slug, slug, qualities: resolved?.qualities || [] };
        if (!movie.qualities.length) {
            return sock.sendMessage(chatId, { text: `❌ "${String(movie.title).slice(0, 60)}" — এই মুভির কোনো কোয়ালিটি পাওয়া যায়নি।` }, { quoted: message });
        }
        return sendQualityCard(sock, chatId, message, movie, undefined, base);
    }
    if (resolved.code === 'NO_SERVER') {
        await progress.fail('❌ এই মুভির ডাউনলোড সার্ভার এখন পাওয়া যাচ্ছে না — অন্য কোয়ালিটি বা পরে আবার চেষ্টা করো।');
        return;
    }
    if (resolved.code === 'NO_FILE_URL') {
        await progress.fail('❌ এই মুভির ফাইল-লিংক এখন পাওয়া যাচ্ছে না (GP সার্ভার বাদ) — পরে আবার চেষ্টা করো।');
        return;
    }
    progress._state.title = resolved.title;
    const directUrl = resolved.directUrl || resolved.r2Url || resolved.turboUrl;
    const ae = getApkEngine();
    const tierFor = (ml && typeof ml.tierFor === 'function') ? ml.tierFor : ((n) => (Number(n) <= 0 ? 'unknown' : 'link-only'));
    // MOVIEXN F2 — সাইট-ঘোষিত সাইজ (প্রিফ্লাইটে sizeBytes বদলে যায়;
    // ঘোষিতটা ক্যাপশনের সৎ-নোট আর লগের জন্য ধরে রাখো)।
    const declaredSizeBytes = Number(resolved.sizeBytes) || 0;
    let sizeBytes = Number(resolved.sizeBytes) || 0;
    // সাইজ-সত্য (F3): প্রগ্রেসের total শুধু প্রিফ্লাইট-যাচাই করা সাইজ।
    // প্রিফ্লাইট ব্যর্থ হলে সাইট-লেবেলকে total বানানো হয় না — total অজানা
    // (পালস + লাইভ বাইট)। ডিস্ক-গেট/টায়ারের sizeBytes আগের মতোই থাকে।
    let progressTotal = 0;
    let result = null;
    if (resolved.code === 'HLS_READY') {
        // HLS fallback: /file/ চেইন পুরো ব্যর্থ, কিন্তু প্লেয়ার-পথ লাইভ —
        // ffmpeg দিয়ে স্ট্রিম রিমাক্স করে MP4 বানানো হয় (কোনো রি-এনকোড নয়)।
        progress.setStage('download', { total: progressTotal });
        try {
            result = await ml.downloadHlsToMp4(resolved.hlsUrl, {
                fileName: resolved.fileName,
                onProgress: (received) => progress.tick(received, 0),
            });
        } catch (err) {
            const code = err?.code || 'FFMPEG_FAILED';
            const msg = {
                FFMPEG_UNAVAILABLE: '❌ এই ডিভাইসে ffmpeg নেই — HLS স্ট্রিম নামানো যাচ্ছে না।',
                DOWNLOAD_TIMEOUT: '❌ HLS রিমাক্স সময়সীমা শেষ — আবার চেষ্টা করো।',
                TIER3_OVERFLOW: '❌ ফাইলটি 1.8GB-এর বেশি — HLS রিমাক্স বন্ধ করা হয়েছে।',
            }[code] || `❌ HLS স্ট্রিম নামানো যায়নি: ${String(err?.message || 'অজানা').slice(0, 120)}`;
            await progress.fail(msg);
            return;
        }
        sizeBytes = result.sizeBytes;
    } else {
        let acceptRanges = false;
        let contentType = '';
        if (ae && typeof ae.preflightHead === 'function') {
            try {
                const pf = await ae.preflightHead(directUrl);
                if (pf && pf.sizeBytes > 0) { sizeBytes = pf.sizeBytes; progressTotal = pf.sizeBytes; }
                acceptRanges = !!(pf && pf.acceptRanges);
                contentType = String((pf && pf.contentType) || '');
            } catch {}
        }
        const tier = tierFor(sizeBytes);
        if (tier === 'link-only') {
            await progress.finish();
            return sock.sendMessage(chatId, { text: buildLinkCard(resolved, sizeBytes) }, { quoted: message });
        }
        // MOVIE-LEO M1-b — GET-স্তরের প্রি-ডাউনলোড গেট (D-M1): mp4/turbo/
        // r2 মিররে ট্যাপ করা কোয়ালিটির কোডেক Range-প্রোব করো — HEVC হলে
        // ডাউনলোডের আগেই (1.57 GB খরচের আগে) রিফিউজ + one-tap ফলব্যাক
        // (D-M2)। প্রোব অজানা ('') হলে গেট খোলা — ডাউনলোড চলবে, F1
        // গেটই শেষ রক্ষা। GP/HLS-এ directUrl ভিডিও-ফাইল নয় — গেট নেই।
        // লুপ-গার্ড: isFallback ফ্লোতে ফলব্যাক-বাটন আর নয় (একবারই)।
        if (['mp4', 'turbo', 'r2'].includes(resolved.mirror) && directUrl && ml.probeCodecForUrl) {
            const gate = await ml.probeCodecForUrl(directUrl).catch(() => ({ codec: '' }));
            if (gate && gate.codec && gate.codec !== 'h264') {
                await progress.finish();
                const fallback = isFallback ? null : await findPlayableFallback(slug, quality, base);
                await handleUnsupportedVideo(sock, chatId, message, {
                    slug, movie: { title: resolved.title }, fallbackQuality: fallback, isFallback,
                    unsupportedLabel: ml.codecLabelFor ? ml.codecLabelFor(gate.codec) : `⚠️ ${String(gate.codec).toUpperCase()}`,
                });
                return;
            }
        }
        // M4-d: প্রিফ্লাইট-যাচাই করা total বসে — প্রগ্রেসে "আবার ট্যাপ
        // নয়" লাইন আসে (total অজানা হলে লাইন নেই)।
        progress.setStage('download', { total: progressTotal });
        let lease = null;
        try {
            const leaseSignal = (mediaTimeout && typeof mediaTimeout.jobLeaseSignal === 'function')
                ? mediaTimeout.jobLeaseSignal(chatId) : null;
            if (leaseSignal) lease = { signal: leaseSignal };
            result = await ml.downloadMovieFile(directUrl, {
                fileName: resolved.fileName,
                sizeBytes,
                acceptRanges,
                onProgress: (received) => progress.tick(received, progressTotal),
                lease,
            });
        } catch (err) {
            const code = err?.code || 'DOWNLOAD_FAILED';
            const msg = {
                DISK_FULL: '❌ ডিস্কে জায়গা কম — মুভি নামানো যাচ্ছে না।',
                NOT_A_FILE: '❌ সার্ভার থেকে ফাইল নয়, পেজ এসেছে — পরে আবার চেষ্টা করো।',
                DOWNLOAD_TIMEOUT: '❌ ডাউনলোড সময়সীমা শেষ — আবার চেষ্টা করো।',
                WATCHDOG_ABORT: '❌ RAM ওয়াচডগ — ডাউনলোড বাতিল। সরাসরি লিংক চাইলে আবার চালাও।',
                TIER3_OVERFLOW: null,
            }[code] || `❌ মুভি ডাউনলোড ব্যর্থ: ${String(err?.message || 'অজানা').slice(0, 120)}`;
            if (code === 'TIER3_OVERFLOW') {
                await progress.finish();
                return sock.sendMessage(chatId, { text: buildLinkCard(resolved, sizeBytes) }, { quoted: message });
            }
            await progress.fail(msg);
            return;
        }
    }
    // MOVIEXN F1 — পাঠানোর আগে integrity গেট: প্রোব + faststart রিমাক্স।
    // গেট ফেল করলে ফাইল পাঠানো হয় না — সৎ মেসেজ (কখনো ভুল mime-এ নয়)।
    let prepared;
    try {
        prepared = await prepareMovieForSend(result, { alreadyFaststart: resolved.code === 'HLS_READY' });
    } catch (err) {
        const code = err?.code || 'FFMPEG_FAILED';
        const msg = {
            FFMPEG_UNAVAILABLE: '❌ এই ডিভাইসে ffmpeg নেই — ফাইলের ফরম্যাট যাচাই করা যাচ্ছে না, তাই পাঠাচ্ছি না। পরে আবার চেষ্টা করো।',
            NOT_A_VIDEO: '❌ ডাউনলোড করা ফাইলটা ভিডিও নয় (সোর্স ভুল ফাইল দিয়েছে) — পাঠানো হয়নি। অন্য কোয়ালিটি চেষ্টা করো।',
            UNSUPPORTED_VIDEO: `❌ ভিডিওর কোডেক (${String(err?.videoCodec || '?')}) WhatsApp-এ চলে না — এই কোয়ালিটিতে পাঠানো যাচ্ছে না। অন্য কোয়ালিটি চেষ্টা করো।`,
            FFMPEG_FAILED: '❌ ভিডিও যাচাই/রিমাক্স করতে গিয়ে সমস্যা হয়েছে — ফাইল পাঠানো হয়নি। আবার চেষ্টা করো।',
            FFMPEG_TIMEOUT: '❌ ভিডিও রিমাক্স সময়সীমা শেষ — ফাইল পাঠানো হয়নি। আবার চেষ্টা করো।',
        }[code] || '❌ ভিডিও যাচাই করতে গিয়ে সমস্যা হয়েছে — ফাইল পাঠানো হয়নি। আবার চেষ্টা করো।';
        // MOVIE-LEO M1-c — F1-গেটে HEVC ধরা পড়লেও M1-b-র একই রিফিউজ
        // (শেয়ার্ড handleUnsupportedVideo) — ডকুমেন্ট হিসেবে যাবে না।
        if (code === 'UNSUPPORTED_VIDEO') {
            const fallback = isFallback ? null : await findPlayableFallback(slug, quality, base);
            await handleUnsupportedVideo(sock, chatId, message, {
                slug, movie: { title: resolved?.title || slug }, fallbackQuality: fallback, isFallback,
                unsupportedLabel: ml.codecLabelFor ? ml.codecLabelFor(err.videoCodec) : `⚠️ ${String(err.videoCodec || '?').toUpperCase()}`,
            });
            try { if (result && typeof result.cleanupFile === 'function') result.cleanupFile(); } catch {}
            await progress.finish();
            return;
        }
        // গেট ফেল — কাঁচা ডাউনলোডটাও মুছে দাও (পাঠানো হয়নি, রাখার মানে নেই)।
        try { if (result && typeof result.cleanupFile === 'function') result.cleanupFile(); } catch {}
        await progress.fail(msg);
        return;
    }
    // গেট পাস — মূল ডাউনলোড মুছে prepared ফাইলটাই রাখো (রিমাক্স হলে
    // নতুন ফাইল, HLS হলে একই ফাইল — দুই ক্ষেত্রেই prepared-ই সত্য)।
    const origDiskSize = Number(result?.sizeBytes) || 0;
    const origDiskPath = result?.diskPath;
    const origCleanup = result?.cleanupFile;
    result = prepared;
    // HLS পথে prepared == আসল ফাইল (probe-only, পথ বদলায়নি) —
    // origCleanup ডাকলে পাঠানোর ফাইলটাই মুছে যেত। শুধু রিমাক্স হলে
    // (পথ বদলেছে) কাঁচা ডাউনলোডটা মোছো।
    try { if (typeof origCleanup === 'function' && prepared.diskPath !== origDiskPath) origCleanup(); } catch {}
    // F2 — প্রিফ্লাইট/ডিস্ক/ঘোষিত/পাঠানো সাইজ এক লাইনে (পরের
    // "খুলছে না" কেসের ফরেনসিক এই লাইনেই শেষ)।
    try { console.log(`[movie] size preflight=${progressTotal || 0} disk=${origDiskSize} declared=${declaredSizeBytes} sent=${result.sizeBytes}`); } catch {}
    let keptForResend = false;
    try {
        progress.uploading();
        // MOVIEXN F6 (Prime 2026-12-05 21:33) — ভিডিও-থ্রেশহোল্ড 1 GB:
        // VIDEO_STREAM_MAX_BYTES থাকলে সেটাই, নইলে পুরনো
        // VIDEO_SEND_MAX_BYTES, নইলে 100 MB (স্টাব-সুরক্ষা)।
        const streamMax = Number(ml.VIDEO_STREAM_MAX_BYTES) || Number(ml.VIDEO_SEND_MAX_BYTES) || 100 * 1000 * 1000;
        const isVideo = result.sizeBytes < streamMax;
        // F1 — mime আর ফাইলনাম দেখে নয়: প্রোব-প্রমাণিত video/mp4।
        const mime = 'video/mp4';
        const sendFileName = toMp4FileName(resolved.fileName);
        // F2 — ঘোষিত বনাম আসল সাইজে পার্থক্য থাকলে ক্যাপশনেই সৎ নোট।
        const mismatchNote = sizeMismatchNote(declaredSizeBytes, result.sizeBytes);
        const probeMetaLine = formatProbeMeta(prepared.probe);
        const caption = [
            // U-M3: ক্যাপশনের টাইটেলও পরিষ্কার (slug অপরিবর্তিত)।
            `🎬 *${cleanTitle(resolved.title).slice(0, 60)}*`,
            `▸ কোয়ালিটি: ${resolved.quality} • আকার: ${fmtSize(result.sizeBytes)}`,
            ...(mismatchNote ? [mismatchNote] : []),
            // U-M5: প্রোব-জানা duration/resolution ক্যাপশনে (অজানা হলে লাইন নেই)।
            ...(probeMetaLine ? [probeMetaLine] : []),
            ...(resolved.languageBn ? [`▸ ভাষা: ${resolved.languageBn}`] : []),
            ...(resolved.subtitleUrl ? [`💬 English সাবটাইটেল আছে`] : []),
            `▸ সোর্স: MovieLinkBD`,
            BRAND_FOOTER_TEXT,
        ].join('\n');
        // Poster thumbnail (320px JPEG, best-effort — fetch fail → no thumb).
        let thumb = null;
        if (ml && typeof ml.fetchPosterThumb === 'function' && resolved.poster) {
            try { thumb = await ml.fetchPosterThumb(resolved.poster); } catch {}
        }
        const media = buildMovieMedia({ diskPath: result.diskPath, fileName: sendFileName, mime, caption, thumb, isVideo });
        await sock.sendMessage(chatId, media, { quoted: message });
        try { console.log(`[movie] sent kind=${isVideo ? 'video' : 'document'} size=${result.sizeBytes} quality=${resolved.quality}`); } catch {}
        // MOVIE-LEO M6 (D-M6) — R2 ডিরেক্ট-লিংক: ডকুমেন্ট-ডেলিভারির
        // (≥1 GB) পর আলাদা কার্ডে `🔗 ব্রাউজারে সরাসরি দেখো` (cta_url)
        // — লিংকটা পাঠানোর আগেই verifyCachedUrl দিয়ে লাইভ যাচাই করা
        // (Range 0-0 → 206); লাইভ না হলে কার্ড নেই, নীরব।
        if (!isVideo && resolved.mirror === 'r2' && resolved.r2Url) {
            try {
                const live = ml.verifyCachedUrl ? await ml.verifyCachedUrl(resolved.r2Url) : false;
                if (live) {
                    const be2 = getButtonEngine();
                    if (be2 && typeof be2.sendInteractiveCard === 'function') {
                        await be2.sendInteractiveCard(sock, chatId, {
                            body: `🎬 *${cleanTitle(resolved.title).slice(0, 60)}*\n\n▸ ব্রাউজারে সরাসরি দেখতে নিচের বোতামে ট্যাপ করো — ডাউনলোড ছাড়াই চলবে।`,
                            headerTitle: '🎬 MOVIELINKBD • ডেলিভারি',
                            headerSubtitle: '✦ সরাসরি দেখো',
                            headerType: 'text',
                            useVerifiedQuote: true,
                            buttons: [{ type: 'cta_url', text: '🔗 ব্রাউজারে সরাসরি দেখো', url: resolved.r2Url, displayText: '🔗 ব্রাউজারে সরাসরি দেখো' }],
                            quoted: message,
                        });
                    }
                }
            } catch {}
        }
        // D1: ফাইলটা ১০ মিনিট ধরে রাখো — একই চ্যাটে আবার চাইলে নীরবে আবার যাবে।
        try {
            registerResend({
                chatId, slug, quality, diskPath: result.diskPath, fileName: sendFileName,
                mime, isVideo, caption, thumb, sizeBytes: result.sizeBytes,
            });
            keptForResend = true;
        } catch {}
    } finally {
        await progress.finish();
        if (!keptForResend && result && typeof result.cleanupFile === 'function') result.cleanupFile();
    }
}

// ── command ─────────────────────────────────────────────────────────────────
async function movieCommand(sock, chatId, message, args) {
    const query = S.getArgs(message, args, 'movie');
    if (!query) return sock.sendMessage(chatId, { text: USAGE }, { quoted: message });
    const ml = getMovieLink();
    if (!ml) return sock.sendMessage(chatId, { text: '❌ মুভি ডাউনলোড ইঞ্জিন এখন পাওয়া যাচ্ছে না।' }, { quoted: message });

    // `.movie info <নাম>` — OMDb তথ্য (আগের মতোই)।
    if (/^info\s+/i.test(query)) {
        return movieInfoCommand(sock, chatId, message, query.replace(/^info\s+/i, '').trim());
    }
    // ডোমেইন একবার রেজোলভ করে পুরো ফ্লোতে পাস করা হয় (B8) — প্রতিটি
    // ধাপে আলাদা রেজোলভ নয়। ব্যর্থ হলে undefined — প্রতিটি ফাংশন নিজে রেজোলভ করে।
    let base;
    try { if (ml && typeof ml.resolveDomain === 'function') base = await ml.resolveDomain(); } catch {}
    const parts = query.trim().split(/\s+/);
    const sub = parts[0].toLowerCase();
    if (sub === 'get' && parts.length >= 3) {
        // D-M2 লুপ-গার্ড: `.movie get <slug> <q> fb` = one-tap ফলব্যাক —
        // এই ফ্লোতে ফলব্যাক-বাটন আর দেওয়া হয় না (একবারই)।
        return downloadAndDeliver(sock, chatId, message, parts[1], parts[2], base, parts[3] === 'fb');
    }
    if (sub === 'get' && parts.length === 2) {
        // `.movie get <slug>` — কোয়ালিটি বেছে নেওয়ার কার্ড।
        // M4-a: showLoading এখন সিঙ্ক হ্যান্ডেল — await নয় (2.5s-এর
        // মধ্যে কাজ শেষ হলে লোডিং মেসেজই পাঠানো হয় না)।
        const loadingKey = showLoading(sock, chatId, message, '🔍 কোয়ালিটি খুঁজছি…');
        const movie = await ml.getMovieQualities(parts[1], { base }).catch(() => null);
        if (!movie || !(movie.qualities || []).length) {
            await hideLoading(sock, chatId, loadingKey);
            return sock.sendMessage(chatId, { text: NO_RESULTS }, { quoted: message });
        }
        return sendQualityCard(sock, chatId, message, { ...movie, slug: parts[1] }, loadingKey, base);
    }
    if (sub === 'pick' && parts.length >= 2) {
        const loadingKey = showLoading(sock, chatId, message, '🔍 কোয়ালিটি খুঁজছি…');
        const movie = await ml.getMovieQualities(parts[1], { base }).catch(() => null);
        if (!movie || !(movie.qualities || []).length) {
            await hideLoading(sock, chatId, loadingKey);
            return sock.sendMessage(chatId, { text: NO_RESULTS }, { quoted: message });
        }
        return sendQualityCard(sock, chatId, message, { ...movie, slug: parts[1] }, loadingKey, base);
    }
    // সরাসরি মুভি URL বা bare id (mKs_…) → কোয়ালিটি কার্ড।
    if (/\/movie\//i.test(query) || /^mKs_[A-Za-z0-9]+$/i.test(query.trim())) {
        const loadingKey = showLoading(sock, chatId, message, '🔍 কোয়ালিটি খুঁজছি…');
        const movie = await ml.getMovieQualities(query.trim(), { base }).catch(() => null);
        if (!movie || !(movie.qualities || []).length) {
            await hideLoading(sock, chatId, loadingKey);
            return sock.sendMessage(chatId, { text: NO_RESULTS }, { quoted: message });
        }
        const slug = String(movie.pageUrl || query).split('/movie/').pop().split('/')[0];
        return sendQualityCard(sock, chatId, message, { ...movie, slug }, loadingKey, base);
    }
    // ডিফল্ট: সার্চ → ফলাফলের কার্ড।
    let results = [];
    const loadingKey = showLoading(sock, chatId, message, '🔍 খুঁজছি…');
    try {
        results = await ml.searchMovies(query, { base });
    } catch (err) {
        await hideLoading(sock, chatId, loadingKey);
        return sock.sendMessage(chatId, { text: `❌ সার্চ করা যায়নি: ${String(err?.message || 'error').slice(0, 120)}` }, { quoted: message });
    }
    if (!results.length) {
        await hideLoading(sock, chatId, loadingKey);
        return sock.sendMessage(chatId, { text: `❌ "${String(query).slice(0, 60)}" movielinkbd-তে পাওয়া যায়নি।\n\nতথ্য দেখতে: \`.movie info ${String(query).slice(0, 40)}\`` }, { quoted: message });
    }
    return sendResultsCard(sock, chatId, message, query, results, base, loadingKey);
}

module.exports = movieCommand;
module.exports.formatMovie = formatMovie;
module.exports.buildMovieProgressText = buildMovieProgressText;
module.exports.displaySizeLabel = displaySizeLabel;
module.exports.deliveryLabelFor = deliveryLabelFor;
module.exports.formatProbeMeta = formatProbeMeta;
module.exports.formatDurationBn = formatDurationBn;
module.exports.showLoading = showLoading;
module.exports.hideLoading = hideLoading;
module.exports.LOADING_DELAY_MS = LOADING_DELAY_MS;
module.exports.findPlayableFallback = findPlayableFallback;
module.exports.handleUnsupportedVideo = handleUnsupportedVideo;
module.exports.sizeMismatchNote = sizeMismatchNote;
module.exports.toMp4FileName = toMp4FileName;
module.exports.prepareMovieForSend = prepareMovieForSend;
module.exports.USAGE = USAGE;
module.exports.MOVIE_RESEND_WINDOW_MS = MOVIE_RESEND_WINDOW_MS;
module.exports.__resendStore = resendStore;
module.exports.__clearResendStore = () => { for (const e of [...resendStore.values()]) clearResendEntry(e); };
module.exports.__setTestDeps = (d) => { testDeps = d || {}; };
