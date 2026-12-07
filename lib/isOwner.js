/**
 * PRIME MONIR • Maya v2.2 ULTRA — 4-Tier Immutable Root & Multi-Session Owner Security Firewall
 * Tier 0 (5): Immutable Root Super Owner (+8801869332798 | 214401160331317@lid) — Supreme Power
 * Tier 1 (3): Auto Session Owner (Paired/Logged-in Primary & Sub-Bot Accounts) — Full Bot Control
 * Tier 2 (2): Dynamic Co-Owner (Controlled Only by Root Super Owner)
 * Tier 3 (1): Sudo User (Controlled Only by Root Super Owner)
 * Fixed:
 *  - Multi-Session Sub-Bot Isolation (Prevents Sub-Bot from Inheriting Primary Root Tier on Reconnect)
 *  - LID-Only Group Participant Support in getGroupOwnerMembers (Baileys v6/v7 Ready)
 *  - Zero-Latency Local LID -> PN Lookup (Cache -> store.contacts -> mayaCore lidMap -> signalRepository)
 *  - Clean CI-Safe ownerIdentity Handling (Zero Unwanted Disk Writes in GitHub Actions)
 *  - Live Dynamic Owner Check in isOwnerSyncFast + Bangla Digit Normalization
 *  - Outgoing Message ID Tracking in reportUnauthorizedAttempt (Zero Self-Loop Risk)
 * Upgraded:
 *  - Numeric Permission Tier Matrix (TIER_LEVELS & hasMinOwnerTier) for Commands & Plugins
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');
const settings = require('../settings');

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

// সার্কুলার ডিপেন্ডেন্সি ১০০% নির্মূল করতে লেজি-লোডার
function getIsSudoFn() {
    try {
        const mod = require('./index');
        return typeof mod?.isSudo === 'function' ? mod.isSudo : null;
    } catch {
        return null;
    }
}

function getMayaCoreCached() {
    try {
        const p = require.resolve('./mayaCore');
        return require.cache[p]?.exports || null;
    } catch {
        return null;
    }
}

// ==================================================
// ১. অটুট রুট আইডেন্টিটি, পার্মানেন্ট ব্লকলিস্ট ও টায়ার ম্যাট্রিক্স
// ==================================================
const IS_CI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

const IMMUTABLE_ROOT_OWNER = Object.freeze(
    String(settings.rootSuperOwner || settings.ownerNumber || '8801869332798').replace(/\D/g, '')
);
const IMMUTABLE_ROOT_LID = Object.freeze(
    String(settings.ownerLid || '214401160331317@lid').trim().toLowerCase()
);

const FALLBACK_HARD_BLOCKED = Object.freeze([
    '8801624235915',
    '918116201430'
]);
const FALLBACK_BLOCKED_LIDS = Object.freeze([
    '216123442245856@lid'
]);

const TIER_LEVELS = Object.freeze({
    BLOCKED: -1,
    USER: 0,
    SUDO: 1,
    DYNAMIC: 2,
    SESSION: 3,
    SUPER: 4,
    ROOT: 5
});

const BANGLA_DIGITS = Object.freeze({
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
});

const OWNER_IDENTITY_FILE = path.join(__dirname, '../data/ownerIdentity.json');

// ==================================================
// ২. ২৫৬MB RAM-অপটিমাইজড বাউন্ডেড ক্যাশ ও টাইমআউট
// ==================================================
const MAX_SAVED_LIDS = 6;
const MAX_LID_CACHE = 65;
const LID_POS_TTL_MS = 20 * 60 * 1000;
const LID_NEG_TTL_MS = 2 * 60 * 1000;
const MAX_GROUP_CACHE = 8;
const GROUP_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_SUDO_CACHE = 25;
const SUDO_CACHE_TTL_MS = 60 * 1000;
const MAX_ALERT_CACHE = 20;
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const SNAPSHOT_TTL_MS = 2500;
const BLOCKED_SNAPSHOT_TTL_MS = 3000;
const NET_LOOKUP_TIMEOUT_MS = 6000;

let identityCache = { rootOwner: IMMUTABLE_ROOT_OWNER, ownerLids: [IMMUTABLE_ROOT_LID] };
let identityMtime = -1;
let identityLastStatAt = 0;

let ownerSnapshot = null;
let ownerSnapshotAt = 0;

let blockedSnapshot = null;
let blockedSnapshotAt = 0;

const lidPhoneCache = new Map();
const lidResolveInFlight = new Map();
const groupOwnerCache = new Map();
const groupMetaInFlight = new Map();
const sudoCache = new Map();
const unauthAlertCache = new Map();

const authMetrics = {
    checks: 0,
    rootHits: 0,
    sessionHits: 0,
    blockedHits: 0,
    lidCacheHits: 0,
    lidLocalHits: 0,
    lidLookups: 0,
    groupMetaLookups: 0,
    alertsSent: 0
};

const alertTimeFormatter = (() => {
    try {
        return new Intl.DateTimeFormat('bn-BD', {
            timeZone: settings.timezone || 'Asia/Dhaka',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
        });
    } catch {
        return null;
    }
})();

// ==================================================
// ৩. টাইমআউট গার্ড, নরম্যালাইজার, রুট চেকার ও মেমোয়াইজড ব্লকার
// ==================================================
function withTimeout(promise, ms = NET_LOOKUP_TIMEOUT_MS, fallbackVal = null) {
    let timer = null;
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallbackVal), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([
        Promise.resolve(promise).catch(() => fallbackVal),
        timeoutPromise
    ]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function toEnglishDigits(str = '') {
    return String(str || '').replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] || d);
}

function stripDevice(jid = '') {
    const s = String(jid || '').trim().toLowerCase();
    if (!s) return '';
    const at = s.indexOf('@');
    if (at === -1) return s.split(':')[0];
    const base = s.slice(0, at).split(':')[0];
    const domain = s.slice(at + 1);
    return base ? `${base}@${domain}` : '';
}

function sameRawId(a = '', b = '') {
    const na = stripDevice(a);
    const nb = stripDevice(b);
    return Boolean(na && nb && na === nb);
}

function cleanNumber(value) {
    if (!value || typeof value !== 'string') return '';
    const lower = value.toLowerCase();
    if (lower.includes('@lid') || lower.endsWith('@g.us') || lower === 'status@broadcast') return '';
    const eng = toEnglishDigits(value);
    if (typeof settings.normalizePhone === 'function') {
        const res = settings.normalizePhone(eng);
        if (res) return res;
    }
    let digits = eng.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function normalizeLid(value) {
    if (!value || typeof value !== 'string') return '';
    if (typeof settings.normalizeLid === 'function') {
        const res = settings.normalizeLid(value);
        if (res) return res;
    }
    const trimmed = toEnglishDigits(value).trim().toLowerCase();
    if (!trimmed.includes('@lid')) return '';
    const base = trimmed.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function isRootIdentityRaw(jid = '', lid = '') {
    if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(jid, lid)) return true;
    const checkOne = (val) => {
        const raw = String(val || '').trim().toLowerCase();
        if (!raw || raw.endsWith('@g.us') || raw === 'status@broadcast') return false;
        if (raw.includes('@lid')) return normalizeLid(raw) === IMMUTABLE_ROOT_LID;
        return cleanNumber(raw) === IMMUTABLE_ROOT_OWNER;
    };
    return checkOne(jid) || checkOne(lid);
}

function getBlockedSnapshot() {
    const now = Date.now();
    if (blockedSnapshot && now - blockedSnapshotAt < BLOCKED_SNAPSHOT_TTL_MS) {
        return blockedSnapshot;
    }

    const fromSettingsLids = Array.isArray(settings.maya?.security?.hardBlockedSudoLids)
        ? settings.maya.security.hardBlockedSudoLids : [];
    const fromSettingsNums = Array.isArray(settings.maya?.security?.hardBlockedSudoNumbers)
        ? settings.maya.security.hardBlockedSudoNumbers : [];

    const lids = new Set();
    for (const raw of [...FALLBACK_BLOCKED_LIDS, ...fromSettingsLids]) {
        const nl = normalizeLid(String(raw || ''));
        if (nl && nl !== IMMUTABLE_ROOT_LID) lids.add(nl);
    }

    const phones = new Set();
    for (const raw of [...FALLBACK_HARD_BLOCKED, ...fromSettingsNums]) {
        const np = cleanNumber(String(raw || ''));
        if (np && np !== IMMUTABLE_ROOT_OWNER) phones.add(np);
    }

    blockedSnapshot = { lids, phones };
    blockedSnapshotAt = now;
    return blockedSnapshot;
}

function isBlockedIdentity(jid = '', lid = '') {
    if (isRootIdentityRaw(jid, lid)) return false;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(jid, lid)) return true;

    const { lids, phones } = getBlockedSnapshot();
    const s1 = String(jid || '');
    const s2 = String(lid || '');

    const l1 = normalizeLid(s1);
    const l2 = normalizeLid(s2);
    if ((l1 && lids.has(l1)) || (l2 && lids.has(l2))) return true;

    const p1 = cleanNumber(s1);
    const p2 = cleanNumber(s2);
    return Boolean((p1 && phones.has(p1)) || (p2 && phones.has(p2)));
}

// সংশোধনী (Stage 1 S2 — Cross-Session Command Hijack ফিক্স, সবচেয়ে গুরুত্বপূর্ণ বাগ):
// আগে এই ফাংশন global.__MAYA_SESSION_OWNERS__ Map-এর *সব* প্যায়ার্ড সাব-সেশনের
// owner entry (phone/lid) + বর্তমান sock-এর entry — সবকিছু একসাথে মিশিয়ে রিটার্ন
// করত। ফলে isSessionOwnerIdentity() যখন sender-কে এই পুরো তালিকার বিপরীতে চেক করত,
// তখন Rakib (সাব-সেশন B এর owner) যদি Root Owner A-এর বটকে মেসেজ করত, Rakib-এর
// নম্বর ঠিকই "entries" তালিকায় থাকত (কারণ ওটা অন্য কোনো সেশনে owner হিসেবে
// রেজিস্টার্ড) — ফলে A-এর বট ভুলভাবে Rakib-কে owner হিসেবে গ্রহণ করত এবং B
// Root Owner A-এর বট বন্ধ/কনফিগার করতে পারত। এটাই "Cross-Session Command Hijack"।
//
// ফিক্স: এখন **শুধু** এই নির্দিষ্ট `sock`-এর নিজস্ব owner entry রিটার্ন হয় —
// অন্য কোনো প্যায়ার্ড সেশনের owner কখনোই এই তালিকায় আসবে না। sock না দেওয়া হলে
// (legacy single-session মোড) শুধু global.__MAYA_SESSION_OWNER__ ফলব্যাক হিসেবে
// ব্যবহার হয় — কখনোই multi-session Map পুরোটা agregate করা হয় না।
function getActiveSessionOwnerEntries(sock = null) {
    const sockPhone = cleanNumber(sock?.user?.id || sock?.authState?.creds?.me?.id || sock?.sessionPhone || '');
    const sockLid = normalizeLid(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');

    if (sockPhone || sockLid) {
        // sock দেওয়া থাকলে কঠোরভাবে শুধু এই sock-এর নিজস্ব entry — অন্য কোনো সেশন না।
        // __MAYA_SESSION_OWNERS__ থেকেও শুধু এই sock-এর নিজস্ব key-এর entry মার্জ করা হয়
        // (phone/lid ক্রস-চেক সঠিক রাখতে, কখনো অন্য কোনো key-এর entry না)।
        const entries = [{ phone: sockPhone, lid: sockLid }];
        try {
            const subKey = sockPhone || '';
            const own = subKey && global.__MAYA_SESSION_OWNERS__ instanceof Map
                ? global.__MAYA_SESSION_OWNERS__.get(subKey)
                : null;
            if (own && (own.phone || own.lid)) entries.push(own);
            const primaryOwn = global.__MAYA_SESSION_OWNERS__ instanceof Map
                ? global.__MAYA_SESSION_OWNERS__.get('primary')
                : null;
            // "primary" entry শুধু তখনই প্রাসঙ্গিক যখন এই sock নিজেই primary (phone/lid মিলে)
            if (primaryOwn && ((primaryOwn.phone && primaryOwn.phone === sockPhone) || (primaryOwn.lid && primaryOwn.lid === sockLid))) {
                entries.push(primaryOwn);
            }
        } catch {}
        return entries;
    }

    // sock অনুপস্থিত/অশনাক্তযোগ্য — legacy single-session ফলব্যাক, multi-session
    // Map কখনো aggregate করা হয় না।
    const single = global.__MAYA_SESSION_OWNER__;
    if (single && (single.phone || single.lid)) return [single];
    return [];
}

function isSessionOwnerIdentity(candidates = [], sock = null) {
    const arr = Array.isArray(candidates) ? candidates : [candidates];
    const entries = getActiveSessionOwnerEntries(sock);
    if (!entries.length) return false;

    for (let i = 0; i < arr.length; i++) {
        const raw = String(arr[i] || '').trim();
        if (!raw || raw.endsWith('@g.us') || isBlockedIdentity(raw, raw)) continue;
        if (raw.includes('@lid')) {
            const nl = normalizeLid(raw);
            if (nl && entries.some((e) => e.lid && normalizeLid(String(e.lid)) === nl)) return true;
        } else {
            const ph = cleanNumber(raw);
            if (ph && entries.some((e) => e.phone && cleanNumber(String(e.phone)) === ph)) return true;
        }
    }
    return false;
}

/**
 * মাল্টি-সেশন আইসোলেটেড সেলফ-বট রিজল্ভার:
 * সাব-সেশন কখনোই প্রাইমারি সেশনের Root পরিচয় উত্তরাধিকার সূত্রে পাবে না।
 */
