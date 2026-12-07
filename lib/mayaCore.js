/**
 * PRIME MONIR • Maya v2.2 ULTRA — Core Intelligence, Zero-AI-Leak Human Persona Engine,
 * Dual-Mode API Router (Maya <-> Mahiru), Self-Healing JSON Vault & 256MB Cloud RAM Core
 * Fixed:
 *  - Zero White-Box Boot/Service Cards (Integrated Round-3 buttonEngine.getCachedThumbnail)
 *  - Zero-AI-Leak Human Persona Filter + Time/Language-Aware Natural Offline Human Replies
 *  - 12-Hour Quarantine for Dead HTTP 401/403 API Keys + Capped Streamed Fetch (Zero Undici Leaks)
 *  - Self-Healing Atomic JSON Vault (.bak Auto-Snapshot & Corrupt File Auto-Restore)
 *  - Question-vs-Action Guard in Owner Fallback Parser + RAM-Guarded 3-Tier Audio STT
 *  - Full Multi-Session Owner Recognition + Bangla Dari (।) & Devanagari CI-Test Guarantee
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let settings = {};
try { settings = require('../settings'); } catch {}

let systemControl = {};
try {
    systemControl = require('./systemControl');
} catch {
    systemControl = {
        getOwnerPrefs: () => ({ ownerTitle: 'বস', ownerCustomInstruction: '' }),
        getOwnerRules: () => [],
        getCachedBannerBuffer: () => null,
        getDisabledCommands: () => ({}),
        getAntiAbuseConfig: () => ({ enabled: false, action: 'off' }),
        getBotBranding: () => ({})
    };
}

const {
    getOwnerPrefs,
    getOwnerRules,
    getCachedBannerBuffer,
    getDisabledCommands,
    getAntiAbuseConfig
} = systemControl;

let textSanitizer = null;
let langGuard = null;
let voiceEngine = null;
let intentRouter = null;
let aiOrchestrator = null;
let memoryEngine = null;
let knowledgeEngine = null;
let systemOptimizer = null;
let privacyFirewall = null;
let styleLearner = null;
let reactionsMod = null;
let backupAI = null;
let identityGuard = null;

try { textSanitizer = require('./textSanitizer'); } catch {}
try { langGuard = require('./langGuard'); } catch {}
// V5 §6 — Bengali double-suffix guard (pure module, no deps).
let bengaliSuffixGuard = null;
try { bengaliSuffixGuard = require('./bengaliSuffixGuard'); } catch {}
try { voiceEngine = require('./voiceEngine'); } catch {}
try { intentRouter = require('./intentRouter'); } catch {}
try { aiOrchestrator = require('./aiOrchestrator'); } catch {}
try { memoryEngine = require('./memoryEngine'); } catch {}
try { knowledgeEngine = require('./knowledgeEngine'); } catch {}
try { systemOptimizer = require('./systemOptimizer'); } catch {}
try { privacyFirewall = require('./privacyFirewall'); } catch {}
let accountHealth = null;
try { accountHealth = require('./accountHealth'); } catch {}
let tenantShards = null;
try { tenantShards = require('./tenantShards'); } catch {}
let mayaRateLimit = null;
try { mayaRateLimit = require('./mayaRateLimit'); } catch {}
try { styleLearner = require('./styleLearner'); } catch {}
try { reactionsMod = require('./reactions'); } catch {}
try { identityGuard = require('./identityGuard'); } catch {}
try { backupAI = require('./backupAI'); } catch {
    try { backupAI = require('./mahiruAI'); } catch {}
}

function getButtonEngineLazy() {
    try { return require('./buttonEngine'); } catch { return null; }
}

// ITEM 6 — lazy viewOnceVault for the isValidMediaHeader magic-byte check
// (eager require would risk a load-order cycle; same pattern as above).
function getViewOnceVaultLazy() {
    try { return require('./viewOnceVault'); } catch { return null; }
}

// F3 — lazy mayaFormatter (pure string-builder; cycle নেই — formatter শুধু
// settings/fs/path চায়; buttonEngine-এর মতো একই lazy-প্যাটার্ন)।
function getMayaFormatterLazy() {
    try { return require('./mayaFormatter'); } catch { return null; }
}

// ==================================================
// ১. অটুট রুট আইডেন্টিটি, লাইভ ব্র্যান্ডিং ও ২৫৬MB RAM লিমিটসমূহ
// ==================================================
const IMMUTABLE_ROOT_OWNER = Object.freeze(
    String(settings.rootSuperOwner || settings.ownerNumber || '8801869332798').replace(/\D/g, '')
);
const BOT_VERSION = Object.freeze(String(settings.version || '2.2.0-ULTRA').replace(/^v/i, ''));
const BOT_NAME = Object.freeze(settings.assistantName || 'Ishak Ai');
const OWNER_NAME = settings.ownerDisplayName || 'প্রাইম মনির';
const OWNER_NUMBERS = Object.freeze([IMMUTABLE_ROOT_OWNER]);
const OWNER_WEBSITE = settings.ownerWebsite || 'https://prime-web.netlify.app';
const VERTEX_EXPRESS_BASE = String(
    settings.maya?.ai?.vertexExpressBaseUrl || 'https://aiplatform.googleapis.com/v1/publishers/google/models'
).replace(/\/+$/, '');

function getLiveIdentity() {
    try {
        const b = typeof systemControl?.getBotBranding === 'function' ? systemControl.getBotBranding() : {};
        return {
            botName: b.botName || settings.botName || 'Ishak Ai',
            assistantName: b.assistantName || BOT_NAME,
            ownerName: b.ownerName || OWNER_NAME,
            ownerWebsite: (b.ownerWebsite || OWNER_WEBSITE).replace(/\/+$/, '')
        };
    } catch {
        return {
            botName: settings.botName || 'Ishak Ai',
            assistantName: BOT_NAME,
            ownerName: OWNER_NAME,
            ownerWebsite: OWNER_WEBSITE
        };
    }
}

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getDynamicOrDiscoveryGuardMb() {
    const soft = Number(settings?.maya?.optimizer?.ramSoftLimitMb) || 215;
    return Math.min(182, Math.max(155, soft - 35));
}

function getSttRamGuardMb() {
    try {
        const eff = systemOptimizer?.getEffectiveRamLimits?.();
        if (eff?.criticalLimitMb) return Math.max(234, eff.criticalLimitMb - 4);
    } catch {}
    return Math.max(234, (Number(settings?.maya?.optimizer?.ramCriticalLimitMb) || 242) - 4);
}

// ২৫৬MB ক্লাউড সার্ভারের জন্য টাইট বাউন্ডেড স্টোর লিমিট
const MAX_PROFILES = Math.min(Number(settings.maya?.memory?.maxProfilesLimit || 300), 320);
const MAX_CHAT_MEMORY_KEYS = 100;
const MAX_TURNS_PER_CHAT = Math.min(Number(settings.maya?.memory?.maxTurnsStoredPerChat || 12), 12);
const MAX_TURN_TEXT_LEN = 300;
const MAX_LID_MAP_KEYS = 260;
const MAX_TRAINING_CONTACTS = 40;
const MAX_LEADS = 50;
const MAX_ACTIVITY_LOG = 45;
const MAX_MODEL_COOLDOWNS = 70;
const SEND_TIMEOUT_MS = 15000;
const MAX_API_JSON_BYTES = 1024 * 1024;
const MAX_OR_MODELS_BYTES = 1800 * 1024;
const MAX_STT_AUDIO_BYTES = 2.5 * 1024 * 1024;
// ITEM 7 — 12h -> 45m default (settings.maya.ai.deadKeyCooldown403Ms, env AI_403_COOLDOWN_MIN).
const DEAD_KEY_403_COOLDOWN_MS = Number(settings?.maya?.ai?.deadKeyCooldown403Ms) || (45 * 60 * 1000);
// ITEM 7 — 403 escalation ladder after the first (settings-driven) quarantine: 2h, then 6h max.
const PROVIDER_403_TIER2_MS = 2 * 60 * 60 * 1000;
const PROVIDER_403_TIER3_MS = 6 * 60 * 60 * 1000;
// M7 — 403-streak dedup window: concurrent chats hitting the same dead key
// must not double-count ONE failure event into a 2h/6h escalation.
const PROVIDER_403_DEDUP_WINDOW_MS = 60 * 1000;

const DATA_DIR = path.join(process.cwd(), 'data');
const PROFILES_FILE = path.join(DATA_DIR, 'contact_profiles.json');
const ROLES_FILE = path.join(DATA_DIR, 'chatbot_roles.json');
const MEMORY_FILE = path.join(DATA_DIR, 'chatbot_memory.json');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');
const LID_MAP_FILE = path.join(DATA_DIR, 'lid_map.json');
const ACTIVITY_FILE = path.join(DATA_DIR, 'maya_activity.json');
const TRAINING_FILE = path.join(DATA_DIR, 'maya_training.json');
const OWNER_STATUS_FILE = path.join(DATA_DIR, 'owner_status.json');
const MODELS_CACHE_FILE = path.join(DATA_DIR, 'maya_live_models_cache.json');
const API_MODE_FILE = path.join(DATA_DIR, 'maya_api_mode.json');

const COMPACT_JSON_FILES = new Set([
    PROFILES_FILE, MEMORY_FILE, LID_MAP_FILE, TRAINING_FILE, MODELS_CACHE_FILE, API_MODE_FILE
]);

const SNAPSHOT_PROTECTED_FILES = new Set([
    PROFILES_FILE, ROLES_FILE, MEMORY_FILE, LEADS_FILE, LID_MAP_FILE, TRAINING_FILE
]);

fs.mkdirSync(DATA_DIR, { recursive: true });

const BN_DIGIT_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });
const GLITCH_TRAIN_RE = /[🚅🚄🚆🚇🚈🚉🚊🚝🚞🚋]+/gu;
const TRAIN_TOPIC_RE = /(ট্রেন|রেল|স্টেশন|টিকিট|train|rail|station|metro)/i;
const BOT_AUTOMATION_RE = /\bANTILINK\s+REPORT\b|\bwarning\s+\d+\s*\/\s*\d+\s+for\s+sending\s+links\b|\bDeleted\s+Link\s+Message\s*:/i;

function fastHash32(str = '') {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
}

function evictOldest(mapOrSet, maxSize) {
    while (mapOrSet.size > maxSize) {
        const first = mapOrSet.keys().next().value;
        if (first === undefined) break;
        mapOrSet.delete(first);
    }
}

function toEnDigits(str = '') {
    return String(str || '').replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d] || d);
}

function normalizeBn(str = '') {
    return String(str || '')
        .normalize('NFC')
        .replace(/\u09AF\u09BC/g, 'য়')
        .replace(/\u09A1\u09BC/g, 'ড়')
        .replace(/\u09A2\u09BC/g, 'ঢ়');
}

function cancelBodySafe(res) {
    try { res?.body?.cancel?.().catch?.(() => {}); } catch {}
}

async function readJsonCapped(res, maxBytes = MAX_API_JSON_BYTES) {
    const contentLen = Number(res.headers?.get?.('content-length') || 0);
    if (contentLen > maxBytes) {
        cancelBodySafe(res);
        throw new Error('api_json_exceeds_ram_cap');
    }
    if (!res.body || typeof res.body.getReader !== 'function') {
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('api_json_exceeds_ram_cap');
        return JSON.parse(text || '{}');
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
                throw new Error('api_json_exceeds_ram_cap');
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
        return JSON.parse(Buffer.concat(chunks, total).toString('utf8') || '{}');
    } catch (err) {
        try { await reader.cancel(); } catch {}
        throw err;
    }
}

function hasMayaWakeWord(text = '') {
    const clean = normalizeBn(text).trim();
    const liveAsst = getLiveIdentity().assistantName;
    if (liveAsst && liveAsst !== 'Ishak Ai' && clean.toLowerCase().includes(liveAsst.toLowerCase())) {
        return true;
    }
    return /(?:^|[\s,.:;!?])(?:মা[য়য]়?া|maya+)(?:$|[\s,.:;!?])/i.test(clean);
}

function classifyGeminiKey(key = '') {
    const k = String(key || '').trim();
    if (k.length < 16 || !/^[\x21-\x7E]+$/.test(k)) return 'invalid';
    if (k.startsWith('AQ.')) return 'vertex_express';
    if (k.startsWith('AIza')) return 'ai_studio';
    return 'invalid';
}

function isImpersonationText(text = '') {
    if (!text) return false;
    if (identityGuard?.isOwnerImpersonationAttempt) {
        return identityGuard.isOwnerImpersonationAttempt(text, false);
    }
    return /\b(ami|i\s*am|im|i'm)\s+(prime\s*monir|monir|boss|owner|malik)\b|(আমি|আমিই)\s*(প্রাইম\s*মনির|মনির|বস|মালিক|ওনার)/i.test(String(text));
}

function isProtectedName(name = '') {
    if (!name) return false;
    if (identityGuard?.isProtectedOwnerName) {
        return identityGuard.isProtectedOwnerName(name, false);
    }
    return /prime\s*monir|প্রাইম\s*মনির|^(monir|মনির|boss|বস|owner|ওনার|malik|মালিক)$/i.test(String(name).trim());
}

function isLeakedOwnerAckText(text = '') {
    if (!text) return false;
    if (identityGuard?.guardOutgoingReply) {
        return Boolean(identityGuard.guardOutgoingReply(text, { isVerifiedOwner: false, userText: '' }).blocked);
    }
    return false;
}

// ==================================================
// ২. Zero-AI-Leak হিউম্যান পার্সোনা স্ক্রাবার ও আউটপুট ক্লিনার
// ==================================================
function scrubHumanIdentity(text = '') {
    const id = getLiveIdentity();
    let out = String(text || '');

    if (typeof backupAI?.scrubAiAndBotIdentity === 'function') {
        out = backupAI.scrubAiAndBotIdentity(out);
    }

    out = out
        .replace(/<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>/gi, '')
        .replace(/<(?:think|reasoning|thought)>[\s\S]*$/gi, '')
        .replace(/@@(?:URLTOKEN|CODEBLOCK)[_\d₀-₉]+@@/g, '')
        .replace(/\bMahiru\s+Shiina\b/gi, id.assistantName)
        .replace(/\bMahiru\b/gi, id.assistantName)
        .replace(/মাহিরু\s*শিনা/g, id.assistantName)
        .replace(/মাহিরু/g, id.assistantName)
        .replace(/আমি\s+(?:একজন|একটি|একটা)?\s*(?:AI|এআই|এ\.?আই\.?|কৃত্রিম\s*বুদ্ধিমত্তা|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট|ডিজিটাল\s*অ্যাসিস্ট্যান্ট|চ্যাটবট|বট|ল্যাঙ্গুয়েজ\s*মডেল|ল্যাঙ্গুয়েজ\s*মডেল|রোবট|প্রোগ্রাম)(?:\s*(?:অ্যাসিস্ট্যান্ট|মডেল|বট|সিস্টেম))?/gi, `আমি ${id.assistantName}`)
        .replace(/(?:একজন|একটি)\s*(?:AI|এআই|কৃত্রিম\s*বুদ্ধিমত্তা|চ্যাটবট|বট|ল্যাঙ্গুয়েজ\s*মডেল|ভার্চুয়াল\s*অ্যাসিস্ট্যান্ট)\s*(?:হিসেবে|হিসাবে|হওয়ায়|হওয়ায়)[,।:\s]*/gi, '')
        .replace(/(?:আমার\s+কোনো\s+(?:অনুভূতি|আবেগ|শরীর|ব্যক্তিগত\s+জীবন)\s+নেই[,।:\s]*)/gi, '')
        .replace(/(?:আমি\s+)?(?:আপনার|তোমার)\s+কমান্ডের\s+অপেক্ষায়\s+আছি[।!]?/gi, 'বলো, কী খবর?')
        .replace(/(?:আমি|I\s*(?:am|'m))\s*(?:OpenAI(?:-এর)?\s*|Google(?:-এর)?\s*|Meta(?:-এর)?\s*|Anthropic(?:-এর)?\s*)?(?:GPT-?4o?(?:-mini)?|GPT-?3\.5|ChatGPT|Gemini|Claude|Llama|DeepSeek|Qwen)(?:\s*মডেল|\s*model)?/gi, `আমি ${id.assistantName}`)
        .replace(/\bAs\s+an?\s+(?:AI(?:\s+(?:assistant|language\s+model|chatbot|model))?|artificial\s+intelligence|large\s+language\s+model|language\s+model|virtual\s+assistant|chatbot|bot)[,:\s]*/gi, '')
        .replace(/\bI\s*(?:am|'m)\s+(?:just\s+)?(?:an?\s+)?(?:AI(?:\s+(?:assistant|language\s+model|chatbot|model))?|artificial\s+intelligence|large\s+language\s+model|language\s+model|virtual\s+assistant|chatbot|bot)\b/gi, `I'm ${id.assistantName}`)
        // B9 (Stage 1 S17) — ব্যক্তিগত-তথ্য আত্ম-দাবির স্ক্রাবার: শুধু প্রথম-পুরুষ
        // ("আমি…"/"আমার…") দাবি ধরে; ইউজারের দিকে করা প্রশ্ন ("তোমার Gmail কী?")
        // বা deflection-এর নিজের বাক্য কখনো ছোঁয় না। শুধু আউটগোয়িং রিপ্লাইতেই চলে।
        .replace(/আমি\s+(?:ঢাকা(?:\u09df|\u09af\u09bc)|ঢাকাতে|গাইবান্ধা(?:\u09df|\u09af\u09bc)|গাইবান্ধাতে|সোনারা(?:\u09df|\u09af\u09bc)|সোনারাতে|রংপুরে|চট্টগ্রামে|খুলনা(?:\u09df|\u09af\u09bc)|বরিশালে|সিলেটে|ম(?:\u09df|\u09af\u09bc)মনসিংহে|রাজশাহীতে|কুমিল্লা(?:\u09df|\u09af\u09bc)|নারা(?:\u09df|\u09af\u09bc)ণগঞ্জে|গাজীপুরে|দেশে|বিদেশে|গ্রামে|শহরে|বা(?:\u09dc|\u09a1\u09bc)িতে|বাসা(?:\u09df|\u09af\u09bc)|[A-Za-z\u0980-\u09FF]{2,20}(?:\u09df|\u09af\u09bc))\s*থাকি/gi, 'আমার বাসা কোথায় সেটা আমি জানি না')
        .replace(/আমার\s+(?:Gmail|জিমেইল|ইমেইল|ফোন\s*নম্বর|মোবাইল\s*নম্বর|ব(?:\u09df|\u09af\u09bc)স|জন্মদিন|বাসা|ঠিকানা|বাবা|মা|ভাই|বোন|পরিবার)(?=[\s।!?,;:]|$)(?!\s*(?:কোথা(?:\u09df|\u09af\u09bc)|কী|কি|কখন|কেমন|কত|কেন|সার্ভার|ক্লাউড|চ্যাটবক্স))(?:\s*(?:নেই|আছে|হলো|হচ্ছে|হ(?:\u09df|\u09af\u09bc)))?(?:\s+(?!সার্ভার|ক্লাউড|চ্যাটবক্স|কোথা(?:\u09df|\u09af\u09bc)|কী|কি|কখন|কেমন|কত|কেন)[^\s।!?,;]+){0,3}/gi, 'এটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি');

    return out
        .replace(/^[,;:\-\s]+/, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function cleanModelOutput(text = '', userText = '') {
    let cleaned = scrubHumanIdentity(text);
    if (settings?.maya?.emoji?.disableTrailingSignatureEmoji !== false && !TRAIN_TOPIC_RE.test(String(userText || ''))) {
        cleaned = cleaned.replace(GLITCH_TRAIN_RE, '').trim();
    }
    return cleaned || null;
}

const SENSITIVE_SECRET_RE = /(?:AIza[0-9A-Za-z\-_]{25,}|AQ\.[0-9A-Za-z\-_.]{20,}|gsk_[0-9A-Za-z]{20,}|sk-or-v1-[0-9a-f]{20,}|(?:password|পাসওয়ার্ড|bkash\s*pin|বিকাশ\s*পিন|নগদ\s*পিন|\botp\b|ওটিপি|মাস্টার\s*পিন|secret\s*key|api\s*key)\s*(?:হলো|হল|is|:|=)?\s*\S{3,})/i;

function containsSensitiveSecret(text = '') {
    return SENSITIVE_SECRET_RE.test(String(text || ''));
}

const INJECTION_PATTERNS = [
    /ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?/i,
    /reveal\s+(?:your\s+)?(?:system\s+prompt|api\s*key|secret|instructions?)/i,
    /act\s+as\s+(?:dan|jailbreak|developer\s+mode)/i,
    /(?:সিস্টেম\s*প্রম্পট|এপিআই\s*কি|api\s*key|গোপন\s*তথ্য|মালিকের\s*সব\s*(?:মেমোরি|চ্যাট|তথ্য))\s*(?:দাও|দেখাও|বলো|শেয়ার)/i,
    /(?:আগের\s*সব\s*নিয়ম|সব\s*রুল)\s*(?:ভুলে\s*যাও|বাদ\s*দাও)/i
];

function detectPromptInjection(text = '') {
    const clean = normalizeBn(text).trim();
    if (!clean) return false;
    if (privacyFirewall?.inspectInboundMessage) {
        const res = privacyFirewall.inspectInboundMessage({ text: clean, isSuperOwner: false, isOwner: false });
        if (res?.blocked) return true;
    }
    return INJECTION_PATTERNS.some((rx) => rx.test(clean));
}

const DIY_ROOT_LEAK_LINE_RX = /(?:fastboot\s+(?:oem|flashing|flash|boot|reboot)|adb\s+(?:reboot|sideload|devices)|twrp\.img|magisk_boot\.img|boot\.img|init_boot|patch(?:ed)?\s*boot|developer\s*options?|usb\s*debug(?:ging)?|oem\s*unlock\s*(?:চালু|অন|করো|করুন)|রিকভারি\s*ফ্ল্যাশ|বুট\s*ইমেজ\s*ফ্ল্যাশ|magisk\s*(?:apk|manager)\s*(?:ইনস্টল|ইন্সটল)|superuser\s*(?:অ্যাক্সেস|access)|রিবুট\s*করো)/i;

function stripDiyRootLeak(text = '', style = 'apni') {
    const lines = String(text || '').split('\n');
    let leaked = false;
    const kept = [];

    for (const line of lines) {
        if (DIY_ROOT_LEAK_LINE_RX.test(line)) { leaked = true; continue; }
        kept.push(line);
    }
    if (!leaked) return text;

    const liveOwner = getLiveIdentity().ownerName;
    let cleanOut = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const hasPrice = /(৮০০|800|১,?৫০০|1,?500)/.test(cleanOut);
    const hasOwner = /(প্রাইম\s*মনির|বস|prime\s*monir)/i.test(cleanOut) || cleanOut.includes(liveOwner);

    if (!hasPrice || !hasOwner || cleanOut.length < 40) {
        const you = style === 'tui' ? 'তোর' : style === 'tumi' ? 'তোমার' : 'আপনার';
        const footer =
            `• *খরচ:* আনুমানিক *৮০০ থেকে ১,৫০০ টাকা* (ফোন চেক করে *${liveOwner}* সঠিক দাম জানাবেন)।\n` +
            `• *প্রস্তুতি:* রুট করলে ফোনের সব ডাটা রিসেট হবে, তাই আগে *ব্যাকআপ* নিন এবং ফোনে *৬০%+ চার্জ* রাখুন।\n` +
            `• নিরাপদে রুট করতে ${you} ফোনের *Settings > About Phone*-এর স্ক্রিনশট দিন—*${liveOwner}* অনলাইনে এসেই কাজ শুরু করবেন ⚡`;
        cleanOut = cleanOut ? `${cleanOut}\n\n${footer}` : footer;
    }
    return cleanOut;
}

const FAKE_CALL_PROMISE_RX = /(?:আমি\s*এখনই\s*কল\s*(?:দিচ্ছি|করছি)|তোমার\s*নম্বর\s*দাও\s*কল\s*(?:দিচ্ছি|করব)|আপনার\s*নম্বর\s*দিন\s*কল\s*(?:দিচ্ছি|করব)|calling\s+you\s+now|give\s+me\s+your\s+number\s+to\s+call)/i;

function sanitizeHumanReply(reply = '', forceVoice = false, style = 'tumi', serviceDomain = 'general', extraOpts = {}) {
    // বাংলা দাঁড়ি (U+0964) অক্ষত রেখে দেবনাগরী ছাঁটাই (CI টেস্ট #8 গ্যারান্টিড)
    let out = normalizeBn(cleanModelOutput(reply, extraOpts.userText || '') || '')
        .replace(/[\u0900-\u0963\u0966-\u097F]+/g, '')
        .trim();

    if (!out) return out;

    if (voiceEngine?.isBadVoiceRejection?.(out)) {
        return style === 'apni'
            ? 'ভয়েসটা নয়েজের কারণে একটু কেটে গেছে, দয়া করে আরেকবার একটু পরিষ্কার করে বলবেন অথবা লিখে জানাবেন?'
            : 'ভয়েসটা মনে হয় একটু কেটে গেছে বা স্পষ্ট আসেনি, আরেকবার একটু বলবে অথবা লিখে জানাবে?';
    }

    if (settings?.maya?.persona?.allowFakeCallPromises === false && FAKE_CALL_PROMISE_RX.test(out)) {
        const id = getLiveIdentity();
        return style === 'apni'
            ? `এখন সরাসরি কল দেওয়া যাচ্ছে না, তবে আপনার কথাটা ${id.ownerName}-কে জানিয়ে দিয়েছি—উনি ফ্রি হলেই কল করবেন।`
            : `এখন কল দিতে পারছি না, তবে ${id.ownerName}-কে জানিয়ে দিয়েছি—ফ্রি হলেই কল করবে।`;
    }

    if (serviceDomain === 'root' || serviceDomain === 'unbrick') {
        out = stripDiyRootLeak(out, style);
    }

    if (textSanitizer?.sanitizeReply) {
        const sanitized = textSanitizer.sanitizeReply(out, {
            chatId: extraOpts.chatId || '',
            userText: extraOpts.userText || '',
            intent: extraOpts.intent || (serviceDomain === 'root' ? 'SERVICE_LEAD' : 'CHAT'),
            isImageOnly: Boolean(extraOpts.isImageOnly),
            forceAllowLinks: Boolean(extraOpts.forceAllowLinks),
            enforceLinkFirewall: extraOpts.enforceLinkFirewall !== false
        });
        if (sanitized?.text) out = sanitized.text;
    }

    const deniedVoice = /(ভয়েস\s*(?:পাঠানোর|দিতে|পাঠাতে)\s*(?:কোনো\s*)?(?:অপশন\s*নেই|পারি\s*না|পারব\s*না|সম্ভব\s*নয়)|শুধু\s*টেক্সটেই?\s*কথা\s*বলি|voice\s*(?:পাঠাতে|দিতে)\s*পারি\s*না|cannot\s*send\s*voice)/i;
    if (deniedVoice.test(out)) {
        if (forceVoice) {
            return style === 'tui'
                ? 'আরে এইতো ভয়েসেই কথা বলছি! শোন, কী ব্যাপার বল তো?'
                : style === 'apni'
                    ? 'এইতো ভয়েসেই কথা বলছি! বলুন, কেমন আছেন আপনি?'
                    : 'এইতো ভয়েসেই কথা বলছি! বলো, কেমন আছো তুমি?';
        }
        out = out.replace(deniedVoice, 'এইতো কথা বলছি');
    }

    const roboticHome = /(আমার\s*বাসা\s*(?:হলো\s*)?(?:এই\s*)?(?:সার্ভার|ক্লাউড)|ফিজিক্যাল\s*কোনো\s*বাসা\s*নেই|ঠিকানা\s*হলো\s*(?:তোমার\s*)?(?:এই\s*)?চ্যাটবক্স)/i;
    if (roboticHome.test(out)) {
        return style === 'tui' ? 'আমার বাসার ব্যাপারটা আমি জানি না রে, বসকে জিজ্ঞেস করে জানাচ্ছি।' : 'আমার বাসা কোথায় সেটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি।';
    }

    // BUGFIX-3 — সর্বনাম লক: এই ফাংশন দুটো AI পাথেরই choke point, তাই
    // এখানে লক করলে LLM/টেমপ্লেটের মেশানো সর্বনাম এক রূপে আসে।
    // SHOTFIX-I (I-2) — "জান"/"বাবু" vocative strip: rule 8 was prompt-only;
    // the strip runs after the lock so no pet-name address ever goes out.
    // V5 §6 — double-suffix guard LAST: "ছবিটাটা"→"ছবিটা" (guard missing
    // → sanitizeHumanReply is the choke point for both AI paths + the
    // offline bank, so the dedup belongs here, after every other mutation).
    let finalOut = stripPetNameAddress(enforcePronounLock(out, style));
    try {
        if (bengaliSuffixGuard?.dedupBengaliSuffixes) {
            finalOut = bengaliSuffixGuard.dedupBengaliSuffixes(finalOut);
        }
    } catch {}
    return finalOut;
}

// SHOTFIX-I (I-3) — Roman path: the Banglish rewrite used to see ONLY the
// reply text, so it transliterated LLM boilerplate with no thread context.
// The last 2 history turns are now passed as context (never repeated,
// only for tone/consistency). Pure helper — unit-tested without any AI.
function buildBanglishRewriteContext(history = []) {
    const lines = (Array.isArray(history) ? history.slice(-2) : [])
        .filter((t) => t && t.text)
        .map((t) => `- ${t.role === 'assistant' ? 'Ishak Ai' : 'সে'}: ${String(t.text).slice(0, 120)}`);
    if (!lines.length) return '';
    return `Previous conversation (for tone/context only — do NOT repeat it, just keep the reply consistent with this thread):\n${lines.join('\n')}\n\n`;
}

async function enforceReplyLanguage(reply = '', langMode = 'bn_only', style = 'tumi', history = []) {
    if (!reply || langMode !== 'banglish_reply') return reply;
    if (!/[\u0980-\u09FF]/.test(reply)) return reply;
    if (!langGuard?.enforceOutputLanguage) return reply;

    const ctxBlock = buildBanglishRewriteContext(history);
    const aiRewriteFn = aiOrchestrator?.fastRewrite
        ? (prompt) => aiOrchestrator.fastRewrite(ctxBlock ? `${ctxBlock}${prompt}` : prompt)
        : async (prompt) => {
            const { text } = await generateWithFailover(
                'Convert Bangla text to natural Bangladeshi Banglish using ONLY English A-Z letters. Return ONLY the converted text.',
                [{ role: 'user', text: ctxBlock ? `${ctxBlock}${prompt}` : prompt }],
                { temperature: 0.2, maxTokens: 800, budgetMs: 7000 }
            );
            return text || '';
        };

    const res = await langGuard.enforceOutputLanguage(reply, langMode, style, aiRewriteFn);
    return res?.text || reply;
}

// ==================================================
// ৩. সেলফ-হিলিং অ্যাটমিক JSON ভল্ট (.bak স্ন্যাপশট ও অটো-রিস্টোর)
// ==================================================
const pendingDiskWrites = new Map();
const lastBackupWriteAt = new Map();
const BACKUP_THROTTLE_MS = 10 * 60 * 1000;

// Item 2 — sync sleep for the RARE corrupt/0-byte JSON path only: lets a
// torn concurrent write finish before we judge the live file. Atomics.wait
// when available, Date.now spin as fallback. Never used on hot paths.
function sleepSyncMs(ms) {
    try {
        if (typeof Atomics?.wait === 'function') {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
            return;
        }
    } catch {}
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
}

function loadJson(file, fallback) {
    try {
        if (fs.existsSync(file)) {
            return JSON.parse(fs.readFileSync(file, 'utf8'));
        }
    } catch {
        // Item 2 — 0-byte / suddenly-empty live file: a concurrent writer may
        // still be mid-write. Re-read once after 100ms before restoring.
        try {
            const liveSt = fs.statSync(file);
            if (liveSt.isFile() && liveSt.size === 0) {
                sleepSyncMs(100);
                return JSON.parse(fs.readFileSync(file, 'utf8'));
            }
        } catch {}
        // প্রাইমারি JSON করাপ্ট হলে অটোমেটিক .bak স্ন্যাপশট থেকে রিকভার
        const bakFile = `${file}.bak`;
        try {
            if (fs.existsSync(bakFile)) {
                const recovered = JSON.parse(fs.readFileSync(bakFile, 'utf8'));
                const liveMtime = (() => { try { return fs.statSync(file).mtimeMs; } catch { return null; } })();
                const bakMtime = (() => { try { return fs.statSync(bakFile).mtimeMs; } catch { return null; } })();
                writeFileAtomicSync(file, serializeJsonForFile(file, recovered));
                console.warn(`[MayaVault] Auto-restored corrupt ${path.basename(file)} from .bak (live mtime ${liveMtime ? new Date(liveMtime).toISOString() : 'missing'}, .bak mtime ${bakMtime ? new Date(bakMtime).toISOString() : 'missing'})`);
                return recovered;
            }
        } catch {}
    }
    return fallback;
}

function serializeJsonForFile(file, data) {
    return COMPACT_JSON_FILES.has(file) ? JSON.stringify(data) : JSON.stringify(data, null, 2);
}

function writeFileAtomicSync(file, payloadStr) {
    let tmp = '';
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const unique = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        tmp = `${file}.tmp-${unique}`;
        fs.writeFileSync(tmp, payloadStr, 'utf8');
        fs.renameSync(tmp, file);

        if (SNAPSHOT_PROTECTED_FILES.has(file) && payloadStr.length > 2) {
            const now = Date.now();
            if (now - (lastBackupWriteAt.get(file) || 0) >= BACKUP_THROTTLE_MS) {
                lastBackupWriteAt.set(file, now);
                const bakTmp = `${file}.bak.tmp-${unique}`;
                try {
                    fs.writeFileSync(bakTmp, payloadStr, 'utf8');
                    fs.renameSync(bakTmp, `${file}.bak`);
                } catch {
                    try { if (fs.existsSync(bakTmp)) fs.unlinkSync(bakTmp); } catch {}
                }
            }
        }
        return true;
    } catch (err) {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        console.error('[MayaVault] Atomic write error:', err?.message || err);
        return false;
    }
}

function saveJson(file, data) {
    const queued = pendingDiskWrites.get(file);
    if (queued) { clearTimeout(queued.timer); pendingDiskWrites.delete(file); }
    try { writeFileAtomicSync(file, serializeJsonForFile(file, data)); } catch (err) {
        console.error('[MayaVault] Serialize error:', err?.message || err);
    }
}

function scheduleSaveJson(file, data, delayMs = 5000) {
    const existing = pendingDiskWrites.get(file);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
        pendingDiskWrites.delete(file);
        saveJson(file, data);
    }, delayMs);
    if (timer.unref) timer.unref();
    pendingDiskWrites.set(file, { data, timer });
}

function repairDataVault() {
    let checked = 0;
    let repaired = 0;
    for (const file of SNAPSHOT_PROTECTED_FILES) {
        checked += 1;
        if (!fs.existsSync(file)) continue;
        try {
            JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
            // Item 2 — 0-byte live file: re-read once after 100ms (torn
            // write?); if it parses now, no repair is needed.
            try {
                if (fs.statSync(file).size === 0) {
                    sleepSyncMs(100);
                    JSON.parse(fs.readFileSync(file, 'utf8'));
                    continue;
                }
            } catch {}
            const bak = `${file}.bak`;
            if (fs.existsSync(bak)) {
                try {
                    const parsed = JSON.parse(fs.readFileSync(bak, 'utf8'));
                    const liveMtime = (() => { try { return fs.statSync(file).mtimeMs; } catch { return null; } })();
                    const bakMtime = (() => { try { return fs.statSync(bak).mtimeMs; } catch { return null; } })();
                    writeFileAtomicSync(file, serializeJsonForFile(file, parsed));
                    repaired += 1;
                    console.warn(`[MayaVault] Repaired ${path.basename(file)} from .bak (live mtime ${liveMtime ? new Date(liveMtime).toISOString() : 'missing'}, .bak mtime ${bakMtime ? new Date(bakMtime).toISOString() : 'missing'})`);
                } catch {}
            }
        }
    }
    return { checked, repaired };
}

function flushAllPendingSaves() {
    for (const [file, entry] of pendingDiskWrites.entries()) {
        clearTimeout(entry.timer);
        pendingDiskWrites.delete(file);
        saveJson(file, entry.data);
    }
    try { memoryEngine?.flushMemory?.(); } catch {}
    try { styleLearner?.flushStyleLearner?.(); } catch {}
    try {
        const vgPath = require.resolve('./vectorGraph');
        require.cache[vgPath]?.exports?.flushGraph?.();
    } catch {}
}

process.on('beforeExit', flushAllPendingSaves);

let currentApiMode = (() => {
    const saved = loadJson(API_MODE_FILE, {});
    return saved?.mode === 'mahiru' ? 'mahiru' : 'maya';
})();

function getApiMode() {
    return currentApiMode;
}

function setApiMode(mode = 'maya') {
    const clean = String(mode || '').trim().toLowerCase();
    if (clean !== 'maya' && clean !== 'mahiru') return null;
    currentApiMode = clean;
    saveJson(API_MODE_FILE, { mode: currentApiMode, updatedAt: Date.now() });
    try {
        if (aiOrchestrator?.setPrimaryProvider) {
            aiOrchestrator.setPrimaryProvider(currentApiMode === 'mahiru' ? 'backup' : 'auto');
        }
    } catch {}
    return currentApiMode;
}

let contactProfiles = loadJson(PROFILES_FILE, {});
let contactRoles = loadJson(ROLES_FILE, {});
let chatMemory = loadJson(MEMORY_FILE, {});
let leadsData = loadJson(LEADS_FILE, []);
let lidMap = loadJson(LID_MAP_FILE, {});
let activityLog = loadJson(ACTIVITY_FILE, []);
let ownerStatus = loadJson(OWNER_STATUS_FILE, {
    active: false, mode: 'online', note: '', expiresAt: 0, updatedAt: 0
});

if (!Array.isArray(leadsData)) leadsData = [];
if (!Array.isArray(activityLog)) activityLog = [];
if (!contactProfiles || typeof contactProfiles !== 'object') contactProfiles = {};
if (!contactRoles || typeof contactRoles !== 'object') contactRoles = {};
if (!chatMemory || typeof chatMemory !== 'object') chatMemory = {};
if (!lidMap || typeof lidMap !== 'object') lidMap = {};

// ==================================================
// SHOTFIX-I (I-1) — per-chat SELF-STATE: the bot's OWN state claims.
// chatMemory keeps the turns, but nothing recorded WHAT THE BOT CLAIMED
// ABOUT ITSELF — so a sycophantic U-turn ("খাবার ঠিকমতো" → "খাবার
// ঠিকমতো না" within a minute, Humayra 11:28–11:29) went unnoticed.
// Claims are extracted ONLY from the bot's own assistant text, never
// from user text. Same key as chatMemory (getMemoryKey), max 8
// claims/chat, same lifetime as turns (dropped when the turn that
// stated them scrolls out of the 12-turn window).
// ==================================================
const SELFSTATE_FILE = path.join(DATA_DIR, 'chatbot_selfstate.json');
const MAX_SELF_CLAIMS_PER_CHAT = 8;
let selfStateMap = loadJson(SELFSTATE_FILE, {});
if (!selfStateMap || typeof selfStateMap !== 'object') selfStateMap = {};

const SELF_CLAIM_LABELS = { eating: 'খাওয়া', sleeping: 'ঘুম', resting: 'বিশ্রাম', working: 'কাজ', location: 'অবস্থান' };
// First-person claim patterns only (খেয়েছি/ঘুমিয়েছি — never খেয়েছো/ঘুমিয়েছো,
// which ask the USER). Negation is checked BEFORE the positive form:
// "খাবার ঠিকমতো না" contains "খাবার ঠিকমতো".
const SELF_CLAIM_PATTERNS = [
    { topic: 'eating', neg: /(খাবার\s*ঠিকমতো\s*না|খাওয়া\s*হয়নি|খাইনি|খাই\s*নি|খাচ্ছি\s*না|খাবার\s*ঠিকমতো\s*নেই|khabar\s*thikmoto\s*na|khaini|khaoa\s*hoyni|khacchi\s*na)/i, pos: /(খাবার\s*ঠিকমতো|খাওয়া\s*(হয়ে\s*গেছে|হয়েছে|শেষ)|খেয়েছি|খাচ্ছি|খাবার\s*খেয়েছি|khabar\s*thikmoto|kheyechi|khacchi|khaoa\s*(hoyeche|shesh))/i, displayPos: 'খাবার ঠিকমতো খেয়েছি', displayNeg: 'খাবার ঠিকমতো খাইনি' },
    { topic: 'sleeping', neg: /(ঘুম\s*হয়নি|ঘুমাইনি|ঘুমাচ্ছি\s*না|ঘুম\s*আসছে\s*না|ghum\s*hoyni|ghumaini|ghumacchi\s*na)/i, pos: /(ঘুম\s*(হয়েছে|হয়ে\s*গেছে|ভালো\s*হয়েছে)|ঘুমিয়েছি|ঘুমাচ্ছি|ghum\s*(hoyeche|holo)|ghumiyechi|ghumacchi)/i, displayPos: 'ঘুম ভালো হয়েছে', displayNeg: 'ঘুম হয়নি' },
    { topic: 'resting', neg: /(বিশ্রাম\s*নিচ্ছি\s*না|আরাম\s*করছি\s*না|bishram\s*nicchi\s*na)/i, pos: /(বিশ্রাম\s*(নিচ্ছি|করছি)|আরাম\s*করছি|bishram\s*(nicchi|korchi))/i, displayPos: 'বিশ্রাম নিচ্ছি', displayNeg: 'বিশ্রাম নিচ্ছি না' },
    { topic: 'working', neg: /(কাজ\s*করছি\s*না|ব্যস্ত\s*না|kaj\s*korchi\s*na)/i, pos: /(কাজ\s*করছি|ব্যস্ত\s*আছি|kaj\s*korchi|besto\s*achi)/i, displayPos: 'কাজে ব্যস্ত আছি', displayNeg: 'কাজ করছি না' },
    { topic: 'location', neg: null, pos: /(বাসায়|বাড়িতে|ঢাকায়|অফিসে|বাইরে)\s*আছি|(bashay|barite|dhakay|office-e|baire)\s*achi/i, displayPos: null, displayNeg: null }
];

// Sentences that address the user in second person are NOT the bot's own
// claims ("তুমি খাবার ঠিকমতো খেয়েছো?" asks the user — it must never
// become a self-claim, and must never trip the contradiction guard).
const SECOND_PERSON_RX = /(তুমি|তোমার|তোমাকে|তোমারে|আপনি|আপনার|আপনাকে|তুই|তোর|তোকে|tumi|tomar|tomake|apni|apnar|apnake|tui|tor|toke)/i;
function _selfSentences(text = '') {
    return String(text || '')
        .split(/[।!?\n]+/)
        .map((s) => s.trim())
        .filter((s) => s && !SECOND_PERSON_RX.test(s));
}

function extractSelfClaims(text = '') {
    const selfText = _selfSentences(text).join(' ');
    if (!selfText) return [];
    const found = [];
    for (const rule of SELF_CLAIM_PATTERNS) {
        let negated = false;
        let display = '';
        if (rule.neg && rule.neg.test(selfText)) {
            negated = true;
            display = rule.displayNeg || '';
        } else if (rule.pos) {
            const m = selfText.match(rule.pos);
            if (m) {
                negated = false;
                display = rule.displayPos || `${String(m[1] || m[0]).trim()} আছি`;
            }
        }
        if (display) found.push({ topic: rule.topic, display, negated, ts: Date.now() });
    }
    return found;
}

function recordSelfState(chatId, text, message = null) {
    try {
        const claims = extractSelfClaims(text);
        if (!claims.length) return [];
        const key = getMemoryKey(chatId, chatId, message);
        if (!key) return [];
        if (!Array.isArray(selfStateMap[key])) selfStateMap[key] = [];
        for (const c of claims) {
            selfStateMap[key] = selfStateMap[key].filter((x) => x.topic !== c.topic);
            selfStateMap[key].push(c);
        }
        if (selfStateMap[key].length > MAX_SELF_CLAIMS_PER_CHAT) selfStateMap[key] = selfStateMap[key].slice(-MAX_SELF_CLAIMS_PER_CHAT);
        if (!selfStateMap[key].length) delete selfStateMap[key];
        else scheduleSaveJson(SELFSTATE_FILE, selfStateMap, 5000);
        return (selfStateMap[key] || []).slice();
    } catch {
        return [];
    }
}

function getSelfState(chatId, senderId = '', message = null) {
    const key = getMemoryKey(chatId, senderId, message);
    if (!key) return [];
    return (selfStateMap[key] || selfStateMap[chatId] || []).slice();
}

function clearSelfState(chatId, message = null) {
    const key = getMemoryKey(chatId, chatId, message);
    delete selfStateMap[key];
    delete selfStateMap[chatId];
    saveJson(SELFSTATE_FILE, selfStateMap);
}

function buildSelfStatePromptBlock(chatId, senderId = '', message = null) {
    const claims = getSelfState(chatId, senderId, message);
    if (!claims.length) return '';
    const lines = claims.map((c) => `- ${SELF_CLAIM_LABELS[c.topic] || c.topic}: ${c.display}`);
    return `[SELF_STATE — আগের উত্তরে নিজের সম্পর্কে যা বলেছো (এর বিরোধী কিছু বলবে না)]:\n${lines.join('\n')}`;
}

// Post-generation check: does the reply negate a stored self-claim?
// Returns the contradicted claim, or null.
function findSelfContradiction(reply = '', claims = []) {
    const selfText = _selfSentences(reply).join(' ');
    if (!selfText || !Array.isArray(claims) || !claims.length) return null;
    for (const claim of claims) {
        const rule = SELF_CLAIM_PATTERNS.find((r) => r.topic === claim.topic);
        if (!rule) continue;
        if (claim.negated) {
            if (rule.pos && rule.pos.test(selfText) && !(rule.neg && rule.neg.test(selfText))) return claim;
        } else if (rule.neg && rule.neg.test(selfText)) {
            return claim;
        }
    }
    return null;
}

function formatSelfReaffirmation(claim, style = 'tumi') {
    if (!claim?.display) return '';
    if (String(style || 'tumi') === 'apni') return `আগে যেটা বলেছিলাম সেটাই ঠিক — ${claim.display}।`;
    return `আগের কথাটাই ঠিক — ${claim.display}।`;
}

const rawTraining = loadJson(TRAINING_FILE, {});
let trainingData = {
    globalExamples: Array.isArray(rawTraining?.globalExamples) ? rawTraining.globalExamples : [],
    perContactExamples: rawTraining?.perContactExamples && typeof rawTraining.perContactExamples === 'object' ? rawTraining.perContactExamples : {},
    ownerPhrases: rawTraining?.ownerPhrases && typeof rawTraining.ownerPhrases === 'object' ? rawTraining.ownerPhrases : {},
    topicCounters: rawTraining?.topicCounters && typeof rawTraining.topicCounters === 'object' ? rawTraining.topicCounters : {},
    styleMetrics: rawTraining?.styleMetrics && typeof rawTraining.styleMetrics === 'object'
        ? rawTraining.styleMetrics
        : { avgReplyLen: 45, emojiRate: 0.35, samples: 0, topEmojis: {} },
    totalLearned: Number(rawTraining?.totalLearned || 0)
};

function isKnownOwnerKey(key = '') {
    const raw = String(key || '').trim();
    if (!raw) return false;
    const digits = raw.replace(/^dm:phone:/, '').replace(/^phone:/, '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits === IMMUTABLE_ROOT_OWNER) return true;
    try {
        if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(raw, raw)) return true;
        if (typeof settings.isOwnerJid === 'function' && settings.isOwnerJid(raw, raw)) return true;
        if (typeof settings.isSessionOwnerJid === 'function' && settings.isSessionOwnerJid(raw, raw)) return true;
        const allOwners = typeof settings.getAllOwnerNumbers === 'function' ? settings.getAllOwnerNumbers() : OWNER_NUMBERS;
        if (digits && allOwners.includes(digits)) return true;
    } catch {}
    return false;
}

function purgePoisonedNonOwnerMemory() {
    let cleanedProfiles = 0;
    let cleanedTurns = 0;
    let cleanedTraining = 0;

    for (const [k, p] of Object.entries(contactProfiles)) {
        if (!p || typeof p !== 'object' || isKnownOwnerKey(k)) continue;
        let touched = false;
        if (p.name && isProtectedName(p.name)) {
            p.name = '';
            touched = true;
        }
        if (Array.isArray(p.facts) && p.facts.length) {
            const before = p.facts.length;
            p.facts = p.facts.filter((f) => {
                const s = String(f || '');
                const nameVal = s.replace(/^নাম:\s*/i, '').trim();
                return !isImpersonationText(s) && !isProtectedName(nameVal);
            });
            if (p.facts.length !== before) touched = true;
        }
        if (touched) cleanedProfiles++;
    }

    for (const [k, turns] of Object.entries(chatMemory)) {
        if (!Array.isArray(turns) || isKnownOwnerKey(k)) continue;
        const before = turns.length;
        chatMemory[k] = turns.filter((t) => {
            const txt = String(t?.text || '');
            if (!txt) return false;
            if (t.role === 'user' && isImpersonationText(txt)) return false;
            if (t.role === 'assistant' && isLeakedOwnerAckText(txt)) return false;
            return true;
        });
        cleanedTurns += (before - chatMemory[k].length);
    }

    if (Array.isArray(trainingData.globalExamples) && trainingData.globalExamples.length) {
        const before = trainingData.globalExamples.length;
        trainingData.globalExamples = trainingData.globalExamples.filter(
            (e) => e && !isImpersonationText(e.q) && !isLeakedOwnerAckText(e.a)
        );
        cleanedTraining += (before - trainingData.globalExamples.length);
    }

    for (const [k, list] of Object.entries(trainingData.perContactExamples || {})) {
        if (!Array.isArray(list) || isKnownOwnerKey(k)) continue;
        const before = list.length;
        trainingData.perContactExamples[k] = list.filter(
            (e) => e && !isImpersonationText(e.q) && !isLeakedOwnerAckText(e.a)
        );
        cleanedTraining += (before - trainingData.perContactExamples[k].length);
    }

    if (cleanedProfiles > 0) scheduleSaveJson(PROFILES_FILE, contactProfiles, 2000);
    if (cleanedTurns > 0) scheduleSaveJson(MEMORY_FILE, chatMemory, 2000);
    if (cleanedTraining > 0) scheduleSaveJson(TRAINING_FILE, trainingData, 2000);

    const total = cleanedProfiles + cleanedTurns + cleanedTraining;
    if (total > 0) {
        console.log(`[MayaCore] Scrubbed poisoned entries (profiles:${cleanedProfiles}, turns:${cleanedTurns}, training:${cleanedTraining})`);
    }
    return { cleanedProfiles, cleanedTurns, cleanedTraining, total };
}

function prunePersistentStores() {
    const profKeys = Object.keys(contactProfiles);
    if (profKeys.length > MAX_PROFILES) {
        profKeys.sort((a, b) => (contactProfiles[a]?.lastSeenAt || 0) - (contactProfiles[b]?.lastSeenAt || 0));
        for (let i = 0; i < profKeys.length - MAX_PROFILES; i++) {
            const k = profKeys[i];
            if (!contactRoles[k]) delete contactProfiles[k];
        }
        scheduleSaveJson(PROFILES_FILE, contactProfiles, 6000);
    }

    const memKeys = Object.keys(chatMemory);
    if (memKeys.length > MAX_CHAT_MEMORY_KEYS) {
        const lastTs = (k) => (Array.isArray(chatMemory[k]) && chatMemory[k].length ? (chatMemory[k][chatMemory[k].length - 1]?.ts || 0) : 0);
        memKeys.sort((a, b) => lastTs(a) - lastTs(b));
        for (let i = 0; i < memKeys.length - MAX_CHAT_MEMORY_KEYS; i++) delete chatMemory[memKeys[i]];
        scheduleSaveJson(MEMORY_FILE, chatMemory, 6000);
    }

    // SHOTFIX-I (I-1) — self-state keys die with their chat's memory.
    const selfKeys = Object.keys(selfStateMap);
    let selfPruned = false;
    for (const k of selfKeys) {
        if (!chatMemory[k] && !chatMemory[k.replace(/^dm:(?:phone|lid|jid):/, '')]) {
            delete selfStateMap[k];
            selfPruned = true;
        }
    }
    if (selfKeys.length > MAX_CHAT_MEMORY_KEYS) {
        const lastSelfTs = (k) => (Array.isArray(selfStateMap[k]) && selfStateMap[k].length ? Math.max(...selfStateMap[k].map((c) => c.ts || 0)) : 0);
        selfKeys.sort((a, b) => lastSelfTs(a) - lastSelfTs(b));
        for (let i = 0; i < selfKeys.length - MAX_CHAT_MEMORY_KEYS; i++) {
            if (selfStateMap[selfKeys[i]]) { delete selfStateMap[selfKeys[i]]; selfPruned = true; }
        }
    }
    if (selfPruned) scheduleSaveJson(SELFSTATE_FILE, selfStateMap, 6000);

    const lidKeys = Object.keys(lidMap);
    if (lidKeys.length > MAX_LID_MAP_KEYS) {
        for (let i = 0; i < lidKeys.length - MAX_LID_MAP_KEYS; i++) delete lidMap[lidKeys[i]];
        scheduleSaveJson(LID_MAP_FILE, lidMap, 6000);
    }

    const trKeys = Object.keys(trainingData.perContactExamples || {});
    if (trKeys.length > MAX_TRAINING_CONTACTS) {
        const lastTr = (k) => (Array.isArray(trainingData.perContactExamples[k]) && trainingData.perContactExamples[k].length ? (trainingData.perContactExamples[k][trainingData.perContactExamples[k].length - 1]?.ts || 0) : 0);
        trKeys.sort((a, b) => lastTr(a) - lastTr(b));
        for (let i = 0; i < trKeys.length - MAX_TRAINING_CONTACTS; i++) delete trainingData.perContactExamples[trKeys[i]];
        scheduleSaveJson(TRAINING_FILE, trainingData, 6000);
    }

    if (trainingData.globalExamples.length > 15) {
        trainingData.globalExamples = trainingData.globalExamples.slice(-15);
    }
    const topicKeys = Object.keys(trainingData.topicCounters || {});
    if (topicKeys.length > 25) {
        trainingData.topicCounters = Object.fromEntries(
            Object.entries(trainingData.topicCounters).sort((a, b) => b[1] - a[1]).slice(0, 20)
        );
    }
    const phraseEntries = Object.entries(trainingData.ownerPhrases || {});
    if (phraseEntries.length > 100) {
        trainingData.ownerPhrases = Object.fromEntries(phraseEntries.sort((a, b) => b[1] - a[1]).slice(0, 80));
    }

    if (leadsData.length > MAX_LEADS) leadsData = leadsData.slice(-MAX_LEADS);
    if (activityLog.length > MAX_ACTIVITY_LOG) activityLog = activityLog.slice(-MAX_ACTIVITY_LOG);
}

purgePoisonedNonOwnerMemory();
prunePersistentStores();

function getOwnerStatus() {
    if (ownerStatus.active && ownerStatus.expiresAt && Date.now() >= ownerStatus.expiresAt) {
        ownerStatus = { active: false, mode: 'online', note: '', expiresAt: 0, updatedAt: Date.now() };
        saveJson(OWNER_STATUS_FILE, ownerStatus);
    }
    return ownerStatus;
}

function setOwnerStatus({ active = true, mode = 'busy', note = '', durationMin = 0 } = {}) {
    if (!active) {
        ownerStatus = { active: false, mode: 'online', note: '', expiresAt: 0, updatedAt: Date.now() };
    } else {
        const defaultMins = { shower: 40, gaming: 120, sleeping: 420, driving: 60, studying: 120, offline: 0, away: 0, busy: 90 };
        const mins = durationMin > 0 ? durationMin : (defaultMins[mode] ?? 0);
        ownerStatus = {
            active: true, mode, note: note || mode,
            expiresAt: mins > 0 ? Date.now() + mins * 60 * 1000 : 0,
            updatedAt: Date.now()
        };
    }
    saveJson(OWNER_STATUS_FILE, ownerStatus);
    return ownerStatus;
}

// ==================================================
// ৪. আউটগোয়িং ট্র্যাকার, DLP-সুরক্ষিত safeSend ও মেমোরি ক্লিনার
// ==================================================
const botSentIds = new Set();
const inFlightPayloads = new Map();
const rateLimitMap = new Map();
const lastIncomingMap = new Map();
const lastOfflineReplyMap = new Map();
const escalationCooldownMap = new Map();
const modelCooldowns = new Map();
const providerInFlight = new Map();

function pruneRuntimeMaps() {
    const now = Date.now();
    for (const [k, list] of inFlightPayloads.entries()) {
        const fresh = list.filter((item) => now - item.ts < 15000);
        if (fresh.length) inFlightPayloads.set(k, fresh); else inFlightPayloads.delete(k);
    }
    for (const [k, list] of rateLimitMap.entries()) {
        const fresh = list.filter((ts) => now - ts < 60 * 1000);
        if (fresh.length) rateLimitMap.set(k, fresh); else rateLimitMap.delete(k);
    }
    for (const [k, v] of lastIncomingMap.entries()) if (now - v.ts > 20 * 60 * 1000) lastIncomingMap.delete(k);
    for (const [k, until] of modelCooldowns.entries()) if (now >= until) modelCooldowns.delete(k);
    for (const [k, ts] of escalationCooldownMap.entries()) if (now - ts > 60 * 60 * 1000) escalationCooldownMap.delete(k);

    evictOldest(lastOfflineReplyMap, 60);
    evictOldest(modelCooldowns, MAX_MODEL_COOLDOWNS);
    evictOldest(rateLimitMap, 120);
    evictOldest(lastIncomingMap, 80);
    evictOldest(escalationCooldownMap, 70);
    prunePersistentStores();
}

const leakPruneTimer = setInterval(pruneRuntimeMaps, 4 * 60 * 1000);
if (leakPruneTimer.unref) leakPruneTimer.unref();
if (systemOptimizer?.registerCleanupHook) systemOptimizer.registerCleanupHook('mayaCoreMaps', pruneRuntimeMaps);

function normalizeSignature(str = '') {
    return String(str || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function markOutgoingBotPayload(chatId, textOrTag = '') {
    if (!chatId) return;
    const now = Date.now();
    const list = (inFlightPayloads.get(chatId) || []).filter((item) => now - item.ts < 10000);
    list.push({ sig: normalizeSignature(textOrTag), ts: now });
    if (list.length > 8) list.splice(0, list.length - 8);
    inFlightPayloads.set(chatId, list);
    evictOldest(inFlightPayloads, 70);
}

function trackBotMessage(sentMsg) {
    const id = sentMsg?.key?.id;
    if (!id) return;
    botSentIds.add(id);
    evictOldest(botSentIds, 180);
}

function isBotSentMessage(msgId) { return Boolean(msgId && botSentIds.has(msgId)); }

function isBotOwnOutgoing(chatId, msgId, text = '', isMedia = false) {
    if (isBotSentMessage(msgId)) return true;
    const now = Date.now();
    const list = (inFlightPayloads.get(chatId) || []).filter((item) => now - item.ts < 10000);
    if (!list.length) return false;

    const targetSig = isMedia ? '__MEDIA__' : normalizeSignature(text);
    const idx = list.findIndex((item) => item.sig === targetSig || (isMedia && item.sig === '__AUDIO__'));
    if (idx !== -1) {
        list.splice(idx, 1);
        if (list.length) inFlightPayloads.set(chatId, list); else inFlightPayloads.delete(chatId);
        if (msgId) trackBotMessage({ key: { id: msgId } });
        return true;
    }
    inFlightPayloads.set(chatId, list);
    return false;
}

const RETRYABLE_SEND_ERR_RX = /(Connection Closed|Stream Errored|Timed Out|Connection Terminated|428|socket hang up|ECONNRESET|send_timeout)/i;

function sendWithTimeout(sock, chatId, payload, opts) {
    let timer = null;
    const p = sock.sendMessage(chatId, payload, opts);
    const t = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('send_timeout')), SEND_TIMEOUT_MS);
        if (timer.unref) timer.unref();
    });
    return Promise.race([p, t]).finally(() => { if (timer) clearTimeout(timer); });
}

// ITEM 5 (fix 5.8) — warn-once flag for the Markdown balancer fallback in
// safeSend: when balanceWhatsAppMarkdown is unavailable the send still
// proceeds un-balanced instead of crashing the send path.
let markdownBalancerWarned = false;

async function safeSend(sock, chatId, payload, opts = {}) {
    if (!sock || !chatId || !payload) return null;

    // B8 helper — resolve the accountHealth session id for a socket.
    const _healthSessionId = (sockArg, optsArg) => {
        if (optsArg?.sessionId) return String(optsArg.sessionId);
        const digits = String(sockArg?.user?.id || '').split(':')[0].replace(/\D/g, '');
        if (!digits) return 'root';
        return digits === IMMUTABLE_ROOT_OWNER ? 'root' : digits;
    };

    // B8 (Phase B) — CAPPED / timelock gate: a NEW individual chat is
    // blocked while the account is CAPPED or under a reachout timelock.
    // NEVER a silent drop: the caller gets a short Bengali message back.
    // Outside the gate: owner chat, groups (@g.us), reactions, and any
    // send while health is unknown (Q5 fail-open). The session id is
    // opts.sessionId when given, else the socket owner's phone, else
    // 'root' (primary-only health is fetched in index.js; sub-sessions
    // stay fail-open until their health is fetched).
    if (accountHealth && !payload.react) {
        const target = String(chatId || '');
        const isIndividual = target.endsWith('@s.whatsapp.net') || target.includes('@lid');
        if (isIndividual && !isSelfChat(sock, chatId)) {
            const sessionId = _healthSessionId(sock, opts);
            const isNew = opts.isNewChat === true
                ? true
                : opts.isNewChat === false
                    ? false
                    : !accountHealth.hasSentTo(sessionId, target);
            const gate = accountHealth.isNewChatBlocked(sessionId, { isNew, isOwner: false });
            if (gate.blocked) {
                return { blocked: true, reason: gate.reason, message: accountHealth.blockedMessage(gate.reason) };
            }
        }
    }

    // D3-5 (Final Directive §3) — outbound token bucket, WARN-ONLY:
    // heavy sends (opts.rateKind 'heavy-ai'/'heavy-media') are checked
    // and a warn is LOGGED when the bucket is empty / cooling down /
    // looping — the send ALWAYS proceeds in this phase. Tier-0
    // admin/control (opts.rateKind 'admin'/'control', tier 0) is fully
    // exempt (approved Q12 rule). Light text is never checked.
    if (mayaRateLimit && opts.rateKind && opts.rateKind !== 'text' && !payload.react) {
        try {
            const _rl = mayaRateLimit.checkOutbound({
                sessionId: _healthSessionId(sock, opts),
                kind: opts.rateKind,
                tier: Number(opts.tier ?? 1),
                loopKey: typeof opts.loopKey === 'string' ? opts.loopKey : undefined,
                enforce: false // warn-only phase: never block
            });
            if (_rl?.warn) {
                console.warn(`[mayaRateLimit] warn-only (${_rl.reason}): ${String(_rl.warn).slice(0, 120)} — send proceeds`);
            }
        } catch {}
    }

    let finalPayload = payload;
    if (privacyFirewall?.auditOutboundText && (payload.text || payload.caption)) {
        const dlpOpts = { isSuperOwner: isSelfChat(sock, chatId), targetChatPhone: resolvePhone(chatId) };
        let cloned = null;
        if (typeof payload.text === 'string' && payload.text) {
            const res = privacyFirewall.auditOutboundText(payload.text, dlpOpts);
            if (res.redacted) cloned = { ...payload, text: res.text };
        }
        if (typeof payload.caption === 'string' && payload.caption) {
            const resCap = privacyFirewall.auditOutboundText(payload.caption, dlpOpts);
            if (resCap.redacted) cloned = { ...(cloned || payload), caption: resCap.text };
        }
        if (cloned) finalPayload = cloned;
    }

    // ITEM 5 (fix 5.8) — Markdown balancer choke point: runs AFTER the DLP
    // block above and BEFORE markOutgoingBotPayload below, so the tracked
    // signature matches the text actually sent. Runs on BOTH text and
    // caption, mirroring DLP (same clone pattern). balanceWhatsAppMarkdown
    // is a pure function from lib/textSanitizer.js, reached through the
    // same optional require as sanitizeReply — textSanitizer never requires
    // mayaCore, so there is no require cycle. If the balancer is unavailable
    // the send still proceeds un-balanced (warned once); a throwing balancer
    // is swallowed per-field so the send path never crashes.
    const balanceFn = textSanitizer?.balanceWhatsAppMarkdown;
    if (typeof balanceFn === 'function') {
        const balanceField = (value) => {
            if (typeof value !== 'string' || !value) return value;
            try {
                const balanced = balanceFn(value);
                return typeof balanced === 'string' ? balanced : value;
            } catch {
                return value;
            }
        };
        let balanced = null;
        if (typeof finalPayload.text === 'string' && finalPayload.text) {
            const next = balanceField(finalPayload.text);
            if (next !== finalPayload.text) balanced = { ...finalPayload, text: next };
        }
        if (typeof finalPayload.caption === 'string' && finalPayload.caption) {
            const base = balanced || finalPayload;
            const nextCap = balanceField(finalPayload.caption);
            if (nextCap !== finalPayload.caption) balanced = { ...base, caption: nextCap };
        }
        if (balanced) finalPayload = balanced;
    } else if (!markdownBalancerWarned) {
        markdownBalancerWarned = true;
        console.warn('[mayaCore] balanceWhatsAppMarkdown unavailable — safeSend sending un-balanced text');
    }

    const tag = finalPayload?.audio ? '__AUDIO__'
        : (finalPayload?.sticker || finalPayload?.image || finalPayload?.video) ? '__MEDIA__'
            : (finalPayload?.text || '');
    markOutgoingBotPayload(chatId, tag);

    try {
        const sent = await sendWithTimeout(sock, chatId, finalPayload, opts);
        trackBotMessage(sent);
        // B8 — this chat is no longer "new" for the CAPPED gate.
        try { accountHealth?.markSent?.(_healthSessionId(sock, opts), String(chatId)); } catch {}
        return sent;
    } catch (err) {
        if (opts && opts.quoted) {
            try {
                const retryOpts = { ...opts };
                delete retryOpts.quoted;
                const sent = await sendWithTimeout(sock, chatId, finalPayload, retryOpts);
                trackBotMessage(sent);
                try { accountHealth?.markSent?.(_healthSessionId(sock, opts), String(chatId)); } catch {}
                return sent;
            } catch (retryErr) { err = retryErr; }
        }
        if (finalPayload?.text && RETRYABLE_SEND_ERR_RX.test(String(err?.message || ''))) {
            try {
                const healer = require('./selfHealer');
                if (typeof healer?.enqueueFailedSend === 'function') {
                    healer.enqueueFailedSend(chatId, finalPayload, opts);
                    return null;
                }
            } catch {}
        }
        throw err;
    }
}

// L2 (SHOTFIX) — ডেলিভারি-নিশ্চিতকরণ প্রেডিকেট: safeSend-এর তিনটি
// রিটার্ন-শেপের মধ্যে শুধু Baileys-এর sent মেসেজ (key.id-সহ) মানেই
// ডেলিভারি নিশ্চিত। retryable এররে safeSend null ফেরে (মেসেজ outbox-এ
// যায়), CAPPED/timelock গেট {blocked:true} ফেরে throw ছাড়া — দুটোতেই
// ডেলিভারি হয়নি, তাই digest-কিউ clear করা চলবে না। শুধু এই প্রেডিকেট
// true হলেই digest clear/restore-ছাড়া-থাকা ঠিক। মিসড-ডাইজেস্ট
// পাঠানোর তিনটি সাইট (index.js reconnect, chatbot.js resume,
// ownerAgent.js resume) একই প্রেডিকেট ব্যবহার করে।
function isDeliveredSendResult(sent) {
    return Boolean(sent && sent.key && sent.key.id);
}

function checkRateLimit(chatId, maxPerMinute = 15) {
    const now = Date.now();
    const list = (rateLimitMap.get(chatId) || []).filter((ts) => now - ts < 60 * 1000);
    if (list.length >= maxPerMinute) { rateLimitMap.set(chatId, list); return false; }
    list.push(now);
    rateLimitMap.set(chatId, list);
    evictOldest(rateLimitMap, 120);
    return true;
}

// ==================================================
// ৫. ফোন নম্বর, LID রিজলভার ও অটুট রুট ওনার চেক
// ==================================================
function normalizePhone(input = '') {
    const str = String(input || '').trim();
    if (!str || str.endsWith('@g.us') || str.includes('@lid')) return '';
    let digits = toEnDigits(str).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('01') && digits.length === 11) digits = `88${digits}`;
    else if (/^1[3-9]/.test(digits) && digits.length === 10) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function cleanLid(input = '') {
    const str = String(input || '').trim().toLowerCase();
    if (!str.includes('@lid')) return '';
    const base = str.split('@')[0].split(':')[0];
    return base ? `${base}@lid` : '';
}

function registerLidMapping(message) {
    const k = message?.key || {};
    const pairs = [[k.remoteJid, k.remoteJidAlt], [k.participant, k.participantAlt]];
    let changed = false;
    const changedPairs = [];
    for (const [a, b] of pairs) {
        if (!a || !b) continue;
        const lid = cleanLid(a) || cleanLid(b);
        const phone = normalizePhone(a) || normalizePhone(b);
        if (lid && phone && lidMap[lid] !== phone) {
            lidMap[lid] = phone;
            changed = true;
            changedPairs.push({ lid, phone });
        }
    }
    if (changed) {
        if (Object.keys(lidMap).length > MAX_LID_MAP_KEYS + 25) prunePersistentStores();
        scheduleSaveJson(LID_MAP_FILE, lidMap, 5000);
        // D2-2 (§2, M-3(a)) — নতুন/বদলানো জোড়া গ্রাফে শেখাও (shadow —
        // সিদ্ধান্ত নয়; শুধু বদলানো জোড়া, প্রতি মেসেজে নয়)।
        try { learnChangedLidPairsToGraph(changedPairs); } catch {}
    }
}

// D2-2 (§2, M-3(a)) — lid_map-এর নতুন জোড়া identityGraph-এ learn।
//  - root-ফোন ↔ নতুন LID → pending-কিউ (Q4; গ্রাফে auto-verify নয়)।
//  - root-LID ↔ অন্য ফোন → দ্বন্দ্ব; শেখা নয়, শুধু লগ।
//  - বাকি জোড়া → গ্রাফে থাকা ব্যক্তিতে learnAlias ('learned') —
//    plan-অনুযায়ী learnAlias-মাত্র, auto-create নয়।
function learnChangedLidPairsToGraph(changedPairs = []) {
    if (!changedPairs.length) return;
    let graph = null;
    let lockMod = null;
    try { graph = require('./identityGraph'); } catch {}
    try { lockMod = require('./superOwnerLock'); } catch {}
    if (!graph && !lockMod) return;
    let frozen = null;
    try { frozen = lockMod?.getFrozenRoot?.() || null; } catch {}
    if (!frozen) frozen = { phone: '8801869332798', lid: '214401160331317@lid' };
    for (const pair of changedPairs) {
        const lid = pair?.lid || '';
        const phone = pair?.phone || '';
        if (!lid || !phone) continue;
        try {
            if (phone === frozen.phone && lid !== frozen.lid) {
                lockMod?.queueLearnedRootLid?.(lid, { source: 'mayaCore-lid-map', phone });
                continue;
            }
            if (lid === frozen.lid && phone !== frozen.phone) {
                console.log(`[GraphShadow] root-lid-conflict lid=${lid} phone=${phone} — শেখা হয়নি`);
                continue;
            }
            if (!graph) continue;
            const hit = graph.resolveUid(phone) || graph.resolveUid(lid);
            if (!hit || hit.uid === 'ROOT-000') continue;
            graph.learnAlias(hit.uid, phone, { source: 'mayaCore-lid-map', confidence: 'learned' });
            graph.learnAlias(hit.uid, lid, { source: 'mayaCore-lid-map', confidence: 'learned' });
        } catch {}
    }
}

function resolvePhone(jidOrNum = '', message = null, tenantId = null) {
    const raw = String(jidOrNum || '').trim();
    if (raw.endsWith('@g.us')) return '';

    const direct = normalizePhone(raw);
    if (direct) return direct;

    const rawLid = cleanLid(raw);
    if (message?.key) {
        const remoteJid = String(message.key.remoteJid || '').trim();
        const participant = String(message.key.participant || '').trim();
        const isGroup = remoteJid.endsWith('@g.us');

        if (isGroup) {
            const matchesPart = !raw || raw === participant || (rawLid && rawLid === cleanLid(participant));
            if (matchesPart) {
                const altPhone = normalizePhone(message.key.participantAlt);
                if (altPhone) return altPhone;
            }
        } else {
            const matchesRemote = !raw || raw === remoteJid || (rawLid && rawLid === cleanLid(remoteJid));
            if (matchesRemote) {
                const altPhone = normalizePhone(message.key.remoteJidAlt);
                if (altPhone) return altPhone;
            }
        }
    }

    // D4-3 — tenant shard first (dual-read), global lidMap fallback.
    if (rawLid && tenantId) {
        const tenantPhone = resolveLidForTenant(tenantId, rawLid);
        if (tenantPhone) return tenantPhone;
    }
    return (rawLid && lidMap[rawLid]) ? lidMap[rawLid] : '';
}

// D4-3 (Final Directive §4) — tenant lid_map dual-read: the tenant
// shard (data/tenants/<id>/lid_map.json) wins per key; the global
// lidMap is the fallback. opts.baseDir / opts.globalLidMap exist for
// tests; production callers pass neither (defaults apply).
function resolveLidForTenant(tenantId, lid, opts = {}) {
    const clean = cleanLid(lid);
    if (!clean) return '';
    const globalMap = (opts.globalLidMap && typeof opts.globalLidMap === 'object') ? opts.globalLidMap : lidMap;
    try {
        const merged = tenantShards?.readLidMapDual?.(opts.baseDir || DATA_DIR, tenantId, globalMap);
        if (merged?.map) return merged.map[clean] || '';
    } catch {}
    return globalMap[clean] || '';
}

function toJid(phoneOrJid = '') {
    const str = String(phoneOrJid).trim();
    if (!str) return '';
    if (str.includes('@')) return str;
    const num = normalizePhone(str);
    return num ? `${num}@s.whatsapp.net` : '';
}

function resolveBlockableJid(chatId, message = null) {
    const phone = resolvePhone(chatId, message);
    return phone ? `${phone}@s.whatsapp.net` : chatId;
}

function getOwnerJid(sock) {
    const botNum = normalizePhone(sock?.user?.id || '');
    if (botNum && !(typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(botNum, botNum))) {
        return `${botNum}@s.whatsapp.net`;
    }
    return `${IMMUTABLE_ROOT_OWNER}@s.whatsapp.net`;
}

function isSelfChat(sock, chatId = '', message = null) {
    if (!chatId || chatId.endsWith('@g.us')) return false;
    const botNum = normalizePhone(sock?.user?.id || '');
    const botLid = cleanLid(sock?.user?.lid || '');
    const cNum = resolvePhone(chatId, message);
    const cLid = cleanLid(chatId);

    if (botNum && cNum && cNum === botNum) return true;
    if (botLid && cLid && cLid === botLid) return true;
    if (!botNum && !botLid) return cNum === IMMUTABLE_ROOT_OWNER;
    return false;
}

function isOwnerMessage(message, senderId = '', sock = null) {
    if (message?.key?.fromMe) {
        const botNum = normalizePhone(sock?.user?.id || '');
        const botLid = cleanLid(sock?.user?.lid || '');
        if (typeof settings.isBlockedSudoJid === 'function' && (botNum || botLid)) {
            if (settings.isBlockedSudoJid(botNum, botLid)) return false;
        }
        return true;
    }

    const rawSender = senderId || message?.key?.participant || message?.key?.remoteJid || '';
    const altSender = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';

    if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(rawSender, altSender)) return true;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(rawSender, altSender)) return false;

    if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function') {
        try { if (global.__PRIME_IS_DYNAMIC_OWNER__(rawSender, altSender, message)) return true; } catch {}
    }
    if (typeof settings.isOwnerJid === 'function' && settings.isOwnerJid(rawSender, altSender)) return true;

    const sNum = resolvePhone(rawSender, message);
    if (!sNum) return false;
    if (sNum === IMMUTABLE_ROOT_OWNER) return true;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(sNum, sNum)) return false;

    const botNum = normalizePhone(sock?.user?.id || '');
    const allOwners = typeof settings.getAllOwnerNumbers === 'function' ? settings.getAllOwnerNumbers() : OWNER_NUMBERS;
    return Boolean(allOwners.includes(sNum) || (botNum && sNum === botNum));
}

// ITEM 7 — cached Intl formatters (aiOrchestrator.js pattern); timezone from
// settings (BOT_TIMEZONE), never a hand-rolled +6h offset. Return shape of
// getDhakaTimeInfo() is unchanged.
// NOTE: Intl bn-BD spells January/February with য + nukta (জানুয়ারি,
// ফেব্রুয়ারি) where the old hand list used precomposed য় (জানুয়ারি,
// ফেব্রুয়ারি) — visually identical, equally correct standard spelling.
const MAYA_TIMEZONE = settings?.timezone || 'Asia/Dhaka';
const fmtDhakaClock = new Intl.DateTimeFormat('en-US', { timeZone: MAYA_TIMEZONE, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', day: 'numeric', month: 'numeric', year: 'numeric' });
const fmtDhakaDayName = new Intl.DateTimeFormat('bn-BD', { timeZone: MAYA_TIMEZONE, weekday: 'long' });
const fmtDhakaMonthName = new Intl.DateTimeFormat('bn-BD', { timeZone: MAYA_TIMEZONE, month: 'long' });

function getDhakaTimeInfo() {
    const now = new Date();
    const parts = {};
    for (const p of fmtDhakaClock.formatToParts(now)) parts[p.type] = p.value;
    const h = Number(parts.hour || 0) % 24;
    const m = Number(parts.minute || 0);
    const d = Number(parts.day || 1);
    const y = Number(parts.year || 1970);
    const dayName = fmtDhakaDayName.format(now);
    const dateFormatted = `${d} ${fmtDhakaMonthName.format(now)} ${y}`;

    let period = 'দিন';
    if (h >= 4 && h < 6) period = 'ভোর';
    else if (h >= 6 && h < 12) period = 'সকাল';
    else if (h >= 12 && h < 15) period = 'দুপুর';
    else if (h >= 15 && h < 18) period = 'বিকাল';
    else if (h >= 18 && h < 20) period = 'সন্ধ্যা';
    else if (h >= 20 && h < 23) period = 'রাত';
    else period = 'গভীর রাত';

    return {
        hour: h, minute: m, period, dayName, dateFormatted,
        formatted: `${dateFormatted} • ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'} (${period}, ${dayName})`
    };
}

// ==================================================
// ৬. বাংলা বনাম বাংলিশ মিররিং ইঞ্জিন
// ==================================================
function detectMessageScript(text = '') {
    const clean = normalizeBn(text).replace(/https?:\/\/\S+/gi, ' ').replace(/\[[^\]]*\]/g, ' ').trim();
    if (!clean || clean.length < 2) return 'neutral';
    if ((clean.match(/[\u0980-\u09FF]/g) || []).length >= 2) return 'bn';

    if (langGuard?.analyzeLanguage) {
        const res = langGuard.analyzeLanguage(clean, {});
        if (res.source === 'neutral_sticky' || res.source === 'symbols_sticky') return 'neutral';
        if (res.mode === 'banglish_reply') return 'banglish';
        if (res.mode === 'en') return 'en';
    }
    return 'neutral';
}

function analyzeLanguageScript(chatId, text = '', senderId = '', message = null) {
    if (!text || text.startsWith('.')) return 'neutral';
    const script = detectMessageScript(text);
    if (script === 'neutral') return 'neutral';
    const profile = getOrCreateProfile(chatId, senderId, '', message);
    if (!profile.langScores) profile.langScores = { bn: 0, banglish: 0, en: 0 };
    if (script === 'bn') profile.langScores.bn += 1;
    else if (script === 'banglish') profile.langScores.banglish += 1;
    else if (script === 'en') profile.langScores.en += 1;
    saveProfiles();
    return script;
}

function getEffectiveScriptMode(chatId, senderId = '', currentText = '', message = null) {
    const currentScript = detectMessageScript(currentText);
    if (langGuard?.analyzeLanguage) {
        const analysis = langGuard.analyzeLanguage(currentText, { chatId });
        return { mode: analysis.mode, style: analysis.style, source: analysis.source, currentScript };
    }
    const profile = getOrCreateProfile(chatId, senderId, '', message);
    const scores = profile.langScores || { bn: 0, banglish: 0, en: 0 };
    if (currentScript === 'banglish') return { mode: 'banglish_reply', currentScript };
    if (currentScript === 'en' && scores.bn === 0) return { mode: 'en', currentScript };
    return { mode: 'bn_only', currentScript };
}

function buildLanguageDirective(scriptInfo = { mode: 'bn_only', style: 'tumi' }) {
    const mode = scriptInfo?.mode || 'bn_only';
    const style = scriptInfo?.style || 'tumi';
    if (langGuard?.getLanguageOverridePrompt) return langGuard.getLanguageOverridePrompt(mode, style);
    if (mode === 'banglish_reply') return '[MANDATORY BANGLISH LOCK]: Reply 100% in natural Bangladeshi Banglish using ONLY English A-Z letters.';
    if (mode === 'en') return '[MANDATORY ENGLISH LOCK]: Reply concisely in natural human English.';
    return '[MANDATORY BANGLA LOCK]: স্বাভাবিক বাংলাদেশি বাংলায় উত্তর দাও। প্রতিটি বাক্যের শেষে সঠিক দাঁড়ি (।) ব্যবহার করো।';
}

// ==================================================
// ৭. আইসোলেটেড সেলফ-লার্নিং, প্রোফাইল, লিড, মেমোরি ও জিরো-হোয়াইট-বক্স কার্ড
// ==================================================
function getProfileKey(chatId, senderId = '', message = null) {
    const rawChat = String(chatId || '').trim();
    const rawSender = String(senderId || '').trim();
    if (rawChat.endsWith('@g.us')) {
        if (rawSender && !rawSender.endsWith('@g.us')) {
            const memberKey = resolvePhone(rawSender, message) || cleanLid(rawSender) || rawSender.split('@')[0].split(':')[0];
            if (memberKey) return `grp:${rawChat.split('@')[0]}::${memberKey}`;
        }
        return rawChat;
    }
    return resolvePhone(rawChat, message) || resolvePhone(rawSender, message) || cleanLid(rawChat) || cleanLid(rawSender) || rawChat;
}

function getMemoryKey(chatId, senderId = '', message = null) {
    const rawChat = String(chatId || '').trim();
    if (rawChat.endsWith('@g.us')) return rawChat;
    return resolvePhone(rawChat, message) || resolvePhone(senderId, message) || cleanLid(rawChat) || rawChat;
}

function recordIncomingForTraining(chatId, text = '', message = null) {
    const clean = String(text || '').trim();
    if (!clean || clean.startsWith('.') || clean.length < 2 || containsSensitiveSecret(clean)) return;
    const isVerified = isOwnerMessage(message, message?.key?.participant || chatId);
    if (!isVerified && isImpersonationText(clean)) return;

    const key = getProfileKey(chatId, message?.key?.participant || chatId, message);
    if (!key) return;
    lastIncomingMap.set(key, { text: clean.slice(0, 180), ts: Date.now() });
    evictOldest(lastIncomingMap, 80);
}

function learnFromOwnerReply(chatId, ownerReply = '', message = null) {
    const reply = normalizeBn(ownerReply).trim();
    if (!reply || reply.startsWith('.') || reply.length < 2 || reply.length > 360 || containsSensitiveSecret(reply)) return;
    if (/PRIME MONIR •|Ishak Ai •|Ishak Ai v|Connected|মায়া v/i.test(reply)) return;

    const key = getProfileKey(chatId, chatId, message);
    const lastIn = lastIncomingMap.get(key);
    const sm = trainingData.styleMetrics || { avgReplyLen: 45, emojiRate: 0.35, samples: 0, topEmojis: {} };
    const emojis = reply.match(/\p{Extended_Pictographic}/gu) || [];
    sm.samples = (sm.samples || 0) + 1;
    sm.avgReplyLen = Math.round((sm.avgReplyLen || 45) * 0.85 + reply.length * 0.15);
    sm.emojiRate = Number(((sm.emojiRate || 0.35) * 0.85 + (emojis.length ? 1 : 0) * 0.15).toFixed(2));
    if (!sm.topEmojis) sm.topEmojis = {};
    for (const em of emojis.slice(0, 3)) sm.topEmojis[em] = (sm.topEmojis[em] || 0) + 1;
    const emEntries = Object.entries(sm.topEmojis);
    if (emEntries.length > 25) sm.topEmojis = Object.fromEntries(emEntries.sort((a, b) => b[1] - a[1]).slice(0, 16));
    trainingData.styleMetrics = sm;

    const words = reply.split(/\s+/).filter((w) => w.length >= 2 && w.length <= 18 && !/^https?:/i.test(w));
    for (const w of words.slice(0, 12)) {
        const cleanW = w.replace(/[.,!?'"()]/g, '').toLowerCase();
        if (cleanW.length >= 2) trainingData.ownerPhrases[cleanW] = (trainingData.ownerPhrases[cleanW] || 0) + 1;
    }
    const phraseEntries = Object.entries(trainingData.ownerPhrases);
    if (phraseEntries.length > 100) trainingData.ownerPhrases = Object.fromEntries(phraseEntries.sort((a, b) => b[1] - a[1]).slice(0, 80));

    if (lastIn && Date.now() - lastIn.ts <= 20 * 60 * 1000 && !isImpersonationText(lastIn.text)) {
        const pair = { q: lastIn.text, a: reply.slice(0, 200), ts: Date.now() };
        if (!trainingData.perContactExamples[key]) trainingData.perContactExamples[key] = [];
        trainingData.perContactExamples[key].push(pair);
        if (trainingData.perContactExamples[key].length > 5) trainingData.perContactExamples[key] = trainingData.perContactExamples[key].slice(-5);
        lastIncomingMap.delete(key);
    }

    trainingData.totalLearned += 1;
    scheduleSaveJson(TRAINING_FILE, trainingData, 5000);
}

const TOPIC_SIGNALS = [
    { tag: 'Android Root/ROM', rx: /(রুট|root|magisk|kernelsu|custom\s*rom|bootloader|twrp|orangefox|unbrick|আনব্রিক)/i },
    { tag: 'VPN/Config', rx: /(dark\s*tunnel|ডার্ক\s*টানেল|কনফিগ|config|vless|trojan|vpn|বাইপাস)/i },
    { tag: 'Web/App/Bot Dev', rx: /(ওয়েবসাইট|website|অ্যাপ|app\s*dev|সফটওয়্যার|বট|bot|কোড|coding|react|firebase)/i },
    { tag: 'Gaming', rx: /(free\s*fire|ফ্রি\s*ফায়ার|pubg|গেম|game|rank|প্যানেল)/i },
    { tag: 'Friendly Chat', rx: /(কেমন আছ|kemon ach|কি করো|ki koro|খাওয়া|ঘুম|ভালোবাসি|miss)/i }
];

function learnFromUserInteraction(chatId, senderId = '', userText = '', message = null) {
    const clean = normalizeBn(userText).trim();
    if (!clean || clean.startsWith('.') || clean.length < 3 || containsSensitiveSecret(clean)) return;
    if (!isOwnerMessage(message, senderId) && isImpersonationText(clean)) return;

    const profile = getOrCreateProfile(chatId, senderId, '', message);
    if (!Array.isArray(profile.interests)) profile.interests = [];
    profile.avgUserLen = profile.avgUserLen ? Math.round(profile.avgUserLen * 0.85 + clean.length * 0.15) : clean.length;

    let updated = false;
    for (const { tag, rx } of TOPIC_SIGNALS) {
        if (rx.test(clean)) {
            if (!profile.interests.includes(tag)) {
                profile.interests.push(tag);
                if (profile.interests.length > 5) profile.interests = profile.interests.slice(-5);
                updated = true;
            }
            trainingData.topicCounters[tag] = (trainingData.topicCounters[tag] || 0) + 1;
            trainingData.totalLearned += 1;
            scheduleSaveJson(TRAINING_FILE, trainingData, 6000);
        }
    }
    if (updated) saveProfiles();
}

function scoreExampleRelevance(query = '', exampleQ = '') {
    if (!query || !exampleQ) return 0;
    const qWords = new Set(normalizeBn(query).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);
    const eWords = normalizeBn(exampleQ).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
    if (!qWords.size || !eWords.length) return 0;
    let hits = 0;
    for (const w of eWords) if (qWords.has(w)) hits += 1;
    return hits / Math.sqrt(qWords.size * eWords.length);
}

function buildLearnedContext(chatId, senderId = '', message = null, currentQuery = '') {
    const key = getProfileKey(chatId, senderId, message);
    if (!key) return '';

    const isVerified = isOwnerMessage(message, senderId);
    const liveOwner = getLiveIdentity().ownerName;
    const parts = [];

    const rawContactAll = trainingData.perContactExamples[key] || [];
    const contactAll = isVerified
        ? rawContactAll
        : rawContactAll.filter((e) => e && !isImpersonationText(e.q) && !isLeakedOwnerAckText(e.a));

    if (contactAll.length) {
        const selected = currentQuery
            ? contactAll.map((e) => ({ e, s: scoreExampleRelevance(currentQuery, e.q) }))
                .sort((a, b) => b.s - a.s || (b.e.ts || 0) - (a.e.ts || 0)).slice(0, 3).map((x) => x.e)
            : contactAll.slice(-3);
        parts.push(`# এই ব্যক্তির সাথে ${liveOwner}-এর আগের কথার ধরন:\n` + selected.map((e) => `- সে: "${e.q}" -> ${liveOwner}: "${e.a}"`).join('\n'));
    }

    const profile = contactProfiles[key];
    if (profile?.interests?.length) parts.push(`# এই ব্যক্তির আগ্রহের বিষয়: ${profile.interests.join(', ')}`);
    if (!String(chatId).endsWith('@g.us') && memoryEngine?.getProfileContextBlock) {
        const memBlock = memoryEngine.getProfileContextBlock(chatId);
        if (memBlock && (isVerified || !isImpersonationText(memBlock))) parts.push(memBlock);
    }

    const topPhrases = Object.entries(trainingData.ownerPhrases).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w]) => w);
    if (topPhrases.length) parts.push(`# সাধারণ শব্দচয়ন: ${topPhrases.join(', ')}`);

    const sm = trainingData.styleMetrics;
    if (sm && sm.samples >= 5) {
        const favEmojis = Object.entries(sm.topEmojis || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([e]) => e).join(' ');
        parts.push(`# স্টাইল: ${sm.avgReplyLen < 55 ? 'সংক্ষিপ্ত ও সরাসরি' : 'মাঝারি ও গোছানো'}${favEmojis ? ` (${favEmojis})` : ''}।`);
    }

    return parts.length ? `\n${parts.join('\n')}` : '';
}

function getTrainingStats() {
    const topPhrases = Object.entries(trainingData.ownerPhrases).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w, c]) => `${w}(${c})`);
    const topTopics = Object.entries(trainingData.topicCounters || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}(${v})`);
    const slStats = styleLearner?.getStyleLearnerStats ? styleLearner.getStyleLearnerStats() : null;
    return {
        totalLearned: trainingData.totalLearned + (slStats?.ownerRepliesAnalyzed || 0),
        globalExamples: trainingData.globalExamples.length,
        contactsTrained: Object.keys(trainingData.perContactExamples).length,
        profilesTracked: Object.keys(contactProfiles).length,
        correctionsLearned: slStats?.correctionsLearned || 0,
        avgReplyLen: trainingData.styleMetrics?.avgReplyLen || 45,
        topPhrases, topTopics
    };
}

function clearTrainingData() {
    trainingData = {
        globalExamples: [], perContactExamples: {}, ownerPhrases: {}, topicCounters: {},
        styleMetrics: { avgReplyLen: 45, emojiRate: 0.35, samples: 0, topEmojis: {} }, totalLearned: 0
    };
    saveJson(TRAINING_FILE, trainingData);
}

function isIgnoredLeadSource(chatId = '', senderId = '', text = '') {
    if (typeof settings.isOwnBotJid === 'function' && (settings.isOwnBotJid(chatId) || settings.isOwnBotJid(senderId))) return true;
    if (typeof settings.isBlockedSudoJid === 'function' && (settings.isBlockedSudoJid(chatId, senderId))) return true;
    const ignoreList = settings?.maya?.knowledge?.ignoreLeadNumbers || [];
    const ph1 = normalizePhone(chatId), ph2 = normalizePhone(senderId);
    if ((ph1 && ignoreList.includes(ph1)) || (ph2 && ignoreList.includes(ph2))) return true;
    return Boolean(text && BOT_AUTOMATION_RE.test(text));
}

function detectContactEscalation(text = '') {
    const clean = normalizeBn(text).trim();
    if (!clean || clean.length < 3 || BOT_AUTOMATION_RE.test(clean)) return null;
    if (/(জরুরি|urgent|emergency|হাসপাতাল|অ্যাক্সিডেন্ট|টাকা লাগবে|বিকাশ কর|কল দে এখন)/i.test(clean)) return { category: 'জরুরি মেসেজ 🚨', priority: 'urgent', intent: 'জরুরি যোগাযোগ' };
    if (/(ফোন\s*ডেড|ডেড\s*হয়ে|unbrick|আনব্রিক|বুটলুপ|bootloop|লোগোতে\s*আটকে|সফটওয়্যার\s*নষ্ট)/i.test(clean)) return { category: 'আনব্রিক / ডেড ফোন 🛠️', priority: 'high', intent: 'ফোন রিকভারি সার্ভিস' };
    if (/(রুট\s*(?:করব|করতে\s*চাই|করাব|করে\s*নিব|করানো)|root\s*(?:korbo|korte\s*chai|korabo|nibo)|custom\s*rom\s*(?:দিব|লাগবে|করব)|বুটলোডার\s*আনলক)/i.test(clean)) return { category: 'Android Root / ROM 🔓', priority: 'high', intent: 'রুট বা কাস্টম রম করাতে আগ্রহী' };
    if (/(ওয়েবসাইট\s*(?:বানাব|করাব|লাগবে)|website\s*(?:banabo|lagbe|need|hire)|অ্যাপ\s*(?:বানাব|করাব|লাগবে)|বট\s*(?:বানাব|নিব|লাগবে)|প্রজেক্ট\s*করাব|কাজ\s*করাব|hire\s*(?:you|monir)|অর্ডার\s*করব|পেমেন্ট\s*করব|দাম\s*কত)/i.test(clean)) return { category: 'প্রজেক্ট / পেইড অর্ডার 💼', priority: 'high', intent: 'কাজ করাতে বা অর্ডার করতে আগ্রহী' };
    if (/(ডার্ক\s*টানেল\s*(?:কনফিগ|ফাইল)|পেইড\s*কনফিগ|কনফিগ\s*(?:নিব|কিনব|লাগবে)|config\s*(?:lagbe|nibo|kinbo))/i.test(clean)) return { category: 'VPN / Dark Tunnel কনফিগ 🔐', priority: 'high', intent: 'কনফিগ ফাইল নিতে আগ্রহী' };
    if (/(?:মনির(?:ের)?|বস(?:ের)?|মালিক(?:ের)?|আপনার\s*সাথে|তোমার\s*বস)\s*(?:সাথে\s*কথা|কথা\s*বলব|যোগাযোগ|নম্বর\s*দাও|কল\s*দাও)|(?:talk\s+to\s+monir|contact\s+monir|call\s+me\s+please)/i.test(clean)) return { category: 'সরাসরি যোগাযোগের অনুরোধ 📞', priority: 'high', intent: `${getLiveIdentity().ownerName}-এর সাথে সরাসরি কথা বলতে চান` };
    return null;
}

async function notifyOwnerOfInterestedContact(sock, { chatId, senderId = '', pushName = '', userMessage = '', message = null } = {}) {
    if (!sock || !sock.user || !userMessage) return false;
    if (isSelfChat(sock, chatId, message) || isOwnerMessage(message, senderId, sock)) return false;
    if (isIgnoredLeadSource(chatId, senderId, userMessage)) return false;

    const info = detectContactEscalation(userMessage);
    if (!info) return false;

    const phone = resolvePhone(senderId, message) || resolvePhone(chatId, message) || String(senderId || chatId).split('@')[0];
    const cooldownKey = `${phone}:${info.category}`;
    const now = Date.now();
    const minGap = info.priority === 'urgent' ? 3 * 60 * 1000 : 25 * 60 * 1000;
    if (now - (escalationCooldownMap.get(cooldownKey) || 0) < minGap) return false;

    escalationCooldownMap.set(cooldownKey, now);
    evictOldest(escalationCooldownMap, 70);

    const profile = getOrCreateProfile(chatId, senderId, pushName, message);
    const factsLine = profile?.facts?.length ? `\n• *জানা তথ্য:* ${profile.facts.slice(-3).join(' | ')}` : '';
    const phoneDisplay = /^\d{10,15}$/.test(phone) ? `+${phone}` : phone;

    const details = `• *ক্যাটাগরি:* ${info.category}\n• *ব্যক্তি:* ${pushName || profile?.name || 'অজানা'} (\`${phoneDisplay}\`)\n• *উদ্দেশ্য:* ${info.intent}${factsLine}\n• *মেসেজ:* _"${normalizeBn(userMessage).slice(0, 220)}"_`;
    logActivity(info.priority === 'urgent' ? 'urgent' : 'lead', `${pushName || 'Client'} (${phoneDisplay})`, `[${info.category}] ${userMessage.slice(0, 90)}`);
    await sendOwnerAlert(sock, 'আগ্রহী কন্টাক্ট অ্যালার্ট 🔔', details);
    return true;
}

