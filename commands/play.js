/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Music Studio & Adaptive YouTube Audio Engine (.play / .pl)
 * Fixed:
 *  - Shared mediaResolve pipeline (lib/mediaResolve.js): Wave [Samplecut, YtDlp]
 *    concurrent 30s → Tail [Formats, JioSaavn, SoundCloud, Innertube], total 90s.
 *    Dead wrappers (Knight/Hector/Prexzy/EliteProTech/SaveDock) removed —
 *    Railway log + VM probe: all timeout/404 (2026-12-01).
 *  - Adaptive Per-Provider Circuit Breaker (Auto-Skips Rate-Limited / Down Providers in 0ms)
 *  - Pre-Flight Audio Probe (Rejects Fake text/html Links + 16MB/256MB OOM Direct-Download Shield)
 *  - Integrated Round-3 buttonEngine.createLiveAnimator (Theme-Synced, Ban-Safe, Mutex-Guarded Edits)
 *  - v7.5 U4 (§3): animator path removed — progressEngine is the ONLY status message (no early-✅).
 *  - Global Concurrency Cap (MAX 2) + systemOptimizer Cleanup Hook
 * Upgraded:
 *  - Voice Note Mode (.pl ptt <name>) & Uncompressed MP3 Document Mode (.pl doc <name>)
 *  - Interactive 5-Track Search Picker (.pl search <name>) + 1-Tap PTT / 360p / 720p / Chrome CTA
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Default Export
 */

const fs = require('node:fs');
const yts = require('yt-search');

// v8.0 U16 A3.7-11 — error logs carry the failing call site (one file:line).
const { callSite } = (() => {
    try { return require('../lib/logSite'); } catch { return { callSite: () => 'unknown' }; }
})();

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const mediaResolve = (() => {
    try { return require('../lib/mediaResolve'); } catch { return null; }
})();

// v6.0 Unit 3 — post-parse empty guard (ফ্ল্যাগ-শুধু query → usage কার্ড)।
const { isFlagOnlyQuery } = (() => {
    try { return require('../lib/media/queryGuard'); } catch { return { isFlagOnlyQuery: () => false }; }
})();

// Media v4.0 §3 — audio engine (disk-streaming, cache, Opus PTT),
// persistent button tokens, premium card builder.
const audioEngine = (() => {
    try { return require('../lib/media/audioEngine'); } catch { return null; }
})();

// v5.5-A §3 — job lease (main.js enqueue site): fetchAudio forwards
// its signal to the URL download.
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

const mediaTokens = (() => {
    try { return require('../lib/media/mediaTokens'); } catch { return null; }
})();