function resolveSelfBotActor(sock = null) {
    const isSub = Boolean(sock?.isSubSession);
    const subKey = isSub ? cleanNumber(String(sock?.sessionPhone || '')) : '';
    const subEntry = (isSub && subKey && global.__MAYA_SESSION_OWNERS__ instanceof Map)
        ? global.__MAYA_SESSION_OWNERS__.get(subKey)
        : null;

    const sockPhone = cleanNumber(sock?.user?.id || sock?.authState?.creds?.me?.id || subKey || '');
    let sockLid = normalizeLid(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');

    if (!sockLid && sockPhone) {
        const contacts = sock?.store?.contacts || sock?.contacts || null;
        const hit = contacts?.[`${sockPhone}@s.whatsapp.net`];
        if (hit?.lid) sockLid = normalizeLid(String(hit.lid));
    }

    const fallbackEntry = isSub ? (subEntry || {}) : (global.__MAYA_SESSION_OWNER__ || {});
    const phone = sockPhone || cleanNumber(String(fallbackEntry.phone || ''));
    const lid = sockLid || normalizeLid(String(fallbackEntry.lid || ''));

    return {
        isSub,
        rawId: sock?.user?.id || sock?.authState?.creds?.me?.id || (phone ? `${phone}@s.whatsapp.net` : ''),
        rawLid: sock?.user?.lid || sock?.authState?.creds?.me?.lid || lid,
        phone,
        lid
    };
}

function atomicWriteJson(filePath, data) {
    if (IS_CI) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, filePath);
    } catch (err) {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        throw err;
    }
}

