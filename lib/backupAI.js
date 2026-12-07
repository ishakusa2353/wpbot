/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Zero-Downtime, Zero-AI-Leak Backup & Media API Engine
 * Fixed:
 *  - Undici/Fetch Unread Body Cancellation (Eliminates 256MB Socket/Buffer Memory Leaks)
 *  - Streamed Byte-Capped Reader (Protects Against Chunked Oversized JSON/Audio/Image OOM)
 *  - 2-Strike Circuit Breaker + 1x Vercel Cold-Start Auto-Retry (No False 60s Lockouts)
 *  - 7 Isolated Domain Breakers (chat | vision | stt | tts | imagine | youtube | meta)
 *  - Dual-Format TTS Support (Raw Audio Binary + JSON Base64/URL Fallback)
 *  - Full Cache Flush Inside systemOptimizer Memory Cleanup Hook
 * Upgraded:
 *  - Zero-AI-Leak Human Persona Filter (Strips AI/Bot/Chatbot/Model Self-References Safely)
 *  - Unified resolveMahiruMediaUrl() (/api/video?id= -> /api/formats?url= Auto-Fallback)
 *  - In-Flight Deduplication + Bounded 3-Min LRU Search & Media Cache
 * RAM Profile: 256MB-294MB Cloud Safe | 100% Backward-Compatible Exports
 */
const crypto = require('crypto');

const settings = (() => {
    try { return require('../settings'); } catch { return null; }
})();

const systemControl = (() => {
    try { return require('./systemControl'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

const bkCfg = settings?.maya?.backupAI || {};

const API_BASE = String(
    bkCfg.apiUrl ||
    process.env.BACKUP_AI_URL ||
    process.env.MAHIRU_AI_API_URL ||
    'https://mahiru-shiina-ai.vercel.app'
).replace(/\/+$/, '');

// ২৫৬MB কন্টেইনার-সেফ টাইট লিমিটসমূহ
const DEFAULT_TIMEOUT_MS = Math.min(Math.max(Number(bkCfg.timeoutMs || 18000), 6000), 30000);
const MAX_IMAGE_BYTES = Math.min(Number(bkCfg.maxImageBytes || 2.5 * 1024 * 1024), 3 * 1024 * 1024);
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const MAX_JSON_RESPONSE_BYTES = 512 * 1024;
const MAX_TTS_RESPONSE_BYTES = 2.5 * 1024 * 1024;
const MAX_IMAGINE_BYTES = 4 * 1024 * 1024;

const SOFT_COOLDOWN_MS = 20 * 1000;
const BASE_COOLDOWN_MS = 45 * 1000;
const MAX_COOLDOWN_MS = 4 * 60 * 1000;
const MAX_CONCURRENT_TEXT = 2;
const MAX_CONCURRENT_MEDIA = 1;
const TRANSIENT_RETRY_DELAY_MS = 650;

const SEARCH_CACHE_TTL_MS = 3 * 60 * 1000;
const MEDIA_CACHE_TTL_MS = 4 * 60 * 1000;
const MAX_SEARCH_CACHE = 15;
const MAX_MEDIA_CACHE = 12;

const BOOT_ISOLATION_SALT = crypto.randomBytes(6).toString('hex');

const GENERIC_UIDS = new Set([
    '', 'maya', 'maya-core', 'maya-default', 'default', 'global', 'shared',
    'user', 'guest', 'anon', 'anonymous', 'unknown', 'undefined', 'null'
]);

const ENDPOINT_KINDS = ['chat', 'vision', 'stt', 'tts', 'imagine', 'youtube', 'meta'];

const breakers = Object.create(null);
for (const kind of ENDPOINT_KINDS) {
    breakers[kind] = { cooldownUntil: 0, consecutiveFails: 0, lastError: '' };
}

const activeCounts = { text: 0, media: 0 };
const searchCache = new Map();
const mediaResolveCache = new Map();
const inFlightGets = new Map();

let cachedModelsSnap = { data: null, ts: 0 };
let cachedStatusSnap = { data: null, ts: 0 };

const telemetry = {
    ok: 0,
    fail: 0,
    retries: 0,
    cacheHits: 0,
    avgMs: 0,
    ramSkips: 0,
    concurrencySkips: 0
};

// ==================================================
// ১. র‍্যাম গার্ড, ব্র্যান্ডিং ও বাউন্ডেড ক্যাশ হেল্পার
// ==================================================
function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getMediaRamGuardMb() {
    try {
        const eff = systemOptimizer?.getEffectiveRamLimits?.();
        if (eff?.criticalLimitMb) return Math.max(236, eff.criticalLimitMb - 4);
    } catch {}
    const cfgCrit = Number(settings?.maya?.optimizer?.ramCriticalLimitMb) || 242;
    return Math.max(236, cfgCrit - 4);
}

function getLiveBranding() {
    try {
        const b = typeof systemControl?.getBotBranding === 'function' ? systemControl.getBotBranding() : {};
        return {
            assistantName: b.assistantName || settings?.assistantName || 'Ishak Ai',
            ownerName: b.ownerName || settings?.ownerDisplayName || 'প্রাইম মনির'
        };
    } catch {
        return {
            assistantName: settings?.assistantName || 'Ishak Ai',
            ownerName: settings?.ownerDisplayName || 'প্রাইম মনির'
        };
    }
}

function setBoundedMap(map, key, value, maxSize) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxSize) {
        map.delete(map.keys().next().value);
    }
}

function extractYouTubeId(input = '') {
    const text = String(input || '').trim();
    const m = text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i)
        || text.match(/^([a-zA-Z0-9_-]{11})$/);
    return m ? m[1] : '';
}

function sleepMs(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (t.unref) t.unref();
    });
}

// ==================================================
// ২. ২-স্ট্রাইক স্মার্ট সার্কিট ব্রেকার (৭টি আলাদা ডোমেইন)
// ==================================================
function getBreaker(kind = 'chat') {
    return breakers[kind] || breakers.chat;
}

