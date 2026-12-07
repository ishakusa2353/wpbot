/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship YouTube Video, HD Document & Quality Hub (.video / .vd / .yt)
 * Fixed:
 *  - Integrated Round-4 backupAI (searchYoutubeMahiru, resolveMahiruMediaUrl & getYoutubeFormatsMahiru)
 *  - Shotfix O: মৃত Yupra/Prince/Elite/Okatsu বাদ — ফলব্যাক চেইন এখন
 *    lib/mediaProviders.js-এ (Mahiru → Knight → Hector) + প্রি-ফ্লাইট
 *    ভিডিও প্রোব ও সৎ বাংলা ব্যর্থতা-বার্তা সেখানেই
 *  - 256MB-Safe Smart Delivery (Buffer Only <=10MB @ <185MB RAM with Auto Stream Fallback -> Zero OOM)
 *  - Integrated Round-3 buttonEngine.createLiveAnimator (Theme-Synced, Ban-Safe, Mutex-Guarded Edits)
 *  - v7.5 U4 (§3): animator path removed — progressEngine is the ONLY status message (no early-✅).
 *  - Full 5-Layer Message Unwrap, Bare YT-ID Support & systemOptimizer Cleanup Hook
 * Upgraded:
 *  - Interactive 5-Video Search Picker (.vd search <query>)
 *  - Uncompressed HD MP4 Document Mode (.vd doc [720p] <query/url>)
 *  - Live Formats & Resolution Selector (.vd formats <query/url>) with 360p / 480p / 720p / Doc / MP3
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Default Export
 */

const yts = require('yt-search');
const fs = require('node:fs');

// v8.0 U16 A3.7-11 — error logs carry the failing call site (one file:line).
const { callSite } = (() => {
    try { return require('../lib/logSite'); } catch { return { callSite: () => 'unknown' }; }
})();

// Shotfix O — মিডিয়া প্রোভাইডার লেয়ার (মৃত Yupra/Prince/Elite/Okatsu/
// Izumi বাদ; ফলব্যাক চেইন + অডিও বাইট-প্রোব + সৎ বাংলা এরর)।
const mediaProviders = (() => {
    try { return require('../lib/mediaProviders'); } catch { return null; }
})();

// Media v4.0 §3.2 — ভিডিও ইঞ্জিন (yt-dlp H.264+AAC, ডিস্ক-স্ট্রিমিং),
// পারসিস্টেন্ট বাটন টোকেন, প্রিমিয়াম কার্ড বিল্ডার।
const videoEngine = (() => {
    try { return require('../lib/media/videoEngine'); } catch { return null; }
})();

// v8.0 U16 A5 — shared size/quality gate (tier + confirm card).
const sizeGate = (() => {
    try { return require('../lib/media/sizeGate'); } catch { return null; }
})();

// v5.5-A §3 — job lease (main.js enqueue site): fetchVideo forwards
// its signal to yt-dlp + the provider-chain download.
const mediaTimeout = (() => {
    try { return require('../lib/mediaTimeout'); } catch { return null; }
})();

// v7.5 U4 (§3) — shared progress tracker (safe-IIFE: মডিউল না
// থাকলে প্রোগ্রেস-UI ছাড়াই চলে — animator-ফলব্যাক আর নেই)।
const progressEngine = (() => {
    try { return require('../lib/ui/progressEngine'); } catch { return null; }
})();
const createProgressTracker = progressEngine?.createProgressTracker || null;

// v8.0 U4 (§2) — thumbnail-first switchboard (safe-IIFE: না থাকলে
// পুরনো টেক্সট ট্র্যাকারই চলে — ডাউনলোড কখনো আটকায় না)।
const thumbProgress = (() => {
    try { return require('../lib/ui/thumbProgress'); } catch { return null; }
})();
const createThumbFirstTracker = thumbProgress?.createThumbFirstTracker || null;
const buildThumbCaption = thumbProgress?.buildThumbCaption || progressEngine?.buildThumbCaption || null;

// v7.5 U1 — unified [MEDIA] structured log (same tag as the audio path).
const mediaLog = (() => {
    try { return require('../lib/media/mediaLog'); } catch { return null; }
})();

const mediaTokens = (() => {
    try { return require('../lib/media/mediaTokens'); } catch { return null; }
})();

const mediaCardBuilder = (() => {
    try { return require('../lib/ui/mediaCardBuilder'); } catch { return null; }
})();

const mediaResolve = (() => {
    try { return require('../lib/mediaResolve'); } catch { return null; }
})();

// v6.0 Unit 3 — post-parse empty guard (ফ্ল্যাগ-শুধু query → usage কার্ড)।
const { isFlagOnlyQuery } = (() => {
    try { return require('../lib/media/queryGuard'); } catch { return { isFlagOnlyQuery: () => false }; }
})();

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const backupAI = (() => {
    try { return require('../lib/backupAI'); } catch {
        try { return require('../lib/mahiruAI'); } catch { return null; }
    }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const activeVideoChats = new Map();
let activeGlobalDownloads = 0;

const MAX_GLOBAL_DOWNLOADS = 2;
const CHAT_LOCK_TTL_MS = 60 * 1000;

// v8.0 U2 — owner zero-flood: Tier-0 owner jobs bypass the per-chat
// lock + global cap entirely (never refused, never take a slot — so
// they also never consume a slot another chat needs). Canonical check
// via mayaCore.isOwnerMessage (fromMe / owner JID / dynamic owners —
// the same helper viewonce.js uses); falls back to fromMe + bot-JID
// comparison when mayaCore is absent.
// v8.0 U16 A1.7 — abort/cancel-জাতীয় এরর কি না (apk.js/play.js-এর
// মতো; video.js-এর নিজের কপি)।
function isAbortLikeError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const name = String(err.name || '');
    const msg = String(err.message || '').toLowerCase();
    return code === 'ABORT_ERR' || code === 'ERR_CANCELED' || code === 'DOWNLOAD_TIMEOUT'
        || name === 'CanceledError' || name === 'AbortError'
        || /abort|cancel/.test(msg);
}

/** v8.0 U16 A1.7 — ডিস্কের ফাইল সম্পূর্ণ কি না (exists + size > 0) —
 * U15 guard-এর একই চেক, catch-পথেও। */
function fileCompleteOnDisk(diskPath) {
    try {
        const st = fs.statSync(diskPath);
        return st.isFile() && st.size > 0;
    } catch { return false; }
}

function isOwnerVideoJob(sock, chatId, message) {
    try {
        if (message?.key?.fromMe) return true;
        if (typeof mayaCore?.isOwnerMessage === 'function') {
            const senderId = message?.key?.participant || chatId;
            if (mayaCore.isOwnerMessage(message, senderId, sock)) return true;
        }
        if (typeof mayaCore?.getOwnerJid === 'function') {
            const oj = mayaCore.getOwnerJid(sock);
            if (oj && oj === chatId) return true;
        }
    } catch {}
    return false;
}

// Media v4.0 §3.4 — বাটন আইডিতে কাঁচা URL নয়, 48h টোকেন (M4.<16-hex>)।
// Media v5.0 §2 — টোকেনে FULL metadata (channel/duration/views/
// uploadDate/thumbnail/sizeBytes/quality): বাটন-ট্যাপে শিরোনাম/
// চ্যানেল/তারিখ হারায় না (v4.0 শুধু { kind, url, title } রাখত)।
function tokenFor(url, meta = {}) {
    if (!mediaTokens) return String(url || '');
    const m = (meta && typeof meta === 'object') ? meta : { title: String(meta || '') };
    try {
        return mediaTokens.issueToken({
            kind: 'video',
            url: String(url || ''),
            title: String(m.title || ''),
            channel: String(m.channel || m.author || ''),
            duration: String(m.duration || m.timestamp || ''),
            views: String(m.views || ''),
            uploadDate: String(m.uploadDate || ''),
            thumbnail: String(m.thumbnail || ''),
            sizeBytes: Number(m.sizeBytes) || 0,
            quality: String(m.quality || ''),
        });
    } catch { return String(url || ''); }
}

function resolveMediaArg(arg) {
    const s = String(arg || '').trim();
    if (mediaTokens?.isMediaToken(s)) {
        const payload = mediaTokens.resolveToken(s);
        if (payload?.url) {
            return {
                url: payload.url,
                title: payload.title || '',
                channel: payload.channel || '',
                duration: payload.duration || '',
                views: payload.views || '',
                uploadDate: payload.uploadDate || '',
                thumbnail: payload.thumbnail || '',
                sizeBytes: payload.sizeBytes || 0,
                quality: payload.quality || '',
            };
        }
    }
    return { url: s, title: '' };
}

// Media v5.0 §2 — test hooks (V5_s2_media_v5.test.js): handler-এর
// videoEngine / searchPreview / fetchFormats স্টাব করা যায় (নইলে
// আসল yt-search + yt-dlp লাগে)। প্রোডাকশনে কখনো সেট হয় না।
let testDeps = {};
function getVideoEngine() { return testDeps.videoEngine || videoEngine; }
function getSearchPreview() { return testDeps.searchPreview || searchYouTubePreview; }
function getFetchFormats() { return testDeps.fetchFormats || fetchFormatsBestEffort; }

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return {
        botName: settings.botName || 'Ishak Ai',
        assistantName: settings.assistantName || 'Ishak Ai'
    };
}

