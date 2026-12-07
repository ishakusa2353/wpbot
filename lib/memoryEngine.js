/**
 * PRIME MONIR • Maya v2.1 ULTRA — 3-Tier Atomic Memory, Strict Identity Shield,
 * LID↔Phone Auto-Merge, Poison-Scrubber & 256MB RAM Ultra-Optimized Engine
 * 100% Backward-Compatible Exports + Full main.js / ownerAgent.js Parity
 */

const fs = require('fs');
const path = require('path');

let settings = null;
try { settings = require('../settings'); } catch {}

let langGuard = null;
try { ({ langGuard } = require('./langGuard')); } catch {}

let aiOrchestrator = null;
try { ({ aiOrchestrator } = require('./aiOrchestrator')); } catch {}

let identityGuard = null;
try { identityGuard = require('./identityGuard'); } catch {}

let registerCleanupHook = null;
try { ({ registerCleanupHook } = require('./systemOptimizer')); } catch {}

// D4-3 (Final Directive §4) — per-tenant ai-memory shards (dual-read).
let tenantShards = null;
try { tenantShards = require('./tenantShards'); } catch {}

const memCfg = settings?.maya?.memory || {};

// D2 (H4) — base64-এ লুকানো রুট নম্বরের কপি সরানো হয়েছে: একমাত্র উৎস
// settings.rootSuperOwner (env-প্রথম, settings.js-এর একটাই ডিফল্ট
// ফলব্যাক)। settings লোড না হলে খালি স্ট্রিং — fail-closed, কোনো
// হার্ডকোডেড নম্বর আর কোথাও নেই।
const IMMUTABLE_ROOT_OWNER = String(
    settings?.rootSuperOwner || ''
).replace(/\D/g, '');

const DEFAULT_CONFIG = {
    profilesFile: './data/memory_profiles.json',
    sessionsFile: './data/memory_sessions.json',
    maxTurnsStoredPerChat: Math.min(Number(memCfg.maxTurnsStoredPerChat || 12), 14),
    defaultPromptTurns: Math.min(Number(memCfg.defaultPromptTurns || 6), 10),
    summarizeThreshold: Math.min(Number(memCfg.summarizeThreshold || 10), 14),
    summarizeBatchSize: 6,
    summaryCooldownMs: 8 * 60 * 1000,
    maxSummaryChars: 380,
    maxTurnChars: 320,
    maxProfilesLimit: Math.min(Number(memCfg.maxProfilesLimit || 320), 400),
    maxSessionsLimit: 90,                   // ২৫৬MB RAM হার্ড-ক্যাপ
    saveDebounceMs: 5000,                   // ব্যাচড কম্প্যাক্ট অ্যাটমিক রাইট
    hotSessionTtlMs: 3 * 60 * 60 * 1000,    // ৩ ঘণ্টা নিষ্ক্রিয় থাকলে টার্ন ট্রিম
    coldSessionDropMs: 18 * 60 * 60 * 1000, // ১৮ ঘণ্টা নিষ্ক্রিয় সেশন র‍্যাম থেকে ছাঁটাই
    ramSummaryGuardMb: 188,                 // RAM ১৮৮MB ছাড়ালে AI সামারি স্থগিত
    // ITEM 4 — মিসড-মেসেজ ডাইজেস্ট (বট অফলাইন/পজ থাকতে আসা ইউজার টার্ন)
    missedDigestFile: './data/missed_digest.json',
    missedDigestMaxPerChat: Math.min(Math.max(1, Number(memCfg.missedDigestMaxPerChat || 5)), 20),
    missedDigestMaxTextChars: Math.min(Math.max(50, Number(memCfg.missedDigestMaxTextChars || 320)), 1000),
    missedDigestTtlMs: Number(memCfg.missedDigestTtlMs || 24 * 60 * 60 * 1000),
    missedDigestMaxTotal: Math.min(Math.max(10, Number(memCfg.missedDigestMaxTotal || 100)), 500)
};

const BN_DIGIT_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });

const FORBIDDEN_KEYS = new Set([
    '', '__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'undefined', 'null', 'nan'
]);

// স্মার্টফোন মডেল অটো-ডিটেকশন (জিরো AI কস্ট)
const DEVICE_MODEL_RE = /\b((?:tecno|infinix|samsung|galaxy|xiaomi|redmi|poco|oppo|realme|vivo|iqoo|oneplus|nothing|pixel|iphone|itel|symphony|walton|nokia|motorola|moto|huawei|honor|asus|rog)\s+[a-z0-9][a-z0-9+\-\s]{1,24})/i;

// ইউজারের নিজের নাম বলা শনাক্তকরণ
const SELF_NAME_BN_RE = /(?:আমার\s*নাম|আমাকে\s*সবাই|আমি\s*হলাম)\s+([\u0980-\u09FFa-zA-Z]{2,20}(?:\s+[\u0980-\u09FFa-zA-Z]{2,15})?)/;
const SELF_NAME_LATIN_RE = /\b(?:amar\s+nam|amr\s+nam|my\s+name\s+is|call\s+me)\s+([a-zA-Z]{2,20}(?:\s+[a-zA-Z]{2,15})?)/i;

// গোপন ডেটা (API কী, OTP, PIN, পাসওয়ার্ড) কখনোই মেমোরি বা সামারিতে সেভ হবে না
const SENSITIVE_SECRET_RE = /(?:AIza[0-9A-Za-z\-_]{25,}|AQ\.[0-9A-Za-z\-_.]{20,}|gsk_[0-9A-Za-z]{20,}|sk-or-v1-[0-9a-f]{20,}|(?:password|পাসওয়ার্ড|পাসওয়ার্ড|bkash\s*pin|বিকাশ\s*পিন|নগদ\s*পিন|\botp\b|ওটিপি|মাস্টার\s*পিন|secret\s*key|api\s*key)\s*(?:হলো|হল|is|:|=)?\s*\S{3,})/i;

// বাংলা বিভক্তি ছাঁটাই (কন্টাক্ট সার্চের জন্য)
const BN_CASE_SUFFIX_RE = /(?:ভাইয়ের|ভাইয়ের|ভাইকে|ভাইরে|আপুর|আপুকে|দেরকে|গুলোর|য়ের|য়ের|এর|কে|রে|রা|র|টা|টি)$/;

const MINI_BN_MAP = Object.freeze({
    'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
    'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', 'ং': 'ng', 'ঁ': '', '্': '',
    'ক': 'k', 'খ': 'k', 'গ': 'g', 'ঘ': 'g', 'ঙ': 'ng', 'চ': 'c', 'ছ': 'c', 'জ': 'j', 'ঝ': 'j', 'ট': 't', 'ঠ': 't',
    'ড': 'd', 'ঢ': 'd', 'ণ': 'n', 'ত': 't', 'থ': 't', 'দ': 'd', 'ধ': 'd', 'ন': 'n', 'প': 'p', 'ফ': 'f', 'ব': 'b',
    'ভ': 'v', 'ম': 'm', 'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 's', 'ষ': 's', 'স': 's', 'হ': 'h', 'ড়': 'r', 'ঢ়': 'r', 'য়': 'y'
});

// ITEM 4 — যুক্তাক্ষর → ফোনেটিক (MINI_BN_MAP ফলব্যাক পথের জন্য; অক্ষর-ভিত্তিক
// ম্যাপ একা 'ক্ষ/জ্ঞ/ঋ/অ্যা' ধরতে পারে না, তাই পুরো যুক্তাক্ষর আগেই বদলে নেওয়া হয়)
const CONJUNCT_PHONETIC_MAP = Object.freeze([
    [/ক্ষ/g, 'k'],
    [/জ্ঞ/g, 'g'],
    [/ঋ/g, 'ri'],
    [/অ্যা/g, 'a']
]);

// ITEM 4 — toPhoneticKey মডিউল-লেভেল ফাংশন বলে ইনস্ট্যান্স metrics-এ সরাসরি
// লিখতে পারে না; MINI_BN_MAP ফলব্যাক ব্যবহারের গণনা এখানে জমে, getStats()-এ মেলে।
const phoneticMetrics = { miniBnFallbackUses: 0 };

function toBnDigits(str = '') {
    return String(str || '').replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}

const ensuredDirs = new Set();

function getRssMb() {
    return Math.round(process.memoryUsage().rss / 1024 / 1024);
}

function toEnglishDigits(str = '') {
    return String(str || '').replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d] || d);
}