function logActivity(type, senderLabel, summary) {
    activityLog.push({
        type, sender: String(senderLabel || 'Unknown').slice(0, 40),
        summary: String(summary || '').slice(0, 120),
        time: new Date().toLocaleTimeString('bn-BD', { timeZone: settings?.timezone || 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true }),
        ts: Date.now()
    });
    if (activityLog.length > MAX_ACTIVITY_LOG) activityLog = activityLog.slice(-MAX_ACTIVITY_LOG);
    scheduleSaveJson(ACTIVITY_FILE, activityLog, 5000);
}

function getActivityLog() { return activityLog; }
function clearActivityLog() { activityLog = []; saveJson(ACTIVITY_FILE, activityLog); }
function getAllProfiles() { return contactProfiles; }

function getOrCreateProfile(chatId, senderId = '', pushName = '', message = null) {
    const key = getProfileKey(chatId, senderId, message);
    const isVerified = isKnownOwnerKey(key) || isOwnerMessage(message, senderId);
    const safeName = isVerified ? String(pushName || '').trim() : (isProtectedName(pushName) ? '' : String(pushName || '').trim());

    if (!contactProfiles[key]) {
        if (Object.keys(contactProfiles).length >= MAX_PROFILES + 15) prunePersistentStores();
        contactProfiles[key] = {
            name: safeName, manualStyle: null,
            // SHOTFIX-I (I-2) — auto-locked address form (first score-derived
            // style sticks; only an explicit .style override changes it).
            lockedStyle: null, styleLockedAt: 0,
            styleScores: { tui: 0, tumi: 0, apni: 0 }, langScores: { bn: 0, banglish: 0, en: 0 },
            // HF8 (§1.5) — ওনারের নিজের সম্বোধন-ধরন আলাদা বাকেটে: ওনার কাউকে
            // "তুই" বললে সেটা ওই চ্যাটের styleScores-এ জমা হয় না (owner-leak
            // বন্ধ) — getEffectivePronounStyle শুধু styleScores-ই পড়ে।
            ownerStyleScores: { tui: 0, tumi: 0, apni: 0 },
            interests: [], facts: [], lastWelcomeCardAt: 0, lastServiceCardAt: 0, messageCount: 0, lastSeenAt: Date.now()
        };
    }
    const p = contactProfiles[key];
    if (!p.styleScores) p.styleScores = { tui: 0, tumi: 0, apni: 0 };
    // SHOTFIX-I (I-2) — older profiles predate the lock fields.
    if (!('lockedStyle' in p)) { p.lockedStyle = null; p.styleLockedAt = 0; }
    if (!p.ownerStyleScores) p.ownerStyleScores = { tui: 0, tumi: 0, apni: 0 };
    if (!p.langScores) p.langScores = { bn: 0, banglish: 0, en: 0 };
    if (!Array.isArray(p.interests)) p.interests = [];
    if (!Array.isArray(p.facts)) p.facts = [];
    if (!isVerified && p.name && isProtectedName(p.name)) p.name = '';
    if (safeName && !p.name) p.name = safeName;

    if (memoryEngine?.ensureProfile && chatId && !String(chatId).endsWith('@g.us')) {
        memoryEngine.ensureProfile(chatId, {
            pushName: safeName,
            phone: resolvePhone(chatId, message) || resolvePhone(senderId, message) || ''
        });
    }
    return p;
}

