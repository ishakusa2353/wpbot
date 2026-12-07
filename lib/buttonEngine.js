/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Real-Banner Interactive UI, Multi-Theme & Live-Animator Engine
 * Fixed:
 *  - Settings Key Sync (bannerImagePath / fallbackBannerPath / bannerImageUrl / runtimeLabel)
 *  - Zero "AI" Word Leak in Verified Quote vCard (Human-First Identity)
 *  - Eliminated White-Box & Google Map Headers (Local -> URL -> Zero-Font Vector SVG Fallback Banner)
 *  - Added Missing additionalNodes to Carousel Relay + Timeout & In-Flight Deduplication Guards
 *  - Remote Thumbnail Timeout + Sharp JPEG Normalization (byte-size cap) + 5-Min LRU Upload Cache (256MB RAM Safe)
 *  - Full 6-Layer Unwrap in extractInteractiveCommand + Midnight h23 Fix + Button Validator
 * Upgraded:
 *  - Live Multi-Theme Renderer (cyber | minimal | royal) synced with .theme
 *  - Centralized Ban-Safe Live-Edit Progress Animator (createLiveAnimator)
 *  - Zero-White-Box Rich Ad Reply Helper (buildRichAdReply & getCachedThumbnail)
 * 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

// D4-6 (Final Directive §4, M-16(d)) — white-label card titles come
// from the tenant profile. NOTE: there is NO top-level require of
// ./tenantManager here on purpose — the require cycle
// tenantManager -> sessionManager -> buttonEngine -> tenantManager
// would hand this file the pre-exports (empty) object, because
// tenantManager reassigns module.exports at the end of its file.
// resolveCardHeaderTitle() requires it lazily at call time instead
// (when the module is fully loaded), the same pattern as
// getMayaCoreLazy() below.

// D4-6 — resolve the card-header title: when settings ui.whiteLabel is
// ON and this tenant has a displayTitle set, the tenant's title wins;
// otherwise the default brand title is used unchanged. The footer is
// NEVER touched here (it always keeps "Powered by PRIME MONIR").
function resolveCardHeaderTitle(defaultTitle, tenantId) {
    const fallback = String(defaultTitle || 'ISHAK AI');
    if (settings?.maya?.ui?.whiteLabel !== true) return fallback;
    try {
        // Lazy require (see the note above): at call time the module is
        // fully loaded, so getDisplayTitle is present.
        const tm = require('./tenantManager');
        const t = tm?.getDisplayTitle?.(tenantId);
        if (t) return String(t).slice(0, 40);
    } catch {}
    return fallback;
}

const sharp = (() => {
    try { return require('sharp'); } catch { return null; }
})();

// ITEM 6 — sharp availability for the boot log / diagnostics.
function isSharpAvailable() { return Boolean(sharp); }

const baileys = (() => {
    try { return require('@whiskeysockets/baileys'); } catch {
        try { return require('baileys'); } catch { return {}; }
    }
})();

const {
    generateWAMessageFromContent,
    prepareWAMessageMedia,
    proto
} = baileys;

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

// Stage 1 S9 — HMAC button-token + banner-scanner adapters (thin delegation;
// আসল লজিক lib/buttonToken.js / lib/bannerScanner.js-এ)। মডিউল না থাকলে
// wiring নীরবে no-op — বাটন/ব্যানার আগের মতোই প্লেইন পথে চলবে।
const buttonToken = (() => {
    try { return require('./buttonToken'); } catch { return null; }
})();
const bannerScanner = (() => {
    try { return require('./bannerScanner'); } catch { return null; }
})();

// D2-4 (§2, M-16(a)) — UID-স্কোপ রেজোলিউশন (guarded; অনুপস্থিত হলে null)।
const mayaUnwrap = (() => {
    try { return require('./mayaUnwrap'); } catch { return null; }
})();

const identityGraph = (() => {
    try { return require('./identityGraph'); } catch { return null; }
})();

// F2 (U2-Q1) — formatter-এর lazy handle: mayaFormatter pure string-builder,
// buttonEngine-কে require করে না — require-cycle নেই। অনুপস্থিত থাকলে
// buildRichAdReply null দেয়, quote plain হয় (কখনো throw নয়)।
const mayaFormatter = (() => {
    try { return require('./mayaFormatter'); } catch { return null; }
})();

// F2 (U2-Q1) — শুধু আসল message থেকে quote: formatter.realQuote()।
// quoted আসল message না হলে (অনুপস্থিত/অবৈধ/synthetic-চিহ্ন) null —
// PLAIN send, কখনো synthetic quote নয়। formatter অনুপস্থিত থাকলেও null।
function resolveRealQuote(quoted) {
    try {
        const fn = mayaFormatter?.realQuote;
        if (typeof fn === 'function') return fn(quoted);
    } catch {}
    return null;
}

function getMayaCoreLazy() {
    try {
        const p = require.resolve('./mayaCore');
        return require.cache[p]?.exports || null;
    } catch {
        return null;
    }
}

// ==================================================
// ১. মাল্টি-থিম ইঞ্জিন (cyber | minimal | royal) ও টাইপোগ্রাফি
// ==================================================
const READ_MORE = String.fromCharCode(8206).repeat(4001);

const SMALL_CAPS_MAP = Object.freeze({
    a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ',
    j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ',
    s: 'ꜱ', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ'
});

const UI_THEMES = Object.freeze({
    cyber: {
        name: 'cyber',
        topLeft: '╭─◈',
        side: '│',
        bot: '╰───────────────────◈',
        bullet: '✦',
        cmdBullet: '▸',
        accent: '⚡',
        barFull: '▰',
        barEmpty: '▱',
        spinners: ['⚡', '◈', '✦', '❖']
    },
    minimal: {
        name: 'minimal',
        topLeft: '┌──',
        side: '│',
        bot: '└───────────────────',
        bullet: '•',
        cmdBullet: '›',
        accent: '•',
        barFull: '█',
        barEmpty: '░',
        spinners: ['◐', '◓', '◑', '◒']
    },
    royal: {
        name: 'royal',
        topLeft: '╔═❖',
        side: '║',
        bot: '╚═══════════════════❖',
        bullet: '❖',
        cmdBullet: '➤',
        accent: '👑',
        barFull: '◆',
        barEmpty: '◇',
        spinners: ['👑', '❖', '✦', '✨']
    }
});

function getActiveTheme() {
    const key = String(global.__MAYA_UI_THEME__ || settings.maya?.ui?.theme || 'cyber').trim().toLowerCase();
    return UI_THEMES[key] || UI_THEMES.cyber;
}

function setActiveTheme(name = 'cyber') {
    const key = String(name || '').trim().toLowerCase();
    if (!UI_THEMES[key]) return false;
    global.__MAYA_UI_THEME__ = key;
    return true;
}

function toSmallCaps(input = '') {
    const str = String(input || '');
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        out += SMALL_CAPS_MAP[ch.toLowerCase()] || ch;
    }
    return out;
}

// Issue K — stylish Unicode for headings: Latin/digits -> Mathematical
// Bold Serif (𝐀-𝐙, 𝐚-𝐳, 𝟎-𝟗), which renders on WhatsApp mobile.
// Bengali, emoji and punctuation pass through unchanged (no such glyphs
// exist for them — never fake them).
function toBoldSerif(input = '') {
    const str = String(input || '');
    let out = '';
    for (const ch of str) {
        const code = ch.codePointAt(0);
        if (code >= 0x41 && code <= 0x5A) out += String.fromCodePoint(0x1D400 + (code - 0x41));
        else if (code >= 0x61 && code <= 0x7A) out += String.fromCodePoint(0x1D41A + (code - 0x61));
        else if (code >= 0x30 && code <= 0x39) out += String.fromCodePoint(0x1D7CE + (code - 0x30));
        else out += ch;
    }
    return out;
}

