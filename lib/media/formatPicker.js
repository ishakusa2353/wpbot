'use strict';
/**
 * PRIME MONIR • Maya v5.0 §2 — Real format picker (lib/media/formatPicker.js).
 *
 * v4.0 hardcoded quality everywhere (height<=720 in the yt-dlp selector,
 * a 720?720:360 collapse in videoEngine, buttons capped at 720p) without
 * ever asking yt-dlp what the source actually offers. v5.0 asks:
 * `yt-dlp -J` output is parsed into a real format list, and the
 * download selector is built from the REQUESTED quality.
 *
 * Pure functions (parseFormatsJson, formatSelectorForQuality,
 * pickQualities, formatUploadDate) carry no I/O and are unit-tested.
 * fetchFormats() is the thin live runner over lib/ytdlp.getVideoFormats
 * (lazy require — no require cycle: ytdlp requires this file only for
 * the selector, formatPicker never requires ytdlp at load time).
 *
 * No new dependency. No paid API key, no cookies requirement —
 * the -J probe works without cookies (web/mweb/android_vr clients,
 * v7.5 U2 — same as audio).
 */

const QUALITIES = ['360p', '480p', '720p', '1080p', '1440p'];
const QUALITY_HEIGHT = { '360p': 360, '480p': 480, '720p': 720, '1080p': 1080, '1440p': 1440 };

/** '720p' | '720' | 720 → '720p' (or '' when unparseable). */
function normalizeQuality(input) {
    const m = String(input || '').trim().toLowerCase().match(/^(360|480|720|1080|1440)\s*p?$/);
    return m ? `${m[1]}p` : '';
}

function heightOfQuality(quality) {
    return QUALITY_HEIGHT[normalizeQuality(quality)] || 720;
}

/**
 * yt-dlp -f selector for a requested quality (H.264 avc1 + AAC first,
 * WhatsApp-black-screen-safe; combined mp4 fallback when no separate
 * streams merge). 1080p/1440p use bestvideo+bestaudio so yt-dlp merges
 * with ffmpeg when no combined format exists.
 *
 * v7.5 U2 (§1.4) — ডিরেক্টিভের একদম নির্ধারিত সিলেক্টর, height FLOOR-সহ:
 * 720p-তে [height>=650], 1080p-তে [height>=900], 1440p-তে
 * [height>=1200] — ফ্লোর ছাড়া yt-dlp 360p স্ট্রিমকেও "720p" বলে
 * মিলিয়ে দিত (লাইভ-প্রমাণ: 15:25–15:27-এ 360p/720p/1080p তিনটাই
 * একই 19,997,896 বাইট ফাইল পাঠিয়েছে)। v4.0/v5.0-র ফ্লোর-ছাড়া
 * সিলেক্টর (M4/6.1 + V5/5.1-এ পিন করা ছিল) ইচ্ছা করে বদলানো হলো।
 * bv* = bestvideo-র শর্টহ্যান্ড; 1440p-তে কোনো ফলব্যাক নেই —
 * সোর্সে 1440p না থাকলে সিলেক্টর মিলবে না, চেইন পরের প্রোভাইডারে
 * যাবে (মিথ্যা HD নয় — U3-র ffprobe গেট দ্বিতীয় সুরক্ষা)।
 */
function formatSelectorForQuality(quality) {
    const h = heightOfQuality(quality);
    if (h <= 360) return 'bv*[height<=360][vcodec^=avc1]+ba[ext=m4a]/b[height<=360][ext=mp4]';
    if (h <= 480) return 'bv*[height<=480][height>=400][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=480]+ba';
    if (h <= 720) return 'bv*[height<=720][height>=650][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=720][height>=650]+ba';
    if (h <= 1080) return 'bv*[height<=1080][height>=900][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][height>=900]+ba';
    return 'bv*[height<=1440][height>=1200]+ba';
}

/** Combined-only selector (no merge): used when ffmpeg is unavailable. */
function combinedSelectorForQuality(quality) {
    const h = heightOfQuality(quality);
    return `best[ext=mp4][vcodec^=avc1][height<=${h}]/best[ext=mp4][vcodec^=avc1]`;
}

/** '20261201' → '01 Dec 2026' (real date); anything else → ''. */
function formatUploadDate(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    return `${String(day).padStart(2, '0')} ${months[month - 1]} ${m[1]}`;
}

/** Decimal MB text from real bytes, one decimal (19.90 → '19.9 MB'). v8.0 U16 A5 (G0) — decimal SI (÷1,000,000): the old MiB divisor (÷1,048,576) printed a smaller number for the same file. */
function sizeMbText(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    return `${(n / 1000000).toFixed(1)} MB`;
}

/**
 * Parse `yt-dlp -J` JSON (object or JSON string) into
 * { title, uploadDate ('01 Dec 2026' or ''), durationSec, formats }.
 * formats: [{ formatId, quality ('720p'), height, ext, vcodec, acodec,
 *   filesize (bytes|null), sizeText }] — video-only, audio-only and
 * combined entries are all kept; the caller decides what to offer.
 * Never throws — malformed input yields an empty list.
 */