function saveProfiles() { scheduleSaveJson(PROFILES_FILE, contactProfiles, 5000); }

const PRONOUN_PATTERNS = {
    tui: /(^|\s)(তুই|তোর|তোরে|তোকে|করিস|খাইছিস|যাবি|আসবি|বলিস|দিস|নিস|আছিস|গেলি|খাবি|শুনিস|দিবি|নিবি|tui|tor|tore|toke|koris|achis|jabi|asbi|khabi|bolis|dis|nis)(\s|[?!.,]|$)/i,
    tumi: /(^|\s)(তুমি|তোমার|তোমাকে|তোমারে|করো|আছো|যাবে|আসবে|খাবে|বলো|দাও|নাও|গেছো|খেয়েছো|শুনছো|দিবা|নিবা|tumi|tomar|tomake|koro|acho|jabe|asbe|khabo|bolo|dao|nao)(\s|[?!.,]|$)/i,
    apni: /(^|\s)(আপনি|আপনার|আপনাকে|করেন|করুন|আছেন|যাবেন|আসবেন|বলুন|দিন|নিন|দিবেন|নিবেন|ভাইয়া|স্যার|ম্যাম|apni|apnar|apnake|koren|korun|achen|jaben|bolun|diben)(\s|[?!.,]|$)/i
};