// ITEM 6 — escape WhatsApp markdown chars in DYNAMIC values (pushName,
// owner/bot names) so a `*`/`_`/backtick in a name cannot break a card.
// Applied to buildInfoFrame values only when the row opts in (escape: true),
// and by callers for raw rows — never to author-formatted rows, whose
// intentional *bold* / `code` must survive.
function escapeMarkdown(input = '') {
    return String(input ?? '').replace(/([\\*_`~])/g, '\\$1');
}

// ITEM 6 — soft width guard: truncate to maxChars visible code points,
// preferring a word boundary, with an ellipsis. WhatsApp uses a
// proportional font, so no box can ever truly align — this only stops
// unbounded 50–70-char lines from wrapping mid-card.
function truncateVisible(input = '', maxChars = 38) {
    const str = String(input ?? '');
    const chars = [...str];
    const max = Math.max(8, Math.floor(Number(maxChars) || 38));
    if (chars.length <= max) return str;
    let cut = chars.slice(0, Math.max(0, max - 1)).join('');
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > Math.floor(max * 0.6)) cut = cut.slice(0, lastSpace);
    return `${cut}…`;
}

// ITEM 6 — normalize misleading legacy header types to what they really do
// (any non-text/non-none type already rendered the banner image).
// Media v5.0 §2 — 'video' is now a REAL type: a playable video in the
// interactive-message media header (Baileys InteractiveMessage.Header
// carries a videoMessage field; rc14 proto accepts it).
function normalizeHeaderType(headerType = 'image') {
    const t = String(headerType || 'image').trim().toLowerCase();
    if (t === 'location' || t === 'loc' || t === 'map') return 'image';
    if (t === 'text' || t === 'none' || t === 'image' || t === 'video') return t;
    return 'image';
}

// ITEM 6 — shared event-loop lag helper (ping + alive): median of N
// setImmediate samples instead of a single noisy sample. N comes from
// settings.maya.ui.loopLagSamples (default 5).
async function measureEventLoopLagMs(samples = null) {
    const n = Math.max(1, Math.min(9, Math.round(Number(samples ?? getUiNum('loopLagSamples', 5)) || 5)));
    const vals = [];
    for (let i = 0; i < n; i++) {
        vals.push(await new Promise((resolve) => {
            const startNs = process.hrtime.bigint();
            setImmediate(() => resolve(Number(process.hrtime.bigint() - startNs) / 1e6));
        }));
    }
    vals.sort((a, b) => a - b);
    return Number(vals[Math.floor(vals.length / 2)].toFixed(2));
}

// ==================================================
// ২. Intl ঢাকা সময় (h23 ফিক্সড) ও টাইমআউট হেল্পার
// ==================================================
const DHAKA_TZ = settings.timezone || 'Asia/Dhaka';
const FMT_HOUR24 = new Intl.DateTimeFormat('en-US', { timeZone: DHAKA_TZ, hour: '2-digit', hourCycle: 'h23' });
const FMT_TIME12 = new Intl.DateTimeFormat('en-US', { timeZone: DHAKA_TZ, hour: 'numeric', minute: '2-digit', hour12: true });
const FMT_DATE = new Intl.DateTimeFormat('en-GB', { timeZone: DHAKA_TZ, day: '2-digit', month: '2-digit', year: 'numeric' });

function withTimeout(promise, ms = 10000, label = 'button_engine_timeout') {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

// ==================================================
// ৩. জিরো-হোয়াইট-বক্স ব্যানার, লোগো ও মাইক্রো-থাম্বনেইল পাইপলাইন
// ==================================================
const assetCache = {
    bannerBuf: null,
    logoBuf: null,
    thumbBuf: null,
    sourceLabel: 'none',
    prepared: false,
    preparingPromise: null
};

const uploadedHeaderCache = new Map(); // cacheKey -> { imageMessage, ts, ttlMs }
const uploadInFlight = new Map();      // cacheKey -> Promise<imageMessage|null>

const DEFAULT_UPLOAD_TTL_MS = 25 * 60 * 1000;
const CUSTOM_UPLOAD_TTL_MS = 5 * 60 * 1000;
const MAX_UPLOAD_CACHE = 10;
const MAX_REMOTE_IMAGE_BYTES = 2 * 1024 * 1024;
const REMOTE_FETCH_TIMEOUT_MS = 6500;
const UPLOAD_TIMEOUT_MS = 10500;
const RELAY_TIMEOUT_MS = 12000;

// ITEM 6 — UI guards, all settings-driven (settings.maya.ui), never literals.
function getUiNum(key, fallback) {
    const v = Number(settings.maya?.ui?.[key]);
    return Number.isFinite(v) && v > 0 ? v : fallback;
}
const MAX_BANNER_JPEG_BYTES = getUiNum('maxBannerJpegKb', 120) * 1024;
const HEADER_IMAGE_ATTEMPTS = Math.max(1, Math.min(3, Math.round(getUiNum('headerImageAttempts', 2))));
const MAX_CARD_ROW_CHARS = getUiNum('maxCardRowChars', 38);
const MAX_MENU_DESC_CHARS = getUiNum('maxMenuDescChars', 26);

const engineStats = {
    relayOk: 0,
    relayFallback: 0,
    carouselOk: 0,
    uploadCacheHits: 0,
    uploadFresh: 0,
    uploadErrors: 0
};

function findExistingAssetPath(candidates = []) {
    for (const rel of candidates) {
        if (!rel || typeof rel !== 'string') continue;
        const clean = rel.trim();
        if (!clean || /^https?:\/\//i.test(clean)) continue;
        const full = path.isAbsolute(clean) ? clean : path.join(process.cwd(), clean);
        try {
            // FIX 5.1 — size alone is not proof: a 500-byte HTML error page
            // passes `size > 200`. Only a magic-valid image is a candidate.
            if (fs.existsSync(full) && fs.statSync(full).isFile() && fs.statSync(full).size > 200
                && isValidImageBuffer(fs.readFileSync(full))) {
                return full;
            }
        } catch {}
    }
    return '';
}

async function fetchRemoteImageSafe(url = '', timeoutMs = REMOTE_FETCH_TIMEOUT_MS) {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (timer.unref) timer.unref();
    try {
        const res = await fetch(url, {
            method: 'GET',
            headers: { Accept: 'image/*' },
            signal: ctrl.signal
        });
        if (!res.ok) return null;
        const ct = String(res.headers.get('content-type') || '').toLowerCase();
        if (ct && !ct.includes('image/') && !ct.includes('octet-stream')) return null;
        const len = Number(res.headers.get('content-length') || 0);
        if (len > MAX_REMOTE_IMAGE_BYTES) return null;

        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length || buf.length < 200 || buf.length > MAX_REMOTE_IMAGE_BYTES) return null;
        // FIX 5.1 — `octet-stream` passes any bytes; reject non-images here.
        if (!isValidImageBuffer(buf)) return null;
        return buf;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function compressBufferToJpeg(rawBuf, { width = 760, height = 400, quality = 78 } = {}) {
    if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 200) return null;
    // FIX 5.1 — never hand a corrupt buffer to sharp: its catch used to
    // return the raw bytes as a "JPEG". Magic-invalid input is rejected here.
    if (!isValidImageBuffer(rawBuf)) return null;
    try {
        if (sharp) {
            // ITEM 6 — byte-size cap (settings.maya.ui.maxBannerJpegKb, default
            // 120KB): step the quality down until the output fits the cap.
            // This makes the "Sharp normalization" header comment true.
            const encode = (q) => sharp(rawBuf, { failOn: 'none' })
                .rotate()
                .resize(width, height, { fit: 'cover', position: 'centre', withoutEnlargement: true })
                .jpeg({ quality: q, mozjpeg: true })
                .toBuffer();
            let q = quality;
            let out = await encode(q);
            while (out.length > MAX_BANNER_JPEG_BYTES && q > 30) {
                q = Math.max(30, q - 15);
                out = await encode(q);
            }
            // FIX 5.1 — hard cap enforcement: q=30 can still overshoot the
            // cap; an oversize output is rejected, never sent raw.
            if (out.length > MAX_BANNER_JPEG_BYTES) return null;
            return out;
        }
        // FIX 5.1 — sharp missing: raw passthrough ONLY for a magic-valid
        // buffer that already fits the cap, else null (never an oversize
        // or corrupt raw buffer).
        return rawBuf.length <= MAX_BANNER_JPEG_BYTES ? rawBuf : null;
    } catch {
        // FIX 5.1 — sharp decode failure: never return the raw buffer.
        return null;
    }
}

// G3 — নেটিভ-রেজোলিউশন JPEG এনকোড (রিসাইজ নয়): 1080×540 ব্যানার
// PNG→JPEG q~85 করে ≤90KB-তে আনতে পারলে ডেলিভারিতে 1080×540-ই থাকে —
// 720×400-এ নামানোর দরকার পড়ে না। ≤90KB না হলে null (কলার তখন
// পুরনো 720×400 q76 পথে যায়)। RAM বাড়ে না — একটাই transient বাফার।
async function encodeBufferToJpegNative(rawBuf, quality = 85) {
    if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 200) return null;
    if (!isValidImageBuffer(rawBuf)) return null;
    if (!sharp) return null;
    try {
        const out = await sharp(rawBuf, { failOn: 'none' })
            .rotate()
            .jpeg({ quality, mozjpeg: true })
            .toBuffer();
        if (!out || !isValidImageBuffer(out)) return null;
        if (out.length > MAX_BANNER_JPEG_BYTES) return null;
        return out;
    } catch {
        return null;
    }
}

/**
 * লোকাল ব্যানার ও রিমোট URL দুটোই না থাকলে জিরো-ফন্ট ডার্ক-সাইবারপাঙ্ক জ্যামিতিক ভেক্টর ব্যানার তৈরি করে,
 * যাতে হোয়াটসঅ্যাপে কোনোদিন সাদা খালি বক্স বা গুগল ম্যাপ না দেখায়।
 */
async function buildVectorFallbackBanner({ width = 760, height = 400 } = {}) {
    if (!sharp) return null;
    try {
        const svg = `
        <svg width="${width}" height="${height}" viewBox="0 0 760 400" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#070B18"/>
              <stop offset="50%" stop-color="#0F172A"/>
              <stop offset="100%" stop-color="#1E1038"/>
            </linearGradient>
            <linearGradient id="neon" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#00F5FF"/>
              <stop offset="50%" stop-color="#7C3AED"/>
              <stop offset="100%" stop-color="#EC4899"/>
            </linearGradient>
          </defs>
          <rect width="760" height="400" fill="url(#bg)"/>
          <g stroke="#00F5FF" stroke-opacity="0.12" stroke-width="1">
            <line x1="0" y1="80" x2="760" y2="80"/>
            <line x1="0" y1="160" x2="760" y2="160"/>
            <line x1="0" y1="240" x2="760" y2="240"/>
            <line x1="0" y1="320" x2="760" y2="320"/>
            <line x1="152" y1="0" x2="152" y2="400"/>
            <line x1="304" y1="0" x2="304" y2="400"/>
            <line x1="456" y1="0" x2="456" y2="400"/>
            <line x1="608" y1="0" x2="608" y2="400"/>
          </g>
          <rect x="24" y="24" width="712" height="352" rx="22" fill="none" stroke="url(#neon)" stroke-width="3" stroke-opacity="0.85"/>
          <polygon points="380,68 466,200 380,332 294,200" fill="#0B1226" stroke="url(#neon)" stroke-width="4"/>
          <polygon points="380,104 438,200 380,296 322,200" fill="none" stroke="#00F5FF" stroke-opacity="0.45" stroke-width="2"/>
          <path d="M392,126 L346,206 L380,206 L368,274 L414,194 L380,194 Z" fill="url(#neon)"/>
          <rect x="110" y="196" width="145" height="8" rx="4" fill="url(#neon)" opacity="0.7"/>
          <rect x="505" y="196" width="145" height="8" rx="4" fill="url(#neon)" opacity="0.7"/>
        </svg>`;
        return await sharp(Buffer.from(svg))
            .jpeg({ quality: 80, mozjpeg: true })
            .toBuffer();
    } catch {
        return null;
    }
}

async function ensureBrandAssetsReady(forceReload = false) {
    if (assetCache.prepared && !forceReload) return assetCache;
    if (assetCache.preparingPromise) return assetCache.preparingPromise;

    assetCache.preparingPromise = (async () => {
        const bannerPath = findExistingAssetPath([
            settings.bannerImagePath,
            // S9 — পুরো assets/ স্ক্যান (bannerScanner adapter): যেকোনো বৈধ
            // ইমেজ hardcoded নামের আগে; explicit settings পাথ সবার আগে।
            bannerScanner?.scanAssetsDirForBanner?.(),
            'assets/banner.png',
            settings.fallbackBannerPath,
            'assets/banner.jpg',
            'assets/bot_image.jpg'
        ]);

        const logoPath = findExistingAssetPath([
            'assets/bot_image.jpg',
            'assets/logo.png',
            'assets/logo.jpg',
            bannerPath
        ]);

        let rawBanner = null;
        if (bannerPath) {
            try { rawBanner = fs.readFileSync(bannerPath); assetCache.sourceLabel = path.basename(bannerPath); } catch {}
        }
        // FIX 5.2 — a file that passed the size+magic gate in
        // findExistingAssetPath is re-checked after the read (TOCTOU-safe);
        // an invalid buffer must not reach the compressor.
        if (rawBanner && !isValidImageBuffer(rawBanner)) { rawBanner = null; assetCache.sourceLabel = 'none'; }
        if (!rawBanner && settings.bannerImageUrl) {
            rawBanner = await fetchRemoteImageSafe(settings.bannerImageUrl);
            if (rawBanner) assetCache.sourceLabel = 'remote_banner';
        }

        if (rawBanner) {
            assetCache.bannerBuf = await compressBufferToJpeg(rawBanner, { width: 760, height: 400, quality: 78 });
            assetCache.thumbBuf = await compressBufferToJpeg(rawBanner, { width: 280, height: 148, quality: 72 });
        }

        if (!assetCache.bannerBuf) {
            assetCache.bannerBuf = await buildVectorFallbackBanner({ width: 760, height: 400 });
            if (assetCache.bannerBuf) {
                assetCache.sourceLabel = 'vector_fallback';
                assetCache.thumbBuf = await compressBufferToJpeg(assetCache.bannerBuf, { width: 280, height: 148, quality: 72 });
            }
        }

        if (logoPath && logoPath !== bannerPath) {
            try {
                const rawLogo = fs.readFileSync(logoPath);
                // FIX 5.2 — magic gate for the logo, same as the banner:
                // an invalid logo falls through to the banner fallback below.
                if (isValidImageBuffer(rawLogo)) {
                    assetCache.logoBuf = await compressBufferToJpeg(rawLogo, { width: 320, height: 320, quality: 78 });
                }
            } catch {}
        }
        if (!assetCache.logoBuf) assetCache.logoBuf = assetCache.bannerBuf;
        if (!assetCache.thumbBuf && assetCache.logoBuf) {
            assetCache.thumbBuf = await compressBufferToJpeg(assetCache.logoBuf, { width: 280, height: 148, quality: 72 });
        }

        assetCache.prepared = true;
        return assetCache;
    })().finally(() => {
        assetCache.preparingPromise = null;
    });

    return assetCache.preparingPromise;
}

setTimeout(() => { ensureBrandAssetsReady().catch(() => {}); }, 600).unref();

function getCachedBanner() {
    return assetCache.bannerBuf || assetCache.logoBuf || null;
}

function getCachedLogo() {
    return assetCache.logoBuf || assetCache.bannerBuf || null;
}

function getCachedThumbnail() {
    return assetCache.thumbBuf || assetCache.logoBuf || assetCache.bannerBuf || null;
}

function clearButtonCaches() {
    uploadedHeaderCache.clear();
    uploadInFlight.clear();
    // FIX 5.2 — also drop the prepared banner/logo/thumb buffers, so a
    // freshly supplied real banner is picked up without a restart (the
    // next ensureBrandAssetsReady() re-runs the pipeline from disk).
    assetCache.bannerBuf = assetCache.logoBuf = assetCache.thumbBuf = null;
    assetCache.prepared = false;
    assetCache.sourceLabel = 'none';
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('buttonEngine', clearButtonCaches);
}

// ==================================================
// ৪. সময়, আপটাইম, RAM গেজ ও থিমড ফ্রেম বিল্ডার
// ==================================================
function getDhakaTimeInfo() {
    const now = new Date();
    const hour = (Number(FMT_HOUR24.format(now)) || 0) % 24;
    const time = FMT_TIME12.format(now);
    const date = FMT_DATE.format(now);

    let greeting = 'GOOD NIGHT';
    let greetEmoji = '🌙';
    if (hour >= 5 && hour < 12) { greeting = 'GOOD MORNING'; greetEmoji = '🌅'; }
    else if (hour >= 12 && hour < 16) { greeting = 'GOOD NOON'; greetEmoji = '☀️'; }
    else if (hour >= 16 && hour < 18) { greeting = 'GOOD AFTERNOON'; greetEmoji = '🌤️'; }
    else if (hour >= 18 && hour < 21) { greeting = 'GOOD EVENING'; greetEmoji = '🌆'; }

    return { hour, time, date, greeting, greetEmoji, formatted: `${time} • ${date}` };
}

function formatUptime(secInput = null) {
    const total = Math.max(0, Math.floor(secInput !== null ? Number(secInput) : process.uptime()));
    const d = Math.floor(total / 86400);
    const h = Math.floor((total % 86400) / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const parts = [];
    if (d) parts.push(`${d}d`);
    if (h) parts.push(`${h}h`);
    if (m) parts.push(`${m}m`);
    parts.push(`${s}s`);
    return parts.join(' ');
}

function buildProgressBar(value = 0, max = 100, blocks = 10) {
    const th = getActiveTheme();
    const pct = Math.min(100, Math.max(0, Math.round((Number(value) / Math.max(1, Number(max))) * 100)));
    const filled = Math.min(blocks, Math.max(0, Math.round((pct / 100) * blocks)));
    return `[${th.barFull.repeat(filled)}${th.barEmpty.repeat(blocks - filled)}] ${pct}%`;
}

function getRamUsageText() {
    try {
        if (typeof systemOptimizer?.getMemorySnapshot === 'function') {
            const snap = systemOptimizer.getMemorySnapshot();
            return `${snap.rssMb}/${snap.containerLimitMb} MB (${snap.usagePct}%)`;
        }
    } catch {}
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const limitMb = Number(settings.maya?.optimizer?.ramHardLimitMb) || 256;
    const pct = Math.min(100, Math.round((rssMb / limitMb) * 100));
    return `${rssMb}/${limitMb} MB (${pct}%)`;
}

function getRuntimeLabel() {
    return settings.maya?.ui?.runtimeLabel || settings.maya?.ui?.hostLabel || 'PRIME CLOUD';
}

function buildInfoFrame(title = 'ISHAK AI', rows = [], opts = {}) {
    // D4-6 — white-label: opts.tenantId দিলে সেই tenant-এর displayTitle
    // (whiteLabel ON থাকলে) হেডারে যায়; না দিলে আগের আচরণই থাকে।
    const resolvedTitle = resolveCardHeaderTitle(title, opts?.tenantId);
    const th = getActiveTheme();
    const headerText = toSmallCaps(String(resolvedTitle || 'ISHAK AI').trim());
    const lines = [`${th.topLeft} ${th.accent} *${headerText}*`];

    for (const row of Array.isArray(rows) ? rows : []) {
        if (!row) continue;
        if (typeof row === 'string') { lines.push(`${th.side} ${row}`); continue; }
        if (row.raw) { lines.push(`${th.side} ${row.raw}`); continue; }
        const icon = row.icon ? `${row.icon} ` : `${th.bullet} `;
        const label = row.label ? `*${toSmallCaps(row.label)}:* ` : '';
        const val = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        // ITEM 6 — soft width guard on values + opt-in markdown escaping for
        // dynamic values (row.escape). Author-formatted values keep working.
        const shown = truncateVisible(row.escape ? escapeMarkdown(val) : val, MAX_CARD_ROW_CHARS);
        lines.push(`${th.side} ${icon}${label}${shown}`);
    }

    lines.push(th.bot);
    return lines.join('\n');
}

// Issue B — defense in depth: a description is FAKE when it is empty,
// equals its own command name (bare or dotted), or was fabricated as
// 'কমান্ড: <name>'. Fake descs render as a bare `.cmd` — never as
// '• .x — কমান্ড: x'. Shared by buildCommandSection + buildPremiumMenuSection.
function isFakeDesc(desc, cmd) {
    const d = String(desc || '').trim();
    if (!d) return true;
    if (/^কমান্ড:/.test(d)) return true;
    const bare = String(cmd || '').trim().replace(/^\./, '').split(/\s+/)[0] || '';
    if (bare && (d === bare || d === '.' + bare)) return true;
    return false;
}

// v5.0 — menu-text sanitizer: zero-backtick luxury typography. Backticks
// are STRIPPED outright (escaping would still leave a raw ` in the
// output); the other WhatsApp markdown chars are escaped — including `_`,
// because descs render inside an _italic_ span. The `*NN*` number badge
// is added by renderMenuRows OUTSIDE this sanitizer.
function sanitizeMenuText(input = '') {
    return escapeMarkdown(String(input ?? '').replace(/`/g, '')).replace(/_/g, '\\_');
}

// v5.0 — desc cap WITHOUT '…' truncation: cut at a word boundary at
// MAX_MENU_DESC_CHARS and stop (no ellipsis marker). Curated descs are
// all ≤26 already, so this is only a safety net for future entries.
function capMenuDescNoEllipsis(desc) {
    const str = String(desc || '');
    const chars = [...str];
    if (chars.length <= MAX_MENU_DESC_CHARS) return str;
    let cut = chars.slice(0, MAX_MENU_DESC_CHARS).join('');
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > Math.floor(MAX_MENU_DESC_CHARS * 0.6)) cut = cut.slice(0, lastSpace);
    return cut;
}

// Issue B + C — shared menu-row renderer: one place that numbers rows,
// drops fake descs, and maps each row to its trigger (first token, args
// dropped). `rowPrefix` is the theme side-border for legacy sections, ''
// for premium (divider) sections. Returns { lines, nextIndex, numbered }.
// `idx++` lives INSIDE the rendering branches only — null-skipped items
// must not eat numbers (issue C).
// v5.0 — zero-backtick format: the number token is a bold badge `*NN*`
// (no backticks anywhere in the menu), the command renders bare
// (`.cmd`, no backtick span), cmd/desc are sanitized at render time.
function renderMenuRows(commands, startIndex, prefix, rowPrefix = '') {
    const p = prefix || settings.prefix || '.';
    let idx = Number(startIndex) || 1;
    const lines = [];
    const numbered = [];
    for (const item of Array.isArray(commands) ? commands : []) {
        if (!item) continue;
        // Issue C — the SAME token in both branches: `*01*` (no trailing dot).
        const n = String(idx).padStart(2, '0');
        if (typeof item === 'string') {
            lines.push(`${rowPrefix}*${n}* ${p}${sanitizeMenuText(item)}`);
            numbered.push({ n: idx, cmd: String(item).trim() });
            idx++;
        } else if (item.cmd) {
            // ITEM 6 — menu rows stay short: descriptions are capped
            // (settings.maya.ui.maxMenuDescChars, default 26 chars).
            // Issue B — fake desc (empty / own name / 'কমান্ড: x') renders bare.
            const rawDesc = item.desc ? capMenuDescNoEllipsis(item.desc) : '';
            const desc = isFakeDesc(rawDesc, item.cmd) ? '' : ` — _${sanitizeMenuText(rawDesc)}_`;
            lines.push(`${rowPrefix}*${n}* ${getActiveTheme().cmdBullet} ${p}${sanitizeMenuText(item.cmd)}${desc}`);
            numbered.push({ n: idx, cmd: String(item.cmd).trim().split(/\s+/)[0].replace(/^\./, '') });
            idx++;
        }
    }
    return { lines, nextIndex: idx, numbered };
}

function buildCommandSection(title = 'COMMANDS', commands = [], startIndex = 1, prefix = '.') {
    const th = getActiveTheme();
    const lines = [`${th.topLeft} *${toSmallCaps(title)}*`];
    const built = renderMenuRows(commands, startIndex, prefix, `${th.side} `);
    lines.push(...built.lines);
    lines.push(th.bot);
    return { text: lines.join('\n'), nextIndex: built.nextIndex, numbered: built.numbered };
}

// Issue K — premium menu section: divider-boxed in the SAME ━ language
// as the formatter card header, so a menu message carries ONE divider
// language (issue G). Bold-serif Latin heading, numbered rows (issue C),
// real Bengali descs (issue B). Same {text, nextIndex, numbered} shape
// as buildCommandSection — the caller picks one by formatterEnabled().
// v5.0 — menu sections use an 18-char divider (≤18-char rule; the global
// divider() default stays 24), and an optional subtitle line
// (`_subtitle • Nটি_`) under the title carries the live count badge.
function buildPremiumMenuSection(title = 'COMMANDS', commands = [], startIndex = 1, prefix = '.', subtitle = '') {
    const div = (typeof mayaFormatter?.divider === 'function') ? mayaFormatter.divider(18) : '━'.repeat(18);
    const sub = String(subtitle || '').trim();
    const lines = sub
        ? [div, `*${toBoldSerif(String(title || 'COMMANDS').trim())}*`, `_${sanitizeMenuText(sub)}_`, div]
        : [div, `*${toBoldSerif(String(title || 'COMMANDS').trim())}*`, div];
    const built = renderMenuRows(commands, startIndex, prefix, '');
    lines.push(...built.lines);
    lines.push(div);
    return { text: lines.join('\n'), nextIndex: built.nextIndex, numbered: built.numbered };
}

// F2 (U2-Q1, Prime-অনুমোদিত) — getVerifiedQuote REMOVED: synthetic quote
// (0@s.whatsapp.net / status@broadcast দিয়ে বানানো vCard-quote) আর কোথাও
// নেই। quote শুধু আসল message থেকে — formatter.realQuote() (উপরে
// resolveRealQuote); আসল message না থাকলে PLAIN send, কখনো synthetic নয়।
// পুরোনো 24টি useVerifiedQuote সাইট এখন এই ফাইলের ভেতর দিয়ে যায়:
// sendInteractiveCard/sendCarouselCard-এ caller-এর `quoted` থেকেই
// realQuote() হয় — caller-ফাইল ছোঁয়া হয়নি।

// ITEM 6 — shared image magic-byte check (viewOnceVault.isValidMediaHeader);
// falls back to the >200-byte guard when that module is unavailable.
function isValidImageBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 3) return false;
    try {
        const vov = require('./viewOnceVault');
        if (typeof vov?.isValidMediaHeader === 'function') return vov.isValidMediaHeader(buf, 'image');
    } catch {}
    return buf.length >= 200;
}

// FIX 5.10 — lazy Markdown balancer. balanceWhatsAppMarkdown is defined
// and exported by lib/textSanitizer.js (another owner); it is NOT copied
// here. The require is lazy, inside this helper, so (a) no require cycle
// can form — textSanitizer never requires buttonEngine — and (b) the bot
// still boots and sends if the sanitizer module is unavailable: the text
// is then sent as-is, never dropped.
function balanceWhatsAppMarkdownSafe(text) {
    const str = String(text ?? '');
    try {
        const ts = require('./textSanitizer');
        const fn = ts?.balanceWhatsAppMarkdown;
        if (typeof fn === 'function') return fn(str);
    } catch {}
    return str;
}

/**
 * F2 — canonical externalAdReply (plan §3.2, U2-Q4/U2-Q5): একটাই পথ —
 * formatter.adReply()। পুরোনো নিজস্ব বিল্ডার সরানো হয়েছে; এই ফাংশন এখন
 * শুধু thin wrapper — দ্বিতীয় কোনো বিল্ডার এই ফাইলে নেই।
 *   - title ≤65 / body ≤85 (formatter কাটে), sourceUrl শুধু https +
 *     allowlist (বাইরে হলে null), thumbnail Buffer + magic-valid + ≤75KB,
 *     thumbnailUrl নিষিদ্ধ (string thumbnail আর URL হিসেবে পাঠানো হয় না —
 *     বাদ যায়), renderLargerThumbnail formatter-এর সিদ্ধান্তে সবসময় false।
 *   - formatter null ফেরত দিলে (allowlist-বাইরে / শিরোনাম-বডি খালি /
 *     caller-এর explicit thumbnail অবৈধ) null — কখনো আংশিক/অবৈধ adReply নয়।
 *   - ambient cached thumbnail শুধু magic-valid + ≤75KB হলে দেওয়া হয়;
 *     অবৈধ/বড় cache-thumbnail বাদ যায় (thumbnail ছাড়াই adReply হবে) —
 *     cache-এর জন্য পুরো adReply মারা যাবে না।
 *   - F3 (U2-Q5): formatter-এর fallbackText-ও ফেরত দেওয়া হয় —
 *     { externalAdReply, fallbackText }। caller চাইলে caption/text-এ
 *     ব্যবহার করতে পারে; না করলে আগের আচরণই থাকে (তথ্য হারায় না —
 *     fallbackText শুধু title + body-র plain-রূপ)। একমাত্র caller
 *     commands/play.js fallbackText ব্যবহার করে না (caption-এ শিরোনাম
 *     আগেই আছে) — শুধু externalAdReply-টুকু contextInfo-তে নেয়।
 * একমাত্র caller commands/play.js:583 — সেখানে video.url YouTube
 * watch-URL (allowlist-বাইরে) বলে বাস্তবে null আসে; contextInfo: null হয়,
 * মেসেজ/ক্যাপশন থাকে (রিপোর্টে আচরণ-পরিবর্তন হিসেবে নোট করা)।
 */
function buildRichAdReply({ title = '', body = '', sourceUrl = '', thumbnail = null, renderLargerThumbnail = true } = {}) {
    try {
        const fn = mayaFormatter?.adReply;
        if (typeof fn !== 'function') return null;
        // renderLargerThumbnail ইচ্ছাকৃতভাবে উপেক্ষিত: canonical পথে
        // formatter সবসময় false সেট করে (F0-সিদ্ধান্ত)।
        void renderLargerThumbnail;
        const live = getMayaCoreLazy()?.getLiveIdentity?.() || {};
        const botName = live.botName || settings.botName || 'Ishak Ai';
        const asstName = live.assistantName || settings.assistantName || 'Ishak Ai';
        // thumbnail: শুধু Buffer; string URL (আগের thumbnailUrl-পথ) বাদ।
        // v8.0 U14 — brand-banner fallback তুলে দেওয়া হলো (প্রাইমের সিদ্ধান্ত:
        // আসল থাম্বনেইল): আসল thumbnail না থাকলে adReply thumbnail ছাড়াই
        // যায় — মায়া-ব্যানার আর কখনো music adReply-র thumbnail হয় না।
        // getCachedThumbnail() অন্য caller-এর (mayaCore boot/service card)
        // জন্য আগের মতোই আছে — শুধু এই পথে আর ব্যবহার হয় না।
        let thumb = Buffer.isBuffer(thumbnail) ? thumbnail : null;
        const out = fn({
            title: title || `${botName}`,
            body: body || `${getDhakaTimeInfo().formatted} • Online`,
            sourceUrl,
            thumbnail: thumb || undefined
        });
        if (!out) return null;
        // F3 — fallbackText-ও ফেরত (U2-Q5): caller চাইলে ব্যবহার করবে।
        return { externalAdReply: out.contextInfo.externalAdReply, fallbackText: out.fallbackText };
    } catch {
        return null;
    }
}

// ==================================================
// ৫. সেন্ট্রালাইজড ব্যান-সেফ লাইভ-এডিট অ্যানিমেটর (.play / .video / .dl / .imagine)
// ==================================================
async function createLiveAnimator(sock, chatId, {
    title = 'PROCESSING',
    initialStatus = 'শুরু হচ্ছে...',
    quoted = undefined,
    intervalMs = null
} = {}) {
    const th = getActiveTheme();
    const canEdit = settings.maya?.ui?.enableLiveEdit !== false;
    const safeIntervalMs = Math.max(700, Number(intervalMs || settings.maya?.ui?.liveEditIntervalMs) || 850);
    let spinIdx = 0;

    const render = (pct, statusText) => {
        const spin = th.spinners[spinIdx++ % th.spinners.length];
        const bar = buildProgressBar(pct, 100, 10);
        // FIX 5.10 — balance the composed animator frame just before it is
        // sent/edited, so an unclosed marker in a status line cannot leak
        // formatting into the rest of the message.
        return balanceWhatsAppMarkdownSafe([
            `${th.topLeft} ${spin} *${toSmallCaps(title)}*`,
            `${th.side} ${th.bullet} স্ট্যাটাস: _${String(statusText || '').slice(0, 75)}_`,
            `${th.side} ${th.bullet} প্রোগ্রেস: \`${bar}\``,
            th.bot
        ].join('\n'));
    };

    const sentMsg = await sock.sendMessage(
        chatId,
        { text: render(10, initialStatus) },
        quoted ? { quoted } : {}
    ).catch(() => null);

    let timer = null;
    let stopped = false;
    let editing = false;

    const editSafe = async (text) => {
        if (!sentMsg?.key || !canEdit || editing) return;
        editing = true;
        try {
            await withTimeout(
                sock.sendMessage(chatId, { text, edit: sentMsg.key }),
                5000,
                'edit_timeout'
            );
        } catch {} finally {
            editing = false;
        }
    };

    return {
        message: sentMsg,
        key: sentMsg?.key || null,

        startAuto(stages = []) {
            if (!sentMsg?.key || !canEdit || timer) return;
            const list = Array.isArray(stages) && stages.length ? stages : [
                [25, 'সোর্স যাচাই হচ্ছে...'],
                [50, 'ডেটা সংগ্রহ হচ্ছে...'],
                [75, 'ফাইল প্রস্তুত হচ্ছে...'],
                [92, 'পাঠানোর জন্য তৈরি হচ্ছে...']
            ];
            let idx = 0;
            timer = setInterval(() => {
                if (stopped || idx >= list.length) {
                    clearInterval(timer);
                    timer = null;
                    return;
                }
                const [pct, msg] = list[idx++];
                editSafe(render(pct, msg));
            }, safeIntervalMs);
            if (timer.unref) timer.unref();
        },

        async update(pct, statusText) {
            if (stopped) return;
            await editSafe(render(pct, statusText));
        },

        stop() {
            stopped = true;
            if (timer) { clearInterval(timer); timer = null; }
        },

        async finish(doneText = 'সম্পন্ন!', { deleteAfterMs = 700 } = {}) {
            stopped = true;
            if (timer) { clearInterval(timer); timer = null; }
            await editSafe(render(100, doneText));
            if (deleteAfterMs > 0 && sentMsg?.key) {
                setTimeout(() => {
                    sock.sendMessage(chatId, { delete: sentMsg.key }).catch(() => {});
                }, deleteAfterMs).unref();
            }
        },

        async fail(errorText = '❌ কাজটি সম্পন্ন করা যায়নি।') {
            stopped = true;
            if (timer) { clearInterval(timer); timer = null; }
            if (sentMsg?.key && canEdit) {
                await editSafe(String(errorText));
            } else {
                await sock.sendMessage(chatId, { text: String(errorText) }, quoted ? { quoted } : {}).catch(() => {});
            }
        }
    };
}

// ==================================================
// ৬. ইন্টারঅ্যাক্টিভ বাটন ভ্যালিডেটর, ব্যানার আপলোডার ও ক্যারোসেল
// ==================================================
const INTERACTIVE_ADDITIONAL_NODES = Object.freeze([
    {
        tag: 'biz',
        attrs: {},
        content: [
            {
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { name: 'mixed', v: '9' } }]
            }
        ]
    }
]);

function normalizeNativeButtons(buttons = [], sock = null) {
    // S9 — এই sock-এর নিজস্ব বট-নম্বর secure টোকেনকে এই সেশনে বাঁধে
    // (cross-session replay ফিক্স); sock না দিলে টোকেন আন-স্কোপড থাকে।
    const tenantId = String(sock?.user?.id || sock?.authState?.creds?.me?.id || '').replace(/\D/g, '') || '';
    const out = [];
    for (const btn of Array.isArray(buttons) ? buttons : []) {
        if (out.length >= 6) break;
        if (!btn || typeof btn !== 'object') continue;
        const type = String(btn.type || 'quick_reply').toLowerCase();
        const displayText = String(btn.text || btn.label || 'ACTION').trim().slice(0, 40);
        if (!displayText) continue;

        if (type === 'single_select' && Array.isArray(btn.sections) && btn.sections.length) {
            out.push({
                name: 'single_select',
                buttonParamsJson: JSON.stringify({ title: displayText, sections: btn.sections })
            });
        } else if (type === 'cta_url' && btn.url && /^https?:\/\//i.test(String(btn.url).trim())) {
            const cleanUrl = String(btn.url).trim();
            out.push({
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({
                    display_text: displayText,
                    url: cleanUrl,
                    merchant_url: cleanUrl
                })
            });
        } else if (type === 'cta_copy' && (btn.copyCode || btn.code || btn.value)) {
            // v8.0 U9 (D5) — copy_code cap is 180 by default (pairing codes,
            // phone numbers). A button may opt into a longer cap with
            // copyCodeMaxLen (hard ceiling 1500) — .getsession's ~1 KB
            // SESSION_ID uses it; the value is NEVER truncated silently
            // into a broken session (see commands/getsession.js).
            const copyCap = Math.min(Math.max(Number(btn.copyCodeMaxLen) || 180, 1), 1500);
            out.push({
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({
                    display_text: displayText,
                    id: String(btn.id || `copy_${out.length}`),
                    copy_code: String(btn.copyCode || btn.code || btn.value).slice(0, copyCap)
                })
            });
        } else if (type === 'cta_call' && (btn.phone || btn.phoneNumber)) {
            const cleanPhone = String(btn.phone || btn.phoneNumber).replace(/[^\d+]/g, '');
            if (!cleanPhone) continue;
            out.push({
                name: 'cta_call',
                buttonParamsJson: JSON.stringify({
                    display_text: displayText,
                    id: String(btn.id || `call_${out.length}`),
                    phone_number: cleanPhone
                })
            });
        } else {
            const rawId = String(btn.id || displayText);
            let finalId = rawId.slice(0, 220);
            // S9 — secure: true বাটন (যেমন .delbot/.heal/.backup কনফার্ম)
            // HMAC-সাইন করা TTL+nonce টোকেন পায় (lib/buttonToken) — বাকি সব
            // সাধারণ বাটন আগের মতোই প্লেইন id। C-5: টোকেনে slice নেই —
            // কাটা গেলে HMAC সিগনেচার ভেঙে যেত (পুরো-স্কোপড ৪০-অক্ষরের id-র
            // টোকেনই ২২৪ অক্ষর); sign ব্যর্থ হলে plain id ফলব্যাক।
            if (btn.secure && typeof buttonToken?.signButtonToken === 'function') {
                try {
                    // D2-4 (§2, M-16(a)) — UID-স্কোপ: btn.ownerUid সরাসরি,
                    // নইলে btn.jidScope-কে গ্রাফ-UID-এ রেজোলভ। UID মিললে
                    // JID-স্কোপ বাদ যায় (jidScope → UID-স্কোপ — ভঙ্গুর JID
                    // স্ট্রিংয়ের বদলে স্থায়ী UID-ই পরিচয়ের ভিত্তি; LID-ক্লিকও
                    // তখন চলে); না মিললে পুরোনো JID-স্কোপ বহাল।
                    let ownerUid = String(btn.ownerUid || '').trim();
                    if (!ownerUid && btn.jidScope) {
                        try { ownerUid = identityGraph?.resolveUid?.(String(btn.jidScope))?.uid || ''; } catch {}
                    }
                    finalId = buttonToken.signButtonToken(rawId, {
                        ttlMs: btn.ttlMs,
                        jidScope: ownerUid ? '' : (btn.jidScope || ''),
                        tenantId,
                        ownerUid
                    });
                } catch (e) {
                    try { console.warn('[BUTTON-TOKEN] sign ব্যর্থ — plain id fallback:', e && e.message); } catch {}
                    finalId = rawId.slice(0, 220);
                }
            }
            out.push({
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                    display_text: displayText,
                    id: finalId
                })
            });
        }
    }
    return out;
}