function setBoundedCache(map, key, val, maxSize) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxSize) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
    }
}

function readOwnerIdentity(forceStat = false) {
    const now = Date.now();
    if (!forceStat && now - identityLastStatAt < 3000) return identityCache;
    identityLastStatAt = now;

    try {
        const st = fs.statSync(OWNER_IDENTITY_FILE);
        if (st.mtimeMs !== identityMtime) {
            const parsed = JSON.parse(fs.readFileSync(OWNER_IDENTITY_FILE, 'utf8'));
            const rawLids = Array.isArray(parsed?.ownerLids) ? parsed.ownerLids.map(normalizeLid).filter(Boolean) : [];
            const hasBlocked = rawLids.some((l) => isBlockedIdentity('', l));

            if (parsed?.rootOwner !== IMMUTABLE_ROOT_OWNER || hasBlocked || !rawLids.includes(IMMUTABLE_ROOT_LID)) {
                const cleanObj = {
                    rootOwner: IMMUTABLE_ROOT_OWNER,
                    ownerLids: [IMMUTABLE_ROOT_LID].filter(Boolean)
                };
                atomicWriteJson(OWNER_IDENTITY_FILE, cleanObj);
                identityCache = cleanObj;
                try { identityMtime = fs.statSync(OWNER_IDENTITY_FILE).mtimeMs; } catch { identityMtime = Date.now(); }
                if (!IS_CI) console.log('[OwnerID] Scrubbed contaminated ownerIdentity.json and locked to Root LID.');
                return identityCache;
            }
            identityCache = {
                rootOwner: IMMUTABLE_ROOT_OWNER,
                ownerLids: [...new Set(rawLids)].slice(-MAX_SAVED_LIDS)
            };
            identityMtime = st.mtimeMs;
        }
    } catch {
        identityCache = { rootOwner: IMMUTABLE_ROOT_OWNER, ownerLids: [IMMUTABLE_ROOT_LID].filter(Boolean) };
        identityMtime = -1;
    }
    return identityCache;
}

function saveVerifiedOwnerLid(rawLid) {
    const lid = normalizeLid(rawLid);
    if (!lid || isBlockedIdentity('', lid)) return;
    try {
        const data = readOwnerIdentity();
        if (data.ownerLids.includes(lid)) return;
    } catch {}

    // D1-2 (§1, Q4 — Prime 00:28): নীরব auto-learn বন্ধ। শেখা root-LID
    // আর সরাসরি verified-সেটে (ownerIdentity.json) যায় না — pending-কিউতে
    // যায় (lib/superOwnerLock.js: queueLearnedRootLid, data/
    // pending_root_lids.json); root-এর Self-Chat confirm-এ তবেই ROOT-000-এ
    // যোগ হবে (D2-1 migration সেই কিউ পড়বে)। বুট/অথেনটিকেশন আচরণ বদলায়
    // না: ফোন-ম্যাচে root আগের মতোই পাস করে; শুধু নতুন LID একা আর
    // auto-বিশ্বাস পায় না (fail-closed যতক্ষণ না অনুমোদিত)।
    try {
        getSuperOwnerLockLazy()?.queueLearnedRootLid?.(lid, { source: 'owner-phone-match' });
    } catch {}
}

// D1-2 — superOwnerLock লেজি-লোড (cycle এড়াতে: isOwner → settings →
 // superOwnerLock; এখানে top-level require নয়)।
function getSuperOwnerLockLazy() {
    try { return require('./superOwnerLock'); } catch { return null; }
}

// D2-2 (§2, M-2(b)) — graphShadow লেজি-লোড (একই কারণে: top-level নয়)।
function getGraphShadowLazy() {
    try { return require('./graphShadow'); } catch { return null; }
}

// D2-5 (§2, cutover) — graphCutover লেজি-লোড (একই কারণে: top-level নয়)।
function getGraphCutoverLazy() {
    try { return require('./graphCutover'); } catch { return null; }
}

function resetSavedOwnerLids() {
    const cleanObj = { rootOwner: IMMUTABLE_ROOT_OWNER, ownerLids: [IMMUTABLE_ROOT_LID].filter(Boolean) };
    try { atomicWriteJson(OWNER_IDENTITY_FILE, cleanObj); } catch {}
    identityCache = cleanObj;
    identityMtime = -1;
    invalidateOwnerIdentityCache();
    return true;
}

function invalidateOwnerIdentityCache() {
    identityMtime = -1;
    identityLastStatAt = 0;
    ownerSnapshot = null;
    ownerSnapshotAt = 0;
    blockedSnapshot = null;
    blockedSnapshotAt = 0;
    groupOwnerCache.clear();
    sudoCache.clear();
}

function clearOwnerCaches(force = false) {
    if (force === true) {
        lidPhoneCache.clear();
        groupOwnerCache.clear();
        sudoCache.clear();
        unauthAlertCache.clear();
        ownerSnapshot = null;
        blockedSnapshot = null;
        return;
    }
    const now = Date.now();
    for (const [k, v] of lidPhoneCache.entries()) if (now - v.ts > (v.phone ? LID_POS_TTL_MS : LID_NEG_TTL_MS)) lidPhoneCache.delete(k);
    for (const [k, v] of groupOwnerCache.entries()) if (now - v.ts > GROUP_CACHE_TTL_MS) groupOwnerCache.delete(k);
    for (const [k, v] of sudoCache.entries()) if (now - v.ts > SUDO_CACHE_TTL_MS) sudoCache.delete(k);
    for (const [k, ts] of unauthAlertCache.entries()) if (now - ts > ALERT_COOLDOWN_MS) unauthAlertCache.delete(k);
}