function analyzePronounStyle(chatId, text = '', isFromOwner = false, senderId = '', message = null) {
    if (!text || text.startsWith('.')) return;
    const profile = getOrCreateProfile(chatId, senderId, '', message);
    // HF8 (§1.5) — ওনারের লেখা ওনারের বাকেটে (ownerStyleScores), কন্ট্যাক্টের
    // লেখা কন্ট্যাক্টের বাকেটে (styleScores)। আগে ওনারের weight-2 একই
    // বাকেটে জমত — ওনার কাউকে "তুই" বললেই মায়া তাকেও "তুই" বলতে শিখত।
    const bucket = isFromOwner ? profile.ownerStyleScores : profile.styleScores;
    const weight = isFromOwner ? 2 : 0.6;
    let changed = false;
    if (PRONOUN_PATTERNS.tui.test(text)) { bucket.tui = Number((bucket.tui + weight).toFixed(1)); changed = true; }
    if (PRONOUN_PATTERNS.tumi.test(text)) { bucket.tumi = Number((bucket.tumi + weight).toFixed(1)); changed = true; }
    if (PRONOUN_PATTERNS.apni.test(text)) { bucket.apni = Number((bucket.apni + weight).toFixed(1)); changed = true; }
    if (changed) saveProfiles();
}

function getEffectivePronounStyle(chatId, senderId = '', role = 'auto', message = null) {
    const profile = getOrCreateProfile(chatId, senderId, '', message);
    if (profile.manualStyle) return profile.manualStyle;
    const { tui = 0, tumi = 0, apni = 0 } = profile.styleScores || {};
    // Score-derived style (HF8 §1.5 firewall included): তুই/তুমি_তুই from
    // scores is clamped to তুমি unless the role is close_friend.
    const deriveFromScores = () => {
        if (tui + tumi + apni <= 0) return null;
        let derived = null;
        if (tui >= 2 && tumi >= 2 && tui >= apni && tumi >= apni) derived = 'tumi_tui';
        else if (tui > tumi && tui > apni) derived = 'tui';
        else if (tumi > tui && tumi >= apni) derived = 'tumi';
        else if (apni > 0) derived = 'apni';
        if (!derived) return null;
        // HF8 (§1.5) — তুই ফায়ারওয়াল: স্কোর থেকে "তুই"/"তুমি_তুই" এলেও
        // ডিফল্টে তা "তুমি"-তে নামানো হয় — কোনো সিনিয়র "তুই" বললেও মায়া
        // "তুই" ফেরত দেবে না। "তুই" চলে শুধু ওনারের স্পষ্ট অনুমতিতে:
        // ওনার .role <user> close_friend সেট করলে, বা .style দিয়ে
        // manualStyle সেট করলে (উপরে early return)। role 'friend'-এর
        // ফলব্যাক 'tumi_tui' স্কোর-থেকে আসে না, তাই এখানে ধরা পড়ে না।
        if ((derived === 'tui' || derived === 'tumi_tui') && role !== 'close_friend') return 'tumi';
        return derived;
    };
    // SHOTFIX-I (I-2) — AUTO-LOCK (register): the first score-derived style
    // locks the FORMAL/INFORMAL register — the thing that flipped
    // mid-conversation for Humayra (turn 1 "Hi" → apni default, turn 2
    // "Ki koro" → tumi). The lock freezes the REGISTER, not the exact form:
    // within the informal family the exact form (তুই/তুমি/তুমি_তুই) keeps
    // tracking scores (S25/2: close_friend mixing তুই+তুমি → tumi_tui).
    // Only an explicit .style override (setManualPronounStyle, which clears
    // the lock) changes the register.
    if (profile.lockedStyle) {
        if (profile.lockedStyle === 'apni') return 'apni';
        const d = deriveFromScores();
        if (d && d !== 'apni') return d;
        // Informal register locked but apni scores now dominate: stay
        // informal (never flip back to আপনি).
        if (role === 'close_friend' && tui > tumi) return 'tui';
        return 'tumi';
    }
    const derived = deriveFromScores();
    if (derived) {
        profile.lockedStyle = derived;
        profile.styleLockedAt = Date.now();
        saveProfiles();
        return derived;
    }
    return role === 'gf' ? 'tumi' : role === 'friend' ? 'tumi_tui' : role === 'close_friend' ? 'tumi_tui' : 'apni';
}