function trackSentInteractive(chatId, msgId, bodyText = '') {
    if (!msgId) return;
    try {
        const mc = getMayaCoreLazy();
        mc?.trackBotMessage?.({ key: { id: msgId } });
        mc?.markOutgoingBotPayload?.(chatId, String(bodyText || '').slice(0, 60));
    } catch {}
    try { global.__MAYA_TRACK_BOT_OUTGOING__?.(chatId, msgId); } catch {}
}

function setBoundedUploadCache(key, imageMessage, ttlMs) {
    if (uploadedHeaderCache.has(key)) uploadedHeaderCache.delete(key);
    uploadedHeaderCache.set(key, { imageMessage, ts: Date.now(), ttlMs });
    while (uploadedHeaderCache.size > MAX_UPLOAD_CACHE) {
        uploadedHeaderCache.delete(uploadedHeaderCache.keys().next().value);
    }
}

async function getOrUploadImageHeader(sock, customImage = null, cacheTag = 'default_banner') {
    if (typeof prepareWAMessageMedia !== 'function' || !sock?.waUploadToServer) return null;

    const now = Date.now();
    const sockTag = String(sock.user?.id || 'sock').split(':')[0];
    const isCustomUrl = typeof customImage === 'string' && /^https?:\/\//i.test(customImage);
    const isCustomBuf = Buffer.isBuffer(customImage);
    // G4: বাফার-হেডারের cacheKey আর '' নয় — কনটেন্ট-হ্যাশ (SHA-256,
    // প্রথম ১৬ হেক্স)। একই ব্যানার-বাইট দ্বিতীয়বার আপলোড হয় না;
    // ভিন্ন বাইট ভিন্ন কি পায় (হ্যাশ-সংঘর্ষ নগণ্য)।
    let bufHash = '';
    if (isCustomBuf) {
        try { bufHash = crypto.createHash('sha256').update(customImage).digest('hex').slice(0, 16); } catch {}
    }
    const cacheKey = isCustomUrl
        ? `${sockTag}:url:${customImage.slice(-60)}`
        : (!isCustomBuf ? `${sockTag}:${cacheTag}` : (bufHash ? `${sockTag}:buf:${bufHash}` : ''));

    if (cacheKey) {
        const hit = uploadedHeaderCache.get(cacheKey);
        if (hit && (now - hit.ts) < hit.ttlMs && hit.imageMessage) {
            engineStats.uploadCacheHits += 1;
            return hit.imageMessage;
        }
        if (uploadInFlight.has(cacheKey)) {
            return await uploadInFlight.get(cacheKey);
        }
    }

    const job = (async () => {
        try {
            let finalBuf = null;

            if (isCustomBuf) {
                // FIX 5.3 — the <=90KB shortcut used to skip compress AND
                // any magic check, so a 2-byte stub or HTML buffer went
                // straight to upload. A small buffer is passed through only
                // when its magic bytes prove it is a real image; the final
                // gate below covers every path regardless.
                if (customImage.length > 90 * 1024) {
                    // G3: প্রথমে নেটিভ-রেজোলিউশন JPEG q85 চেষ্টা — ≤90KB
                    // হলে 1080×540 পাস-থ্রু; না হলে পুরনো 720×400 q76 পথ।
                    const native = await encodeBufferToJpegNative(customImage, 85);
                    finalBuf = (native && native.length <= 90 * 1024)
                        ? native
                        : await compressBufferToJpeg(customImage, { width: 720, height: 400, quality: 76 });
                } else {
                    finalBuf = isValidImageBuffer(customImage) ? customImage : null;
                }
            } else if (isCustomUrl) {
                const downloaded = await fetchRemoteImageSafe(customImage);
                if (downloaded) {
                    finalBuf = await compressBufferToJpeg(downloaded, { width: 640, height: 360, quality: 75 });
                }
            }

            if (!finalBuf) {
                await ensureBrandAssetsReady();
                finalBuf = cacheTag === 'brand_logo' ? getCachedLogo() : getCachedBanner();
            }
            if (!finalBuf) return null;
            // FIX 5.3 — one final gate covering ALL paths (custom buffer,
            // custom URL, cached banner/logo): nothing magic-invalid is
            // ever handed to prepareWAMessageMedia.
            if (!isValidImageBuffer(finalBuf)) return null;

            const uploaded = await withTimeout(
                prepareWAMessageMedia({ image: finalBuf }, { upload: sock.waUploadToServer }),
                UPLOAD_TIMEOUT_MS,
                'wa_banner_upload_timeout'
            );

            if (uploaded?.imageMessage) {
                engineStats.uploadFresh += 1;
                if (cacheKey) {
                    setBoundedUploadCache(
                        cacheKey,
                        uploaded.imageMessage,
                        isCustomUrl ? CUSTOM_UPLOAD_TTL_MS : DEFAULT_UPLOAD_TTL_MS
                    );
                }
                return uploaded.imageMessage;
            }
        } catch (err) {
            engineStats.uploadErrors += 1;
            console.warn('[BUTTON] Banner upload skipped:', err?.message || 'err');
        }
        return null;
    })().finally(() => {
        if (cacheKey) uploadInFlight.delete(cacheKey);
    });

    if (cacheKey) uploadInFlight.set(cacheKey, job);
    return await job;
}