function parseFormatsJson(input) {
    let data = null;
    try {
        data = typeof input === 'string' ? JSON.parse(input) : input;
    } catch {
        return { title: '', uploadDate: '', durationSec: 0, formats: [] };
    }
    if (!data || typeof data !== 'object') return { title: '', uploadDate: '', durationSec: 0, formats: [] };
    const formats = [];
    const seen = new Set();
    for (const f of Array.isArray(data.formats) ? data.formats : []) {
        if (!f || typeof f !== 'object') continue;
        const height = Number(f.height) || 0;
        const vcodec = String(f.vcodec || '').toLowerCase();
        const acodec = String(f.acodec || '').toLowerCase();
        // Audio-only entries have no height — they are not video qualities.
        if (!height || vcodec === 'none') continue;
        const quality = height <= 360 ? '360p'
            : height <= 480 ? '480p'
                : height <= 720 ? '720p'
                    : height <= 1080 ? '1080p'
                        : height <= 1440 ? '1440p' : `${height}p`;
        const key = `${quality}|${String(f.format_id || '')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const filesize = Number(f.filesize) || Number(f.filesize_approx) || null;
        formats.push({
            formatId: String(f.format_id || ''),
            quality,
            height,
            ext: String(f.ext || ''),
            vcodec: String(f.vcodec || ''),
            acodec: String(f.acodec || ''),
            hasAudio: acodec !== 'none' && acodec !== '',
            filesize,
            sizeText: filesize ? sizeMbText(filesize) : '',
        });
    }
    formats.sort((a, b) => a.height - b.height);
    return {
        title: String(data.title || ''),
        uploadDate: formatUploadDate(data.upload_date),
        durationSec: Number(data.duration) || 0,
        formats,
    };
}

/**
 * Which quality buttons to offer from a parsed format list.
 * Always 360/480/720/1080 (yt-dlp can synthesize them from the
 * bestvideo ladder even when -J lists fewer); 1440p ONLY when the
 * source really has a >=1440 stream — never offered blind.
 */
function pickQualities(formats) {
    const out = ['360p', '480p', '720p', '1080p'];
    const list = Array.isArray(formats) ? formats : [];
    if (list.some((f) => Number(f.height) >= 1440)) out.push('1440p');
    return out;
}

/**
 * Pick the concrete yt-dlp format ids for a requested quality:
 * { videoFormatId, audioFormatId, combinedFormatId, needsMerge }.
 * Prefers an avc1 video stream at/under the height + an m4a audio
 * stream; falls back to a combined mp4 when one exists.
 */
function pickFormatForQuality(formats, quality) {
    const h = heightOfQuality(quality);
    const list = (Array.isArray(formats) ? formats : []).filter((f) => Number(f.height) <= h);
    if (!list.length) return { videoFormatId: '', audioFormatId: '', combinedFormatId: '', needsMerge: false };
    const videoOnly = list.filter((f) => !f.hasAudio && /^avc1/i.test(String(f.vcodec || '')));
    const anyVideo = list.filter((f) => !f.hasAudio);
    const video = (videoOnly[videoOnly.length - 1] || anyVideo[anyVideo.length - 1] || null);
    // Combined entry counts ONLY at the requested height: a combined
    // 360p does NOT satisfy a 1080p request (that still needs a merge).
    const combined = list.filter((f) => f.hasAudio && /^avc1/i.test(String(f.vcodec || '')) && Number(f.height) === h);
    const combinedBest = combined[combined.length - 1] || null;
    // Audio stream: prefer m4a — the -J list has no separate audio
    // entries here (they are filtered out), so audioFormatId stays ''
    // and the selector's `ba[ext=m4a]` does the job.
    return {
        videoFormatId: video ? video.formatId : '',
        audioFormatId: '',
        combinedFormatId: combinedBest ? combinedBest.formatId : '',
        needsMerge: Boolean(video && !combinedBest),
    };
}

/**
 * Live probe: yt-dlp -J for `url` (best-effort, 15s). Returns the
 * parseFormatsJson() shape; on ANY failure returns an empty shape —
 * the caller falls back to the default quality ladder, never crashes.
 * `deps.getVideoFormats` lets tests inject a stub.
 */
async function fetchFormats(url, { timeoutMs = 15000, deps = null } = {}) {
    try {
        const getVideoFormats = deps?.getVideoFormats
            || require('../ytdlp').getVideoFormats;
        const info = await getVideoFormats(url, { timeoutMs });
        return info || { title: '', uploadDate: '', durationSec: 0, formats: [] };
    } catch {
        return { title: '', uploadDate: '', durationSec: 0, formats: [] };
    }
}

module.exports = {
    QUALITIES,
    QUALITY_HEIGHT,
    normalizeQuality,
    heightOfQuality,
    formatSelectorForQuality,
    combinedSelectorForQuality,
    formatUploadDate,
    sizeMbText,
    parseFormatsJson,
    pickQualities,
    pickFormatForQuality,
    fetchFormats,
};
