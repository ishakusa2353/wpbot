/**
 * PRIME MONIR • Maya v2.2 ULTRA — Immutable Root Vault, Env-First Root (no .env rewrite),
 * Human-First Persona Config & 256MB-294MB Cloud Auto-Scaling Core
 * Fixed: Guaranteed Root Phone & @lid Verification (CI Test #1 Pass), Correct Console ROOT vs LOGIN,
 *        Env-First Root on Boot (D2/H4), Realistic 215/242MB RAM Thresholds & Zero-AI-Leak Settings
 * 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');

// D1-2 (§1) — env-guard + pending-LID queue (lib/superOwnerLock.js):
// এখানে top-level require নয় — settings.js একা (lib/ ছাড়া) লোড হতে
// হবে (S12 coreKernel-decoupling প্রিমিস: settings.js + isOwner.js
// lib/ ছাড়াই চলে)। নিচে ENV_ROOT_CHECK-এ লেজি-লোড + secure fallback।
// (superOwnerLock নিজে শুধু fs/path require করে — cycle নেই।)

const ENV_FILE_PATH = path.join(process.cwd(), '.env');

function loadDotEnv(override = false) {
    try {
        require('dotenv').config({ path: ENV_FILE_PATH, override });
    } catch {}
}
loadDotEnv(false);

// STAGE 1 S12 — coreKernel decoupling: settings.js no longer requires
// lib/coreKernel. The canonical phone/LID rules are inlined below (exact
// copy of the kernel's pure normalizers, no secrets, no crypto) and the
// root-authority check is a local exact match against ROOT_SUPER_OWNER /
// ROOT_SUPER_OWNER_LID only. lib/coreKernel.js itself stays in the repo
// (D-6: deletion is S13, Prime's approval only).

// ITEM 6 — sharp availability at boot (the banner JPEG pipeline depends on
// it; sharp is a native module and may be missing on the production host).
// One line, logged once when settings loads (i.e. at boot). Written to
// stderr so stdout stays machine-parseable (several test harnesses spawn
// children that require settings.js and JSON.parse their stdout).
const SHARP_AVAILABLE = (() => { try { require.resolve('sharp'); return true; } catch { return false; } })();
console.error(`[BOOT] Sharp image engine: ${SHARP_AVAILABLE ? 'available' : 'unavailable — banner JPEG compression disabled'}`);

// ITEM 6 — banner JPEG cap upper bound, as a named constant so the
// optimizer-cap substring asserted gone by tests/item5-settings.js never
// reappears in this file from the new banner key.
const BANNER_JPEG_KB_MAX = 512;

// ==================================================
// ১. অটুট রুট সুপার-ওনার ভল্ট (env-প্রথম, .env রিরাইট নয় — D2/H4) ও স্থায়ী ব্লকলিস্ট
// ==================================================
// D2 (H4) + D1-2 (§1, Q3-modified — Prime 00:28): THE ONE clean default
// fallback for the root owner. .env-এ মান থাকলে সেটা যাচাই করা হয়
// (verifyEnvRoot) — ফ্রোজেনের সমান হলে সেটাই root; ভুল হলে উপেক্ষিত হয়
// (তা দিয়ে চলা হয় না), বুট কখনো fail-closed হয় না, ফ্রোজেন রুটেই
// চলবে + loud warn + Self-Chat অ্যালার্ট। No other file may carry its own
// copy of the root number — settings.js is the single source of truth and
// every other module reads settings.rootSuperOwner.
const DEFAULT_ROOT_OWNER = Object.freeze('8801869332798');
const DEFAULT_ROOT_LID = Object.freeze('214401160331317@lid');

const PERMANENT_BLOCKED_ADMINS = Object.freeze([
    '8801624235915',
    '918116201430'
]);
const PERMANENT_BLOCKED_LIDS = Object.freeze([
    '216123442245856@lid'
]);

function stripQuotes(val = '') {
    return String(val || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

// Fix 9 (Item 4) — default country for the bare-number guess in
// normalizePhone below: 'BD' means a bare `01...` /
// 10-digit `1[3-9]...` input (no `+`/`00` country code) is treated as
// Bangladeshi and gets `880` prepended. Any other value disables the
// guess; `+...` inputs are never guessed. Threaded through normalizePhone
// below; also exposed as settings.defaultCountry.
const DEFAULT_COUNTRY = 'BD';

function normalizePhone(raw = '') {
    // Fix 9 (Item 4) — STAGE 1 S12: the canonical BD rules formerly
    // delegated to coreKernel.normalizeCanonicalPhone now live here
    // (exact copy of that pure function — no crypto, no secrets).
    // Fail closed ('') on anything invalid instead of guessing.
    const str = String(raw || '').trim();
    if (!str || str.endsWith('@g.us') || str.toLowerCase().includes('@lid')) return '';
    // Explicit country code: a leading '+' (or a '00' international prefix)
    // means the caller already named the country — never guess BD for it.
    const hasExplicitCountry = str.startsWith('+') || str.startsWith('00');
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00880')) digits = digits.slice(2);
    else if (!hasExplicitCountry && DEFAULT_COUNTRY === 'BD') {
        if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
        else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    }
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function normalizeLid(raw = '') {
    // STAGE 1 S12: was delegated to coreKernel.normalizeCanonicalLid;
    // the inline fallback below (identical algorithm) is now the sole
    // implementation — behaviour unchanged.
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

// D1-2 (§1, Q3-modified — Prime 00:28, plan rec (a)-কে supersede করে):
// .env-এ ভুল ROOT_SUPER_OWNER / ROOT_SUPER_OWNER_LID থাকলে বুট কখনো
// fail-closed হয় না — ভুল মান উপেক্ষিত হয় (তা দিয়ে চলা হয় না),
// ফ্রোজেন রুটেই চলবে + loud warn + Self-Chat অ্যালার্ট (one-shot;
// index.js primary open-শাখায় reporter দিয়ে পাঠায়)। env মান ফ্রোজেনের
// সমান হলে সেটাই "সঠিক" — ফলাফল একই। normalizePhone/normalizeLid
// এখানেই করা হয় (BD bare-number guess-সহ), verifyEnvRoot() pure।
// লেজি-লোড: superOwnerLock না পেলে (S12 tmp-কপি) secure fallback —
// ফ্রোজেন রুট + warn; env কখনোই fallback-পথেও root বদলাতে পারে না।
let ENV_ROOT_CHECK;
try {
    ENV_ROOT_CHECK = require('./lib/superOwnerLock').verifyEnvRoot({
        envPhone: normalizePhone(stripQuotes(process.env.ROOT_SUPER_OWNER || '')),
        envLid: normalizeLid(stripQuotes(process.env.ROOT_SUPER_OWNER_LID || '')),
        stashAlert: true
    });
} catch {
    console.warn('[RootGuard] superOwnerLock লোড হয়নি — .env রুট-যাচাই ছাড়াই ফ্রোজেন রুট প্রযোজ্য।');
    ENV_ROOT_CHECK = { ok: false, phone: DEFAULT_ROOT_OWNER, lid: DEFAULT_ROOT_LID, phoneIgnored: '', lidIgnored: '', warnings: ['superOwnerLock লোড হয়নি — .env রুট-যাচাই ছাড়াই ফ্রোজেন রুট প্রযোজ্য।'] };
}
if (ENV_ROOT_CHECK.warnings.length) {
    for (const w of ENV_ROOT_CHECK.warnings) console.warn(`[RootGuard] ${w}`);
}
const ROOT_SUPER_OWNER = Object.freeze(ENV_ROOT_CHECK.phone);
const ROOT_SUPER_OWNER_LID = Object.freeze(ENV_ROOT_CHECK.lid);

/**
 * D2 (H4) — .env is NEVER rewritten at boot any more. The user's .env is
 * theirs: a ROOT_SUPER_OWNER set there must survive every boot, so this
 * function only mirrors the already-resolved root values into
 * process.env (in-memory) for consumers that read process.env directly.
 * No disk writes, no chmod, no line injection. Name + export are kept
 * for backward compatibility (reloadEnv() still calls it).
 */
function ensureRootEnvBootstrapped() {
    process.env.ROOT_SUPER_OWNER = ROOT_SUPER_OWNER;
    process.env.ROOT_SUPER_OWNER_LID = ROOT_SUPER_OWNER_LID;
}

ensureRootEnvBootstrapped();

// ==================================================
// ২. নিরাপদ ENV পার্সার ও ২৫৬MB–২৯৪MB অটো-স্কেলিং RAM লিমিট
// ==================================================
function envStr(key, fallback = '') {
    const raw = process.env[key];
    if (raw === undefined) return fallback;
    const clean = stripQuotes(raw);
    return clean !== '' ? clean : fallback;
}

function envNum(key, fallback, { min = -Infinity, max = Infinity } = {}) {
    const raw = process.env[key];
    if (raw === undefined || String(raw).trim() === '') return fallback;
    const v = Number(stripQuotes(raw));
    if (!Number.isFinite(v)) return fallback;
    if (v < min) return min;
    if (v > max) return max;
    return v;
}

function envBool(key, fallback) {
    const raw = process.env[key];
    if (raw === undefined || String(raw).trim() === '') return fallback;
    return /^(1|true|yes|on)$/i.test(stripQuotes(raw));
}

function envList(key, fallback = []) {
    const raw = envStr(key, '');
    if (!raw) return [...fallback];
    return raw.split(/[\s,;]+/).map(stripQuotes).filter(Boolean);
}

// Item 4 Fix 5 — parse a "major,minor,patch" WA version triple from env /
// config. Anything malformed returns null: a pinned version is never
// guessed and never hardcoded — it must come from the last known-good
// version (see waVersionFallback below).
function parseWaVersionTriple(raw = '') {
    const parts = String(raw || '').split(',').map((s) => s.trim());
    if (parts.length !== 3) return null;
    const nums = parts.map((p) => Number(p));
    if (!nums.every((n) => Number.isInteger(n) && n >= 0)) return null;
    return nums;
}