// Media v5.0 §2 — video-header upload for sendInteractiveCard.
// headerVideo: a local disk path (streamed by Baileys from disk — the
// file is NEVER read whole into RAM) or a Buffer. Returns the
// { videoMessage } object, or null when the upload fails (caller falls
// back to a plain playable {video} send — never a silent image card).
// Videos over ~95MB are refused here: a header that big is not a
// playable preview, it is a document (videoEngine already marks those
// kind:'document' and the caller skips the video header entirely).
const VIDEO_HEADER_MAX_BYTES = 95 * 1024 * 1024;

async function getOrUploadVideoHeader(sock, headerVideo = null) {
    if (typeof prepareWAMessageMedia !== 'function' || !sock?.waUploadToServer) return null;
    if (!headerVideo) return null;
    try {
        let size = 0;
        let media = null;
        if (Buffer.isBuffer(headerVideo)) {
            size = headerVideo.length;
            media = headerVideo;
        } else if (typeof headerVideo === 'string' && headerVideo) {
            try { size = require('node:fs').statSync(headerVideo).size; } catch { return null; }
            media = { url: headerVideo };
        } else {
            return null;
        }
        if (!size || size > VIDEO_HEADER_MAX_BYTES) return null;
        const uploaded = await withTimeout(
            prepareWAMessageMedia({ video: media }, { upload: sock.waUploadToServer }),
            Math.max(UPLOAD_TIMEOUT_MS, 30000),
            'wa_video_header_upload_timeout'
        );
        if (uploaded?.videoMessage) {
            engineStats.uploadFresh += 1;
            return uploaded.videoMessage;
        }
    } catch (err) {
        engineStats.uploadErrors += 1;
        console.warn('[BUTTON] Video header upload skipped:', err?.message || 'err');
    }
    return null;
}