function getTheme() {
    return buttonEngine?.getActiveTheme?.() || {
        topLeft: '╭─◈',
        side: '│',
        bot: '╰───────────────────◈',
        bullet: '✦',
        cmdBullet: '▸'
    };
}

function getApiModeSafe() {
    return typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode() : 'maya';
}

function getMahiruBase() {
    return String(backupAI?.API_BASE || process.env.BACKUP_AI_URL || 'https://mahiru-shiina-ai.vercel.app').replace(/\/+$/, '');
}

function extractCommandText(message) {
    if (typeof buttonEngine?.extractInteractiveCommand === 'function') {
        const ic = buttonEngine.extractInteractiveCommand(message);
        if (ic) return ic;
    }
    let m = message?.message || {};
    for (let i = 0; i < 5; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        break;
    }
    return String(m.conversation || m.extendedTextMessage?.text || '').trim();
}

function isYouTubeUrl(text) {
    return /(?:youtube\.com|youtu\.be)/i.test(String(text || ''));
}

function extractYouTubeId(input) {
    if (typeof backupAI?.extractYouTubeId === 'function') {
        const id = backupAI.extractYouTubeId(input);
        if (id) return id;
    }
    const text = String(input || '').trim();
    const m =
        text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i) ||
        text.match(/^([a-zA-Z0-9_-]{11})$/);
    return m ? m[1] : null;
}

function formatDurationSafe(raw) {
    if (!raw) return '';
    if (typeof raw === 'string') return raw.trim() || '';
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        return `${Math.floor(raw / 60)}:${String(Math.floor(raw % 60)).padStart(2, '0')}`;
    }
    if (typeof raw === 'object') {
        if (typeof raw.timestamp === 'string' && raw.timestamp) return raw.timestamp;
        if (typeof raw.text === 'string' && raw.text) return raw.text;
        if (Number.isFinite(raw.seconds)) return formatDurationSafe(raw.seconds);
    }
    return '';
}

function formatViewsSafe(v) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return n.toLocaleString('en-US');
}

function withTimeout(promise, ms, label = 'timeout') {
    let timer = null;
    const t = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), t]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function cancelBodySafe(res) {
    try { res?.body?.cancel?.().catch?.(() => {}); } catch {}
}

// ==================================================
// ১. মাল্টি-মিরর ভিডিও রিজল্ভার — Shotfix O: lib/mediaProviders.js-এ
//    (মৃত Yupra/Prince/Elite/Okatsu বাদ; Mahiru → Knight → Hector;
//    প্রি-ফ্লাইট বাইট-প্রোব + সৎ বাংলা ব্যর্থতা-বার্তা সেখানেই। পুরনো
//    কুলডাউন-ম্যাপ ও fail-open প্রোব (catch-এ ok:true) তুলে দেওয়া হয়েছে —
//    প্রোব ব্যর্থ হলে এখন পরের প্রোভাইডারে যাওয়া হয়, সফল ধরা হয় না।)
// ==================================================

// ==================================================
// ২. ইউটিউব সার্চ, ফরম্যাট লিস্টার ও মাল্টি-মিরর ভিডিও রিজল্ভার
// ==================================================
function normalizeVideoItem(item, fallbackQuery = '') {
    if (!item || typeof item !== 'object') return null;
    const ytId = item.videoId || item.id || extractYouTubeId(item.url || '');
    const url = item.url || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : '');
    if (!url) return null;
    return {
        id: ytId || extractYouTubeId(url) || '',
        url,
        // v5.0 §2 — 'YouTube Video' placeholder নয়: শিরোনাম অজানা থাকলে
        // খালি থাকে (কার্ডে ছাপা হয় না) বা সার্চ-শব্দটাই শিরোনাম হয়।
        title: String(item.title || fallbackQuery || '').slice(0, 90),
        timestamp: formatDurationSafe(item.timestamp || item.duration),
        views: formatViewsSafe(item.views),
        ago: String(item.ago || item.uploaded || ''),
        author: String(item.author?.name || item.author || item.channel || ''),
        thumbnail: item.thumbnail || item.image || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '')
    };
}

async function searchYouTubeList(query, limit = 5, preferMahiru = false) {
    if (preferMahiru) {
        try {
            let sRes = null;
            if (typeof backupAI?.searchYoutubeMahiru === 'function') {
                sRes = await backupAI.searchYoutubeMahiru(query, 8500);
            } else {
                const res = await fetch(`${getMahiruBase()}/api/search?q=${encodeURIComponent(query)}`, {
                    headers: { Accept: 'application/json' },
                    signal: AbortSignal.timeout(8500)
                });
                if (res.ok) sRes = await res.json();
                else cancelBodySafe(res);
            }
            const rawList = Array.isArray(sRes?.results)
                ? sRes.results
                : (Array.isArray(sRes?.videos) ? sRes.videos : (Array.isArray(sRes) ? sRes : []));
            const mapped = rawList.map((v) => normalizeVideoItem(v, query)).filter(Boolean).slice(0, limit);
            if (mapped.length) return mapped;
        } catch {}
    }

    const res = await withTimeout(yts(query), 10500, 'YouTube search timeout');
    return (res?.videos || []).slice(0, limit).map((v) => normalizeVideoItem(v, query)).filter(Boolean);
}