function isBackupEnabled() {
    return settings?.maya?.backupAI?.enabled !== false;
}

function isBackupReady(kind = 'chat') {
    if (!isBackupEnabled()) return false;
    const br = getBreaker(kind);
    return Date.now() >= br.cooldownUntil;
}

function markBackupOk(kind = 'chat', elapsedMs = 0) {
    const br = getBreaker(kind);
    br.cooldownUntil = 0;
    br.consecutiveFails = 0;
    br.lastError = '';
    telemetry.ok += 1;
    if (elapsedMs > 0) {
        telemetry.avgMs = telemetry.avgMs
            ? Math.round(telemetry.avgMs * 0.75 + elapsedMs * 0.25)
            : Math.round(elapsedMs);
    }
}

function parseRetryAfterMs(res) {
    try {
        const hdr = res?.headers?.get?.('retry-after');
        if (!hdr) return 0;
        const sec = Number(hdr);
        if (Number.isFinite(sec) && sec > 0) {
            return Math.min(Math.max(sec * 1000, 15000), MAX_COOLDOWN_MS);
        }
    } catch {}
    return 0;
}

function markBackupFail(kind = 'chat', { status = 0, retryAfterMs = 0, reason = '' } = {}) {
    telemetry.fail += 1;
    // ক্লায়েন্ট পেলোড এররে সার্কিট ব্রেকার ট্রিপ করবে না
    if (status === 400 || status === 404 || status === 413 || status === 422) return;

    const br = getBreaker(kind);
    br.consecutiveFails = Math.min(br.consecutiveFails + 1, 6);
    br.lastError = String(reason || (status ? `HTTP ${status}` : 'Network error')).slice(0, 80);

    // ৪২৯ রেট লিমিট হলে সরাসরি Retry-After মানবে
    if (status === 429) {
        br.cooldownUntil = Date.now() + Math.max(BASE_COOLDOWN_MS, retryAfterMs || 0);
        return;
    }

    // প্রথম ট্রানজিয়েন্ট এররে (কোল্ড স্টার্ট) মাত্র ২০ সেকেন্ড সফট পজ, বারবার হলে ব্যাকঅফ বাড়বে
    const waitMs = br.consecutiveFails === 1
        ? SOFT_COOLDOWN_MS
        : Math.min(BASE_COOLDOWN_MS * (br.consecutiveFails - 1), MAX_COOLDOWN_MS);
    br.cooldownUntil = Date.now() + Math.max(waitMs, retryAfterMs || 0);
}

function resetBackupCooldown(kind = null) {
    if (kind && breakers[kind]) {
        breakers[kind].cooldownUntil = 0;
        breakers[kind].consecutiveFails = 0;
        breakers[kind].lastError = '';
        return;
    }
    for (const k of ENDPOINT_KINDS) {
        breakers[k].cooldownUntil = 0;
        breakers[k].consecutiveFails = 0;
        breakers[k].lastError = '';
    }
}

function makeUid(value) {
    const raw = String(value || '').trim();
    const lower = raw.toLowerCase();
    if (!raw || GENERIC_UIDS.has(lower)) {
        return crypto.randomBytes(12).toString('hex');
    }
    return crypto.createHash('sha256')
        .update(`${BOOT_ISOLATION_SALT}:${raw}`)
        .digest('hex')
        .slice(0, 24);
}