// Media v5.0 §2 — fetch a thumbnail URL into a Buffer for buildRichAdReply.
// The formatter only accepts magic-valid Buffers ≤75KB (string thumbnails
// are dropped); this is the fetcher play.js/song.js use so the audio
// bubble shows the REAL track thumbnail. Best-effort: any failure → null
// (caller sends without a thumbnail, never crashes, never retries).
// maxBytes: adReply পথের ডিফল্ট 75KB অটুট (F0/F2/F3 পিন); v8.0 U4
// থাম্বনেইল-ফার্স্ট পথ বেশি ক্যাপ পাস করে (HD maxresdefault প্রায়ই
// 75KB ছাড়ায় — অডিট §4.2)।
async function fetchThumbnailBuffer(url, { timeoutMs = 5000, maxBytes = 75 * 1024 } = {}) {
    try {
        const src = String(url || '').trim();
        if (!/^https?:\/\//i.test(src)) return null;
        const fetchFn = (() => { try { return require('./mayaFetch').getFetch(); } catch { return null; } })()
            || (typeof fetch === 'function' ? fetch : null);
        if (!fetchFn) return null;
        const res = await fetchFn(src, {
            headers: { Accept: 'image/*', 'User-Agent': 'MayaBot/1.0' },
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res?.ok) return null;
        const type = String(res.headers?.get?.('content-type') || '').toLowerCase();
        if (type && !type.startsWith('image/')) return null;
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (!buf.length || buf.length > maxBytes) return null;
        if (!isValidImageBuffer(buf)) return null;
        return buf;
    } catch {
        return null;
    }
}

// v8.0 U4 (§2) — YouTube থাম্বনেইল URL → HD (maxresdefault, 1280×720)।
// শুধু i.ytimg.com হোস্টে; অন্য URL / অচেনা ফরম্যাট অপরিবর্তিত।
// maxresdefault সব ভিডিওতে থাকে না (404) — কলার ফলব্যাক করে (নিচে)।
function hdThumbnailUrl(url) {
    const src = String(url || '').trim();
    const m = src.match(/^(https?:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]+\/)(?:hqdefault|mqdefault|sddefault|default)\.jpg(\?.*)?$/i);
    if (!m) return src;
    return `${m[1]}maxresdefault.jpg${m[2] || ''}`;
}

// v8.0 U4 (§2) — HD থাম্বনেইল Buffer (maxresdefault → hqdefault ফলব্যাক)।
// 256KB ক্যাপ: HD ছবি 75KB ছাড়ায়, কিন্তু WhatsApp-ইমেজ হিসেবে
// 256KB যথেষ্টের বেশি (ক্যাপশন-এডিটে প্রতিবার re-upload হয় —
// অকারণে বড় বাফার নয়)। যেকোনো ব্যর্থতা → null (কলার টেক্সট-ফ্লোয়)।
async function fetchHdThumbnailBuffer(url, { timeoutMs = 5000, maxBytes = 256 * 1024 } = {}) {
    const src = String(url || '').trim();
    if (!/^https?:\/\//i.test(src)) return null;
    const hd = hdThumbnailUrl(src);
    if (hd !== src) {
        const buf = await fetchThumbnailBuffer(hd, { timeoutMs, maxBytes });
        if (buf) return buf;
    }
    return fetchThumbnailBuffer(src, { timeoutMs, maxBytes });
}

async function buildInteractiveHeader(sock, {
    headerTitle = '',
    headerSubtitle = '',
    headerType = 'image',
    headerImage = null,
    headerVideo = null,
    useLogoBanner = false
} = {}) {
    const title = String(headerTitle || '').trim().slice(0, 60);
    const subtitle = String(headerSubtitle || '').trim().slice(0, 60);
    // ITEM 6 — misleading legacy values ('location') normalize to 'image'.
    const requestedType = normalizeHeaderType(headerType);

    // Media v5.0 §2 — video header: playable video in the interactive
    // header. Upload failure is NOT silently downgraded to an image
    // card (the user would get buttons with no video) — the caller gets
    // { headerFailed: true } and falls back to a plain {video} send.
    if (requestedType === 'video') {
        const videoMessage = await getOrUploadVideoHeader(sock, headerVideo);
        if (videoMessage) {
            return { title, subtitle, hasMediaAttachment: true, headerKind: 'video', videoMessage };
        }
        console.warn('[BUTTON] Video header unavailable — caller falls back to plain video send');
        return { title, subtitle, hasMediaAttachment: false, headerKind: 'video', headerFailed: true };
    }

    if (requestedType !== 'text' && requestedType !== 'none') {
        // ITEM 6 — one retry on header-image failure + a warn log (was a
        // silent text fallback, so a broken banner chain was invisible).
        let imageMessage = null;
        let lastErr = null;
        for (let attempt = 1; attempt <= HEADER_IMAGE_ATTEMPTS; attempt++) {
            try {
                imageMessage = await getOrUploadImageHeader(
                    sock,
                    headerImage,
                    useLogoBanner ? 'brand_logo' : 'default_banner'
                );
                if (imageMessage) break;
            } catch (err) { lastErr = err; }
        }
        if (imageMessage) {
            return {
                title,
                subtitle,
                hasMediaAttachment: true,
                headerKind: 'image',
                imageMessage
            };
        }
        console.warn(`[BUTTON] Header image unavailable after ${HEADER_IMAGE_ATTEMPTS} attempt(s) — sending text header${lastErr ? `: ${lastErr.message || lastErr}` : ''}`);
    }

    return {
        title,
        subtitle,
        hasMediaAttachment: false,
        headerKind: requestedType === 'text' ? 'text' : 'none'
    };
}

function buildFallbackText({ headerTitle = '', headerSubtitle = '', body = '', footer = '', buttons = [], stripLinks = false }) {
    const parts = [];
    if (headerTitle) parts.push(`*${headerTitle}*${headerSubtitle ? `\n_${headerSubtitle}_` : ''}`);
    if (body) parts.push(body);
    if (!stripLinks) {
        const hintBtns = (Array.isArray(buttons) ? buttons : [])
            .filter((b) => b?.type === 'cta_url' && b.url)
            .map((b) => `🔗 *${b.text}:* ${b.url}`);
        if (hintBtns.length) parts.push(hintBtns.join('\n'));
    }
    // AINCRAD APEX (payload 94, stream 3) — ফলব্যাক-ফাঁক (ক):
    // cta_copy বাটন রিলে-ফলব্যাকে হারিয়ে যেত। copyInFallback: true
    // দেওয়া বাটনের কী-ও ফলব্যাক-টেক্সটে রাখা হয়, যাতে ইমেজ-ক্যাপশন/
    // প্লেইন-টেক্সট ফলব্যাকেও কী পাওয়া যায়। কপি-কী লিংক নয় বলে
    // stripLinks-এর বাইরে রাখা হয়েছে। ডিফল্ট OFF — সিক্রেট
    // (যেমন .getsession SESSION_ID) কখনো নিজে থেকে ফলব্যাকে
    // বাড়তি করে ছাপা হয় না; কলার স্পষ্টভাবে opt-in করলেই আসে।
    const copyBtns = (Array.isArray(buttons) ? buttons : [])
        .filter((b) => b?.type === 'cta_copy' && b?.copyInFallback === true && (b.copyCode || b.code || b.value))
        .map((b) => `📋 *${b.text}:* \`${String(b.copyCode || b.code || b.value).slice(0, 180)}\``);
    if (copyBtns.length) parts.push(copyBtns.join('\n'));
    if (footer) parts.push(`_${footer}_`);
    return parts.join('\n\n').trim();
}

async function sendInteractiveCard(sock, chatId, options = {}) {
    if (!sock || !chatId) return null;

    const live = getMayaCoreLazy()?.getLiveIdentity?.() || {};
    const botName = live.botName || settings.botName || 'Ishak Ai';
    const asstName = live.assistantName || settings.assistantName || 'Ishak Ai';
    const verClean = String(settings.version || '2.2.0').replace(/^v/i, '').split('-')[0];

    const {
        body = '',
        footer = settings.maya?.ui?.footerText || `⚡ ${toSmallCaps(botName)} v${verClean}`,
        headerTitle = '',
        headerSubtitle = '',
        headerType = 'image',
        headerImage = null,
        headerVideo = null,
        useLogoBanner = false,
        allowGroupLinks = false,
        buttons = [],
        quoted = undefined,
        mentions = []
    } = options;

    // D4-6 — white-label card header: the tenant is this sock's own
    // number (options.tenantId overrides); when whiteLabel is ON and
    // the tenant set a displayTitle, it replaces the brand headerTitle.
    // The footer above is never touched by this step.
    const _cardTenantId = String(options.tenantId || sock?.user?.id || '').replace(/\D/g, '') || '';
    const resolvedHeaderTitle = resolveCardHeaderTitle(headerTitle, _cardTenantId);

    const nativeButtons = normalizeNativeButtons(buttons, sock);
    // F2 (U2-Q1) — `useVerifiedQuote` অপশন deprecated/ignored: synthetic
    // quote আর নেই। quote শুধু আসল `quoted` message থেকে (resolveRealQuote);
    // না থাকলে PLAIN send। কলাররা এখনো useVerifiedQuote পাঠালেও উপেক্ষিত হয়
    // (কলার-ফাইল ছোঁয়া হয়নি — F3+/U3-তে সাইটগুলো থেকে সরানো যাবে)।
    const quoteObj = resolveRealQuote(quoted);
    const interactiveAllowed = settings.maya?.ui?.enableInteractiveButtons !== false;

    if (
        interactiveAllowed &&
        nativeButtons.length > 0 &&
        typeof generateWAMessageFromContent === 'function' &&
        typeof sock.relayMessage === 'function' &&
        proto?.Message?.InteractiveMessage
    ) {
        try {
            const header = await buildInteractiveHeader(sock, {
                headerTitle: resolvedHeaderTitle,
                headerSubtitle,
                headerType,
                headerImage,
                headerVideo,
                useLogoBanner
            });

            // Media v5.0 §2 — video header failed: NO text fallback here.
            // A text card with quality buttons but no video would lie
            // about the delivery; the caller (video.js) falls back to a
            // plain playable {video} send instead. All other header
            // types keep the old fallback behaviour.
            if (header?.headerFailed) return null;

            const contextInfo = Array.isArray(mentions) && mentions.length ? { mentionedJid: mentions } : undefined;

            const interactiveMsg = proto.Message.InteractiveMessage.create({
                header: proto.Message.InteractiveMessage.Header.create(header),
                // FIX 5.10 — balance body/footer after compose, just before
                // the relay, so unclosed markers cannot leak formatting.
                body: proto.Message.InteractiveMessage.Body.create({ text: balanceWhatsAppMarkdownSafe(body) }),
                footer: proto.Message.InteractiveMessage.Footer.create({ text: balanceWhatsAppMarkdownSafe(footer) }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                    buttons: nativeButtons,
                    messageParamsJson: ''
                }),
                contextInfo
            });

            const waMsg = generateWAMessageFromContent(
                chatId,
                {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                            interactiveMessage: interactiveMsg
                        }
                    }
                },
                { userJid: sock.user?.id, quoted: quoteObj || undefined }
            );

            const msgId = waMsg.key.id;
            trackSentInteractive(chatId, msgId, body);

            await withTimeout(
                sock.relayMessage(chatId, waMsg.message, {
                    messageId: msgId,
                    additionalNodes: INTERACTIVE_ADDITIONAL_NODES
                }),
                RELAY_TIMEOUT_MS,
                'interactive_relay_timeout'
            );

            engineStats.relayOk += 1;
            return waMsg;
        } catch (err) {
            console.warn('[BUTTON] Interactive relay fallback:', err?.message || 'error');
        }
    }

    // v7.5 U1 — video-header card: the relay failed, so the video never
    // reached the user. A text fallback here would LIE about the
    // delivery (same rule as the headerFailed return above, v5.0 §2) —
    // return null so the sole headerVideo caller (commands/video.js)
    // falls back to a plain playable {video} send instead. Text/image
    // cards keep the old F2 fallback behaviour below.
    if (headerVideo) return null;

    // F2 — fallback-পথ try/catch (plan §2.1 F7): কার্ড/ইমেজ ব্যর্থ হলেও
    // plain text যায়; sendInteractiveCard কখনো throw করে না, মেসেজ
    // কখনো হারায় না। Composition-ক্রম অপরিবর্তিত: sanitizer (balance)
    // compose-এর পরে, send-এর ঠিক আগে — এখানে কোনো ধাপের ক্রম বদলায়নি।
    // Fallback-পথে report()/execMod ডাকা হয় না (send-loop নিরাপত্তা)।
    const isGroup = String(chatId).endsWith('@g.us');
    const stripLinks = Boolean(isGroup && !allowGroupLinks && settings.maya?.ui?.groupAntiLinkShield !== false);
    try {
        // ১০০% নিরাপদ ব্যানার ফলব্যাক (গ্রুপ অ্যান্টি-লিংক শিল্ড বজায় রেখে)
        engineStats.relayFallback += 1;
        await ensureBrandAssetsReady();
        const fallbackText = balanceWhatsAppMarkdownSafe(buildFallbackText({ headerTitle: resolvedHeaderTitle, headerSubtitle, body, footer, buttons, stripLinks }));

        let imgFallback = null;
        if (Buffer.isBuffer(headerImage)) imgFallback = headerImage;
        else if (typeof headerImage === 'string' && /^https?:\/\//i.test(headerImage)) {
            imgFallback = await fetchRemoteImageSafe(headerImage);
        }
        if (!imgFallback) imgFallback = useLogoBanner ? getCachedLogo() : getCachedBanner();
        // FIX 5.3 — corrupt header/cached images degrade to a text-only
        // payload instead of a black/blank WhatsApp thumbnail.
        if (imgFallback && !isValidImageBuffer(imgFallback)) imgFallback = null;

        const payload = imgFallback
            ? { image: imgFallback, caption: fallbackText, mentions: mentions.length ? mentions : undefined }
            : { text: fallbackText, mentions: mentions.length ? mentions : undefined };

        const sent = await sock.sendMessage(chatId, payload, quoteObj ? { quoted: quoteObj } : {});
        trackSentInteractive(chatId, sent?.key?.id, fallbackText);
        return sent;
    } catch (err) {
        console.warn('[BUTTON] Interactive fallback failed — plain text:', err?.message || 'error');
        // Last resort: শুধু text, quote ছাড়া (quote-ই ব্যর্থতার কারণ হলে
        // quote-সহ retry-ও ব্যর্থ হতো) — তবুও মেসেজ পৌঁছে দেওয়ার চেষ্টা।
        try {
            const plainText = balanceWhatsAppMarkdownSafe(buildFallbackText({ headerTitle: resolvedHeaderTitle, headerSubtitle, body, footer, buttons, stripLinks }));
            const sent = await sock.sendMessage(chatId, { text: plainText });
            trackSentInteractive(chatId, sent?.key?.id, plainText);
            return sent;
        } catch {}
        return null;
    }
}