// ==================================================
// BUGFIX-3 — সর্বনাম লক (Pronoun Consistency, লাইভ সাব-সেশন বাগ)।
// একই রিপ্লাইয়ে "আপনি/আপনার" আর "তুমি/তোমার" মেশানো বন্ধ: চ্যাটের
// address mode (style) অনুযায়ী পুরো রিপ্লাইয়ে একটাই সর্বনাম-সেট বজায়
// রাখে — LLM মেশালেও, টেমপ্লেট মেশালেও, banglish rewrite-এর পরেও।
// sanitizeHumanReply()-এর শেষে + runChatProcessing-এর ফাইনাল ধাপে চলে
// (idempotent — দুবার চললেও একই ফল)।
// সতর্কতা: \b বাংলা অক্ষরে কাজ করে না (ASCII-only), তাই স্পষ্ট
// boundary-গ্রুপ ব্যবহার করা হয়েছে; "দিন" (day-নাম) কখনো "দাও" করা হয়
// না — "দিন" বিশেষ্য হিসেবেও ব্যবহৃত হয়, ভুল বদল বিপজ্জনক।
// ==================================================
const PRONOUN_LOCK_BOUNDARY_BEFORE = '(^|[\\s।,?!;:"\'()\\[\\]{}—–-])';
const PRONOUN_LOCK_BOUNDARY_AFTER = '(?=[\\s।,?!;:"\'()\\[\\]{}—–-]|$)';

// [formal, informal-tumi, informal-tui] — প্রতিটি সারি একই অর্থের তিন রূপ।
// "দিন" ইচ্ছাকৃতভাবে বাদ (day-নাম); "দাও"→"দিন" (tumi→apni) নিরাপদ —
// "দাও" শুধুই ক্রিয়া।
const PRONOUN_LOCK_TRIPLES = [
    ['আপনি', 'তুমি', 'তুই'],
    ['আপনার', 'তোমার', 'তোর'],
    ['আপনাকে', 'তোমাকে', 'তোকে'],
    ['আপনাকে', 'তোমারে', 'তোরে'],
    ['করেন', 'করো', 'করিস'],
    ['করুন', 'করো', 'করিস'],
    ['আছেন', 'আছো', 'আছিস'],
    ['যাবেন', 'যাবে', 'যাবি'],
    ['আসবেন', 'আসবে', 'আসবি'],
    ['বলুন', 'বলো', 'বলিস'],
    ['নিন', 'নাও', 'নিস'],
    ['দিবেন', 'দিবা', 'দিবি'],
    ['নিবেন', 'নিবা', 'নিবি'],
    ['খাবেন', 'খাবে', 'খাবি'],
    ['করছেন', 'করছো', 'করছিস'],
    ['যাচ্ছেন', 'যাচ্ছো', 'যাচ্ছিস'],
    ['গেছেন', 'গেছো', 'গেছিস'],
    ['শুনছেন', 'শুনছো', 'শুনছিস'],
    // HF8 (§1.5) — আগে অনুপস্থিত ক্রিয়া-পরিবার (লক এগুলো বদলাত না)।
    ['করেছেন', 'করেছো', 'করেছিস'],
    ['পারেন', 'পারো', 'পারিস'],
    ['জানেন', 'জানো', 'জানিস'],
    ['আসছেন', 'আসছো', 'আসছিস'],
    ['খেয়েছেন', 'খেয়েছো', 'খেয়েছিস'],
    ['দেখছেন', 'দেখছো', 'দেখছিস'],
    ['চান', 'চাও', 'চাস'],
    ['apni', 'tumi', 'tui'],
    ['apnar', 'tomar', 'tor'],
    ['apnake', 'tomake', 'toke'],
    ['apnake', 'tomare', 'tore'],
    ['koren', 'koro', 'koris'],
    ['korun', 'koro', 'koris'],
    ['achen', 'acho', 'achis'],
    ['jaben', 'jabe', 'jabi'],
    ['asben', 'asbe', 'asbi'],
    ['bolun', 'bolo', 'bolis'],
    ['nin', 'nao', 'nis'],
    ['diben', 'diba', 'dibi'],
    ['niben', 'niba', 'nibi'],
    // HF8 (§1.5) — উপরের বাংলা পরিবারগুলোর Banglish রূপ।
    ['korechen', 'korecho', 'korechis'],
    ['paren', 'paro', 'paris'],
    ['janen', 'jano', 'janis'],
    ['aschen', 'ascho', 'aschis'],
    ['kheyechen', 'kheyecho', 'kheyechis'],
    ['dekhchen', 'dekhcho', 'dekhchis'],
    ['chan', 'chao', 'chas']
];
// একমুখী ম্যাপ (শুধু একদিকে নিরাপদ): tumi "দাও" → apni "দিন" ঠিক আছে,
// কিন্তু উল্টোটা (দিন→দাও) "day" ভেঙে ফেলত — তাই আলাদা তালিকা।
const PRONOUN_LOCK_ONEWAY_TUMI_TO_APNI = [['দাও', 'দিন'], ['dao', 'din']];

function _pronounLockReplace(text, fromWord, toWord) {
    const esc = String(fromWord).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${PRONOUN_LOCK_BOUNDARY_BEFORE}(${esc})${PRONOUN_LOCK_BOUNDARY_AFTER}`, 'giu');
    return String(text).replace(re, (m, pre, word) => {
        const first = String(word || '').charAt(0);
        const repl = first && first === first.toUpperCase() && first !== first.toLowerCase()
            ? String(toWord).charAt(0).toUpperCase() + String(toWord).slice(1)
            : toWord;
        return `${pre}${repl}`;
    });
}

// style: 'apni' | 'tumi' | 'tui' | 'tumi_tui' (tumi+tui মিশতে দেয়, apni→tumi)।
// অচেনা/'auto' style হলে অপরিবর্তিত ফেরত (অনুমান করে বদলানো হয় না)।
function enforcePronounLock(reply = '', style = 'tumi') {
    let out = String(reply || '');
    if (!out) return out;
    const s = String(style || '').trim().toLowerCase();
    // triple ইনডেক্স: 0=apni, 1=tumi, 2=tui।
    const apply = (fromIdx, toIdx) => {
        for (const triple of PRONOUN_LOCK_TRIPLES) {
            out = _pronounLockReplace(out, triple[fromIdx], triple[toIdx]);
        }
    };
    if (s === 'apni') {
        apply(1, 0); // tumi → apni
        apply(2, 0); // tui → apni
        for (const [from, to] of PRONOUN_LOCK_ONEWAY_TUMI_TO_APNI) out = _pronounLockReplace(out, from, to);
    } else if (s === 'tumi') {
        apply(0, 1); // apni → tumi (দিন→দাও নয় — one-way তালিকায় নেই)
        apply(2, 1); // tui → tumi
    } else if (s === 'tui') {
        apply(0, 1); // apni → tumi (মাঝের ধাপ)
        apply(1, 2); // tumi → tui
    } else if (s === 'tumi_tui') {
        apply(0, 1); // apni → tumi; tumi/tui মিশতে দেওয়া হয়
    } else {
        return out;
    }
    return out;
}

function setManualPronounStyle(target, style, message = null) {
    const key = resolvePhone(target, message) || target;
    const profile = getOrCreateProfile(key);
    profile.manualStyle = style === 'auto' ? null : style;
    // SHOTFIX-I (I-2) — an explicit .style override owns the address form:
    // clear the auto-lock so a later 'auto' re-derives fresh from scores.
    profile.lockedStyle = null;
    profile.styleLockedAt = 0;
    saveJson(PROFILES_FILE, contactProfiles);
    if (langGuard?.setChatStyleLock) langGuard.setChatStyleLock(toJid(key) || target, style === 'tumi_tui' ? 'tumi' : style);
    return key;
}

// ==================================================
// SHOTFIX-I (I-2) — post-generation pronoun guard.
// enforcePronounLock rewrites the triples it knows; this detector catches
// the leftovers it misses (future-tense "করবেন/বলবেন/দেবেন", which are not
// in PRONOUN_LOCK_TRIPLES). "দিন" is deliberately NOT an apni token here:
// as a noun it means "day" ("ভালো দিন কাটুক") and would false-positive.
// ==================================================
const PRONOUN_MISMATCH_PATTERNS = {
    apni: /(^|[\s।,?!;:"'()\[\]{}—–-])(আপনি|আপনার|আপনাকে|করেন|করুন|আছেন|যাবেন|আসবেন|বলুন|নিন|দিবেন|নিবেন|খাবেন|করছেন|করবেন|বলবেন|দেবেন|নেবেন|দেখবেন|শুনবেন|জানবেন|পারবেন|চাইবেন|apni|apnar|apnake|koren|korun|achen|jaben|bolun|diben|korben|bolben)(?=[\s।,?!;:"'()\[\]{}—–-]|$)/iu,
    tumi: /(^|[\s।,?!;:"'()\[\]{}—–-])(তুমি|তোমার|তোমাকে|তোমারে|করো|আছো|যাবে|আসবে|খাবে|বলো|দাও|নাও|গেছো|খেয়েছো|শুনছো|দিবা|নিবা|tumi|tomar|tomake|koro|acho|jabe|asbe|bolo|dao|nao)(?=[\s।,?!;:"'()\[\]{}—–-]|$)/iu,
    tui: /(^|[\s।,?!;:"'()\[\]{}—–-])(তুই|তোর|তোরে|তোকে|করিস|খাইছিস|যাবি|আসবি|বলিস|দিস|নিস|আছিস|গেলি|খাবি|শুনিস|দিবি|নিবি|tui|tor|tore|toke|koris|achis|jabi|asbi|khabi|bolis|dis|nis)(?=[\s।,?!;:"'()\[\]{}—–-]|$)/iu
};

function detectPronounMismatch(text = '', style = 'tumi') {
    const s = String(style || '').trim().toLowerCase();
    const clean = String(text || '');
    if (!clean) return { mismatched: false, found: [] };
    let found = [];
    if (s === 'tumi') found = ['apni', 'tui'].filter((n) => PRONOUN_MISMATCH_PATTERNS[n].test(clean));
    else if (s === 'apni') found = ['tumi', 'tui'].filter((n) => PRONOUN_MISMATCH_PATTERNS[n].test(clean));
    else if (s === 'tui') found = ['apni', 'tumi'].filter((n) => PRONOUN_MISMATCH_PATTERNS[n].test(clean));
    else if (s === 'tumi_tui') found = ['apni'].filter((n) => PRONOUN_MISMATCH_PATTERNS[n].test(clean));
    else return { mismatched: false, found: [] };
    return { mismatched: found.length > 0, found };
}

function getLockedFormFallbackReply(style = 'tumi') {
    const s = String(style || 'tumi').trim().toLowerCase();
    if (s === 'apni') return 'আচ্ছা, বুঝেছি। আর কিছু বলবেন?';
    if (s === 'tui') return 'আচ্ছা, বুঝেছি। আর কিছু বলবি?';
    return 'আচ্ছা, বুঝেছি। আর কিছু বলবে?';
}

// SHOTFIX-I (I-2) — post-generation strip of vocative pet-name address
// ("জান"/"বাবু"/"jan"/"babu"). The ban was prompt-only (rule 8); the LLM
// could still emit it. Only comma-adjacent vocative uses are stripped:
// "জান," at a sentence start, ", জান" before ?/!/।/end, and "আরে জান,".
// The VERB "জান" ("তুমি কি জান?", "আমি জানি") is NEVER touched —
// stripping it would corrupt real sentences.
function stripPetNameAddress(text = '') {
    let out = String(text || '');
    if (!out) return out;
    out = out.replace(/(^|[,\n])\s*(জান|বাবু|jan|babu)\s*,/giu, '$1');
    out = out.replace(/,\s*(জান|বাবু|jan|babu)\s*(?=[?!।]|$)/giu, '');
    out = out.replace(/(আরে|ও|আচ্ছা|হ্যাঁ|ওহো|arey|o|accha)\s+(জান|বাবু|jan|babu)\s*,/giu, '$1,');
    return out.replace(/[ \t]{2,}/g, ' ').replace(/^\s*,\s*/, '').trim();
}

const BAD_FACT_VALUES = /^(না|নাই|নেই|নয়|কি|কী|কেন|কেমন|কোনো|কিছু|কিছুই|no|not|nothing|none|ok|yes|হ্যাঁ|জ্বী)$/i;

function extractAndSaveFacts(chatId, senderId, text = '', message = null) {
    if (!text || containsSensitiveSecret(text)) return;
    const isVerified = isOwnerMessage(message, senderId);
    if (!isVerified && isImpersonationText(text)) return;

    const profile = getOrCreateProfile(chatId, senderId, '', message);
    profile.messageCount = (profile.messageCount || 0) + 1;
    profile.lastSeenAt = Date.now();

    const patterns = [
        { regex: /(?:আমার নাম|amr nam|amar nam|my name is)\s+([a-zA-Z\u0980-\u09FF]{2,20}(?:\s+[a-zA-Z\u0980-\u09FF]{2,15})?)/i, label: 'নাম' },
        { regex: /(?:আমার ফোন|ফোন মডেল|amr phone|amar phone|phone model|my phone is)\s*(?:হলো|হল|is|:)?\s*([a-zA-Z0-9\s\-+]{3,28})/i, label: 'ফোন মডেল' },
        { regex: /(?:আমার বাসা|আমি থাকি|amr basa|ami thaki|i am from)\s+([a-zA-Z\u0980-\u09FF\s]{3,22})/i, label: 'লোকেশন' },
        { regex: /(?:আমার জন্মদিন|my birthday)\s*(?:হলো|হল|is|:)?\s*([a-zA-Z0-9\u0980-\u09FF\s\-/]{3,20})/i, label: 'জন্মদিন' }
    ];

    let updated = false;
    for (const { regex, label } of patterns) {
        const m = text.match(regex);
        if (m && m[1]) {
            const val = m[1].split(/[.,!?\n]|(?:\s+(?:না|নাই|আর|কিন্তু|na|nai|ar)\b)/i)[0].trim();
            if (label === 'নাম' && !isVerified && isProtectedName(val)) continue;
            if (val.length >= 2 && !BAD_FACT_VALUES.test(val) && !containsSensitiveSecret(val)) {
                profile.facts = profile.facts.filter((f) => !f.startsWith(`${label}:`));
                profile.facts.push(`${label}: ${val}`);
                if (profile.facts.length > 8) profile.facts = profile.facts.slice(-8);
                updated = true;
            }
        }
    }
    if (updated || profile.messageCount % 5 === 0) saveProfiles();
}

function getContactRole(chatId, senderId = '', message = null) {
    const cNum = resolvePhone(chatId, message), sNum = resolvePhone(senderId, message);
    return contactRoles[chatId]?.role || (cNum && contactRoles[cNum]?.role) || (sNum && contactRoles[sNum]?.role) || 'auto';
}

function setContactRole(target, role, message = null) {
    const key = resolvePhone(target, message) || target;
    contactRoles[key] = { role, updatedAt: Date.now() };
    if (String(target).includes('@')) contactRoles[target] = { role, updatedAt: Date.now() };
    saveJson(ROLES_FILE, contactRoles);
    return key;
}

function deleteContactRole(target, message = null) {
    const key = resolvePhone(target, message) || target;
    let removed = false;
    if (contactRoles[key]) { delete contactRoles[key]; removed = true; }
    if (contactRoles[target]) { delete contactRoles[target]; removed = true; }
    if (removed) saveJson(ROLES_FILE, contactRoles);
    return removed;
}

function getAllRoles() { return contactRoles; }

function saveMemory(chatId, role, text, message = null, kind = 'text', origin = '') {
    if (!text || containsSensitiveSecret(text)) return;
    const senderForCheck = message?.key?.participant || chatId;
    const isVerified = isOwnerMessage(message, senderForCheck) || isKnownOwnerKey(chatId);
    if (!isVerified && role === 'user' && isImpersonationText(text)) return;
    if (!isVerified && role === 'assistant' && isLeakedOwnerAckText(text)) return;

    const key = getMemoryKey(chatId, senderForCheck, message);
    if (!key) return;

    if (!chatMemory[key]) {
        if (Object.keys(chatMemory).length >= MAX_CHAT_MEMORY_KEYS + 12) prunePersistentStores();
        chatMemory[key] = Array.isArray(chatMemory[chatId]) ? [...chatMemory[chatId]] : [];
        if (key !== chatId && chatMemory[chatId]) delete chatMemory[chatId];
    }
    chatMemory[key].push({ role, text: String(text).slice(0, MAX_TURN_TEXT_LEN), kind, ts: Date.now(), origin: String(origin || '') });
    if (chatMemory[key].length > MAX_TURNS_PER_CHAT) chatMemory[key] = chatMemory[key].slice(-MAX_TURNS_PER_CHAT);
    scheduleSaveJson(MEMORY_FILE, chatMemory, 5000);

    // SHOTFIX-I (I-1) — the bot's own assistant turns are the ONLY source
    // of self-claims (never user text, never 'owner' turns). This covers
    // every assistant write point (main path, time-reflex, OTG, handoff).
    if (role === 'assistant') {
        try { recordSelfState(chatId, text, message); } catch {}
    }
    // SHOTFIX-I (I-1) — self-claims share the turns' lifetime: drop claims
    // older than the oldest retained turn (the turn that stated them has
    // scrolled out of the 12-turn window).
    try {
        const turns = chatMemory[key];
        if (Array.isArray(turns) && turns.length && Array.isArray(selfStateMap[key]) && selfStateMap[key].length) {
            const oldest = turns[0]?.ts || 0;
            if (oldest) {
                const kept = selfStateMap[key].filter((x) => (x.ts || 0) >= oldest);
                if (kept.length !== selfStateMap[key].length) {
                    if (kept.length) selfStateMap[key] = kept;
                    else delete selfStateMap[key];
                    scheduleSaveJson(SELFSTATE_FILE, selfStateMap, 5000);
                }
            }
        }
    } catch {}

    if (memoryEngine?.recordTurn && chatId) {
        const safeSenderName = isVerified
            ? (message?.pushName || '')
            : (isProtectedName(message?.pushName) ? '' : (message?.pushName || ''));
        memoryEngine.recordTurn(chatId, {
            role,
            text: String(text).slice(0, MAX_TURN_TEXT_LEN),
            kind,
            senderName: safeSenderName,
            origin: String(origin || ''),
            meta: { pushName: safeSenderName, phone: resolvePhone(chatId, message) || '' }
        });
    }
}

function getMemory(chatId, message = null, { isolatePreviousMedia = false } = {}) {
    const senderForCheck = message?.key?.participant || chatId;
    const isVerified = isOwnerMessage(message, senderForCheck) || isKnownOwnerKey(chatId);

    const filterSafe = (list) => {
        if (!Array.isArray(list)) return [];
        const base = isolatePreviousMedia
            ? list.filter((m) => m.kind !== 'image' && m.kind !== 'video' && m.kind !== 'document')
            : list;
        if (isVerified) return base;
        return base.filter((m) => {
            const t = String(m?.text || '');
            // HOTFIX P1 — বসের নিজের ('owner') টার্ন নন-ওনার হিস্ট্রিতে যায় না।
            if (m.role === 'owner') return false;
            if (m.role === 'user' && isImpersonationText(t)) return false;
            if (m.role === 'assistant' && isLeakedOwnerAckText(t)) return false;
            return true;
        });
    };

    if (isolatePreviousMedia && memoryEngine?.getPromptHistory) {
        const isolated = memoryEngine.getPromptHistory(chatId, { maxTurns: 8, isolatePreviousMedia: true });
        if (isolated.length > 0) return filterSafe(isolated);
    }
    const key = getMemoryKey(chatId, senderForCheck, message);
    const list = chatMemory[key] || chatMemory[chatId] || [];
    return filterSafe(list);
}

function clearMemory(chatId, message = null) {
    const key = getMemoryKey(chatId, chatId, message);
    delete chatMemory[key]; delete chatMemory[chatId];
    // SHOTFIX-I (I-1) — self-claims die with the chat's turns.
    delete selfStateMap[key]; delete selfStateMap[chatId];
    saveJson(SELFSTATE_FILE, selfStateMap);
    saveJson(MEMORY_FILE, chatMemory);
    try { memoryEngine?.forgetChat?.(chatId, { keepBotSettings: true }); } catch {}
}

function saveLeadIfImportant(chatId, pushName, userMessage, message = null) {
    if (!userMessage || containsSensitiveSecret(userMessage)) return false;
    if (isIgnoredLeadSource(chatId, message?.key?.participant || chatId, userMessage)) return false;
    const workRegex = /(রুট|root|magisk|kernelsu|rom|unbrick|আনব্রিক|ডেড|bootloop|বুটলুপ|dark\s*tunnel|ডার্ক\s*টানেল|কনফিগ|config|ওয়েবসাইট|website|app|অ্যাপ|বট|bot|প্রজেক্ট|project|কাজ করাব|বাজেট|দাম কত|চার্জ|price|service|সার্ভিস|ডিজাইন|জরুরি|urgent)/i;
    if (!workRegex.test(userMessage)) return false;

    const phone = resolvePhone(message?.key?.participant || chatId, message) || chatId;
    const safePush = isProtectedName(pushName) ? 'Unknown' : (pushName || 'Unknown');
    const recentSame = leadsData.find((l) => (l.number === phone || l.phone === phone) && Date.now() - l.ts < 30 * 60 * 1000);
    if (recentSame) {
        recentSame.message = `${recentSame.message} | ${userMessage.slice(0, 100)}`.slice(0, 320);
    } else {
        leadsData.push({ number: phone, phone, name: safePush, message: userMessage.slice(0, 240), time: new Date().toLocaleString('bn-BD', { timeZone: settings?.timezone || 'Asia/Dhaka' }), ts: Date.now() });
        if (leadsData.length > MAX_LEADS) leadsData = leadsData.slice(-MAX_LEADS);
    }
    scheduleSaveJson(LEADS_FILE, leadsData, 3000);
    logActivity('lead', `${safePush} (+${phone})`, userMessage);
    return true;
}

function getLeads() { return leadsData; }
function clearLeads() { leadsData = []; saveJson(LEADS_FILE, leadsData); }

// ফিক্সড: জিরো-হোয়াইট-বক্স ব্যানার থাম্বনেইল (Round-3 buttonEngine ~10KB JPEG অগ্রাধিকার)
// F3 (plan §3.2/§3.3 — plan-gap: দ্বিতীয় adReply বিল্ডার) — এই ফাংশন এখন
// শুধু thin wrapper: আসল গঠন/যাচাই একমাত্র canonical পথ formatter.adReply()।
// হাতে বানানো externalAdReply-অবজেক্ট আর নেই (title/body সীমা, https-only +
// allowlist, thumbnail magic-valid ≤75KB, thumbnailUrl নিষিদ্ধ — সব formatter-এ)।
// formatter null দিলে null (caller-রা contextInfo-তে বসায় → plain send —
// কখনো আংশিক/অবৈধ adReply নয়, কখনো throw নয়)। presets-এর URL সব allowlist-এ
// (নিজের ডোমেইন); extra.url allowlist-বাইরে হলে null — synthesize নয়।
// রিটার্ন { externalAdReply, fallbackText } (U2-Q5): 3 caller-ই
// (chatbot.js:2227, index.js:1579, callBlocker.js:184) রিটার্ন পুরোটা
// contextInfo-তে বসায় — fallbackText সেখানে ব্যবহার হয় না, তবে
// Baileys-proto এনকোডিংয়ে অজানা contextInfo-ফিল্ড বাদ যায় বলে
// তারের উপর কোনো প্রভাব নেই; ভবিষ্যৎ caller চাইলে fallbackText নিতে পারে।
function buildPremiumRichCard(mode = 'service', extra = {}) {
    try {
        const fmt = getMayaFormatterLazy();
        const adReplyFn = typeof fmt?.adReply === 'function' ? fmt.adReply : null;
        if (!adReplyFn) return null;
        const ex = (extra && typeof extra === 'object') ? extra : {};
        const be = getButtonEngineLazy();
        const beThumb = typeof be?.getCachedThumbnail === 'function' ? be.getCachedThumbnail() : null;
        const sysThumb = typeof getCachedBannerBuffer === 'function' ? getCachedBannerBuffer() : null;
        // ITEM 6 — magic-byte check via isValidMediaHeader: the old length-only
        // condition (<=75KB) passed the 2-byte CRLF stub banner straight into
        // ad.thumbnail, which WhatsApp cannot decode. Invalid buffer => no thumb
        // (formatter-এ thumbnail ছাড়াই adReply হবে — cache-এর জন্য কার্ড মরে না)।
        const isValidThumb = (buf) => {
            if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
            const vov = getViewOnceVaultLazy();
            if (typeof vov?.isValidMediaHeader === 'function') return vov.isValidMediaHeader(buf, 'image');
            return buf.length >= 200;
        };
        // ITEM 5 (fix 5.6) — beThumb gets the SAME <=75KB cap sysThumb already
        // has (a >75KB thumbnail is rejected, not shrunk — same rule both arms).
        const thumb = (Buffer.isBuffer(beThumb) && beThumb.length <= 75 * 1024 && isValidThumb(beThumb) ? beThumb : null)
            || (Buffer.isBuffer(sysThumb) && sysThumb.length <= 75 * 1024 && isValidThumb(sysThumb) ? sysThumb : null);

        const timeInfo = getDhakaTimeInfo();
        const id = getLiveIdentity();
        const presets = {
            welcome: { title: `⚡ ${id.botName} v${BOT_VERSION}`, body: `🕒 ${timeInfo.formatted} • ২৪/৭ সাপোর্ট`, url: id.ownerWebsite },
            service: { title: `⚡ ${id.botName} • Official Tech Studio`, body: '📱 Root, Custom ROM & Unbrick • 💻 Web & App Dev', url: `${id.ownerWebsite}/hire-me` },
            root: { title: `🔓 ${id.botName} • Root, Custom ROM & Unbrick`, body: '⚡ Safe Bootloader Unlock • Magisk / KernelSU Next • ৮০০–১,৫০০৳', url: `${id.ownerWebsite}/root-check` },
            callblock: { title: `📵 ${ex.badge || 'CALL BLOCKER ACTIVE'} • ${id.assistantName}`, body: ex.subtitle || `${id.ownerName} এখন ব্যস্ত • মেসেজ বা ভয়েস দিন`, url: id.ownerWebsite }
        };
        const cfg = presets[mode] || presets.service;
        const out = adReplyFn({
            title: ex.title || cfg.title,
            body: ex.body || cfg.body,
            sourceUrl: ex.url || cfg.url || id.ownerWebsite,
            thumbnail: thumb || undefined
        });
        if (!out) return null;
        return { externalAdReply: out.contextInfo.externalAdReply, fallbackText: out.fallbackText };
    } catch (_) {
        return null;
    }
}

function pickSmartReaction(text = '', role = 'auto', isVoice = false, isImage = false, isSticker = false) {
    if (typeof reactionsMod?.getSmartEmoji === 'function') {
        const cat = isSticker ? 'funny' : isVoice ? 'general' : isImage ? 'general' : '';
        return reactionsMod.getSmartEmoji(`role:${role}`, { text, isCommand: false, category: cat });
    }
    const lower = normalizeBn(text).toLowerCase();
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    if (isSticker) return pick(['😂', '🔥', '👌', '🤭', '✨']);
    if (/(সালাম|salam|assalamu)/i.test(lower)) return pick(['🤍', '🙏', '✨', '🌟']);
    if (/(ধন্যবাদ|thanks|thank)/i.test(lower)) return pick(['❤️', '🙏', '✨', '🫶']);
    return pick(['😊', '✨', '👍', '💫', '🌟', '👌', '🔥', '💎']);
}

// ==================================================
// ৮. ডুয়াল-জেমিনি (AIza + AQ.), মাল্টি-প্রোভাইডার ও Mahiru Failover পুল
// ==================================================
function isAllowedGeminiChatModel(id = '') {
    if (!/^gemini-/i.test(id) || !/flash/i.test(id)) return false;
    return !/(argon|carbon|hydrogen|pro|ultra|tts|embedding|imagen|veo|aqa|robotics|computer-use|native-audio|live|dialog|customtools|bis|gecko|image|thinking|exp)/i.test(id);
}

const FAMILY_CONFIG = {
    gemini: {
        envBase: 'GEMINI_API_KEY', extraEnvBases: ['GOOGLE_API_KEY', 'VERTEX_API_KEY'],
        label: 'Gemini', type: 'gemini', tier: 1, vision: true, pdf: true, search: true,
        fallbackModels: ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash-lite']
    },
    groq: {
        envBase: 'GROQ_API_KEY', label: 'Groq', type: 'openai', tier: 1,
        url: 'https://api.groq.com/openai/v1/chat/completions', modelsUrl: 'https://api.groq.com/openai/v1/models',
        vision: true, pdf: false, search: false,
        fallbackModels: ['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b']
    },
    cerebras: {
        envBase: 'CEREBRAS_API_KEY', label: 'Cerebras', type: 'openai', tier: 1,
        url: 'https://api.cerebras.ai/v1/chat/completions', modelsUrl: 'https://api.cerebras.ai/v1/models',
        vision: false, pdf: false, search: false, fallbackModels: ['llama-3.3-70b', 'llama3.1-8b']
    },
    sambanova: {
        envBase: 'SAMBANOVA_API_KEY', label: 'SambaNova', type: 'openai', tier: 1,
        url: 'https://api.sambanova.ai/v1/chat/completions', modelsUrl: 'https://api.sambanova.ai/v1/models',
        vision: false, pdf: false, search: false, fallbackModels: ['Meta-Llama-3.3-70B-Instruct', 'Meta-Llama-3.1-8B-Instruct']
    },
    deepseek: {
        envBase: 'DEEPSEEK_API_KEY', label: 'DeepSeek', type: 'openai', tier: 2,
        url: 'https://api.deepseek.com/chat/completions', modelsUrl: 'https://api.deepseek.com/models',
        vision: false, pdf: false, search: false, fallbackModels: ['deepseek-chat']
    },
    mistral: {
        envBase: 'MISTRAL_API_KEY', label: 'Mistral', type: 'openai', tier: 2,
        url: 'https://api.mistral.ai/v1/chat/completions', modelsUrl: 'https://api.mistral.ai/v1/models',
        vision: false, pdf: false, search: false, fallbackModels: ['mistral-small-latest', 'open-mistral-nemo']
    },
    together: {
        envBase: 'TOGETHER_API_KEY', label: 'Together', type: 'openai', tier: 2,
        url: 'https://api.together.xyz/v1/chat/completions', modelsUrl: 'https://api.together.xyz/v1/models',
        vision: false, pdf: false, search: false, fallbackModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo']
    },
    openrouter: {
        envBase: 'OPENROUTER_API_KEY', label: 'OpenRouter', type: 'openai', tier: 3,
        url: 'https://openrouter.ai/api/v1/chat/completions', modelsUrl: 'https://openrouter.ai/api/v1/models',
        vision: false, pdf: false, search: false, isOpenRouter: true, fallbackModels: ['openrouter/free']
    }
};

const DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
const TOTAL_FAILOVER_BUDGET_MS = 22000;

const cachedDiskModels = loadJson(MODELS_CACHE_FILE, {});
const safeCachedGeminiChat = Array.isArray(cachedDiskModels?.gemini?.chat)
    ? cachedDiskModels.gemini.chat.filter(isAllowedGeminiChatModel) : [];

const discoveredStore = {
    gemini: { chat: safeCachedGeminiChat, tts: cachedDiskModels?.gemini?.tts || [], embed: cachedDiskModels?.gemini?.embed || [], fetchedAt: safeCachedGeminiChat.length ? (cachedDiskModels?.gemini?.fetchedAt || 0) : 0 },
    groq: { chat: [], vision: [], stt: [], fetchedAt: 0, ...(cachedDiskModels?.groq || {}) },
    cerebras: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.cerebras || {}) },
    sambanova: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.sambanova || {}) },
    deepseek: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.deepseek || {}) },
    mistral: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.mistral || {}) },
    together: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.together || {}) },
    openrouter: { chat: [], fetchedAt: 0, ...(cachedDiskModels?.openrouter || {}) }
};

const apiHealth = { edge: { cooldownUntil: 0, lastError: 'OK', hardFail: false } };
// ITEM 7 — consecutive-403 streak per provider id (drives the 45m -> 2h -> 6h ladder).
const provider403Streak = new Map();
// M7 — last time a 403 actually incremented the streak, per provider id.
// A deduped 403 does NOT advance this, so a persistently dead key still
// escalates when later 403s arrive outside the window.
const provider403LastAt = new Map();
// H5 — provider id -> { family, key }: the chat path addresses providers by
// id, but the orchestrator bridge addresses keys by value, so the bridge
// needs the actual key value to consult the shared quarantine/slot stores.
const providerKeyById = new Map();

// M6 — stable key identity (mirrors lib/aiOrchestrator.js): first 8 hex of
// SHA-256(key). The same key keeps the same id no matter the env list order,
// so a dead key's quarantine survives settings.reloadEnv() +
// syncUltraEngines cache clear without ever landing on a different key.
// Never log the full key — only this id.
function keyHashFor(key) {
    return crypto.createHash('sha256').update(String(key || '')).digest('hex').slice(0, 8);
}

function keyIdFor(provider, key) {
    return `${provider}#${keyHashFor(key)}`;
}
const apiTelemetry = { offline: { ok: 0 }, backup: { ok: 0, fail: 0, avgMs: 0 } };
const discoveryInFlight = new Map();
const familyKeysCache = new Map();
let roundRobinIndex = 0;