async function searchYouTubePreview(query, preferMahiru = false) {
    const directId = isYouTubeUrl(query) ? extractYouTubeId(query) : extractYouTubeId(query);
    if (directId) {
        const canonical = `https://www.youtube.com/watch?v=${directId}`;
        try {
            const info = await withTimeout(yts({ videoId: directId }), 6500, 'yts_id_timeout');
            if (info?.title) return normalizeVideoItem({ ...info, videoId: directId, url: canonical }, '');
        } catch {}
        return {
            url: canonical, id: directId, title: '', timestamp: '',
            views: '', ago: '', author: '',
            thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`
        };
    }

    const list = await searchYouTubeList(query, 1, preferMahiru);
    if (!list.length) throw new Error('এই নামে কোনো YouTube ভিডিও পাওয়া যায়নি।');
    return list[0];
}

/**
 * Media v5.0 §2 — yt-dlp -J probe (best-effort, 12s): আসল শিরোনাম/
 * upload_date/ফরম্যাট-লিস্ট — ডাউনলোডের সাথে CONCURRENTLY চলে, তাই
 * বাড়তি লেটেন্সি নেই। যেকোনো ব্যর্থতায় খালি shape (কলার ডিফল্ট
 * কোয়ালিটি-ল্যাডার দেখায়, কখনো crash নয়)।
 */
async function fetchFormatsBestEffort(videoUrl) {
    try {
        const formatPicker = require('../lib/media/formatPicker');
        const info = await formatPicker.fetchFormats(videoUrl, { timeoutMs: 12000 });
        return info || { title: '', uploadDate: '', durationSec: 0, formats: [] };
    } catch {
        return { title: '', uploadDate: '', durationSec: 0, formats: [] };
    }
}

async function fetchLiveFormatsSummary(videoUrl) {
    try {
        if (typeof backupAI?.getYoutubeFormatsMahiru === 'function') {
            const data = await backupAI.getYoutubeFormatsMahiru(videoUrl, 15000);
            const list = Array.isArray(data?.formats) ? data.formats : (Array.isArray(data?.video) ? data.video : []);
            const seen = new Set();
            const out = [];
            for (const f of list) {
                const q = String(f?.quality || f?.resolution || f?.label || '').match(/(360p|480p|720p|1080p)/i)?.[1]?.toLowerCase();
                if (!q || seen.has(q)) continue;
                seen.add(q);
                const sz = f?.size || f?.filesize || (f?.contentLength ? `${(Number(f.contentLength) / 1000000).toFixed(1)}MB` : '');
                out.push({ quality: q, sizeText: sz ? String(sz) : '' });
            }
            if (out.length) {
                console.log(`[VIDEO] formats url=${String(videoUrl).slice(-11)} source=api count=${out.length}`);
                return out;
            }
        }
    } catch (e) {
        console.warn(`[VIDEO] formats api failed: ${String((e && e.message) || e).slice(0, 80)}`);
    }
    // Media v5.0 §2 — API খালি/ব্যর্থ হলে yt-dlp -J (আসল ফরম্যাট লিস্ট)।
    // Railway প্রমাণ: ".video formats"-এ কোনো follow-up লাইনই ছিল না —
    // এই শাখা এখন প্রতিটি exit-এ লগ করে (dead end আর নীরব নয়)।
    try {
        const info = await getFetchFormats()(videoUrl);
        const byQuality = new Map();
        for (const f of info.formats || []) {
            const prev = byQuality.get(f.quality);
            if (!prev || (f.hasAudio && !prev.hasAudio) || (Number(f.filesize) || 0) > (Number(prev.filesize) || 0)) {
                byQuality.set(f.quality, f);
            }
        }
        const out = [...byQuality.entries()].map(([quality, f]) => ({ quality, sizeText: f.sizeText || '' }));
        if (out.length) {
            console.log(`[VIDEO] formats url=${String(videoUrl).slice(-11)} source=ytdlp count=${out.length}`);
            return out;
        }
    } catch (e) {
        console.warn(`[VIDEO] formats ytdlp failed: ${String((e && e.message) || e).slice(0, 80)}`);
    }
    console.log(`[VIDEO] formats url=${String(videoUrl).slice(-11)} source=static count=0`);
    return [];
}

// Media v4.0 §3.2 — ভিডিও রিজল্ভ এখন lib/media/videoEngine.js-এ:
// yt-dlp H.264+AAC প্রথম, ফলব্যাক mediaProviders চেইন → ডিস্ক-স্ট্রিম।
// পুরনো resolveVideoUrl (URL-ফলাফল + বাইট-প্রোব) সরানো হয়েছে।

// ==================================================
// ৩. (Media v4.0 §3.1 — সরানো) পুরনো "মেমোরি সেফ" ডাইরেক্ট-লিংক কার্ড:
//    ভিডিও এখন সবসময় গভর্নর ডিস্ক-স্ট্রিমিং দিয়ে সরাসরি পাঠানো হয়।

// ==================================================
// ৪. মেইন .video / .vd কমান্ড হ্যান্ডলার
// ==================================================
function parseVideoFlags(cleaned = '') {
    let quality = '360p';
    let deliveryMode = 'video'; // video | doc
    let showFormatsOnly = false;
    let searchMode = false;
    let rest = cleaned.trim();

    if (/^(?:search|find|list|খোঁজ)\s+/i.test(rest)) {
        searchMode = true;
        rest = rest.replace(/^(?:search|find|list|খোঁজ)\s+/i, '').trim();
        return { quality, deliveryMode, showFormatsOnly, searchMode, query: rest };
    }

    // একাধিক ফ্ল্যাগ একসাথে সাপোর্ট: যেমন ".vd doc 720p <url>" বা ".vd 720p doc <url>"
    for (let i = 0; i < 2; i++) {
        const m = rest.match(/^(360p|480p|720p|1080p|formats|doc|file|hd)\s+(.+)$/i);
        if (!m) break;
        const tok = m[1].toLowerCase();
        rest = m[2].trim();
        if (tok === 'formats') showFormatsOnly = true;
        else if (tok === 'doc' || tok === 'file') deliveryMode = 'doc';
        else if (tok === 'hd') quality = '720p';
        else quality = tok;
    }

    return { quality, deliveryMode, showFormatsOnly, searchMode, query: rest };
}

// v8.0 U14 (item 7) — 4th arg: router-normalized args (main.js early
// dispatch থেকে আসে; `.paly`-জাতীয় typo normalize হয়ে args-এ query
// থাকে)। থাকলে সেটাই query — raw re-parse শুধু fallback (direct call /
// .dl fake-message-পথে args নেই)।
async function videoCommand(sock, chatId, message, routerArgs, opts = {}) {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();

    const raw = extractCommandText(message);
    const cleaned = (typeof routerArgs === 'string' && routerArgs.trim())
        ? routerArgs.trim()
        : raw.replace(/^\.(?:video|vd|yt|ytmp4|ytv|ytvid)\b\s*/i, '').trim();

    // v6.0 Unit 3 — usage card (bare + flag-only দুই গার্ডেই একই কার্ড)।
    const sendUsage = () => sock.sendMessage(chatId, {
        text: [
            `${th.topLeft} ✦ *${toSC(brand.botName)} • ʏᴛ ᴠɪᴅᴇᴏ ꜱᴛᴜᴅɪᴏ*`,
            `${th.side} ${th.cmdBullet} \`${p}vd <নাম বা YouTube লিংক>\` — স্মার্ট 360p`,
            `${th.side} ${th.cmdBullet} \`${p}vd 720p <নাম/লিংক>\` — HD কোয়ালিটি`,
            `${th.side} ${th.cmdBullet} \`${p}vd 1080p <নাম/লিংক>\` — Full HD কোয়ালিটি`,
            `${th.side} ${th.cmdBullet} \`${p}vd doc 720p <লিংক>\` — আনকম্প্রেসড MP4 ফাইল`,
            `${th.side} ${th.cmdBullet} \`${p}vd search <নাম>\` — ৫টি ভিডিও থেকে বাছাই`,
            `${th.side} ${th.cmdBullet} \`${p}vd formats <লিংক>\` — কোয়ালিটি পিকার`,
            th.bot
        ].join('\n')
    }, { quoted: message });

    if (!cleaned) {
        return sendUsage();
    }

    const parsedFlags = parseVideoFlags(cleaned);
    // Media v4.0 §3.4 — বাটন টোকেন (M4.xxx) → আসল YouTube URL।
    const resolvedQuery = resolveMediaArg(parsedFlags.query);
    const { quality, deliveryMode, showFormatsOnly, searchMode } = parsedFlags;
    const query = resolvedQuery.url;
    const tokenTitle = resolvedQuery.title;

    // ক) .vd search <query> — ৫টি ভিডিওর ইন্টারঅ্যাক্টিভ পিকার
    if (searchMode) {
        try {
            sock.sendMessage(chatId, { react: { text: '🔍', key: message.key } }).catch(() => {});
            const list = await searchYouTubeList(query, 5, getApiModeSafe() === 'mahiru');
            if (!list.length) return sock.sendMessage(chatId, { text: '❌ এই নামে কোনো ভিডিও পাওয়া যায়নি।' }, { quoted: message });

            const body = [
                `${th.topLeft} 🔍 *${toSC(brand.botName)} • ᴠɪᴅᴇᴏ ꜱᴇᴀʀᴄʜ*`,
                `${th.side} ${th.bullet} *খোঁজ:* _${query.slice(0, 50)}_`,
                ...list.map((v, i) => `${th.side} *${i + 1}.* ${v.title.slice(0, 50)} \`(${v.timestamp})\``),
                th.bot,
                `👇 _পছন্দের ভিডিওটি নামাতে নিচের তালিকা থেকে ট্যাপ করো!_`
            ].join('\n');

            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                const rows = list.map((v, i) => ({
                    header: '',
                    title: `❖ ${i + 1}. ${v.title.slice(0, 48)}`,
                    description: `${v.author} • ${v.timestamp} • ${v.views} views`,
                    id: `${p}video 360p ${tokenFor(v.url, { title: v.title, channel: v.author, duration: v.timestamp, views: v.views, thumbnail: v.thumbnail })}`
                }));

                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${toSC(brand.botName)} • YT SEARCH`,
                    headerSubtitle: '✦ SELECT VIDEO TO DOWNLOAD',
                    headerType: 'image',
                    headerImage: list[0].thumbnail || null,
                    useVerifiedQuote: true,
                    buttons: [
                        { text: '❖ ভিডিও বেছে নাও (৫টি)', type: 'single_select', sections: [{ title: 'YOUTUBE VIDEOS', rows }] },
                        { text: '❖ 360ᴘ #1', id: `${p}video 360p ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' },
                        { text: '✦ 720ᴘ #1', id: `${p}video 720p ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' },
                        { text: '◉ ᴍᴘ3 #1', id: `${p}play ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' }
                    ],
                    quoted: message
                });
                return;
            }
            return sock.sendMessage(chatId, { text: body }, { quoted: message });
        } catch (err) {
            return sock.sendMessage(chatId, { text: `❌ সার্চ করা যায়নি: ${err?.message || 'error'}` }, { quoted: message });
        }
    }

    // v6.0 Unit 3 — post-parse empty guard: ফ্ল্যাগ-পার্সের পর query
    // খালি বা শুধু ফ্ল্যাগ-টোকেন (`.vd 720p` / `.vd doc` / `.vd formats`)
    // হলে usage কার্ড — ডাউনলোড ইঞ্জিন কখনো কল হবে না। searchMode
    // শাখা আগেই return করেছে, তাই এখানে শুধু ডাউনলোড-পথ থাকে।
    if (!query || isFlagOnlyQuery(query)) {
        return sendUsage();
    }

    const now = Date.now();

    // v7.5 U1 — run summary: one structured [MEDIA] line per .video run
    // (success + failure); edits is '-' until U4.
    // v7.5 U3 — ffprobe is now the REAL probed resolution from the
    // engine result (`fetched.probedWidth/probedHeight`), '-' only when
    // the engine could not probe (old stubs / failure path).
    const probedOf = (f) => (f && Number(f.probedWidth) > 0 && Number(f.probedHeight) > 0)
        ? `${Math.floor(Number(f.probedWidth))}x${Math.floor(Number(f.probedHeight))}` : null;
    const logVideoRun = (provider, sizeBytes, ffprobe = null) => {
        try {
            mediaLog?.logMediaLine({
                cmd: '.video', provider: provider || '-', req: quality,
                ffprobe: ffprobe || null, sizeBytes: sizeBytes || null, edits: null,
                ms: Date.now() - now,
            });
        } catch {}
    };
    const lockTs = activeVideoChats.get(chatId) || 0;
    // v8.0 U2 — owner fast path (see isOwnerVideoJob above).
    const _isOwnerVideo = isOwnerVideoJob(sock, chatId, message);
    if (!_isOwnerVideo && lockTs && (now - lockTs) < CHAT_LOCK_TTL_MS) {
        return sock.sendMessage(chatId, { text: '⏳ এই চ্যাটে ইতিমধ্যে একটি ভিডিও প্রস্তুত হচ্ছে—কয়েক সেকেন্ড অপেক্ষা করো।' }, { quoted: message });
    }
    if (!_isOwnerVideo && activeGlobalDownloads >= MAX_GLOBAL_DOWNLOADS) {
        return sock.sendMessage(chatId, { text: '⚡ এখন অন্য চ্যাটে ভিডিও ডাউনলোড হচ্ছে—১০ সেকেন্ড পর চেষ্টা করো।' }, { quoted: message });
    }

    // v8.0 U2 — an owner job takes NO slot (no per-chat lock, no global
    // count); the finally below must not release what was never taken.
    // A non-owner job takes exactly one of each.
    const _tookVideoSlot = !_isOwnerVideo;
    if (_tookVideoSlot) {
        activeVideoChats.set(chatId, now);
        if (activeVideoChats.size > 40) activeVideoChats.delete(activeVideoChats.keys().next().value);
        activeGlobalDownloads += 1;
    }

    let tracker = null; // v7.5 U4 (§3) — progress state machine (একমাত্র স্ট্যাটাস)
    let fetchedVideo = null; // videoEngine ফলাফল — finally-তে temp ফাইল মোছা হয়
    let preview = null; // catch-এ TOO_BIG/DISK_FULL কার্ডের জন্য try-এর বাইরে
    // v8.0 U16 A1.7 — catch-এ abort-কারণ + ধাপ লগ + deliver-from-catch:
    // try-এর ভেতরের const-গুলো catch-এ দেখা যায় না, তাই এখানে hoist।
    let _jobSignal = null;
    let _jobLease = null;
    let _phase = 'resolve';
    let _sentVideo = false;
    let progressSwapped = false; // v8.0 U11 — in-place swap: ডেলিভারির
    // আগে প্রগ্রেস কার্ড মোছা হয়েছে কি না (সোয়াপ হলে trailing
    // setFinalCaption-এডিট আর লাগে না)।
    // v8.0 U11 (in-place swap, Shape A) — ডেলিভারির ঠিক আগে প্রগ্রেস
    // কার্ড মুছে ফেলা: ভিডিও/ডক ওই জায়গাতেই বসে (U10 .play-এর মতো)।
    // finish() ক্যাপশন ছাড়া ডাকা হয় — pendingFinalCaption এখনো খালি,
    // তাই এডিট নয়, মুছে ফেলা হয় (deleteMessageWithRetry, ১ রিট্রাই)
    // + done চিহ্ন (finally-র finish() no-op; দেরিতে আসা থাম্ব-সোয়াপও
    // আটকায়)। মুছতে না পারলে false — কার্ড থেকে যায়, ভিডিও/ডক নিচে
    // আসে (আজকের আচরণ) — ভিডিও কখনো হারায় না।
    async function swapProgressCardForDelivery() {
        if (!tracker || typeof tracker.finish !== 'function' || tracker.done) return false;
        try { progressSwapped = await tracker.finish(); } catch { progressSwapped = false; }
        console.log(`[VIDEO] Swap progress card deleted=${progressSwapped}`);
        return progressSwapped;
    }

    try {
        sock.sendMessage(chatId, { react: { text: showFormatsOnly ? '🎛️' : '🎬', key: message.key } }).catch(() => {});

        preview = await getSearchPreview()(query, getApiModeSafe() === 'mahiru');
        // v5.0 §2 — টোকেনের FULL metadata (চ্যানেল/ডিউরেশন/তারিখ) preview-এ
        // ফেরত আসে — বাটন-ট্যাপে আবার সার্চ না করলেও তথ্য থাকে।
        if (resolvedQuery.channel && preview) preview.author = preview.author || resolvedQuery.channel;
        if (resolvedQuery.duration && preview) preview.timestamp = preview.timestamp || resolvedQuery.duration;
        if (resolvedQuery.views && preview) preview.views = preview.views || resolvedQuery.views;
        if (resolvedQuery.uploadDate && preview) preview.uploadDate = resolvedQuery.uploadDate;
        if (resolvedQuery.thumbnail && preview) preview.thumbnail = preview.thumbnail || resolvedQuery.thumbnail;
        if (tokenTitle && preview && !preview.title) preview.title = tokenTitle;

        // খ) .vd formats <url/name> — লাইভ কোয়ালিটি ও সাইজ পিকার
        if (showFormatsOnly) {
            const liveFormats = await fetchLiveFormatsSummary(preview.url);
            const fmtLine = liveFormats.length
                ? liveFormats.map((f) => `\`${f.quality.toUpperCase()}${f.sizeText ? ` (${f.sizeText})` : ''}\``).join(' • ')
                : '`360P` • `480P` • `720P HD` • `1080P` • `MP3`';

            const body = [
                `${th.topLeft} ✦ *${toSC(brand.botName)} • ǫᴜᴀʟɪᴛʏ ꜱᴇʟᴇᴄᴛᴏʀ*`,
                `${th.side} 🎬 *শিরোনাম:* ${String(preview.title || query).slice(0, 65)}`,
                `${th.side} 👤 *চ্যানেল:* ${preview.author} | ⏱️ \`${preview.timestamp}\``,
                `${th.side} 📊 *উপলব্ধ:* ${fmtLine}`,
                `${th.side} ${th.bullet} নিচ থেকে পছন্দের কোয়ালিটি বেছে নাও:`,
                th.bot
            ].join('\n');

            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                // v5.0 §2 — 1080p (+1440p, সোর্সে থাকলে) এখন পিকারে আছে;
                // কোয়ালিটি single_select-এ (৬-বাটন সীমা), MP3/DOC quick_reply।
                const fmtToken = tokenFor(preview.url, { title: preview.title, channel: preview.author, duration: preview.timestamp, views: preview.views, thumbnail: preview.thumbnail });
                const fmtQualities = ['360p', '480p', '720p', '1080p'];
                for (const f of liveFormats) {
                    if (f.quality === '1440p' && !fmtQualities.includes('1440p')) fmtQualities.push('1440p');
                }
                const fmtRows = fmtQualities.map((q) => {
                    const hit = liveFormats.find((f) => f.quality === q);
                    return {
                        header: '',
                        title: `❖ ${q.toUpperCase()}${q === '720p' || q === '1080p' || q === '1440p' ? ' HD' : ''}`,
                        description: hit?.sizeText ? `▣ ${hit.sizeText}` : 'YouTube ভিডিও',
                        id: `${p}video ${q} ${fmtToken}`
                    };
                });
                const sentCard = await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${toSC(brand.botName)} • FORMATS`,
                    headerSubtitle: '✦ SELECT VIDEO QUALITY',
                    headerType: 'image',
                    headerImage: preview.thumbnail || null,
                    useVerifiedQuote: true,
                    buttons: [
                        { text: '❖ কোয়ালিটি বেছে নাও', type: 'single_select', sections: [{ title: 'VIDEO QUALITY', rows: fmtRows }] },
                        { text: '▸ ʜᴅ ꜰɪʟᴇ (ᴅᴏᴄ)', id: `${p}video doc 720p ${fmtToken}`, type: 'quick_reply' },
                        { text: '◉ ᴍᴘ3 ᴀᴜᴅɪᴏ', id: `${p}play ${fmtToken}`, type: 'quick_reply' }
                    ],
                    quoted: message
                }).catch(() => null);
                console.log(`[VIDEO] formats card sent=${!!sentCard} url=${preview.url.slice(-11)}`);
                return;
            }
            const sentText = await sock.sendMessage(chatId, { text: body }, { quoted: message }).catch(() => null);
            console.log(`[VIDEO] formats text sent=${!!sentText} url=${preview.url.slice(-11)}`);
            return;
        }

        // v8.0 U4 (§2) — থাম্বনেইল-ফার্স্ট: preview-মেটাডেটা হাতে
        // আছে (D2) — HD থাম্ব রেস করে; জিতলে টেক্সট মেসেজ একটাও না
        // পাঠিয়ে সরাসরি থাম্বনেইল কার্ড, হারলে টেক্সট + পরে সোয়াপ।
        if (createThumbFirstTracker) {
            tracker = createThumbFirstTracker(sock, chatId, {
                title: preview.title || 'ভিডিও',
            });
            await tracker.start('connect', {
                thumbFirst: {
                    meta: { title: preview.title || '', channel: preview.author || '', duration: preview.timestamp || '', views: preview.views || '' },
                    thumbPromise: typeof buttonEngine?.fetchHdThumbnailBuffer === 'function'
                        ? buttonEngine.fetchHdThumbnailBuffer(preview.thumbnail)
                        : Promise.resolve(null),
                },
            });
        } else if (createProgressTracker) {
            tracker = createProgressTracker(sock, chatId, {
                title: preview.title || 'ভিডিও',
            });
            await tracker.start('connect');
        }
        const ve = getVideoEngine();
        if (!ve) throw new Error('ভিডিও ইঞ্জিন লোড হয়নি।');
        // v8.0 U14 — lease signal fetch-এর আগে ধরা হয়: timeout-এ execMod
        // lease abort করে registry থেকে সরিয়ে দেয়, তাই fetch-এর পরে
        // নতুন করে lookup করলে aborted signal আর পাওয়া যাবে না —
        // এই ধরা object-টাই guard-এর একমাত্র সত্য।
        _jobSignal = mediaTimeout?.jobLeaseSignal?.(chatId) || null;
        _jobLease = mediaTimeout?.jobLease?.(chatId) || null;
        // v8.0 U16 A1.7 — REGRESSION FIX: the hoist edit dropped this
        // line (formatsProbe is awaited at :766) — restored verbatim.
        const formatsProbe = getFetchFormats()(preview.url);
        _phase = 'fetch';
        const fetched = await ve.fetchVideo({
            url: preview.url,
            quality,
            title: preview.title,
            signal: _jobSignal,
            lease: _jobLease,
            // v8.0 U16 A5 (G2) — হ্যাঁ-ট্যাপের resume-এ confirmed=true
            // (sizeConfirmStore থেকে, main.js-এর resumeSizeConfirm পথে)।
            confirmed: Boolean(opts && opts.sizeConfirmed),
            // v7.5 U4 (§3) — yt-dlp লাইভ টিক + merge-ধাপের সংকেত;
            // প্রথম টিকে connect → download (স্ট্রিম কানেক্ট হয়েছে)।
            onProgress: tracker ? (r, t) => { try { if (tracker.step === 'connect') tracker.setStep('download'); tracker.tick(r, t); } catch {} } : null,
            onStep: tracker ? (s) => { try { tracker.setStep(s); } catch {} } : null,
        });
        fetchedVideo = fetched;
        // v8.0 U15 — SEND-GUARD REDESIGN (Prime 2026-12-03): lease abort
        // আর ডেলিভারির সিদ্ধান্ত নেয় না — ডিস্কের ফাইলই সত্য। ফাইল
        // সম্পূর্ণ থাকলে (exists + size > 0) দেরিতে হলেও পাঠানো হয়
        // (লাইভ: 65s-এ timeout, DOC 22s পরে এসেছিল ফাইল 100% হয়ে —
        // U14-র guard সেই তৈরি ফাইলটাই ফেলে দিত; বড় ফাইল তাহলে
        // কোনোদিনই আসত না)। ফাইল না থাকলে / খালি হলে তবেই চুপচাপ
        // ফেরা — ডাউনলোড মাঝপথে মরেছে; ব্যর্থতা catch-এ জানানো হয়
        // (360p টিপসহ)।
        const _guardFileComplete = (() => {
            try {
                const st = fs.statSync(fetched.filePath);
                return st.isFile() && st.size > 0;
            } catch { return false; }
        })();
        if (_jobSignal?.aborted && !_guardFileComplete) {
            console.log('[VIDEO] send-guard: lease aborted and file missing/incomplete on disk — dropping delivery');
            return;
        }
        if (_jobSignal?.aborted) {
            console.log('[VIDEO] send-guard: lease aborted but file complete on disk — delivering late');
        }
        // v8.0 U14 — আসল ফাইল-সাইজই total (tick-এর স্ট্রিম-total
        // ছোট হলে এখানে ঠিক হয়) — swap/upload-এর আগে।
        if (tracker && typeof tracker.setFinalTotal === 'function') {
            try { tracker.setFinalTotal(fetched.sizeBytes); } catch {}
        }
        const fmtInfo = await formatsProbe;

        // v5.0 §2 — প্রোভাইডারের আসল শিরোনাম থাকে (fetchVideo রাখে);
        // অজানা থাকলে খালি — 'YouTube Video' placeholder আর কোথাও নয়।
        const finalTitle = fetched.title || preview.title || '';
        const safeFileName = `${(finalTitle || 'Prime-Video').replace(/[^\p{L}\p{N}\s\-_()]/gu, '').trim().slice(0, 70) || 'Prime-Video'}.mp4`;

        const engineName = mediaCardBuilder?.engineDisplayName
            ? mediaCardBuilder.engineDisplayName(fetched.provider)
            : 'YouTube HD';
        // v5.0 §2 — কোয়ালিটি নিজের লাইনে (আসল বাইট থেকে decimal MB,
        // toFixed(1)); আপলোড-তারিখ শুধু আসল তারিখ (yt-dlp upload_date /
        // টোকেন-মেটাডেটা) — yt-search-এর relative 'ago' আর নয়।
        const qualityText = mediaCardBuilder?.qualityLine
            ? mediaCardBuilder.qualityLine(fetched.quality || quality, fetched.sizeBytes, { honestFallback: !!fetched.honestFallback })
            : `${(fetched.quality || quality).toUpperCase()} • ${((fetched.sizeBytes || 0) / 1000000).toFixed(1)} MB`;
        const realUploadDate = fmtInfo?.uploadDate || preview.uploadDate || resolvedQuery.uploadDate || '';
        let finalCaption = mediaCardBuilder?.buildMediaCard
            ? mediaCardBuilder.buildMediaCard({
                header: '✦ PRIME VIDEO HUB',
                title: finalTitle,
                author: preview.author,
                duration: preview.timestamp,
                views: preview.views,
                uploadDate: realUploadDate,
                qualityText,
                engine: engineName,
            })
            : `✦ ${(finalTitle || 'Video').slice(0, 68)}\n👤 ${preview.author}\n⏱️ ${preview.timestamp} | ${qualityText}`;
        // v8.0 U16 A5 (G3) — re-encode ব্লোট হলে আসল ফাইল রাখা হয়েছে — ক্যাপশনে সৎ লাইন।
        if (fetched.reencodeBloated) {
            finalCaption += '\n📝 রি-এনকোডে ফাইল বড় হয়ে যাচ্ছিল, তাই আসল ফাইলটাই পাঠানো হচ্ছে।';
        }

        // v5.0 §2 — একটাই FULL-মেটাডেটা টোকেন সব কন্ট্রোল-বাটনে।
        const controlToken = tokenFor(preview.url, {
            title: finalTitle, channel: preview.author, duration: preview.timestamp,
            views: preview.views, uploadDate: realUploadDate, thumbnail: preview.thumbnail,
            sizeBytes: fetched.sizeBytes, quality: fetched.quality || quality,
        });
        const formatPicker = (() => { try { return require('../lib/media/formatPicker'); } catch { return null; } })();
        const offeredQualities = formatPicker?.pickQualities
            ? formatPicker.pickQualities(fmtInfo?.formats || [])
            : ['360p', '480p', '720p', '1080p'];
        const qualityRows = offeredQualities.map((q) => {
            const hit = (fmtInfo?.formats || []).find((f) => f.quality === q);
            return {
                header: '',
                title: `❖ ${q.toUpperCase()}${q === '720p' || q === '1080p' || q === '1440p' ? ' HD' : ''}`,
                description: hit?.sizeText ? `▣ ${hit.sizeText}` : 'YouTube ভিডিও',
                id: `${p}video ${q} ${controlToken}`,
            };
        });
        const cardButtons = [
            { text: '❖ কোয়ালিটি বদলাও', type: 'single_select', sections: [{ title: 'VIDEO QUALITY', rows: qualityRows }] },
            { text: '◉ ᴍᴘ3 ᴀᴜᴅɪᴏ', id: `${p}play ${controlToken}`, type: 'quick_reply' },
            deliveryMode === 'doc'
                ? { text: '❖ ᴘʟᴀʏᴀʙʟᴇ 360ᴘ', id: `${p}video 360p ${controlToken}`, type: 'quick_reply' }
                : { text: '▸ ʜᴅ ꜰɪʟᴇ (ᴅᴏᴄ)', id: `${p}video doc 720p ${controlToken}`, type: 'quick_reply' },
            { text: '➤ ʏᴏᴜᴛᴜʙᴇ', url: preview.url, type: 'cta_url' },
        ];
        // v7.5 U1 — compact কন্ট্রোল এখন বাটন-শুধু: কাঁচা M4 টোকেন আর
        // কোনো প্লেইন টেক্সটে যায় না (টোকেন থাকে হিডেন button id:-তে)।
        // কার্ড না গেলে টোকেন-মুক্ত ফলব্যাক টেক্সট (শুধু YouTube লিংক)।
        const compactButtons = [
            { text: '◉ ᴍᴘ3 ᴀᴜᴅɪᴏ', id: `${p}play ${controlToken}`, type: 'quick_reply' },
            { text: '❖ 360ᴘ', id: `${p}video 360p ${controlToken}`, type: 'quick_reply' },
            { text: '✦ 720ᴘ ʜᴅ', id: `${p}video 720p ${controlToken}`, type: 'quick_reply' },
            { text: '➤ ʏᴏᴜᴛᴜʙᴇ', url: preview.url, type: 'cta_url' },
        ];
        const compactFallbackText = `✦ *অন্য কিছু চাইলে:*\n🔗 YouTube: ${preview.url}`;
        const sendCompactControls = async () => {
            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                // v8.0 U14 — compact কার্ডে আসল ভিডিও-থাম্বনেইল: tracker-এর
                // thumbnailBuffer (finish()-এর পরেও পড়া যায়); না থাকলে
                // HD থাম্ব রি-ফেচ; তাও না থাকলে null (আগের ব্যানার-ফলব্যাক)।
                let compactThumb = null;
                try { compactThumb = tracker?.thumbnailBuffer || null; } catch { compactThumb = null; }
                if (!compactThumb && preview?.thumbnail && typeof buttonEngine?.fetchHdThumbnailBuffer === 'function') {
                    try { compactThumb = await buttonEngine.fetchHdThumbnailBuffer(preview.thumbnail); } catch { compactThumb = null; }
                }
                const card = await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: '✦ *অন্য কিছু চাইলে:*',
                    headerTitle: `${toSC(brand.botName)} • VIDEO HUB`,
                    headerSubtitle: '✦ MORE OPTIONS',
                    headerType: 'image',
                    headerImage: compactThumb,
                    buttons: compactButtons,
                    quoted: message,
                }).catch(() => null);
                if (card) return;
            }
            await sock.sendMessage(chatId, { text: compactFallbackText }, { quoted: message }).catch(() => {});
        };

        // ধাপ ৩+৪ (Media v5.0 §2 — SINGLE-MESSAGE): ভিডিও + কন্ট্রোল
        // একটাই ইন্টারঅ্যাক্টিভ মেসেজে (video header + rich body +
        // কোয়ালিটি/MP3/DOC/YouTube বাটন)। আলাদা step-4 কার্ড আর নেই।
        // Video-first: doc শুধু যখন ইউজার DOC চেয়েছে বা ফাইল >95MB —
        // 154MB-র মতো ফাইল header-ভিডিও নয়, {document} + স্পষ্ট নোট।
        const isDoc = deliveryMode === 'doc' || fetched.kind === 'document';
        if (isDoc) {
            // v7.5 U4 (§3) — 'সম্পন্ন!' আগেভাগে নয়: ট্র্যাকার
            // upload-ধাপে যায় (animator-ফলব্যাক আর নেই)।
            if (tracker) await tracker.uploading();
            // v8.0 U11 — in-place swap: ডক পাঠানোর আগে প্রগ্রেস
            // কার্ড মোছা (মুছতে না পারলে কার্ড থেকে যায় — ডক হারায় না)।
            await swapProgressCardForDelivery();
            const docNote = fetched.kind === 'document' && deliveryMode !== 'doc'
                ? `\n📄 _${((fetched.sizeBytes || 0) / 1000000).toFixed(1)} MB — WhatsApp-এ চালানো যায় এমন সাইজের বেশি, তাই ফাইল (DOC) হিসেবে পাঠানো হচ্ছে।_`
                : '';
            // v8.0 U16 A1.6 — send start লগ (PUBG-এর 112s নীরব
            // সেন্ড-গ্যাপের পর — সেন্ড-ধাপেও লাইন থাকতে হবে)।
            _phase = 'send';
            console.log(`[VIDEO] send start kind=document sizeBytes=${fetched.sizeBytes} provider=${fetched.provider}`);
            const sentDoc = await sock.sendMessage(
                chatId,
                {
                    document: { url: fetched.filePath },
                    mimetype: 'video/mp4',
                    fileName: safeFileName,
                    caption: finalCaption + docNote
                },
                { quoted: message }
            );
            // Railway প্রমাণ (L1): সফল পাঠানোরও লগ থাকে — নইলে সফল আর
            // হারানো পাঠানো লগে আলাদা করা যায় না।
            console.log(`[VIDEO] Sent kind=document provider=${fetched.provider} quality=${fetched.quality || quality} sizeBytes=${fetched.sizeBytes} cacheHit=${!!fetched.cacheHit} id=${sentDoc?.key?.id || ''}`);
            _sentVideo = true;
            logVideoRun(fetched.provider, fetched.sizeBytes, probedOf(fetched));
            await sendCompactControls();
        } else {
            if (tracker) await tracker.uploading();
            // v8.0 U11 — in-place swap: ভিডিও-কার্ড পাঠানোর আগে
            // প্রগ্রেস কার্ড মোছা (মুছতে না পারলে কার্ড থেকে যায়)।
            await swapProgressCardForDelivery();
            let delivered = false;
            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                // v8.0 U16 A1.6 — send start লগ।
                _phase = 'send';
                console.log(`[VIDEO] send start kind=video-card sizeBytes=${fetched.sizeBytes} provider=${fetched.provider}`);
                const card = await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: finalCaption,
                    headerTitle: `${toSC(brand.botName)} • VIDEO HUB`,
                    headerSubtitle: `✦ ${(finalTitle || 'Video').slice(0, 36)}`,
                    headerType: 'video',
                    headerVideo: fetched.filePath,
                    buttons: cardButtons,
                    quoted: message
                }).catch(() => null);
                delivered = !!card;
                if (delivered) {
                    console.log(`[VIDEO] Sent kind=video-card provider=${fetched.provider} quality=${fetched.quality || quality} sizeBytes=${fetched.sizeBytes} cacheHit=${!!fetched.cacheHit} id=${card?.key?.id || ''}`);
                    _sentVideo = true;
                    logVideoRun(fetched.provider, fetched.sizeBytes, probedOf(fetched));
                }
            }
            if (!delivered) {
                // Fallback: চালানো যায় এমন ভিডিও + compact টেক্সট-কন্ট্রোল —
                // ডুপ্লিকেট থাম্বনেইল নয়, দ্বিতীয় কার্ডও নয়।
                // v8.0 U16 A1.6 — send start লগ।
                _phase = 'send';
                console.log(`[VIDEO] send start kind=video-fallback sizeBytes=${fetched.sizeBytes} provider=${fetched.provider}`);
                const sentVideo = await sock.sendMessage(
                    chatId,
                    {
                        video: { url: fetched.filePath },
                        mimetype: 'video/mp4',
                        fileName: safeFileName,
                        caption: finalCaption
                    },
                    { quoted: message }
                );
                console.log(`[VIDEO] Sent kind=video-fallback provider=${fetched.provider} quality=${fetched.quality || quality} sizeBytes=${fetched.sizeBytes} cacheHit=${!!fetched.cacheHit} id=${sentVideo?.key?.id || ''}`);
                _sentVideo = true;
                logVideoRun(fetched.provider, fetched.sizeBytes, probedOf(fetched));
                await sendCompactControls();
            }
        }

        // v8.0 U4 (§2) — ফাইনাল ক্যাপশন: থাম্ব মোডে ক্লিন ফাইনাল
        // কার্ডে রূপান্তর হয়; টেক্সট মোডে finish() স্ট্যাটাস মোছে।
        // v8.0 U11 — সোয়াপ হয়ে গেলে আর ক্যাপশন এডিট নয় — মোছা
        // মেসেজ এডিট করা যায় না (এডিট চেষ্টা করলেই এরর)।
        if (tracker && !progressSwapped && typeof tracker.setFinalCaption === 'function' && buildThumbCaption) {
            tracker.setFinalCaption(buildThumbCaption({
                title: finalTitle, channel: preview.author || '', duration: preview.timestamp || '', views: preview.views || '',
                mode: 'final',
                qualityText,
            }));
        }

        sock.sendMessage(chatId, { react: { text: '✅', key: message.key } }).catch(() => {});
    } catch (err) {
        // v8.0 U16 A1.7c — abort-কারণ + ধাপ লগ: শুধু error.message নয় —
        // lease signal-এর reason-ও (কোন abort মেরেছে: stall/timeout/
        // queue — লগে দেখা যাবে)। _jobLease/_phase try-এর বাইরে hoist
        // করা (উপরে দেখো)।
        const _abortReason = _jobLease?.signal?.reason || (_jobSignal?.aborted ? 'aborted' : '');
        console.error('[VIDEO] Failed:', err?.message || 'unknown', `phase=${_phase}`, _abortReason ? `leaseReason=${String(_abortReason)}` : '', `site=${callSite()}`);
        logVideoRun(err?.lastProvider, null);
        // v8.0 U16 A1.7a — DELIVER-FROM-CATCH: abort/cancel-এরর +
        // ডিস্কে সম্পূর্ণ ফাইল থাকলে ন্যূনতম ডকুমেন্ট-ডেলিভারি (U15
        // guard শুধু fetch ফেরার পর চলে — fetch/কার্ড/সেন্ডের মাঝে
        // abort হলে catch-ই শেষ সুযোগ)। ফাইল না থাকলে সৎ ব্যর্থতা।
        if (!_sentVideo && isAbortLikeError(err) && fetchedVideo?.filePath && fileCompleteOnDisk(fetchedVideo.filePath)) {
            console.log('[VIDEO] delivering late (from catch)');
            try {
                const lateTitle = fetchedVideo.title || preview?.title || 'Video';
                const lateFile = `${(lateTitle || 'Prime-Video').replace(/[^\p{L}\p{N}\s\-_()]/gu, '').trim().slice(0, 70) || 'Prime-Video'}.mp4`;
                const lateCaption = `🎬 ${lateTitle}\n📦 ${((fetchedVideo.sizeBytes || 0) / 1000000).toFixed(1)} MB`;
                const sentLate = await sock.sendMessage(chatId, {
                    document: { url: fetchedVideo.filePath },
                    mimetype: 'video/mp4',
                    fileName: lateFile,
                    caption: lateCaption,
                }, { quoted: message });
                _sentVideo = true;
                console.log(`[VIDEO] Sent (late, from catch) kind=document provider=${fetchedVideo.provider} sizeBytes=${fetchedVideo.sizeBytes} id=${sentLate?.key?.id || ''}`);
                sock.sendMessage(chatId, { react: { text: '✅', key: message.key } }).catch(() => {});
                return;
            } catch (lateErr) {
                console.log(`[VIDEO] late delivery failed: ${lateErr?.message || 'unknown'}`);
            }
        }
        sock.sendMessage(chatId, { react: { text: '❌', key: message.key } }).catch(() => {});
        // v8.0 U16 A5 (G2) — confirm কার্ড: এটা ব্যর্থতা নয় (❌ নয়),
        // হ্যাঁ/না কার্ড পাঠিয়ে ফেরা হয়।
        if (err?.code === 'SIZE_CONFIRM_NEEDED' && sizeGate) {
            const sent = await sizeGate.sendConfirmCard(sock, chatId, message, err);
            if (sent) return;
        }
        // v8.0 U16 A5 (G5/G6) — step-named size errors: সৎ বার্তা
        // (generic "ডাউনলোড ব্যর্থ" নয়)।
        if (err?.code === 'SIZE_MISMATCH' || err?.code === 'SIZE_DRIFT' || err?.code === 'SIZE_UNKNOWN_CAP') {
            const _fmt = sizeGate?.fmtSizeDecimal || ((b) => `${(Number(b || 0) / 1000000).toFixed(1)} MB`);
            const msg = err.code === 'SIZE_MISMATCH'
                ? `⚠️ ভিডিওর সাইজ মিলছে না — ঘোষিত ${_fmt(err.declared)} আর আসল ${_fmt(err.actual)}। ভুল ফাইল হতে পারে, তাই পাঠানো হয়নি।`
                : err.code === 'SIZE_DRIFT'
                    ? '⚠️ ভিডিও ডাউনলোডে সাইজ মিলছে না — সার্ভার ঘোষিত সাইজের চেয়ে অনেক বেশি পাঠাচ্ছে, তাই থামিয়ে দেওয়া হয়েছে। আবার চেষ্টা করো।'
                    : '⚠️ ভিডিওর সাইজ জানা যায়নি, তাই 25MB-এর বেশি blind ডাউনলোড করা হয়নি।';
            if (tracker) {
                const _failed = await tracker.fail(msg);
                if (!_failed) await sock.sendMessage(chatId, { text: msg }, { quoted: message }).catch(() => {});
            } else await sock.sendMessage(chatId, { text: msg }, { quoted: message });
            return;
        }
        // 1.8GB-এর বেশি ভিডিও: ডাউনলোডে ব্যান্ডউইথ নষ্ট না করে সৎ লিংক-কার্ড।
        if (err?.code === 'TOO_BIG') {
            const card = mediaCardBuilder?.buildDirectLinkCard
                ? mediaCardBuilder.buildDirectLinkCard({
                    header: '✦ PRIME VIDEO HUB',
                    title: preview?.title || '',
                    detailLines: ['ভিডিওটি 1.8GB-এর বেশি — WhatsApp দিয়ে পাঠানো যাবে না।'],
                    downloadUrl: preview?.url || '',
                    note: 'YouTube-এ গিয়ে সরাসরি দেখো বা ডাউনলোড করো।',
                })
                : `🎬 ভিডিওটি 1.8GB-এর বেশি — WhatsApp দিয়ে পাঠানো যাবে না।\n🔗 ${preview?.url || ''}`;
            await sock.sendMessage(chatId, { text: card }, { quoted: message });
            return;
        }
        if (err?.code === 'DISK_FULL') {
            await sock.sendMessage(chatId, { text: '⚠️ সার্ভারের ডিস্কে জায়গা কম — ভিডিওটি এখন নামানো যাচ্ছে না। পরে আবার চেষ্টা করো।' }, { quoted: message });
            return;
        }
        // Shotfix O — MediaDownloadError নিজেই সৎ বাংলা বার্তা বহন করে
        // (কোন সার্ভার কেন ব্যর্থ — শুধু শেষ এরর নয়)।
        // v5.0 §2 — কাটা ব্র্যাকেট নয়: truncateBalanced (কখনো মাঝ-
        // বন্ধনীতে শেষ হয় না)। লগ-লাইন আর ইউজার-বার্তা একই
        // error.message থেকে আসে — লগে পুরোটা, ইউজারে ব্যালান্সড ছাঁট।
        const truncateBalanced = mediaResolve?.truncateBalanced
            || ((s, n) => String(s || '').slice(0, n));
        const errMsg = err?.bengaliMessage
            || `❌ *ভিডিও ডাউনলোড ব্যর্থ হয়েছে*\n• কারণ: ${truncateBalanced(String(err?.message || 'সার্ভার ব্যস্ত'), 140)}\n• টিপস: \`${p}vd 360p <নাম>\` অথবা \`${p}vd search <নাম>\` চেষ্টা করো।`;
        // v6.0 Unit 6 (§6) — ট্র্যাকার থাকলে এরর edit-in-place।
        // v8.0 U16 A1.7 — fail() already-done-এ false ফেরে (সোয়াপে
        // tracker.finish() হয়ে গেছে — সেন্ড তার পরে চলে): তখন সরাসরি
        // টেক্সট পাঠানো হয়, নইলে ইউজার শুধু ❌ রিঅ্যাকশন দেখে, কেন
        // ব্যর্থ হলো জানতে পারে না (play.js-এর একই গ্যাপ)।
        if (tracker) {
            const _failed = await tracker.fail(errMsg);
            if (!_failed) await sock.sendMessage(chatId, { text: errMsg }, { quoted: message }).catch(() => {});
        } else await sock.sendMessage(chatId, { text: errMsg }, { quoted: message });
    } finally {
        // v6.0 Unit 6 (§6) — ট্র্যাকারের স্ট্যাটাস মেসেজ সব পথে মোছা
        // হয় (fail() হয়ে গেলে done চিহ্ন থাকায় আর মোছে না)।
        if (tracker) { try { await tracker.finish(); } catch {} }
        if (fetchedVideo?.cleanupFile) {
            try { await fetchedVideo.cleanupFile(); } catch {}
        }
        if (_tookVideoSlot) {
            activeVideoChats.delete(chatId);
            activeGlobalDownloads = Math.max(0, activeGlobalDownloads - 1);
        }
    }
}