const cachePruneTimer = setInterval(() => clearOwnerCaches(false), 5 * 60 * 1000);
if (cachePruneTimer.unref) cachePruneTimer.unref();
if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('ownerIdentityCache', () => clearOwnerCaches(true));
}

readOwnerIdentity(true);

// ==================================================
// ৪. মেমোয়াইজড ওনার স্ন্যাপশট
// ==================================================
function getOwnerSnapshot() {
    const now = Date.now();
    if (ownerSnapshot && now - ownerSnapshotAt < SNAPSHOT_TTL_MS) return ownerSnapshot;

    const superRaw = Array.isArray(settings.superOwnerNumbers) && settings.superOwnerNumbers.length
        ? [IMMUTABLE_ROOT_OWNER, ...settings.superOwnerNumbers]
        : [IMMUTABLE_ROOT_OWNER];

    const superPhones = new Set(
        superRaw.map((n) => cleanNumber(String(n || ''))).filter((n) => n && !isBlockedIdentity(n))
    );
    superPhones.add(IMMUTABLE_ROOT_OWNER);

    const allRaw = typeof settings.getAllOwnerNumbers === 'function'
        ? settings.getAllOwnerNumbers()
        : Array.from(superPhones);

    const allOwnerPhones = new Set(
        allRaw.map((n) => cleanNumber(String(n || ''))).filter((n) => n && !isBlockedIdentity(n))
    );
    for (const ph of superPhones) allOwnerPhones.add(ph);

    const saved = readOwnerIdentity();
    const fromSettingsLids = [
        IMMUTABLE_ROOT_LID,
        ...(Array.isArray(settings.ownerLids) ? settings.ownerLids : []),
        ...String(settings.ownerLid || '').split(/[;,\s]+/)
    ].map(normalizeLid).filter((l) => l && !isBlockedIdentity('', l));

    const rootLids = new Set([...(saved.ownerLids || []).filter((l) => !isBlockedIdentity('', l)), ...fromSettingsLids]);
    const ownerKey = Array.from(allOwnerPhones).sort().join(',');

    ownerSnapshot = { superPhones, allOwnerPhones, rootLids, ownerKey };
    ownerSnapshotAt = now;
    return ownerSnapshot;
}

function matchesPhoneSetExact(phone, phoneSet) {
    if (!phone || !phoneSet.size || isBlockedIdentity(phone)) return false;
    return phoneSet.has(phone);
}

// ==================================================
// ৫. জিরো-লেটেন্সি লোকাল + সিগন্যাল LID রিজল্ভার ও গ্রুপ প্রজেকশন (২৫৬MB সেফ)
// ==================================================
function lookupPhoneForLidLocally(sock, normLid) {
    if (!normLid) return '';

    // ১) mayaCore-এর পারসিস্টেন্ট lid_map থেকে 0ms লুকআপ
    const mc = getMayaCoreCached();
    if (typeof mc?.resolvePhone === 'function') {
        const resolved = cleanNumber(mc.resolvePhone(normLid) || '');
        if (resolved) return resolved;
    }

    // ২) সকেট স্টোর কন্টাক্টস থেকে 0ms লুকআপ
    const contacts = sock?.store?.contacts || sock?.contacts || null;
    if (contacts && typeof contacts === 'object') {
        for (const [jid, info] of Object.entries(contacts)) {
            if (!info?.lid) continue;
            if (normalizeLid(String(info.lid)) === normLid) {
                const ph = cleanNumber(info.phoneNumber || jid);
                if (ph) return ph;
            }
        }
    }
    return '';
}

async function resolvePhoneFromLid(sock, rawLid) {
    const lid = normalizeLid(rawLid);
    if (!lid) return '';

    const now = Date.now();
    const cached = lidPhoneCache.get(lid);
    if (cached && now - cached.ts < (cached.phone ? LID_POS_TTL_MS : LID_NEG_TTL_MS)) {
        authMetrics.lidCacheHits++;
        return cached.phone;
    }

    const localPhone = lookupPhoneForLidLocally(sock, lid);
    if (localPhone) {
        authMetrics.lidLocalHits++;
        setBoundedCache(lidPhoneCache, lid, { phone: localPhone, ts: now }, MAX_LID_CACHE);
        return localPhone;
    }

    if (lidResolveInFlight.has(lid)) return lidResolveInFlight.get(lid);

    const job = (async () => {
        authMetrics.lidLookups++;
        let phone = '';
        try {
            const mapping = sock?.signalRepository?.lidMapping;
            if (mapping && typeof mapping.getPNForLID === 'function') {
                let pn = await withTimeout(mapping.getPNForLID(rawLid), 4000, '');
                if (!pn && rawLid !== lid) {
                    pn = await withTimeout(mapping.getPNForLID(lid), 4000, '');
                }
                phone = cleanNumber(String(pn || ''));
            }
        } catch {}

        setBoundedCache(lidPhoneCache, lid, { phone, ts: Date.now() }, MAX_LID_CACHE);
        return phone;
    })().finally(() => {
        lidResolveInFlight.delete(lid);
    });

    lidResolveInFlight.set(lid, job);
    return job;
}

async function getGroupOwnerMembers(sock, chatId, trackablePhones, trackableLids, cacheKey) {
    if (!sock || !chatId || !chatId.endsWith('@g.us')) return [];
    if (!trackablePhones.size && !trackableLids.size) return [];

    const now = Date.now();
    const cached = groupOwnerCache.get(chatId);
    if (cached && cached.cacheKey === cacheKey && now - cached.ts < GROUP_CACHE_TTL_MS) return cached.members;
    if (groupMetaInFlight.has(chatId)) return groupMetaInFlight.get(chatId);

    const fetchPromise = (async () => {
        authMetrics.groupMetaLookups++;
        try {
            const metadata = await withTimeout(sock.groupMetadata(chatId), NET_LOOKUP_TIMEOUT_MS, null);
            const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
            const ownerOnly = [];

            for (let i = 0; i < participants.length; i++) {
                const p = participants[i];
                const rawId = String(p?.id || '');
                const phone = cleanNumber(p?.phoneNumber || p?.phone_number || (!rawId.includes('@lid') ? rawId : ''));
                const lid = normalizeLid(p?.lid || (rawId.includes('@lid') ? rawId : ''));

                if ((phone && isBlockedIdentity(phone, lid)) || (lid && isBlockedIdentity('', lid))) continue;

                const isTrackedPhone = Boolean(phone && trackablePhones.has(phone));
                const isTrackedLid = Boolean(lid && trackableLids.has(lid));
                if (!isTrackedPhone && !isTrackedLid) continue;

                ownerOnly.push({ id: stripDevice(rawId), lid, phone });
                if (lid && phone) setBoundedCache(lidPhoneCache, lid, { phone, ts: Date.now() }, MAX_LID_CACHE);
            }

            setBoundedCache(groupOwnerCache, chatId, { cacheKey, members: ownerOnly, ts: Date.now() }, MAX_GROUP_CACHE);
            return ownerOnly;
        } catch {
            return [];
        } finally {
            groupMetaInFlight.delete(chatId);
        }
    })();

    groupMetaInFlight.set(chatId, fetchPromise);
    return fetchPromise;
}