function containsSensitiveSecret(text = '') {
    return SENSITIVE_SECRET_RE.test(String(text || ''));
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

function isLeakedOwnerAck(text = '') {
    if (!text) return false;
    if (identityGuard?.guardOutgoingReply) {
        return Boolean(identityGuard.guardOutgoingReply(text, { isVerifiedOwner: false, userText: '' }).blocked);
    }
    return false;
}

function normalizePhoneDigits(raw = '') {
    const s = String(raw || '').trim();
    if (!s || s.endsWith('@g.us') || s.endsWith('@broadcast') || s.includes('@lid')) return '';
    let digits = toEnglishDigits(s).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function isOwnerIdentity(chatId = '', phone = '') {
    const cid = String(chatId || '').trim();
    if (!cid || cid.endsWith('@g.us')) return false;
    const digits = normalizePhoneDigits(phone || (!cid.endsWith('@lid') ? cid : ''));
    if (digits && digits === IMMUTABLE_ROOT_OWNER) return true;
    try {
        if (typeof settings?.isRootSuperOwner === 'function' && settings.isRootSuperOwner(cid, digits || cid)) return true;
        if (typeof settings?.isOwnerJid === 'function' && settings.isOwnerJid(cid, digits || cid)) return true;
        if (digits && typeof settings?.getAllOwnerNumbers === 'function' && settings.getAllOwnerNumbers().includes(digits)) return true;
    } catch {}
    return false;
}

function toNullProtoMap(obj) {
    const out = Object.create(null);
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
        if (!k || FORBIDDEN_KEYS.has(k.toLowerCase())) continue;
        out[k] = v;
    }
    return out;
}

function atomicWriteJson(filePath, data) {
    let tmp = '';
    try {
        const dir = path.dirname(filePath);
        if (!ensuredDirs.has(dir)) {
            fs.mkdirSync(dir, { recursive: true });
            ensuredDirs.add(dir);
        }
        const rand = Math.random().toString(36).slice(2, 6);
        tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${rand}`;
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        return false;
    }
}

function safeReadJson(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) return fallback;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : fallback;
    } catch {
        return fallback;
    }
}

/**
 * JID নরম্যালাইজার (@s.whatsapp.net, @g.us, @lid, স্কোপ-কী ও বাংলা অঙ্ক নিরাপদে হ্যান্ডেল করে)
 */
function normalizeChatId(input = '') {
    let raw = String(input || '').trim();
    if (!raw || FORBIDDEN_KEYS.has(raw.toLowerCase())) return '';

    // ক্যানোনিকাল স্কোপ কী (dm:phone:..., dm:lid:..., grp:...) নিরাপদে JID-এ রূপান্তর
    const lower = raw.toLowerCase();
    if (lower.startsWith('dm:phone:') || lower.startsWith('phone:')) {
        const p = normalizePhoneDigits(raw.replace(/^(?:dm:)?phone:/i, ''));
        return p ? `${p}@s.whatsapp.net` : '';
    }
    if (lower.startsWith('dm:lid:') || lower.startsWith('lid:')) {
        const lidPart = raw.replace(/^(?:dm:)?lid:/i, '').split('@')[0].split(':')[0].trim();
        return lidPart && !FORBIDDEN_KEYS.has(lidPart.toLowerCase()) ? `${lidPart}@lid` : '';
    }
    if (lower.startsWith('grp:')) {
        const gPart = raw.slice(4).split('::')[0].split('@')[0].trim();
        return gPart ? `${gPart}@g.us` : '';
    }

    if (raw.includes('@')) {
        const [userPart, domain] = raw.split('@');
        const cleanDomain = (domain || '').toLowerCase().trim();
        const cleanUser = toEnglishDigits((userPart || '').split(':')[0].trim());
        if (!cleanUser || !cleanDomain || FORBIDDEN_KEYS.has(cleanUser.toLowerCase())) return '';
        if (cleanDomain === 's.whatsapp.net') {
            const normPhone = normalizePhoneDigits(cleanUser);
            return normPhone ? `${normPhone}@s.whatsapp.net` : '';
        }
        return `${cleanUser}@${cleanDomain}`;
    }

    const normPhone = normalizePhoneDigits(raw);
    if (normPhone) return `${normPhone}@s.whatsapp.net`;
    return '';
}

/**
 * বাংলা/বাংলিশ ফোনেটিক নরম্যালাইজেশন (ফাজি কন্টাক্ট ম্যাচিং)
 */
function toPhoneticKey(text = '') {
    let s = String(text || '').trim();
    if (!s) return '';

    if (/[\u0980-\u09FF]/.test(s)) {
        const words = s.split(/\s+/).map((w) => {
            const stripped = w.replace(BN_CASE_SUFFIX_RE, '');
            return stripped.length >= 2 ? stripped : w;
        });
        s = words.join(' ');
        if (langGuard && typeof langGuard.transliterateBanglaToBanglish === 'function') {
            s = langGuard.transliterateBanglaToBanglish(s);
        } else {
            // MINI_BN_MAP ফলব্যাক: যুক্তাক্ষর আগেই ফোনেটিকে বদলে নাও, তারপর অক্ষর-ম্যাপ।
            phoneticMetrics.miniBnFallbackUses++;
            for (const [re, rep] of CONJUNCT_PHONETIC_MAP) s = s.replace(re, rep);
            s = s.replace(/[\u0980-\u09FF]/g, (ch) => MINI_BN_MAP[ch] ?? '');
        }
    }

    return toEnglishDigits(s)
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/ph/g, 'f')
        .replace(/bh/g, 'v')
        .replace(/sh/g, 's')
        .replace(/ch/g, 'c')
        .replace(/kh/g, 'k')
        .replace(/gh/g, 'g')
        .replace(/th/g, 't')
        .replace(/dh/g, 'd')
        .replace(/ee|ii/g, 'i')
        .replace(/oo|uu/g, 'u')
        .replace(/ou/g, 'o')
        .replace(/z/g, 'j')
        .replace(/w/g, 'v')
        .replace(/(.)\1+/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

// জিরো-GC 1D Levenshtein + Early Cutoff
function levenshtein(a = '', b = '', maxDist = 2) {
    if (a === b) return 0;
    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > maxDist) return maxDist + 1;
    if (!m) return n;
    if (!n) return m;

    let prev = new Uint8Array(n + 1);
    let curr = new Uint8Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;

    for (let i = 1; i <= m; i++) {
        curr[0] = i;
        let rowMin = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= n; j++) {
            const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (ca === b.charCodeAt(j - 1) ? 0 : 1));
            curr[j] = v;
            if (v < rowMin) rowMin = v;
        }
        if (rowMin > maxDist) return maxDist + 1;
        [prev, curr] = [curr, prev];
    }
    return prev[n];
}

class MemoryEngine {
    constructor(customConfig = {}) {
        this.config = { ...DEFAULT_CONFIG, ...customConfig };

        this.profileStore = {
            globalBotEnabled: true,
            profiles: Object.create(null)
        };

        this.sessionStore = Object.create(null);

        // ITEM 4 — মিসড-মেসেজ ডাইজেস্ট কিউ: { chatId: [{ text, ts, senderName }] }
        this.missedQueue = Object.create(null);
        this.dirtyMissed = false;

        // O(1) ডুয়েল ইনডেক্স: phone -> chatId এবং lid -> canonical chatId
        this.phoneIndex = new Map();
        this.lidIndex = new Map();

        this.dirtyProfiles = false;
        this.dirtySessions = false;
        this.saveTimer = null;
        this.summarizingChats = new Set();
        this.summaryCooldownMap = new Map();

        this.metrics = {
            turnsRecorded: 0,
            summariesGenerated: 0,
            factsAutoLearned: 0,
            mediaIsolatedCalls: 0,
            contactResolutions: 0,
            diskFlushes: 0,
            poisonBlocked: 0,
            ramSummarySkips: 0,
            lidMerges: 0
        };

        this.load();

        if (typeof registerCleanupHook === 'function') {
            // Phase 5 B3 (Item 7b3) — pruneIndexes(): phoneIndex/lidIndex-এর বাসি
            // এন্ট্রি ছাঁটাই (evictColdSessions ছোঁয় না)। summarizingChats ছোঁয়া
            // হয় না — চলমান সামারাইজেশনের গার্ড, ভাঙলে ডাবল-সামারি হবে।
            registerCleanupHook('memoryEngine', () => { this.evictColdSessions(); this.pruneIndexes(); });
        }

        this.pruneTimer = setInterval(() => this.evictColdSessions(), 10 * 60 * 1000);
        if (this.pruneTimer.unref) this.pruneTimer.unref();

        process.once('beforeExit', () => this.flush());
        global.memoryEngine = this;
    }

    configure(overrides = {}) {
        this.config = { ...this.config, ...overrides };
        this.enforceLimits(false);
        return this;
    }

    rebuildIndexes() {
        this.phoneIndex.clear();
        this.lidIndex.clear();

        for (const chatId in this.profileStore.profiles) {
            const p = this.profileStore.profiles[chatId];
            if (!p || typeof p !== 'object') {
                delete this.profileStore.profiles[chatId];
                continue;
            }
            if (p.isGroup) continue;

            // @lid নম্বর ভুল করে phone-এ ঢুকে থাকলে পরিষ্কার
            if (p.isLid && p.phone && chatId.startsWith(`${p.phone}@lid`)) {
                p.phone = '';
            }
            const norm = normalizePhoneDigits(p.phone || (!p.isLid ? chatId : ''));
            if (norm) {
                p.phone = norm;
                const existing = this.phoneIndex.get(norm);
                if (!existing || chatId.endsWith('@s.whatsapp.net')) {
                    this.phoneIndex.set(norm, chatId);
                }
            }
            if (p.lid && typeof p.lid === 'string' && p.lid.endsWith('@lid')) {
                this.lidIndex.set(p.lid, chatId);
            } else if (chatId.endsWith('@lid')) {
                this.lidIndex.set(chatId, chatId);
            }
        }
    }

    // বুট-টাইম পয়জন স্ক্রাবার: আগে জমে থাকা নন-ওনারের ভুয়া "Prime Monir" নাম, সামারি ও টার্ন মুছে দেয়
    scrubPoisonedMemory() {
        let scrubbedProfiles = 0;
        let scrubbedSessions = 0;

        for (const chatId in this.profileStore.profiles) {
            const p = this.profileStore.profiles[chatId];
            if (!p || typeof p !== 'object' || isOwnerIdentity(chatId, p.phone)) continue;

            let touched = false;
            if (p.pushName && isProtectedName(p.pushName)) { p.pushName = ''; touched = true; }
            if (p.savedName && isProtectedName(p.savedName)) { p.savedName = ''; touched = true; }
            if (Array.isArray(p.aliases) && p.aliases.length) {
                const before = p.aliases.length;
                p.aliases = p.aliases.filter((a) => a && !isProtectedName(a));
                if (p.aliases.length !== before) touched = true;
            }
            if (Array.isArray(p.notes) && p.notes.length) {
                const before = p.notes.length;
                p.notes = p.notes.filter((n) => n && !containsSensitiveSecret(n) && !isImpersonationText(n));
                if (p.notes.length !== before) touched = true;
            }
            if (p.summary && (containsSensitiveSecret(p.summary) || isImpersonationText(p.summary) || isLeakedOwnerAck(p.summary))) {
                p.summary = '';
                touched = true;
            }
            if (touched) scrubbedProfiles++;
        }

        for (const chatId in this.sessionStore) {
            const s = this.sessionStore[chatId];
            if (!s || !Array.isArray(s.turns)) continue;
            const prof = this.profileStore.profiles[chatId];
            if (isOwnerIdentity(chatId, prof?.phone)) continue;

            const before = s.turns.length;
            s.turns = s.turns.filter((t) => {
                const txt = String(t?.text || '');
                if (!txt || containsSensitiveSecret(txt)) return false;
                if (t.role === 'user' && isImpersonationText(txt)) return false;
                if (t.role === 'assistant' && isLeakedOwnerAck(txt)) return false;
                return true;
            });
            if (s.turns.length !== before) scrubbedSessions++;
        }

        if (scrubbedProfiles > 0 || scrubbedSessions > 0) {
            this.scheduleSave(scrubbedProfiles > 0, scrubbedSessions > 0);
            console.log(`🧹 [MemoryEngine Shield] Auto-scrubbed poisoned data (profiles:${scrubbedProfiles}, sessions:${scrubbedSessions})`);
        }
        return { scrubbedProfiles, scrubbedSessions };
    }

    // --- লোড ও ডিবাউন্সড অ্যাটমিক সেভ ---
    // D4-3 — per-tenant ai-memory shard paths (dual-read; see below).
    getTenantAiMemoryPath(tenantId, opts = {}) {
        const baseDir = opts.baseDir || path.dirname(this.config.sessionsFile);
        try {
            const dir = tenantShards?.shardDir?.(baseDir, tenantId);
            if (dir) return path.join(dir, 'ai-memory');
        } catch {}
        return path.join(baseDir, 'tenants', String(tenantId || 'root'), 'ai-memory');
    }

    // D4-3 — dual-read the tenant ai-memory sessions shard: tenant file
    // first, global sessions file second. Returns { sessions, source }.
    // Writes stay global in this phase (flush() is unchanged).
    loadTenantAiMemory(tenantId, opts = {}) {
        const baseDir = opts.baseDir || path.dirname(this.config.sessionsFile);
        if (!tenantShards?.readJsonDual) {
            const global = safeReadJson(this.config.sessionsFile, null);
            return { sessions: (global && typeof global === 'object') ? global : {}, source: 'global' };
        }
        const res = tenantShards.readJsonDual(baseDir, tenantId, 'ai-memory/sessions.json', this.config.sessionsFile);
        return { sessions: (res.value && typeof res.value === 'object') ? res.value : {}, source: res.source };
    }

    load() {
        const loadedProfiles = safeReadJson(this.config.profilesFile, null);
        if (loadedProfiles && typeof loadedProfiles === 'object') {
            this.profileStore = {
                globalBotEnabled: loadedProfiles.globalBotEnabled !== false,
                profiles: toNullProtoMap(loadedProfiles.profiles)
            };
        }

        const loadedSessions = safeReadJson(this.config.sessionsFile, null);
        if (loadedSessions && typeof loadedSessions === 'object') {
            this.sessionStore = toNullProtoMap(loadedSessions);
        }

        // D4-3 — dual-read overlay: the 'root' tenant ai-memory shard
        // wins per chat id over the global sessions (global file stays
        // the fallback and is never written by this step).
        try {
            const _dual = this.loadTenantAiMemory('root');
            if (_dual.source === 'tenant' && _dual.sessions) {
                Object.assign(this.sessionStore, toNullProtoMap(_dual.sessions));
            }
        } catch {}

        // ITEM 4 — মিসড ডাইজেস্ট আগের রানেরটা রিস্টার্টেও হারাবে না
        const loadedMissed = safeReadJson(this.config.missedDigestFile, null);
        if (loadedMissed && typeof loadedMissed === 'object') {
            this.missedQueue = toNullProtoMap(loadedMissed);
            this.pruneMissedQueue();
        }

        this.rebuildIndexes();
        this.scrubPoisonedMemory();
        this.enforceLimits(false);
    }

    scheduleSave(profiles = false, sessions = false) {
        if (profiles) this.dirtyProfiles = true;
        if (sessions) this.dirtySessions = true;

        if (this.saveTimer) return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            this.flush();
        }, this.config.saveDebounceMs);
        if (this.saveTimer.unref) this.saveTimer.unref();
    }

    // ITEM 4 — মিসড ডাইজেস্টের ডিবাউন্সড সেভ (প্রোফাইল/সেশন সেভের একই টাইমার)
    scheduleSaveMissed() {
        this.dirtyMissed = true;
        this.scheduleSave();
    }

    flush() {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        let wrote = false;
        if (this.dirtyProfiles) {
            this.enforceProfileLimit();
            if (atomicWriteJson(this.config.profilesFile, this.profileStore)) {
                this.dirtyProfiles = false;
                wrote = true;
            }
        }
        if (this.dirtySessions) {
            this.enforceSessionLimit();
            if (atomicWriteJson(this.config.sessionsFile, this.sessionStore)) {
                this.dirtySessions = false;
                wrote = true;
            }
        }
        if (this.dirtyMissed) {
            this.pruneMissedQueue();
            if (atomicWriteJson(this.config.missedDigestFile, this.missedQueue)) {
                this.dirtyMissed = false;
                wrote = true;
            }
        }
        if (wrote) this.metrics.diskFlushes++;
        return wrote;
    }

    enforceLimits(scheduleDisk = true) {
        const pDropped = this.enforceProfileLimit();
        const sDropped = this.enforceSessionLimit();
        if (scheduleDisk && (pDropped || sDropped)) {
            this.scheduleSave(pDropped > 0, sDropped > 0);
        }
    }

    enforceProfileLimit() {
        const keys = Object.keys(this.profileStore.profiles);
        if (keys.length <= this.config.maxProfilesLimit) return 0;

        const droppable = [];
        for (const chatId of keys) {
            const p = this.profileStore.profiles[chatId];
            if (!p || (p.botEnabled !== false && !p.pausedUntil && !p.isVip && !p.isCustomer)) {
                droppable.push(chatId);
            }
        }
        droppable.sort((a, b) => (this.profileStore.profiles[a]?.lastSeenAt || 0) - (this.profileStore.profiles[b]?.lastSeenAt || 0));

        const excess = keys.length - this.config.maxProfilesLimit;
        let removed = 0;
        for (let i = 0; i < Math.min(excess, droppable.length); i++) {
            const chatId = droppable[i];
            const prof = this.profileStore.profiles[chatId];
            delete this.profileStore.profiles[chatId];
            delete this.sessionStore[chatId];
            if (prof?.phone && this.phoneIndex.get(prof.phone) === chatId) this.phoneIndex.delete(prof.phone);
            if (prof?.lid && this.lidIndex.get(prof.lid) === chatId) this.lidIndex.delete(prof.lid);
            if (chatId.endsWith('@lid') && this.lidIndex.get(chatId) === chatId) this.lidIndex.delete(chatId);
            removed++;
        }
        return removed;
    }

    enforceSessionLimit() {
        let changed = 0;
        const now = Date.now();
        const remaining = [];

        for (const chatId in this.sessionStore) {
            const session = this.sessionStore[chatId];
            if (!session || !Array.isArray(session.turns) || !session.turns.length) {
                delete this.sessionStore[chatId];
                changed++;
                continue;
            }
            if ((now - (session.updatedAt || 0)) > this.config.coldSessionDropMs) {
                delete this.sessionStore[chatId];
                changed++;
                continue;
            }
            if (session.turns.length > this.config.maxTurnsStoredPerChat) {
                session.turns = session.turns.slice(-this.config.maxTurnsStoredPerChat);
                changed++;
            }
            remaining.push(chatId);
        }

        if (remaining.length > this.config.maxSessionsLimit) {
            remaining.sort((a, b) => (this.sessionStore[a]?.updatedAt || 0) - (this.sessionStore[b]?.updatedAt || 0));
            const toDrop = remaining.length - this.config.maxSessionsLimit;
            for (let i = 0; i < toDrop; i++) {
                delete this.sessionStore[remaining[i]];
                changed++;
            }
        }
        return changed;
    }

    // --- প্রোফাইল ম্যানেজমেন্ট, LID↔Phone মার্জ ও কন্টাক্ট ডিরেক্টরি ---
    resolveExistingChatId(chatIdInput, metaPhone = '') {
        const norm = normalizeChatId(chatIdInput);
        const normMetaPhone = normalizePhoneDigits(metaPhone);

        if (norm && this.profileStore.profiles[norm]) return norm;

        if (norm && norm.endsWith('@lid') && this.lidIndex.has(norm)) {
            const mapped = this.lidIndex.get(norm);
            if (this.profileStore.profiles[mapped]) return mapped;
        }

        const phone = normMetaPhone || normalizePhoneDigits(norm);
        if (phone && this.phoneIndex.has(phone)) {
            const mapped = this.phoneIndex.get(phone);
            if (this.profileStore.profiles[mapped]) return mapped;
        }

        return norm || (normMetaPhone ? `${normMetaPhone}@s.whatsapp.net` : '');
    }

    /**
     * একই ইউজারের আলাদা @lid ও @s.whatsapp.net প্রোফাইল থাকলে নিরাপদে এক প্রোফাইলে মার্জ করে
     */
    mergeLidToPhone(lidInput, phoneInput) {
        const lidJid = normalizeChatId(lidInput);
        const normPhone = normalizePhoneDigits(phoneInput);
        if (!lidJid || !lidJid.endsWith('@lid') || !normPhone) return false;

        const phoneJid = `${normPhone}@s.whatsapp.net`;
        const lidProf = this.profileStore.profiles[lidJid];
        const phoneProf = this.profileStore.profiles[phoneJid];

        if (!lidProf) {
            if (phoneProf) {
                phoneProf.lid = lidJid;
                this.lidIndex.set(lidJid, phoneJid);
                this.scheduleSave(true, false);
            }
            return false;
        }

        if (!phoneProf) {
            // @lid প্রোফাইলকে সরাসরি @s.whatsapp.net-এ প্রোমোট করা
            lidProf.chatId = phoneJid;
            lidProf.isLid = false;
            lidProf.lid = lidJid;
            lidProf.phone = normPhone;
            this.profileStore.profiles[phoneJid] = lidProf;
            delete this.profileStore.profiles[lidJid];

            if (this.sessionStore[lidJid]) {
                this.sessionStore[phoneJid] = this.sessionStore[lidJid];
                delete this.sessionStore[lidJid];
            }
            this.phoneIndex.set(normPhone, phoneJid);
            this.lidIndex.set(lidJid, phoneJid);
            this.metrics.lidMerges++;
            this.scheduleSave(true, true);
            return true;
        }

        // দুটো প্রোফাইলই থাকলে @s.whatsapp.net-এ মার্জ করা (কোনো লক/নোট/টার্ন হারাবে না)
        phoneProf.lid = lidJid;
        phoneProf.phone = normPhone;
        if (!phoneProf.savedName && lidProf.savedName) phoneProf.savedName = lidProf.savedName;
        if (!phoneProf.pushName && lidProf.pushName) phoneProf.pushName = lidProf.pushName;
        if (!phoneProf.deviceModel && lidProf.deviceModel) phoneProf.deviceModel = lidProf.deviceModel;
        if (!phoneProf.summary && lidProf.summary) phoneProf.summary = lidProf.summary;
        phoneProf.isVip = Boolean(phoneProf.isVip || lidProf.isVip);
        phoneProf.isCustomer = Boolean(phoneProf.isCustomer || lidProf.isCustomer);
        if (lidProf.botEnabled === false) {
            phoneProf.botEnabled = false;
            phoneProf.disabledReason = phoneProf.disabledReason || lidProf.disabledReason || 'merged_off';
        }
        phoneProf.pausedUntil = Math.max(phoneProf.pausedUntil || 0, lidProf.pausedUntil || 0);
        phoneProf.totalMessages = (phoneProf.totalMessages || 0) + (lidProf.totalMessages || 0);
        phoneProf.lastSeenAt = Math.max(phoneProf.lastSeenAt || 0, lidProf.lastSeenAt || 0);

        if (Array.isArray(lidProf.notes)) {
            for (const n of lidProf.notes) {
                if (n && !phoneProf.notes.includes(n)) phoneProf.notes.push(n);
            }
            if (phoneProf.notes.length > 6) phoneProf.notes = phoneProf.notes.slice(-6);
        }

        const lidSess = this.sessionStore[lidJid];
        if (lidSess && Array.isArray(lidSess.turns) && lidSess.turns.length) {
            const targetSess = this.sessionStore[phoneJid] || { turns: [], updatedAt: 0 };
            const combined = [...(targetSess.turns || []), ...lidSess.turns]
                .sort((a, b) => (a.ts || 0) - (b.ts || 0))
                .slice(-this.config.maxTurnsStoredPerChat);
            this.sessionStore[phoneJid] = {
                turns: combined,
                updatedAt: Math.max(targetSess.updatedAt || 0, lidSess.updatedAt || 0)
            };
            delete this.sessionStore[lidJid];
        }

        delete this.profileStore.profiles[lidJid];
        this.phoneIndex.set(normPhone, phoneJid);
        this.lidIndex.set(lidJid, phoneJid);
        this.metrics.lidMerges++;
        this.scheduleSave(true, true);
        return true;
    }

    ensureProfile(chatIdInput, meta = {}) {
        const rawNorm = normalizeChatId(chatIdInput);
        const normMetaPhone = normalizePhoneDigits(meta.phone || '');

        // যদি @lid + আসল ফোন নম্বর একসাথে পাওয়া যায়, তবে ডুপ্লিকেট এড়াতে অটো-মার্জ করো
        if (rawNorm && rawNorm.endsWith('@lid') && normMetaPhone) {
            if (this.profileStore.profiles[rawNorm] || this.profileStore.profiles[`${normMetaPhone}@s.whatsapp.net`]) {
                this.mergeLidToPhone(rawNorm, normMetaPhone);
            }
        }

        const chatId = this.resolveExistingChatId(chatIdInput, normMetaPhone);
        if (!chatId) return null;

        const now = Date.now();
        let profile = this.profileStore.profiles[chatId];
        let changed = false;

        if (!profile) {
            const isGroup = chatId.endsWith('@g.us');
            const isLid = chatId.endsWith('@lid');
            const phone = normalizePhoneDigits(normMetaPhone || (!isLid ? chatId : ''));

            profile = {
                chatId,
                isGroup,
                isLid,
                lid: isLid ? chatId : (rawNorm && rawNorm.endsWith('@lid') ? rawNorm : ''),
                phone,
                pushName: '',
                savedName: '',
                groupSubject: '',
                aliases: [],
                deviceModel: '',
                notes: [],
                summary: '',
                isVip: false,
                isCustomer: false,
                botEnabled: true,
                disabledReason: '',
                pausedUntil: 0,
                pauseReason: '',
                totalMessages: 0,
                firstSeenAt: now,
                lastSeenAt: now
            };
            this.profileStore.profiles[chatId] = profile;
            if (phone && !isGroup) this.phoneIndex.set(phone, chatId);
            if (profile.lid && !isGroup) this.lidIndex.set(profile.lid, chatId);
            changed = true;
        }

        const ownerChat = isOwnerIdentity(chatId, normMetaPhone || profile.phone);

        const cleanPush = String(meta.pushName || '').trim().slice(0, 60);
        if (cleanPush && cleanPush !== profile.pushName && (ownerChat || !isProtectedName(cleanPush))) {
            profile.pushName = cleanPush;
            changed = true;
        }

        const cleanSaved = String(meta.savedName || '').trim().slice(0, 60);
        if (cleanSaved && cleanSaved !== profile.savedName && (ownerChat || !isProtectedName(cleanSaved))) {
            profile.savedName = cleanSaved;
            changed = true;
        }

        const cleanGroup = String(meta.groupSubject || '').trim().slice(0, 80);
        if (cleanGroup && cleanGroup !== profile.groupSubject) {
            profile.groupSubject = cleanGroup;
            changed = true;
        }

        if (normMetaPhone && normMetaPhone !== profile.phone && !profile.isGroup) {
            profile.phone = normMetaPhone;
            this.phoneIndex.set(normMetaPhone, chatId);
            changed = true;
        }

        if (rawNorm && rawNorm.endsWith('@lid') && !profile.isGroup && profile.lid !== rawNorm) {
            profile.lid = rawNorm;
            this.lidIndex.set(rawNorm, chatId);
            changed = true;
        }

        profile.lastSeenAt = now;
        if (changed) this.scheduleSave(true, false);
        return profile;
    }

    getProfile(chatIdInput) {
        const key = this.resolveExistingChatId(chatIdInput);
        return key ? (this.profileStore.profiles[key] || null) : null;
    }

    getAllProfiles() {
        return this.profileStore.profiles;
    }

    listProfiles() {
        return Object.values(this.profileStore.profiles);
    }

    getDisplayName(profile) {
        if (!profile) return 'অজানা';
        return profile.savedName || profile.groupSubject || profile.pushName || profile.aliases?.[0] || profile.phone || profile.chatId;
    }

    addAlias(chatIdInput, alias) {
        const profile = this.ensureProfile(chatIdInput);
        const clean = String(alias || '').trim();
        if (!profile || !clean) return false;
        if (!isOwnerIdentity(profile.chatId, profile.phone) && isProtectedName(clean)) {
            this.metrics.poisonBlocked++;
            return false;
        }
        if (!Array.isArray(profile.aliases)) profile.aliases = [];
        if (!profile.aliases.some((a) => a.toLowerCase() === clean.toLowerCase())) {
            profile.aliases.push(clean.slice(0, 40));
            if (profile.aliases.length > 5) profile.aliases.shift();
            this.scheduleSave(true, false);
        }
        return true;
    }

    addNote(chatIdInput, note) {
        const profile = this.ensureProfile(chatIdInput);
        const clean = String(note || '').trim();
        if (!profile || !clean || containsSensitiveSecret(clean)) return false;
        if (!Array.isArray(profile.notes)) profile.notes = [];
        if (!profile.notes.includes(clean)) {
            profile.notes.push(clean.slice(0, 140));
            if (profile.notes.length > 6) profile.notes.shift();
            this.scheduleSave(true, false);
        }
        return true;
    }

    markAsCustomer(chatIdInput, note = '') {
        const profile = this.ensureProfile(chatIdInput);
        if (!profile) return false;
        profile.isCustomer = true;
        if (note) this.addNote(chatIdInput, note);
        this.scheduleSave(true, false);
        return true;
    }

    setVip(chatIdInput, isVip = true) {
        const profile = this.ensureProfile(chatIdInput);
        if (!profile) return false;
        profile.isVip = Boolean(isVip);
        this.scheduleSave(true, false);
        return true;
    }

    autoExtractFacts(profile, userText = '') {
        const text = String(userText || '').trim();
        if (!profile || !text || profile.isGroup || containsSensitiveSecret(text)) return;

        const ownerChat = isOwnerIdentity(profile.chatId, profile.phone);
        if (!ownerChat && isImpersonationText(text)) {
            this.metrics.poisonBlocked++;
            return;
        }

        let learned = false;

        const devMatch = text.match(DEVICE_MODEL_RE);
        if (devMatch && devMatch[1]) {
            const model = devMatch[1].replace(/\s+/g, ' ').trim();
            if (model.length >= 4 && model.length <= 32 && model.toLowerCase() !== (profile.deviceModel || '').toLowerCase()) {
                profile.deviceModel = model;
                learned = true;
            }
        }

        if (!profile.savedName) {
            const bnName = text.match(SELF_NAME_BN_RE);
            const enName = !bnName ? text.match(SELF_NAME_LATIN_RE) : null;
            const rawCand = (bnName?.[1] || enName?.[1] || '').trim();
            const candidate = rawCand.split(/[.,!?\n]|(?:\s+(?:না|নাই|আর|কিন্তু|ভাই|রে|তো|na|nai|ar)\b)/i)[0].trim();
            const badWords = new Set(['ভালো', 'খারাপ', 'কি', 'কী', 'বট', 'না', 'নাই', 'fine', 'good', 'ok', 'bot', 'here']);

            if (candidate && candidate.length >= 2 && !badWords.has(candidate.toLowerCase())) {
                if (!ownerChat && isProtectedName(candidate)) {
                    this.metrics.poisonBlocked++;
                } else {
                    profile.savedName = candidate;
                    learned = true;
                }
            }
        }

        if (learned) {
            this.metrics.factsAutoLearned++;
            this.scheduleSave(true, false);
        }
    }

    // =========================================================================
    // পার-ইনবক্স ও গ্লোবাল বট অন/অফ এবং টাইমড পজ সিস্টেম
    // =========================================================================

    setGlobalBotEnabled(enabled) {
        this.profileStore.globalBotEnabled = Boolean(enabled);
        this.scheduleSave(true, false);
        return this.profileStore.globalBotEnabled;
    }

    setChatBotEnabled(chatIdInput, enabled, reason = '') {
        const profile = this.ensureProfile(chatIdInput);
        if (!profile) return null;
        profile.botEnabled = Boolean(enabled);
        profile.disabledReason = enabled ? '' : String(reason || 'owner_disabled');
        if (enabled) {
            profile.pausedUntil = 0;
            profile.pauseReason = '';
        }
        this.scheduleSave(true, false);
        return profile;
    }

    pauseChat(chatIdInput, minutes = 30, reason = 'owner_pause') {
        const profile = this.ensureProfile(chatIdInput);
        if (!profile) return null;
        const mins = Math.max(1, Math.min(1440, Number(minutes) || 30));
        profile.pausedUntil = Date.now() + mins * 60 * 1000;
        profile.pauseReason = String(reason || 'owner_pause');
        this.scheduleSave(true, false);
        return { profile, minutes: mins, pausedUntil: profile.pausedUntil };
    }

    resumeChat(chatIdInput) {
        const profile = this.ensureProfile(chatIdInput);
        if (!profile) return null;
        profile.botEnabled = true;
        profile.disabledReason = '';
        profile.pausedUntil = 0;
        profile.pauseReason = '';
        this.scheduleSave(true, false);
        return profile;
    }

    isBotActiveInChat(chatIdInput) {
        if (!this.profileStore.globalBotEnabled) {
            return { active: false, reason: 'global_off' };
        }
        const profile = this.getProfile(chatIdInput);
        if (!profile) return { active: true, reason: 'default_on' };

        if (profile.botEnabled === false) {
            return { active: false, reason: profile.disabledReason || 'chat_off' };
        }

        if (profile.pausedUntil && profile.pausedUntil > 0) {
            if (profile.pausedUntil > Date.now()) {
                return {
                    active: false,
                    reason: profile.pauseReason || 'paused',
                    remainingMin: Math.ceil((profile.pausedUntil - Date.now()) / 60000)
                };
            }
            profile.pausedUntil = 0;
            profile.pauseReason = '';
            this.scheduleSave(true, false);
        }

        return { active: true, reason: 'active' };
    }

    listInboxStatuses() {
        const now = Date.now();
        const disabledChats = [];
        const pausedChats = [];
        let changed = false;
        let totalKnownChats = 0;

        for (const chatId in this.profileStore.profiles) {
            const p = this.profileStore.profiles[chatId];
            if (!p) continue;
            totalKnownChats++;

            if (p.pausedUntil && p.pausedUntil <= now) {
                p.pausedUntil = 0;
                p.pauseReason = '';
                changed = true;
            }

            if (p.botEnabled === false) {
                disabledChats.push({
                    chatId: p.chatId,
                    name: this.getDisplayName(p),
                    phone: p.phone,
                    isGroup: Boolean(p.isGroup),
                    reason: p.disabledReason || 'off',
                    lastSeenAt: p.lastSeenAt
                });
            } else if (p.pausedUntil && p.pausedUntil > now) {
                pausedChats.push({
                    chatId: p.chatId,
                    name: this.getDisplayName(p),
                    phone: p.phone,
                    isGroup: Boolean(p.isGroup),
                    remainingMin: Math.ceil((p.pausedUntil - now) / 60000),
                    reason: p.pauseReason || 'paused',
                    lastSeenAt: p.lastSeenAt
                });
            }
        }

        if (changed) this.scheduleSave(true, false);

        return {
            globalBotEnabled: this.profileStore.globalBotEnabled,
            disabledChats,
            pausedChats,
            totalKnownChats
        };
    }

    // =========================================================================
    // ITEM 4 — মিসড-মেসেজ ডাইজেস্ট: বট inactive (অফ/পজ/গ্লোবাল অফ) থাকতে আসা
    // ইউজার টার্ন bounded কিউতে জমে; resume/.tk off/report-এ ওনার-DM-এ একটাই
    // বাংলা ডাইজেস্ট যায়, তারপর কিউ খালি হয়। ওনারের নিজের মেসেজ মিসড নয়।
    // =========================================================================

    pruneMissedQueue() {
        const now = Date.now();
        const ttl = Number(this.config.missedDigestTtlMs) || 24 * 60 * 60 * 1000;
        const perChat = Number(this.config.missedDigestMaxPerChat) || 5;
        const maxTotal = Number(this.config.missedDigestMaxTotal) || 100;
        let total = 0;
        for (const chatId in this.missedQueue) {
            const list = this.missedQueue[chatId];
            if (!Array.isArray(list) || !list.length) { delete this.missedQueue[chatId]; continue; }
            const kept = list.filter((e) => e && (now - (e.ts || 0)) < ttl).slice(-perChat);
            if (!kept.length) delete this.missedQueue[chatId];
            else { this.missedQueue[chatId] = kept; total += kept.length; }
        }
        if (total > maxTotal) {
            // সবচেয়ে পুরনো এন্ট্রি আগে ছাঁটা হয় (মোট ক্যাপ)
            const all = [];
            for (const chatId in this.missedQueue) {
                for (const e of this.missedQueue[chatId]) all.push({ chatId, e });
            }
            all.sort((a, b) => (a.e.ts || 0) - (b.e.ts || 0));
            const dropSet = new Set(all.slice(0, total - maxTotal).map((d) => d.e));
            for (const chatId in this.missedQueue) {
                this.missedQueue[chatId] = this.missedQueue[chatId].filter((e) => !dropSet.has(e));
                if (!this.missedQueue[chatId].length) delete this.missedQueue[chatId];
            }
        }
        return this.missedQueue;
    }

    recordMissedTurn(chatIdInput, { text = '', senderName = '' } = {}) {
        const profile = this.getProfile(chatIdInput);
        const chatId = profile?.chatId || normalizeChatId(chatIdInput);
        if (!chatId) return false;
        const clean = String(text || '').trim().slice(0, Number(this.config.missedDigestMaxTextChars) || 320);
        if (!clean) return false;
        if (!Array.isArray(this.missedQueue[chatId])) this.missedQueue[chatId] = [];
        this.missedQueue[chatId].push({ text: clean, ts: Date.now(), senderName: String(senderName || '').slice(0, 32) });
        this.pruneMissedQueue();
        this.scheduleSaveMissed();
        return true;
    }

    getMissedDigest() {
        this.pruneMissedQueue();
        const chats = [];
        let total = 0;
        for (const chatId in this.missedQueue) {
            const list = this.missedQueue[chatId];
            if (!Array.isArray(list) || !list.length) continue;
            const p = this.profileStore.profiles[chatId];
            const last = list[list.length - 1];
            chats.push({
                chatId,
                name: p ? this.getDisplayName(p) : chatId.split('@')[0],
                phone: p?.phone || '',
                isGroup: Boolean(p?.isGroup),
                count: list.length,
                lastText: last.text,
                lastAt: last.ts
            });
            total += list.length;
        }
        chats.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
        return { total, chats };
    }

    // ITEM 6d — context === 'reconnect' হলে শিরোনামে (রিকানেক্ট) যোগ হয়,
    // যাতে ওনার বুঝতে পারেন এটা রিকানেক্ট-পরবর্তী সারাংশ, resume-এর নয়।
    buildMissedDigestText(context = '') {
        const digest = this.getMissedDigest();
        if (!digest.total) return '';
        const lines = [context === 'reconnect' ? '📬 *মিসড মেসেজ ডাইজেস্ট* (রিকানেক্ট)' : '📬 *মিসড মেসেজ ডাইজেস্ট*'];
        for (const c of digest.chats) {
            const firstLine = String(c.lastText || '').split('\n')[0].trim().slice(0, 120);
            let timeStr = '';
            try {
                timeStr = new Date(c.lastAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' });
            } catch { timeStr = ''; }
            lines.push(`• *${c.name}* (${toBnDigits(c.count)}টি) — শেষ: "${firstLine}"${timeStr ? ` • ${timeStr}` : ''}`);
        }
        lines.push(`মোট: ${toBnDigits(digest.total)}টি মেসেজ, ${toBnDigits(digest.chats.length)}টি চ্যাটে।`);
        return lines.join('\n');
    }

    // L2 P2 — পূর্ণ-টেক্সট বিল্ডার: প্রতি চ্যাটে শুধু শেষ টেক্সট নয়,
    // কাউন্ট + মিস হওয়া প্রতিটি মেসেজের টেক্সট। গ্রুপে শুধু display
    // name (কখনো @g.us JID নয়); URL strip হয় ([লিংক]) যাতে পেস্ট
    // করা গ্রুপ-ইনভাইট লিংক ওনার-DM-এ না যায়। entries প্যারামিটার
    // দিলে সেই snapshot থেকে বানায় (take-then-restore পথ), না দিলে
    // লাইভ কিউ থেকে। সর্বোচ্চ 30 এন্ট্রি-লাইন + "…আরও Nটি"।
    buildMissedDigestFullText(context = '', entries = null) {
        const queue = entries && typeof entries === 'object' ? entries : this.missedQueue;
        this.pruneMissedQueue();
        const chats = [];
        let total = 0;
        for (const chatId in queue) {
            const list = queue[chatId];
            if (!Array.isArray(list) || !list.length) continue;
            const p = this.profileStore.profiles[chatId];
            const rawName = p ? this.getDisplayName(p) : chatId.split('@')[0];
            const name = String(rawName || '').split('@')[0].trim() || 'অজানা';
            const last = list[list.length - 1];
            chats.push({ chatId, name, isGroup: Boolean(p?.isGroup), count: list.length, lastAt: last.ts, entries: list });
            total += list.length;
        }
        if (!total) return '';
        chats.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
        const lines = [context === 'reconnect' ? '📬 *মিসড মেসেজ ডাইজেস্ট* (রিকানেক্ট)' : '📬 *মিসড মেসেজ ডাইজেস্ট*'];
        const MAX_LINES = 30;
        let rendered = 0;
        for (const c of chats) {
            lines.push(`• *${c.name}* (${toBnDigits(c.count)}টি)`);
            for (const e of c.entries) {
                if (rendered >= MAX_LINES) break;
                let timeStr = '';
                try {
                    timeStr = new Date(e.ts).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' });
                } catch { timeStr = ''; }
                const sender = String(e.senderName || '').split('@')[0].trim() || c.name;
                const firstLine = String(e.text || '').split('\n')[0].trim().slice(0, 120)
                    .replace(/https?:\/\/\S+/g, '[লিংক]').replace(/www\.\S+/g, '[লিংক]');
                lines.push(`  ${timeStr ? timeStr + ' ' : ''}${sender}: ${firstLine}`);
                rendered += 1;
            }
            if (rendered >= MAX_LINES) break;
        }
        const remaining = total - rendered;
        if (remaining > 0) lines.push(`…আরও ${toBnDigits(remaining)}টি`);
        lines.push(`মোট: ${toBnDigits(total)}টি মেসেজ, ${toBnDigits(chats.length)}টি চ্যাটে।`);
        return lines.join('\n');
    }

    // L2 P2-সহায়ক — display-শেপে কিউয়ের ডিপ কপি (টেস্ট/ইনস্পেকশন)।
    getMissedDigestEntries() {
        this.pruneMissedQueue();
        const chats = [];
        for (const chatId in this.missedQueue) {
            const list = this.missedQueue[chatId];
            if (!Array.isArray(list) || !list.length) continue;
            const p = this.profileStore.profiles[chatId];
            const rawName = p ? this.getDisplayName(p) : chatId.split('@')[0];
            const name = String(rawName || '').split('@')[0].trim() || 'অজানা';
            chats.push({
                chatId,
                name,
                isGroup: Boolean(p?.isGroup),
                count: list.length,
                lastAt: list[list.length - 1].ts,
                entries: list.map((e) => ({ text: e.text, ts: e.ts, senderName: e.senderName }))
            });
        }
        chats.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
        return chats;
    }

    // L2 P3 — atomic take-then-restore: কিউয়ের snapshot নিয়ে কিউ খালি
    // করা হয় (persist-ও schedule হয়); পাঠাতে ব্যর্থ হলে
    // restoreMissedEntries(snapshot) দিয়ে ফেরত যায়। take-এর পরে
    // রেকর্ড হওয়া নতুন এন্ট্রি restore-এ merge হয় — হারায় না।
    // Crash-সীমা: take-এর save flush হওয়ার পর, restore-এর আগে
    // প্রসেস মরলে ওই snapshot হারাতে পারে (সংকীর্ণ উইন্ডো; 5s
    // debounce-এর ভেতরে send সাধারণত শেষ হয়) — ডকুমেন্টেড ঝুঁকি।
    takeMissedDigestEntries() {
        this.pruneMissedQueue();
        const snapshot = {};
        for (const chatId in this.missedQueue) {
            const list = this.missedQueue[chatId];
            if (Array.isArray(list) && list.length) {
                snapshot[chatId] = list.map((e) => ({ text: e.text, ts: e.ts, senderName: e.senderName }));
            }
        }
        this.missedQueue = Object.create(null);
        this.scheduleSaveMissed();
        return snapshot;
    }

    restoreMissedEntries(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return 0;
        let restored = 0;
        for (const chatId in snapshot) {
            const taken = snapshot[chatId];
            if (!Array.isArray(taken) || !taken.length) continue;
            const current = Array.isArray(this.missedQueue[chatId]) ? this.missedQueue[chatId] : [];
            // নেওয়া (পুরনো) এন্ট্রি আগে, take-এর পরে আসা (নতুন) এন্ট্রি
            // পরে; একই (ts+text) ডাবল-merge হয় না।
            const seen = new Set(current.map((e) => `${e.ts}::${e.text}`));
            const merged = [];
            for (const e of taken) {
                const item = { text: e.text, ts: e.ts, senderName: e.senderName };
                const key = `${item.ts}::${item.text}`;
                if (!seen.has(key)) { seen.add(key); merged.push(item); restored += 1; }
            }
            this.missedQueue[chatId] = merged.concat(current);
            if (!this.missedQueue[chatId].length) delete this.missedQueue[chatId];
        }
        if (restored > 0) {
            this.pruneMissedQueue();
            this.scheduleSaveMissed();
        }
        return restored;
    }

    // ডাইজেস্ট নিয়ে কিউ খালি করা হয় (একবারই ডেলিভারি); খালি থাকলে '' ফেরে।
    takeMissedDigest() {
        const text = this.buildMissedDigestText();
        if (!text) return '';
        this.missedQueue = Object.create(null);
        this.scheduleSaveMissed();
        return text;
    }

    clearMissedDigest() {
        this.missedQueue = Object.create(null);
        this.scheduleSaveMissed();
        return true;
    }

    // =========================================================================
    // বাংলা-টু-ইংলিশ ফাজি কন্টাক্ট ও ইনবক্স রিজল্ভার
    // =========================================================================

    resolveContact(query = '', { onlyPrivate = false, onlyGroups = false, maxResults = 5 } = {}) {
        this.metrics.contactResolutions++;
        const raw = String(query || '').trim();
        if (!raw) return { found: false, ambiguous: false, best: null, matches: [] };

        const enRaw = toEnglishDigits(raw);
        const digitsOnly = enRaw.replace(/\D/g, '');

        if (enRaw.includes('@') || digitsOnly.length >= 10) {
            const existingKey = this.resolveExistingChatId(enRaw);
            const existing = existingKey ? this.profileStore.profiles[existingKey] : null;
            if (existing) {
                const hit = { chatId: existing.chatId, name: this.getDisplayName(existing), phone: existing.phone, score: 1.0, profile: existing };
                return { found: true, ambiguous: false, best: hit, matches: [hit] };
            }
            const normPhone = normalizePhoneDigits(enRaw);
            if (normPhone) {
                const normJid = `${normPhone}@s.whatsapp.net`;
                // ITEM 4 — অজানা নম্বর আর "প্রায় নিশ্চিত হিট" নয়: কম স্কোর +
                // needsConfirm, যাতে সেন্ড-পথ এটাকে কনফার্ম ছাড়া না পাঠায়।
                const hit = { chatId: normJid, name: `+${normPhone}`, phone: normPhone, score: 0.5, isNewNumber: true, needsConfirm: true };
                return { found: true, ambiguous: false, best: hit, matches: [hit] };
            }
        }

        const queryLower = raw.toLowerCase();
        const queryPhonetic = toPhoneticKey(raw);
        const queryTokens = queryPhonetic.split(/\s+/).filter((t) => t.length >= 2);
        const scored = [];

        for (const chatId in this.profileStore.profiles) {
            const p = this.profileStore.profiles[chatId];
            if (!p) continue;
            if (onlyPrivate && p.isGroup) continue;
            if (onlyGroups && !p.isGroup) continue;

            let bestScore = 0;

            if (digitsOnly.length >= 4 && p.phone && p.phone.endsWith(digitsOnly)) {
                bestScore = Math.max(bestScore, digitsOnly.length >= 6 ? 0.99 : 0.92);
            }

            const nameCandidates = [
                p.savedName,
                p.groupSubject,
                p.pushName,
                ...(Array.isArray(p.aliases) ? p.aliases : [])
            ].filter(Boolean);

            for (const cand of nameCandidates) {
                const cLower = cand.toLowerCase().trim();
                if (!cLower) continue;

                if (cLower === queryLower) {
                    bestScore = 1.0;
                    break;
                }

                const cPhonetic = toPhoneticKey(cand);
                if (!cPhonetic) continue;

                if (queryPhonetic && cPhonetic === queryPhonetic) {
                    bestScore = 1.0;
                    break;
                }

                if (queryPhonetic && queryPhonetic.length >= 2) {
                    const cWords = cPhonetic.split(/\s+/).filter(Boolean);
                    if (cWords.some((w) => w === queryPhonetic)) {
                        bestScore = Math.max(bestScore, 0.94);
                        continue;
                    }
                    if (cWords.some((w) => w.startsWith(queryPhonetic)) || cPhonetic.includes(queryPhonetic)) {
                        bestScore = Math.max(bestScore, 0.86);
                        continue;
                    }

                    if (queryTokens.length > 0) {
                        let tokenHits = 0;
                        for (const qt of queryTokens) {
                            if (cWords.some((cw) => cw === qt || cw.startsWith(qt) || (qt.length >= 4 && levenshtein(cw, qt, 1) <= 1))) {
                                tokenHits++;
                            }
                        }
                        if (tokenHits > 0) {
                            bestScore = Math.max(bestScore, 0.62 + (tokenHits / queryTokens.length) * 0.28);
                        }
                    }

                    for (const cw of cWords) {
                        if (cw.length >= 4 && queryPhonetic.length >= 4) {
                            const dist = levenshtein(cw, queryPhonetic, 2);
                            if (dist <= 2) {
                                const sim = 1 - dist / Math.max(cw.length, queryPhonetic.length);
                                if (sim >= 0.72) {
                                    bestScore = Math.max(bestScore, Number((sim * 0.88).toFixed(2)));
                                }
                            }
                        }
                    }
                }
            }

            if (bestScore >= 0.62) {
                // ITEM 4 — recency আর স্কোরে যোগ হয় না; শুধু সর্ট-কী (নিচের
                // lastSeenAt টাই-ব্রেকার) হিসেবে কাজ করে, যাতে 0.97+0.02=0.99
                // হয়ে ambiguity লুকিয়ে না যায়।
                scored.push({
                    chatId: p.chatId,
                    name: this.getDisplayName(p),
                    phone: p.phone,
                    isGroup: Boolean(p.isGroup),
                    score: Number(bestScore.toFixed(3)),
                    profile: p
                });
            }
        }

        scored.sort((a, b) => b.score - a.score || (b.profile.lastSeenAt || 0) - (a.profile.lastSeenAt || 0));
        const top = scored.slice(0, maxResults);

        if (!top.length) return { found: false, ambiguous: false, best: null, matches: [] };

        // ITEM 4 — ambiguity: `< 0.99` শর্ত তুলে দেওয়া হলো। একই নামের দুজন
        // দুজনেই 1.0 পেলে আগের শর্তে ambiguous হতো না, সাম্প্রতিকজন নীরবে
        // বেছে নেওয়া হতো; এখন স্কোরের ব্যবধান < 0.08 হলেই ambiguous।
        const ambiguous = top.length >= 2 && (top[0].score - top[1].score) < 0.08;
        return { found: true, ambiguous, best: top[0], matches: top };
    }

    // =========================================================================
    // ৩-স্তরের চ্যাট মেমোরি, পয়জন শিল্ড, মিডিয়া আইসোলেশন ও কুলডাউন-অ্যাওয়ার সামারাইজার
    // =========================================================================

    recordTurn(chatIdInput, { role = 'user', text = '', kind = 'text', senderName = '', meta = {}, origin = '' } = {}) {
        const cleanText = String(text || '').trim().slice(0, this.config.maxTurnChars);
        if (!cleanText && kind === 'text') return;
        if (containsSensitiveSecret(cleanText)) return;

        const profile = this.ensureProfile(chatIdInput, meta);
        if (!profile) return;
        const chatId = profile.chatId;

        // HOTFIX P1 — 'owner' role: বসের নিজের (fromMe) মেসেজ — assistant/user
        // কোনোটাই নয়। LLM প্রম্পট হিস্ট্রিতে যাবে না (getPromptHistory ফিল্টার),
        // শুধু stored memory/digest-এ থাকবে — নইলে মডেল ভাবে মায়া বসের সাথে
        // কথা বলছে আর কন্টাক্টকে "আপনি কি বস?" জিজ্ঞেস করে।
        const normRole = role === 'owner' ? 'owner' : ((role === 'assistant' || role === 'model') ? 'assistant' : 'user');
        const ownerChat = isOwnerIdentity(chatId, profile.phone);

        // নন-ওনারের ভুয়া ওনার দাবি বা লিকড রিপ্লাই কখনোই মেমোরি সেশনে ঢুকবে না
        if (!ownerChat) {
            if (normRole === 'user' && isImpersonationText(cleanText)) {
                this.metrics.poisonBlocked++;
                return;
            }
            if (normRole === 'assistant' && isLeakedOwnerAck(cleanText)) {
                this.metrics.poisonBlocked++;
                return;
            }
        }

        let shouldSaveProfile = false;
        if (normRole === 'user') {
            profile.totalMessages = (profile.totalMessages || 0) + 1;
            this.autoExtractFacts(profile, cleanText);
            if (profile.totalMessages % 5 === 0) shouldSaveProfile = true;
        }

        let session = this.sessionStore[chatId];
        if (!session || !Array.isArray(session.turns)) {
            session = { turns: [], updatedAt: Date.now() };
            this.sessionStore[chatId] = session;
        }

        const safeSenderName = ownerChat
            ? String(senderName || '').slice(0, 32)
            : (isProtectedName(senderName) ? '' : String(senderName || '').slice(0, 32));

        const now = Date.now();
        session.turns.push({
            role: normRole,
            text: cleanText || `[${kind}]`,
            kind,
            senderName: safeSenderName,
            origin: String(origin || (normRole === 'owner' ? 'owner' : '')),
            ts: now
        });
        session.updatedAt = now;
        this.metrics.turnsRecorded++;

        // ITEM 4 — বট inactive থাকতে আসা ইউজার টার্ন মিসড ডাইজেস্টে জমে
        // (শুধু role=user, ওনারের নিজের মেসেজ নয়)।
        if (normRole === 'user' && !ownerChat && !this.isBotActiveInChat(chatId).active) {
            this.recordMissedTurn(chatId, { text: cleanText, senderName: safeSenderName });
        }

        if (session.turns.length >= this.config.summarizeThreshold) {
            this.triggerBackgroundSummary(chatId).catch(() => {});
        }

        if (session.turns.length > this.config.maxTurnsStoredPerChat) {
            session.turns = session.turns.slice(-this.config.maxTurnsStoredPerChat);
        }

        this.scheduleSave(shouldSaveProfile, true);
    }

    /**
     * রেস-ফ্রি, কুলডাউন-অ্যাওয়ার ও RAM-গার্ডেড ব্যাকগ্রাউন্ড সামারাইজার
     */
    async triggerBackgroundSummary(chatId) {
        if (!aiOrchestrator || this.summarizingChats.size >= 1 || this.summarizingChats.has(chatId)) return;

        const now = Date.now();
        const lastTry = this.summaryCooldownMap.get(chatId) || 0;
        if (now - lastTry < this.config.summaryCooldownMs) return;

        if (getRssMb() >= this.config.ramSummaryGuardMb) {
            this.metrics.ramSummarySkips++;
            return;
        }

        const session = this.sessionStore[chatId];
        const profile = this.profileStore.profiles[chatId];
        if (!session || !profile || session.turns.length < this.config.summarizeThreshold) return;

        this.summaryCooldownMap.set(chatId, now);
        while (this.summaryCooldownMap.size > 100) {
            this.summaryCooldownMap.delete(this.summaryCooldownMap.keys().next().value);
        }

        this.summarizingChats.add(chatId);
        try {
            const ownerChat = isOwnerIdentity(chatId, profile.phone);
            const batch = session.turns.slice(0, this.config.summarizeBatchSize);
            const lastBatchTs = batch[batch.length - 1]?.ts || 0;
            if (!lastBatchTs) return;

            const safeBatch = batch.filter((t) => {
                const txt = String(t?.text || '');
                if (!txt || containsSensitiveSecret(txt)) return false;
                if (!ownerChat && t.role === 'user' && isImpersonationText(txt)) return false;
                if (!ownerChat && t.role === 'assistant' && isLeakedOwnerAck(txt)) return false;
                return true;
            });
            if (!safeBatch.length) return;

            const transcript = safeBatch
                .map((t) => `${t.role === 'user' ? 'User' : 'Maya'} (${t.kind}): ${t.text.slice(0, 180)}`)
                .join('\n');

            const prompt = [
                'নিচের হোয়াটসঅ্যাপ কথোপকথনের গুরুত্বপূর্ণ তথ্যগুলো (নাম, চাহিদা, সমস্যা, ফোনের মডেল, সিদ্ধান্ত) মাত্র ২-৩টি ছোট বাংলা বাক্যে সংক্ষেপে সারসংক্ষেপ করো। কখনোই কোনো অপরিচিত ইউজারকে "প্রাইম মনির" বা "বস" হিসেবে লিখবে না।',
                profile.summary ? `আগের সামারি: ${profile.summary}` : '',
                `নতুন অংশ:\n${transcript}`,
                'শুধু আপডেটেড সংক্ষিপ্ত সামারিটি লেখো (সর্বোচ্চ ৩২০ অক্ষর)।'
            ].filter(Boolean).join('\n\n');

            const res = await aiOrchestrator.generateReply({
                systemPrompt: 'You write ultra-concise factual memory summaries in Bangla. No greetings, no fluff.',
                userText: prompt,
                temperature: 0.2,
                maxTokens: 170,
                preferSpeed: true,
                timeoutMs: 8500
            });

            if (res?.ok && res.text) {
                const candidateSummary = res.text.trim().slice(0, this.config.maxSummaryChars);
                if (!ownerChat && (containsSensitiveSecret(candidateSummary) || isImpersonationText(candidateSummary) || isLeakedOwnerAck(candidateSummary))) {
                    this.metrics.poisonBlocked++;
                    return;
                }
                profile.summary = candidateSummary;
                const liveSession = this.sessionStore[chatId];
                if (liveSession && Array.isArray(liveSession.turns)) {
                    liveSession.turns = liveSession.turns.filter((t) => (t.ts || 0) > lastBatchTs);
                }
                this.metrics.summariesGenerated++;
                this.scheduleSave(true, true);
            }
        } catch {} finally {
            this.summarizingChats.delete(chatId);
        }
    }

    getPromptHistory(chatIdInput, { maxTurns = this.config.defaultPromptTurns, isolatePreviousMedia = false } = {}) {
        const chatId = this.resolveExistingChatId(chatIdInput);
        const session = chatId ? this.sessionStore[chatId] : null;
        if (!session || !Array.isArray(session.turns) || !session.turns.length) return [];

        const prof = this.profileStore.profiles[chatId];
        const ownerChat = isOwnerIdentity(chatId, prof?.phone);

        let turns = session.turns;
        if (isolatePreviousMedia) {
            this.metrics.mediaIsolatedCalls++;
            const filtered = [];
            for (let i = 0; i < turns.length; i++) {
                const t = turns[i];
                const isVisualMedia = t.kind === 'image' || t.kind === 'video' || t.kind === 'document';
                if (isVisualMedia && t.role === 'user') {
                    if (turns[i + 1] && turns[i + 1].role === 'assistant') i++;
                    continue;
                }
                if (isVisualMedia) continue;
                filtered.push(t);
            }
            turns = filtered;
        }

        // HOTFIX P1 — বসের নিজের ('owner') টার্ন LLM প্রম্পট হিস্ট্রিতে যায় না:
        // ওগুলো বসের কথা, মায়ার কথা নয়, কন্টাক্টের কথাও নয় — ভূমিকা গুলিয়ে
        // গেলে মডেল কন্টাক্টকে "আপনি কি বস?" জিজ্ঞেস করে। stored memory-তে থাকে।
        turns = turns.filter((t) => t?.role !== 'owner');

        if (!ownerChat) {
            turns = turns.filter((t) => {
                const txt = String(t?.text || '');
                if (!txt) return false;
                if (t.role === 'user' && isImpersonationText(txt)) return false;
                if (t.role === 'assistant' && isLeakedOwnerAck(txt)) return false;
                return true;
            });
        }

        return turns.slice(-maxTurns).map((t) => ({
            role: t.role,
            text: t.role === 'user' && t.senderName && chatId.endsWith('@g.us')
                ? `${t.senderName}: ${t.text}`
                : t.text
        }));
    }

    getProfileContextBlock(chatIdInput) {
        const p = this.getProfile(chatIdInput);
        if (!p) return '';

        const ownerChat = isOwnerIdentity(p.chatId, p.phone);
        const lines = [];

        const rawName = p.savedName || p.pushName;
        if (rawName && (ownerChat || !isProtectedName(rawName))) {
            lines.push(`- নাম: ${rawName}`);
        }
        if (p.deviceModel) lines.push(`- ফোনের মডেল: ${p.deviceModel}`);
        if (p.isCustomer) lines.push('- স্ট্যাটাস: সার্ভিস কাস্টমার');
        if (p.isVip) lines.push('- স্ট্যাটাস: VIP ইউজার');
        if (Array.isArray(p.notes) && p.notes.length) {
            const safeNotes = ownerChat ? p.notes.slice(-3) : p.notes.filter((n) => !isImpersonationText(n)).slice(-3);
            if (safeNotes.length) lines.push(`- বিশেষ নোট: ${safeNotes.join(' | ')}`);
        }
        if (p.summary && (ownerChat || (!isImpersonationText(p.summary) && !isLeakedOwnerAck(p.summary)))) {
            lines.push(`- আগের কথার সারসংক্ষেপ: ${p.summary}`);
        }

        return lines.length ? `[USER MEMORY PROFILE]\n${lines.join('\n')}` : '';
    }

    formatMemoryCard(chatIdInput) {
        const p = this.getProfile(chatIdInput);
        const resolvedId = this.resolveExistingChatId(chatIdInput);
        const s = resolvedId ? this.sessionStore[resolvedId] : null;
        if (!p) return '🧠 এই চ্যাট সম্পর্কে এখনো কোনো মেমোরি সংরক্ষিত নেই।';

        const status = this.isBotActiveInChat(p.chatId);
        const statusText = status.active
            ? '🟢 চালু'
            : status.remainingMin
                ? `⏸️ পজ (${status.remainingMin} মিনিট বাকি)`
                : '🔴 বন্ধ';

        const lines = [
            `🧠 *মেমোরি প্রোফাইল: ${this.getDisplayName(p)}*`,
            '──────────────────',
            `• নম্বর/আইডি: \`${p.phone || p.chatId}\``,
            `• বট স্ট্যাটাস: ${statusText}`,
            `• মোট মেসেজ: *${p.totalMessages || 0}টি* | শর্ট-টার্ম টার্ন: *${s?.turns?.length || 0}টি*`
        ];
        if (p.deviceModel) lines.push(`• ফোনের মডেল: *${p.deviceModel}*`);
        if (p.notes?.length) lines.push(`• নোট: ${p.notes.join(' | ')}`);
        if (p.summary) lines.push(`• সারসংক্ষেপ: ${p.summary}`);

        return lines.join('\n');
    }

    forgetChat(chatIdInput, { keepBotSettings = true } = {}) {
        const chatId = this.resolveExistingChatId(chatIdInput);
        if (!chatId) return false;

        delete this.sessionStore[chatId];
        this.summaryCooldownMap.delete(chatId);

        const p = this.profileStore.profiles[chatId];
        if (p) {
            if (keepBotSettings) {
                p.summary = '';
                p.notes = [];
                p.deviceModel = '';
            } else {
                if (p.phone && this.phoneIndex.get(p.phone) === chatId) this.phoneIndex.delete(p.phone);
                if (p.lid && this.lidIndex.get(p.lid) === chatId) this.lidIndex.delete(p.lid);
                if (chatId.endsWith('@lid') && this.lidIndex.get(chatId) === chatId) this.lidIndex.delete(chatId);
                delete this.profileStore.profiles[chatId];
            }
        }
        this.scheduleSave(true, true);
        return true;
    }

    // Phase 5 B3 (Item 7b3) — phoneIndex/lidIndex-এর বাসি এন্ট্রি ছাঁটাই।
    // ensureProfile ফোন/lid বদলালে পুরোনো কী মুছে না (বাসি এন্ট্রির উৎস); এই
    // মেথড শুধু বাসি এন্ট্রি ফেলে — প্রোফাইল ছোঁয় না, rebuildIndexes-এর নিয়ম
    // মেনে চলে। lookup-এ resolveExistingChatId এমনিতেই profiles[mapped]
    // যাচাই করে, তাই ভুল করে valid এন্ট্রি মুছলেও self-heal হয় (পরের
    // ensureProfile আবার বসায়)। summarizingChats ইচ্ছাকৃতভাবে ছোঁয়া হয় না।
    pruneIndexes() {
        let pruned = 0;
        const profiles = this.profileStore?.profiles || {};
        for (const [key, chatId] of this.phoneIndex.entries()) {
            const prof = profiles[chatId];
            const current = (prof && !prof.isGroup)
                ? normalizePhoneDigits(prof.phone || (!prof.isLid ? chatId : ''))
                : '';
            if (!prof || current !== key) { this.phoneIndex.delete(key); pruned++; }
        }
        for (const [key, chatId] of this.lidIndex.entries()) {
            const prof = profiles[chatId];
            if (!prof || prof.isGroup || (prof.lid !== key && chatId !== key)) { this.lidIndex.delete(key); pruned++; }
        }
        return pruned;
    }

    evictColdSessions() {
        const now = Date.now();
        let mutatedSessions = 0;

        for (const chatId in this.sessionStore) {
            const session = this.sessionStore[chatId];
            if (!session || !Array.isArray(session.turns)) {
                delete this.sessionStore[chatId];
                mutatedSessions++;
                continue;
            }
            const age = now - (session.updatedAt || 0);
            if (age > this.config.coldSessionDropMs) {
                delete this.sessionStore[chatId];
                mutatedSessions++;
            } else if (age > this.config.hotSessionTtlMs && session.turns.length > 4) {
                session.turns = session.turns.slice(-4);
                mutatedSessions++;
            }
        }

        for (const [k, ts] of this.summaryCooldownMap.entries()) {
            if (now - ts > this.config.summaryCooldownMs * 2) this.summaryCooldownMap.delete(k);
        }

        mutatedSessions += this.enforceSessionLimit();
        const droppedProfiles = this.enforceProfileLimit();

        if (mutatedSessions > 0 || droppedProfiles > 0) {
            this.scheduleSave(droppedProfiles > 0, mutatedSessions > 0);
        }
    }

    getStats() {
        const status = this.listInboxStatuses();
        return {
            globalBotEnabled: status.globalBotEnabled,
            totalProfiles: status.totalKnownChats,
            activeSessions: Object.keys(this.sessionStore).length,
            disabledInboxes: status.disabledChats.length,
            pausedInboxes: status.pausedChats.length,
            missedDigestTotal: this.getMissedDigest().total,
            miniBnFallbackUses: phoneticMetrics.miniBnFallbackUses,
            ...this.metrics
        };
    }
}