async function sendCarouselCard(sock, chatId, {
    body = '',
    footer = '',
    cards = [],
    quoted = undefined
} = {}) {
    if (!sock || !chatId || !Array.isArray(cards) || !cards.length) return null;

    // F2 (U2-Q1) — `useVerifiedQuote` অপশন এখানেও deprecated/ignored (উপরে
    // sendInteractiveCard-এর নোট দেখো): quote শুধু আসল `quoted` থেকে।
    const quoteObj = resolveRealQuote(quoted);
    const interactiveAllowed = settings.maya?.ui?.enableInteractiveButtons !== false;

    if (
        interactiveAllowed &&
        typeof generateWAMessageFromContent === 'function' &&
        typeof sock.relayMessage === 'function' &&
        proto?.Message?.InteractiveMessage?.CarouselMessage
    ) {
        try {
            const builtCards = [];
            for (const c of cards.slice(0, 5)) {
                const header = await buildInteractiveHeader(sock, {
                    headerTitle: c.title || '',
                    headerSubtitle: c.subtitle || '',
                    headerType: 'image',
                    headerImage: c.image || null
                });
                const btns = normalizeNativeButtons(c.buttons || [], sock);
                builtCards.push(
                    proto.Message.InteractiveMessage.create({
                        header: proto.Message.InteractiveMessage.Header.create(header),
                        // FIX 5.10 — balance each card's composed body/footer
                        // just before the relay (same rule as the outer card).
                        body: proto.Message.InteractiveMessage.Body.create({ text: balanceWhatsAppMarkdownSafe(c.body) }),
                        footer: proto.Message.InteractiveMessage.Footer.create({ text: balanceWhatsAppMarkdownSafe(c.footer || footer) }),
                        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({ buttons: btns })
                    })
                );
            }

            const waMsg = generateWAMessageFromContent(
                chatId,
                {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                            interactiveMessage: proto.Message.InteractiveMessage.create({
                                // FIX 5.10 — balance the carousel's composed
                                // body/footer just before the relay.
                                body: proto.Message.InteractiveMessage.Body.create({ text: balanceWhatsAppMarkdownSafe(body) }),
                                footer: proto.Message.InteractiveMessage.Footer.create({ text: balanceWhatsAppMarkdownSafe(footer) }),
                                carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({ cards: builtCards })
                            })
                        }
                    }
                },
                { userJid: sock.user?.id, quoted: quoteObj || undefined }
            );

            trackSentInteractive(chatId, waMsg.key.id, body);
            await withTimeout(
                sock.relayMessage(chatId, waMsg.message, {
                    messageId: waMsg.key.id,
                    additionalNodes: INTERACTIVE_ADDITIONAL_NODES
                }),
                RELAY_TIMEOUT_MS,
                'carousel_relay_timeout'
            );

            engineStats.carouselOk += 1;
            return waMsg;
        } catch (err) {
            console.warn('[BUTTON] Carousel fallback:', err?.message || 'error');
        }
    }

    // F2 — carousel fallback-পথেও একই try/catch (sendInteractiveCard-এর
    // মতো): ব্যর্থ হলে plain text, কখনো throw নয়, report()/execMod নয়।
    const fallbackLines = [body, ...cards.slice(0, 5).map((c, i) => `*${i + 1}. ${c.title || 'Item'}*\n${c.body || ''}`)].filter(Boolean);
    const fallbackText = fallbackLines.join('\n\n');
    try {
        engineStats.relayFallback += 1;
        const sent = await sock.sendMessage(chatId, { text: fallbackText }, quoteObj ? { quoted: quoteObj } : {});
        trackSentInteractive(chatId, sent?.key?.id, fallbackLines[0]);
        return sent;
    } catch (err) {
        console.warn('[BUTTON] Carousel fallback failed — plain text:', err?.message || 'error');
        try {
            const sent = await sock.sendMessage(chatId, { text: fallbackText });
            trackSentInteractive(chatId, sent?.key?.id, fallbackLines[0]);
            return sent;
        } catch {}
        return null;
    }
}

