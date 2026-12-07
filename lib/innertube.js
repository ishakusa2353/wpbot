'use strict';
/**
 * Maya — youtubei.js (Innertube) Tail provider (v6.0 Unit 3, §2).
 *
 * Tail-এর শেষ প্রোভাইডার: Wave/Tail-এর আগের সব প্রোভাইডার ব্যর্থ
 * হলে তবেই চলে। youtubei.js v18.3.0 — ESM-only, তাই dynamic import;
 * লেজি singleton; ডিপেন্ডেন্সি ভাঙলেও বট require-টাইমে মরবে না।
 *
 * VM-প্রোবের সত্য (2026-12-02, সব লাইভ যাচাই):
 * - ANDROID ক্লায়েন্ট: রেসপন্স আসে (বট-চেক নেই), কিন্তু youtubei.js
 *   18.3.0-র পার্সার বর্তমান ANDROID আকার ভেঙে ফেলে — `search()`-এ
 *   `SearchMobileHeader` cast error, `getInfo()`-এ MediaInfo/
 *   Transcript parse error। শুধু `getBasicInfo()` কাজ করে
 *   (playability OK, streaming_data সম্পূর্ণ) — তাই এটাই পথ।
 * - WEB ক্লায়েন্ট: পার্স ঠিক, কিন্তু YouTube বট-চেক করে (UNPLAYABLE,
 *   streaming data নেই) — ব্যবহার করা হয়নি।
 * - ANDROID adaptive audio ফরম্যাটে সরাসরি URL নেই (SABR-only
 *   এক্সপেরিমেন্ট — yt-dlp নিজেই একই কথা বলে); শুধু কম্বাইন্ড itag 18
 *   (360p mp4)-র URL আছে। youtubei.js `download()` (SABR) এই
 *   রেসপন্সে ভাঙে — তাই ব্যবহার করা হয়নি।
 * - পছন্দ: সরাসরি-URL audio-only ফরম্যাট (itag 140 → 251 → 249 → 139,
 *   প্রতিটি ≤16MB) → না মিললে itag 18 ডাউনলোড করে ffmpeg
 *   `-vn -c:a copy` দিয়ে m4a (AAC, re-encode নয়) → FILE result।
 *   ffmpeg না থাকলে সৎ ব্যর্থতা — ভিডিও কখনো অডিও হিসেবে পাঠানো নয়।
 * - টাইটেল সার্চ সমর্থিত নয়: ANDROID yt.search পার্সার ভাঙা।
 *   এই প্রোভাইডার শুধু videoId নেয় — Tail-এ সবসময় watch URL আসে
 *   (play.js টাইটেল আগেই URL-এ বদলে দেয়)।
 * - ক্লায়েন্ট কনফিগ: ANDROID + generate_session_locally +
 *   retrieve_innertube_config:false + retrieve_player:false — শেষ
 *   দুটো youtube.com ফেচ (iframe_api) বাদ দেয়; প্লেয়ার শুধু
 *   signature decipher-এর জন্য লাগে, এই পথে decipher নেই। Node
 *   প্ল্যাটফর্ম shim নিজেই eval বাঁধে — হাতে shim লাগেনি।
 *
 * Railway লাইভ প্রমাণ বাকি: VM-এ getBasicInfo + itag-18 URL
 * প্রমাণিত; Railway-র egress থেকে Innertube কেমন আচরণ করে তা
 * লাইভ টেস্টেই জানা যাবে।
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { getFetch } = require('./mayaFetch');
const { runFfmpeg, probeFfmpeg } = require('./media/ffmpeg');

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const MAX_RAW_DOWNLOAD_BYTES = 64 * 1024 * 1024;

let importPromise = null;
let clientPromise = null;

async function loadYoutubeJs() {
    if (!importPromise) importPromise = import('youtubei.js');
    return importPromise;
}

async function getClient() {
    if (!clientPromise) {
        clientPromise = (async () => {
            const { Innertube } = await loadYoutubeJs();
            return Innertube.create({
                client_type: 'ANDROID',
                generate_session_locally: true,
                retrieve_innertube_config: false,
                retrieve_player: false,
            });
        })();
        clientPromise.catch(() => { clientPromise = null; });
    }
    return clientPromise;
}

/** Tests only: ভাঙা/বদলে যাওয়া ক্লায়েন্ট ভুলে যাও (পরের কলে আবার বানাবে)। */
function _resetClient() {
    clientPromise = null;
    importPromise = null;
}