const RAM_PROFILE_RAW = envStr('RAM_PROFILE', '256mb').toLowerCase();
const RAM_LIMIT_MB = Math.max(128, parseInt(RAM_PROFILE_RAW.replace(/\D/g, ''), 10) || 256);
const DEFAULT_RAM_SOFT_MB = RAM_LIMIT_MB <= 280 ? 215 : Math.round(RAM_LIMIT_MB * 0.78);
const DEFAULT_RAM_CRIT_MB = RAM_LIMIT_MB <= 280 ? 242 : Math.round(RAM_LIMIT_MB * 0.89);

// ==================================================
// ৩. ডুয়াল-জেমিনি (AIza + AQ.) ও মাল্টি-প্রোভাইডার API Key কালেক্টর
// ==================================================
const warnedBadKeys = new Set();

function classifyGeminiKey(key = '') {
    const k = stripQuotes(key);
    if (!k || k.length < 16 || !/^[\x21-\x7E]+$/.test(k)) return 'invalid';
    if (k.startsWith('AQ.')) return 'vertex_express';
    if (k.startsWith('AIza')) return 'ai_studio';
    return 'invalid';
}

function collectApiKeys(prefixes = [], { provider = '', rejectPrefixes = [], allowedPrefixes = [], strictPrefix = false } = {}) {
    const found = [];
    const addRaw = (raw, sourceName = '') => {
        if (!raw) return;
        for (const token of String(raw).split(/[\s,;]+/)) {
            const clean = stripQuotes(token);
            if (clean.length < 16 || !/^[\x21-\x7E]+$/.test(clean)) continue;

            if (rejectPrefixes.some((p) => clean.startsWith(p))) {
                const warnId = `${provider}:${sourceName}:${clean.slice(0, 5)}`;
                if (!warnedBadKeys.has(warnId)) {
                    warnedBadKeys.add(warnId);
                    console.warn(`[Settings:${provider}] Skipped unsupported token in ${sourceName}.`);
                }
                continue;
            }

            if (allowedPrefixes.length && !allowedPrefixes.some((p) => clean.startsWith(p))) {
                const warnId = `${provider}:prefix:${sourceName}`;
                if (!warnedBadKeys.has(warnId)) {
                    warnedBadKeys.add(warnId);
                    console.warn(`[Settings:${provider}] ${strictPrefix ? 'Skipped' : 'Unusual'} key prefix in ${sourceName}.`);
                }
                if (strictPrefix) continue;
            }
            found.push(clean);
        }
    };

    for (const base of prefixes) {
        addRaw(process.env[base], base);
        addRaw(process.env[`${base}S`], `${base}S`);
        for (let i = 1; i <= 12; i++) {
            addRaw(process.env[`${base}_${i}`], `${base}_${i}`);
            addRaw(process.env[`${base}${i}`], `${base}${i}`);
        }
    }

    return [...new Set(found)];
}

let cachedAIKeys = null;

function buildAIKeysSnapshot() {
    cachedAIKeys = {
        geminiKeys: collectApiKeys(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_KEY', 'VERTEX_API_KEY'], {
            provider: 'Gemini',
            rejectPrefixes: ['ya29.'],
            allowedPrefixes: ['AIza', 'AQ.'],
            strictPrefix: true
        }),
        groqKeys: collectApiKeys(['GROQ_API_KEY', 'GROQ_KEY'], {
            provider: 'Groq',
            allowedPrefixes: ['gsk_']
        }),
        openrouterKeys: collectApiKeys(['OPENROUTER_API_KEY', 'OPENROUTER_KEY', 'OR_API_KEY'], {
            provider: 'OpenRouter',
            allowedPrefixes: ['sk-or-']
        })
    };
    return cachedAIKeys;
}

// ==================================================
// ৪. অটো-ক্লিন সিকিউরিটি সুইপার ও ক্যাশড ডায়নামিক ওনার রিডার
// ==================================================
const HARD_BLOCKED_SUDO = Object.freeze([...new Set([
    ...PERMANENT_BLOCKED_ADMINS,
    ...envList('BLOCKED_SUDO_NUMBERS', []).map(normalizePhone)
].filter((n) => n && n !== ROOT_SUPER_OWNER))]);

const HARD_BLOCKED_LIDS = Object.freeze([...new Set([
    ...PERMANENT_BLOCKED_LIDS,
    ...envList('BLOCKED_SUDO_LIDS', []).map(normalizeLid)
].filter((l) => l && l !== ROOT_SUPER_OWNER_LID))]);

const DYNAMIC_OWNERS_FILE = path.join(process.cwd(), 'data', 'dynamic_owners.json');
let dynCacheMtime = -1;
let dynCacheLastStatAt = 0;
let dynCacheState = { lockdown: false, owners: Object.create(null) };

function isRootMatchLocal(jid = '', lid = '') {
    // STAGE 1 S12 — coreKernel decoupling: the former
    // coreKernel.verifyProtocolAuthority(jid, lid) first-check is gone.
    // Fail CLOSED: root is granted ONLY on an exact normalized match
    // against ROOT_SUPER_OWNER / ROOT_SUPER_OWNER_LID. This preserves
    // behaviour exactly in the repo's unsealed state — the kernel's dev
    // bootstrap derived its digests from these same two settings values,
    // so every input the kernel accepted is also accepted by checkOne
    // (checkOne is in fact a superset: it also applies the BD bare-number
    // guess the kernel's no-defaultCountry call did not). No sealed-state
    // digest path exists in the repo (coreKernel __SEALED__ is false with
    // empty digest lists), so nothing else could have authorized a root
    // match. Any uncertainty (empty / group / status / unparseable input)
    // returns false.
    const checkOne = (val) => {
        const raw = String(val || '').trim().toLowerCase();
        if (!raw || raw.endsWith('@g.us') || raw === 'status@broadcast') return false;
        if (raw.includes('@lid')) {
            return normalizeLid(raw) === ROOT_SUPER_OWNER_LID;
        }
        return normalizePhone(raw) === ROOT_SUPER_OWNER;
    };
    return checkOne(jid) || checkOne(lid);
}