// ==================================================
// ৭. ৬-স্তরের বাটন-ক্লিক এক্সট্র্যাক্টর ও ডায়াগনস্টিকস
// ==================================================
// D4-4 (M-16(c)) — the last rejected button token, so the caller can
// tell the clicker why in one Bengali line. Consumed on read (null
// afterwards) so a stale rejection is never replayed to a later click.
let lastTokenRejection = null;
function takeLastTokenRejection() {
    const r = lastTokenRejection;
    lastTokenRejection = null;
    return r;
}

function extractInteractiveCommand(message, sock = null) {
    // D4-1 — canonical unwrapper (lib/mayaUnwrap.js); the old 6-layer
    // loop below stays only as the fallback when the module is absent.
    let m = message?.message || {};
    if (mayaUnwrap?.unwrapMessage) {
        m = mayaUnwrap.unwrapMessage(message?.message);
    } else {
        for (let i = 0; i < 6; i++) {
            if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
            if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
            if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
            if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
            if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
            if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
            break;
        }
    }

    const senderJid = message?.key?.participant || message?.key?.remoteJid || '';
    // এই sock-এর নিজস্ব বট-নম্বর tenantId হিসেবে — টোকেন অন্য কোনো সেশনে
    // ইস্যু হয়ে থাকলে (tenant_mismatch) এখানে প্রত্যাখ্যাত হবে।
    const verifierTenantId = String(sock?.user?.id || sock?.authState?.creds?.me?.id || '').replace(/\D/g, '') || '';

    // S9 — HMAC-সাইন করা টোকেন (secure:true বাটন থেকে আসা) এখানে
    // ট্রান্সপারেন্টলি যাচাই ও unwrap করা হয়, যাতে main.js-এর বিদ্যমান
    // `if (base === '.dash')` স্টাইল ডিসপ্যাচ কোডে কোনো পরিবর্তন করতে না হয়।
    // টোকেন invalid/expired/replayed/cross-session হলে '' রিটার্ন হবে —
    // অর্থাৎ কোনো কমান্ডের সাথেই ম্যাচ করবে না (ফেইল-সেফ) — তবে
    // D4-4 (M-16(c)): প্রত্যাখ্যানের কারণটি নীরবে হারায় না; শেষ
    // প্রত্যাখ্যানটি takeLastTokenRejection()-এ রাখা হয় যাতে main.js
    // ক্লিককারীকে এক লাইনের বাংলা কারণ জানাতে পারে।
    const unwrapIfToken = (raw) => {
        const val = String(raw || '').trim();
        if (typeof buttonToken?.verifyButtonToken !== 'function') return val;
        if (!val.startsWith(buttonToken.BUTTON_TOKEN_PREFIX || 'HMX1.')) return val;
        // D2-4 (§2, M-16(a)) — ক্লিককারীর গ্রাফ-UID: UID-স্কোপড টোকেন
        // (payload.u) শুধু সেই UID-এর ক্লিকেই ভ্যালিড; u-বিহীন পুরোনো
        // টোকেনে এই চেক কিছু করে না (backward-compatible)।
        let clickerUid = '';
        try { clickerUid = identityGraph?.resolveUid?.(senderJid)?.uid || ''; } catch {}
        const verified = buttonToken.verifyButtonToken(val, { senderJid, tenantId: verifierTenantId, ownerUid: clickerUid });
        if (!verified.ok) {
            // D4-4 (M-16(c)) — record the rejection (with the one-line
            // Bengali reason) instead of dropping it silently; main.js
            // reads it via takeLastTokenRejection() and replies once.
            lastTokenRejection = { reason: verified.reason, reasonBn: verified.reasonBn || '', at: Date.now(), senderJid };
            try { console.warn(`[BUTTON-TOKEN] প্রত্যাখ্যাত (${verified.reason}): sender=${senderJid}`); } catch {}
            return '';
        }
        return verified.id;
    };

    const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage;
    if (nf?.paramsJson) {
        try {
            const parsed = JSON.parse(nf.paramsJson);
            const val = parsed?.id || parsed?.selectedRowId || parsed?.command || '';
            if (val) return unwrapIfToken(val);
        } catch {}
    }

    return unwrapIfToken(
        m.buttonsResponseMessage?.selectedButtonId ||
        m.templateButtonReplyMessage?.selectedId ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    );
}