function collectSafeSenderCandidates(senderId, message = null) {
    const out = new Set();
    const add = (v) => {
        if (typeof v !== 'string') return;
        const s = v.trim();
        if (!s || s.endsWith('@g.us') || s === 'status@broadcast') return;
        out.add(s);
    };

    add(senderId);
    if (!message?.key) return Array.from(out);

    const key = message.key;
    const isGroupMsg = String(key.remoteJid || '').endsWith('@g.us');

    const knownMsgSenderIds = isGroupMsg
        ? [key.participant, key.participantAlt, key.senderPn, message.participant, message.participantAlt, message.senderPn]
        : (!key.fromMe ? [key.remoteJid, key.remoteJidAlt, key.senderPn, message.senderPn] : []);

    if (senderId && !knownMsgSenderIds.some((id) => sameRawId(senderId, id))) {
        return Array.from(out);
    }

    for (let i = 0; i < knownMsgSenderIds.length; i++) add(knownMsgSenderIds[i]);
    return Array.from(out);
}

// জিরো-অ্যাসিঙ্ক ফাস্ট-পাথ সিঙ্ক চেক (লাইভ ডায়নামিক ওনার সাপোর্টসহ)
function isOwnerSyncFast(senderId = '', altId = '', message = null, sock = null) {
    const key = message?.key;
    if (key?.fromMe) {
        const selfBot = resolveSelfBotActor(sock);
        if ((selfBot.phone && isBlockedIdentity(selfBot.phone, selfBot.lid)) || (selfBot.lid && isBlockedIdentity('', selfBot.lid))) {
            return false;
        }
        const isGroupMsg = String(key.remoteJid || '').endsWith('@g.us');
        const isSelfMatch = !senderId
            || sameRawId(senderId, selfBot.rawId)
            || sameRawId(senderId, selfBot.rawLid)
            || (isGroupMsg && Boolean(key.participant) && sameRawId(senderId, key.participant))
            || (!isGroupMsg && sameRawId(senderId, key.remoteJid));
        if (isSelfMatch) return true;
    }

    if (isRootIdentityRaw(senderId, altId)) return true;
    if (isBlockedIdentity(senderId, altId)) return false;

    const { superPhones, allOwnerPhones, rootLids } = getOwnerSnapshot();
    const list = [senderId, altId].filter(Boolean);

    for (let i = 0; i < list.length; i++) {
        const c = String(list[i]);
        if (c.includes('@lid')) {
            const nl = normalizeLid(c);
            if (nl && rootLids.has(nl)) return true;
        } else {
            const ph = cleanNumber(c);
            if (ph && (ph === IMMUTABLE_ROOT_OWNER || matchesPhoneSetExact(ph, superPhones))) return true;
        }
    }

    if (isSessionOwnerIdentity(list, sock)) return true;

    if (!settings.maya?.security?.strictOwnerOnly) {
        if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function') {
            try { if (global.__PRIME_IS_DYNAMIC_OWNER__(senderId, altId, message)) return true; } catch {}
        }
        for (let i = 0; i < list.length; i++) {
            const ph = cleanNumber(String(list[i]));
            if (ph && matchesPhoneSetExact(ph, allOwnerPhones)) return true;
        }
    }
    return false;
}