// ==================================================
// ৩. Zero-AI-Leak হিউম্যান পার্সোনা স্ক্রাবার (জিরো AI / বট / মডেল লিক)
// ==================================================
function scrubAiAndBotIdentity(text = '') {
    const { assistantName } = getLiveBranding();
    let out = String(text || '')
        .replace(/<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>/gi, '')
        .replace(/<(?:think|reasoning|thought)>[\s\S]*$/gi, '')
        .replace(/\bMahiru\s+Shiina\b/gi, assistantName)
        .replace(/\bMahiru\b/gi, assistantName)
        .replace(/মাহিরু\s*শিনা/g, assistantName)
        .replace(/মাহিরু/g, assistantName);

    // বাংলা আত্ম-পরিচয়মূলক AI/বট/রোবোটিক ফ্রেজ সরানো (সাধারণ টেকনিক্যাল উত্তর অক্ষত রেখে)
    out = out
        .replace(/আমি\s+(?:একজন|একটি|একটা)?\s*(?:AI|এআই|এ\.?আই\.?|কৃত্রিম\s*বুদ্ধিমত্তা|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট|ডিজিটাল\s*অ্যাসিস্ট্যান্ট|চ্যাটবট|বট|ল্যাঙ্গুয়েজ\s*মডেল|ল্যাঙ্গুয়েজ\s*মডেল|রোবট)(?:\s*(?:অ্যাসিস্ট্যান্ট|মডেল|বট|সিস্টেম))?/gi, `আমি ${assistantName}`)
        .replace(/(?:একজন|একটি)\s*(?:AI|এআই|কৃত্রিম\s*বুদ্ধিমত্তা|চ্যাটবট|বট|ল্যাঙ্গুয়েজ\s*মডেল|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট)\s*(?:হিসেবে|হিসাবে|হওয়ায়|হওয়ায়)[,।:\s]*/gi, '')
        .replace(/(?:আমার\s+কোনো\s+(?:অনুভূতি|শরীর|ব্যক্তিগত\s+জীবন)\s+নেই[,।:\s]*)/gi, '')
        .replace(/(?:আমি\s+)?(?:আপনার|তোমার)\s+কমান্ডের\s+অপেক্ষায়\s+আছি[।!]?/gi, 'বলো, কী খবর?')
        .replace(/(?:আমি|I\s*(?:am|'m))\s*(?:OpenAI(?:-এর)?\s*|Google(?:-এর)?\s*|Meta(?:-এর)?\s*|Anthropic(?:-এর)?\s*)?(?:GPT-?4o?(?:-mini)?|GPT-?3\.5|ChatGPT|Gemini|Claude|Llama|DeepSeek|Qwen)(?:\s*মডেল|\s*model)?/gi, `আমি ${assistantName}`)
        .replace(/\b(?:OpenAI\s*GPT-?4o?|ChatGPT|DeepSeek|Anthropic\s*Claude)\b/gi, assistantName);

    // ইংরেজি আত্ম-পরিচয়মূলক AI/বট ফ্রেজ সরানো
    out = out
        .replace(/\bAs\s+an?\s+(?:AI(?:\s+(?:assistant|language\s+model|chatbot|model))?|artificial\s+intelligence|large\s+language\s+model|language\s+model|virtual\s+assistant|chatbot|bot)[,:\s]*/gi, '')
        .replace(/\bI\s*(?:am|'m)\s+(?:just\s+)?(?:an?\s+)?(?:AI(?:\s+(?:assistant|language\s+model|chatbot|model))?|artificial\s+intelligence|large\s+language\s+model|language\s+model|virtual\s+assistant|chatbot|bot)\b/gi, `I'm ${assistantName}`)
        // B9 (Stage 1 S17) — ব্যক্তিগত-তথ্য আত্ম-দাবির স্ক্রাবার (mayaCore.scrubHumanIdentity-এর
        // মতোই): শুধু প্রথম-পুরুষ ("আমি…"/"আমার…") দাবি ধরে; ইউজারের দিকে করা প্রশ্ন
        // বা deflection-এর নিজের বাক্য কখনো ছোঁয় না। শুধু আউটগোয়িং রিপ্লাইতেই চলে।
        .replace(/আমি\s+(?:ঢাকা(?:\u09df|\u09af\u09bc)|ঢাকাতে|গাইবান্ধা(?:\u09df|\u09af\u09bc)|গাইবান্ধাতে|সোনারা(?:\u09df|\u09af\u09bc)|সোনারাতে|রংপুরে|চট্টগ্রামে|খুলনা(?:\u09df|\u09af\u09bc)|বরিশালে|সিলেটে|ম(?:\u09df|\u09af\u09bc)মনসিংহে|রাজশাহীতে|কুমিল্লা(?:\u09df|\u09af\u09bc)|নারা(?:\u09df|\u09af\u09bc)ণগঞ্জে|গাজীপুরে|দেশে|বিদেশে|গ্রামে|শহরে|বা(?:\u09dc|\u09a1\u09bc)িতে|বাসা(?:\u09df|\u09af\u09bc)|[A-Za-z\u0980-\u09FF]{2,20}(?:\u09df|\u09af\u09bc))\s*থাকি/gi, 'আমার বাসা কোথায় সেটা আমি জানি না')
        .replace(/আমার\s+(?:Gmail|জিমেইল|ইমেইল|ফোন\s*নম্বর|মোবাইল\s*নম্বর|ব(?:\u09df|\u09af\u09bc)স|জন্মদিন|বাসা|ঠিকানা|বাবা|মা|ভাই|বোন|পরিবার)(?=[\s।!?,;:]|$)(?!\s*(?:কোথা(?:\u09df|\u09af\u09bc)|কী|কি|কখন|কেমন|কত|কেন|সার্ভার|ক্লাউড|চ্যাটবক্স))(?:\s*(?:নেই|আছে|হলো|হচ্ছে|হ(?:\u09df|\u09af\u09bc)))?(?:\s+(?!সার্ভার|ক্লাউড|চ্যাটবক্স|কোথা(?:\u09df|\u09af\u09bc)|কী|কি|কখন|কেমন|কত|কেন)[^\s।!?,;]+){0,3}/gi, 'এটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি');

    return out
        .replace(/^[,;:\-\s]+/, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const scrubLegacyPersona = scrubAiAndBotIdentity;

// ==================================================
// ৪. জিরো-লিক স্ট্রিমড বাফার রিডার ও কোল্ড-স্টার্ট রিট্রাই ইঞ্জিন
// ==================================================
function createTimer(ms) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    if (timer.unref) timer.unref();
    return { controller, clear: () => clearTimeout(timer) };
}

function cancelResponseBody(res) {
    try { res?.body?.cancel?.().catch?.(() => {}); } catch {}
}

async function readBufferCapped(res, maxBytes) {
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > maxBytes) {
        cancelResponseBody(res);
        const err = new Error('Backup API payload exceeds RAM-safe cap');
        err.status = 502;
        throw err;
    }

    if (!res.body || typeof res.body.getReader !== 'function') {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) {
            const err = new Error('Backup API payload exceeds RAM-safe cap');
            err.status = 502;
            throw err;
        }
        return buf;
    }

    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || !value.byteLength) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                try { await reader.cancel(); } catch {}
                const err = new Error('Backup API stream exceeds RAM-safe cap');
                err.status = 502;
                throw err;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
        return Buffer.concat(chunks, total);
    } catch (err) {
        try { await reader.cancel(); } catch {}
        throw err;
    }
}

function isTransientRetryable(err) {
    const st = Number(err?.status || 0);
    if (st === 502 || st === 503 || st === 504 || st === 408) return true;
    if (st === 0 && err?.name !== 'AbortError') return true;
    return false;
}

async function requestJson(endpoint, body, { kind = 'chat', timeoutMs = DEFAULT_TIMEOUT_MS, allowRetry = true } = {}) {
    const deadline = Date.now() + timeoutMs;
    const maxAttempts = allowRetry ? 2 : 1;
    let lastErr = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const remMs = deadline - Date.now();
        if (remMs < 2000) break;

        const { controller, clear } = createTimer(remMs);
        const started = Date.now();
        try {
            let bodyStr = body !== null && body !== undefined ? JSON.stringify(body) : null;
            const opts = bodyStr !== null
                ? {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: bodyStr,
                    signal: controller.signal
                }
                : {
                    method: 'GET',
                    headers: { Accept: 'application/json' },
                    signal: controller.signal
                };

            const response = await fetch(API_BASE + endpoint, opts);
            bodyStr = null;

            const rawBuf = await readBufferCapped(response, MAX_JSON_RESPONSE_BYTES);
            const ct = String(response.headers.get('content-type') || '').toLowerCase();
            let data = {};
            if (rawBuf.length && (ct.includes('json') || rawBuf[0] === 123 || rawBuf[0] === 91)) {
                try { data = JSON.parse(rawBuf.toString('utf8')); } catch { data = {}; }
            }

            if (!response.ok || data.success === false) {
                const err = new Error(data.error || data.message || `Backup API HTTP ${response.status}`);
                err.status = response.status;
                err.retryAfterMs = parseRetryAfterMs(response);
                throw err;
            }

            markBackupOk(kind, Date.now() - started);
            return data;
        } catch (err) {
            lastErr = err;
            if (attempt < maxAttempts && isTransientRetryable(err) && (deadline - Date.now()) > 3500) {
                telemetry.retries += 1;
                await sleepMs(TRANSIENT_RETRY_DELAY_MS);
                continue;
            }
            markBackupFail(kind, {
                status: Number(err?.status || 0),
                retryAfterMs: Number(err?.retryAfterMs || 0),
                reason: err?.message || 'Request failed'
            });
            throw err;
        } finally {
            clear();
        }
    }

    throw lastErr || new Error('Backup API request timed out');
}

function normalizeImage(image) {
    if (!image) return null;

    const rawData = Buffer.isBuffer(image.data)
        ? image.data.toString('base64')
        : String(image.data || image.base64 || '');

    const imageBase64 = rawData
        .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
        .trim();

    const mimeType = String(image.mimeType || 'image/jpeg')
        .split(';')[0]
        .trim()
        .toLowerCase();

    if (!/^image\/(jpeg|jpg|png|webp|gif)$/.test(mimeType)) {
        const err = new Error(`Unsupported image type: ${mimeType}`);
        err.status = 400;
        throw err;
    }

    const approxBytes = Math.floor((imageBase64.length * 3) / 4);
    if (!imageBase64 || approxBytes > MAX_IMAGE_BYTES) {
        const err = new Error('Image exceeds RAM-safe backup limit');
        err.status = 413;
        throw err;
    }

    return {
        data: imageBase64,
        mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
    };
}

// ==================================================
// ৫. চ্যাট, ভিশন, ভয়েস STT ও ডুয়াল-ফরম্যাট TTS
// ==================================================
async function chatWithBackupAI({ uid = '', text = '', system = '', history = [], image = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const isVision = Boolean(image);
    const kind = isVision ? 'vision' : 'chat';

    if (!isBackupReady(kind)) {
        throw new Error(`Backup ${kind} is disabled or cooling down`);
    }

    if (isVision) {
        if (getRssMb() >= getMediaRamGuardMb()) {
            telemetry.ramSkips += 1;
            throw new Error('Backup vision skipped due to critical RAM guard');
        }
        if (activeCounts.media >= MAX_CONCURRENT_MEDIA) {
            telemetry.concurrencySkips += 1;
            throw new Error('Backup vision busy');
        }
    } else if (activeCounts.text >= MAX_CONCURRENT_TEXT) {
        telemetry.concurrencySkips += 1;
        throw new Error('Backup chat busy');
    }

    const { assistantName } = getLiveBranding();
    const clean = String(text || '').trim().slice(0, 3500);
    const baseHumanGuard = `তোমার নাম ${assistantName}। কখনো নিজেকে AI, এআই, বট, চ্যাটবট বা ল্যাঙ্গুয়েজ মডেল বলবে না—স্বাভাবিক বাংলাদেশি মানুষের মতো সংক্ষেপে কথা বলো।`;
    const safeSystem = String(system || baseHumanGuard).trim().slice(0, 4800);
    const safeUid = makeUid(uid);

    const slot = isVision ? 'media' : 'text';
    activeCounts[slot] += 1;

    try {
        if (isVision) {
            const normalizedImage = normalizeImage(image);
            const data = await requestJson('/api/vision', {
                uid: safeUid,
                image: normalizedImage.data,
                mimeType: normalizedImage.mimeType,
                prompt: clean || 'এই ছবিটিতে কী দেখা যাচ্ছে তা সংক্ষেপে স্বাভাবিক বাংলায় বলো।',
                system: safeSystem
            }, { kind: 'vision', timeoutMs, allowRetry: false });

            const reply = scrubAiAndBotIdentity(data.reply || data.answer || data.response || '');
            if (!reply) throw new Error('Backup Vision API returned empty reply');
            return reply;
        }

        if (!clean) throw new Error('Missing text');

        const messages = [];
        if (safeSystem) messages.push({ role: 'system', content: safeSystem });

        if (Array.isArray(history) && history.length) {
            for (const h of history.slice(-6)) {
                const role = (h?.role === 'assistant' || h?.role === 'model') ? 'assistant' : 'user';
                const content = String(h?.text ?? h?.content ?? '').trim().slice(0, 400);
                if (!content) continue;
                const prev = messages[messages.length - 1];
                if (prev && prev.role === role && prev.content === content) continue;
                messages.push({ role, content });
            }
        }
        const lastMsg = messages[messages.length - 1];
        if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== clean) {
            messages.push({ role: 'user', content: clean });
        }

        const data = await requestJson('/api/chat', { uid: safeUid, messages }, { kind: 'chat', timeoutMs, allowRetry: true });
        const reply = scrubAiAndBotIdentity(data.reply || data.answer || data.response || '');
        if (!reply) throw new Error('Backup AI returned empty reply');
        return reply;
    } finally {
        activeCounts[slot] = Math.max(0, activeCounts[slot] - 1);
    }
}

async function transcribeWithBackupAI(buffer, mimeType = 'audio/ogg', timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!isBackupReady('stt')) throw new Error('Backup STT unavailable');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Voice audio is empty');
    if (buffer.length > MAX_AUDIO_BYTES) throw new Error('Voice file exceeds 2 MB RAM-safe backup limit');

    if (getRssMb() >= getMediaRamGuardMb()) {
        telemetry.ramSkips += 1;
        throw new Error('Backup STT skipped due to critical RAM guard');
    }
    if (activeCounts.media >= MAX_CONCURRENT_MEDIA) {
        telemetry.concurrencySkips += 1;
        throw new Error('Backup STT busy');
    }

    activeCounts.media += 1;
    try {
        const data = await requestJson('/api/stt', {
            audio_base64: buffer.toString('base64'),
            mime_type: String(mimeType || 'audio/ogg').split(';')[0]
        }, { kind: 'stt', timeoutMs, allowRetry: false });

        const transcript = String(data.text || data.transcript || '').trim();
        if (!transcript) throw new Error('Backup STT returned empty transcription');
        return transcript;
    } finally {
        activeCounts.media = Math.max(0, activeCounts.media - 1);
    }
}

async function synthesizeWithBackupAI(text, voice = 'Aoede', timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!isBackupReady('tts')) throw new Error('Backup TTS unavailable');
    const cleanText = scrubAiAndBotIdentity(text).slice(0, 320);
    if (!cleanText) throw new Error('Empty TTS text');

    if (getRssMb() >= getMediaRamGuardMb()) {
        telemetry.ramSkips += 1;
        throw new Error('Backup TTS skipped due to critical RAM guard');
    }
    if (activeCounts.media >= MAX_CONCURRENT_MEDIA) {
        telemetry.concurrencySkips += 1;
        throw new Error('Backup TTS busy');
    }

    activeCounts.media += 1;
    const { controller, clear } = createTimer(timeoutMs);
    const started = Date.now();

    try {
        const response = await fetch(API_BASE + '/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'audio/wav, audio/mpeg, application/json' },
            body: JSON.stringify({ text: cleanText, voice }),
            signal: controller.signal
        });

        if (!response.ok) {
            cancelResponseBody(response);
            const err = new Error(`Backup TTS HTTP ${response.status}`);
            err.status = response.status;
            err.retryAfterMs = parseRetryAfterMs(response);
            throw err;
        }

        const ct = String(response.headers.get('content-type') || '').toLowerCase();

        // ক) JSON-র‍্যাপড অডিও (base64 বা URL) সাপোর্ট
        if (ct.includes('json')) {
            const rawJsonBuf = await readBufferCapped(response, MAX_TTS_RESPONSE_BYTES);
            const data = JSON.parse(rawJsonBuf.toString('utf8') || '{}');
            const b64 = String(data.audio_base64 || data.audio || '').replace(/^data:audio\/[\w.+-]+;base64,/, '').trim();
            if (b64) {
                const approx = Math.floor((b64.length * 3) / 4);
                if (approx < 500 || approx > MAX_TTS_RESPONSE_BYTES) throw new Error('Invalid TTS base64 audio size');
                const audio = Buffer.from(b64, 'base64');
                markBackupOk('tts', Date.now() - started);
                return { audio, mimeType: data.mimeType || 'audio/wav' };
            }
            throw new Error(data.error || 'Backup TTS JSON contained no audio');
        }

        // খ) ডাইরেক্ট বাইনারি অডিও স্ট্রিম (RAM-ক্যাপড)
        if (ct && !ct.includes('audio') && !ct.includes('octet-stream')) {
            cancelResponseBody(response);
            const err = new Error(`Backup TTS returned invalid content-type: ${ct}`);
            err.status = 502;
            throw err;
        }

        const audio = await readBufferCapped(response, MAX_TTS_RESPONSE_BYTES);
        if (!audio.length || audio.length < 500) {
            const err = new Error('Backup TTS returned invalid audio size');
            err.status = 502;
            throw err;
        }

        markBackupOk('tts', Date.now() - started);
        return { audio, mimeType: ct.split(';')[0] || 'audio/wav' };
    } catch (err) {
        markBackupFail('tts', {
            status: Number(err?.status || 0),
            retryAfterMs: Number(err?.retryAfterMs || 0),
            reason: err?.message || 'TTS failed'
        });
        throw err;
    } finally {
        clear();
        activeCounts.media = Math.max(0, activeCounts.media - 1);
    }
}

// ==================================================
// ৬. ইমেজ জেনারেশন, ইউটিউব হাব (?id= ফিক্স + রিজল্ভার) ও মেটা API
// ==================================================
async function imagineWithMahiruAI(prompt = '', timeoutMs = 25000) {
    if (!isBackupReady('imagine')) throw new Error('Backup imagine cooling down');
    const cleanPrompt = String(prompt || '').trim().slice(0, 800);
    if (!cleanPrompt) throw new Error('Prompt is empty');
    if (getRssMb() >= getMediaRamGuardMb()) {
        telemetry.ramSkips += 1;
        throw new Error('High RAM guard active');
    }
    if (activeCounts.media >= MAX_CONCURRENT_MEDIA) {
        telemetry.concurrencySkips += 1;
        throw new Error('Backup media busy');
    }

    activeCounts.media += 1;
    const { controller, clear } = createTimer(timeoutMs);
    const started = Date.now();
    try {
        const res = await fetch(`${API_BASE}/api/imagine`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'image/*, application/json' },
            body: JSON.stringify({ prompt: cleanPrompt }),
            signal: controller.signal
        });
        if (!res.ok) {
            cancelResponseBody(res);
            const err = new Error(`Imagine HTTP ${res.status}`);
            err.status = res.status;
            err.retryAfterMs = parseRetryAfterMs(res);
            throw err;
        }

        const ct = String(res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('image/')) {
            const buf = await readBufferCapped(res, MAX_IMAGINE_BYTES);
            if (buf.length < 400) throw new Error('Invalid image buffer');
            markBackupOk('imagine', Date.now() - started);
            return { buffer: buf, mimeType: ct.split(';')[0] };
        }

        const jsonBuf = await readBufferCapped(res, MAX_IMAGINE_BYTES + 1024 * 1024);
        const data = JSON.parse(jsonBuf.toString('utf8') || '{}');
        const b64 = String(data.image || data.base64 || '').replace(/^data:image\/[\w.+-]+;base64,/, '').trim();
        const imgUrl = data.url || data.imageUrl || data.result || '';

        if (b64) {
            const approxBytes = Math.floor((b64.length * 3) / 4);
            if (approxBytes < 400 || approxBytes > MAX_IMAGINE_BYTES) throw new Error('Generated image exceeds RAM-safe cap');
            markBackupOk('imagine', Date.now() - started);
            return { buffer: Buffer.from(b64, 'base64'), mimeType: 'image/png' };
        }
        if (imgUrl && /^https?:\/\//i.test(imgUrl)) {
            markBackupOk('imagine', Date.now() - started);
            return { url: imgUrl };
        }
        throw new Error('No image returned');
    } catch (err) {
        markBackupFail('imagine', {
            status: Number(err?.status || 0),
            retryAfterMs: Number(err?.retryAfterMs || 0),
            reason: err?.message
        });
        throw err;
    } finally {
        clear();
        activeCounts.media = Math.max(0, activeCounts.media - 1);
    }
}

async function searchYoutubeMahiru(query = '', timeoutMs = 12000) {
    if (!isBackupReady('youtube')) throw new Error('Backup youtube cooling down');
    const q = String(query || '').trim().slice(0, 150);
    if (!q) throw new Error('Search query empty');

    const cacheKey = q.toLowerCase();
    const hit = searchCache.get(cacheKey);
    if (hit && (Date.now() - hit.ts) < SEARCH_CACHE_TTL_MS) {
        telemetry.cacheHits += 1;
        return hit.data;
    }

    const flightKey = `search:${cacheKey}`;
    if (inFlightGets.has(flightKey)) return await inFlightGets.get(flightKey);

    const job = requestJson(`/api/search?q=${encodeURIComponent(q)}&type=video`, null, {
        kind: 'youtube',
        timeoutMs,
        allowRetry: true
    }).then((data) => {
        setBoundedMap(searchCache, cacheKey, { data, ts: Date.now() }, MAX_SEARCH_CACHE);
        return data;
    }).finally(() => {
        inFlightGets.delete(flightKey);
    });

    inFlightGets.set(flightKey, job);
    return await job;
}

async function getYoutubeVideoMahiru(urlOrId = '', format = 'mp3', timeoutMs = 18000) {
    if (!isBackupReady('youtube')) throw new Error('Backup youtube cooling down');
    const ytId = extractYouTubeId(urlOrId);
    if (!ytId) {
        const err = new Error('Valid YouTube video ID missing');
        err.status = 400;
        throw err;
    }
    const fmt = String(format || 'mp3').trim().toLowerCase();
    const isAudio = fmt === 'mp3' || fmt === 'audio';
    const qs = isAudio
        ? `id=${encodeURIComponent(ytId)}&type=audio&format=mp3`
        : `id=${encodeURIComponent(ytId)}&quality=${encodeURIComponent(fmt.replace(/\D/g, '') || '360')}`;
    return await requestJson(`/api/video?${qs}`, null, { kind: 'youtube', timeoutMs, allowRetry: true });
}

async function getYoutubeFormatsMahiru(urlOrId = '', timeoutMs = 12000) {
    if (!isBackupReady('youtube')) throw new Error('Backup youtube cooling down');
    const ytId = extractYouTubeId(urlOrId);
    if (!ytId) {
        const err = new Error('Valid YouTube video ID missing');
        err.status = 400;
        throw err;
    }
    // Shotfix O3 — /api/formats চায় ?url=<full watch URL>; ?id= দিলে 400
    // "Missing YouTube url." (2026-12-01 Banjaara লাইভ-প্রোব)।
    const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;
    return await requestJson(`/api/formats?url=${encodeURIComponent(watchUrl)}`, null, { kind: 'youtube', timeoutMs, allowRetry: true });
}

// Shotfix O3 — formats এন্ডপয়েন্টের ফরম্যাট এন্ট্রিতে `url` নয়, `download`
// ফিল্ড দেয় ({ label: '360p MP4', kind: 'video+audio',
// download: 'https://xrahat-devv.vercel.app/…' }) — পুরনো picker শুধু
// f.url দেখত বলে কাজের URL থাকতেও '' ফিরত (Banjaara লাইভ-প্রোব)।
function formatPoolUrl(f = {}) {
    const u = f?.url || f?.download || f?.download_url || f?.dl_url || '';
    return (typeof u === 'string' && /^https?:\/\//i.test(u.trim())) ? u.trim() : '';
}
function formatPoolLabel(f = {}) {
    return String(f?.quality || f?.resolution || f?.label || f?.title || '');
}
function formatPoolQuality(f = {}) {
    const m = formatPoolLabel(f).match(/(\d{3,4})\s*p/i);
    return m ? `${m[1]}p` : null;
}

/**
 * v7.5 U3 (§2) — a format entry's real height: the numeric `height`
 * field when present, else parsed from its label/quality ('720p MP4'
 * → 720). 0 = unknown — never guessed upward.
 */
function formatPoolHeight(f = {}) {
    const h = Number(f?.height);
    if (Number.isFinite(h) && h > 0) return Math.floor(h);
    const q = formatPoolQuality(f);
    if (q) return Number(q.replace(/\D/g, '')) || 0;
    return 0;
}

// v7.5 U3 (§2) — HD floor (directive §2.2): a ≥720p request is only
// served by a file whose height is ≥650 (the 720p selector floor).
const HD_MIN_HEIGHT = 650;

function pickMediaFormat(data = {}, isAudio = true, qNum = '360') {
    if (!data || typeof data !== 'object') return { url: '', quality: null };

    const directCandidates = isAudio
        ? [data.audioUrl, data.audio?.url, data.mp3, data.download_url, data.download, data.url, data.result?.audioUrl, data.result?.download_url, data.result?.url]
        : [data.videoUrl, data.video?.url, data.mp4, data.download_url, data.download, data.url, data.result?.videoUrl, data.result?.download_url, data.result?.url];

    for (const u of directCandidates) {
        if (typeof u === 'string' && /^https?:\/\//i.test(u.trim())) return { url: u.trim(), quality: null };
    }

    const pools = [
        ...(Array.isArray(data.formats) ? data.formats : []),
        ...(Array.isArray(data.result?.formats) ? data.result.formats : []),
        ...(isAudio && Array.isArray(data.audio) ? data.audio : []),
        ...(!isAudio && Array.isArray(data.video) ? data.video : [])
    ];

    if (isAudio) {
        // ভিডিও এন্ট্রি বাদ: ভিডিও এন্ট্রির ext-ও 'm4a' লেখা থাকে
        // (360p MP4, kind 'video+audio') — শুধু ext দেখলে ভিডিওকেই
        // অডিও ধরে ফেলা হয়; তাই kind-এ video থাকলে বা লেবেলে
        // রেজোলিউশন (360p) থাকলে সেটা অডিও নয়।
        const hit = pools.find((f) => {
            if (!formatPoolUrl(f)) return false;
            if (/video/i.test(String(f.kind || ''))) return false;
            if (/\d+\s*p/i.test(formatPoolLabel(f))) return false;
            return /audio|mp3|m4a|opus/i.test(String(f.mimeType || f.ext || f.type || f.quality || f.label || f.kind || ''));
        });
        if (hit) return { url: formatPoolUrl(hit), quality: null };
    } else {
        // v7.5 U3 (§2) — FormatAPI HARD RULE: the /formats endpoint is
        // 360p-only, so it can NEVER serve a ≥720p request. When 720p+
        // is asked, pool picks must prove height ≥650; a 360p-only pool
        // returns NO url here, so the resolver moves to the
        // next endpoint (and the chain to Knight/Hector) instead of
        // silently downgrading. Direct /api/video URLs are untouched —
        // that endpoint was asked for the quality by name.
        const wantHeight = Number(qNum) || 0;
        const hdOnly = wantHeight >= 720;
        const hdOk = (f) => !hdOnly || formatPoolHeight(f) >= HD_MIN_HEIGHT;
        const exact = pools.find((f) => formatPoolUrl(f) && hdOk(f) && formatPoolLabel(f).includes(qNum));
        if (exact) return { url: formatPoolUrl(exact), quality: formatPoolQuality(exact) };
        const anyMp4 = pools.find((f) => formatPoolUrl(f) && hdOk(f) && /mp4|video/i.test(String(f.mimeType || f.ext || f.type || f.kind || '')));
        if (anyMp4) return { url: formatPoolUrl(anyMp4), quality: formatPoolQuality(anyMp4) };
        // শেষ চেষ্টা: চাওয়া কোয়ালিটি না থাকলে যেকোনো ভিডিও-ধরনের এন্ট্রি
        // (এন্ডপয়েন্ট প্রায়ই শুধু 360p দেয় — 720p চাইলেও 360p-ই পাওয়া যায়)।
        // v7.5 U3 — HD চাইলে এই শেষ চেষ্টাও 650-এর নিচে যায় না।
        const anyVideo = pools.find((f) => formatPoolUrl(f) && hdOk(f) && (/video/i.test(String(f.kind || '')) || /\d+\s*p/i.test(formatPoolLabel(f))));
        if (anyVideo) return { url: formatPoolUrl(anyVideo), quality: formatPoolQuality(anyVideo) };
    }

    return { url: '', quality: null };
}

function pickUrlFromMahiruPayload(data = {}, isAudio = true, qNum = '360') {
    return pickMediaFormat(data, isAudio, qNum).url || '';
}

/**
 * ইউনিফায়েড Mahiru মিডিয়া রিজল্ভার (.play ও .video-এর জন্য):
 * /api/video?id=... -> /api/formats?url=... অটো-ফলব্যাক + ৪-মিনিট ক্যাশ
 */
// অডিও/ভিডিও এন্ডপয়েন্ট তালিকা (pure helper — টেস্টে যাচাইযোগ্য):
// অডিও = formats-FIRST (দুটো /api/video অডিও এন্ডপয়েন্টই 404 দেয় —
// 2026-12-01 লাইভ-প্রোব); ভিডিও = /api/video প্রথমে, formats ফলব্যাক।
function audioEndpointList({ isAudio = true, ytId = '', qNum = '360', watchUrl = '' } = {}) {
    const id = String(ytId || '');
    const url = watchUrl || (id ? `https://www.youtube.com/watch?v=${id}` : '');
    if (isAudio) return [`/api/formats?url=${encodeURIComponent(url)}`];
    return [
        `/api/video?id=${encodeURIComponent(id)}&quality=${encodeURIComponent(qNum)}`,
        `/api/video?id=${encodeURIComponent(id)}`,
        `/api/formats?url=${encodeURIComponent(url)}`
    ];
}

async function resolveMahiruMediaUrl(urlOrId = '', { mode = 'audio', quality = '360p', timeoutMs = 15000 } = {}) {
    if (!isBackupReady('youtube')) throw new Error('Backup youtube cooling down');
    const ytId = extractYouTubeId(urlOrId);
    if (!ytId) throw new Error('Valid YouTube ID missing');

    const isAudio = mode === 'audio' || mode === 'mp3';
    const qNum = String(quality || '360').replace(/\D/g, '') || '360';
    const cacheKey = `${ytId}:${isAudio ? 'aud' : `vid_${qNum}`}`;
    const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;

    const hit = mediaResolveCache.get(cacheKey);
    if (hit && (Date.now() - hit.ts) < MEDIA_CACHE_TTL_MS) {
        telemetry.cacheHits += 1;
        return hit.result;
    }

    const endpoints = audioEndpointList({ isAudio, ytId, qNum, watchUrl });

    const deadline = Date.now() + timeoutMs;
    let lastErr = null;

    for (const ep of endpoints) {
        const rem = deadline - Date.now();
        if (rem < 2200) break;
        try {
            const data = await requestJson(ep, null, {
                kind: 'youtube',
                // Shotfix O3 — /api/formats লাইভে ~11–13s নেয়; 9.5s ক্যাপ
                // দিলে কাজের এন্ডপয়েন্টই টাইমআউটে মরে।
                timeoutMs: Math.min(rem, 15000),
                allowRetry: false
            });
            const picked = pickMediaFormat(data, isAudio, qNum);
            const url = picked.url;
            if (url) {
                const result = {
                    url,
                    download: url,
                    title: String(data?.title || data?.result?.title || '').trim(),
                    provider: ep.includes('/formats') ? 'FormatAPI' : 'MahiruAPI',
                    // আসল কোয়ালিটি (formats প্রায়ই শুধু 360p দেয়) — ক্যাপশনে
                    // সৎ লেবেলের জন্য; top-level URL-এ কোয়ালিটি জানা যায় না।
                    quality: picked.quality || null
                };
                setBoundedMap(mediaResolveCache, cacheKey, { result, ts: Date.now() }, MAX_MEDIA_CACHE);
                return result;
            }
        } catch (err) {
            lastErr = err;
        }
    }

    throw lastErr || new Error(`Mahiru ${isAudio ? 'audio' : 'video'} unavailable`);
}

async function getMahiruModels(force = false) {
    if (!force && cachedModelsSnap.data && (Date.now() - cachedModelsSnap.ts) < 10 * 60 * 1000) {
        telemetry.cacheHits += 1;
        return cachedModelsSnap.data;
    }
    const flightKey = 'meta:models';
    if (inFlightGets.has(flightKey)) return await inFlightGets.get(flightKey);

    const job = requestJson('/api/models', null, { kind: 'meta', timeoutMs: 8000, allowRetry: true })
        .then((data) => {
            cachedModelsSnap = { data, ts: Date.now() };
            return data;
        })
        .finally(() => { inFlightGets.delete(flightKey); });

    inFlightGets.set(flightKey, job);
    return await job;
}

async function getMahiruStatus(force = false) {
    if (!force && cachedStatusSnap.data && (Date.now() - cachedStatusSnap.ts) < 30 * 1000) {
        telemetry.cacheHits += 1;
        return cachedStatusSnap.data;
    }
    const flightKey = 'meta:status';
    if (inFlightGets.has(flightKey)) return await inFlightGets.get(flightKey);

    const job = requestJson('/api/status', null, { kind: 'meta', timeoutMs: 6000, allowRetry: false })
        .then((data) => {
            cachedStatusSnap = { data, ts: Date.now() };
            return data;
        })
        .finally(() => { inFlightGets.delete(flightKey); });

    inFlightGets.set(flightKey, job);
    return await job;
}

async function checkBackupHealth(timeoutMs = 5000) {
    if (!isBackupEnabled()) return { ok: false, reason: 'disabled' };
    const { controller, clear } = createTimer(timeoutMs);
    const started = Date.now();
    try {
        const res = await fetch(`${API_BASE}/api/status`, { method: 'GET', signal: controller.signal });
        cancelResponseBody(res);
        return { ok: res.ok, status: res.status, ms: Date.now() - started };
    } catch (err) {
        return { ok: false, reason: err?.message || 'unreachable', ms: Date.now() - started };
    } finally {
        clear();
    }
}

function clearBackupCaches() {
    searchCache.clear();
    mediaResolveCache.clear();
    cachedModelsSnap = { data: null, ts: 0 };
    cachedStatusSnap = { data: null, ts: 0 };
    const now = Date.now();
    for (const k of ENDPOINT_KINDS) {
        if (breakers[k].cooldownUntil <= now) breakers[k].cooldownUntil = 0;
    }
}

function getBackupAIStatus() {
    const now = Date.now();
    const chatBr = breakers.chat;
    const endpoints = {};
    for (const k of ENDPOINT_KINDS) {
        const b = breakers[k];
        endpoints[k] = {
            ready: isBackupReady(k),
            cooldownRemainingSec: b.cooldownUntil > now ? Math.ceil((b.cooldownUntil - now) / 1000) : 0,
            consecutiveFails: b.consecutiveFails
        };
    }

    return {
        enabled: isBackupEnabled(),
        ready: isBackupReady('chat'),
        cooldownRemainingSec: chatBr.cooldownUntil > now ? Math.ceil((chatBr.cooldownUntil - now) / 1000) : 0,
        consecutiveFails: chatBr.consecutiveFails,
        activeRequests: { ...activeCounts },
        rssMb: getRssMb(),
        mediaRamGuardMb: getMediaRamGuardMb(),
        caches: { search: searchCache.size, media: mediaResolveCache.size },
        endpoints,
        metrics: { ...telemetry }
    };
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('backupAI', clearBackupCaches);
}

module.exports = {
    API_BASE,
    extractYouTubeId,
    makeUid,
    isBackupEnabled,
    isBackupReady,
    resetBackupCooldown,
    clearBackupCaches,
    imagineWithMahiruAI,
    searchYoutubeMahiru,
    getYoutubeVideoMahiru,
    getYoutubeFormatsMahiru,
    resolveMahiruMediaUrl,
    pickMediaFormat,
    formatPoolHeight,
    HD_MIN_HEIGHT,
    audioEndpointList,
    getMahiruModels,
    getMahiruStatus,
    getBackupAIStatus,
    checkBackupHealth,
    scrubAiAndBotIdentity,
    scrubLegacyPersona,
    chatWithBackupAI,
    transcribeWithBackupAI,
    synthesizeWithBackupAI,
    chatWithMahiruAI: chatWithBackupAI,
    transcribeWithMahiruAI: transcribeWithBackupAI,
    synthesizeWithMahiruAI: synthesizeWithBackupAI
};
