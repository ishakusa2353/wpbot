/**
 * Maya Error Reporter — U1-1 PURE PART (mask + signature + card-builder)
 * ----------------------------------------------------------------------
 * Plan: three-upgrades-plan.md §2.2 / §2.3 (U1-1) / §2.4
 * Shield: maya-v1-ultra-master-blueprint.md §1 (zero-regression)
 *
 * এই ফাইলে শুধু pure অংশ আছে — কোনো Baileys/sock/I/O নেই:
 *   mask  -> signature -> card
 * Send / dedup / rate-limit / disk-ledger আসবে U1-2-তে; সেজন্য নিচে
 * স্পষ্টভাবে চিহ্নিত SECTION গুলো রাখা হয়েছে, আর pure ফাংশনগুলো
 * export করা আছে যাতে U1-2 সেগুলো পুনঃব্যবহার করতে পারে।
 *
 * ক্রম (বাধ্যতামূলক — mask -> signature -> ledger/disk -> console -> send):
 *   1. maskText() দিয়ে সবকিছু মাস্ক করা হয় (M1-M8)
 *   2. buildSignature() মাস্ক-করা টেক্সট থেকে বানানো হয়
 *   3. buildErrorCard() শুধু মাস্ক-করা উপাদান দিয়ে কার্ড বানায়
 *
 * Never-throw চুক্তি: এই ফাইলের প্রতিটি exported ফাংশন কখনো throw করে
 * না — ভেতরে কিছু ভাঙলে নিরাপদ fallback (মাস্ক-ব্যর্থতায়
 * '[MASKING_FAILED — TEXT WITHHELD]', কখনো unmasked টেক্সট নয়) ফেরত যায়।
 *
 * M8: ইউজার-মেসেজের text রিপোর্টে কখনো যায় না — buildErrorCard()
 * কোনো message-text প্যারামিটারই নেয় না, শুধু command নাম + চ্যাট-ধরন
 * + masked chatId/sessionLabel নেয়।
 */

'use strict';

const crypto = require('crypto');
const path = require('path');

// ---------------------------------------------------------------------------
// SECTION 0 — Defensive requires (কোনোটা না থাকলেও মডিউল চলবে)
// ---------------------------------------------------------------------------

let settings = null;
try { settings = require('../settings'); } catch (_) { settings = null; }

// M1-M2 পুনঃব্যবহার: privacyFirewall.sanitizeContextForChat (lib:66-79, exported :463)
let sanitizeContextForChat = null;
try {
    const pf = require('./privacyFirewall');
    if (pf && typeof pf.sanitizeContextForChat === 'function') {
        sanitizeContextForChat = pf.sanitizeContextForChat;
    }
} catch (_) { sanitizeContextForChat = null; }

// Dhaka সময়: mayaCore.getDhakaTimeInfo() — lazy require (ভারী মডিউল + circular
// require এড়াতে); না পেলে স্থানীয় Intl ফলব্যাক (একই Asia/Dhaka টাইমজোন)।
let _dhakaTimeFn = undefined; // undefined = এখনো চেষ্টা হয়নি
function _loadDhakaTimeFn() {
    if (_dhakaTimeFn !== undefined) return _dhakaTimeFn;
    try {
        const mc = require('./mayaCore');
        _dhakaTimeFn = (mc && typeof mc.getDhakaTimeInfo === 'function')
            ? mc.getDhakaTimeInfo
            : null;
    } catch (_) { _dhakaTimeFn = null; }
    return _dhakaTimeFn;
}

// ---------------------------------------------------------------------------
// SECTION 1 — Reporter config (defensive; settings.maya.reporter ব্লক
// এখনো নেই — সেটা U1-4-এ আসবে। ব্লক না থাকলে নিচের safe ডিফল্ট চলে।)
// ---------------------------------------------------------------------------

const DEFAULT_REPORTER_CONFIG = Object.freeze({
    enabled: true,
    perSignatureCooldownMs: 900000, // 15 মিনিট
    summaryThreshold: 3,
    maxReportsPerHour: 10,
    burstMax: 3,
    burstWindowMs: 300000, // 5 মিনিট
    queueMax: 25,
    queueTtlMs: 21600000, // 6 ঘণ্টা
    ledgerMax: 50,
    ledgerRetentionDays: 7,
    maxStackFrames: 6,
    maxCardChars: 3000,
    maxReasonChars: 200,
    maxFrameChars: 120,
    sendTimeoutMs: 12000,
    includeStack: true,
    quietHoursEnabled: false,
    quietStartHour: 23,
    quietEndHour: 7,
    selfChatOnly: true
});

function getReporterConfig() {
    try {
        const block = settings && settings.maya && settings.maya.reporter;
        if (!block || typeof block !== 'object') return _applyProfileLimits({ ...DEFAULT_REPORTER_CONFIG });
        const out = { ...DEFAULT_REPORTER_CONFIG };
        for (const key of Object.keys(DEFAULT_REPORTER_CONFIG)) {
            const v = block[key];
            if (typeof v === typeof DEFAULT_REPORTER_CONFIG[key]) out[key] = v;
        }
        return _applyProfileLimits(out);
    } catch (_) {
        return _applyProfileLimits({ ...DEFAULT_REPORTER_CONFIG });
    }
}

// প্রোফাইল-ভেদে সীমা (plan §2.2): LITE 6/ঘণ্টা, ledger 25, stack 4;
// STANDARD ডিফল্ট; ULTRA 20/ঘণ্টা, ledger 100। স্পষ্ট env-override
// (ERRREP_MAX_PER_HOUR / ERRREP_LEDGER_MAX / ERRREP_MAX_STACK_FRAMES)
// থাকলে সেটাই জেতে — প্রোফাইল শুধু ডিফল্ট বদলায়। mayaProfile lazy
// require (circular-require এড়াতে) + guarded — না পেলে ডিফল্টই থাকে।
let _mayaProfile = undefined; // undefined = এখনো চেষ্টা হয়নি
function _loadMayaProfile() {
    if (_mayaProfile !== undefined) return _mayaProfile;
    try {
        const mp = require('./mayaProfile');
        _mayaProfile = (mp && typeof mp.getProfile === 'function') ? mp : null;
    } catch (_) { _mayaProfile = null; }
    return _mayaProfile;
}

function _applyProfileLimits(out) {
    try {
        const mp = _loadMayaProfile();
        if (!mp) return out;
        const prof = mp.getProfile && mp.getProfile();
        const limits = { LITE: { maxReportsPerHour: 6, ledgerMax: 25, maxStackFrames: 4 },
                         ULTRA: { maxReportsPerHour: 20, ledgerMax: 100 } }[prof && prof.profile];
        if (!limits) return out;
        if (!process.env.ERRREP_MAX_PER_HOUR && limits.maxReportsPerHour !== undefined) out.maxReportsPerHour = limits.maxReportsPerHour;
        if (!process.env.ERRREP_LEDGER_MAX && limits.ledgerMax !== undefined) out.ledgerMax = limits.ledgerMax;
        if (!process.env.ERRREP_MAX_STACK_FRAMES && limits.maxStackFrames !== undefined) out.maxStackFrames = limits.maxStackFrames;
        return out;
    } catch (_) {
        return out;
    }
}

// ---------------------------------------------------------------------------
// SECTION 2 — Masking (M1-M8). Pure-sync, I/O-free।
// ক্রম বাধ্যতামূলক: M1-M2 -> M3 -> M4 -> M5 -> M6 -> M7
// ---------------------------------------------------------------------------

const MASKING_FAILED = '[MASKING_FAILED — TEXT WITHHELD]';

// cwd একবারই ধরা হয় (load-time, sync — কোনো per-call I/O নয়)।
let CWD = '';
try { CWD = String(process.cwd() || ''); } catch (_) { CWD = ''; }

// M3 — BD ফোন: প্রথম অংশ + •••••• + শেষ ২ অঙ্ক।
// প্ল্যানের রেজেক্স (\+?880?1[3-9] + \d{6} + \d{2}) +880/880 ফর্মে ঠিক:
//   +8801XXXXXXXX -> +88018••••••98
// তবে bare "01…" ফর্মে ('88' নেই বলে) সেটি মেলে না — তাই দ্বিতীয়
// প্যাটার্ন যোগ করা হয়েছে: 01XXXXXXXXX -> 018••••••98।
const BD_PHONE_RX = /(\+?880?1[3-9])\d{6}(\d{2})/g;
const BD_PHONE_BARE_RX = /(^|[^\d+])(01[3-9])\d{6}(\d{2})/g;