function getButtonEngineStats() {
    const totalKb = Number((
        ((assetCache.bannerBuf?.length || 0) +
        (assetCache.logoBuf?.length || 0) +
        (assetCache.thumbBuf?.length || 0)) / 1024
    ).toFixed(1));

    return {
        theme: getActiveTheme().name,
        assetsReady: assetCache.prepared,
        assetSource: assetCache.sourceLabel,
        assetRamKb: totalKb,
        uploadedHeaderCacheSize: uploadedHeaderCache.size,
        ...engineStats
    };
}

module.exports = {
    READ_MORE,
    toSmallCaps,
    escapeMarkdown,
    sanitizeMenuText,
    truncateVisible,
    normalizeHeaderType,
    measureEventLoopLagMs,
    isSharpAvailable,
    compressBufferToJpeg,
    encodeBufferToJpegNative, // G3 — native-resolution JPEG pass-through
    getOrUploadImageHeader, // G4 — hash-keyed upload cache (smoke-testable)
    getActiveTheme,
    setActiveTheme,
    ensureBrandAssetsReady,
    getCachedBanner,
    getCachedLogo,
    getCachedThumbnail,
    buildRichAdReply,
    fetchThumbnailBuffer, // Media v5.0 §2 — thumbnail URL → Buffer (≤75KB, magic-valid)
    hdThumbnailUrl, // v8.0 U4 — i.ytimg.com URL → maxresdefault (HD)
    fetchHdThumbnailBuffer, // v8.0 U4 — HD thumb Buffer (maxresdefault → hqdefault fallback, ≤256KB)
    VIDEO_HEADER_MAX_BYTES, // Media v5.0 §2 — video headers refuse files over this
    createLiveAnimator,
    clearButtonCaches,
    getDhakaTimeInfo,
    formatUptime,
    buildProgressBar,
    getRamUsageText,
    getRuntimeLabel,
    buildInfoFrame,
    buildCommandSection,
    buildPremiumMenuSection,
    toBoldSerif,
    isFakeDesc,
    buildInteractiveHeader, // ITEM 6 — exported for behavioral tests
    isValidImageBuffer, // FIX 5.1/5.2 — canonical image gate, shared with proAssistant.js and mayaCore.js
    sendInteractiveCard,
    sendCarouselCard,
    extractInteractiveCommand,
    // D4-4 (M-16(c)) — last rejected button token (consumed on read).
    takeLastTokenRejection,
    // D4-6 (M-16(d)) — white-label card-header title resolver.
    resolveCardHeaderTitle,
    normalizeNativeButtons, // D2-4 (§2) — UID-স্কোপ sign-টেস্টের জন্য exported।
    getButtonEngineStats
};