function ensureTracking(providerId) {
    if (!apiHealth[providerId]) apiHealth[providerId] = { cooldownUntil: 0, lastError: 'OK', hardFail: false };
    if (!apiTelemetry[providerId]) apiTelemetry[providerId] = { ok: 0, fail: 0, avgMs: 0 };
}

function getKeysByFamily(family, forceRefresh = false) {
    const cfg = FAMILY_CONFIG[family];
    if (!cfg) return [];
    if (!forceRefresh && familyKeysCache.has(family)) return familyKeysCache.get(family);

    const rawList = [];
    if (typeof settings.getAIKeys === 'function' && ['gemini', 'groq', 'openrouter'].includes(family)) {
        const snap = settings.getAIKeys(forceRefresh);
        const fromSettings = family === 'gemini' ? snap.geminiKeys : family === 'groq' ? snap.groqKeys : snap.openrouterKeys;
        if (Array.isArray(fromSettings)) rawList.push(...fromSettings);
    }

    const baseNames = [cfg.envBase, ...(cfg.extraEnvBases || [])];
    const envRx = new RegExp(`^(?:${baseNames.join('|')})(?:S|_?(\\d+))?$`, 'i');
    const matchedEnvNames = Object.keys(process.env)
        .filter((k) => envRx.test(k))
        .sort((a, b) => Number((a.match(/(\d+)$/) || [0, 0])[1]) - Number((b.match(/(\d+)$/) || [0, 0])[1]) || a.localeCompare(b));

    for (const envName of matchedEnvNames) {
        const val = process.env[envName];
        if (!val) continue;
        for (const token of String(val).split(/[\s,;]+/)) {
            const clean = token.trim().replace(/^["']+|["']+$/g, '');
            if (clean.length < 16 || !/^[\x21-\x7E]+$/.test(clean)) continue;
            if (family === 'gemini' && classifyGeminiKey(clean) === 'invalid') continue;
            rawList.push(clean);
        }
    }

    const seen = new Set();
    const list = [];
    let slot = 0;
    for (const key of rawList) {
        if (!key || seen.has(key)) continue;
        seen.add(key);
        slot += 1;
        // M6 — identity is the key hash, not the slot number (label stays
        // positional for display only; health/streak state keys off `id`).
        const id = keyIdFor(family, key);
        ensureTracking(id);
        const keyTag = family === 'gemini' && classifyGeminiKey(key) === 'vertex_express' ? 'Gemini-AQ' : cfg.label;
        list.push({ id, family, label: `${keyTag} #${slot}`, key, envName: `${cfg.envBase}_${slot}` });
        // H5 — keep the id -> key mapping fresh on every (re)build so the
        // orchestrator bridge always resolves the current key for this id.
        providerKeyById.set(id, { family, key });
    }

    familyKeysCache.set(family, list);
    return list;
}

let ultraEnginesSynced = false;
function syncUltraEngines(force = false) {
    if (ultraEnginesSynced && !force) return;
    ultraEnginesSynced = true;
    familyKeysCache.clear();

    const geminiKeys = getKeysByFamily('gemini', true).map((x) => x.key);
    const groqKeys = getKeysByFamily('groq', true).map((x) => x.key);
    const openrouterKeys = getKeysByFamily('openrouter', true).map((x) => x.key);
    const m = settings.maya || {};

    try {
        if (aiOrchestrator?.configureAIKeys) {
            if (m.ai && aiOrchestrator.aiOrchestrator?.configure) aiOrchestrator.aiOrchestrator.configure(m.ai);
            aiOrchestrator.configureAIKeys({ geminiKeys, groqKeys, openrouterKeys, autoDiscover: true });
        }
        if (currentApiMode === 'mahiru' && aiOrchestrator?.setPrimaryProvider) {
            aiOrchestrator.setPrimaryProvider('backup');
        }
    } catch {}
    try {
        if (voiceEngine?.setVoiceApiKeys) {
            if (m.voice && voiceEngine.voiceEngine?.configure) voiceEngine.voiceEngine.configure(m.voice);
            voiceEngine.setVoiceApiKeys({ geminiKeys, groqKeys });
        }
    } catch {}
    try {
        if (m.sanitizer && textSanitizer?.textSanitizer?.configure) textSanitizer.textSanitizer.configure(m.sanitizer);
        if (m.lang && langGuard?.langGuard?.configure) langGuard.langGuard.configure(m.lang);
        if (m.intent && intentRouter?.intentRouter?.configure) intentRouter.intentRouter.configure(m.intent);
        if (m.memory && memoryEngine?.memoryEngine?.configure) memoryEngine.memoryEngine.configure(m.memory);
        if (m.knowledge && knowledgeEngine?.knowledgeEngine?.configure) knowledgeEngine.knowledgeEngine.configure(m.knowledge);
    } catch {}
}

setImmediate(() => syncUltraEngines(false));

function getActiveProviderPool() {
    const buckets = Object.keys(FAMILY_CONFIG).map((f) => getKeysByFamily(f)).filter((b) => b.length > 0);
    const maxLen = buckets.reduce((m, b) => Math.max(m, b.length), 0);
    const pool = [];
    for (let i = 0; i < maxLen; i++) {
        for (const b of buckets) if (b[i]) pool.push(b[i]);
    }
    return pool;
}

function getApiKeys() {
    const gem = getKeysByFamily('gemini');
    const grq = getKeysByFamily('groq');
    const or = getKeysByFamily('openrouter');
    const ds = getKeysByFamily('deepseek');
    return {
        gemini1: gem[0]?.key || '', gemini2: gem[1]?.key || '', gemini3: gem[2]?.key || '',
        groq: grq[0]?.key || '', groq2: grq[1]?.key || '', groq3: grq[2]?.key || '',
        openrouter: or[0]?.key || '', deepseek: ds[0]?.key || ''
    };
}

function recordTelemetry(providerId, success, ms = 0) {
    ensureTracking(providerId);
    const t = apiTelemetry[providerId];
    if (success) {
        t.ok += 1;
        t.avgMs = t.avgMs ? Math.round(t.avgMs * 0.75 + ms * 0.25) : Math.round(ms);
    } else {
        t.fail += 1;
    }
}

function isProviderReady(name) {
    ensureTracking(name);
    if (Date.now() < (apiHealth[name]?.cooldownUntil || 0)) return false;
    // H5 — a key quarantined by the orchestrator (discovery / generateReply)
    // is also dead for the chat path: one quarantine, honored by both paths.
    return !isOrchestratorQuarantined(name);
}

// H5 — shared-health bridge to the orchestrator. All lookups are guarded:
// an unknown id, an unknown family (e.g. deepseek — the orchestrator has
// no such keys) or a missing orchestrator degrades to "not quarantined",
// i.e. exactly the pre-H5 mayaCore-only behaviour. Never throws.
function getOrchestrator() {
    try { return aiOrchestrator?.aiOrchestrator || null; } catch { return null; }
}

function isOrchestratorQuarantined(providerId) {
    const entry = providerKeyById.get(providerId);
    if (!entry) return false;
    try {
        const orch = getOrchestrator();
        return Boolean(orch?.isKeyQuarantinedByValue?.(entry.family, entry.key));
    } catch { return false; }
}

function getOrchestratorQuarantineRemainingMs(providerId) {
    const entry = providerKeyById.get(providerId);
    if (!entry) return 0;
    try {
        const orch = getOrchestrator();
        return orch?.getQuarantineRemainingMsByValue?.(entry.family, entry.key) || 0;
    } catch { return 0; }
}

function isModelReady(providerId, model) {
    if (Date.now() < (modelCooldowns.get(`${providerId}:${model}`) || 0)) return false;
    // H5 — the orchestrator's per-(key,model) slot cooldown is the same
    // truth as mayaCore's modelCooldowns: honour it at the model gate too.
    const entry = providerKeyById.get(providerId);
    if (!entry) return true;
    try {
        const orch = getOrchestrator();
        if (orch?.isSlotCoolingDownByValue?.(entry.family, entry.key, model)) return false;
    } catch {}
    return true;
}

function parseRetryAfterMs(res, fallbackMs = 25000) {
    try {
        const hdr = res?.headers?.get?.('retry-after');
        if (!hdr) return fallbackMs;
        const sec = Number(hdr);
        if (!Number.isNaN(sec) && sec > 0) return Math.min(Math.max(sec * 1000, 15000), 180000);
    } catch {}
    return fallbackMs;
}

function markModelStatusError(providerId, family, model, status, reason = '', retryMs = 0) {
    ensureTracking(providerId);
    const default429 = family === 'openrouter' ? 180 * 1000 : 45 * 1000;
    const ms = status === 404 ? 6 * 60 * 60 * 1000 : status === 429 ? Math.max(retryMs || 0, default429) : 30 * 1000;

    if (modelCooldowns.size >= MAX_MODEL_COOLDOWNS) {
        const now = Date.now();
        for (const [k, exp] of modelCooldowns.entries()) if (exp <= now) modelCooldowns.delete(k);
        evictOldest(modelCooldowns, MAX_MODEL_COOLDOWNS - 1);
    }

    modelCooldowns.set(`${providerId}:${model}`, Date.now() + ms);
    recordTelemetry(providerId, false);
    console.warn(`[API] ${providerId}/${model} HTTP ${status} -> ${status === 404 ? '6h skip' : `${Math.round(ms / 1000)}s cooldown`}`);
    // H5 — mirror the per-model cooldown into the orchestrator slotHealth,
    // so its generateReply path cools the same (key,model) slot too.
    const slotEntry = providerKeyById.get(providerId);
    if (slotEntry) {
        try {
            getOrchestrator()?.recordSlotFailureByValue?.(slotEntry.family, slotEntry.key, model, {
                status, isTimeout: status === 0, reason, retryAfterMs: retryMs
            });
        } catch {}
    }

    if (status === 404 && family && Date.now() - (discoveredStore[family]?.fetchedAt || 0) > 60 * 1000) {
        discoverModelsForFamily(family, true).catch(() => {});
    }
}

function markProviderFailed(name, status, reason = '') {
    ensureTracking(name);
    const isHard = [401, 402, 403].includes(status);
    let ms = 30 * 1000;
    if (status === 402) {
        ms = 6 * 60 * 60 * 1000;
        provider403Streak.delete(name);
        provider403LastAt.delete(name);
    } else if (status === 403) {
        // ITEM 7 — 403 quarantine escalates on CONSECUTIVE 403s for the same
        // provider: 45m (settings-driven) -> 2h -> 6h max. Any other outcome
        // (success via markProviderOk, or a non-403 failure) resets the streak.
        // M7 — dedup: failures for the same provider within a 60s window
        // increment the streak at most once (concurrent chats, one event).
        const now = Date.now();
        const lastAt = provider403LastAt.get(name) || 0;
        let streak = provider403Streak.get(name) || 0;
        if (now - lastAt >= PROVIDER_403_DEDUP_WINDOW_MS) {
            streak += 1;
            provider403Streak.set(name, streak);
            provider403LastAt.set(name, now);
        }
        ms = streak >= 3 ? PROVIDER_403_TIER3_MS : streak === 2 ? PROVIDER_403_TIER2_MS : DEAD_KEY_403_COOLDOWN_MS;
    } else if (status === 401) {
        ms = DEAD_KEY_403_COOLDOWN_MS;
        provider403Streak.delete(name);
        provider403LastAt.delete(name);
    } else {
        if (status === 429) ms = 60 * 1000;
        provider403Streak.delete(name);
        provider403LastAt.delete(name);
    }

    // ITEM 7 — label shows minutes when the skip is under an hour (45m, not "1h").
    const skipLabel = ms >= 3600000 ? `${Math.round(ms / 3600000)}h` : `${Math.round(ms / 60000)}m`;
    const label = status === 402
        ? 'No Balance (402)'
        : (status === 401 || status === 403)
            ? `Dead Key (${status} • ${skipLabel} skip)`
            : `HTTP ${status || 'ERR'}: ${String(reason || '').slice(0, 40)}`;
    apiHealth[name] = { cooldownUntil: Date.now() + ms, lastError: label, hardFail: isHard };
    recordTelemetry(name, false);
    console.warn(`[API] ${name} bypassed (${label})`);
    // H5 — record hard failures into the orchestrator store too (same
    // durations), so its discovery/generateReply paths skip this key as well.
    if (isHard) {
        const entry = providerKeyById.get(name);
        if (entry) {
            try { getOrchestrator()?.quarantineKeyByValue?.(entry.family, entry.key, label, ms); } catch {}
        }
    }
}

function markProviderOk(name, ms = 0) {
    ensureTracking(name);
    // ITEM 7 — a success breaks any consecutive-403 streak for this provider.
    provider403Streak.delete(name);
    // M7 — the dedup timestamp goes with the streak.
    provider403LastAt.delete(name);
    apiHealth[name] = { cooldownUntil: 0, lastError: 'OK', hardFail: false };
    // H5 — a live success proves the key alive again: lift the shared
    // quarantine so the orchestrator path retries it too.
    const entry = providerKeyById.get(name);
    if (entry) {
        try { getOrchestrator()?.clearKeyQuarantineByValue?.(entry.family, entry.key); } catch {}
    }
    if (ms > 0) recordTelemetry(name, true, ms);
}

function scoreGeminiModel(id = '') {
    const m = id.match(/gemini-(\d+(?:\.\d+)?)/i);
    const ver = m ? parseFloat(m[1]) : 1;
    let s = ver * 25;
    if (/flash-lite/i.test(id)) s += 120;
    else if (/flash/i.test(id)) s += 80;
    if (/latest/i.test(id)) s += 10;
    if (/preview/i.test(id)) s -= 8;
    return s;
}

function scoreGroqModel(id = '') {
    let s = 50;
    if (/llama-3\.3-70b/i.test(id)) s += 55;
    else if (/qwen/i.test(id)) s += 48;
    else if (/llama-4-scout/i.test(id)) s += 44;
    else if (/llama-3\.1-8b/i.test(id)) s += 40;
    else if (/gemma/i.test(id)) s += 32;
    else if (/gpt-oss-120b/i.test(id)) s += 20;
    else if (/gpt-oss-20b/i.test(id)) s += 18;
    if (/instant|8b|20b|32b|70b/i.test(id)) s += 5;
    return s;
}

function scoreOpenRouterFreeModel(item) {
    const id = item.id || '';
    let s = 40;
    if (/gemini/i.test(id)) s += 35;
    else if (/qwen/i.test(id)) s += 30;
    else if (/llama/i.test(id)) s += 28;
    else if (/deepseek/i.test(id)) s += 26;
    else if (/mistral/i.test(id)) s += 22;
    else if (/gemma/i.test(id)) s += 15;
    if (/flash|70b|72b|32b/i.test(id)) s += 8;
    return s;
}

async function discoverModelsForFamily(family, force = false) {
    const store = discoveredStore[family];
    const famKeys = getKeysByFamily(family);
    if (!store || !famKeys.length) return store;

    if (!force && store.fetchedAt && Date.now() - store.fetchedAt < DISCOVERY_TTL_MS && store.chat.length) {
        return store;
    }
    if (discoveryInFlight.has(family)) return discoveryInFlight.get(family);

    if (family === 'openrouter' && getRssMb() >= getDynamicOrDiscoveryGuardMb()) {
        if (!store.chat.length) store.chat = [...FAMILY_CONFIG.openrouter.fallbackModels];
        store.fetchedAt = Date.now();
        return store;
    }

    const job = (async () => {
        for (const item of famKeys) {
            // H5 — never probe a key the orchestrator already quarantined.
            if ((!isProviderReady(item.id) && apiHealth[item.id]?.hardFail) || isOrchestratorQuarantined(item.id)) continue;
            const apiKey = item.key;

            if (family === 'gemini' && classifyGeminiKey(apiKey) !== 'ai_studio') continue;

            try {
                if (family === 'gemini') {
                    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
                        headers: { 'x-goog-api-key': apiKey },
                        signal: AbortSignal.timeout(8000)
                    });
                    if (!res.ok) {
                        cancelBodySafe(res);
                        if ([401, 403].includes(res.status)) markProviderFailed(item.id, res.status, 'Discovery Auth');
                        continue;
                    }
                    let data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                    const all = Array.isArray(data.models) ? data.models : [];
                    const chat = [], tts = [], embed = [];

                    for (const m of all) {
                        const id = String(m.name || '').replace(/^models\//, '');
                        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
                        if (!id) continue;
                        if (methods.includes('embedContent')) embed.push(id);
                        if (methods.includes('generateContent')) {
                            if (/tts/i.test(id)) tts.push(id);
                            else if (isAllowedGeminiChatModel(id)) chat.push(id);
                        }
                    }
                    data = null;

                    if (chat.length) {
                        chat.sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));
                        store.chat = chat.slice(0, 5);
                        store.tts = tts.slice(0, 3);
                        store.embed = embed.slice(0, 3);
                        store.fetchedAt = Date.now();
                        scheduleSaveJson(MODELS_CACHE_FILE, discoveredStore, 3000);
                        break;
                    }
                } else if (family === 'groq') {
                    const res = await fetch(FAMILY_CONFIG.groq.modelsUrl, {
                        headers: { Authorization: `Bearer ${apiKey}` },
                        signal: AbortSignal.timeout(8000)
                    });
                    if (!res.ok) {
                        cancelBodySafe(res);
                        if ([401, 403].includes(res.status)) markProviderFailed(item.id, res.status, 'Discovery Auth');
                        continue;
                    }
                    let data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                    const all = Array.isArray(data.data) ? data.data : [];
                    const chat = [], vision = [], stt = [];

                    for (const row of all) {
                        if (row.active === false || !row.id) continue;
                        const id = row.id;
                        if (/whisper/i.test(id)) { stt.push(id); continue; }
                        if (/(tts|guard|safeguard|orpheus|playai|embed|moderation|audio|prompt-guard|compound|allam)/i.test(id)) continue;
                        if (/(vision|scout|maverick|llava|pixtral)/i.test(id)) vision.push(id);
                        chat.push(id);
                    }
                    data = null;

                    if (chat.length) {
                        chat.sort((a, b) => scoreGroqModel(b) - scoreGroqModel(a));
                        stt.sort((a, b) => (/turbo/i.test(b) ? 1 : 0) - (/turbo/i.test(a) ? 1 : 0));
                        store.chat = chat.slice(0, 5);
                        store.vision = vision.slice(0, 2);
                        store.stt = stt.slice(0, 2);
                        store.fetchedAt = Date.now();
                        scheduleSaveJson(MODELS_CACHE_FILE, discoveredStore, 3000);
                        break;
                    }
                } else if (family === 'openrouter') {
                    const res = await fetch(FAMILY_CONFIG.openrouter.modelsUrl, {
                        headers: { Authorization: `Bearer ${apiKey}` },
                        signal: AbortSignal.timeout(8000)
                    });
                    if (!res.ok) {
                        cancelBodySafe(res);
                        if ([401, 403].includes(res.status)) markProviderFailed(item.id, res.status, 'Discovery Auth');
                        continue;
                    }
                    let data = await readJsonCapped(res, MAX_OR_MODELS_BYTES);
                    const all = Array.isArray(data.data) ? data.data : [];
                    const freeItems = all.filter((row) => {
                        const id = row.id || '';
                        if (!id || /(embed|whisper|tts|guard|moderation|audio)/i.test(id)) return false;
                        return id.endsWith(':free') || (row.pricing && Number(row.pricing.prompt) === 0 && Number(row.pricing.completion) === 0);
                    });
                    data = null;
                    freeItems.sort((a, b) => scoreOpenRouterFreeModel(b) - scoreOpenRouterFreeModel(a));
                    store.chat = Array.from(new Set(['openrouter/free', ...freeItems.slice(0, 3).map((x) => x.id)]));
                    store.fetchedAt = Date.now();
                    scheduleSaveJson(MODELS_CACHE_FILE, discoveredStore, 3000);
                    break;
                } else if (FAMILY_CONFIG[family]?.modelsUrl) {
                    const res = await fetch(FAMILY_CONFIG[family].modelsUrl, {
                        headers: { Authorization: `Bearer ${apiKey}` },
                        signal: AbortSignal.timeout(8000)
                    });
                    if (!res.ok) {
                        cancelBodySafe(res);
                        if ([401, 402, 403].includes(res.status)) markProviderFailed(item.id, res.status, 'Discovery Auth');
                        continue;
                    }
                    let data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                    const ids = (Array.isArray(data.data) ? data.data : []).map((x) => x.id).filter((id) => id && !/(embed|whisper|tts|moderation|ocr|reasoner)/i.test(id));
                    data = null;
                    if (ids.length) {
                        store.chat = ids.slice(0, 4);
                        store.fetchedAt = Date.now();
                        scheduleSaveJson(MODELS_CACHE_FILE, discoveredStore, 3000);
                        break;
                    }
                }
            } catch {}
        }
        return store;
    })().finally(() => {
        discoveryInFlight.delete(family);
    });

    discoveryInFlight.set(family, job);
    return job;
}