// ==================================================
// ৬. মূল ৪-স্তরের অথেনটিকেশন API (Tier 0 Root > Tier 1 Session > Tier 2 Dynamic > Tier 3 Sudo)
// ==================================================
async function resolveSenderOwnerTierLive(senderId, sock = null, chatId = null, message = null) {
    authMetrics.checks++;
    const denied = { isRoot: false, isOwner: false, isSuper: false, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: '' };

    const key = message?.key;
    const isGroupMsg = String(key?.remoteJid || '').endsWith('@g.us');

    // ক) লগইন করা অ্যাকাউন্টের নিজস্ব মেসেজ (fromMe) — সাব-সেশন আইসোলেটেড ও ব্লকড-ডিএম লকআউট মুক্ত
    if (key?.fromMe) {
        const selfBot = resolveSelfBotActor(sock);
        if ((selfBot.phone && isBlockedIdentity(selfBot.phone, selfBot.lid)) || (selfBot.lid && isBlockedIdentity('', selfBot.lid))) {
            authMetrics.blockedHits++;
            return { ...denied, isBlocked: true, resolvedPhone: selfBot.phone };
        }

        const isSelfSender = !senderId
            || sameRawId(senderId, selfBot.rawId)
            || sameRawId(senderId, selfBot.rawLid)
            || (isGroupMsg && Boolean(key.participant) && sameRawId(senderId, key.participant))
            || (!isGroupMsg && sameRawId(senderId, key.remoteJid));

        if (isSelfSender) {
            const isActualRoot = Boolean(
                isRootIdentityRaw(selfBot.phone, selfBot.lid)
            );
            if (isActualRoot) authMetrics.rootHits++;
            else authMetrics.sessionHits++;
            return {
                isRoot: isActualRoot,
                isOwner: true,
                isSuper: isActualRoot,
                isSessionOwner: true,
                isDynamic: false,
                isBlocked: false,
                resolvedPhone: selfBot.phone || (isActualRoot ? IMMUTABLE_ROOT_OWNER : '')
            };
        }
    }

    if (senderId && isBlockedIdentity(senderId, senderId)) {
        authMetrics.blockedHits++;
        return { ...denied, isBlocked: true };
    }

    const candidates = collectSafeSenderCandidates(senderId, message);
    if (!candidates.length) return denied;

    for (let i = 0; i < candidates.length; i++) {
        if (isBlockedIdentity(candidates[i], candidates[i])) {
            authMetrics.blockedHits++;
            return { ...denied, isBlocked: true };
        }
    }

    const { superPhones, allOwnerPhones, rootLids, ownerKey } = getOwnerSnapshot();
    const strictOwnerOnly = Boolean(settings.maya?.security?.strictOwnerOnly);

    const candidatePhones = [];
    const candidateLids = [];
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (c.includes('@lid')) {
            const nl = normalizeLid(c);
            if (nl) candidateLids.push(nl);
        } else {
            const ph = cleanNumber(c);
            if (ph) candidatePhones.push(ph);
        }
    }

    // ১. Tier 0 — সরাসরি Root Super-Owner বা Super-Owner ফোন নম্বর ম্যাচ
    for (let i = 0; i < candidatePhones.length; i++) {
        const ph = candidatePhones[i];
        if (isRootIdentityRaw(ph, '')) {
            authMetrics.rootHits++;
            for (let j = 0; j < candidateLids.length; j++) saveVerifiedOwnerLid(candidateLids[j]);
            return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: ph };
        }
        if (matchesPhoneSetExact(ph, superPhones)) {
            return { isRoot: false, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: ph };
        }
    }

    // ২. Tier 0 — ভেরিফায়েড Root Super-Owner LID ম্যাচ
    for (let i = 0; i < candidateLids.length; i++) {
        if (rootLids.has(candidateLids[i]) || isRootIdentityRaw('', candidateLids[i])) {
            authMetrics.rootHits++;
            return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: IMMUTABLE_ROOT_OWNER };
        }
    }

    // ৩. Tier 1 — অটো Session Owner ম্যাচ
    if (isSessionOwnerIdentity(candidates, sock)) {
        authMetrics.sessionHits++;
        return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone: candidatePhones[0] || '' };
    }

    // ৪. Tier 2 — ডায়নামিক কো-ওনার সরাসরি ম্যাচ
    if (!strictOwnerOnly) {
        let isDynDirect = false;
        if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function') {
            for (let i = 0; i < candidates.length; i++) {
                try {
                    if (global.__PRIME_IS_DYNAMIC_OWNER__(candidates[i], '', message)) {
                        isDynDirect = true;
                        break;
                    }
                } catch {}
            }
        }
        if (!isDynDirect) {
            isDynDirect = candidatePhones.some((ph) => matchesPhoneSetExact(ph, allOwnerPhones));
        }
        if (isDynDirect) {
            return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: false, isDynamic: true, isBlocked: false, resolvedPhone: candidatePhones[0] || '' };
        }
    }

    const evaluateResolvedPhone = (resolvedPhone, matchedLid = '') => {
        if (!resolvedPhone) return null;
        if (isBlockedIdentity(resolvedPhone, matchedLid)) {
            authMetrics.blockedHits++;
            return { ...denied, isBlocked: true, resolvedPhone };
        }
        if (isRootIdentityRaw(resolvedPhone, matchedLid)) {
            authMetrics.rootHits++;
            if (matchedLid) saveVerifiedOwnerLid(matchedLid);
            return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone };
        }
        if (matchesPhoneSetExact(resolvedPhone, superPhones)) {
            return { isRoot: false, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone };
        }
        if (isSessionOwnerIdentity([resolvedPhone, matchedLid], sock)) {
            authMetrics.sessionHits++;
            return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone };
        }
        if (!strictOwnerOnly && matchesPhoneSetExact(resolvedPhone, allOwnerPhones)) {
            return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: false, isDynamic: true, isBlocked: false, resolvedPhone };
        }
        return null;
    };

    // ৫. লোকাল + Baileys LID -> PN ম্যাপ রেজলভ
    let firstResolvedPhone = candidatePhones[0] || '';
    for (let i = 0; i < candidates.length; i++) {
        const rawCandidate = candidates[i];
        if (!rawCandidate.includes('@lid')) continue;

        const resolvedPhone = await resolvePhoneFromLid(sock, rawCandidate);
        if (!resolvedPhone) continue;
        if (!firstResolvedPhone) firstResolvedPhone = resolvedPhone;

        const tier = evaluateResolvedPhone(resolvedPhone, rawCandidate);
        if (tier) return tier;
    }

    // ৬. Owner-Only গ্রুপ মেটাডেটা ফলব্যাক (ফোন + LID-অনলি উভয় সাপোর্টসহ)
    const targetGroup = chatId || (isGroupMsg ? key.remoteJid : '');
    if (sock && targetGroup && targetGroup.endsWith('@g.us') && candidateLids.length) {
        const sessionEntries = getActiveSessionOwnerEntries(sock);
        const trackablePhones = new Set(allOwnerPhones);
        const trackableLids = new Set(rootLids);
        for (let i = 0; i < sessionEntries.length; i++) {
            const sp = cleanNumber(String(sessionEntries[i]?.phone || ''));
            const sl = normalizeLid(String(sessionEntries[i]?.lid || ''));
            if (sp && !isBlockedIdentity(sp, sl)) trackablePhones.add(sp);
            if (sl && !isBlockedIdentity(sp, sl)) trackableLids.add(sl);
        }
        const cacheKey = `${ownerKey}|s:${sessionEntries.length}|l:${trackableLids.size}`;

        const ownerMembers = await getGroupOwnerMembers(sock, targetGroup, trackablePhones, trackableLids, cacheKey);
        if (ownerMembers.length) {
            const strippedCandidates = candidates.map(stripDevice);
            const match = ownerMembers.find((m) =>
                (m.lid && candidateLids.includes(m.lid)) || (m.id && strippedCandidates.includes(m.id))
            );
            if (match) {
                if (match.phone) {
                    const tier = evaluateResolvedPhone(match.phone, match.lid || '');
                    if (tier) return tier;
                } else if (match.lid) {
                    if (rootLids.has(match.lid)) {
                        authMetrics.rootHits++;
                        return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: IMMUTABLE_ROOT_OWNER };
                    }
                    if (isSessionOwnerIdentity([match.lid], sock)) {
                        authMetrics.sessionHits++;
                        return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone: '' };
                    }
                }
            }
        }
    }

    return { ...denied, resolvedPhone: firstResolvedPhone };
}

// D2-5 (§2, cutover) — PRIMARY-মোডে গ্রাফ আগে: known পরিচয়ে গ্রাফ-উত্তরই
// সিদ্ধান্ত (blocked আগেই fail-closed — isBlockedIdentity, live-এর মতো);
// unknown-এ live-ফলব্যাক। shadow-মোডে আগের মতো live + লগ-মাত্র।
// mode কখনো এখানে বদলায় না (ফ্লিপ শুধু graphCutover.requestCutover,
// Tier-0 + audit)।
async function resolveSenderOwnerTier(senderId, sock = null, chatId = null, message = null) {
    try {
        const cutover = getGraphCutoverLazy();
        if (cutover?.isGraphPrimary()) {
            const denied = { isRoot: false, isOwner: false, isSuper: false, isSessionOwner: false, isDynamic: false, isBlocked: true, resolvedPhone: '' };
            const key = message?.key;
            if (key?.fromMe) {
                const selfBot = resolveSelfBotActor(sock);
                if ((selfBot.phone && isBlockedIdentity(selfBot.phone, selfBot.lid)) ||
                    (selfBot.lid && isBlockedIdentity('', selfBot.lid))) {
                    cutover.noteBlockedDenial();
                    return { ...denied, resolvedPhone: selfBot.phone || '' };
                }
            }
            const candidates = collectSafeSenderCandidates(senderId, message);
            for (let i = 0; i < candidates.length; i++) {
                if (isBlockedIdentity(candidates[i], candidates[i])) {
                    cutover.noteBlockedDenial();
                    return { ...denied };
                }
            }
            const g = cutover.graphTierAnswer(senderId, sock, chatId, message);
            if (g) { cutover.notePrimaryAnswer(); return g; }
            cutover.noteLiveFallback();
        }
    } catch {}
    const live = await resolveSenderOwnerTierLive(senderId, sock, chatId, message);
    try {
        const target = (message && message.key) ? message : (senderId || '');
        getGraphShadowLazy()?.shadowCheck(target, {
            site: 'isOwner.resolveSenderOwnerTier', mode: 'root',
            live: live.isRoot, liveIsOwner: live.isOwner, sock
        });
    } catch {}
    return live;
}