function _maskBdPhones(text) {
    let out = String(text);
    BD_PHONE_RX.lastIndex = 0;
    out = out.replace(BD_PHONE_RX, '$1••••••$2');
    BD_PHONE_RX.lastIndex = 0;
    BD_PHONE_BARE_RX.lastIndex = 0;
    out = out.replace(BD_PHONE_BARE_RX, '$1$2••••••$3');
    BD_PHONE_BARE_RX.lastIndex = 0;
    return out;
}

// M4 — LID: টানা ১৫+ অঙ্ক (WhatsApp LID / লম্বা আইডি)।
const LID_RX = /\b\d{15,}\b/g;

// M5 — generic secret catch-all: key নাম রেখে মান মুছে ফেলা।
// (api_key / token / secret / password / auth / credential / private_key ...)
const GENERIC_SECRET_RX = /(api[_-]?key|secret|token|password|passwd|pwd|auth[_-]?token|access[_-]?key|private[_-]?key|client[_-]?secret|bearer|credential[s]?)\s*[:=]\s*["']?[^\s"'`;,}]{3,}/gi;

// M6 — credential-সহ URL: scheme://user[:pass]@host -> scheme://[REDACTED]@host
const CRED_URL_RX = /(https?:\/\/)(?:[^\s/@'":]+)(?::[^\s/@'"]*)?@/gi;

// M7 — বাইরের absolute পাথ -> [SERVER_PATH]; cwd-র ভেতরের পাথ relative হয়।
const ABS_PATH_RX = /(^|[\s"'(`=])((?:\/[A-Za-z0-9._~+-]+){2,})/g;
const WIN_PATH_RX = /(^|[\s"'(`=])[A-Za-z]:\\[^\s"'`]+/g;

// Firewall না থাকলে (বা throw করলে) ব্যবহারের জন্য ছোট স্থানীয় ফলব্যাক —
// মূল secret-পরিবারগুলো (M1-M2-র সবচেয়ে জরুরি অংশ) এখানেও ঢাকা থাকে।
const FALLBACK_DLP = [
    { rx: /\bAIza[0-9A-Za-z\-_]{25,45}\b/g, mask: '[REDACTED_KEY]' },
    { rx: /\bAQ\.[0-9A-Za-z\-_.]{20,90}\b/g, mask: '[REDACTED_KEY]' },
    { rx: /\bgsk_[0-9A-Za-z]{20,70}\b/g, mask: '[REDACTED_KEY]' },
    { rx: /\bsk-or-v1-[0-9a-fA-F]{24,80}\b/g, mask: '[REDACTED_KEY]' },
    { rx: /\bsk-(?:proj-)?[0-9A-Za-z\-_]{24,80}\b/g, mask: '[REDACTED_KEY]' },
    { rx: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{24,60}\b/g, mask: '[REDACTED_TOKEN]' },
    { rx: /\b\d{8,11}:[A-Za-z0-9_-]{30,45}\b/g, mask: '[REDACTED_TOKEN]' },
    { rx: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/g, mask: '[REDACTED_TOKEN]' },
    { rx: /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^\s"'`<>]+/gi, mask: '[REDACTED_DB_URI]' },
    { rx: /\b(?:GEMINI_API_KEY|GOOGLE_API_KEY|VERTEX_API_KEY|GROQ_API_KEY|OPENROUTER_API_KEY|DEEPSEEK_API_KEY|SUPABASE_SERVICE_KEY|SUPABASE_ANON_KEY|BACKUP_TG_BOT_TOKEN|MASTER_PIN)[A-Z0-9_]*\s*=\s*\S+/gi, mask: '[REDACTED_ENV]' },
    { rx: /(?:\/home\/container|\/root\/|\/var\/www|\/etc\/|C:\\Users\\[^\s\\]+)[^\s"'`<>]*/gi, mask: '[SERVER_PATH]' }
];

function _escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * BD ফোন নম্বর মাস্ক করা: প্রথম অংশ + •••••• + শেষ ২ অঙ্ক।
 * ইনপুট ফোন না হলে (বা খালি হলে) '[অজানা]' ফেরত যায় — কখনো raw নয়।
 */
function maskPhone(number) {
    try {
        const raw = String(number == null ? '' : number).trim();
        if (!raw) return '[অজানা]';
        const masked = _maskBdPhones(raw);
        if (masked !== raw) return masked;
        // +880 ছাড়া শুধু অঙ্কের নম্বর (যেমন 1869332798): প্রথম ৩ + •• + শেষ ২
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 9) {
            return raw.slice(0, 3) + '••••••' + digits.slice(-2);
        }
        return '[অজানা]';
    } catch (_) {
        return '[অজানা]';
    }
}

/**
 * chatId / JID মাস্ক করা: নম্বর-অংশ ঢাকা থাকে, ডোমেইন (@s.whatsapp.net,
 * @lid, @g.us) থাকে — কোন সেশন/চ্যাট তা বোঝা যায়, নম্বর যায় না।
 */
function maskChatId(chatId) {
    try {
        const raw = String(chatId == null ? '' : chatId).trim();
        if (!raw) return '[অজানা চ্যাট]';
        const at = raw.indexOf('@');
        const local = at >= 0 ? raw.slice(0, at) : raw;
        const domain = at >= 0 ? raw.slice(at) : '';
        if (/^\d{9,}$/.test(local)) return maskPhone(local) + domain;
        if (/^\d{15,}$/.test(local)) return '[LID]' + domain;
        return maskText(raw);
    } catch (_) {
        return '[অজানা চ্যাট]';
    }
}

/**
 * M1-M8 মাস্কিং — pure-sync, I/O-free।
 * যেকোনো ভেতরের ব্যর্থতায় '[MASKING_FAILED — TEXT WITHHELD]' ফেরত যায়,
 * কখনো unmasked টেক্সট নয়।
 */
function maskText(text) {
    try {
        if (text == null) return '';
        let out = String(text);
        if (!out) return '';

        // M1-M2 — privacyFirewall.sanitizeContextForChat পুনঃব্যবহার
        // (Gemini/Vertex/Groq/OpenRouter/OpenAI key, GitHub/Telegram token,
        // JWT, DB-URI, ENV-assignment, server-path, vault-file, PIN-hash)।
        try {
            if (sanitizeContextForChat) {
                out = sanitizeContextForChat(out);
            } else {
                for (const rule of FALLBACK_DLP) {
                    rule.rx.lastIndex = 0;
                    out = out.replace(rule.rx, rule.mask);
                    rule.rx.lastIndex = 0;
                }
            }
        } catch (_) {
            // Firewall ভাঙলেও ফলব্যাক দিয়ে ঢাকার চেষ্টা, হাল ছাড়া নয়।
            for (const rule of FALLBACK_DLP) {
                try {
                    rule.rx.lastIndex = 0;
                    out = out.replace(rule.rx, rule.mask);
                    rule.rx.lastIndex = 0;
                } catch (_) { /* পরের রুলে যাও */ }
            }
        }

        // M3 — BD ফোন (+880 ফর্ম + bare 01 ফর্ম)
        out = _maskBdPhones(out);

        // M4 — LID (টানা ১৫+ অঙ্ক)
        LID_RX.lastIndex = 0;
        out = out.replace(LID_RX, '[LID]');
        LID_RX.lastIndex = 0;

        // M5 — generic secret catch-all (key নাম রেখে মান মুছে ফেলা)
        GENERIC_SECRET_RX.lastIndex = 0;
        out = out.replace(GENERIC_SECRET_RX, (m, key) => key + '=[REDACTED]');
        GENERIC_SECRET_RX.lastIndex = 0;

        // M6 — credential-সহ URL
        CRED_URL_RX.lastIndex = 0;
        out = out.replace(CRED_URL_RX, '$1[REDACTED]@');
        CRED_URL_RX.lastIndex = 0;

        // M7 — পাথ relativize: cwd-র ভেতরের পাথ relative, বাইরের absolute
        // -> [SERVER_PATH]।
        if (CWD) {
            const cwdRx = new RegExp(_escapeRegExp(CWD) + '/', 'g');
            out = out.replace(cwdRx, '');
            const cwdBareRx = new RegExp(_escapeRegExp(CWD) + '(?![A-Za-z0-9._-])', 'g');
            out = out.replace(cwdBareRx, '.');
        }
        ABS_PATH_RX.lastIndex = 0;
        out = out.replace(ABS_PATH_RX, (m, pre) => pre + '[SERVER_PATH]');
        ABS_PATH_RX.lastIndex = 0;
        WIN_PATH_RX.lastIndex = 0;
        out = out.replace(WIN_PATH_RX, (m, pre) => pre + '[SERVER_PATH]');
        WIN_PATH_RX.lastIndex = 0;

        return out;
    } catch (_) {
        return MASKING_FAILED;
    }
}

// ---------------------------------------------------------------------------
// SECTION 3 — Signature (মাস্ক করার পরে বানানো হয়)
// ---------------------------------------------------------------------------

/**
 * মেসেজ normalize করা — একই এরর ভিন্ন line:col / variable id-তে হলেও
 * এক signature পায়: line:col নম্বর, 0x-ঠিকানা, UUID, লম্বা অঙ্ক/hex
 * মুছে ফেলা হয়; whitespace চাপা হয়; ছোট হাতের করা হয়।
 */
function normalizeMessage(message) {
    try {
        let s = String(message == null ? '' : message);
        s = s.replace(/:\d+:\d+/g, ''); // file.js:12:34
        s = s.replace(/:\d+(?!\d)/g, ''); // file.js:12
        s = s.replace(/0x[0-9a-fA-F]+/g, '#');
        s = s.replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '#');
        s = s.replace(/\b[0-9a-fA-F]{16,}\b/g, '#');
        s = s.replace(/\b\d{6,}\b/g, '#');
        s = s.replace(/\s+/g, ' ').trim().toLowerCase();
        return s.slice(0, 500);
    } catch (_) {
        return '';
    }
}

/**
 * signature = sha1(type + '|' + normalizedMessage + '|' + file + ':' + function
 *   [+ '|' + command — command থাকলে, U1-2])
 * সব ইনপুট আগে maskText() দিয়ে মাস্ক করা হয় — signature কখনো secret
 * দিয়ে বানানো হয় না। কখনো throw করে না।
 */
function buildSignature(input) {
    try {
        const o = (input && typeof input === 'object') ? input : {};
        const type = maskText(o.type || 'unknown');
        const message = normalizeMessage(maskText(o.message || o.reason || ''));
        const file = maskText(o.file || 'unknown');
        const fn = maskText(o.function || o.functionName || 'unknown');
        // U1-2 সম্প্রসারণ: command থাকলে সেটাও signature-এর অংশ — একই
        // ফাইল/ফাংশনে ভিন্ন কমান্ড ভেঙে পড়লে সেটা ভিন্ন বাগ (plan §2.4-এর
        // "ভিন্ন কমান্ড → ভিন্ন signature" কেস)। command না থাকলে আগের
        // হ্যাশ হুবহু একই থাকে (পেছনের সামঞ্জস্য)।
        const cmd = o.command ? maskText(String(o.command)) : '';
        const base = type + '|' + message + '|' + file + ':' + fn + (cmd ? '|' + cmd : '');
        return crypto.createHash('sha1').update(base, 'utf8').digest('hex');
    } catch (_) {
        try {
            return crypto.createHash('sha1').update('unknown|unknown|unknown:unknown', 'utf8').digest('hex');
        } catch (_) {
            return 'unavailable';
        }
    }
}

// ---------------------------------------------------------------------------
// SECTION 4 — Stack ছাঁটাই + backtick-নিরাপত্তা (U2-এর ওপর নির্ভর নয়)
// ---------------------------------------------------------------------------

/**
 * stack ছাঁটাই: node:internal/* ও node_modules/* ফ্রেম বাদ; প্রথম app-ফ্রেম
 * থেকে সর্বোচ্চ maxFrames (ডিফল্ট ৬); প্রতিটি ফ্রেম ≤120 অক্ষর; প্রতিটি
 * লাইন maskText() দিয়ে মাস্ক করা। ফ্রেম না পেলে খালি অ্যারে।
 */
function trimStack(stack, maxFrames) {
    try {
        const limit = Number.isFinite(Number(maxFrames)) && Number(maxFrames) > 0
            ? Math.floor(Number(maxFrames))
            : DEFAULT_REPORTER_CONFIG.maxStackFrames;
        const raw = String(stack == null ? '' : stack);
        if (!raw.trim()) return [];
        const frames = [];
        for (const line of raw.split('\n')) {
            const t = line.trim();
            if (!t) continue;
            if (!/^at\s/.test(t)) continue; // শুধু 'at ...' ফ্রেম
            if (t.includes('node:internal')) continue;
            if (t.includes('node_modules')) continue;
            let masked = maskText(t);
            if (masked === MASKING_FAILED) masked = '[STACK LINE WITHHELD]';
            if (masked.length > DEFAULT_REPORTER_CONFIG.maxFrameChars) {
                masked = masked.slice(0, DEFAULT_REPORTER_CONFIG.maxFrameChars - 1) + '…';
            }
            frames.push(masked);
            if (frames.length >= limit) break;
        }
        return frames;
    } catch (_) {
        return [];
    }
}

function countBackticks(text) {
    try {
        const m = String(text || '').match(/`/g);
        return m ? m.length : 0;
    } catch (_) {
        return 0;
    }
}

/** backtick-গোনা জোড় (balanced) আছে কি না — কার্ড পাঠানোর আগের চেক। */
function hasBalancedBackticks(text) {
    try {
        return countBackticks(text) % 2 === 0;
    } catch (_) {
        return false;
    }
}

// ---------------------------------------------------------------------------
// SECTION 5 — Card builder (buildErrorCard)
// ---------------------------------------------------------------------------

function _formatDhakaTime() {
    try {
        const fn = _loadDhakaTimeFn();
        if (fn) {
            const info = fn();
            if (info && info.formatted) return String(info.formatted);
        }
    } catch (_) { /* ফলব্যাকে যাও */ }
    try {
        const fmt = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Dhaka',
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit', hour12: true
        });
        return fmt.format(new Date()) + ' (Asia/Dhaka)';
    } catch (_) {
        try { return new Date().toISOString(); } catch (_) { return 'অজানা সময়'; }
    }
}

/**
 * buildErrorCard({type, file, command, reason, stack, sessionLabel, time})
 * -> বাংলা কার্ড-টেক্সট (≤3000 অক্ষর)।
 *  - type / file / command / sessionLabel — সব maskText() দিয়ে মাস্ক করা
 *  - সময় Asia/Dhaka (mayaCore.getDhakaTimeInfo(), ফলব্যাক Intl)
 *  - কারণ ≤200 অক্ষর; backtick মুছে ফেলা (কার্ডের fence ভাঙে না)
 *  - stack ``` code-blockে, সর্বোচ্চ ৬ ফ্রেম, প্রতিটি ≤120 অক্ষর
 *  - backtick-গোনা নিজে করা হয় (U2 formatter-এর ওপর নির্ভর নয়)
 *  - বাটন সর্বোচ্চ ২টির রেফারেন্স — plain-text হিন্ট (.dash, .heal logs),
 *    কোনো Baileys কল নয়
 * কখনো throw করে না; ভেতরে কিছু ভাঙলে সংক্ষিপ্ত নিরাপদ কার্ড ফেরত যায়।
 */
function buildErrorCard(input) {
    try {
        const o = (input && typeof input === 'object') ? input : {};
        const cfg = getReporterConfig();
        const maxChars = cfg.maxCardChars || 3000;
        const maxReason = cfg.maxReasonChars || 200;

        const type = maskText(o.type || 'error') || 'error';
        const file = maskText(o.file || 'অজানা ফাইল') || 'অজানা ফাইল';
        const command = o.command ? (maskText(String(o.command)) || '') : '';
        const sessionLabel = o.sessionLabel ? (maskText(String(o.sessionLabel)) || '') : '';
        const timeText = o.time ? maskText(String(o.time)) : _formatDhakaTime();

        let reason = maskText(o.reason || o.message || 'কারণ জানা যায়নি');
        if (reason === MASKING_FAILED) reason = 'কারণ মাস্ক করতে ব্যর্থ — বিস্তারিত গোপন রাখা হয়েছে';
        reason = reason.replace(/`/g, "'").replace(/\s+/g, ' ').trim();
        if (!reason) reason = 'কারণ জানা যায়নি';
        if (reason.length > maxReason) reason = reason.slice(0, maxReason - 1) + '…';

        const frames = cfg.includeStack === false ? [] : trimStack(o.stack || '', cfg.maxStackFrames);

        const typeLabel = {
            crash: '🚨 প্রসেস ক্র্যাশ',
            command: '⚠️ কমান্ড এরর',
            plugin: '🔌 প্লাগইন বন্ধ',
            session: '📵 সেশন সমস্যা',
            error: '❗ এরর রিপোর্ট'
        }[String(type).toLowerCase()] || '❗ এরর রিপোর্ট';

        const lines = [];
        lines.push('🚨 *Ishak Ai এরর রিপোর্ট*');
        lines.push('━━━━━━━━━━━━━━');
        lines.push('📌 ধরন: ' + typeLabel);
        lines.push('📄 ফাইল: ' + file);
        if (command) lines.push('⌨️ কমান্ড: ' + command);
        if (sessionLabel) lines.push('📱 সেশন: ' + sessionLabel);
        lines.push('🕐 সময়: ' + timeText);
        lines.push('📝 কারণ: ' + reason);
        if (frames.length > 0) {
            lines.push('🧵 স্ট্যাক:');
            lines.push('```');
            for (const f of frames) lines.push(f);
            lines.push('```');
        }
        lines.push('━━━━━━━━━━━━━━');
        // বাটন-হিন্ট (সর্বোচ্চ ২টি, plain text — কোনো Baileys কল নয়):
        lines.push('🔧 করণীয়: .dash দেখো • .heal logs দেখো');

        let card = lines.join('\n');

        // ৩০০০-অক্ষর সীমা: প্রথমে স্ট্যাক-লাইন কমানো, তারপর কারণ ছাঁটা —
        // fence-এর ভেতর কেটে backtick-ভারসাম্য ভাঙা হয় না।
        while (card.length > maxChars && frames.length > 0) {
            frames.pop();
            const rebuilt = [];
            rebuilt.push('🚨 *Ishak Ai এরর রিপোর্ট*');
            rebuilt.push('━━━━━━━━━━━━━━');
            rebuilt.push('📌 ধরন: ' + typeLabel);
            rebuilt.push('📄 ফাইল: ' + file);
            if (command) rebuilt.push('⌨️ কমান্ড: ' + command);
            if (sessionLabel) rebuilt.push('📱 সেশন: ' + sessionLabel);
            rebuilt.push('🕐 সময়: ' + timeText);
            rebuilt.push('📝 কারণ: ' + reason);
            if (frames.length > 0) {
                rebuilt.push('🧵 স্ট্যাক:');
                rebuilt.push('```');
                for (const f of frames) rebuilt.push(f);
                rebuilt.push('```');
            }
            rebuilt.push('━━━━━━━━━━━━━━');
            rebuilt.push('🔧 করণীয়: .dash দেখো • .heal logs দেখো');
            card = rebuilt.join('\n');
        }
        if (card.length > maxChars) {
            // শেষ উপায়: লাইন-সীমানায় কেটে closing-fence ফিরিয়ে আনা।
            const cut = card.slice(0, maxChars - 4);
            const lastNl = cut.lastIndexOf('\n');
            card = (lastNl > 0 ? cut.slice(0, lastNl) : cut) + '\n```';
            if (!hasBalancedBackticks(card)) card += '`';
        }
        if (!hasBalancedBackticks(card)) {
            // নিরাপত্তা-জাল: fence-জোড়া ঠিক না থাকলে স্ট্যাক-অংশ বাদ দাও।
            card = card.replace(/```[\s\S]*?```/g, '[স্ট্যাক বাদ দেওয়া হয়েছে]');
            if (!hasBalancedBackticks(card)) card = card.replace(/`/g, "'");
        }

        return card;
    } catch (_) {
        try {
            return '🚨 *Ishak Ai এরর রিপোর্ট*\n━━━━━━━━━━━━━━\n📝 কারণ: রিপোর্ট বানাতে সমস্যা হয়েছে — বিস্তারিত গোপন রাখা হয়েছে\n━━━━━━━━━━━━━━\n🔧 করণীয়: .dash দেখো • .heal logs দেখো';
        } catch (_) {
            return 'Ishak Ai এরর রিপোর্ট বানাতে সমস্যা হয়েছে।';
        }
    }
}

// ---------------------------------------------------------------------------
// SECTION 6 — Test হুক (pure অংশে কোনো state নেই — no-op-safe stub)
// ---------------------------------------------------------------------------

function resetForTests() {
    try {
        _dhakaTimeFn = undefined;
        // U1-2 state-ও শূন্য করা হয় (ledger-path override রাখা হয় — টেস্ট
        // সেটা reset-এর পরে বা আগেও সেট করতে পারে)।
        try { _resetReporterState(); } catch (_) { /* U1-2 state এখনো নেই */ }
        return true;
    } catch (_) {
        return false;
    }
}

// ---------------------------------------------------------------------------
// SECTION 7 — U1-2: report() / dedup / rate-limit / queue / disk-ledger /
//     stats / sender-injection / send-loop guard
//
// ডেলিভারি-ক্রম (প্রতিটি ধাপ try/catch-এ — report() কখনো throw করে না):
//   mask -> signature -> dedup/rate-limit -> card -> send -> ledger
// পাঠানোর চেষ্টা: sendCard -> ব্যর্থ হলে sendText -> ব্যর্থ হলে disk-queue।
// sender না থাকলে সরাসরি disk-queue (কখনো নীরবে হারায় না)।
//
// Send-loop গার্ড: re-entrancy flag (_sending) + 12s send-timeout (unref'd
// timer) + reporter-এর নিজের catch-ব্লকে কখনো report() ডাকা হয় না।
// Re-entrant report() (send-এর ভেতর থেকে ডাকা হলে) disk-queue-তে যায়,
// আবার send-এর চেষ্টা করে না।
//
// Dedup: per-signature cooldown 15 মিনিট; cooldown-চলাকালীন পুনরাবৃত্তি
// গোনা হয় (repeats); cooldown-শেষে repeats >= summaryThreshold হলে
// ঠিক 1টি summary-কার্ড যায়, তারপর repeats শূন্য হয়।
// Rate-limit (global): burst 3/5 মিনিট, ঘণ্টায় 10 কার্ড — বেশি হলে queue।
// Queue-cap 25 — সবচেয়ে পুরোনো বাদ যায়, droppedCounts-এ গোনা হয়।
// Ledger: data/maya_error_reports.json — in-memory Map primary, disk
// write-through best-effort (disk-ব্যর্থতা report থামায় না)।
// NEVER-তালিকা এখানে এনফোর্স হয় না — report() শুধু caller যা দেয় তাই
// রিপোর্ট করে; NEVER-ফিল্টার caller-দের (U1-5..U1-7) দায়িত্ব।
// `enabled` ফ্ল্যাগ (coordinator fix, U1-2): plan §2.2-এর "always-on" হলো
// প্রোফাইল-ভেদের কথা (MAYA_FEATURE_*-জাতীয় profile flag দিয়ে বন্ধ হয়
// না); কিন্তু settings.maya.reporter.enabled / ERRREP_ENABLED অপারেটরের
// স্পষ্ট opt-out — false হলে report() {ok:false, disabled:true} ফেরত দেয়
// (কার্ড/queue/ledger কিছুই নয়)। সেটিংসের ফ্ল্যাগ মিথ্যা বলবে না।
// Flush (piggyback / reconnect / heartbeat) এই ধাপে নেই — U1-6/U1-7-এ
// আসবে; queue-তে থাকা রিপোর্ট ledger-এ টিকে থাকে, হারায় না।
// ---------------------------------------------------------------------------

const fs = require('fs');

// mayaAtomicStore — tmp -> fsync -> rename + .bak (tenantManager-প্যাটার্ন)।
let _atomicStore = null;
try {
    _atomicStore = require('./mayaAtomicStore');
    if (!_atomicStore || typeof _atomicStore.atomicWriteJson !== 'function') _atomicStore = null;
} catch (_) { _atomicStore = null; }

// Captured-original console (selfHealer console-interceptor বাইপাস) —
// শুধু metadata (signature-এর প্রথম ১২ অক্ষর) লেখা হয়, কখনো মেসেজ নয়।
let _origWarn = null;
let _origError = null;
try {
    _origWarn = console.warn.bind(console);
    _origError = console.error.bind(console);
} catch (_) { _origWarn = null; _origError = null; }

const LEDGER_VERSION = 1;
const LEDGER_FILENAME = 'maya_error_reports.json';

let _senders = { sendCard: null, sendText: null };
let _sockGetter = null;
let _clockFn = null;
let _sending = false;
let _sigState = new Map(); // signature -> {count, sentCount, lastSentAt, repeats, firstSeen}
let _queue = []; // {signature, type, file, command, sessionLabel, reason, card, count, firstAt, lastAt, queuedAt, queuedReason}
let _stats = { sent: 0, queued: 0, deduped: 0, dropped: 0, summaries: 0, quietQueued: 0 };
let _ledger = null; // {version, reports, droppedCounts, updatedAt} — lazy-load
let _ledgerLoaded = false;
let _ledgerPathOverride = null;
let _hourWindow = { start: 0, count: 0 };
let _burstWindow = { start: 0, count: 0 };

/** Injectable clock — টেস্টে সময়-নির্ভর কেসের জন্য (আসল sleep নয়)। */
function _now() {
    try {
        if (typeof _clockFn === 'function') {
            const v = Number(_clockFn());
            if (Number.isFinite(v)) return v;
        }
    } catch (_) { /* আসল ঘড়িতে যাও */ }
    return Date.now();
}

function _ledgerPath() {
    if (_ledgerPathOverride) return _ledgerPathOverride;
    return path.join(__dirname, '..', 'data', LEDGER_FILENAME);
}

function _emptyLedger(nowMs) {
    return { version: LEDGER_VERSION, reports: [], droppedCounts: {}, updatedAt: nowMs };
}

/**
 * Ledger ছাঁটাই: 7-দিনের পুরোনো এন্ট্রি মোছে (retention — গোনা হয় না),
 * ledgerMax (৫০) পেরোলে সবচেয়ে পুরোনো বাদ যায় (droppedCounts-এ গোনা হয়)।
 */
function _pruneLedger(ledger, nowMs, cfg) {
    try {
        const retentionMs = (cfg.ledgerRetentionDays || 7) * 86400000;
        const cutoff = nowMs - retentionMs;
        ledger.reports = ledger.reports.filter((e) => {
            const lastAt = Number(e && e.lastAt) || 0;
            return lastAt >= cutoff;
        });
        const max = cfg.ledgerMax || 50;
        if (ledger.reports.length > max) {
            ledger.reports.sort((a, b) => (Number(a.lastAt) || 0) - (Number(b.lastAt) || 0));
            while (ledger.reports.length > max) {
                const evicted = ledger.reports.shift();
                if (evicted && evicted.signature) {
                    ledger.droppedCounts[evicted.signature] =
                        (Number(ledger.droppedCounts[evicted.signature]) || 0) + 1;
                    _stats.dropped += 1;
                }
            }
        }
    } catch (_) { /* ছাঁটাই ব্যর্থ হলেও ledger ব্যবহারযোগ্য থাকে */ }
    return ledger;
}

/**
 * Ledger লোড (lazy, একবার): corrupt মূল ফাইল হলে mayaAtomicStore.readJson
 * .bak থেকে ফেরত দেয়; .bak-ও fail হলে খালি ledger — purge নয়।
 */
function _loadLedger() {
    if (_ledgerLoaded) return _ledger;
    _ledgerLoaded = true;
    const nowMs = _now();
    const cfg = getReporterConfig();
    let data = null;
    try {
        const target = _ledgerPath();
        if (_atomicStore && typeof _atomicStore.readJson === 'function') {
            data = _atomicStore.readJson(target, null);
        } else {
            try {
                data = JSON.parse(fs.readFileSync(target, 'utf8'));
            } catch (_) {
                try {
                    data = JSON.parse(fs.readFileSync(target + '.bak', 'utf8'));
                } catch (_) { data = null; }
            }
        }
    } catch (_) { data = null; }
    if (!data || typeof data !== 'object' || !Array.isArray(data.reports)) {
        _ledger = _emptyLedger(nowMs);
    } else {
        _ledger = {
            version: LEDGER_VERSION,
            reports: data.reports.filter((e) => e && typeof e === 'object' && typeof e.signature === 'string'),
            droppedCounts: (data.droppedCounts && typeof data.droppedCounts === 'object')
                ? data.droppedCounts
                : {},
            updatedAt: Number(data.updatedAt) || nowMs
        };
    }
    _pruneLedger(_ledger, nowMs, cfg);
    return _ledger;
}

function _ensureLedger() {
    return _loadLedger();
}

/** Disk write-through, best-effort — ব্যর্থ হলে false, কখনো throw নয়। */
function _persistLedger() {
    try {
        if (!_ledger) return false;
        const cfg = getReporterConfig();
        const nowMs = _now();
        _ledger.updatedAt = nowMs;
        _pruneLedger(_ledger, nowMs, cfg);
        const target = _ledgerPath();
        if (_atomicStore) {
            return _atomicStore.atomicWriteJson(target, _ledger, { envelope: false }) === true;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(_ledger, null, 2), 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * Ledger-এ delivery-state লেখা: একই signature-এর এন্ট্রি থাকলে count /
 * lastAt / reason আপডেট হয়; না থাকলে নতুন এন্ট্রি। 'deduped' আগের
 * delivery-status ('sent'/'queued') মুছে ফেলে না — dedup মানে নতুন
 * ডেলিভারি হয়নি।
 */
function _recordLedger(fields, status, nowMs, cfg) {
    try {
        _ensureLedger();
        const sig = fields.signature;
        let entry = _ledger.reports.find((e) => e.signature === sig);
        if (!entry) {
            entry = {
                signature: sig,
                type: fields.type || 'error',
                file: fields.file || '',
                command: fields.command || '',
                sessionLabel: fields.sessionLabel || '',
                reason: String(fields.reason || '').slice(0, 200),
                status,
                count: 0,
                firstAt: nowMs,
                lastAt: nowMs
            };
            _ledger.reports.push(entry);
        }
        entry.count = Number(fields.count) || entry.count + 1;
        entry.lastAt = nowMs;
        entry.reason = String(fields.reason || entry.reason || '').slice(0, 200);
        if (status !== 'deduped') entry.status = status;
        _persistLedger();
    } catch (_) { /* ledger-ব্যর্থতা report থামায় না */ }
}

/** Queue-তে রাখা — cap (২৫) পেরোলে সবচেয়ে পুরোনো বাদ, গোনা হয়। */
function _enqueue(entry, cfg) {
    try {
        const max = cfg.queueMax || 25;
        let evicted = null;
        while (_queue.length >= max) {
            const old = _queue.shift();
            if (old && old.signature) {
                evicted = old.signature;
                _ensureLedger();
                _ledger.droppedCounts[old.signature] =
                    (Number(_ledger.droppedCounts[old.signature]) || 0) + 1;
                _stats.dropped += 1;
            }
        }
        _queue.push(entry);
        _stats.queued += 1;
        return evicted;
    } catch (_) {
        return null;
    }
}

/** TTL-পেরোনো queue-এন্ট্রি ছাঁটা (গোনা হয় — নীরবে হারায় না)। */
function _pruneStaleQueue(nowMs, cfg) {
    try {
        const ttl = cfg.queueTtlMs || 21600000;
        const cutoff = nowMs - ttl;
        const kept = [];
        for (const e of _queue) {
            if ((Number(e.queuedAt) || 0) >= cutoff) {
                kept.push(e);
            } else if (e && e.signature) {
                _ensureLedger();
                _ledger.droppedCounts[e.signature] =
                    (Number(_ledger.droppedCounts[e.signature]) || 0) + 1;
                _stats.dropped += 1;
            }
        }
        _queue = kept;
    } catch (_) { /* ছাঁটাই ব্যর্থ হলেও queue ব্যবহারযোগ্য থাকে */ }
}

/** 12s send-timeout — unref'd timer, যাতে প্রসেস আটকে না থাকে। */
function _withTimeout(promise, ms) {
    const timeoutMs = Number.isFinite(Number(ms)) && Number(ms) > 0 ? Number(ms) : 12000;
    let timer = null;
    const timeoutP = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('send timeout (' + timeoutMs + 'ms)')), timeoutMs);
        if (timer && typeof timer.unref === 'function') {
            try { timer.unref(); } catch (_) { /* unref না থাকলে চলবে */ }
        }
    });
    return Promise.race([Promise.resolve(promise), timeoutP]).then(
        (v) => { try { clearTimeout(timer); } catch (_) { /* ignore */ } return v; },
        (e) => { try { clearTimeout(timer); } catch (_) { /* ignore */ } throw e; }
    );
}

/** U1-2 in-memory state শূন্য করা (ledger-path override রাখা হয়)। */
function _resetReporterState() {
    _senders = { sendCard: null, sendText: null };
    _sockGetter = null;
    _clockFn = null;
    _sending = false;
    _sigState = new Map();
    _queue = [];
    _stats = { sent: 0, queued: 0, deduped: 0, dropped: 0, summaries: 0, quietQueued: 0 };
    _ledger = null;
    _ledgerLoaded = false;
    _hourWindow = { start: 0, count: 0 };
    _burstWindow = { start: 0, count: 0 };
}

/**
 * report({type, message, file, function, command, stack, sessionLabel, context})
 * -> Promise<{ok, sent|queued|deduped|dropped, signature, ...}>
 *
 * ক্রম: mask -> signature -> dedup/rate-limit -> card -> send -> ledger।
 * কখনো throw করে না। sender না থাকলে disk-queue-তে যায় ({ok:true,
 * queued:true})। দুটো send-ই ব্যর্থ হলে {ok:false, queued:true}।
 */
// ── D7-1 (§7, Q21) — quiet-hours enforcement helpers ────────────────
// DEFAULT OFF (Prime-approved Q21); option surfaces in .settings later.
// Window is Dhaka local time (23–7 default). P0 bypass — type 'crash' /
// 'critical' / 'security', or a 401 mention in the message — is NEVER
// muted. Non-P0 inside the window is QUEUED (queuedReason 'quiet-hours',
// counted in _stats.quietQueued), never dropped; flushQueue() sends it
// later. _now() honours the test-injected clock (_clockFn).
function _dhakaHour(nowMs) {
    try {
        const d = new Date(Number(nowMs) + 6 * 60 * 60 * 1000);
        return d.getUTCHours();
    } catch { return -1; }
}
function _isQuietHours(cfg, nowMs) {
    try {
        if (!cfg || !cfg.quietHoursEnabled) return false;
        const start = Number(cfg.quietStartHour);
        const end = Number(cfg.quietEndHour);
        if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
        const h = _dhakaHour(nowMs);
        if (h < 0 || h > 23) return false;
        if (start === end) return false;
        if (start < end) return h >= start && h < end;
        return h >= start || h < end; // overnight window (23 -> 7)
    } catch { return false; }
}
function _isQuietBypass(type, maskedMessage) {
    const t = String(type || '').toLowerCase();
    if (t === 'crash' || t === 'critical' || t === 'security') return true;
    return /\b401\b/.test(String(maskedMessage || ''));
}


async function report(input) {
    let signature = null;
    try {
        const cfg = getReporterConfig();
        const o = (input && typeof input === 'object') ? input : {};
        const type = String(o.type || 'error');
        const maskedMessage = maskText(o.message || o.reason || '');
        const maskedFile = maskText(o.file || 'অজানা ফাইল') || 'অজানা ফাইল';
        const maskedFn = maskText(o.function || o.functionName || '');
        const maskedCommand = o.command ? (maskText(String(o.command)) || '') : '';
        const maskedSession = o.sessionLabel ? (maskText(String(o.sessionLabel)) || '') : '';
        const maskedContext = o.context ? (maskText(String(o.context)) || '') : '';
        signature = buildSignature({ type, message: maskedMessage, file: maskedFile, function: maskedFn, command: maskedCommand });
        // Coordinator fix (U1-2): enabled === false হলে এখানেই থামা — state /
        // ledger / queue ছোঁয়া হয় না, কোনো কার্ড যায় না।
        if (cfg.enabled === false) {
            return { ok: false, disabled: true, signature };
        }
        const nowMs = _now();
        _ensureLedger();
        _pruneStaleQueue(nowMs, cfg);

        let st = _sigState.get(signature);
        if (!st) {
            st = { count: 0, sentCount: 0, lastSentAt: 0, repeats: 0, firstSeen: nowMs };
            _sigState.set(signature, st);
        }
        st.count += 1;

        const ledgerFields = {
            signature, type, file: maskedFile, command: maskedCommand,
            sessionLabel: maskedSession, reason: maskedMessage, count: st.count
        };
        const cardInput = {
            type, file: maskedFile, command: maskedCommand,
            reason: maskedMessage, stack: o.stack || '', sessionLabel: maskedSession
        };

        // 1. Re-entrancy গার্ড — send-এর ভেতর থেকে report() ডাকলে আবার
        //    send-এর চেষ্টা নয়, disk-queue-তে যায় (send-loop বন্ধ)।
        if (_sending) {
            const card = buildErrorCard(cardInput);
            const evicted = _enqueue({
                signature, type, file: maskedFile, command: maskedCommand,
                sessionLabel: maskedSession, reason: maskedMessage, context: maskedContext,
                card, count: st.count, firstAt: st.firstSeen, lastAt: nowMs,
                queuedAt: nowMs, queuedReason: 'reentrant'
            }, cfg);
            _recordLedger(ledgerFields, 'queued', nowMs, cfg);
            return { ok: true, queued: true, reentrant: true, signature, ...(evicted ? { droppedOldest: evicted } : {}) };
        }

        // 2. Dedup — per-signature cooldown-এর ভেতরে হলে কার্ড নয়।
        const inCooldown = st.lastSentAt > 0 && (nowMs - st.lastSentAt) < cfg.perSignatureCooldownMs;
        if (inCooldown) {
            st.repeats += 1;
            _stats.deduped += 1;
            _recordLedger(ledgerFields, 'deduped', nowMs, cfg);
            return { ok: true, deduped: true, signature };
        }

        // 3. Summary — cooldown-শেষে পুনরাবৃত্তি >= threshold হলে ঠিক 1টি
        //    summary-কার্ড (repeats শূন্য হয়, তাই দ্বিতীয় summary নয়)।
        const isSummary = st.repeats >= (cfg.summaryThreshold || 3);

        // 4. Rate-limit (global) — burst / hourly বেশি হলে queue, drop নয়।
        if (nowMs - _burstWindow.start >= cfg.burstWindowMs) _burstWindow = { start: nowMs, count: 0 };
        if (nowMs - _hourWindow.start >= 3600000) _hourWindow = { start: nowMs, count: 0 };
        let queuedReason = null;
        if (_burstWindow.count >= cfg.burstMax) queuedReason = 'burst';
        else if (_hourWindow.count >= cfg.maxReportsPerHour) queuedReason = 'hourly-cap';
        if (queuedReason) {
            const card = buildErrorCard(cardInput);
            const evicted = _enqueue({
                signature, type, file: maskedFile, command: maskedCommand,
                sessionLabel: maskedSession, reason: maskedMessage, context: maskedContext,
                card, count: st.count, firstAt: st.firstSeen, lastAt: nowMs,
                queuedAt: nowMs, queuedReason
            }, cfg);
            _recordLedger(ledgerFields, 'queued', nowMs, cfg);
            return { ok: true, queued: true, queuedReason, signature, ...(evicted ? { droppedOldest: evicted } : {}) };
        }

        // 4b. D7-1 (§7, Q21) — quiet-hours: non-P0 inside the window is
        //     queued, never sent now, never dropped (P0 bypasses).
        if (_isQuietHours(cfg, nowMs) && !_isQuietBypass(type, maskedMessage)) {
            const card = buildErrorCard(cardInput);
            const evicted = _enqueue({
                signature, type, file: maskedFile, command: maskedCommand,
                sessionLabel: maskedSession, reason: maskedMessage, context: maskedContext,
                card, count: st.count, firstAt: st.firstSeen, lastAt: nowMs,
                queuedAt: nowMs, queuedReason: 'quiet-hours'
            }, cfg);
            _stats.quietQueued += 1;
            _recordLedger(ledgerFields, 'queued', nowMs, cfg);
            return { ok: true, queued: true, queuedReason: 'quiet-hours', signature, ...(evicted ? { droppedOldest: evicted } : {}) };
        }


        // 5. Sender নেই — সরাসরি disk-queue (কখনো throw নয়)।
        if (!_senders.sendCard && !_senders.sendText) {
            const card = buildErrorCard(cardInput);
            const evicted = _enqueue({
                signature, type, file: maskedFile, command: maskedCommand,
                sessionLabel: maskedSession, reason: maskedMessage, context: maskedContext,
                card, count: st.count, firstAt: st.firstSeen, lastAt: nowMs,
                queuedAt: nowMs, queuedReason: 'no-sender'
            }, cfg);
            _recordLedger(ledgerFields, 'queued', nowMs, cfg);
            return { ok: true, queued: true, queuedReason: 'no-sender', signature, ...(evicted ? { droppedOldest: evicted } : {}) };
        }

        // 6. Card -> send: sendCard, ব্যর্থ হলে sendText, 12s timeout-সহ।
        let reasonForCard = maskedMessage;
        if (isSummary) {
            reasonForCard = 'সারাংশ: একই এরর মোট ' + st.count + ' বার (শেষে ' + st.repeats +
                ' বার পুনরাবৃত্তি) — ' + maskedMessage;
        }
        const card = buildErrorCard({ ...cardInput, reason: reasonForCard });
        const meta = {
            signature, type, file: maskedFile, command: maskedCommand,
            sessionLabel: maskedSession, summary: isSummary
        };
        // Piggyback-সীমা (U1-6 (a)): send শুরুর আগের queue-দৈর্ঘ্য —
        // send-চলাকালীন reentrant-ভাবে queue-তে আসা এন্ট্রি এই চক্রে
        // flush হবে না (U1-2 চুক্তি (6b))।
        const _queueLenAtSendStart = _queue.length;
        _sending = true;
        let sentVia = null;
        try {
            if (_senders.sendCard) {
                await _withTimeout(_senders.sendCard(card, meta), cfg.sendTimeoutMs);
                sentVia = 'card';
            } else {
                throw new Error('no sendCard sender');
            }
        } catch (_) {
            try {
                if (_senders.sendText) {
                    await _withTimeout(_senders.sendText(card, meta), cfg.sendTimeoutMs);
                    sentVia = 'text';
                } else {
                    throw new Error('no sendText sender');
                }
            } catch (_) {
                sentVia = null;
            }
        } finally {
            _sending = false;
        }

        if (sentVia) {
            st.lastSentAt = nowMs;
            st.sentCount += 1;
            st.repeats = 0;
            _burstWindow.count += 1;
            _hourWindow.count += 1;
            _stats.sent += 1;
            if (isSummary) _stats.summaries += 1;
            _recordLedger(ledgerFields, 'sent', nowMs, cfg);
            // U1-6 (a) piggyback — সফল send-এর পর queue-তে থাকা পুরোনো
            // কার্ড best-effort flush (একবার, guarded, fire-and-forget;
            // flushQueue() কখনো report() ডাকে না — recursion নেই)।
            // সীমা = send শুরুর আগের queue-দৈর্ঘ্য (reentrant-এন্ট্রি নয়)।
            try {
                const _f = flushQueue(_queueLenAtSendStart);
                if (_f && typeof _f.catch === 'function') _f.catch(() => {});
            } catch (_) { /* flush-ব্যর্থতা report থামায় না */ }
            return { ok: true, sent: true, via: sentVia, summary: isSummary, signature };
        }

        // 7. দুটো send-ই ব্যর্থ — disk-queue (নীরবে হারায় না)।
        const evicted = _enqueue({
            signature, type, file: maskedFile, command: maskedCommand,
            sessionLabel: maskedSession, reason: maskedMessage, context: maskedContext,
            card, count: st.count, firstAt: st.firstSeen, lastAt: nowMs,
            queuedAt: nowMs, queuedReason: 'send-failed'
        }, cfg);
        _recordLedger(ledgerFields, 'queued', nowMs, cfg);
        try {
            if (_origWarn) _origWarn('[mayaErrorReporter] send ব্যর্থ — disk-queue-তে রাখা হয়েছে:', String(signature).slice(0, 12));
        } catch (_) { /* লগ-ব্যর্থতা report থামায় না */ }
        return { ok: false, queued: true, queuedReason: 'send-failed', signature, ...(evicted ? { droppedOldest: evicted } : {}) };
    } catch (e) {
        // Never-throw চুক্তি — এই catch-ব্লকে কখনো report() ডাকা হয় না
        // (send-loop গার্ড); শুধু metadata লগ হয়।
        try { _sending = false; } catch (_) { /* ignore */ }
        try {
            if (_origError) _origError('[mayaErrorReporter] report() ভেতরে ভাঙল:', e && e.message ? String(e.message).slice(0, 120) : 'unknown');
        } catch (_) { /* ignore */ }
        return { ok: false, signature };
    }
}

/**
 * flushQueue(maxEntries) — U1-6 (b/a): disk-queue-তে থাকা রিপোর্ট-কার্ড পাঠানো।
 * -> Promise<{ok, flushed, stillQueued, dropped, ...}>
 *
 * পাঠায় senders দিয়ে সরাসরি (sendCard -> ব্যর্থ হলে sendText) —
 * কখনো report() ডাকে না (recursion নেই, R1)। burst/hourly cap মানে
 * (cap-এ পৌঁছালে থামে, বাকি queue-তেই থাকে — drop নয়)। sender না
 * থাকলে / sender throw করলে বাকি সব queue-তে থাকে। কখনো throw নয়।
 * সফল flush-এ sig-state-এর lastSentAt আপডেট হয় (পরে একই এররের
 * dedup ঠিক থাকে) + ledger-এ 'sent' লেখা হয়। TTL-পেরোনো এন্ট্রি
 * ছাঁটাইয়ে বাদ পড়লে `dropped`-এ গোনা হয় (নীরবে হারায় না)।
 * maxEntries (ঐচ্ছিক, শুধু piggyback-এ): এই কলে সর্বোচ্চ কতটি এন্ট্রি
 * পাঠানো হবে — report() তার send শুরুর আগের queue-দৈর্ঘ্য দেয়, যাতে
 * send-চলাকালীন reentrant-ভাবে queue-তে আসা এন্ট্রি ওই চক্রে না যায়
 * (U1-2 চুক্তি (6b): ভেতরের report আবার send করে না — সেটি পরের
 * report-চেষ্টা / reconnect-flush-এ যাবে)। না দিলে সব পাঠানো হয়।
 */
async function flushQueue(maxEntries) {
    try {
        const cfg = getReporterConfig();
        const droppedBefore = _stats.dropped;
        if (cfg.enabled === false) {
            return { ok: false, disabled: true, flushed: 0, stillQueued: _queue.length, dropped: 0 };
        }
        const nowMs = _now();
        _ensureLedger();
        _pruneStaleQueue(nowMs, cfg);
        const dropped = _stats.dropped - droppedBefore;
        if (_queue.length === 0) {
            return { ok: true, flushed: 0, stillQueued: 0, dropped };
        }
        if (!_senders.sendCard && !_senders.sendText) {
            return { ok: true, flushed: 0, stillQueued: _queue.length, dropped };
        }
        // Re-entrancy: report()-এর send চললে flush নয় (queue-তেই থাকে)।
        if (_sending) {
            return { ok: true, flushed: 0, stillQueued: _queue.length, dropped, busy: true };
        }
        if (nowMs - _burstWindow.start >= cfg.burstWindowMs) _burstWindow = { start: nowMs, count: 0 };
        if (nowMs - _hourWindow.start >= 3600000) _hourWindow = { start: nowMs, count: 0 };

        // Piggyback-সীমা: শুধু এই কল শুরুর আগে queue-তে থাকা এন্ট্রি
        // (FIFO-ক্রমে প্রথম Nটি) — send-চলাকালীন আসা নতুন এন্ট্রি নয়।
        const limit = Number.isFinite(Number(maxEntries)) && Number(maxEntries) >= 0
            ? Math.floor(Number(maxEntries)) : Infinity;
        let flushed = 0;
        _sending = true;
        try {
            while (_queue.length > 0 && flushed < limit) {
                if (_burstWindow.count >= cfg.burstMax) break;
                if (_hourWindow.count >= cfg.maxReportsPerHour) break;
                const entry = _queue[0];
                const meta = {
                    signature: entry.signature, type: entry.type, file: entry.file,
                    command: entry.command, sessionLabel: entry.sessionLabel, flushed: true
                };
                let sentVia = null;
                try {
                    if (_senders.sendCard) {
                        await _withTimeout(_senders.sendCard(entry.card, meta), cfg.sendTimeoutMs);
                        sentVia = 'card';
                    } else {
                        throw new Error('no sendCard sender');
                    }
                } catch (_) {
                    try {
                        if (_senders.sendText) {
                            await _withTimeout(_senders.sendText(entry.card, meta), cfg.sendTimeoutMs);
                            sentVia = 'text';
                        } else {
                            throw new Error('no sendText sender');
                        }
                    } catch (_) {
                        sentVia = null;
                    }
                }
                if (!sentVia) break; // sender ভাঙা — বাকি queue-তে থাকে
                _queue.shift();
                flushed += 1;
                _burstWindow.count += 1;
                _hourWindow.count += 1;
                _stats.sent += 1;
                const st = _sigState.get(entry.signature);
                if (st) { st.lastSentAt = nowMs; st.sentCount += 1; st.repeats = 0; }
                _recordLedger({
                    signature: entry.signature, type: entry.type, file: entry.file,
                    command: entry.command, sessionLabel: entry.sessionLabel,
                    reason: entry.reason, count: entry.count
                }, 'sent', nowMs, cfg);
            }
        } finally {
            _sending = false;
        }
        return { ok: true, flushed, stillQueued: _queue.length, dropped };
    } catch (_) {
        try { _sending = false; } catch (_) { /* ignore */ }
        return { ok: false, flushed: 0, stillQueued: _queue.length, dropped: 0 };
    }
}

/**
 * getReporterStats() — counts: sent/queued/deduped/dropped (+ summaries),
 * queue-দৈর্ঘ্য, ledger-এন্ট্রি, droppedCounts, per-signature state।
 * (কখনো throw করে না; ভাঙলে শূন্য-পরিসংখ্যান ফেরত যায়।)
 */
function getReporterStats() {
    try {
        _ensureLedger();
        const signatures = {};
        for (const [sig, st] of _sigState) {
            signatures[sig] = {
                count: st.count, sentCount: st.sentCount,
                lastSentAt: st.lastSentAt, repeats: st.repeats
            };
        }
        return {
            sent: _stats.sent,
            queued: _stats.queued,
            deduped: _stats.deduped,
            dropped: _stats.dropped,
            summaries: _stats.summaries,
            quietQueued: _stats.quietQueued,
            queueLength: _queue.length,
            ledgerEntries: _ledger ? _ledger.reports.length : 0,
            droppedCounts: _ledger ? { ..._ledger.droppedCounts } : {},
            signatures,
            ledgerPath: _ledgerPath(),
            hasSenders: Boolean(_senders.sendCard || _senders.sendText)
        };
    } catch (_) {
        return {
            sent: 0, queued: 0, deduped: 0, dropped: 0, summaries: 0, quietQueued: 0,
            queueLength: 0, ledgerEntries: 0, droppedCounts: {}, signatures: {},
            ledgerPath: '', hasSenders: false
        };
    }
}

/**
 * setSenders({sendCard, sendText}) — U1-5..U1-7-এর wiring-এর জন্য injection।
 * sendCard(card, meta) / sendText(card, meta) — sync বা async দুটোই চলে।
 */
function setSenders(senders) {
    try {
        const s = (senders && typeof senders === 'object') ? senders : {};
        _senders.sendCard = typeof s.sendCard === 'function' ? s.sendCard : null;
        _senders.sendText = typeof s.sendText === 'function' ? s.sendText : null;
        return true;
    } catch (_) {
        return false;
    }
}

/** setSockGetter(fn) — পরে transport (sock) পাওয়ার হুক (U1-5..U1-7)। */
function setSockGetter(fn) {
    try {
        _sockGetter = typeof fn === 'function' ? fn : null;
        return true;
    } catch (_) {
        return false;
    }
}

/** getSock() — setSockGetter-এ দেওয়া fn থেকে sock নেওয়া (ব্যর্থ হলে null)। */
function getSock() {
    try {
        return typeof _sockGetter === 'function' ? _sockGetter() : null;
    } catch (_) {
        return null;
    }
}

/**
 * onBoundaryFailure({name, count, lastError}) — W10 listener-হুক
 * (mayaErrorBoundary.setFailureListener-এ বসবে, U1-3)।
 * count===3 (auto-disable) হলেই 1টি plugin-রিপোর্ট যায়; বাকি count
 * উপেক্ষা করা হয়। dedup-এর কারণে একই প্লাগইনে 1টির বেশি কার্ড যায় না।
 */
function onBoundaryFailure(failure) {
    try {
        const f = (failure && typeof failure === 'object') ? failure : {};
        const count = Number(f.count);
        if (count !== 3) {
            return Promise.resolve({ ok: true, ignored: true, count: Number.isFinite(count) ? count : null });
        }
        const name = maskText(f.name || f.pluginName || 'unknown-plugin') || 'unknown-plugin';
        let lastErr = '';
        try {
            if (f.lastError instanceof Error) lastErr = f.lastError.message || '';
            else if (typeof f.lastError === 'string') lastErr = f.lastError;
            else if (f.lastError && typeof f.lastError === 'object') lastErr = String(f.lastError.message || '');
        } catch (_) { lastErr = ''; }
        lastErr = maskText(lastErr);
        const message = 'প্লাগইন auto-disable হয়েছে (৩ বার ব্যর্থ): ' + name +
            (lastErr ? ' — ' + lastErr : '');
        return report({
            type: 'plugin', message, file: 'lib/mayaErrorBoundary.js',
            function: 'recordFailure', command: '', sessionLabel: '', context: 'plugin-auto-disable'
        });
    } catch (_) {
        return Promise.resolve({ ok: false });
    }
}

// --- Test হুক (শুধু টেস্টে) -----------------------------------------------

/** Injectable clock — fn() -> ms epoch; null দিলে আসল ঘড়ি। */
function setClockForTests(fn) {
    try {
        _clockFn = typeof fn === 'function' ? fn : null;
        return true;
    } catch (_) {
        return false;
    }
}

/** Ledger-ফাইলের পাথ override (টেস্টে os.tmpdir()-এর ভেতরে)। */
function setLedgerPathForTests(p) {
    try {
        _ledgerPathOverride = p ? String(p) : null;
        _ledgerLoaded = false;
        _ledger = null;
        return true;
    } catch (_) {
        return false;
    }
}

function getLedgerPath() {
    try {
        return _ledgerPath();
    } catch (_) {
        return '';
    }
}

/** Queue-এর কপি (টেস্ট-যাচাইয়ের জন্য)। */
function getQueueForTests() {
    try {
        return _queue.map((e) => ({ ...e }));
    } catch (_) {
        return [];
    }
}

/** Ledger-এর গভীর কপি (টেস্ট-যাচাইয়ের জন্য)। */
function getLedgerForTests() {
    try {
        _ensureLedger();
        return JSON.parse(JSON.stringify(_ledger));
    } catch (_) {
        return null;
    }
}

// ---------------------------------------------------------------------------
// U1-3 (W10) — boundary-listener সংযোগ: mayaErrorBoundary-র
// setFailureListener-এ onBoundaryFailure বসানো (idempotent, guarded)।
// মডিউল লোডের সময় একবার auto-connect চলে (try/catch-এ — boundary না
// থাকলে reporter থামে না); U1-5/U1-6-এর W11-wiring চাইলে আবার ডাকতে
// পারে, দ্বিতীয়বার কিছু বদলায় না।
// ---------------------------------------------------------------------------
let _boundaryConnected = false;

function connectBoundaryListener() {
    try {
        if (_boundaryConnected) return true;
        const boundary = require('./mayaErrorBoundary');
        if (!boundary || typeof boundary.setFailureListener !== 'function') return false;
        if (boundary.setFailureListener(onBoundaryFailure) !== true) return false;
        _boundaryConnected = true;
        return true;
    } catch (_) {
        return false;
    }
}

try { connectBoundaryListener(); } catch (_) { /* boundary ছাড়াও reporter চলে */ }

module.exports = {
    // Config
    DEFAULT_REPORTER_CONFIG,
    getReporterConfig,
    // Masking (M1-M8)
    MASKING_FAILED,
    maskText,
    maskPhone,
    maskChatId,
    // Signature
    normalizeMessage,
    buildSignature,
    // Card + test hook
    trimStack,
    countBackticks,
    hasBalancedBackticks,
    buildErrorCard,
    // U1-2 — report / dedup / rate-limit / queue / ledger / stats / wiring
    LEDGER_FILENAME,
    report,
    // U1-6 — queued কার্ড পাঠানো (reconnect-flush + piggyback)
    flushQueue,
    getReporterStats,
    setSenders,
    setSockGetter,
    getSock,
    onBoundaryFailure,
    connectBoundaryListener,
    setClockForTests,
    setLedgerPathForTests,
    getLedgerPath,
    getQueueForTests,
    getLedgerForTests,
    // Test hook
    resetForTests
};