const memoryEngine = new MemoryEngine();

module.exports = {
    MemoryEngine,
    memoryEngine,
    normalizeChatId,
    toPhoneticKey,
    ensureProfile: (id, meta) => memoryEngine.ensureProfile(id, meta),
    getProfile: (id) => memoryEngine.getProfile(id),
    getAllProfiles: () => memoryEngine.getAllProfiles(),
    listProfiles: () => memoryEngine.listProfiles(),
    getDisplayName: (p) => memoryEngine.getDisplayName(p),
    recordTurn: (id, turn) => memoryEngine.recordTurn(id, turn),
    getPromptHistory: (id, opts) => memoryEngine.getPromptHistory(id, opts),
    getProfileContextBlock: (id) => memoryEngine.getProfileContextBlock(id),
    setGlobalBotEnabled: (en) => memoryEngine.setGlobalBotEnabled(en),
    setChatBotEnabled: (id, en, reason) => memoryEngine.setChatBotEnabled(id, en, reason),
    pauseChat: (id, mins, reason) => memoryEngine.pauseChat(id, mins, reason),
    resumeChat: (id) => memoryEngine.resumeChat(id),
    isBotActiveInChat: (id) => memoryEngine.isBotActiveInChat(id),
    listInboxStatuses: () => memoryEngine.listInboxStatuses(),
    resolveContact: (q, opts) => memoryEngine.resolveContact(q, opts),
    // ITEM 4 — ownerAgent এই নামেই খুঁজত (typeof-গার্ডে নীরবে মরত); alias।
    searchContacts: (q, opts) => memoryEngine.resolveContact(q, opts),
    getMissedDigest: () => memoryEngine.getMissedDigest(),
    buildMissedDigestText: (ctx) => memoryEngine.buildMissedDigestText(ctx),
    buildMissedDigestFullText: (ctx, entries) => memoryEngine.buildMissedDigestFullText(ctx, entries),
    getMissedDigestEntries: () => memoryEngine.getMissedDigestEntries(),
    takeMissedDigestEntries: () => memoryEngine.takeMissedDigestEntries(),
    restoreMissedEntries: (snapshot) => memoryEngine.restoreMissedEntries(snapshot),
    takeMissedDigest: () => memoryEngine.takeMissedDigest(),
    clearMissedDigest: () => memoryEngine.clearMissedDigest(),
    addContactAlias: (id, alias) => memoryEngine.addAlias(id, alias),
    addContactNote: (id, note) => memoryEngine.addNote(id, note),
    markAsCustomer: (id, note) => memoryEngine.markAsCustomer(id, note),
    setVip: (id, flag) => memoryEngine.setVip(id, flag),
    formatMemoryCard: (id) => memoryEngine.formatMemoryCard(id),
    forgetChat: (id, opts) => memoryEngine.forgetChat(id, opts),
    evictColdSessions: () => memoryEngine.evictColdSessions(),
    // Phase 5 B3 (Item 7b3) — phoneIndex/lidIndex বাসি-এন্ট্রি ছাঁটাই।
    pruneIndexes: () => memoryEngine.pruneIndexes(),
    flushMemory: () => memoryEngine.flush(),
    getMemoryStats: () => memoryEngine.getStats(),
    // D4-3 — per-tenant ai-memory dual-read accessors.
    getTenantAiMemoryPath: (id, opts) => memoryEngine.getTenantAiMemoryPath(id, opts),
    loadTenantAiMemory: (id, opts) => memoryEngine.loadTenantAiMemory(id, opts),
    mergeLidToPhone: (lid, phone) => memoryEngine.mergeLidToPhone(lid, phone),
    scrubPoisonedMemory: () => memoryEngine.scrubPoisonedMemory()
};