async function checkSudoCached(resolvedPhone = '', senderId = '') {
    if (settings.maya?.security?.strictOwnerOnly) return false;

    const checkId = resolvedPhone ? `${resolvedPhone}@s.whatsapp.net` : String(senderId || '').trim();
    const cacheKey = stripDevice(checkId);
    if (!cacheKey || isBlockedIdentity(checkId, senderId)) return false;

    const cached = sudoCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SUDO_CACHE_TTL_MS) return cached.ok;

    try {
        const isSudoFn = getIsSudoFn();
        if (!isSudoFn) return false;
        let ok = Boolean(await isSudoFn(checkId));
        if (!ok && senderId && !sameRawId(checkId, senderId)) {
            ok = Boolean(await isSudoFn(senderId));
        }
        setBoundedCache(sudoCache, cacheKey, { ok, ts: Date.now() }, MAX_SUDO_CACHE);
        return ok;
    } catch {
        return false;
    }
}

async function isRootSuperOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean(res.isRoot && !res.isBlocked);
}

/**
 * D1-1 (§1 Super Owner Lock) — CANONICAL isSuperOwner।
 * lib/isOwner.js-এর এই ফাংশনই Tier-0 (Root + Super) সিদ্ধান্তের একমাত্র
 * উৎস। settings.js:1059 (isSuperOwnerJid), main.js:887
 * (isSuperOwnerIdentity), commands/chatbot.js:542 (isSuperOwnerCaller),
 * lib/ownerAgent.js:197 (checkIsSuperOwner) — সবাই এর sync যমজ
 * isSuperOwnerSync-এ delegate করে; কেউ নিজের নিয়ম রাখে না।
 * সিদ্ধান্ত = resolveSenderOwnerTier-এর (isRoot || isSuper), blocked হলে
 * সবসময় false। Async-only পথ (sock দিয়ে LID→PN রেজোলিউশন, গ্রুপ
 * metadata) শুধু এই async ফাংশনেই থাকে — sync wrapper-রা সেটা পারে না,
 * তাই sync যমজ শুধু in-memory সিদ্ধান্ত-তল (root/super/blocked) কভার করে।
 */
async function isSuperOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean((res.isRoot || res.isSuper) && !res.isBlocked);
}

// D1-1 (§1) — isSuperOwner-এর SYNC যমজ: একই Tier-0 নিয়ম, শুধু
// in-memory ডেটা দিয়ে (root ফোন/LID, super-সেট, blocked-তালিকা, sock-এর
// নিজের পরিচয়)। কোনো নেটওয়ার্ক/ডিস্ক-রাইট নেই — তাই settings/main/
// chatbot/ownerAgent/selfHealer-এর sync কল-সাইট থেকে ডাকা যায়। Async
// canonical-এর LID→PN ও গ্রুপ-metadata পথ এখানে নেই; সেই সিদ্ধান্তের জন্য
// async isSuperOwner-ই কর্তৃপক্ষ (handleSingleMessage-এ isOwnerOrSudo
// backstop হিসেবে চলেই)।
function isSuperOwnerSync(senderId = '', altId = '', message = null, sock = null) {
    try {
        const key = message?.key;

        // (ক) fromMe — বটের নিজের মেসেজ: শুধু বটের নিজের পরিচয় root হলেই
        // true। খালি fromMe=true কখনোই যথেষ্ট নয় — এটাই selfHealer-এর
        // পুরোনো shortcut-বাগ ছিল (যেকোনো fromMe → "SuperOwner")।
        if (key?.fromMe) {
            const selfBot = resolveSelfBotActor(sock);
            if ((selfBot.phone && isBlockedIdentity(selfBot.phone, selfBot.lid)) ||
                (selfBot.lid && isBlockedIdentity('', selfBot.lid))) return false;
            const isGroupMsg = String(key.remoteJid || '').endsWith('@g.us');
            const isSelfSender = !senderId
                || sameRawId(senderId, selfBot.rawId)
                || sameRawId(senderId, selfBot.rawLid)
                || (isGroupMsg && Boolean(key.participant) && sameRawId(senderId, key.participant))
                || (!isGroupMsg && sameRawId(senderId, key.remoteJid));
            if (isSelfSender) return isRootIdentityRaw(selfBot.phone, selfBot.lid);
            // fromMe কিন্তু sender নিজে নয় — নিচের candidate-চেকে পড়বে।
        }

        const candidates = collectSafeSenderCandidates(senderId, message);
        // settings/ownerAgent শুধু (jid, lid) দেয় — altId আলাদা করে যোগ করো।
        const extraAlt = String(altId || '').trim();
        if (extraAlt && !extraAlt.endsWith('@g.us') && extraAlt !== 'status@broadcast' &&
            !candidates.includes(extraAlt)) candidates.push(extraAlt);
        if (!candidates.length) return false;

        // (খ) যেকোনো candidate ব্লকড হলে fail-closed (root কখনো ব্লকড নয় —
        // isBlockedIdentity root-কে false দেয়, তাই root-চেক আগে/পরে নিরাপদ)।
        for (let i = 0; i < candidates.length; i++) {
            if (isBlockedIdentity(candidates[i], candidates[i])) return false;
        }

        const { superPhones, rootLids } = getOwnerSnapshot();

        // (গ) Tier 0 — root ফোন / super-ফোন (বাস্তবে super-সেট = {root} মাত্র —
        // settings.js superOwnerNumbers frozen [ROOT_SUPER_OWNER])।
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (c.includes('@lid')) continue;
            const ph = cleanNumber(c);
            if (!ph) continue;
            if (isRootIdentityRaw(ph, '')) return true;
            if (superPhones.has(ph)) return true;
        }

        // (ঘ) Tier 0 — ভেরিফায়েড root LID (ownerIdentity.json + settings)।
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (!c.includes('@lid')) continue;
            const nl = normalizeLid(c);
            if (nl && rootLids.has(nl)) return true;
        }
        return false;
    } catch {
        return false;
    }
}

async function isSessionOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean(res.isSessionOwner && !res.isBlocked);
}

async function isDynamicOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean(res.isDynamic && !res.isBlocked);
}

async function isConfiguredOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean(res.isOwner && !res.isBlocked);
}

async function isStrictOwner(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    return Boolean(res.isOwner && !res.isBlocked);
}

async function getOwnerAuthTierLabel(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    if (res.isBlocked) return 'BLOCKED';
    if (res.isRoot) return 'ROOT';
    if (res.isSuper) return 'SUPER';
    if (res.isSessionOwner) return 'SESSION';
    if (res.isDynamic) return 'DYNAMIC';
    const sudo = await checkSudoCached(res.resolvedPhone, senderId);
    return sudo ? 'SUDO' : 'USER';
}