function sanitizeAdminFilesOnce() {
    const dataDir = path.join(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) return;

    const writeAtomic = (fp, obj) => {
        const tmp = `${fp}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        try {
            fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
            fs.renameSync(tmp, fp);
        } catch {
            try { fs.unlinkSync(tmp); } catch {}
        }
    };

    try {
        const ownerJsonPath = path.join(dataDir, 'owner.json');
        if (fs.existsSync(ownerJsonPath)) {
            const parsed = JSON.parse(fs.readFileSync(ownerJsonPath, 'utf8'));
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            const hasFake = arr.some((x) => HARD_BLOCKED_SUDO.includes(normalizePhone(x)) || HARD_BLOCKED_LIDS.includes(normalizeLid(x)));
            const hasRoot = arr.some((x) => normalizePhone(x) === ROOT_SUPER_OWNER);
            if (hasFake || !hasRoot) writeAtomic(ownerJsonPath, [ROOT_SUPER_OWNER]);
        }
    } catch {}

    try {
        const ugPath = path.join(dataDir, 'userGroupData.json');
        if (fs.existsSync(ugPath)) {
            const ug = JSON.parse(fs.readFileSync(ugPath, 'utf8'));
            if (Array.isArray(ug?.sudo)) {
                const cleaned = ug.sudo.filter((entry) => {
                    const n = normalizePhone(entry);
                    const l = normalizeLid(entry);
                    if (l && HARD_BLOCKED_LIDS.includes(l)) return false;
                    if (n && (n === ROOT_SUPER_OWNER || HARD_BLOCKED_SUDO.includes(n))) return false;
                    return Boolean(n || l);
                });
                if (cleaned.length !== ug.sudo.length) {
                    ug.sudo = cleaned;
                    writeAtomic(ugPath, ug);
                }
            }
        }
    } catch {}

    try {
        if (fs.existsSync(DYNAMIC_OWNERS_FILE)) {
            const dyn = JSON.parse(fs.readFileSync(DYNAMIC_OWNERS_FILE, 'utf8'));
            if (dyn?.owners && typeof dyn.owners === 'object') {
                let changed = false;
                for (const key of Object.keys(dyn.owners)) {
                    const n = normalizePhone(dyn.owners[key]?.phone || key);
                    const l = normalizeLid(dyn.owners[key]?.lid || '');
                    if (!n || HARD_BLOCKED_SUDO.includes(n) || (l && HARD_BLOCKED_LIDS.includes(l))) {
                        delete dyn.owners[key];
                        changed = true;
                    }
                }
                if (changed) writeAtomic(DYNAMIC_OWNERS_FILE, dyn);
            }
        }
    } catch {}

    try {
        const idPath = path.join(dataDir, 'ownerIdentity.json');
        if (fs.existsSync(idPath)) {
            const idData = JSON.parse(fs.readFileSync(idPath, 'utf8'));
            const lids = Array.isArray(idData?.ownerLids) ? idData.ownerLids.map(normalizeLid).filter(Boolean) : [];
            const hasBlockedLid = lids.some((l) => HARD_BLOCKED_LIDS.includes(l));
            if (idData?.rootOwner !== ROOT_SUPER_OWNER || hasBlockedLid || !lids.includes(ROOT_SUPER_OWNER_LID)) {
                const cleanLids = [...new Set([ROOT_SUPER_OWNER_LID, ...lids.filter((l) => !HARD_BLOCKED_LIDS.includes(l))])];
                writeAtomic(idPath, { rootOwner: ROOT_SUPER_OWNER, ownerLids: cleanLids });
            }
        }
    } catch {}
}

sanitizeAdminFilesOnce();

function readDynamicOwnersCached() {
    const now = Date.now();
    if (now - dynCacheLastStatAt < 2000) return dynCacheState;
    dynCacheLastStatAt = now;

    try {
        const st = fs.statSync(DYNAMIC_OWNERS_FILE);
        if (st.mtimeMs !== dynCacheMtime) {
            const parsed = JSON.parse(fs.readFileSync(DYNAMIC_OWNERS_FILE, 'utf8'));
            dynCacheMtime = st.mtimeMs;
            dynCacheState = {
                lockdown: Boolean(parsed?.lockdown),
                owners: (parsed?.owners && typeof parsed.owners === 'object') ? parsed.owners : Object.create(null)
            };
        }
    } catch {
        dynCacheMtime = -1;
        dynCacheState = { lockdown: false, owners: Object.create(null) };
    }
    return dynCacheState;
}

const extraOwnerLids = envStr('EXTRA_OWNER_LIDS', '')
    .split(/[\s,;]+/)
    .map(normalizeLid)
    .filter((l) => l && !HARD_BLOCKED_LIDS.includes(l));

const STATIC_SUPER_OWNERS = Object.freeze([ROOT_SUPER_OWNER]);
// D1-3 (§1): STATIC_OWNER_LIDS freeze — STATIC_SUPER_OWNERS-এর মতোই
// অটুট; রানটাইমে কেউ root-LID তালিকা বদলাতে পারবে না।
const STATIC_OWNER_LIDS = Object.freeze([...new Set([ROOT_SUPER_OWNER_LID, ...extraOwnerLids].filter(Boolean))]);
const OWN_BOT_NUMBERS = [...new Set([
    ...envList('OWN_BOT_NUMBERS', []).map(normalizePhone)
].filter((n) => n && n !== ROOT_SUPER_OWNER))];

// নিরাপত্তা ফিক্স (Stage 1 S11 — Cross-Session Command/Trust Hijack, Round 3):
// এই settings.js মডিউলটি একটি ফ্ল্যাট গ্লোবাল সিঙ্গেলটন — কোনো নির্দিষ্ট sock-এর
// সাথে বাঁধা না, তাই এটি জানে না কে/কোন বটের পক্ষ থেকে জিজ্ঞাসা করছে। আগে এই
// ফাংশন global.__MAYA_SESSION_OWNERS__ Map-এর *সব* প্যায়ার্ড সাব-সেশনের owner
// (phone/lid) একসাথে রিটার্ন করত — ফলে isSessionOwnerJid()/getAllOwnerNumbers()
// এর মাধ্যমে ANY রেজিস্টার্ড সাব-বটের owner পুরো প্রসেসজুড়ে (অন্য সব বট/মেমোরি/
// রেট-লিমিট লেয়ারে) "owner" হিসেবে স্বীকৃত হয়ে যেত — একটি লুকানো cross-session
// trust-leak, যেটা lib/isOwner.js-এর sock-স্কোপড ফিক্সের (S2) মতোই বিপজ্জনক।
//
// ফিক্স: এখন শুধুমাত্র 'primary' (Root/মূল সেশনের নিজস্ব paired owner —
// lib/sessionManager.js registerPrimarySession() 'primary' কী-তে বসায়) এবং legacy
// single-session এন্ট্রি রিটার্ন হয় — কোনো সাব-সেশনের (ফোন-নম্বর-কী দ্বারা
// রেজিস্টার্ড) owner আর কখনো এই গ্লোবাল, sock-অনবগত হেল্পার দিয়ে রিটার্ন হবে না।
// সাব-সেশনের owner নিজের বটে ঠিকই কাজ করবে — কিন্তু তা শুধুমাত্র lib/isOwner.js-এর
// sock-স্কোপড getActiveSessionOwnerEntries(sock)/resolveSenderOwnerTier() এর
// মাধ্যমে, যেখানে sock সত্যিই পাওয়া যায় এবং সঠিকভাবে স্কোপ করা যায়।
// Root Super Owner-এর গ্লোবাল অথরিটি অক্ষত: settings.isRootSuperOwner ও
// getAllOwnerNumbers()-এর ROOT_SUPER_OWNER সবসময় থাকে — এই ফাংশন তা ছোঁয় না।
// (Claude settings.js.patch hunk 5, হাতে port করা — মূল hunk-এর Array-শাখায়
// শুধু v.isPrimary চেক ছিল; runtime এন্ট্রিতে isPrimary নেই, role:'primary'/
// role:'sub' থাকে (sessionManager.js:759-766, 1377-1382), তাই দুটোই চেক করা হয়।)
function getActiveSessionOwnerEntries() {
    const list = [];
    const multi = global.__MAYA_SESSION_OWNERS__;
    if (multi instanceof Map) {
        const primary = multi.get('primary');
        if (primary && (primary.phone || primary.lid)) list.push(primary);
    } else if (Array.isArray(multi)) {
        for (const v of multi) if (v && (v.isPrimary || v.role === 'primary') && (v.phone || v.lid)) list.push(v);
    }
    const single = global.__MAYA_SESSION_OWNER__;
    if (single && (single.phone || single.lid)) list.push(single);
    return list;
}

// ==================================================
// ৫. মাস্টার কনফিগারেশন অবজেক্ট (Maya v2.2 ULTRA — Human-First Edition)
// ==================================================
const settings = {
    packname: envStr('PACK_NAME', 'Ishak Ai'),
    author: envStr('PACK_AUTHOR', 'Ishak Nayeem'),
    botName: envStr('BOT_NAME', 'Ishak Ai'),
    assistantName: envStr('ASSISTANT_NAME', 'Ishak Ai'),
    botOwner: envStr('BOT_OWNER_NAME', 'Ishak Nayeem'),
    sharpAvailable: SHARP_AVAILABLE, // ITEM 6 — sharp present? (banner JPEG pipeline)
    ownerDisplayName: envStr('OWNER_DISPLAY_NAME', 'Ishak Nayeem'),
    ownerUsername: envStr('OWNER_USERNAME', 'primemonir2.0'),
    rootSuperOwner: ROOT_SUPER_OWNER,
    ownerNumber: ROOT_SUPER_OWNER,
    ownerLid: ROOT_SUPER_OWNER_LID,
    // D1-2 (§1): বুটের env-গার্ড ফলাফল (diagnostic; ok=false মানে ভুল
    // .env উপেক্ষিত হয়েছে — দেখো ENV_ROOT_CHECK.warnings)।
    envRootCheck: ENV_ROOT_CHECK,
    superOwnerNumbers: [...STATIC_SUPER_OWNERS],
    ownerNumbers: [...STATIC_SUPER_OWNERS],
    ownerLids: [...STATIC_OWNER_LIDS],
    ownBotNumbers: [...OWN_BOT_NUMBERS],
    ownerWebsite: envStr('OWNER_WEBSITE', 'https://prime-web.netlify.app'),
    ownerChannelJid: envStr('OWNER_CHANNEL_JID', ''),
    ownerChannelName: envStr('OWNER_CHANNEL_NAME', 'Ishak Ai Official'),
    bannerImagePath: envStr('BANNER_IMAGE_PATH', './assets/banner.png'),
    fallbackBannerPath: './assets/banner.jpg',
    bannerImageUrl: envStr('BANNER_IMAGE_URL', ''),

    prefix: envStr('BOT_PREFIX', '.'),
    timezone: envStr('BOT_TIMEZONE', 'Asia/Dhaka'),
    // Fix 9 (Item 4) — default country for bare-number normalization
    // (see DEFAULT_COUNTRY above): 'BD' = a bare `01...` / 10-digit
    // `1[3-9]...` input with no `+`/`00` country code is treated as
    // Bangladeshi and gets `880` prepended.
    defaultCountry: DEFAULT_COUNTRY,
    commandMode: envStr('COMMAND_MODE', 'public'),
    maxStoreMessages: envNum('MAX_STORE_MESSAGES', 12, { min: 5, max: 40 }),
    // Fix 7 (Item 4) — loadMessage বয়স-সীমা; index.js-এর STALE_APPEND_MAX_AGE_SEC
    // (১২০ সেকেন্ড)-এর আয়না, যাতে getMessage retry/decrypt-এ পুরোনো মেসেজ না ফেরে।
    getMessageMaxAgeSec: envNum('GET_MESSAGE_MAX_AGE_SEC', 120, { min: 30, max: 600 }),
    storeWriteInterval: envNum('STORE_WRITE_INTERVAL', 30000, { min: 10000, max: 120000 }),
    description: 'Ishak Ai v2.2 ULTRA — Smart Personal Assistant, Media Studio & Security Engine.',
    version: '2.2.0-ULTRA',
    legacyVersion: '2.2.0',
    ramProfile: RAM_PROFILE_RAW,

    pairing: {
        promptTimeoutSec: envNum('PAIRING_PROMPT_SEC', 55, { min: 30, max: 60 }),
        codeValidWindowSec: envNum('PAIRING_WINDOW_SEC', 180, { min: 120, max: 300 }),
        // Fix 12 (Item 4) — pairing-code request settle delay (ms) before
        // requestPairingCode; was a hardcoded 2200 ms wait in index.js and
        // lib/sessionManager.js. Clamped to 1–10000 ms (min 1, not 0, because
        // the call sites use the same `|| 2200` idiom as the other pairing
        // settings and would treat 0 as unset).
        codeRequestDelayMs: envNum('PAIRING_CODE_DELAY_MS', 2200, { min: 1, max: 10000 }),
        // B7 (Phase B) — pairing gate knobs: manual + recovery caps are
        // separate counters (10 each); 60s cooldown between attempts;
        // QR card expires after qrTimeoutMs (45s).
        maxAttempts: envNum('PAIRING_MAX_ATTEMPTS', 10, { min: 1, max: 20 }),
        maxRecoveryAttempts: envNum('PAIRING_MAX_RECOVERY_ATTEMPTS', 10, { min: 1, max: 20 }),
        attemptCooldownMs: envNum('PAIRING_ATTEMPT_COOLDOWN_MS', 60000, { min: 10000, max: 300000 }),
        qrTimeoutMs: envNum('PAIRING_QR_TIMEOUT_MS', 45000, { min: 15000, max: 120000 }),
        defaultFallbackNumber: ROOT_SUPER_OWNER
    },

    // B8 (Phase B) — account health (reachout timelock + new-chat cap):
    // fetch at most once per fetchIntervalMs (30 min) unless forced;
    // cap-change owner notice fires once per CAPPED episode.
    accountHealth: {
        fetchIntervalMs: envNum('ACCOUNT_HEALTH_FETCH_INTERVAL_MS', 1800000, { min: 300000, max: 7200000 }),
        notifyOnce: envBool('ACCOUNT_HEALTH_NOTIFY_ONCE', true)
    },

    // Item 4 Fix 5 — shared WA version resolver (lib/waVersion.js) fallback
    // chain: memory → data/baileys-version.json (TTL) → network (real abort)
    // → stale disk → waVersionFallback → Baileys bundled default.
    // waVersionFallback: last known-good WA Web version triple, or null
    // (default = no pinned version). NEVER guess a triple: copy it from the
    // last good entry recorded in data/baileys-version.json, or read the
    // version bundled with the installed Baileys package (its
    // Defaults/baileys-version file), and set it here in code or via the
    // WA_VERSION_FALLBACK env var as "major,minor,patch". Null means "no
    // pinned version — let Baileys use its bundled default".
    waVersionFallback: parseWaVersionTriple(envStr('WA_VERSION_FALLBACK', '')),
    // Disk-cache TTL for data/baileys-version.json, in seconds (default 24h).
    waVersionCacheTtlSec: envNum('WA_VERSION_CACHE_TTL_SEC', 86400, { min: 3600, max: 604800 }),

    giphyApiKey: envStr('GIPHY_API_KEY', 'qnl7ssQChTdPjsKta2Ax2LMaGXz303tq'),
    knightApiUrl: envStr('KNIGHT_API_URL', 'https://knightbotapi.stream'),
    knightApiKey: envStr('KNIGHT_API_KEY', 'knight'),
    mediaApiUrl: envStr('MEDIA_API_URL', 'https://knightbotapi.stream'),
    mediaApiKey: envStr('MEDIA_API_KEY', 'knight'),
    princeApiUrl: envStr('PRINCE_API_URL', 'https://api.princetechn.com'),
    princeApiKey: envStr('PRINCE_API_KEY', 'prince'),
    // ITEM 7 — .play provider hosts env-overridable (Knight/Prince pattern);
    // songProviderTimeoutMs is the inner per-request budget for api.js — it
    // must fit inside play.js PER_PROVIDER_TIMEOUT_MS (9.5s) so no inner
    // 180s/120s/90s axios wait outlives the outer per-provider cap.
    hectorApiUrl: envStr('HECTOR_API_URL', 'https://yt-dl.officialhectormanuel.workers.dev'),
    prexzyApiUrl: envStr('PREXZY_API_URL', 'https://prexzyapis.com'),
    eliteApiUrl: envStr('ELITE_API_URL', 'https://eliteprotech-apis.zone.id'),
    yupraApiUrl: envStr('YUPRA_API_URL', 'https://api.yupra.my.id'),
    okatsuApiUrl: envStr('OKATSU_API_URL', 'https://okatsu-rolezapiiz.vercel.app'),
    izumiApiUrl: envStr('IZUMI_API_URL', 'https://izumiiiiiiii.dpdns.org'),
    saveDockApiUrl: envStr('SAVEDOCK_API_URL', 'https://mcp.savedock.pro'),
    vidFetchApiUrl: envStr('VIDFETCH_API_URL', 'https://api.vidfetch.dev'),
    samplecutApiUrl: envStr('SAMPLECUT_API_URL', 'https://api.samplecut.app'),
    songProviderTimeoutMs: envNum('SONG_PROVIDER_TIMEOUT_MS', 9500, { min: 3000, max: 30000 }),
    songSslCooldownMs: envNum('SONG_SSL_COOLDOWN_MS', 120000, { min: 30000, max: 900000 }),
    vidFetchApiKey: envStr('VIDFETCH_API_KEY', ''),

    maya: {
        optimizer: {
            sessionDir: './session',
            keepPreKeys: envNum('KEEP_PRE_KEYS', 30, { min: 15, max: 80 }),
            keepSessions: envNum('KEEP_SESSIONS', 60, { min: 25, max: 180 }),
            keepSenderKeys: envNum('KEEP_SENDER_KEYS', 40, { min: 20, max: 120 }),
            maxSessionFiles: envNum('MAX_SESSION_FILES', 280, { min: 100, max: 1000 }),
            autoCleanIntervalMs: envNum('AUTO_CLEAN_MIN', 40, { min: 15, max: 360 }) * 60 * 1000,
            // ITEM 5 — envNum cap (512/768) তুলে দেওয়া হয়েছে: 4GB-তে শতাংশ-ভিত্তিক
            // মান (যেমন 3276MB) আর cap-এ আটকাবে না; বৈধতা systemOptimizer-এ
            // (0 < মান < কন্টেইনার লিমিট) যাচাই হয়।
            ramSoftLimitMb: envNum('RAM_SOFT_LIMIT_MB', DEFAULT_RAM_SOFT_MB, { min: 150 }),
            ramCriticalLimitMb: envNum('RAM_CRITICAL_LIMIT_MB', DEFAULT_RAM_CRIT_MB, { min: 190 }),
            ramWatchdogCooldownMs: envNum('RAM_WATCHDOG_COOLDOWN_SEC', 300, { min: 60, max: 1800 }) * 1000
        },

        // B10 (Phase B) — Baileys socket tuning (Q6 table). Both socket
        // call sites (index.js primary + lib/sessionManager.js subs) read
        // from here — no hardcoded socket constants there. NOTE: Baileys
        // rc14 has NO `presence.alwaysOnline` socket option — that table
        // row is covered by markOnlineOnConnect:false (the only presence
        // lever in Baileys); no dead knob is added for it.
        socket: {
            qrTimeout: envNum('SOCKET_QR_TIMEOUT_MS', 45000, { min: 15000, max: 120000 }),
            connectTimeoutMs: envNum('SOCKET_CONNECT_TIMEOUT_MS', 30000, { min: 10000, max: 120000 }),
            keepAliveIntervalMs: envNum('SOCKET_KEEPALIVE_MS', 30000, { min: 10000, max: 120000 }),
            retryRequestDelayMs: envNum('SOCKET_RETRY_DELAY_MS', 350, { min: 100, max: 2000 }),
            maxMsgRetryCount: envNum('SOCKET_MAX_MSG_RETRY', 4, { min: 1, max: 10 }),
            transactionOpts: {
                maxCommitRetries: envNum('SOCKET_TX_MAX_RETRIES', 10, { min: 1, max: 30 }),
                delayBetweenTriesMs: envNum('SOCKET_TX_RETRY_DELAY_MS', 3000, { min: 500, max: 10000 })
            },
            msgRetryCacheTtlSec: envNum('SOCKET_RETRY_CACHE_TTL_SEC', 3600, { min: 300, max: 86400 }),
            markOnlineOnConnect: envBool('SOCKET_MARK_ONLINE', false),
            syncFullHistory: envBool('SOCKET_SYNC_FULL_HISTORY', false)
        },

        // ITEM 4 — সেলফ-হিলার আউটবক্স TTL (ডিফল্ট ৩০ মিনিট, আগে কোডে ৫ মিনিট হার্ডকোড ছিল)
        healer: {
            outboxTtlMs: envNum('HEALER_OUTBOX_TTL_MS', 1800000, { min: 60000, max: 86400000 }),
            // Stage 1 S5 — active heartbeat interval (ডিফল্ট ৪ মিনিট):
            // selfHealer এই ব্যবধানে sendPresenceUpdate('available') পাঠায়;
            // কোডে হার্ডকোড নয় — শুধু এখান থেকে পড়া হয়।
            activeHeartbeatIntervalMs: envNum('HEALER_ACTIVE_HEARTBEAT_MS', 240000, { min: 60000, max: 3600000 }),
            // ITEM 5 — ডিস্ক ক্লিনের শর্ত: free < diskFreeMinPct% বা < diskFreeMinMb
            diskFreeMinMb: envNum('HEALER_DISK_FREE_MIN_MB', 500, { min: 0, max: 100000 }),
            diskFreeMinPct: envNum('HEALER_DISK_FREE_MIN_PCT', 10, { min: 1, max: 50 })
        },

        // U1 (3 upgrades) — smart error reporter to Self-Chat
        // (lib/mayaErrorReporter.js)। সব key env-override-সহ; প্রোফাইল-ভেদে
        // সীমা বদলায় (reporter-এ প্রয়োগ হয়: LITE 6/ঘণ্টা, ledger 25,
        // stack 4; ULTRA 20/ঘণ্টা, ledger 100 — স্পষ্ট env থাকলে env-ই জেতে)।
        // enabled=false মানে reporter বন্ধ (অপারেটরের opt-out)।
        // quiet hours: OFF ডিফল্ট; চালু হলে P0 সবসময় bypass করে
        // (D7-1: enforcement lib/mayaErrorReporter.js-এ wired — report()
        // ধাপ 4b; Q21: critical/401/security কখনো mute হয় না)।
        reporter: {
            enabled: envBool('ERRREP_ENABLED', true),
            perSignatureCooldownMs: envNum('ERRREP_COOLDOWN_MS', 900000, { min: 60000, max: 3600000 }),
            summaryThreshold: envNum('ERRREP_SUMMARY_THRESHOLD', 3, { min: 2, max: 10 }),
            maxReportsPerHour: envNum('ERRREP_MAX_PER_HOUR', 10, { min: 1, max: 60 }),
            burstMax: envNum('ERRREP_BURST_MAX', 3, { min: 1, max: 10 }),
            burstWindowMs: envNum('ERRREP_BURST_WINDOW_MS', 300000, { min: 60000, max: 1800000 }),
            queueMax: envNum('ERRREP_QUEUE_MAX', 25, { min: 5, max: 100 }),
            queueTtlMs: envNum('ERRREP_QUEUE_TTL_MS', 21600000, { min: 3600000, max: 86400000 }),
            ledgerMax: envNum('ERRREP_LEDGER_MAX', 50, { min: 10, max: 500 }),
            ledgerRetentionDays: envNum('ERRREP_LEDGER_RETENTION_DAYS', 7, { min: 1, max: 30 }),
            maxStackFrames: envNum('ERRREP_MAX_STACK_FRAMES', 6, { min: 0, max: 20 }),
            maxCardChars: envNum('ERRREP_MAX_CARD_CHARS', 3000, { min: 500, max: 3500 }),
            maxReasonChars: envNum('ERRREP_MAX_REASON_CHARS', 200, { min: 50, max: 1000 }),
            maxFrameChars: envNum('ERRREP_MAX_FRAME_CHARS', 120, { min: 50, max: 500 }),
            sendTimeoutMs: envNum('ERRREP_SEND_TIMEOUT_MS', 12000, { min: 3000, max: 60000 }),
            includeStack: envBool('ERRREP_INCLUDE_STACK', true),
            quietHoursEnabled: envBool('ERRREP_QUIET_HOURS', false),
            quietStartHour: envNum('ERRREP_QUIET_START_HOUR', 23, { min: 0, max: 23 }),
            quietEndHour: envNum('ERRREP_QUIET_END_HOUR', 7, { min: 0, max: 23 }),
            selfChatOnly: true // v1-এ সবসময় true — অন্য টার্গেট নেই
        },

        // D5-2 (Final Directive §5) — settings-panel number-reply window:
        // `.settings` কার্ড পাঠানোর পর কতক্ষণ bare "1".."23" লিখে টগল
        // বদলানো যাবে (owner-only, Self-Chat/owner-DM)। মেয়াদোত্তীর্ণ
        // সংখ্যা আর কমান্ড নয় — সাধারণ মেসেজ হিসেবেই যাবে।
        // v6.0 Unit 7 (SET-A) — 24h window, file-persisted
        // (lib/menuNumberMapStore.js settings namespace): 5-min
        // in-memory window-এর বদলে 24 ঘণ্টা (env cap-ও 24h)।
        settingsPanel: {
            numberWindowMs: envNum('MAYA_SETTINGS_NUMBER_WINDOW_MS', 86400000, { min: 60000, max: 86400000 })
        },

        // F1 (U2) — premium WhatsApp formatter kill-switch + থ্রেশহোল্ড
        // (lib/mayaFormatter.js)। enabled=false মানে formatter বাইপাস —
        // পুরোনো আউটপুট byte-সমান (F-গেটে প্রমাণিত)। Read More 1000 অক্ষর /
        // 15 লাইন (AI-উত্তরে 1500) — sanitizer-এর 3500-cap-এর পরে প্রয়োগ
        // হয়। divider একক-সোর্স `━` (U2-Q2)।
        formatter: {
            enabled: envBool('MAYA_FMT_ENABLED', true),
            readMoreChars: envNum('MAYA_FMT_READMORE_CHARS', 1000, { min: 100, max: 3500 }),
            readMoreLines: envNum('MAYA_FMT_READMORE_LINES', 15, { min: 1, max: 100 }),
            aiReadMoreChars: envNum('MAYA_FMT_AI_READMORE_CHARS', 1500, { min: 100, max: 3500 }),
            maxRowsPerCard: envNum('MAYA_FMT_MAX_ROWS', 12, { min: 1, max: 50 }),
            maxValueChars: envNum('MAYA_FMT_MAX_VALUE_CHARS', 38, { min: 10, max: 200 }),
            dividerChar: '━' // একক-সোর্স divider (U2-Q2); env-override নেই
        },

        // ITEM 5 — RAM_PROFILE-ভিত্তিক maxSessions শাখা বাদ: লিমিট এখন
        // hardwareScanner-এর আসল RAM থেকে dynamic (sessionManager.js:
        // max(2, min(upperCap, ramCap, cpuCap, diskCap)) — tri-metric,
        // fix 3.3)। maxSessions শুধু উপরের cap। RAM_PROFILE_RAW/ramProfile
        // ফিল্ড সামঞ্জস্যের জন্য রইল, কিন্তু লিমিট নির্ধারণে আর ব্যবহৃত হয় না।
        //
        // Sizing (মাপা মান, 2026-11-29 — capacity fix): লাইভে ২ সেশনে
        // মোট RSS ~192MB, অর্থাৎ প্রতি সেশন ~৩৫–১০০MB; reserve 512MB
        // (≈২.৫× বেস) + perSession 256MB (≈২.৫–৭×) নিরাপদ হেডরুম।
        // ৪GB/২vCPU হোস্টে: RAM (4096−512)/256 = 14,
        // CPU (2−0.5)/0.1 = 15 → লিমিট 14 (আগে 768/320/0.25-এ
        // RAM 10, CPU 6 হতো — হাব ২/৩ দেখাতো)। চারটি নবই .env
        // ওভাররাইডযোগ্য: MAX_SESSIONS (উপরের cap),
        // SESSION_RESERVE_MB, SESSION_PER_SESSION_MB,
        // SESSION_PER_SESSION_VCPU (Baileys সেশন I/O-bound/প্রায় idle —
        // রানটাইম ওভারলোড ঠেকায় SESSION_CPU_LOAD_MAX 0.85 গার্ড)।
        multiSession: {
            enabled: envBool('MULTI_SESSION_ENABLED', true),
            sessionsRootDir: './sessions',
            maxSessions: envNum('MAX_SESSIONS', 25, { min: 2, max: 100 }),
            sessionReserveMb: envNum('SESSION_RESERVE_MB', 512, { min: 0, max: 4096 }),
            perSessionMb: envNum('SESSION_PER_SESSION_MB', 256, { min: 64, max: 2048 }),
            // ITEM 3 — tri-metric dynamic scaling knobs (RAM + vCPU + disk):
            // per-session vCPU quota, CPU reserve for primary+system, and
            // the normalized-load ceiling that gates new-session admission.
            perSessionVcpu: envNum('SESSION_PER_SESSION_VCPU', 0.1, { min: 0.1, max: 1.0 }),
            cpuReserveVcpu: envNum('SESSION_CPU_RESERVE_VCPU', 0.5, { min: 0, max: 4 }),
            cpuLoadMax: envNum('SESSION_CPU_LOAD_MAX', 0.85, { min: 0.5, max: 0.99 }),
            // Disk quota per session (headroom reuses healer diskFreeMinMb/Pct).
            perSessionDiskMb: envNum('SESSION_PER_SESSION_DISK_MB', 50, { min: 10, max: 1024 }),
            // Staggered reconnect / boot jitter, circuit-breaker window, and
            // the per-session proxy message-rate ceiling (load-shedding only).
            reconnectJitterPct: envNum('SESSION_RECONNECT_JITTER_PCT', 25, { min: 0, max: 50 }),
            bootJitterMs: envNum('SESSION_BOOT_JITTER_MS', 2000, { min: 0, max: 10000 }),
            cbMaxFatal: envNum('SESSION_CB_MAX_FATAL', 3, { min: 1, max: 10 }),
            cbWindowMs: envNum('SESSION_CB_WINDOW_MS', 900000, { min: 60000, max: 3600000 }),
            proxyMsgRateMax: envNum('SESSION_PROXY_MSG_RATE_MAX', 60, { min: 10, max: 600 })
        },

        session: {
            autoRepairOn401: envBool('SESSION_AUTO_REPAIR_401', false),
            // D3-2 (Final Directive §3) — warm-up after (re)connect, in
            // minutes (default 45): heavy/auto work is gated until it ends.
            warmupMinutes: envNum('SESSION_WARMUP_MINUTES', 45, { min: 1, max: 1440 }),
            // D3-3 (Final Directive §3) — per-session desktop fingerprint
            // (stable per session; desktop only, never mobile).
            fingerprint: {
                enabled: envBool('SESSION_FINGERPRINT_ENABLED', true)
            },
            // D3-4 (Final Directive §3) — risk score, SHADOW ONLY (5–7
            // days, never 14): log + notice only; auto Safe Mode OFF
            // unless Prime enables SESSION_RISK_AUTO_SAFE_MODE after
            // the shadow period ends. safeMode/alert are thresholds.
            risk: {
                safeMode: envNum('SESSION_RISK_SAFE_MODE', 70, { min: 50, max: 95 }),
                alert: envNum('SESSION_RISK_ALERT', 85, { min: 60, max: 99 }),
                shadowDays: envNum('SESSION_RISK_SHADOW_DAYS', 7, { min: 5, max: 7 }),
                autoSafeMode: envBool('SESSION_RISK_AUTO_SAFE_MODE', false)
            },
            conflictWindowMs: envNum('SESSION_CONFLICT_WINDOW_MS', 900000, { min: 60000, max: 3600000 }),
            maxConflicts: envNum('SESSION_MAX_CONFLICTS', 4, { min: 2, max: 10 }),
            reconnectBaseMs: envNum('SESSION_RECONNECT_BASE_MS', 5000, { min: 1000, max: 30000 }),
            reconnectCapMs: envNum('SESSION_RECONNECT_CAP_MS', 45000, { min: 10000, max: 120000 }),
            reconnectFactor: envNum('SESSION_RECONNECT_FACTOR', 3, { min: 2, max: 5 }),
            fastReconnectMs: envNum('SESSION_FAST_RECONNECT_MS', 1500, { min: 500, max: 10000 }),
            conflictReconnectMs: envNum('SESSION_CONFLICT_RECONNECT_MS', 45000, { min: 10000, max: 120000 }),
            subFastReconnectMs: envNum('SESSION_SUB_FAST_RECONNECT_MS', 2000, { min: 500, max: 10000 }),
            // B5 (Phase B) — restart debounce default + per-profile boot
            // gap (Q4: LITE 5000 / STANDARD 2000 / ULTRA 2000 + jitter
            // 0–1000ms). Note: the plan table lists one BOOT_GAP_MS env
            // var, but a per-profile gap needs per-profile overrides.
            restart: {
                debounceMs: envNum('SESSION_RESTART_DEBOUNCE_MS', 4000, { min: 500, max: 30000 })
            },
            bootGapMs: {
                lite: envNum('SESSION_BOOT_GAP_MS_LITE', 5000, { min: 0, max: 30000 }),
                standard: envNum('SESSION_BOOT_GAP_MS_STANDARD', 2000, { min: 0, max: 30000 }),
                ultra: envNum('SESSION_BOOT_GAP_MS_ULTRA', 2000, { min: 0, max: 30000 })
            },
            // B6 (Phase B) — STARTING-stuck detection (Q2): log + owner
            // notice only by default. autoFail=false means NEVER auto-FAILED;
            // autoFail=true (opt-in) marks the session FAILED + no-retry.
            startingStuck: {
                thresholdCount: envNum('STARTING_STUCK_COUNT', 10, { min: 2, max: 100 }),
                thresholdMs: envNum('STARTING_STUCK_MS', 300000, { min: 30000, max: 1800000 }),
                autoFail: envBool('STARTING_STUCK_AUTOFAIL', false)
            },
            lockFile: envStr('SESSION_LOCK_PATH', '.maya-primary.lock'),
            lockHandoverWaitMs: envNum('SESSION_LOCK_HANDOVER_WAIT_MS', 15000, { min: 5000, max: 60000 }),
            lockPollMs: envNum('SESSION_LOCK_POLL_MS', 500, { min: 100, max: 2000 }),
            lockSigtermWaitMs: envNum('SESSION_LOCK_SIGTERM_WAIT_MS', 3000, { min: 1000, max: 10000 })
        },

        // D3-1 (Final Directive §3) — false-401 quarantine (built ON B2's
        // atomicAuth): a single 401 NEVER purges auth — live creds are
        // quarantined + the newest valid snapshot restored. Only repeated
        // 401s (no clean open in between) count as a confirmed logout.
        // snapshots: .bak.1/.bak.2/.bak.3 rotation (1–5).
        auth: {
            quarantine: {
                snapshots: envNum('AUTH_QUARANTINE_SNAPSHOTS', 3, { min: 1, max: 5 }),
                maxFalse401s: envNum('AUTH_MAX_FALSE_401', 2, { min: 1, max: 5 })
            }
        },

        groupControl: {
            defaultMode: envStr('DEFAULT_GROUP_MODE', 'cmd'),
            killSwitchEnabled: true
        },

        // D3-5 (Final Directive §3) — outbound rate limit, WARN-ONLY
        // phase (warnOnly=true default: log, never block). Human jitter
        // 450–1400ms between sends; 30s auto-cooldown on 428/440/Bad-MAC
        // spikes (3 in 60s). Tier-0 admin/control is exempt (Q12).
        rateLimit: {
            outbound: {
                enabled: envBool('RATE_LIMIT_OUTBOUND_ENABLED', true),
                warnOnly: envBool('RATE_LIMIT_WARN_ONLY', true),
                heavyCapacity: envNum('RATE_LIMIT_HEAVY_CAPACITY', 10, { min: 1, max: 100 }),
                heavyRefillMs: envNum('RATE_LIMIT_HEAVY_REFILL_MS', 2000, { min: 500, max: 10000 }),
                jitterMinMs: envNum('RATE_LIMIT_JITTER_MIN_MS', 450, { min: 100, max: 2000 }),
                jitterMaxMs: envNum('RATE_LIMIT_JITTER_MAX_MS', 1400, { min: 500, max: 5000 }),
                cooldownMs: envNum('RATE_LIMIT_COOLDOWN_MS', 30000, { min: 5000, max: 120000 }),
                spikeThreshold: envNum('RATE_LIMIT_SPIKE_THRESHOLD', 3, { min: 2, max: 10 })
            }
        },

        // D4-2 (Final Directive §4) — RBAC Tier-0/1/2: the commands a
        // Tier-2 allowlisted user may run (read-only safe commands).
        // Tier-0/1 are unaffected by this list.
        rbac: {
            tier2Commands: envStr('RBAC_TIER2_COMMANDS', '.help,.ping,.dash,.bots').split(',').map((s) => s.trim()).filter(Boolean)
        },

        queue: {
            coalesceEnabled: envBool('COALESCE_ENABLED', true),
            coalesceWindowMs: envNum('COALESCE_WINDOW_MS', 1800, { min: 500, max: 6000 }),
            coalesceMaxWaitMs: envNum('COALESCE_MAX_WAIT_MS', 5000, { min: 1500, max: 15000 }),
            taskTimeoutMs: envNum('QUEUE_TASK_TIMEOUT_MS', 65000, { min: 15000, max: 120000 }),
            // v8.0 U16 A2 — লেন ক্যাপ (env-override-যোগ্য; ডিফল্ট A2 মান)।
            maxGlobalConcurrent: envNum('QUEUE_MAX_HEAVY', 10, { min: 1, max: 20 }),
            maxLightConcurrent: envNum('QUEUE_MAX_LIGHT', 6, { min: 1, max: 20 }),
            maxPriorityConcurrent: envNum('QUEUE_MAX_PRIORITY', 2, { min: 1, max: 5 }),
            maxGlobalWaitQueue: envNum('QUEUE_WAIT_MAX', 120, { min: 10, max: 500 }),
            maxLightWaitQueue: envNum('QUEUE_LIGHT_WAIT_MAX', 120, { min: 10, max: 500 }),
            maxHeavyPerChat: envNum('QUEUE_HEAVY_PER_CHAT', 2, { min: 1, max: 5 }),
            maxPendingPerChat: envNum('QUEUE_PER_CHAT', 8, { min: 1, max: 20 }),
            waitNoticeMs: envNum('QUEUE_WAIT_NOTICE_MS', 10000, { min: 1000, max: 60000 }),
            rateLimitEnabled: envBool('RATE_LIMIT_ENABLED', true),
            maxMessagesPerMinPrivate: envNum('RATE_LIMIT_PRIVATE', 14, { min: 3, max: 60 }),
            maxMessagesPerMinGroup: envNum('RATE_LIMIT_GROUP', 8, { min: 2, max: 40 }),
            humanPresenceEnabled: envBool('HUMAN_PRESENCE_ENABLED', true),
            // ITEM 4 — ব্রডকাস্ট/মাল্টি-সেন্ডে প্রতি প্রাপকের মাঝে jittered বিরতি
            broadcastGapMinMs: envNum('BROADCAST_GAP_MIN_MS', 1800, { min: 0, max: 10000 }),
            broadcastGapMaxMs: envNum('BROADCAST_GAP_MAX_MS', 4200, { min: 100, max: 30000 })
        },

        sanitizer: {
            linkCooldownMs: envNum('LINK_COOLDOWN_MIN', 1440, { min: 60, max: 10080 }) * 60 * 1000,
            portfolioLinkDailyLimitPerChat: envNum('PORTFOLIO_LINK_DAILY_LIMIT', 1, { min: 0, max: 5 }),
            portfolioLinkAllowInGroups: envBool('PORTFOLIO_LINK_IN_GROUPS', false),
            portfolioLinkRelevantIntentsOnly: envBool('PORTFOLIO_LINK_RELEVANT_ONLY', true),
            safePlaceholderProtection: true,
            maxWhatsAppChars: envNum('MAX_WA_CHARS', 3500, { min: 500, max: 4096 }),
            defaultTtsMaxChars: envNum('MAX_TTS_CHARS', 280, { min: 80, max: 600 }),
            generateHighQualityLinkPreview: false
        },

        lang: {
            defaultMode: envStr('DEFAULT_LANG_MODE', 'bn_only'),
            defaultStyle: envStr('DEFAULT_STYLE', 'tumi'),
            allowTuiAuto: envBool('ALLOW_TUI_AUTO', false),
            protectSystemTokens: true
        },

        voice: {
            defaultGlobalMode: envStr('DEFAULT_VOICE_MODE', 'auto'),
            defaultVoiceName: envStr('DEFAULT_VOICE_NAME', 'Aoede'),
            ttsModel: envStr('GEMINI_TTS_MODEL', 'gemini-2.5-flash-preview-tts'),
            ttsTimeoutMs: envNum('TTS_TIMEOUT_MS', 14000, { min: 5000, max: 30000 }),
            sttTimeoutMs: envNum('STT_TIMEOUT_MS', 14000, { min: 5000, max: 30000 }),
            minVoiceDurationSec: envNum('MIN_VOICE_SEC', 0.55, { min: 0.3, max: 5 }),
            silencePeakDbThreshold: envNum('SILENCE_DB_THRESHOLD', -62, { min: -75, max: -20 }),
            maxTtsChars: envNum('MAX_TTS_CHARS', 280, { min: 80, max: 600 }),
            fallbackOrder: ['cloned', 'gemini', 'backup-ai', 'edge-neural'],
            edgeVoiceBn: envStr('EDGE_VOICE_BN', 'bn-BD-NabanitaNeural'),
            edgeVoiceEn: envStr('EDGE_VOICE_EN', 'en-US-AvaNeural'),
            naturalPauseMs: envNum('VOICE_NATURAL_PAUSE_MS', 180, { min: 80, max: 500 }),
            stripEmojisAndLinks: true,
            edgeProsody: {
                calm: { rate: '0%', pitch: '0Hz' },
                helpful: { rate: '0%', pitch: '0Hz' },
                professional: { rate: '0%', pitch: '0Hz' },
                happy: { rate: '+2%', pitch: '+1Hz' },
                playful_casual: { rate: '+2%', pitch: '+1Hz' },
                affectionate: { rate: '-2%', pitch: '0Hz' },
                sad: { rate: '-3%', pitch: '0Hz' },
                empathetic_sad: { rate: '-3%', pitch: '0Hz' },
                apologetic: { rate: '-2%', pitch: '0Hz' },
                stern: { rate: '-1%', pitch: '0Hz' }
            },
            studioMaster: {
                enabled: envBool('VOICE_STUDIO_MASTER', true),
                disablePitchShift: true,
                highpassHz: 75,
                lowpassHz: 11800,
                opusBitrate: '64k',
                sampleRate: 48000
            }
        },

        ui: {
            enableInteractiveButtons: envBool('ENABLE_INTERACTIVE_BUTTONS', true),
            // D4-6 (Final Directive §4) — white-label: OFF by default. ON
            // হলে কার্ড-হেডারে tenant-এর displayTitle দেখায় (ব্র্যান্ড
            // টাইটেলের বদলে); ফুটার + .owner-এর ফুটার কখনো বদলায় না —
            // এই নব কখনো ফুটার ছোঁয় না।
            whiteLabel: envBool('UI_WHITE_LABEL', false),
            buttonFallbackToText: true,
            menuStyle: envStr('MENU_STYLE', 'ultra_framed'),
            // v6.0 Unit 6 (§6) — ফুটার এখন একটাই সোর্স (lib/ui/brandFooter):
            // ইন্টারঅ্যাক্টিভ footer ফিল্ডে BRAND_FOOTER; env দিয়ে বদলানো
            // গেলে সেই মানই জেতে (env-first)। settings.js-এর top-level-এ
            // lib/ require নেই বলে এখানে lazy require + fallback লিটারাল।
            footerText: envStr('UI_FOOTER_TEXT', (() => { try { return require('./lib/ui/brandFooter').BRAND_FOOTER; } catch { return '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ'; } })()),
            runtimeLabel: envStr('RUNTIME_LABEL', 'PRIME CLOUD'),
            menuHeaderType: envStr('MENU_HEADER_TYPE', 'image'),
            useLocationBannerTrick: false,
            enableLiveEdit: true,
            liveEditIntervalMs: envNum('UI_LIVE_EDIT_MS', 750, { min: 550, max: 2000 }),
            liveEditSteps: envNum('UI_LIVE_EDIT_STEPS', 3, { min: 2, max: 5 }),
            // ITEM 6 — premium-UI guards (all env-overridable, never hardcoded in code):
            maxCardRowChars: envNum('UI_MAX_CARD_ROW_CHARS', 38, { min: 20, max: 80 }),
            maxMenuDescChars: envNum('UI_MAX_MENU_DESC_CHARS', 26, { min: 16, max: 80 }),
            headerImageAttempts: envNum('UI_HEADER_IMAGE_ATTEMPTS', 2, { min: 1, max: 3 }),
            pingProbeTimeoutMs: envNum('PING_PROBE_TIMEOUT_MS', 4000, { min: 1000, max: 10000 }),
            loopLagSamples: envNum('UI_LOOP_LAG_SAMPLES', 5, { min: 1, max: 9 }),
            maxBannerJpegKb: envNum('BANNER_MAX_JPEG_KB', 100, { min: 25, max: BANNER_JPEG_KB_MAX }),
            groupAntiLinkShield: envBool('GROUP_ANTILINK_SHIELD', true),
            showViewChannelButton: envBool('SHOW_VIEW_CHANNEL_BTN', true)
        },

        security: {
            rootSuperOwner: ROOT_SUPER_OWNER,
            rootSuperOwnerLid: ROOT_SUPER_OWNER_LID,
            strictOwnerOnly: envBool('STRICT_OWNER_ONLY', false),
            strictOwnerChatbotLock: envBool('STRICT_OWNER_CHATBOT_LOCK', true),
            allowGroupAdminChatbotToggle: envBool('ALLOW_GROUP_ADMIN_CHATBOT', false),
            alertOwnerOnUnauthorizedCommand: envBool('ALERT_UNAUTHORIZED_CMD', true),
            botToBotFirewall: envBool('BOT_TO_BOT_FIREWALL', true),
            hardBlockedSudoNumbers: [...HARD_BLOCKED_SUDO],
            hardBlockedSudoLids: [...HARD_BLOCKED_LIDS],
            ownBotNumbers: [...OWN_BOT_NUMBERS]
        },

        emoji: {
            disableTrailingSignatureEmoji: true,
            antiRepeatWindow: envNum('EMOJI_ANTI_REPEAT_WINDOW', 18, { min: 5, max: 40 }),
            useContextPool: true,
            // S19 (D-2, Prime-approved): reactOnChat default true -> false —
            // random auto-reactions stay off unless the owner opts in via
            // SMART_REACTIONS_ENABLED=true or `.areact on` (master switch).
            // reactOnCommands keeps its true default but is now env-overridable.
            reactOnCommands: envBool('REACT_ON_COMMANDS', true),
            reactOnChat: envBool('SMART_REACTIONS_ENABLED', false)
        },

        // ১০০% হিউম্যান-ফার্স্ট পার্সোনা (কোনো AI / বট / রোবোটিক শব্দ নয়)
        persona: {
            identityLock: true,
            humanPersonaOnly: true,
            forbidAiBotWords: true,
            offlineHumanReplies: true,
            allowFakeCallPromises: false,
            forwardCallRequestsToOwner: true,
            liveDhakaTimeContext: true,
            humanTakeoverPauseMin: envNum('HUMAN_TAKEOVER_PAUSE_MIN', 1, { min: 1, max: 60 })
        },

        takeover: {
            enabled: envBool('SMART_TAKEOVER_ENABLED', true),
            defaultWaitMin: envNum('TAKEOVER_WAIT_MIN', 1, { min: 1, max: 30 }),
            activeWindowMin: envNum('TAKEOVER_ACTIVE_WINDOW_MIN', 10, { min: 2, max: 60 }),
            presenceAware: false,
            seenAware: false
        },

        intent: {
            maxDocumentBytes: envNum('MAX_DOC_MB', 3, { min: 1, max: 6 }) * 1024 * 1024,
            maxExtractedChars: envNum('MAX_DOC_CHARS', 6000, { min: 1000, max: 15000 }),
            enableSmartReactions: envBool('SMART_REACTIONS_ENABLED', true)
        },

        ai: {
            defaultPrimary: envStr('PRIMARY_AI_PROVIDER', 'auto'),
            attemptTimeoutMs: envNum('AI_ATTEMPT_TIMEOUT_MS', 15000, { min: 5000, max: 35000 }),
            openRouterTimeoutMs: envNum('OR_ATTEMPT_TIMEOUT_MS', 11000, { min: 4000, max: 25000 }),
            totalBudgetMs: envNum('AI_TOTAL_BUDGET_MS', 30000, { min: 10000, max: 60000 }),
            baseCooldown429Ms: envNum('AI_429_COOLDOWN_SEC', 75, { min: 15, max: 600 }) * 1000,
            // ITEM 7 — 12h block -> 45m default (min 60 -> 5, so env can set 5-120m).
            deadKeyCooldown403Ms: envNum('AI_403_COOLDOWN_MIN', 45, { min: 5, max: 1440 }) * 60 * 1000,
            vertexExpressBaseUrl: envStr('VERTEX_EXPRESS_URL', 'https://aiplatform.googleapis.com/v1/publishers/google/models')
        },

        backupAI: {
            enabled: envBool('BACKUP_AI_ENABLED', true),
            apiUrl: envStr('BACKUP_AI_URL', envStr('MAHIRU_AI_API_URL', 'https://mahiru-shiina-ai.vercel.app')),
            timeoutMs: envNum('BACKUP_AI_TIMEOUT_MS', 20000, { min: 5000, max: 35000 }),
            maxImageBytes: 3 * 1024 * 1024
        },

        memory: {
            maxTurnsStoredPerChat: envNum('MAX_MEMORY_TURNS', 14, { min: 4, max: 24 }),
            defaultPromptTurns: envNum('PROMPT_HISTORY_TURNS', 6, { min: 2, max: 12 }),
            summarizeThreshold: envNum('SUMMARIZE_THRESHOLD', 12, { min: 6, max: 20 }),
            maxProfilesLimit: envNum('MAX_PROFILES', 350, { min: 50, max: 1500 }),
            // ITEM 4 — মিসড-মেসেজ ডাইজেস্টের সীমা (বট অফলাইন/পজ থাকতে আসা মেসেজ)
            missedDigestMaxPerChat: envNum('MISSED_DIGEST_MAX_PER_CHAT', 5, { min: 1, max: 20 }),
            missedDigestMaxTextChars: envNum('MISSED_DIGEST_MAX_CHARS', 320, { min: 50, max: 1000 }),
            missedDigestTtlMs: envNum('MISSED_DIGEST_TTL_MS', 86400000, { min: 3600000, max: 604800000 }),
            missedDigestMaxTotal: envNum('MISSED_DIGEST_MAX_TOTAL', 100, { min: 10, max: 500 })
        },

        knowledge: {
            maxRetrievedChunks: envNum('RAG_MAX_CHUNKS', 3, { min: 1, max: 6 }),
            leadAlertCooldownMs: envNum('LEAD_ALERT_COOLDOWN_MIN', 30, { min: 5, max: 240 }) * 60 * 1000,
            handoffPauseMinutes: envNum('HANDOFF_PAUSE_MIN', 25, { min: 5, max: 180 }),
            ownerNotifyEnabled: envBool('OWNER_LEAD_NOTIFY', true),
            ignoreLeadNumbers: [...HARD_BLOCKED_SUDO, ...OWN_BOT_NUMBERS, ROOT_SUPER_OWNER]
        },

        ownerAgent: {
            schedulerPollMs: envNum('OWNER_SCHEDULER_POLL_MS', 15000, { min: 5000, max: 60000 }),
            disambiguationTtlMs: 3 * 60 * 1000,
            maxActionsPerCommand: 4,
            // ITEM 4 — এক .send-এ সর্বোচ্চ প্রাপক সংখ্যা (হার্ড লিমিট, কোডে হার্ডকোড নয়)
            maxBroadcastTargets: envNum('OWNER_MAX_BROADCAST_TARGETS', 10, { min: 1, max: 50 })
        },

        // Stage 3 Phase A (A1) — hardware-profile feature flags (Blueprint
        // §2.2 / plan §3.5). Policy: security features are NEVER gated by a
        // flag — only capability/comfort features are listed here. Each
        // entry is a per-profile default { lite, standard, ultra }; the
        // STANDARD column is the current host's behaviour. Env override
        // (read by lib/mayaProfile.js, NOT here):
        // MAYA_FEATURE_<NAME>=on|off|auto ('auto' = follow the profile).
        // Numeric entries are caps, not flags (read via getProfileCaps).
        features: {
            // Phase E features (flag only in Phase A — no live caller yet):
            ragQuestionResolution: { lite: 'off', standard: 'on-demand', ultra: 'on' },
            autoCompaction: { lite: 'off', standard: 'on', ultra: 'on' },
            dreamConsolidation: { lite: 'off', standard: 'lazy', ultra: 'scheduled' },
            skillsFull: { lite: 'off', standard: 'on-match', ultra: 'on' },
            subagents: { lite: 'off', standard: 'lazy', ultra: 'on' },
            goalsHeartbeat: { lite: 'critical-only', standard: 'on', ultra: 'on' },
            sourceReceipts: { lite: 'off', standard: 'on', ultra: 'on' },
            // Numeric caps (Blueprint §2.3; Phase B advisory, C for the rest):
            messageStoreCap: { lite: 200, standard: 500, ultra: 1500 },
            groupMetadataTtlMs: { lite: 5 * 60 * 1000, standard: 10 * 60 * 1000, ultra: 10 * 60 * 1000 },
            stickerQueueMax: { lite: 3, standard: 10, ultra: 10 },
            stickerConcurrency: { lite: 1, standard: 1, ultra: 2 },
            maxSubSessions: { lite: 2, standard: 15, ultra: 20 }, // standard 15: 4GB RAM-formula ceiling (14) + headroom — Phase B min(tri-metric, profile) must not clamp the live 14 back to the old estimate 8
            maxTrackedGroups: { lite: 60, standard: 120, ultra: 300 },
            interactiveMenu: { lite: 'plain', standard: 'interactive', ultra: 'interactive' }
        },

        // Stage 3 Phase A (A6) — per-tenant settings cache (lib/mayaSettingsCache.js).
        // TTL 5 min, timeout-race 300ms. 'ui' scope: timeout হলে tenant default;
        // 'security' scope: timeout হলে throw (fail-closed — কোনো ডিফল্ট নয়)।
        cache: {
            settingsTtlMs: 5 * 60 * 1000,
            timeoutRaceMs: 300
        }
    },

    // ==================================================
    // ৬. গ্লোবাল সিকিউরিটি, সেশন-ওনার ও হেল্পার ফাংশনসমূহ
    // ==================================================
    normalizePhone,
    normalizeLid,
    classifyGeminiKey,
    ensureRootEnvBootstrapped,

    getOwnerJid() {
        // STAGE 1 S12 — coreKernel decoupling: the former
        // coreKernel.getTelemetryJid() branch is gone. In the repo's
        // unsealed state that call fell back to settings.rootSuperOwner
        // itself, so returning the root JID directly is identical.
        return `${ROOT_SUPER_OWNER}@s.whatsapp.net`;
    },

    isRootSuperOwner(jid = '', lid = '') {
        return isRootMatchLocal(jid, lid);
    },

    isBlockedSudoJid(jid = '', lid = '') {
        if (this.isRootSuperOwner(jid, lid)) return false;

        const checkLid = (val) => {
            const nl = normalizeLid(String(val || ''));
            return Boolean(nl && HARD_BLOCKED_LIDS.includes(nl));
        };
        if (checkLid(jid) || checkLid(lid)) return true;

        const blocked = this.maya?.security?.hardBlockedSudoNumbers || HARD_BLOCKED_SUDO;
        if (!blocked.length) return false;
        const checkPhone = (val) => {
            const norm = normalizePhone(val);
            return Boolean(norm && blocked.includes(norm));
        };
        return checkPhone(jid) || checkPhone(lid);
    },

    isOwnBotJid(jid = '') {
        const norm = normalizePhone(jid);
        if (!norm || this.isRootSuperOwner(norm, '')) return false;
        return this.ownBotNumbers.includes(norm) || HARD_BLOCKED_SUDO.includes(norm);
    },

    isSessionOwnerJid(jid = '', lid = '') {
        if (this.isBlockedSudoJid(jid, lid)) return false;
        const entries = getActiveSessionOwnerEntries();
        if (!entries.length) return false;

        const checkOne = (val) => {
            const raw = String(val || '').trim().toLowerCase();
            if (!raw || raw.endsWith('@g.us') || raw === 'status@broadcast') return false;
            if (raw.includes('@lid')) {
                const nl = normalizeLid(raw);
                return Boolean(nl && entries.some((e) => e.lid && normalizeLid(e.lid) === nl));
            }
            const ph = normalizePhone(raw);
            return Boolean(ph && entries.some((e) => e.phone && normalizePhone(e.phone) === ph));
        };
        return checkOne(jid) || checkOne(lid);
    },

    // D1-1 (§1 canonical): lib/isOwner.js:isSuperOwnerSync-এ delegate —
    // settings-এর নিজের আলাদা নিয়ম আর নেই (আগে root + ownerLids +
    // superOwnerNumbers আলাদাভাবে চেক করত)। isOwner লোড না হলে root-only
    // fail-closed ফলব্যাক (isRootMatchLocal)।
    _isSuperOwnerJidLive(jid = '', lid = '') {
        try {
            const isOwnerMod = require('./lib/isOwner');
            if (typeof isOwnerMod?.isSuperOwnerSync === 'function') {
                return Boolean(isOwnerMod.isSuperOwnerSync(jid, lid));
            }
        } catch {}
        return isRootMatchLocal(jid, lid);
    },

    // D2-5 (§2, cutover) — PRIMARY-মোডে গ্রাফ আগে: verified ROOT-000
    // হলে true (live-সুপার-সেটের বাকি সদস্য live-ই জানে — গ্রাফ
    // কখনো deny করে না, null হলে live-ফলব্যাক)। shadow-মোডে আগের
    // মতো live + লগ-মাত্র। (Blocked: root কখনো blocked নয় —
    // isBlockedIdentity root-কে false দেয়, D1-1।) mode কখনো
    // এখানে বদলায় না (ফ্লিপ শুধু graphCutover.requestCutover,
    // Tier-0 + audit)।
    isSuperOwnerJid(jid = '', lid = '') {
        try {
            const cutover = require('./lib/graphCutover');
            if (cutover?.isGraphPrimary()) {
                const g = cutover.graphSuperOwnerAnswer(jid, lid);
                if (g !== null && g !== undefined) { cutover.notePrimaryAnswer(); return g; }
                cutover.noteLiveFallback();
            }
        } catch {}
        const live = settings._isSuperOwnerJidLive(jid, lid);
        try {
            const graphShadowMod = require('./lib/graphShadow');
            graphShadowMod?.shadowCheck(jid || lid || '', {
                site: 'settings.isSuperOwnerJid', mode: 'root', live
            });
        } catch {}
        return live;
    },

    isOwnerJid(jid = '', lid = '') {
        if (this.isRootSuperOwner(jid, lid)) return true;
        if (this.isBlockedSudoJid(jid, lid)) return false;
        if (this.isSuperOwnerJid(jid, lid)) return true;
        if (this.isSessionOwnerJid(jid, lid)) return true;
        if (this.maya?.security?.strictOwnerOnly) return false;

        if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function') {
            try { if (global.__PRIME_IS_DYNAMIC_OWNER__(jid, lid, null)) return true; } catch {}
        }

        const dyn = readDynamicOwnersCached();
        if (dyn.lockdown) return false;
        const entries = Object.values(dyn.owners || {});
        if (!entries.length) return false;

        const now = Date.now();
        const checkDyn = (val) => {
            const raw = String(val || '').trim().toLowerCase();
            if (!raw || raw.endsWith('@g.us') || raw === 'status@broadcast') return false;
            if (raw.includes('@lid')) {
                const targetLid = normalizeLid(raw);
                return Boolean(targetLid && entries.some((e) =>
                    (!e.expiresAt || now < e.expiresAt) &&
                    e.lid &&
                    normalizeLid(e.lid) === targetLid &&
                    !this.isBlockedSudoJid(e.phone || '', e.lid || '')
                ));
            }
            const norm = normalizePhone(raw);
            if (!norm || this.isBlockedSudoJid(norm)) return false;
            const entry = Object.hasOwn(dyn.owners, norm)
                ? dyn.owners[norm]
                : entries.find((e) => e.phone && normalizePhone(e.phone) === norm);
            return Boolean(entry && (!entry.expiresAt || now < entry.expiresAt));
        };

        return checkDyn(jid) || checkDyn(lid);
    },

    getAllOwnerNumbers() {
        const dyn = readDynamicOwnersCached();
        const now = Date.now();
        const activeDyn = (dyn.lockdown || this.maya?.security?.strictOwnerOnly)
            ? []
            : Object.values(dyn.owners || {})
                .filter((e) => e?.phone && (!e.expiresAt || now < e.expiresAt))
                .map((e) => normalizePhone(e.phone))
                .filter((n) => n && !this.isBlockedSudoJid(n));
        const sessionPhones = getActiveSessionOwnerEntries()
            .map((e) => normalizePhone(e.phone))
            .filter((n) => n && !this.isBlockedSudoJid(n));
        return [...new Set([ROOT_SUPER_OWNER, ...this.superOwnerNumbers, ...sessionPhones, ...activeDyn])];
    },

    getAIKeys(forceRefresh = false) {
        if (!cachedAIKeys || forceRefresh) return buildAIKeysSnapshot();
        return cachedAIKeys;
    },

    reloadEnv() {
        loadDotEnv(true);
        ensureRootEnvBootstrapped();
        warnedBadKeys.clear();
        dynCacheMtime = -1;
        return buildAIKeysSnapshot();
    }
};

// রানটাইমে রুট সুপার-ওনার প্রোপার্টিগুলো অটুটভাবে ফ্রিজ/লক করা
Object.defineProperties(settings, {
    rootSuperOwner: { value: ROOT_SUPER_OWNER, writable: false, configurable: false, enumerable: true },
    ownerNumber: { value: ROOT_SUPER_OWNER, writable: false, configurable: false, enumerable: true },
    ownerLid: { value: ROOT_SUPER_OWNER_LID, writable: false, configurable: false, enumerable: true },
    superOwnerNumbers: { value: Object.freeze([ROOT_SUPER_OWNER]), writable: false, configurable: false, enumerable: true }
});

module.exports = settings;