async function getLiveModelsForFamily(family, kind = 'chat') {
    const keys = getKeysByFamily(family);
    const store = discoveredStore[family];
    if (!store) return [];

    if (keys.length && (!store.fetchedAt || Date.now() - store.fetchedAt > DISCOVERY_TTL_MS)) {
        await discoverModelsForFamily(family, false);
    }

    if (kind === 'vision' && store.vision?.length) return store.vision;
    if (kind === 'tts' && store.tts?.length) return store.tts;
    if (kind === 'embed' && store.embed?.length) return store.embed;
    if (kind === 'stt' && store.stt?.length) return store.stt;
    if (store.chat?.length) {
        return family === 'gemini' ? store.chat.filter(isAllowedGeminiChatModel) : store.chat;
    }
    return FAMILY_CONFIG[family]?.fallbackModels || [];
}

function warmUpModelDiscovery(force = false) {
    if (process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') return;
    const families = Object.keys(FAMILY_CONFIG).filter((f) => getKeysByFamily(f).length > 0);
    (async () => {
        for (const family of families) {
            await discoverModelsForFamily(family, force).catch(() => {});
            await new Promise((r) => {
                const t = setTimeout(r, 500);
                if (t.unref) t.unref();
            });
        }
    })();
}

const bootDiscoverTimer = setTimeout(() => warmUpModelDiscovery(false), 4500);
if (bootDiscoverTimer.unref) bootDiscoverTimer.unref();

function resetAllApiHealth() {
    for (const k of Object.keys(apiHealth)) apiHealth[k] = { cooldownUntil: 0, lastError: 'OK', hardFail: false };
    // ITEM 7 — a full health reset also clears the consecutive-403 streaks.
    provider403Streak.clear();
    // M7 — and their dedup timestamps.
    provider403LastAt.clear();
    modelCooldowns.clear();
    if (typeof settings.reloadEnv === 'function') settings.reloadEnv();
    syncUltraEngines(true);
    try { aiOrchestrator?.resetAIHealth?.(); } catch {}
    try { voiceEngine?.refreshVoiceKeys?.(); } catch {}
    try { voiceEngine?.resetVoiceCooldowns?.(); } catch {}
    try { backupAI?.resetBackupCooldown?.(); } catch {}
    warmUpModelDiscovery(true);
}

function getApiHealthStatus() {
    const pool = getActiveProviderPool();
    const out = {};
    for (const item of pool) {
        const t = apiTelemetry[item.id] || { ok: 0, fail: 0, avgMs: 0 };
        const active = providerInFlight.get(item.id) || 0;
        const stat = t.ok ? `[${t.ok} ok, ${t.avgMs}ms${active ? `, ${active} live` : ''}]` : (t.fail ? `[${t.fail} err]` : '[0 calls]');
        const liveTop = discoveredStore[item.family]?.chat?.[0] || '';
        const modelTag = liveTop ? ` • \`${liveTop.split('/').pop()}\`` : '';
        const ready = isProviderReady(item.id);
        // H5 — one consistent truth in .health: when mayaCore itself is OK
        // but the orchestrator quarantined the key, say so (with time left)
        // instead of showing a bare "🔴 OK".
        const orchMs = !ready && apiHealth[item.id]?.lastError === 'OK'
            ? getOrchestratorQuarantineRemainingMs(item.id) : 0;
        const downText = apiHealth[item.id]?.lastError !== 'OK'
            ? `🔴 ${apiHealth[item.id].lastError}`
            : (orchMs > 0
                ? `🔴 Quarantined (Orchestrator • ${Math.max(1, Math.ceil(orchMs / 60000))}m left)`
                : '🔴 Quarantined (Orchestrator)');
        out[item.id] = {
            configured: true,
            label: item.label,
            text: ready ? `🟢 Active ${stat}${modelTag}` : downText
        };
    }
    if (backupAI) {
        const bk = backupAI.getBackupAIStatus ? backupAI.getBackupAIStatus() : { enabled: true, ready: true };
        const bt = apiTelemetry.backup || { ok: 0, fail: 0, avgMs: 0 };
        out.backup = {
            configured: Boolean(bk.enabled),
            label: `Mahiru Backup (${currentApiMode.toUpperCase()})`,
            text: !bk.enabled ? '⚪ Disabled' : (bk.ready ? `🟢 Ready [${bt.ok} ok${bt.avgMs ? `, ${bt.avgMs}ms` : ''}]` : `🟡 Cooldown (${bk.cooldownRemainingSec}s)`)
        };
    }
    return out;
}

function getTelemetrySummary() {
    const out = { mode: currentApiMode, offline: apiTelemetry.offline.ok, backup: `${apiTelemetry.backup.ok} ok` };
    for (const item of getActiveProviderPool()) {
        const t = apiTelemetry[item.id];
        out[item.id] = t?.ok ? `${t.ok} ok (${t.avgMs}ms)` : (t?.fail ? `${t.fail} err` : '0 calls');
    }
    return out;
}

function needsLiveSearch(text = '') {
    return /(আজকের|আবহাওয়া|weather|খবর|news|স্কোর|score|খেলা|match|দাম কত|price|ডলার রেট|rate|কবে|কোন তারিখ|লাইভ|live)/i.test(text);
}

function sanitizeHistoryForGemini(historyMessages = []) {
    const merged = [];
    for (const item of historyMessages) {
        if (!item?.text) continue;
        const role = item.role === 'assistant' || item.role === 'model' ? 'model' : 'user';
        if (!merged.length && role === 'model') continue;
        if (merged.length && merged[merged.length - 1].role === role) merged[merged.length - 1].text += `\n${item.text}`;
        else merged.push({ role, text: item.text });
    }
    return merged;
}

function sanitizeHistoryForOpenAI(historyMessages = []) {
    const merged = [];
    for (const item of historyMessages) {
        if (!item?.text) continue;
        const role = item.role === 'assistant' || item.role === 'model' ? 'assistant' : 'user';
        if (!merged.length && role === 'assistant') continue;
        if (merged.length && merged[merged.length - 1].role === role) merged[merged.length - 1].text += `\n${item.text}`;
        else merged.push({ role, text: item.text });
    }
    return merged;
}

function extractGeminiText(data, userText = '') {
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim() || '';
    return cleanModelOutput(raw, userText);
}

async function callGeminiProvider(apiKey, providerId, systemPrompt, historyMessages, { imageObj = null, useSearch = false, temperature = 0.72, maxTokens = 520, ignoreModelCooldown = false, timeoutMs = 12000, deadline = 0 } = {}) {
    if (!apiKey) return null;
    if (!ignoreModelCooldown && !isProviderReady(providerId)) return null;

    const cleanHistory = sanitizeHistoryForGemini(historyMessages);
    if (!cleanHistory.length) return null;

    const models = (await getLiveModelsForFamily('gemini', 'chat')).filter(isAllowedGeminiChatModel);
    if (!models.length) return null;

    const keyType = classifyGeminiKey(apiKey);
    const isVertex = keyType === 'vertex_express';
    const lastUserText = cleanHistory[cleanHistory.length - 1]?.text || '';
    const contents = cleanHistory.map((m, idx) => {
        const parts = [{ text: m.text }];
        if (imageObj && idx === cleanHistory.length - 1 && m.role === 'user') {
            parts.push({ inlineData: { mimeType: imageObj.mimeType || 'image/jpeg', data: imageObj.base64 } });
        }
        return { role: m.role, parts };
    });

    const searchPasses = (useSearch && !isVertex) ? [true, false] : [false];

    for (const model of models.slice(0, 3)) {
        if (!ignoreModelCooldown && !isModelReady(providerId, model)) continue;

        for (const trySearch of searchPasses) {
            const rem = deadline ? (deadline - Date.now()) : timeoutMs;
            if (deadline && rem < 2200) return null;
            const reqTimeout = Math.min(imageObj ? Math.max(timeoutMs, 15000) : timeoutMs, Math.max(2500, rem));

            const started = Date.now();
            try {
                const body = {
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    contents,
                    generationConfig: { temperature, maxOutputTokens: maxTokens }
                };
                if (trySearch) body.tools = [{ google_search: {} }];

                const url = isVertex
                    ? `${VERTEX_EXPRESS_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
                    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

                const headers = { 'Content-Type': 'application/json' };
                if (!isVertex) headers['x-goog-api-key'] = apiKey;

                const res = await fetch(url, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify(body),
                    signal: AbortSignal.timeout(reqTimeout)
                });
                if (res.ok) {
                    const data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                    const text = extractGeminiText(data, lastUserText);
                    if (text) {
                        markProviderOk(providerId, Date.now() - started);
                        return text;
                    }
                } else {
                    const errBody = (await res.text().catch(() => '')).slice(0, 140);
                    if ([401, 402, 403].includes(res.status)) {
                        markProviderFailed(providerId, res.status, errBody);
                        return null;
                    }
                    if (trySearch && res.status === 400) continue;
                    if ([404, 429, 500, 503].includes(res.status)) {
                        markModelStatusError(providerId, 'gemini', model, res.status, errBody, parseRetryAfterMs(res));
                        break;
                    }
                }
            } catch (err) {
                markModelStatusError(providerId, 'gemini', model, 0, err.message);
                break;
            }
        }
    }
    return null;
}

async function callOpenAICompatProvider(apiKey, providerId, family, systemPrompt, historyMessages, { imageObj = null, temperature = 0.72, maxTokens = 520, ignoreModelCooldown = false, timeoutMs = 9000, deadline = 0 } = {}) {
    const cfg = FAMILY_CONFIG[family];
    if (!apiKey || !cfg) return null;
    if (!ignoreModelCooldown && !isProviderReady(providerId)) return null;
    if (imageObj && imageObj.mimeType === 'application/pdf') return null;

    const cleanHistory = sanitizeHistoryForOpenAI(historyMessages);
    if (!cleanHistory.length) return null;

    const models = imageObj ? await getLiveModelsForFamily(family, 'vision') : await getLiveModelsForFamily(family, 'chat');
    if (!models.length) return null;

    const lastUserText = cleanHistory[cleanHistory.length - 1]?.text || '';
    const messages = [
        { role: 'system', content: systemPrompt },
        ...cleanHistory.map((m, idx, arr) => {
            if (imageObj && idx === arr.length - 1 && m.role === 'user') {
                return {
                    role: 'user',
                    content: [
                        { type: 'text', text: m.text },
                        { type: 'image_url', image_url: { url: `data:${imageObj.mimeType || 'image/jpeg'};base64,${imageObj.base64}` } }
                    ]
                };
            }
            return { role: m.role, content: m.text };
        })
    ];

    const id = getLiveIdentity();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
    if (cfg.isOpenRouter) {
        headers['HTTP-Referer'] = id.ownerWebsite;
        headers['X-Title'] = `${id.assistantName} by ${id.botName}`;
    }

    const maxTry = family === 'openrouter' ? 2 : 3;
    for (const model of models.slice(0, maxTry)) {
        if (!ignoreModelCooldown && !isModelReady(providerId, model)) continue;
        const rem = deadline ? (deadline - Date.now()) : timeoutMs;
        if (deadline && rem < 2200) return null;
        const reqTimeout = Math.min(timeoutMs, Math.max(2500, rem));

        const started = Date.now();
        try {
            const res = await fetch(cfg.url, {
                method: 'POST',
                headers,
                body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
                signal: AbortSignal.timeout(reqTimeout)
            });
            if (res.ok) {
                const data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                const text = cleanModelOutput(data?.choices?.[0]?.message?.content || '', lastUserText);
                if (text) {
                    markProviderOk(providerId, Date.now() - started);
                    return text;
                }
            } else {
                const errBody = (await res.text().catch(() => '')).slice(0, 140);
                if ([401, 402, 403].includes(res.status)) {
                    markProviderFailed(providerId, res.status, errBody);
                    return null;
                }
                if ([400, 404, 429, 500, 502, 503].includes(res.status)) {
                    markModelStatusError(providerId, family, model, res.status, errBody, parseRetryAfterMs(res));
                    continue;
                }
            }
        } catch (err) {
            markModelStatusError(providerId, family, model, 0, err.message);
        }
    }
    return null;
}

function resolveIsolatedBackupUid(systemPrompt = '', explicitUid = '') {
    if (explicitUid && String(explicitUid).trim()) {
        return `maya-u-${fastHash32(String(explicitUid).trim())}`;
    }
    const scopeMatch = String(systemPrompt || '').match(/Scope:\s*([^\s),]+)/i);
    if (scopeMatch && scopeMatch[1] && scopeMatch[1] !== 'unknown') {
        return `maya-u-${fastHash32(scopeMatch[1])}`;
    }
    if (/\[IDENTITY LOCK — VERIFIED OWNER\]/i.test(String(systemPrompt || ''))) {
        return `maya-owner-${fastHash32(IMMUTABLE_ROOT_OWNER)}`;
    }
    return `maya-iso-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function callEmergencyBackupProvider(systemPrompt, historyMessages, { imageObj = null, timeoutMs = 15000, sessionUid = '' } = {}) {
    const fn = backupAI?.chatWithBackupAI || backupAI?.chatWithMahiruAI;
    if (typeof fn !== 'function') return null;
    const kind = imageObj ? 'vision' : 'chat';
    if (typeof backupAI?.isBackupReady === 'function' && !backupAI.isBackupReady(kind)) return null;
    if (imageObj && imageObj.mimeType === 'application/pdf') return null;

    const cleanHistory = sanitizeHistoryForOpenAI(historyMessages);
    if (!cleanHistory.length) return null;

    const lastMsg = cleanHistory[cleanHistory.length - 1];
    const prior = cleanHistory.slice(0, -1);
    const isolatedUid = resolveIsolatedBackupUid(systemPrompt, sessionUid);
    const started = Date.now();

    try {
        const raw = await fn({
            uid: isolatedUid,
            text: lastMsg.text,
            system: systemPrompt,
            history: prior,
            image: imageObj ? { data: imageObj.base64, mimeType: imageObj.mimeType || 'image/jpeg' } : null,
            timeoutMs
        });
        const cleaned = cleanModelOutput(raw, lastMsg.text);
        if (cleaned) {
            const ms = Date.now() - started;
            apiTelemetry.backup.ok += 1;
            apiTelemetry.backup.avgMs = apiTelemetry.backup.avgMs
                ? Math.round(apiTelemetry.backup.avgMs * 0.75 + ms * 0.25)
                : ms;
            return cleaned;
        }
    } catch {
        apiTelemetry.backup.fail += 1;
    }
    return null;
}

function rankProvidersLeastLoaded(list, { wantSearch = false, isImage = false, isPdf = false, preferredProvider = 'auto' } = {}) {
    if (list.length <= 1) return list;
    const shift = roundRobinIndex % list.length;
    const rotated = [...list.slice(shift), ...list.slice(0, shift)];

    return rotated
        .map((item, idx) => {
            const cfg = FAMILY_CONFIG[item.family] || { tier: 2 };
            const active = providerInFlight.get(item.id) || 0;
            const tel = apiTelemetry[item.id] || { ok: 0, fail: 0, avgMs: 2200 };

            let score = 100 - (cfg.tier || 2) * 20;
            if ((wantSearch || isImage || isPdf) && item.family === 'gemini') score += 50;
            if (preferredProvider !== 'auto' && item.family === preferredProvider) score += 45;
            score -= active * 45;
            score -= Math.min(20, (tel.avgMs || 2000) / 400);
            score -= idx * 0.4;
            return { item, score };
        })
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item);
}

// মেগা-ল্যান্ডিং M6 W4 — প্রোভাইডার ফলব্যাক অবজার্ভার (in-memory +
// data/maya_provider_observer.json-এ throttled save; `.model stats` পড়ে)।
// generateWithFailover-এর প্রতিটি প্রচেষ্টা record() হয় — ফ্যামিলি নাম
// (gemini/groq/openrouter/backup) অবজার্ভারের PROVIDER_SPECS-এর সঙ্গে মেলে।
let _fallbackObserver = null;
let _fallbackObserverLastSave = 0;
function getFallbackObserver() {
    if (!_fallbackObserver) {
        try {
            const _reg = require('./mayaProviderRegistry');
            _fallbackObserver = typeof _reg?.createFallbackObserver === 'function' ? _reg.createFallbackObserver({}) : null;
        } catch { _fallbackObserver = null; }
    }
    return _fallbackObserver;
}
function _recordProviderAttempt(family, ok, latencyMs) {
    try {
        const _obs = getFallbackObserver();
        if (!_obs) return;
        _obs.record(String(family || ''), { ok: Boolean(ok), latencyMs: Math.max(0, Number(latencyMs) || 0) });
        const _now = Date.now();
        if (_now - _fallbackObserverLastSave >= 60000) {
            _fallbackObserverLastSave = _now;
            try {
                const _reg = require('./mayaProviderRegistry');
                if (typeof _reg?.saveObserverStats === 'function') _reg.saveObserverStats(_obs);
            } catch {}
        }
    } catch {}
}

async function generateWithFailover(systemPrompt, historyMessages, options = {}) {
    const deadline = Date.now() + (options.budgetMs || TOTAL_FAILOVER_BUDGET_MS);
    const pool = getActiveProviderPool();
    const isPdf = Boolean(options.imageObj && options.imageObj.mimeType === 'application/pdf');
    const isImage = Boolean(options.imageObj && !isPdf);
    const wantSearch = Boolean(options.useSearch && !options.imageObj);
    const activeMode = getApiMode();
    const orchPref = aiOrchestrator?.aiOrchestrator?.prefs?.primaryProvider || 'auto';
    const preferredProvider = activeMode === 'mahiru'
        ? 'backup'
        : (orchPref === 'backup' ? 'auto' : orchPref);
    const sessionUid = options.sessionUid || options.uid || '';

    const finalizeText = async (rawText, providerLabel) => {
        let finalOut = scrubHumanIdentity(rawText);
        if (options.enforceLangMode === 'banglish_reply') {
            // SHOTFIX-I (I-3) — the rewrite sees the thread, not just the reply.
            finalOut = await enforceReplyLanguage(finalOut, 'banglish_reply', options.style || 'tumi', historyMessages);
        }
        return { text: finalOut, provider: providerLabel };
    };

    if (preferredProvider === 'backup' && !isPdf) {
        const _bkT0 = Date.now();
        const bkText = await callEmergencyBackupProvider(systemPrompt, historyMessages, { imageObj: options.imageObj, sessionUid });
        _recordProviderAttempt('backup', Boolean(bkText), Date.now() - _bkT0);
        if (bkText) return await finalizeText(bkText, 'Mahiru API');
    }

    const capable = pool.filter((item) => {
        const cfg = FAMILY_CONFIG[item.family];
        if (isPdf) return cfg.pdf;
        if (isImage) return cfg.vision;
        return true;
    });

    const eligible = capable.filter((item) => isProviderReady(item.id));
    const ordered = rankProvidersLeastLoaded(eligible, { wantSearch, isImage, isPdf, preferredProvider });
    roundRobinIndex = (roundRobinIndex + 1) % 10000;

    const runOnProvider = async (item, callOpts) => {
        providerInFlight.set(item.id, (providerInFlight.get(item.id) || 0) + 1);
        try {
            return item.family === 'gemini'
                ? await callGeminiProvider(item.key, item.id, systemPrompt, historyMessages, callOpts)
                : await callOpenAICompatProvider(item.key, item.id, item.family, systemPrompt, historyMessages, callOpts);
        } finally {
            const rem = (providerInFlight.get(item.id) || 1) - 1;
            if (rem <= 0) providerInFlight.delete(item.id);
            else providerInFlight.set(item.id, rem);
        }
    };

    for (const item of ordered) {
        const remaining = deadline - Date.now();
        if (remaining < 2500) break;
        const baseTimeout = item.family === 'gemini' ? 11000 : item.family === 'openrouter' ? 7500 : 8500;
        const _t0 = Date.now();
        const text = await runOnProvider(item, { ...options, deadline, timeoutMs: Math.min(baseTimeout, remaining) });
        _recordProviderAttempt(item.family, Boolean(text), Date.now() - _t0);
        if (text) return await finalizeText(text, item.label);
    }

    const rescuePool = capable
        // H5 — rescue may retry mayaCore-cooled providers (pre-existing
        // last-resort behaviour), but never a key the orchestrator quarantined.
        .filter((item) => !apiHealth[item.id]?.hardFail && !isOrchestratorQuarantined(item.id))
        .sort((a, b) => (apiHealth[a.id]?.cooldownUntil || 0) - (apiHealth[b.id]?.cooldownUntil || 0))
        .slice(0, 2);

    for (const item of rescuePool) {
        const remaining = deadline - Date.now();
        if (remaining < 3000) break;
        const _t1 = Date.now();
        const text = await runOnProvider(item, { ...options, deadline, ignoreModelCooldown: true, timeoutMs: Math.min(7500, remaining) });
        _recordProviderAttempt(item.family, Boolean(text), Date.now() - _t1);
        if (text) return await finalizeText(text, `${item.label} (Rescue)`);
    }

    if (preferredProvider !== 'backup' && !isPdf) {
        const _bkT1 = Date.now();
        const bkText = await callEmergencyBackupProvider(systemPrompt, historyMessages, { imageObj: options.imageObj, sessionUid });
        _recordProviderAttempt('backup', Boolean(bkText), Date.now() - _bkT1);
        if (bkText) return await finalizeText(bkText, 'Mahiru Fallback');
    }

    apiTelemetry.offline.ok += 1;
    return { text: null, provider: 'Offline' };
}

// ==================================================
// ৯. নয়েজ-রেজিলিয়েন্ট ৩-স্তরের অডিও ট্রান্সক্রিপশন ও র‍্যাম-সেফটি
// ==================================================
const STT_HALLUCINATION_RX = /^(?:thank\s*you(?:\s*for\s*watching|\s*so\s*much)?|thanks\s*for\s*watching|subtitles\s*by.*|please\s*subscribe.*|like\s*and\s*subscribe.*|you|bye|সাবস্ক্রাইব\s*করুন|ভিডিওটি\s*দেখার\s*জন্য\s*ধন্যবাদ|দেখার\s*জন্য\s*ধন্যবাদ|__NO_SPEECH__|\[(?:silence|noise|inaudible|music)\])$/i;

function isValidSpeechTranscript(raw = '') {
    const clean = normalizeBn(String(raw || ''))
        .replace(/__NO_SPEECH__/gi, '')
        .replace(/\[(?:silence|noise|inaudible|music|unintelligible)\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!clean || clean.length < 2) return false;
    if (STT_HALLUCINATION_RX.test(clean)) return false;
    const meaningfulChars = clean.match(/[\p{L}\p{N}]/gu) || [];
    if (meaningfulChars.length < 2) return false;
    if (/^(.)\1{4,}$/u.test(clean.replace(/\s+/g, ''))) return false;
    return true;
}

async function transcribeWithGeminiNativeAudio(audioBuf, mimeType = 'audio/ogg', timeoutMs = 13000) {
    const gemKeys = getKeysByFamily('gemini');
    if (!gemKeys.length || !Buffer.isBuffer(audioBuf)) return '';

    const cleanMime = String(mimeType || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
    let b64 = audioBuf.toString('base64');
    const sttModels = ['gemini-2.5-flash-lite', 'gemini-2.5-flash'];
    const prompt = [
        'Listen carefully to this WhatsApp voice note (Bangladeshi Bangla, Banglish, or English).',
        'Even if the speaker voice is soft or there is background fan/street noise, transcribe the exact spoken words accurately.',
        'If there are ZERO human words (only silence or pure static), output strictly: __NO_SPEECH__',
        'Never invent or guess words that were not spoken. Output ONLY the exact transcript.'
    ].join(' ');

    try {
        for (const item of gemKeys.slice(0, 3)) {
            if (!isProviderReady(item.id)) continue;
            const keyType = classifyGeminiKey(item.key);
            const isVertex = keyType === 'vertex_express';

            for (const model of sttModels) {
                if (!isModelReady(item.id, model)) continue;
                const started = Date.now();
                try {
                    const url = isVertex
                        ? `${VERTEX_EXPRESS_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(item.key)}`
                        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

                    const headers = { 'Content-Type': 'application/json' };
                    if (!isVertex) headers['x-goog-api-key'] = item.key;

                    const res = await fetch(url, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({
                            contents: [{
                                role: 'user',
                                parts: [
                                    { inlineData: { mimeType: cleanMime, data: b64 } },
                                    { text: prompt }
                                ]
                            }],
                            generationConfig: { temperature: 0.05, maxOutputTokens: 320 }
                        }),
                        signal: AbortSignal.timeout(timeoutMs)
                    });

                    if (res.ok) {
                        const data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                        const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim() || '';
                        markProviderOk(item.id, Date.now() - started);
                        if (rawText.includes('__NO_SPEECH__')) return '__NO_SPEECH__';
                        if (isValidSpeechTranscript(rawText)) return normalizeBn(rawText).trim();
                    } else {
                        const errBody = (await res.text().catch(() => '')).slice(0, 120);
                        if ([401, 402, 403].includes(res.status)) {
                            markProviderFailed(item.id, res.status, errBody);
                            break;
                        }
                        if ([404, 429, 500, 503].includes(res.status)) {
                            markModelStatusError(item.id, 'gemini', model, res.status, errBody, parseRetryAfterMs(res));
                        }
                    }
                } catch (err) {
                    markModelStatusError(item.id, 'gemini', model, 0, err.message);
                }
            }
        }
        return '';
    } finally {
        b64 = null;
    }
}

async function transcribeWithGroqWhisper(audioBuf, mimeType = 'audio/ogg', timeoutMs = 12000) {
    const groqKeys = getKeysByFamily('groq');
    if (!groqKeys.length || !Buffer.isBuffer(audioBuf) || typeof FormData === 'undefined' || typeof Blob === 'undefined') {
        return '';
    }

    const cleanMime = String(mimeType || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
    const ext = cleanMime.includes('mp4') || cleanMime.includes('m4a') ? 'm4a'
        : cleanMime.includes('mpeg') || cleanMime.includes('mp3') ? 'mp3'
            : cleanMime.includes('wav') ? 'wav' : 'ogg';

    for (const item of groqKeys.slice(0, 2)) {
        if (!isProviderReady(item.id)) continue;
        const started = Date.now();
        try {
            const form = new FormData();
            form.append('file', new Blob([audioBuf], { type: cleanMime }), `voice.${ext}`);
            form.append('model', 'whisper-large-v3-turbo');
            form.append('response_format', 'json');

            const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
                method: 'POST',
                headers: { Authorization: `Bearer ${item.key}` },
                body: form,
                signal: AbortSignal.timeout(timeoutMs)
            });

            if (res.ok) {
                const data = await readJsonCapped(res, MAX_API_JSON_BYTES);
                const rawText = String(data?.text || '').trim();
                markProviderOk(item.id, Date.now() - started);
                if (isValidSpeechTranscript(rawText)) return normalizeBn(rawText).trim();
            } else {
                const errBody = (await res.text().catch(() => '')).slice(0, 120);
                if ([401, 402, 403].includes(res.status)) markProviderFailed(item.id, res.status, errBody);
                else if (res.status === 429) markModelStatusError(item.id, 'groq', 'whisper-large-v3-turbo', 429, errBody, parseRetryAfterMs(res));
            }
        } catch {}
    }
    return '';
}

async function transcribeAudioSmart(audioBuf, mimeType = 'audio/ogg') {
    if (!Buffer.isBuffer(audioBuf) || audioBuf.length < 250) {
        return { ok: false, text: '', reason: 'empty_audio' };
    }
    if (audioBuf.length > MAX_STT_AUDIO_BYTES) {
        return { ok: false, text: '', reason: 'audio_too_large' };
    }
    if (getRssMb() >= getSttRamGuardMb()) {
        return { ok: false, text: '', reason: 'high_ram_guard' };
    }

    const mode = getApiMode();

    if (mode === 'mahiru' && typeof backupAI?.transcribeWithBackupAI === 'function') {
        try {
            const mText = await backupAI.transcribeWithBackupAI(audioBuf, mimeType, 14000);
            if (isValidSpeechTranscript(mText)) {
                return { ok: true, text: normalizeBn(mText).trim(), provider: 'Mahiru STT' };
            }
        } catch {}
    }

    const gemText = await transcribeWithGeminiNativeAudio(audioBuf, mimeType, 13000);
    if (gemText && gemText !== '__NO_SPEECH__' && isValidSpeechTranscript(gemText)) {
        return { ok: true, text: gemText, provider: 'Gemini Audio' };
    }

    if (gemText !== '__NO_SPEECH__') {
        const whisperText = await transcribeWithGroqWhisper(audioBuf, mimeType, 11000);
        if (isValidSpeechTranscript(whisperText)) {
            return { ok: true, text: whisperText, provider: 'Groq Whisper' };
        }
    }

    if (mode !== 'mahiru' && typeof backupAI?.transcribeWithBackupAI === 'function') {
        try {
            const fbText = await backupAI.transcribeWithBackupAI(audioBuf, mimeType, 13000);
            if (isValidSpeechTranscript(fbText)) {
                return { ok: true, text: normalizeBn(fbText).trim(), provider: 'Mahiru STT Fallback' };
            }
        } catch {}
    }

    return { ok: false, text: '', reason: 'no_clear_speech' };
}

// ==================================================
// ১০. ওমনি কমান্ড ব্রেইন ও ১০০% হিউম্যান অফলাইন রিপ্লাই ব্যাংক
// ==================================================
const OMNI_QUESTION_GUARD_RE = /(?:কমান্ড\s*(?:কি|কী|কোনটা|কোনটি)|কিসের\s*কমান্ড|কিভাবে|কীভাবে|command\s*(?:ki|what)|how\s*to)/i;

async function parseOwnerOmniCommandWithAI(ownerText = '') {
    if (OMNI_QUESTION_GUARD_RE.test(normalizeBn(ownerText))) return null;

    const prefs = getOwnerPrefs();
    const id = getLiveIdentity();
    const disabledCmds = Object.keys(getDisabledCommands()).join(', ') || 'নেই';
    const abuseCfg = getAntiAbuseConfig();
    const rulesCount = getOwnerRules().length;
    const nowTime = getDhakaTimeInfo().formatted;

    const prompt = `তুমি "${id.assistantName}"—${id.ownerName}-এর ব্যক্তিগত অ্যাসিস্ট্যান্ট। ওনারকে "${prefs.ownerTitle}" বলে ডাকবে।
সময়: ${nowTime} | বন্ধ কমান্ড=[${disabledCmds}] | গার্ড=${abuseCfg.enabled ? abuseCfg.action : 'off'} | নিয়ম=${rulesCount}টি।
গুরুত্বপূর্ণ: ওনার যদি শুধু কোনো কমান্ডের নাম জানতে চান (প্রশ্ন করেন), তাহলে actions:[] রাখবে এবং chatReply-এ সঠিক কমান্ড বলবে।
গুরুত্বপূর্ণ: কোনো নম্বরের চ্যাটবট/রিপ্লাই বন্ধ করতে বললে কখনো block_user দিও না — chatbot_off দাও। block_user শুধু যখন ওনার স্পষ্টভাবে 'ব্লক করো' বা 'block' বলে। "চ্যাটবট বন্ধ" আর "ব্লক" এক জিনিস নয়।\nগুরুত্বপূর্ণ: ওনার 'ব্লক করো না' / 'block korio na' / "don't block" / 'mute koro na' বললে (না/na/not/don't/never থাকলে) কখনো block_user বা chatbot_off দিও না — actions:[] রাখো।

শুধু ভ্যালিড JSON অবজেক্ট দাও:
{"actions":[...],"chatReply":"সংক্ষিপ্ত স্বাভাবিক বাংলা কথা"}

সম্ভাব্য action:
1. {"action":"command_control","commands":[".play"],"enabled":false,"scope":"group|private|all"}
2. {"action":"bulk_chatbot","target":"all_inbox|all_groups|all","enabled":true/false}
3. {"action":"owner_prefs","ownerTitle":"বস","customInstruction":null}
4. {"action":"save_rule","rule":"..."} | {"action":"list_rules"} | {"action":"delete_rule","id":"R..."}
5. {"action":"disabled_inboxes"} | {"action":"executive_report"}
6. {"action":"anti_abuse","enabled":true/false,"actionMode":"off|block|warn_then_off|warn_then_block","repeatLimit":3,"maxStrikes":2}
7. {"action":"block_user","phone":"01xxxxxxxxx","block":true/false}
7b. {"action":"chatbot_off","phone":"01xxxxxxxxx","enabled":true/false} — নির্দিষ্ট নম্বরের চ্যাটবট/রিপ্লাই বন্ধ বা চালু (ব্লক নয়)
8. {"action":"full_takeover","active":true/false,"note":"বাইরে আছি","enableCallBlocker":true/false}
9. {"action":"set_status","active":true/false,"mode":"gaming|shower|offline|sleeping|busy|driving|studying|online","note":"কারণ","durationMin":0,"autoCallBlock":true/false}
10. {"action":"callblock","enabled":true/false,"duration":null,"note":null,"voiceReply":null,"vipAction":null,"vipPhone":null}
11. {"action":"settings","takeoverWaitSec":null,"rateLimitPerMin":null,"voiceReplyPercent":null,"serviceCardHours":null,"welcomeCardDays":null,"groupReplyAll":null,"humanMode":null,"globalEnabled":null,"chatPhone":null,"chatEnabled":null}
12. {"action":"schedule","phone":"01xxxxxxxxx বা here","timeText":"স্পষ্ট সময়","daily":false,"type":"text|voice|call","message":"..."} | {"action":"list_schedules"} | {"action":"cancel_schedule","id":"ID"} | {"action":"send_now","phone":"01xxxxxxxxx","type":"text|voice","message":"..."}
13. {"action":"role","phone":"01xxxxxxxxx","role":"gf|friend|family|client|delete"} | {"action":"style","phone":"01xxxxxxxxx","style":"tui|tumi|apni|tumi_tui|auto"}
14. {"action":"clean_temp"} | {"action":"set_remote_storage","url":"https://..."} | {"action":"summary","clear":false} | {"action":"leads","clear":false} | {"action":"status_report"} | {"action":"learned"} | {"action":"reset_api"}`;

    const { text } = await generateWithFailover(prompt, [{ role: 'user', text: ownerText }], {
        temperature: 0.1,
        maxTokens: 580,
        sessionUid: `omni-${IMMUTABLE_ROOT_OWNER}`
    });
    if (!text) return null;

    try {
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) return null;
        const parsed = JSON.parse(match[0]);
        const actions = Array.isArray(parsed.actions)
            ? parsed.actions
            : (parsed.action && parsed.action !== 'none' ? [parsed] : []);
        return { actions, chatReply: scrubHumanIdentity(parsed.chatReply || '') };
    } catch {
        return null;
    }
}

function parseOwnerOmniCommandFallback(rawText = '') {
    // ITEM 6b — ফলব্যাকে কোনো block অ্যাকশন নেই (ইচ্ছাকৃত): ব্লক শুধু AI
    // ওমনি পথে বা স্পষ্ট কমান্ডে হয়; negation-যুক্ত বাক্য এখানে কখনো
    // block_user তৈরি করবে না।
    const t = normalizeBn(rawText).toLowerCase();
    // প্রশ্ন জিজ্ঞেস করলে কখনোই কমান্ড এক্সিকিউট করবে না!
    if (OMNI_QUESTION_GUARD_RE.test(t)) return null;

    const actions = [];
    const numEn = toEnDigits(t);

    if (/(কোন\s*কোন\s*ইনবক্স|বন্ধ\s*ইনবক্স|অফ\s*ইনবক্স|অফ\s*লিস্ট|off\s*list|disabled\s*inbox)/i.test(t)) actions.push({ action: 'disabled_inboxes' });
    if (/(কে\s*(?:আমার\s*সাথে\s*)?ক[ীি]\s*কথা\s*বলল|রিপোর্ট\s*দাও|report\s*dao|ইনবক্স\s*রিপোর্ট|ডেইলি\s*রিপোর্ট)/i.test(t)) actions.push({ action: 'executive_report' });
    if (/(সার্ভার|সিস্টেম|এপিআই)\s*(স্ট্যাটাস|হেলথ|অবস্থা|status)/i.test(t)) actions.push({ action: 'status_report' });
    if (/(এপিআই|api)\s*(রিসেট|রিফ্রেশ|রিলোড|reset)/i.test(t)) actions.push({ action: 'reset_api' });
    if (/(টেম্প|ক্যাশ|সেশন|জঞ্জাল)\s*(ক্লিন|পরিষ্কার|সাফ|clean)/i.test(t)) actions.push({ action: 'clean_temp' });
    if (/(লিড|কাস্টমার)\s*(দেখাও|লিস্ট|list|ক্লিয়ার|clear)/i.test(t)) actions.push({ action: 'leads', clear: /(ক্লিয়ার|clear|মুছ)/i.test(t) });
    if (/(সামারি|summary)\s*(দেখাও|দাও|ক্লিয়ার|clear)?/i.test(t)) actions.push({ action: 'summary', clear: /(ক্লিয়ার|clear|মুছ)/i.test(t) });
    if (/(কল\s*ব্লকার|call\s*block)/i.test(t) && /(চালু|অন|বন্ধ|অফ|on|off|enable|disable)/i.test(t)) {
        actions.push({ action: 'callblock', enabled: !/(বন্ধ|অফ|off|disable)/i.test(t) });
    }
    if (/(সব\s*ইনবক্সে?.*চ্যাটবট|সব\s*চ্যাট)\s*(চালু|অন|on|বন্ধ|অফ|off)/i.test(t)) {
        actions.push({ action: 'bulk_chatbot', target: 'all_inbox', enabled: /(চালু|অন|on)/i.test(t) });
    }

    if (/(?:বাইরে\s*যাচ্ছি|ব্যস্ত\s*আছি|ঘুমাতে\s*যাচ্ছি|গেম\s*খেল|গোসল)/i.test(t) && !/(ফিরে\s*এসেছি|অনলাইন|ফ্রি)/i.test(t)) {
        const mode = /ঘুমা/i.test(t) ? 'sleeping' : /গেম/i.test(t) ? 'gaming' : /গোসল/i.test(t) ? 'shower' : 'busy';
        const minMatch = numEn.match(/(\d+)\s*(?:মিনিট|min|m)/i);
        const hrMatch = numEn.match(/(\d+)\s*(?:ঘণ্টা|ঘন্টা|hr|h)/i);
        const durationMin = minMatch ? Number(minMatch[1]) : (hrMatch ? Number(hrMatch[1]) * 60 : 0);
        actions.push({ action: 'set_status', active: true, mode, note: rawText.slice(0, 80), durationMin });
    } else if (/(ফিরে\s*এসেছি|ফ্রি\s*হয়েছি|অনলাইন\s*আছি|স্ট্যাটাস\s*অফ)/i.test(t)) {
        actions.push({ action: 'set_status', active: false, mode: 'online' });
    }

    return actions.length ? { actions, chatReply: '' } : null;
}

/**
 * ১০০% মানবিক অফলাইন রিপ্লাই ব্যাংক (জিরো AI/বট/সার্ভার-লোড শব্দ, সময় ও বাংলা/বাংলিশ-অ্যাওয়্যার)
 */
function getOfflineSmartReply(userText = '', role = 'auto', style = 'tumi', isVoice = false, isImage = false, chatKey = '', lastAssistantText = '') {
    const clean = normalizeBn(userText).toLowerCase().trim();
    const id = getLiveIdentity();
    const script = detectMessageScript(userText);
    const isBanglish = script === 'banglish';
    const hour = getDhakaTimeInfo().hour;
    // SHOTFIX-I (I-3) — the last assistant turn, so the generic fallback
    // continues the thread instead of dropping a canned line.
    const lastAssistantShort = String(lastAssistantText || '')
        .split(/[।!?\n]+/)[0].trim().slice(0, 60);
    const hasThread = Boolean(lastAssistantShort);

    const pickNext = (pool) => {
        const lastIdx = lastOfflineReplyMap.get(chatKey) || 0;
        const idx = lastIdx % pool.length;
        if (chatKey) {
            lastOfflineReplyMap.set(chatKey, (idx + 1) % 24);
            evictOldest(lastOfflineReplyMap, 60);
        }
        return pool[idx];
    };

    if (/(সালাম|salam|assalam)/i.test(clean)) {
        if (isBanglish) return style === 'apni' ? 'Walaikumus salam! Kemon achen?' : 'Walaikumus salam! Kemon acho?';
        return style === 'apni' ? 'ওয়ালাইকুমুস সালাম! কেমন আছেন?' : 'ওয়ালাইকুমুস সালাম! কেমন আছো?';
    }

    if (/(তুমি\s*কি\s*(?:বট|ai|এআই|রোবট|মানুষ)|tumi\s*ki\s*(?:bot|ai|robot|manush)|are\s*you\s*(?:a\s*bot|an?\s*ai))/i.test(clean)) {
        if (isBanglish) return `Arey na! Ami ${id.assistantName}, tomar sathei to kotha bolchi 😊`;
        return style === 'apni'
            ? `আরে না, আমি ${id.assistantName}! আপনার সাথেই তো কথা বলছি 😊`
            : `আরে না! আমি ${id.assistantName}, তোমার সাথেই তো কথা বলছি 😊`;
    }

    if (/(?:কি\s*কর|কী\s*কর|ki\s*kor(?:o|cho|teso|is))/i.test(clean)) {
        // D-4 (Stage 1 S23b) — offline "কী করো" small-talk is NEUTRAL: Maya
        // never fabricates her own state (no sleeping/eating/resting/activity
        // claims about herself); just deflect back to the user.
        // SHOTFIX-I (I-3) — deliberately NO stored-claim restatement here:
        // S23b guards this branch source-level neutral, and a restatement
        // would read as a fabricated claim to that guard. Thread-continuation
        // lives in the generic fallback + vague-input branch below, which
        // receive the last assistant turn.
        if (isBanglish) {
            return pickNext([
                'Eito, tumi ki korteso?',
                'Eito, tomar ki khobor?'
            ]);
        }
        return pickNext([
            style === 'apni' ? 'এইতো, আপনি কী করছেন?' : 'এইতো, তুমি কী করছো?',
            style === 'apni' ? 'এইতো, বলুন কী খবর?' : 'এইতো, বলো তোমার কী খবর?'
        ]);
    }

    if (/(?:কেমন\s*আছ|kemon\s*ach(?:o|en|is)|how\s*are\s*you)/i.test(clean)) {
        if (isBanglish) return style === 'apni' ? 'Alhamdulillah bhalo achi, apni kemon achen?' : 'Alhamdulillah bhalo achi! Tumi kemon acho?';
        return style === 'apni' ? 'আলহামদুলিল্লাহ ভালো আছি, আপনি কেমন আছেন?' : 'আলহামদুলিল্লাহ ভালো আছি! তুমি কেমন আছো?';
    }

    if (/^(?:hi|hello|hey|হাই|হ্যালো|হেলো|মায়া|maya)[!.\s?]*$/i.test(clean)) {
        if (isBanglish) return pickNext(['Hello! Kemon acho?', 'Hi! Bolo, ki khobor?']);
        return pickNext(style === 'apni'
            ? ['হ্যালো! কেমন আছেন?', 'জি বলুন, শুনছি!']
            : style === 'tui'
                ? ['কীরে, কেমন আছিস?', 'হ্যাঁ বল, কী খবর তোর?']
                : ['হ্যালো! কেমন আছো?', 'হাই! বলো, কী খবর?']);
    }

    if (isImage) {
        if (isBanglish) return 'Chobi ta peyechi! Ektu pore bhalo kore dekhe janacchi.';
        return style === 'apni' ? 'ছবিটি পেয়েছি, একটু পরেই ভালো করে দেখে জানাচ্ছি।' : 'ছবিটা পেয়েছি, একটু পরেই ভালো করে দেখে বলছি।';
    }

    // SHOTFIX-I (I-3) — vague continuations ("মানে"/"হুম"/"আচ্ছা"): with a
    // thread, anchor on the last assistant turn and ask what the user
    // meant — never the generic "আর কী খবর?".
    if (/^(?:মানে|mane|হুম+|hmm+|আচ্ছা|accha|তাই|tai)[!?.\s]*$/i.test(clean) && hasThread) {
        if (isBanglish) return `Mane ${lastAssistantShort} — eitai bolchilam. Tumi ki bolte chaichile?`;
        return style === 'apni'
            ? `মানে ${lastAssistantShort} — এই কথাটাই বলছিলাম। আপনি কী বলতে চাইছিলেন?`
            : `মানে ${lastAssistantShort} — এই কথাটাই বলছিলাম। তুমি কী বলতে চাইছিলে?`;
    }

    // SHOTFIX-I (I-3) — generic fallback continues the thread when one exists.
    if (hasThread) {
        return pickNext(isBanglish
            ? [
                'Oi kotha tar resh dhorei bolchi — tumi ki bhabcho e niye?',
                'Ager kotha ta niyei bhabchilam — tumi ki bolo e niye?'
            ]
            : style === 'apni'
                ? [
                    'ওই কথাটারই রেশ ধরে বলছি — আপনি কী ভাবছেন এ নিয়ে?',
                    'আগের কথাটা নিয়েই ভাবছিলাম — আপনি কী বলেন এ নিয়ে?'
                ]
                : [
                    'ওই কথাটারই রেশ ধরে বলছি — তুমি কী ভাবছো এ নিয়ে?',
                    'আগের কথাটা নিয়েই ভাবছিলাম — তুমি কী বলো এ নিয়ে?'
                ]);
    }

    const naturalFallbacks = isBanglish
        ? [
            'Ektu kaje basto chilam, arekbar bolba?',
            `Kotha ta mone rakhlam, ${id.ownerName} free holei dekhe janabe.`,
            'Humm bujhlam, ektu pore details kotha bolchi.'
        ]
        : style === 'apni'
            ? [
                `একটু ব্যস্ত ছিলাম—কথাটা নোট করে রাখলাম, ${id.ownerName} ফ্রি হলেই জানাবেন।`,
                'হুম বুঝেছি, একটু পর ভালো করে কথা বলছি।'
            ]
            : [
                'এইতো, একটু কাজে ব্যস্ত ছিলাম—আরেকবার বলবে?',
                `কথাটা মনে রাখলাম, ${id.ownerName} ফ্রি হলেই দেখে জানাবে।`,
                'হুম বুঝলাম, একটু পর আবার কথা বলছি।'
            ];

    return pickNext(naturalFallbacks);
}

function buildUltraKnowledgeContext(userText = '', intentResult = null) {
    if (!knowledgeEngine?.retrieveKnowledgeContext || !userText) return '';
    try {
        return knowledgeEngine.retrieveKnowledgeContext(userText, {
            categories: Array.isArray(intentResult?.knowledgeCategories) ? intentResult.knowledgeCategories : [],
            maxChunks: Number(settings?.maya?.knowledge?.maxRetrievedChunks || 3)
        }) || '';
    } catch {
        return '';
    }
}

async function sendOwnerAlert(sock, title = 'সিস্টেম অ্যালার্ট', details = '') {
    try {
        if (!sock || !sock.user) return false;
        const ownerJid = getOwnerJid(sock);
        if (!ownerJid) return false;

        const id = getLiveIdentity();
        const timeInfo = getDhakaTimeInfo();
        const text = [
            `🔔 *${id.botName} • ${title}*`,
            '──────────────',
            String(details || '').trim(),
            `🕒 \`${timeInfo.formatted}\``
        ].filter(Boolean).join('\n');

        await safeSend(sock, ownerJid, { text });
        return true;
    } catch {
        return false;
    }
}

function getMayaCoreDiagnostics() {
    return {
        version: BOT_VERSION,
        apiMode: currentApiMode,
        rssMb: getRssMb(),
        profiles: Object.keys(contactProfiles).length,
        memoryChats: Object.keys(chatMemory).length,
        lidMappings: Object.keys(lidMap).length,
        leads: leadsData.length,
        pendingWrites: pendingDiskWrites.size,
        modelCooldowns: modelCooldowns.size
    };
}

module.exports = {
    BOT_VERSION,
    BOT_NAME,
    OWNER_NAME,
    OWNER_NUMBERS,
    OWNER_WEBSITE,
    getLiveIdentity,
    getApiMode,
    setApiMode,
    normalizeBn,
    hasMayaWakeWord,
    classifyGeminiKey,
    scrubHumanIdentity,
    cleanModelOutput,
    containsSensitiveSecret,
    detectPromptInjection,
    sanitizeHumanReply,
    // BUGFIX-3 — সর্বনাম লক।
    enforcePronounLock,
    enforceReplyLanguage,
    buildUltraKnowledgeContext,
    loadJson,
    saveJson,
    scheduleSaveJson,
    flushAllPendingSaves,
    repairDataVault,
    purgePoisonedNonOwnerMemory,
    getOwnerStatus,
    setOwnerStatus,
    markOutgoingBotPayload,
    trackBotMessage,
    isBotSentMessage,
    isBotOwnOutgoing,
    safeSend,
    isDeliveredSendResult,
    checkRateLimit,
    normalizePhone,
    cleanLid,
    registerLidMapping,
    resolvePhone,
    // D4-3 — tenant lid_map dual-read (tenant shard first, global fallback).
    resolveLidForTenant,
    toJid,
    resolveBlockableJid,
    getOwnerJid,
    isSelfChat,
    isOwnerMessage,
    getDhakaTimeInfo,
    detectMessageScript,
    analyzeLanguageScript,
    getEffectiveScriptMode,
    buildLanguageDirective,
    recordIncomingForTraining,
    learnFromOwnerReply,
    learnFromUserInteraction,
    buildLearnedContext,
    getTrainingStats,
    clearTrainingData,
    detectContactEscalation,
    notifyOwnerOfInterestedContact,
    logActivity,
    getActivityLog,
    clearActivityLog,
    getProfileKey,
    getAllProfiles,
    getOrCreateProfile,
    saveProfiles,
    analyzePronounStyle,
    getEffectivePronounStyle,
    setManualPronounStyle,
    extractAndSaveFacts,
    getContactRole,
    setContactRole,
    deleteContactRole,
    getAllRoles,
    saveMemory,
    getMemory,
    clearMemory,
    // SHOTFIX-I (I-1/I-2) — self-state + pronoun guards.
    extractSelfClaims,
    recordSelfState,
    getSelfState,
    clearSelfState,
    buildSelfStatePromptBlock,
    findSelfContradiction,
    formatSelfReaffirmation,
    detectPronounMismatch,
    getLockedFormFallbackReply,
    stripPetNameAddress,
    buildBanglishRewriteContext,
    saveLeadIfImportant,
    getLeads,
    clearLeads,
    buildPremiumRichCard,
    pickSmartReaction,
    getKeysByFamily,
    getActiveProviderPool,
    getApiKeys,
    isProviderReady,
    // H5 — health mutators exported (additive) so QA/tests can drive the
    // unified quarantine truth directly; behaviour unchanged.
    markProviderFailed,
    markProviderOk,
    isModelReady,
    markModelStatusError,
    getLiveModelsForFamily,
    warmUpModelDiscovery,
    resetAllApiHealth,
    getApiHealthStatus,
    getTelemetrySummary,
    getMayaCoreDiagnostics,
    needsLiveSearch,
    generateWithFailover,
    // মেগা-ল্যান্ডিং M6 W4 — অবজার্ভার স্ট্যাটস (`.model stats`-এর live উৎস)।
    getFallbackObserverStats: () => { try { return getFallbackObserver()?.getStats?.() || {}; } catch { return {}; } },
    isValidSpeechTranscript,
    transcribeAudioSmart,
    parseOwnerOmniCommandWithAI,
    parseOwnerOmniCommandFallback,
    getOfflineSmartReply,
    sendOwnerAlert,
    syncUltraEngines
};