async function hasMinOwnerTier(senderId, minTier = 'SUDO', sock = null, chatId = null, message = null) {
    const label = await getOwnerAuthTierLabel(senderId, sock, chatId, message);
    const actualRank = TIER_LEVELS[label] ?? 0;
    const neededRank = typeof minTier === 'number'
        ? minTier
        : (TIER_LEVELS[String(minTier || 'SUDO').toUpperCase()] ?? 1);
    return actualRank >= neededRank;
}

async function isOwnerOrSudo(senderId, sock = null, chatId = null, message = null) {
    const res = await resolveSenderOwnerTier(senderId, sock, chatId, message);
    if (res.isBlocked) return false;
    if (res.isOwner) return true;
    return await checkSudoCached(res.resolvedPhone, senderId);
}

async function reportUnauthorizedAttempt(sock, { senderId = '', chatId = '', command = '', pushName = '', reason = '', fromMe = false } = {}) {
    try {
        if (!sock?.user || fromMe || !settings.maya?.security?.alertOwnerOnUnauthorizedCommand) return false;
        if (isRootIdentityRaw(senderId, senderId)) return false;

        const ownerJid = `${IMMUTABLE_ROOT_OWNER}@s.whatsapp.net`;
        const cleanSender = stripDevice(senderId || 'unknown');
        // D2-3 (§2, M-2(d)) — UID-ভিত্তিক dedupe-কী: একই ব্যক্তি ফোন
        // বনাম LID — দুই পরিচয়ে ব্যর্থ হলেও cooldown-এ একটাই অ্যালার্ট।
        let senderUid = '';
        try {
            const graphMod = require('./identityGraph');
            senderUid = graphMod?.resolveUid?.(senderId || '')?.uid || '';
        } catch {}
        const dedupeKey = `${senderUid || cleanSender}:${String(command || '').toLowerCase().slice(0, 40)}`;
        const now = Date.now();
        if (now - (unauthAlertCache.get(dedupeKey) || 0) < ALERT_COOLDOWN_MS) return false;
        setBoundedCache(unauthAlertCache, dedupeKey, now, MAX_ALERT_CACHE);

        const resolvedPhone = cleanNumber(senderId) || (senderId.includes('@lid') ? await resolvePhoneFromLid(sock, senderId) : '');
        const isGroup = String(chatId || '').endsWith('@g.us');
        const safeName = String(pushName || 'Unknown').replace(/[*_~`]/g, '').slice(0, 40);
        const timeStr = alertTimeFormatter ? alertTimeFormatter.format(new Date()) : new Date().toISOString();

        const alertText = [
            '╭─◈ 🛡️ *Ishak Ai • সিকিউরিটি অ্যালার্ট*',
            `│ ✦ *কমান্ড:* \`${String(command || 'unknown').slice(0, 60)}\``,
            `│ ✦ *ব্যক্তি:* ${safeName} (${resolvedPhone ? `\`+${resolvedPhone}\`` : cleanSender})`,
            `│ ✦ *স্থান:* ${isGroup ? `গ্রুপ (\`${chatId}\`)` : 'প্রাইভেট ইনবক্স'}`,
            reason ? `│ ✦ *কারণ:* ${String(reason).slice(0, 90)}` : '',
            `│ ✦ *সময়:* \`${timeStr}\``,
            '╰───────────────────◈'
        ].filter(Boolean).join('\n');

        const sent = await withTimeout(sock.sendMessage(ownerJid, { text: alertText }), NET_LOOKUP_TIMEOUT_MS, null);
        if (sent?.key?.id) {
            try { global.__MAYA_TRACK_BOT_OUTGOING__?.(ownerJid, sent.key.id); } catch {}
        }
        authMetrics.alertsSent++;
        return true;
    } catch {
        return false;
    }
}

function getOwnerSecurityDiagnostics() {
    const snap = getOwnerSnapshot();
    const blk = getBlockedSnapshot();
    return {
        rootSuperOwner: IMMUTABLE_ROOT_OWNER,
        rootSuperOwnerLid: IMMUTABLE_ROOT_LID,
        superOwnerCount: snap.superPhones.size,
        totalActiveOwners: snap.allOwnerPhones.size,
        verifiedRootLids: snap.rootLids.size,
        hardBlockedCount: blk.phones.size + blk.lids.size,
        strictChatbotLock: Boolean(settings.maya?.security?.strictOwnerChatbotLock),
        metrics: { ...authMetrics },
        caches: {
            lidPhone: lidPhoneCache.size,
            groupOwners: groupOwnerCache.size,
            sudo: sudoCache.size,
            alerts: unauthAlertCache.size
        }
    };
}

module.exports = isOwnerOrSudo;
module.exports.TIER_LEVELS = TIER_LEVELS;
module.exports.hasMinOwnerTier = hasMinOwnerTier;
module.exports.isRootSuperOwner = isRootSuperOwner;
// isRootOwner — isRootSuperOwner-এর স্পষ্ট নামের অ্যালিয়াস (ডুপ্লিকেট ফাংশন নয়,
// একই লজিক পুনঃব্যবহার — zero-duplication নীতি মেনে)। Root Super Owner একমাত্র
// identity যার সব সেশনে গ্লোবাল অথরিটি থাকে — এটি isSessionOwner থেকে সম্পূর্ণ আলাদা।
module.exports.isRootOwner = isRootSuperOwner;
module.exports.isSessionOwner = isSessionOwner;
// getActiveSessionOwnerEntries এক্সপোর্ট করা হলো যাতে অন্য মডিউল (যেমন ভবিষ্যতের
// tenantManager.js) প্রয়োজনে sock-স্কোপড entries সরাসরি পড়তে পারে, কখনো পুরোনো
// বাগি গ্লোবাল-এগ্রিগেশন বিহেভিয়ারে ফিরে যাওয়ার দরকার না পড়ে।
module.exports.getActiveSessionOwnerEntries = getActiveSessionOwnerEntries;
module.exports.isConfiguredOwner = isConfiguredOwner;
module.exports.isSuperOwner = isSuperOwner;
// D1-1 (§1): sync যমজ — সব sync wrapper (settings/main/chatbot/
// ownerAgent/selfHealer) এখানেই delegate করে।
module.exports.isSuperOwnerSync = isSuperOwnerSync;
module.exports.isDynamicOwner = isDynamicOwner;
module.exports.isStrictOwner = isStrictOwner;
module.exports.isOwnerSyncFast = isOwnerSyncFast;
module.exports.getOwnerAuthTierLabel = getOwnerAuthTierLabel;
module.exports.isBlockedIdentity = isBlockedIdentity;
module.exports.resolveSenderOwnerTier = resolveSenderOwnerTier;
module.exports.reportUnauthorizedAttempt = reportUnauthorizedAttempt;
module.exports.getOwnerSecurityDiagnostics = getOwnerSecurityDiagnostics;
module.exports.invalidateOwnerIdentityCache = invalidateOwnerIdentityCache;
module.exports.resetSavedOwnerLids = resetSavedOwnerLids;
module.exports.clearOwnerCaches = clearOwnerCaches;