const mediaCardBuilder = (() => {
    try { return require('../lib/ui/mediaCardBuilder'); } catch { return null; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch {
        try { return require('../lib/systemOptimizer'); } catch { return null; }
    }
})();

const activePlayChats = new Map();
let activeGlobalPlays = 0;

const MAX_GLOBAL_PLAYS = 2;
const CHAT_LOCK_TTL_MS = 45 * 1000;

// v8.0 U2 — owner zero-flood: Tier-0 owner jobs bypass the per-chat
// lock + global cap entirely (never refused, never take a slot — so
// they also never consume a slot another chat needs). Canonical check
// via mayaCore.isOwnerMessage (fromMe / owner JID / dynamic owners —
// the same helper viewonce.js uses); falls back to fromMe + bot-JID
// comparison when mayaCore is absent.
function isOwnerPlayJob(sock, chatId, message) {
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

// v8.0 U2 — test hooks (video.js _setTestDeps precedent): stub the
// search/download engines in tests; production never sets these.
let testDeps = {};
function getMediaResolve() { return testDeps.mediaResolve || mediaResolve; }
function getAudioEngine() { return testDeps.audioEngine || audioEngine; }
// v8.0 U10 — test hook (same precedent): stub buttonEngine in tests
// (card relay + thumb fetches); production never sets these.
function getButtonEngine() { return testDeps.buttonEngine || buttonEngine; }

// v8.0 U10 — 428 send-retry (ডাউনলোড শেষ + ফাইল ডিস্কে, কিন্তু
// সেন্ড সকেট-বন্ধে মরল): ডিস্ক থেকে একবার রিট্রাই, রি-ডাউনলোড নয়।
// কেন লাইভ-সকেট লাগে: index.js রিকানেক্টে সকেট-অবজেক্ট বদলে দেয়
// (startPrimeMonirBot → নতুন makeWASocket), তাই হ্যান্ডলারের পুরনো
// sock-এর ws আর কখনো খোলে না — রিট্রাই selfHealer-এর বর্তমান
// সকেটে যায় (getCurrentSock); সেটা না পেলে একই sock-এ একবার
// চেষ্টা (ক্ষণিক ব্লিপে ওই sock-ই বেঁচে থাকে)। গার্ড:
//  - শুধু প্রথম চেষ্টা THROW করলেই রিট্রাই (id ফিরলে কখনো নয় —
//    সফল সেন্ড ডাবল হয় না);
//  - রিট্রাইয়ের আগে ফাইল ডিস্কে আছে কি না যাচাই (cleanup হয়ে
//    গেলে রিট্রাই নয়);
//  - শুধু সংযোগ-মৃত্যুর পরিবার (428 / Connection Closed …) —
//    'Timed Out'/ack-টাইমআউট বাদ, কারণ সেখানে মেসেজ পৌঁছে গিয়ে
//    থাকতে পারে (রিট্রাই = ডাবল অডিও);
//  - ঠিক একবার; রিট্রাইও ব্যর্থ হলে আসল এররই উপরে যায়
//    (ইউজার-বার্তা অপরিবর্তিত)।
const SEND_RETRYABLE_RX = /(Connection Closed|Stream Errored|Connection Terminated|428|socket hang up|ECONNRESET|EPIPE)/i;
const SEND_RETRY_MAX_WAIT_MS = 20000;
const SEND_RETRY_POLL_MS = 1000;

function sleepMs(ms) {
    if (typeof testDeps.sleepMs === 'function') return testDeps.sleepMs(ms);
    return new Promise((r) => setTimeout(r, ms));
}

function getLiveSock() {
    if (typeof testDeps.getLiveSock === 'function') {
        try { return testDeps.getLiveSock(); } catch { return null; }
    }
    // Lazy require (mayaCore.safeSend-এর মতো): টপ-লেভেলে নিলে
    // selfHealer → index চক্রে পড়ে।
    try {
        const healer = require('../lib/selfHealer');
        if (typeof healer?.getCurrentSock === 'function') return healer.getCurrentSock();
    } catch {}
    return null;
}

function isSocketOpen(s) {
    return Boolean(s && s.user && (!s.ws || s.ws.readyState === 1));
}

async function waitForLiveSock() {
    const deadline = Date.now() + SEND_RETRY_MAX_WAIT_MS;
    for (;;) {
        const live = getLiveSock();
        if (isSocketOpen(live)) return live;
        if (Date.now() >= deadline) return null;
        await sleepMs(Math.min(SEND_RETRY_POLL_MS, deadline - Date.now()));
    }
}

async function sendPlayFileWithRetry(sock, chatId, payload, opts, { sendPath = '', kind = '', provider = '' } = {}) {
    try {
        return await sock.sendMessage(chatId, payload, opts);
    } catch (err) {
        if (!SEND_RETRYABLE_RX.test(String(err?.message || ''))) throw err;
        if (sendPath && !fs.existsSync(sendPath)) {
            try { console.log(`[PLAY] send-retry skipped kind=${kind} provider=${provider} reason=file-gone`); } catch {}
            throw err;
        }
        try { console.log(`[PLAY] send-retry 428 kind=${kind} provider=${provider} err=${String(err?.message || '').slice(0, 80)}`); } catch {}
        // ক্ষণিক ব্লিপে একই sock বেঁচে থাকে (তৎক্ষণাৎ রিট্রাই);
        // নইলে লাইভ সকেটের জন্য অপেক্ষা (সর্বোচ্চ 20s)।
        let retrySock = isSocketOpen(sock) ? sock : await waitForLiveSock();
        if (!retrySock) retrySock = sock;
        try {
            const sent = await retrySock.sendMessage(chatId, payload, opts);
            if (sent?.key?.id) {
                try { console.log(`[PLAY] send-retry-ok kind=${kind} provider=${provider} id=${sent.key.id} via=${retrySock === sock ? 'same-sock' : 'live-sock'}`); } catch {}
                return sent;
            }
            // id ছাড়া ফিরল: ডেলিভারি নিশ্চিত নয় — আর রিট্রাই নয়।
            throw err;
        } catch (retryErr) {
            try { console.log(`[PLAY] send-retry-failed kind=${kind} provider=${provider} err=${String(retryErr?.message || '').slice(0, 80)}`); } catch {}
            throw err;
        }
    }
}

// v8.0 U16 A1.7 — abort/cancel-জাতীয় এরর কি না (apk.js-এর
// isAbortLike-এর মতো; play.js-এর নিজের কপি যাতে apk.js ছাড়াও চলে)।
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

// Media v4.0 §3.4 — বাটন আইডিতে কাঁচা URL নয়, 48h টোকেন (M4.<16-hex>)।
// টোকেন রিজলভ ব্যর্থ হলে (মেয়াদ শেষ) কাঁচা URL-ও চলে — পুরনো বাটন ভাঙে না।
// Media v5.0 §2 — টোকেনে FULL metadata (channel/duration/views/
// uploadDate/thumbnail/sizeBytes/quality): বাটন-ট্যাপে তথ্য হারায় না।
function tokenFor(url, meta = {}) {
    if (!mediaTokens) return String(url || '');
    const m = (meta && typeof meta === 'object') ? meta : { title: String(meta || '') };
    try {
        return mediaTokens.issueToken({
            kind: 'audio',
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

/** 'mm:ss' / 'h:mm:ss' → সেকেন্ড (ভয়েস নোটের seconds ফিল্ডের জন্য)। */
function parseDurationSec(timestamp) {
    const parts = String(timestamp || '').trim().split(':').map((x) => Number(x));
    if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
}

// v8.0 U14 — আনুমানিক বিটরেট (kbps): ffprobe-মান না থাকলে [PLAY] Sent
// লাইনে এই estimate যায় (size/duration)। 0 = জানা যায়নি।
function estimateBitrateKbps(sizeBytes, durationSec) {
    const bytes = Number(sizeBytes) || 0;
    const secs = Number(durationSec) || 0;
    if (bytes <= 0 || secs <= 0) return 0;
    return Math.round((bytes * 8) / (secs * 1000));
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return {
        botName: settings.botName || 'Ishak Ai',
        assistantName: settings.assistantName || 'Ishak Ai'
    };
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

function extractYouTubeId(input) {
    if (typeof mediaResolve?.extractYouTubeId === 'function') {
        const id = mediaResolve.extractYouTubeId(input);
        if (id) return id;
    }
    const text = String(input || '').trim();
    const match =
        text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i) ||
        text.match(/^([a-zA-Z0-9_-]{11})$/);
    return match?.[1] || null;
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

// ==================================================
// ১. শেয়ার্ড মিডিয়া রিজল্ভার (lib/mediaResolve.js)
// ==================================================
/**
 * resolveAudioDownload(videoUrl, opts) → mediaResolve.resolveAudio-এর
 * wrapper (test hook — opts.deps দিয়ে প্রোভাইডার স্টাব করা যায়)।
 * ফেরত: { kind:'url', url, ... } অথবা { kind:'file', filePath, ... }।
 */
async function resolveAudioDownload(videoUrl, opts = {}) {
    if (!mediaResolve) throw new Error('মিডিয়া রিজল্ভার লোড হয়নি।');
    return await mediaResolve.resolveAudio(videoUrl, opts);
}

// ==================================================
// ২. (Media v4.0 §3.1 — সরানো) পুরনো "মেমোরি সেফ" ডাইরেক্ট-লিংক কার্ড:
//    অডিও এখন সবসময় গভর্নর ডিস্ক-স্ট্রিমিং দিয়ে সরাসরি পাঠানো হয়;
//    RAM-এর অজুহাতে লিংক-কার্ড আর দেওয়া হয় না।
// ==================================================

// ==================================================
// ৩. মেইন .play / .pl কমান্ড হ্যান্ডলার
// ==================================================
// v8.0 U14 (item 7) — 4th arg: router-normalized args (main.js early
// dispatch থেকে আসে; `.paly paisa` → args 'paisa')। থাকলে সেটাই query —
// raw re-parse শুধু fallback (direct call-পথে args নেই)।
async function playCommand(sock, chatId, message, routerArgs) {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = buttonEngine?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦', cmdBullet: '▸' };

    const raw = extractCommandText(message);
    const cleaned = (typeof routerArgs === 'string' && routerArgs.trim())
        ? routerArgs.trim()
        : raw.replace(/^\.(?:play|pl|song|song2|sg|mp3|ytmp3|music)\b\s*/i, '').trim();

    // v6.0 Unit 3 — usage card (bare + flag-only দুই গার্ডেই একই কার্ড)।
    const sendUsage = () => sock.sendMessage(chatId, {
        text: [
            `${th.topLeft} ✦ *${toSC(brand.botName)} • ᴍᴜꜱɪᴄ ꜱᴛᴜᴅɪᴏ*`,
            `${th.side} ${th.cmdBullet} \`${p}pl <গানের নাম / YouTube লিংক>\``,
            `${th.side} ${th.cmdBullet} \`${p}pl search <নাম>\` — ৫টি গান থেকে বাছাই`,
            `${th.side} ${th.cmdBullet} \`${p}pl ptt <নাম/লিংক>\` — ভয়েস নোট হিসেবে`,
            `${th.side} ${th.cmdBullet} \`${p}pl doc <নাম/লিংক>\` — HD MP3 ফাইল`,
            th.bot
        ].join('\n')
    }, { quoted: message });

    if (!cleaned) {
        return sendUsage();
    }

    // ক) .pl search <query> — ৫টি রেজাল্টের ইন্টারঅ্যাক্টিভ পিকার
    const searchMatch = cleaned.match(/^(?:search|find|list|খোঁজ)\s+(.+)$/i);
    if (searchMatch) {
        const sq = searchMatch[1].trim();
        try {
            sock.sendMessage(chatId, { react: { text: '🔍', key: message.key } }).catch(() => {});
            const list = await getMediaResolve().searchYouTube(sq, 5);
            if (!list.length) return sock.sendMessage(chatId, { text: '❌ এই নামে কোনো গান পাওয়া যায়নি।' }, { quoted: message });

            const body = [
                `${th.topLeft} 🔍 *${toSC(brand.botName)} • ʏᴛ ꜱᴇᴀʀᴄʜ*`,
                `${th.side} ${th.bullet} *খোঁজ:* _${sq.slice(0, 50)}_`,
                ...list.map((v, i) => `${th.side} *${i + 1}.* ${v.title.slice(0, 50)} \`(${v.timestamp})\``),
                th.bot,
                `👇 _পছন্দের গানটি প্লে করতে নিচের তালিকা থেকে ট্যাপ করো!_`
            ].join('\n');

            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                const rows = list.map((v, i) => ({
                    header: '',
                    title: `◉ ${i + 1}. ${v.title.slice(0, 48)}`,
                    description: `${v.author} • ${v.timestamp} • ${v.views} views`,
                    id: `${p}play ${tokenFor(v.url, { title: v.title, channel: v.author, duration: v.timestamp, views: v.views, thumbnail: v.thumbnail })}`
                }));

                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${toSC(brand.botName)} • YT SEARCH`,
                    headerSubtitle: '✦ SELECT TRACK TO PLAY',
                    headerType: 'image',
                    headerImage: list[0].thumbnail || null,
                    buttons: [
                        { text: '◉ গান বেছে নাও (৫টি)', type: 'single_select', sections: [{ title: 'YOUTUBE RESULTS', rows }] },
                        { text: '➤ ᴘʟᴀʏ #1', id: `${p}play ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' },
                        { text: '✧ ᴠᴏɪᴄᴇ #1', id: `${p}play ptt ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' },
                        { text: '❖ ᴠɪᴅᴇᴏ #1', id: `${p}video 360p ${tokenFor(list[0].url, { title: list[0].title, channel: list[0].author, duration: list[0].timestamp, views: list[0].views, thumbnail: list[0].thumbnail })}`, type: 'quick_reply' }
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

    // খ) ডেলিভারি মোড ফ্ল্যাগ পার্স (audio | ptt | doc)
    let deliveryMode = 'audio';
    let query = cleaned;
    const modeMatch = cleaned.match(/^(ptt|voice|vn|doc|file)\s+(.+)$/i);
    if (modeMatch) {
        const flag = modeMatch[1].toLowerCase();
        deliveryMode = (flag === 'doc' || flag === 'file') ? 'doc' : 'ptt';
        query = modeMatch[2].trim();
    }

    // Media v4.0 §3.4 — বাটন টোকেন (M4.xxx) → আসল YouTube URL।
    // কাঁচা URL-ও চলে (পুরনো বাটন / হাতে লেখা কমান্ড)।
    const resolvedArg = resolveMediaArg(query);
    query = resolvedArg.url;
    const tokenTitle = resolvedArg.title;

    // v6.0 Unit 3 — post-parse empty guard: মোড-পার্সের পর query খালি
    // বা শুধু ফ্ল্যাগ-টোকেন (`.pl ptt` / `.pl doc` / `.pl search`)
    // হলে usage কার্ড — সার্চ/ডাউনলোড ইঞ্জিন কখনো কল হবে না। search
    // শাখা আগেই return করেছে, তাই এখানে শুধু ডাউনলোড-পথ থাকে।
    if (!query || isFlagOnlyQuery(query)) {
        return sendUsage();
    }

    const now = Date.now();
    // v8.0 U2 — owner fast path (see isOwnerPlayJob above).
    const _isOwnerPlay = isOwnerPlayJob(sock, chatId, message);
    const lockTs = activePlayChats.get(chatId) || 0;
    if (!_isOwnerPlay && lockTs && (now - lockTs) < CHAT_LOCK_TTL_MS) {
        return sock.sendMessage(chatId, { text: '⏳ এই চ্যাটে ইতিমধ্যে একটি গান প্রস্তুত হচ্ছে—কয়েক সেকেন্ড অপেক্ষা করো।' }, { quoted: message });
    }
    if (!_isOwnerPlay && activeGlobalPlays >= MAX_GLOBAL_PLAYS) {
        return sock.sendMessage(chatId, { text: '⚡ এখন অন্য চ্যাটে গান ডাউনলোড হচ্ছে—৮ সেকেন্ড পর চেষ্টা করো।' }, { quoted: message });
    }

    // v8.0 U2 — an owner job takes NO slot (no per-chat lock, no global
    // count); the finally below must not release what was never taken.
    // A non-owner job takes exactly one of each.
    const _tookPlaySlot = !_isOwnerPlay;
    if (_tookPlaySlot) {
        activePlayChats.set(chatId, now);
        if (activePlayChats.size > 40) activePlayChats.delete(activePlayChats.keys().next().value);
        activeGlobalPlays += 1;
    }

    let tracker = null; // v7.5 U4 (§3) — progress state machine (একমাত্র স্ট্যাটাস)
    // ফাইল-ফলাফল (yt-dlp/SoundCloud): হ্যান্ডলার শেষে temp ফাইল মোছা হয়।
    let fileResult = null;
    // v8.0 U16 A1.7 — catch-এ abort-কারণ + ধাপ লগ + deliver-from-catch:
    // try-এর ভেতরের const-গুলো catch-এ দেখা যায় না, তাই এখানে hoist।
    let _jobSignal = null;
    let _jobLease = null;
    let _phase = 'resolve';
    let sentMsg = null;

    try {
        sock.sendMessage(chatId, { react: { text: deliveryMode === 'ptt' ? '🎙️' : '🎵', key: message.key } }).catch(() => {});

        // v8.0 U4 (§2) — থাম্বনেইল-ফার্স্ট: M4 টোকেনের FULL metadata
        // হাতে থাকলে (thumbnail সহ) HD থাম্ব রেস করে — জিতলে টেক্সট
        // মেসেজ একটাও না পাঠিয়ে সরাসরি থাম্বনেইল কার্ড; সার্চ/URL
        // পথে টেক্সট স্ট্যাটাস দিয়ে শুরু, মেটাডেটা আসলে attachThumb
        // সোয়াপ করে (D2 — মেটাডেটা ছাড়া ভুয়া থাম্ব নয়)।
        const tokenMeta = resolvedArg.thumbnail ? {
            title: resolvedArg.title || tokenTitle || '',
            channel: resolvedArg.channel || '',
            duration: resolvedArg.duration || '',
            views: resolvedArg.views || '',
        } : null;
        const tokenThumbPromise = tokenMeta && typeof getButtonEngine()?.fetchHdThumbnailBuffer === 'function'
            ? getButtonEngine().fetchHdThumbnailBuffer(resolvedArg.thumbnail)
            : null;
        if (createThumbFirstTracker) {
            tracker = createThumbFirstTracker(sock, chatId, {
                title: query || 'গান',
            });
            await tracker.start('search', tokenMeta && tokenThumbPromise
                ? { thumbFirst: { meta: tokenMeta, thumbPromise: tokenThumbPromise } }
                : {});
        } else if (createProgressTracker) {
            tracker = createProgressTracker(sock, chatId, {
                title: query || 'গান',
            });
            await tracker.start('search');
        }

        // ধাপ ২: ভিডিও মেটাডেটা সংগ্রহ
        let video = null;
        if (/youtube\.com|youtu\.be/i.test(query)) {
            const id = extractYouTubeId(query);
            if (!id) throw new Error('সঠিক YouTube লিংক দাও।');
            const canonical = `https://www.youtube.com/watch?v=${id}`;
            try {
                const info = await withTimeout(yts({ videoId: id }), 6500, 'yts_id_timeout');
                // v5.0 §2 — 'YouTube Audio' placeholder নয়: শিরোনাম অজানা
                // থাকলে টোকেন-শিরোনাম, তারপর খালি।
                if (info?.title) video = getMediaResolve().normalizeSearchItem({ ...info, videoId: id, url: canonical }, tokenTitle || '');
            } catch {}
            if (!video) {
                video = {
                    id, url: canonical, title: tokenTitle || '', timestamp: '',
                    views: '', ago: '', author: '',
                    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
                };
            }
        } else {
            const list = await getMediaResolve().searchYouTube(query, 1);
            video = list[0];
            if (!video) throw new Error('এই নামে কোনো গান পাওয়া যায়নি।');
        }
        // v5.0 §2 — টোকেনের FULL metadata ফেরত আসে: খালি ফিল্ডগুলো
        // টোকেন থেকে ভরে (বাটন-ট্যাপে আবার সার্চ না করলেও তথ্য থাকে)।
        if (resolvedArg.channel && !video.author) video.author = resolvedArg.channel;
        if (resolvedArg.duration && !video.timestamp) video.timestamp = resolvedArg.duration;
        if (resolvedArg.views && !video.views) video.views = resolvedArg.views;
        if (resolvedArg.uploadDate && !video.uploadDate) video.uploadDate = resolvedArg.uploadDate;
        if (resolvedArg.thumbnail && !video.thumbnail) video.thumbnail = resolvedArg.thumbnail;
        if (tokenTitle && !video.title) video.title = tokenTitle;

        // v8.0 U4 (§2/D2) — মেটাডেটা হাতে এলো: HD থাম্ব থাকলে
        // থাম্বনেইল-ফার্স্টে সোয়াপ (টোকেন-পথে রেস ইতিমধ্যে চলছে —
        // তখন attachThumb ডাকা হয় না, ডাবল-ফেচ নয়)।
        if (tracker && typeof tracker.attachThumb === 'function' && video.thumbnail
            && !tokenThumbPromise && typeof getButtonEngine()?.fetchHdThumbnailBuffer === 'function') {
            tracker.attachThumb(
                { title: video.title || '', channel: video.author || '', duration: video.timestamp || '', views: video.views || '' },
                getButtonEngine().fetchHdThumbnailBuffer(video.thumbnail),
            );
        }

        // ধাপ ৩: অডিও রিজল্ভ + ডিস্কে নামানো (Media v4.0 §3.1 — audioEngine)।
        // URL-ফলাফলও ডিস্ক-স্ট্রিম হয়; RAM-এর অজুহাতে লিংক-কার্ড আর নেই।
        // ফলাফল সবসময় ডিস্কের ফাইল — Baileys ডিস্ক থেকে স্ট্রিম করে।
        const _ae = getAudioEngine();
        if (!_ae) throw new Error('অডিও ইঞ্জিন লোড হয়নি।');
        if (tracker) await tracker.setStep('download');
        // v8.0 U14 — lease signal fetch-এর আগে ধরা হয় (video.js-এর
        // মতোই: timeout-এ registry entry সরিয়ে দেওয়া হয়, তাই পরে
        // lookup করলে aborted signal পাওয়া যাবে না)।
        _jobSignal = mediaTimeout?.jobLeaseSignal?.(chatId) || null;
        _jobLease = mediaTimeout?.jobLease?.(chatId) || null;
        _phase = 'fetch';
        const audio = await _ae.fetchAudio({ url: video.url, title: video.title, query, signal: _jobSignal, lease: _jobLease,
            // v6.0 Unit 6 (§6) — URL-ডাউনলোড ধাপে টিক; yt-dlp ফাইল-ফলাফলে
            // টিক-সোর্স নেই (ট্র্যাকার তখন অনির্দিষ্ট অবস্থা দেখায়)।
            onProgress: tracker ? (r, t) => { try { tracker.tick(r, t); } catch {} } : null });
        const finalTitle = audio.title || video.title || '';
        const safeFile = `${(finalTitle || `${brand.botName}-Audio`).replace(/[^\p{L}\p{N}\s\-_()]/gu, '').trim().slice(0, 72) || `${brand.botName}-Audio`}.mp3`;
        // v5.0 §2 — আসল বাইট থেকে decimal MB, toFixed(1)।
        const audioSizeText = mediaCardBuilder?.sizeMbText
            ? mediaCardBuilder.sizeMbText(audio.sizeBytes)
            : (((audio.sizeBytes || 0) / 1000000).toFixed(1) + ' MB');
        fileResult = audio;
        // v8.0 U15 — SEND-GUARD REDESIGN (Prime 2026-12-03): lease abort
        // আর ডেলিভারির সিদ্ধান্ত নেয় না — ডিস্কের ফাইলই সত্য। ফাইল
        // সম্পূর্ণ থাকলে (exists + size > 0) দেরিতে হলেও পাঠানো হয়
        // (লাইভ: 65s-এ timeout, DOC 22s পরে এসেছিল ফাইল 100% হয়ে —
        // U14-র guard সেই তৈরি ফাইলটাই ফেলে দিত; বড় ফাইল তাহলে
        // কোনোদিনই আসত না)। ফাইল না থাকলে / খালি হলে তবেই চুপচাপ
        // ফেরা — ডাউনলোড মাঝপথে মরেছে; ব্যর্থতা catch-এ জানানো হয়।
        const _guardFileComplete = (() => {
            try {
                const st = fs.statSync(audio.filePath);
                return st.isFile() && st.size > 0;
            } catch { return false; }
        })();
        if (_jobSignal?.aborted && !_guardFileComplete) {
            console.log('[PLAY] send-guard: lease aborted and file missing/incomplete on disk — dropping delivery');
            return;
        }
        if (_jobSignal?.aborted) {
            console.log('[PLAY] send-guard: lease aborted but file complete on disk — delivering late');
        }
        // v8.0 U14 — আসল ফাইল-সাইজই total — uploading-এর আগে।
        if (tracker && typeof tracker.setFinalTotal === 'function') {
            try { tracker.setFinalTotal(audio.sizeBytes); } catch {}
        }

        // v7.5 U4 (§3) — 'সম্পন্ন!' আগেভাগে নয়: ট্র্যাকার
        // upload-ধাপে যায় (animator-ফলব্যাক আর নেই)।
        if (tracker) await tracker.uploading();

        // ধাপ ৪: প্লে-যোগ্য অডিও / ভয়েস নোট / HD ডকুমেন্ট পাঠানো (ডিস্ক-পাথ)।
        // ptt মোডে MP3-কে Opus-এ রূপান্তর করা হয় (ffmpeg) — MP3-কে কখনোই
        // ভয়েস নোট সাজানো হয় না; ffmpeg না থাকলে সাধারণ অডিও + সৎ নোট।
        let sendPath = audio.filePath;
        let sendMime = audio.mime || 'audio/mpeg';
        let pttSeconds = 0;
        let pttFile = null;
        let pttFallbackNote = '';
        if (deliveryMode === 'ptt') {
            const vn = await getAudioEngine().toVoiceNote({
                filePath: audio.filePath,
                durationSec: parseDurationSec(video.timestamp),
            });
            if (vn.ok) {
                sendPath = vn.filePath;
                sendMime = 'audio/ogg; codecs=opus';
                pttSeconds = vn.seconds;
                pttFile = vn;
            } else if (vn.code === 'FFMPEG_UNAVAILABLE') {
                pttFallbackNote = '⚠️ এই সার্ভারে ভয়েস কনভার্টার নেই, তাই সাধারণ অডিও হিসেবে পাঠানো হলো।';
            }
        }

        // ধাপ ৪ (Media v5.0 §2 — SINGLE-MESSAGE): অডিও + আসল contextInfo
        // একটাই মেসেজে — আলাদা step-5 কার্ড আর নেই। externalAdReply এখন
        // REAL: YouTube watch-URL allowlist-এ (mayaFormatter) আর thumbnail
        // ফেচ করা Buffer (string URL আর বাদ যায় না)। builder null দিলে
        // adContext null → contextInfo: null — মেসেজ থাকে, plain send।
        // DECISION (প্রমাণসহ): buildRichAdReply কল রাখা হয়েছে — watch-URL
        // allowlist + ফেচ-করা thumbnail দিয়ে এটি এখন সত্যিই adReply বানায়
        // (V5 টেস্টে যাচাই করা); ডিলিট করা হয়নি।
        // v8.0 U10 — ফাইনাল কার্ড নতুন ইন্টারঅ্যাক্টিভ মেসেজ হিসেবে
        // যায় (ক্যাপশন-এডিটে বাটন বসে না — অডিট §2): M4 টোকেন →
        // লোডিং থাম্ব মোছা → কার্ড → অডিও (কার্ড অডিওর উপরে থাকে,
        // আগের মতো)। ক্যাপশন-টেক্সট আজকেরটাই — শুধু ডেলিভারি-
        // মেকানিজম বদলেছে (setFinalCaption-এডিট আর নয়)।
        // v8.0 U16 A1.7 — কার্ড/থাম্বনেইল ধাপ: থাম্বনেইল-ফেচ ব্যর্থ
        // হলে (নেটওয়ার্ক/টাইমআউট) ডেলিভারি মরে না — null-এ পড়ে
        // (কার্ডের HD thumb / ব্র্যান্ড-ব্যানার ফলব্যাক আছে)।
        _phase = 'card';
        const finalCaption = buildThumbCaption ? buildThumbCaption({
            title: finalTitle, channel: video.author || '', duration: video.timestamp || '', views: video.views || '',
            mode: 'final',
            qualityText: `🎧 ${deliveryMode === 'ptt' ? 'ভয়েস নোট' : deliveryMode === 'doc' ? 'MP3 ফাইল' : 'MP3'}${audioSizeText ? ` • ▣ ${audioSizeText}` : ''}`,
        }) : '';
        const controlToken = tokenFor(video.url, {
            title: video.title || '', channel: video.author || '', duration: video.timestamp || '',
            views: video.views || '', uploadDate: video.uploadDate || '', thumbnail: video.thumbnail || '',
        });
        if (tracker) { try { await tracker.finish(); } catch {} }
        let cardThumb = null;
        try { cardThumb = (tracker && typeof tracker.thumbnailBuffer !== 'undefined') ? tracker.thumbnailBuffer : null; } catch { cardThumb = null; }
        if (!cardThumb && video.thumbnail && typeof getButtonEngine()?.fetchHdThumbnailBuffer === 'function') {
            try { cardThumb = await getButtonEngine().fetchHdThumbnailBuffer(video.thumbnail); } catch { cardThumb = null; }
        }
        // v8.0 U14 — cardThumb null হলে header নীরবে ব্র্যান্ড ব্যানারে
        // পড়ে — warn যাতে লগে দেখা যায় (কোনো আচরণ-পরিবর্তন নয়)।
        if (!cardThumb) console.warn('[PLAY] final card: no thumbnail — header falls back to the brand banner');
        if (finalCaption && typeof getButtonEngine()?.sendInteractiveCard === 'function') {
            await getButtonEngine().sendInteractiveCard(sock, chatId, {
                body: finalCaption,
                headerTitle: `${toSC(brand.botName)} • MUSIC STUDIO`,
                headerSubtitle: `✦ ${(finalTitle || 'Audio').slice(0, 36)}`,
                headerType: 'image',
                headerImage: cardThumb,
                buttons: [
                    { text: '❖ ভিডিও', id: `${p}video 360p ${controlToken}`, type: 'quick_reply' },
                    { text: '▸ ডাউনলোড (DOC)', id: `${p}play doc ${controlToken}`, type: 'quick_reply' },
                    { text: '✧ ভয়েস নোট', id: `${p}play ptt ${controlToken}`, type: 'quick_reply' },
                    { text: '➤ YouTube', url: video.url, type: 'cta_url' },
                ],
                quoted: message,
            }).catch(() => null);
        }

        let thumbBuf = null;
        if (typeof getButtonEngine()?.fetchThumbnailBuffer === 'function' && video.thumbnail) {
            // v8.0 U16 A1.7b — থাম্বনেইল-ফেচ নিজের সিগন্যালে চলে
            // (job signal নয়), তবু ব্যর্থ হলে ডেলিভারি মরবে না:
            // null → নিচে cardThumb ফলব্যাক / adReply ছাড়া পাঠানো হয়।
            try { thumbBuf = await getButtonEngine().fetchThumbnailBuffer(video.thumbnail, { timeoutMs: 5000 }); } catch { thumbBuf = null; }
        }
        // v8.0 U14 — আসল থাম্বনেইলই adReply-তে যায়: আলাদা fetch না
        // মিললে কার্ডের HD thumb (cardThumb) — শুধু 75KB adReply-সীমার
        // ভেতরে থাকলে (বড় thumb পুরো adReply মেরে ফেলে, F2/B4)।
        // ব্র্যান্ড ব্যানার কখনো নয় — buildRichAdReply আর fallback দেয় না।
        if (!thumbBuf && Buffer.isBuffer(cardThumb) && cardThumb.length <= 75 * 1024) thumbBuf = cardThumb;
        const adBuilt = typeof getButtonEngine()?.buildRichAdReply === 'function'
            ? getButtonEngine().buildRichAdReply({
                title: (finalTitle || 'Audio Track').slice(0, 60),
                body: `${video.author} • ${video.timestamp} • ${brand.botName}`,
                sourceUrl: video.url,
                thumbnail: thumbBuf,
                renderLargerThumbnail: true
            })
            : null;
        const adContext = adBuilt?.externalAdReply ? { externalAdReply: adBuilt.externalAdReply } : null;

        // ডিস্ক-পাথ দিয়ে পাঠানো হয় — পুরো ফাইল RAM-এ পড়া হয় না।
        // v8.0 U10 — 428 send-retry: সেন্ড সকেট-বন্ধে মরলে ডিস্ক
        // থেকে একবার রিট্রাই (রি-ডাউনলোড নয়); সফল সেন্ডে id
        // ফেরে বলে ডাবল-সেন্ড হয় না।
        // v8.0 U16 A1.6 — send start/done লগ (PUBG-এর 112s নীরব
        // সেন্ড-গ্যাপের পর — সেন্ড-ধাপেও লাইন থাকতে হবে)।
        _phase = 'send';
        const _sendStartedAt = Date.now();
        console.log(`[PLAY] send start kind=${deliveryMode} sizeBytes=${audio.sizeBytes} provider=${audio.provider}`);
        sentMsg = null;
        if (deliveryMode === 'doc') {
            sentMsg = await sendPlayFileWithRetry(sock, chatId, {
                document: { url: sendPath },
                mimetype: sendMime,
                fileName: safeFile,
                caption: `✦ *${(finalTitle || 'Audio Track').slice(0, 70)}*\n⏱️ \`${video.timestamp}\`${audioSizeText ? ` | \`${audioSizeText}\`` : ''} • ${brand.botName}`,
                contextInfo: adContext
            }, { quoted: message }, { sendPath, kind: deliveryMode, provider: audio.provider });
        } else {
            sentMsg = await sendPlayFileWithRetry(sock, chatId, {
                audio: { url: sendPath },
                mimetype: sendMime,
                fileName: safeFile,
                ptt: deliveryMode === 'ptt',
                ...(pttSeconds ? { seconds: pttSeconds } : {}),
                contextInfo: adContext
            }, { quoted: message }, { sendPath, kind: deliveryMode, provider: audio.provider });
        }
        // Railway প্রমাণ (L1): সফল resolve + সফল send — দুটোরই লগ থাকে।
        // resolve ok-র পর send নীরবে হারালে (23:36 FormatAPI-ok) এখন
        // লগে দেখা যাবে send আদৌ হয়েছে কি না, কোন provider/size-এ।
        // v8.0 U14 — provider + bitrate লগে: ffprobe-মান (audio.bitrateKbps)
        // থাকলে সেটা, নইলে size/duration estimate (0 = জানা যায়নি)।
        const _bitrateKbps = Number(audio.bitrateKbps) > 0
            ? Math.round(Number(audio.bitrateKbps))
            : estimateBitrateKbps(audio.sizeBytes, parseDurationSec(video.timestamp));
        console.log(`[PLAY] Sent kind=${deliveryMode} provider=${audio.provider} sizeBytes=${audio.sizeBytes} bitrateKbps=${_bitrateKbps} cacheHit=${!!audio.cacheHit} adReply=${!!adContext} id=${sentMsg?.key?.id || ''}`);
        console.log(`[PLAY] send done ms=${Date.now() - _sendStartedAt}`);
        if (pttFallbackNote) {
            await sock.sendMessage(chatId, { text: pttFallbackNote }, { quoted: message }).catch(() => {});
        }
        if (pttFile?.cleanupFile) {
            try { await pttFile.cleanupFile(); } catch {}
        }

        sock.sendMessage(chatId, { react: { text: '✅', key: message.key } }).catch(() => {});
    } catch (error) {
        // v8.0 U16 A1.7c — abort-কারণ + ধাপ লগ: শুধু error.message নয় —
        // lease signal-এর reason-ও (কোন abort মেরেছে: stall/timeout/
        // queue — লগে দেখা যাবে)। _jobLease/_phase try-এর বাইরে hoist
        // করা (উপরে দেখো)।
        const _abortReason = _jobLease?.signal?.reason || (_jobSignal?.aborted ? 'aborted' : '');
        console.error('[PLAY] Failed:', error?.message || 'unknown', `phase=${_phase}`, _abortReason ? `leaseReason=${String(_abortReason)}` : '', `site=${callSite()}`);
        // v8.0 U16 A1.7a — DELIVER-FROM-CATCH: abort/cancel-এরর +
        // ডিস্কে সম্পূর্ণ ফাইল থাকলে ন্যূনতম ডেলিভারি (U15 guard শুধু
        // fetch ফেরার পর চলে — fetch/কার্ড/সেন্ডের মাঝে abort হলে
        // catch-ই শেষ সুযোগ)। ফাইল না থাকলে সৎ ব্যর্থতা (নিচে)।
        // লাইভ Banjaara কেস: JioSaavn OK-র 3ms পর 'canceled' — ফাইল
        // থাকলে সেটা পাঠানো হতো, ফেলে দেওয়া হতো না।
        if (!sentMsg && isAbortLikeError(error) && fileResult?.filePath && fileCompleteOnDisk(fileResult.filePath)) {
            console.log('[PLAY] delivering late (from catch)');
            try {
                const lateTitle = (fileResult.title || 'Audio Track').slice(0, 70);
                const lateFile = `${(fileResult.title || `${brand.botName}-Audio`).replace(/[^\p{L}\p{N}\s\-_()]/gu, '').trim().slice(0, 72) || `${brand.botName}-Audio`}.mp3`;
                const latePayload = deliveryMode === 'doc'
                    ? {
                        document: { url: fileResult.filePath },
                        mimetype: fileResult.mime || 'audio/mpeg',
                        fileName: lateFile,
                        caption: `✦ *${lateTitle}*\n🎧 MP3 ফাইল • ${brand.botName}`,
                        contextInfo: null,
                    }
                    : {
                        audio: { url: fileResult.filePath },
                        mimetype: fileResult.mime || 'audio/mpeg',
                        fileName: lateFile,
                        ptt: deliveryMode === 'ptt',
                        contextInfo: null,
                    };
                sentMsg = await sendPlayFileWithRetry(sock, chatId, latePayload, { quoted: message }, { sendPath: fileResult.filePath, kind: deliveryMode, provider: fileResult.provider });
                console.log(`[PLAY] Sent (late, from catch) kind=${deliveryMode} provider=${fileResult.provider} sizeBytes=${fileResult.sizeBytes} id=${sentMsg?.key?.id || ''}`);
                sock.sendMessage(chatId, { react: { text: '✅', key: message.key } }).catch(() => {});
                return;
            } catch (lateErr) {
                console.log(`[PLAY] late delivery failed: ${lateErr?.message || 'unknown'}`);
            }
        }
        sock.sendMessage(chatId, { react: { text: '❌', key: message.key } }).catch(() => {});
        // v8.0 U16 A5 (G6) — step-named size errors: সৎ বার্তা
        // (generic "ডাউনলোড করা যায়নি" নয়)। অডিও 16MB ক্যাপের
        // কারণে confirm টিয়ারে কখনো পৌঁছায় না — তাই এখানে শুধু
        // drift/cap পথ (card/resume অডিওতে প্রযোজ্য নয়)।
        if (error?.code === 'SIZE_DRIFT' || error?.code === 'SIZE_UNKNOWN_CAP') {
            const msg = error.code === 'SIZE_DRIFT'
                ? '⚠️ গান ডাউনলোডে সাইজ মিলছে না — সার্ভার ঘোষিত সাইজের চেয়ে অনেক বেশি পাঠাচ্ছে, তাই থামিয়ে দেওয়া হয়েছে। আবার চেষ্টা করো।'
                : '⚠️ গানের সাইজ জানা যায়নি, তাই 25MB-এর বেশি blind ডাউনলোড করা হয়নি।';
            if (tracker) {
                const _failed = await tracker.fail(msg);
                if (!_failed) await sock.sendMessage(chatId, { text: msg }, { quoted: message }).catch(() => {});
            } else await sock.sendMessage(chatId, { text: msg }, { quoted: message });
            return;
        }
        // v5.0 §2 — কাটা ব্র্যাকেট নয়: structured per-provider লাইন
        // (mediaResolve.formatResolveError) — লগ-লাইন আর ইউজার-বার্তা
        // একই error থেকে আসে; ইউজার-বার্তা আর 140-অক্ষরে slice হয় না।
        const _mr = getMediaResolve();
        const errText = _mr?.formatResolveError
            ? _mr.formatResolveError(error, {
                prefix: '❌ *গান ডাউনলোড করা যায়নি*',
                tip: `\`${p}pl search <গানের নাম>\` দিয়ে অন্য ভার্সন বেছে নিতে পারো।`,
            })
            : `❌ *গান ডাউনলোড করা যায়নি*\n• কারণ: ${String(error?.message || 'সার্ভার ব্যস্ত').slice(0, 140)}\n• টিপস: \`${p}pl search <গানের নাম>\` দিয়ে অন্য ভার্সন বেছে নিতে পারো।`;
        // v6.0 Unit 6 (§6) — ট্র্যাকার থাকলে এরর edit-in-place।
        // v8.0 U16 A1.7 — fail() already-done-এ false ফেরে (কার্ড-ধাপে
        // tracker.finish() হয়ে গেছে — সেন্ড তার পরে চলে): তখন সরাসরি
        // টেক্সট পাঠানো হয়, নইলে ইউজার শুধু ❌ রিঅ্যাকশন দেখে, কেন
        // ব্যর্থ হলো জানতে পারে না (live Banjaara-কেসে ঠিক এটাই হতো)।
        if (tracker) {
            const _failed = await tracker.fail(errText);
            if (!_failed) await sock.sendMessage(chatId, { text: errText }, { quoted: message }).catch(() => {});
        } else await sock.sendMessage(chatId, { text: errText }, { quoted: message });
    } finally {
        // v6.0 Unit 6 (§6) — ট্র্যাকারের স্ট্যাটাস মেসেজ সব পথে মোছা
        // হয় (fail() হয়ে গেলে done চিহ্ন থাকায় আর মোছে না)।
        if (tracker) { try { await tracker.finish(); } catch {} }
        if (_tookPlaySlot) {
            activePlayChats.delete(chatId);
            activeGlobalPlays = Math.max(0, activeGlobalPlays - 1);
        }
        // ফাইল-ফলাফলের temp ফাইল সবসময় মোছা হয় (সফল/ব্যর্থ — দুই ক্ষেত্রেই)।
        if (fileResult?.cleanupFile) {
            try { await fileResult.cleanupFile(); } catch {}
        }
    }
}

function clearPlayCaches() {
    const _mr = getMediaResolve();
    if (typeof _mr?.clearMediaResolveCaches === 'function') _mr.clearMediaResolveCaches();
    const now = Date.now();
    for (const [k, ts] of activePlayChats.entries()) {
        if ((now - ts) > CHAT_LOCK_TTL_MS) activePlayChats.delete(k);
    }
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('playCommand', clearPlayCaches);
}

playCommand.clearPlayCaches = clearPlayCaches;
// v8.0 U2 — test hooks (video.js precedent): stub mediaResolve /
// audioEngine in tests; production never sets these.
playCommand._setTestDeps = (d) => { testDeps = { ...testDeps, ...(d || {}) }; };
playCommand._clearTestDeps = () => { testDeps = {}; };
// Shared-resolver test hook (resolver only; the command handler is unchanged).
// Phase name lists come from lib/mediaResolve (single source of truth).
playCommand.resolveAudioDownload = resolveAudioDownload;
// v8.0 U10 — 428 send-retry helper, unit tests for the retry guards.
playCommand.sendPlayFileWithRetry = sendPlayFileWithRetry;
playCommand._playfix = {
    WAVE_PROVIDER_NAMES: mediaResolve?.WAVE_PROVIDER_NAMES || ['Samplecut', 'YtDlp'],
    TAIL_PROVIDER_NAMES: mediaResolve?.TAIL_PROVIDER_NAMES || [],
    DEMOTED_PROVIDER_NAMES: [],
    WAVE_TIMEOUT_MS: mediaResolve?.WAVE_TIMEOUT_MS || 30000,
    TAIL_TIMEOUT_MS: mediaResolve?.TAIL_TIMEOUT_MS || []
};
module.exports = playCommand;