function clearVideoCaches() {
    const now = Date.now();
    for (const [k, ts] of activeVideoChats.entries()) {
        if ((now - ts) > CHAT_LOCK_TTL_MS) activeVideoChats.delete(k);
    }
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('videoCommand', clearVideoCaches);
}

videoCommand.clearVideoCaches = clearVideoCaches;

/**
 * v8.0 U16 A5 (G2) — হ্যাঁ-ট্যাপের resume (main.js থেকে): resolved
 * URL-এ সরাসরি আবার কমান্ড চালানো হয় (সার্চ নয় — URL-ই রেজলভড
 * ভিডিও), sizeConfirmed=true নিয়ে।
 */
async function resumeSizeConfirm(sock, chatId, message, entry) {
    const r = entry?.resume || null;
    if (!r?.url) {
        await sock.sendMessage(chatId, { text: 'সেই ভিডিওটা আর পাওয়া যাচ্ছে না — আবার `.video <নাম>` চেষ্টা করো।' }, { quoted: message }).catch(() => {});
        return false;
    }
    const argsText = `${r.quality ? `${r.quality} ` : ''}${r.url}`;
    return videoCommand(sock, chatId, message, argsText, { sizeConfirmed: true });
}
videoCommand.resumeSizeConfirm = resumeSizeConfirm;
// Media v5.0 §2 — test hooks (V5_s2_media_v5.test.js): videoEngine /
// searchPreview / fetchFormats স্টাব করা যায়। প্রোডাকশনে কখনো নয়।
videoCommand._setTestDeps = (d) => { testDeps = { ...testDeps, ...(d || {}) }; };
videoCommand._clearTestDeps = () => { testDeps = {}; };
module.exports = videoCommand;