/** watch URL / শুধু videoId থেকে 11-অক্ষরের videoId বের করো, না হলে null। */
function extractVideoId(input) {
    const text = String(input || '').trim();
    const m = text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i)
        || text.match(/^([a-zA-Z0-9_-]{11})$/);
    return m?.[1] || null;
}

function mimeOf(format) {
    return String(format?.mime_type || '').split(';')[0].trim().toLowerCase();
}

function sizeBytes(format) {
    const n = Number(format?.content_length);
    return Number.isFinite(n) && n > 0 ? n : null; // null = সাইজ অজানা
}

function sizeOk(format) {
    const n = sizeBytes(format);
    return n === null || n <= MAX_AUDIO_BYTES;
}

/**
 * Pure: streaming_data থেকে সেরা অডিও উৎস বাছো।
 * → { url, mime, needsRemux, itag } বা null।
 * - সরাসরি-URL audio-only: itag 140 → 251 → 249 → 139, তারপর যেকোনো
 *   audio/mp4-প্রাধান্য (audio-only, ≤16MB)।
 * - না মিললে কম্বাইন্ড itag 18 (URL থাকে) — needsRemux: true।
 * - SABR-only ফরম্যাট (url নেই) কখনো বাছা হয় না।
 */
function pickAudioFormat(streamingData) {
    const adaptive = Array.isArray(streamingData?.adaptive_formats) ? streamingData.adaptive_formats : [];
    const combined = Array.isArray(streamingData?.formats) ? streamingData.formats : [];
    const audioOnly = adaptive.filter((f) => f && f.has_audio && !f.has_video
        && typeof f.url === 'string' && /^https?:\/\//i.test(f.url) && sizeOk(f));
    const byItag = (itag) => audioOnly.find((f) => Number(f.itag) === itag);
    for (const itag of [140, 251, 249, 139]) {
        const hit = byItag(itag);
        if (hit) return { url: hit.url, mime: mimeOf(hit) || 'audio/mp4', needsRemux: false, itag: Number(hit.itag), sizeBytes: sizeBytes(hit) };
    }
    const anyAudio = audioOnly.slice().sort((a, b) => {
        const rank = (f) => (mimeOf(f) === 'audio/mp4' ? 0 : mimeOf(f) === 'audio/webm' ? 1 : 2);
        return rank(a) - rank(b) || (sizeBytes(a) ?? 0) - (sizeBytes(b) ?? 0);
    })[0];
    if (anyAudio) return { url: anyAudio.url, mime: mimeOf(anyAudio) || 'audio/mp4', needsRemux: false, itag: Number(anyAudio.itag), sizeBytes: sizeBytes(anyAudio) };
    const f18 = combined.find((f) => Number(f.itag) === 18
        && typeof f.url === 'string' && /^https?:\/\//i.test(f.url));
    if (f18) return { url: f18.url, mime: 'audio/mp4', needsRemux: true, itag: 18, sizeBytes: sizeBytes(f18) };
    return null;
}

async function downloadToTemp(url, { timeoutMs = 20000, fetchImpl = null } = {}) {
    const f = fetchImpl || getFetch();
    if (!f) throw new Error('fetch unavailable');
    const res = await f(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    if (!res.ok && res.status !== 206) throw new Error(`Innertube download HTTP ${res.status}`);
    const declared = Number(res.headers?.get?.('content-length') || 0);
    if (declared > MAX_RAW_DOWNLOAD_BYTES) throw new Error('Innertube file too large');
    const tmp = path.join(os.tmpdir(), `maya-innertube-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.bin`);
    const ws = fs.createWriteStream(tmp);
    let bytes = 0;
    let failed = null;
    try {
        const body = res.body;
        if (!body) throw new Error('Innertube empty response body');
        for await (const chunk of body) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            bytes += buf.length;
            if (bytes > MAX_RAW_DOWNLOAD_BYTES) throw new Error('Innertube file too large');
            if (!ws.write(buf)) await new Promise((r) => ws.once('drain', r));
        }
    } catch (e) {
        failed = e;
    }
    await new Promise((r) => ws.end(r));
    if (failed) {
        try { fs.unlinkSync(tmp); } catch {}
        throw failed;
    }
    return { filePath: tmp, sizeBytes: bytes };
}

async function remuxToM4a(inputPath, { timeoutMs = 15000 } = {}) {
    const out = inputPath.replace(/\.bin$/, '.m4a');
    await runFfmpeg(['-y', '-i', inputPath, '-vn', '-c:a', 'copy', out], { timeoutMs });
    const stat = fs.statSync(out);
    if (!stat.size) throw new Error('Innertube remux produced an empty file');
    return out;
}

/**
 * videoId/watch URL → mediaResolve-সামঞ্জস্যপূর্ণ result।
 * URL result (audio-only সরাসরি URL) অথবা FILE result (itag 18 +
 * ffmpeg remux)। ভিডিও-টাইটেল এই লেয়ারে জানা যায় না (getBasicInfo
 * basic_info-এ title দেয় না) — টাইটেলের জন্য কলার দায়ী।
 */
async function getAudioUrl(input, { timeoutMs = 20000, fetchImpl = null } = {}) {
    const videoId = extractVideoId(input);
    if (!videoId) throw new Error('Innertube needs a YouTube videoId or watch URL');
    const client = await getClient();
    const info = await client.getBasicInfo(videoId);
    const playability = String(info?.playability_status?.status || '').toUpperCase();
    if (playability && playability !== 'OK') throw new Error(`Innertube playability ${playability}`);
    const streamingData = info?.streaming_data;
    const picked = pickAudioFormat(streamingData);
    if (!picked) throw new Error('Innertube: no downloadable audio format (SABR-only)');
    if (!picked.needsRemux) {
        // v6.0 Unit 4 — selfHosted: এই googlevideo URL এই হোস্টের
        // নিজের IP-তে লক করা (Innertube সরাসরি YouTube-এর সাথে কথা
        // বলে — কোনো মাঝের সার্ভার নেই), আর Baileys এখান থেকেই
        // ডাউনলোড করে — তাই mediaResolve-এর IP-lock রিজেকশন থেকে
        // ছাড় পায় (YTDL-এর জায়গায় এই প্রোভাইডারই এখন একমাত্র
        // self-hosted YouTube পথ)।
        return {
            kind: 'url',
            provider: 'Innertube',
            url: picked.url,
            mime: picked.mime,
            title: null,
            source: 'Innertube',
            selfHosted: true,
            rawSizeBytes: picked.sizeBytes ?? null,
        };
    }
    // itag 18: ডাউনলোড → ffmpeg remux → FILE।
    const hasFfmpeg = await probeFfmpeg();
    if (!hasFfmpeg) throw new Error('Innertube needs ffmpeg for itag 18 remux');
    const downloaded = await downloadToTemp(picked.url, { timeoutMs, fetchImpl });
    let m4a = null;
    try {
        m4a = await remuxToM4a(downloaded.filePath);
    } finally {
        try { fs.unlinkSync(downloaded.filePath); } catch {}
    }
    const stat = fs.statSync(m4a);
    return {
        kind: 'file',
        provider: 'Innertube',
        url: picked.url,
        mime: 'audio/mp4',
        filePath: m4a,
        sizeBytes: stat.size,
        title: null,
        source: 'Innertube',
        cleanupFile: () => { try { fs.unlinkSync(m4a); } catch {} },
    };
}

module.exports = { getAudioUrl, pickAudioFormat, extractVideoId, _resetClient, MAX_AUDIO_BYTES, MAX_RAW_DOWNLOAD_BYTES };
