/**
 * PRIME MONIR • Maya v1.0.0 — Multi-Tenant Identity Isolation Manager (Round 3)
 *
 * উদ্দেশ্য: প্রতিটি প্যায়ার্ড সেশন (Root নিজের বট, অথবা Rakib-এর মতো অন্য কারো
 * সাব-বট) একটি স্বতন্ত্র "tenant" — প্রতিটির নিজস্ব প্রোফাইল, কন্টাক্ট লিস্ট ও
 * মেমোরি আলাদা ফোল্ডারে থাকবে, কখনো একে অপরের সাথে মিশবে না।
 *
 * - tenantId = ওই সেশনের নিজস্ব (verified sock.user.id থেকে পাওয়া) ফোন নম্বর —
 *   Root-এর জন্য বিশেষ 'root' tenantId ব্যবহার করা হয় (স্থায়ী, readable)।
 * - data/tenants/<tenantId>/profile.json — প্রোফাইল (bio + pushName)।
 *   BUGFIX-3: ownerDisplayName কখনো sock.user.name/pushName থেকে আসে না —
 *   শুধু verified পথে (setOwnerDisplayName — .setname/.myname/ask-once উত্তর)
 *   সেট হয়, সাথে ownerDisplayNameVerified: true স্ট্যাম্প থাকে।
 * - জিরো আইডেন্টিটি লিক: non-root tenant-এর জন্য কখনো "Prime Monir" নাম পড়ে না —
 *   খালি/ইমোজি-শুধু নাম হলে নিরপেক্ষ "আমার বস" ফলব্যাক ব্যবহার হয়।
 * - অ্যান্টি-স্পুফিং: শুধুমাত্র ভেরিফায়েড fromMe/self-chat/session-owner মেসেজ
 *   থেকেই প্রোফাইল আপডেট হতে পারে — অন্য কোনো ইউজার নিজেকে "owner" দাবি করে বসের
 *   প্রোফাইল বদলাতে পারবে না।
 */

const fs = require('fs');
const path = require('path');

// Stage 3 Phase A (A2) — একমাত্র low-level লেখার পথ lib/mayaAtomicStore.js
// (tmp -> fsync -> rename + .bak)। mayaAtomicStore কোনো Maya মডিউল require
// করে না, তাই টপ-লেভেল require-এ cycle নেই। try/catch গার্ডটি ইচ্ছাকৃত:
// S6-এর vm-extract টেস্ট require-কে allowlist-stub দিয়ে লোড করে, সেখানে
// './mayaAtomicStore' অচেনা id — গার্ড না থাকলে মডিউল লোডই হতো না।
// প্রোডাকশনে store সবসময় লোড হয়; null হলে atomicWriteJson ব্যর্থ (false)
// আর readJsonSafe পুরোনো inline-পড়ায় ফেরে (শুধু পড়া — লেখার কপি নয়)।
const mayaAtomicStore = (() => {
    try { return require('./mayaAtomicStore'); } catch { return null; }
})();

// C-15 (Stage 1 S6, H4 env-first) — settings লোড-ব্যর্থতা ফ্ল্যাগ (IIFE-র
// আগেই declare করতে হয় — নইলে TDZ)। settings লোড ব্যর্থ হলে শুধু তখনই
// শেষ-অবলম্বন root-phone fallback ব্যবহার হয়।
let settingsLoadFailed = false;
let rootFallbackWarned = false;

const settings = (() => {
    try { return require('../settings'); } catch { settingsLoadFailed = true; return {}; }
})();

const sessionManager = (() => {
    try { return require('./sessionManager'); } catch { return {}; }
})();

const TENANTS_ROOT_DIR = path.join(process.cwd(), 'data', 'tenants');
const ROOT_TENANT_ID = 'root';
const NEUTRAL_OWNER_LABEL = 'আমার বস';
// C-15 (Stage 1 S6, H4 env-first) — শেষ-অবলম্বন root-phone fallback। শুধু
// settings লোড ব্যর্থ হলে ব্যবহার হয় (নিচে resolveTenantIdentity দেখুন);
// settings লোড হয়েছে কিন্তু isRootSuperOwner নেই, এমন হলে fail-closed।
const ROOT_PHONE_FALLBACK = '8801869332798';

function normalizePhone(raw = '') {
    if (typeof sessionManager.normalizePhone === 'function') return sessionManager.normalizePhone(raw);
    return String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function normalizeLid(raw = '') {
    if (typeof sessionManager.normalizeLid === 'function') return sessionManager.normalizeLid(raw);
    return String(raw || '').trim().toLowerCase();
}

// Stage 3 Phase A (A2, M-3) — lib/mayaAtomicStore.js-এ delegate।
// সিগনেচার, true/false রিটার্ন ও বাইরের আচরণ অপরিবর্তিত; envelope:false
// বলে legacy ফাইলের byte-আকৃতি হুবহু আগের মতো থাকে।
function atomicWriteJson(filePath, data) {
    try {
        if (!mayaAtomicStore) throw new Error('mayaAtomicStore অনুপস্থিত');
        return mayaAtomicStore.atomicWriteJson(filePath, data, { envelope: false });
    } catch (e) {
        console.warn('[tenantManager] atomicWriteJson ব্যর্থ:', e?.message || e);
        return false;
    }
}

// Stage 3 Phase A (A2, M-3) — lib/mayaAtomicStore.readJson-এ delegate।
// নতুন আচরণ: corrupt ফাইল হলে `${filePath}.bak` থেকে ফেরত (আগে শুধু
// fallback ফিরত); .bak-ও fail হলে fallback — purge নয়।
function readJsonSafe(filePath, fallback = null) {
    if (mayaAtomicStore) return mayaAtomicStore.readJson(filePath, fallback);
    // Store অনুপস্থিত (শুধু S6-এর vm-extract) — পুরোনো inline-পড়া।
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

/**
 * একটি নাম কি "শূন্য/ইমোজি-শুধু/অর্থহীন" — অর্থাৎ প্রদর্শনের অযোগ্য? নাম থেকে সব
 * ইমোজি ও হোয়াইটস্পেস বাদ দিয়ে যদি কোনো প্রকৃত অক্ষর/সংখ্যা না বাঁচে, তাহলে true।
 */
function isEmptyOrEmojiOnlyName(name = '') {
    const stripped = String(name || '')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}️]/gu, '')
        .replace(/\s+/g, '')
        .trim();
    return stripped.length === 0;
}

/**
 * sock থেকে এই সেশনের verified identity বের করে: { tenantId, phone, lid, isRoot }
 * tenantId সবসময় phone-ভিত্তিক (Root-এর জন্য বিশেষভাবে 'root')।
 */
function resolveTenantIdentity(sock = null) {
    const phone = normalizePhone(sock?.user?.id || sock?.authState?.creds?.me?.id || sock?.sessionPhone || '');
    const lid = normalizeLid(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');
    if (!phone && !lid) return null;

    // C-15 (Stage 1 S6, H4 env-first): settings.isRootSuperOwner-ই primary।
    // Hardcoded root-phone fallback শুধু settings লোড ব্যর্থ হলে — settings
    // লোড হয়েছে কিন্তু ফাংশন নেই, এমন হলে fail-closed (isRoot=false),
    // কখনোই হার্ডকোডেড নম্বরে ভরসা নয়। Fallback ব্যবহার হলে একবার LOUD warn।
    let isRoot;
    if (typeof settings.isRootSuperOwner === 'function') {
        isRoot = settings.isRootSuperOwner(phone, lid);
    } else if (settingsLoadFailed) {
        if (!rootFallbackWarned) {
            rootFallbackWarned = true;
            console.warn('[tenantManager][C-15] settings লোড ব্যর্থ — root শনাক্তকরণে শেষ-অবলম্বন fallback ব্যবহার হচ্ছে; settings/.env যাচাই করুন।');
        }
        isRoot = phone === ROOT_PHONE_FALLBACK;
    } else {
        isRoot = false;
    }

    const tenantId = isRoot ? ROOT_TENANT_ID : (phone || lid.replace(/[^a-z0-9]/gi, '_'));
    return { tenantId, phone, lid, isRoot };
}

function getTenantDir(tenantId) {
    return path.join(TENANTS_ROOT_DIR, String(tenantId || 'unknown'));
}

function getProfilePath(tenantId) {
    return path.join(getTenantDir(tenantId), 'profile.json');
}

/**
 * এই tenant-এর জন্য ডিফল্ট/খালি প্রোফাইল — কখনোই "Prime Monir" হার্ডকোড করে না।
 */
function buildDefaultProfile(identity) {
    return {
        tenantId: identity.tenantId,
        phone: identity.phone,
        lid: identity.lid,
        isRoot: identity.isRoot,
        // Root নিজে নিজের নাম বলতে পারে brand.botName থেকে; non-root tenant-এর
        // জন্য কখনো সেই নাম এখানে বসে না — শুধু নিরপেক্ষ লেবেল।
        ownerDisplayName: identity.isRoot ? '' : NEUTRAL_OWNER_LABEL,
        // D4-6 (Final Directive §4) — white-label card title for this
        // tenant. '' = use the default brand title; a non-empty value
        // is shown in card headers ONLY when settings ui.whiteLabel is
        // ON. The footer + .owner "Powered by PRIME MONIR" never change.
        displayTitle: '',
        pushName: '',
        bio: '',
        createdAt: Date.now(),
        updatedAt: Date.now()
    };
}

/**
 * প্রোফাইল পড়ে — না থাকলে ডিফল্ট তৈরি করে ডিস্কে সেভ করে রিটার্ন করে।
 */
function getOrCreateProfile(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return null;
    const profilePath = getProfilePath(identity.tenantId);
    const existing = readJsonSafe(profilePath);
    if (existing && typeof existing === 'object') return existing;
    const fresh = buildDefaultProfile(identity);
    atomicWriteJson(profilePath, fresh);
    return fresh;
}

/**
 * অ্যান্টি-স্পুফিং গার্ড: শুধুমাত্র fromMe (বট নিজে থেকে পাঠানো/সেল্ফ-চ্যাট) অথবা
 * ভেরিফায়েড সেশন-ওনার মেসেজ থেকেই প্রোফাইল identity আপডেট করা অনুমোদিত।
 * অন্য কোনো ইউজার (এমনকি গ্রুপে "আমি তোমার মালিক" টাইপ দাবি করলেও) কখনোই
 * প্রোফাইল বদলাতে পারবে না।
 */
function isAuthorizedToUpdateProfile(message = {}, senderId = '', sock = null) {
    if (message?.key?.fromMe) return true;
    try {
        const isOwner = require('./isOwner');
        if (typeof isOwner.isSessionOwner === 'function') {
            // isSessionOwner async — কিন্তু sync fast-path isOwnerSyncFast ব্যবহার করা যায়
        }
        if (typeof isOwner.isOwnerSyncFast === 'function') {
            return Boolean(isOwner.isOwnerSyncFast(senderId, '', message, sock));
        }
    } catch {}
    return false;
}

/**
 * sock.user.name / verifiedName / bio থেকে প্রোফাইল আপডেট করে — কিন্তু শুধুমাত্র
 * isAuthorizedToUpdateProfile() true হলে। খালি/ইমোজি-শুধু নাম কখনো সেভ হয় না
 * (সেক্ষেত্রে আগের মান বা নিরপেক্ষ লেবেল অক্ষত থাকে)।
 * BUGFIX-3: pushName/bio সেভ হয়, কিন্তু ownerDisplayName কখনো এখান থেকে
 * লেখা হয় না — WhatsApp pushName ("Chup Kor"-জাতীয় যেকোনো নাম) যেন
 * কখনোই ওনার-নাম হিসেবে প্রম্পটে না যায়। ownerDisplayName শুধু
 * setOwnerDisplayName() (verified পথ) দিয়ে বদলায়।
 */
function syncProfileFromSock(sock, { message = null, senderId = '', pushName = '', bio = '' } = {}) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return null;

    if (message && !isAuthorizedToUpdateProfile(message, senderId, sock)) {
        // অননুমোদিত সোর্স থেকে identity পরিবর্তনের চেষ্টা — চুপচাপ উপেক্ষা, স্পুফিং ব্লকড।
        return getOrCreateProfile(sock);
    }

    const profilePath = getProfilePath(identity.tenantId);
    const current = readJsonSafe(profilePath) || buildDefaultProfile(identity);

    const candidateName = String(sock?.user?.name || sock?.user?.verifiedName || pushName || '').trim();
    if (candidateName && !isEmptyOrEmojiOnlyName(candidateName)) {
        // শুধু pushName ফিল্ড আপডেট — ownerDisplayName এখানে ছোঁয়া হয় না (BUGFIX-3)।
        current.pushName = candidateName;
    }

    const candidateBio = String(bio || '').trim();
    if (candidateBio) current.bio = candidateBio.slice(0, 200);

    current.phone = identity.phone;
    current.lid = identity.lid;
    current.isRoot = identity.isRoot;
    current.updatedAt = Date.now();

    atomicWriteJson(profilePath, current);
    return current;
}

/**
 * এই tenant-এর owner-কে কী নামে ডাকা উচিত (বটের নিজস্ব পরিচয় বিবৃতিতে ব্যবহারের জন্য)।
 * Root হলে brand.botName/ownerName ব্যবহার হয়; non-root হলে কখনো সেটা হয় না —
 * প্রোফাইলে সেভ করা প্রকৃত নাম থাকলে তা, নাহলে নিরপেক্ষ "আমার বস"।
 */
function getOwnerDisplayLabel(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return NEUTRAL_OWNER_LABEL;
    if (identity.isRoot) {
        try {
            const id = require('./mayaCore').getIdentity?.();
            if (id?.ownerName) return id.ownerName;
        } catch {}
        return 'প্রাইম মনির';
    }
    const profile = getOrCreateProfile(sock);
    if (profile?.ownerDisplayName && !isEmptyOrEmojiOnlyName(profile.ownerDisplayName)) {
        return profile.ownerDisplayName;
    }
    return NEUTRAL_OWNER_LABEL;
}

// ============================================================================
// STAGE 1 S16b — sub-session owner onboarding (Prime-এর নির্দেশ 2026-11-29):
// নামবিহীন sub-session-এর owner-কে Self-Chat-এ একবার "বস, আপনার নাম কী?"
// জিজ্ঞেস করা + উত্তর সেভ করা + সেই সেশনের ownerName হিসেবে ব্যবহার করা।
//
// ডিজাইন-সিদ্ধান্ত (S16-এর খোলা প্রশ্নের উত্তর):
//  * READ-ONLY রেজোলিউশন — getOwnerDisplayLabel() প্রতি প্রম্পট-বিল্ডে
//    getOrCreateProfile() দিয়ে ডিস্কে প্রোফাইল লিখে ফেলে (side-effect +
//    খরচ), তাই প্রম্পট-পাথে সেটা ব্যবহার করা যায় না। নিচের
//    readOwnerDisplayName()/getOwnerDisplayLabelReadOnly() শুধু প্রোফাইল
//    ফাইল থাকলে পড়ে, কখনো তৈরি/লেখে না; সাথে ছোট in-memory cache
//    (tenantId -> { name, mtimeMs }, mtime বদলালে cache বাতিল — লেখার পর
//    stale রিড অসম্ভব)। লেখা হয় শুধু স্পষ্ট owner-অ্যাকশনে
//    (setOwnerDisplayName — Self-Chat-এ নামের উত্তর)।
//  * ASK-ONCE state ডিস্কে — শুধু in-memory হলে বট রিস্টার্টে আবার জিজ্ঞেস
//    করত (exactly-once ভাঙত)। তাই per-tenant
//    data/tenants/<tenantId>/owner_name_ask.json (S21-এর
//    broadcast_pending.json-এর মতোই; S0-তে data/tenants/ gitignored) +
//    in-memory set। requestOwnerNameAsk() এক ফাংশনে check+mark করে।
//  * ownerIntentRouter-এর pending-key পুনঃব্যবহার করা হয়নি — সেগুলো
//    in-memory, per-chat+sender, TTL-সহ; ask-once tenant-লেভেল ও স্থায়ী।
// ============================================================================

const OWNER_NAME_MAX_LENGTH = 40;
const OWNER_NAME_ASK_TEXT = 'বস, আপনার নাম কী?';
// In-memory cache: tenantId -> { name: string|null, mtimeMs: number }।
// mtime-ভিত্তিক invalidation — ফাইল বদলালে পরের রিডে নতুন মান আসে।
const ownerNameCache = new Map();
// In-memory ask-state: tenantId -> true (একবার জিজ্ঞেস করা হয়েছে)।
const ownerNameAskedCache = new Set();

// tenantId দিয়ে ডিস্ক-পাথ বানানো হয় — traversal গার্ড (setOwnerDisplayName
// সরাসরি tenantId নেয়, sock নয়)।
function isSafeTenantId(tid = '') {
    const s = String(tid || '').trim();
    if (!s || s === '.' || s === '..' || s === 'unknown') return false;
    if (/[/\\]/.test(s)) return false;
    return true;
}

function getOwnerNameAskPath(tenantId) {
    return path.join(getTenantDir(tenantId), 'owner_name_ask.json');
}

// non-root tenant কখনো root-এর নাম নিজের নাম হিসেবে সেভ করতে পারবে না
// (zero identity leak — tenantManager-এর মূল নীতি)।
function isProtectedRootName(name = '') {
    const clean = String(name || '').trim();
    return /prime\s*monir/i.test(clean) || /প্রাইম\s*মনির/.test(clean);
}

/**
 * নাম validate + normalize করে — বৈধ হলে পরিষ্কার নাম, নাহলে null।
 * বাতিল: খালি/শুধু-হোয়াইটস্পেস, ইমোজি-শুধু, 40 অক্ষরের বেশি, মাল্টি-লাইন,
 * কমান্ড-সদৃশ (., /, ! দিয়ে শুরু), প্রশ্ন/বাক্য (?, । থাকলে — নাম নয়),
 * non-root-এর ক্ষেত্রে root-এর সুরক্ষিত নাম।
 */
function validateOwnerDisplayName(name = '', tenantId = '') {
    const raw = String(name || '').trim();
    if (!raw) return null;
    if (/[\r\n]/.test(raw)) return null;
    const clean = raw.replace(/\s+/g, ' ');
    if (!clean || clean.length > OWNER_NAME_MAX_LENGTH) return null;
    if (isEmptyOrEmojiOnlyName(clean)) return null;
    if (/^[./!]/.test(clean)) return null;
    if (/[?।]/.test(clean)) return null;
    if (String(tenantId || '') !== ROOT_TENANT_ID && isProtectedRootName(clean)) return null;
    return clean;
}

/**
 * এই tenant-এর ownerDisplayName সেট করে (S16b নতুন setter)।
 * setBotDisplayName থেকে আলাদা field — ওটা বটের নিজের ডিসপ্লে-নাম, এটা
 * OWNER-কে কী নামে ডাকা হবে। tenantId সরাসরি নেয় (sock নয় — টেস্টযোগ্য;
 * কলার self-chat শাখায় identity একবার resolve করে)।
 * বৈধ হলে আপডেটেড প্রোফাইল, অবৈধ হলে null (কোনো লেখা হয় না)।
 */
function setOwnerDisplayName(tenantId, name = '') {
    if (!isSafeTenantId(tenantId)) return null;
    const clean = validateOwnerDisplayName(name, tenantId);
    if (!clean) return null;

    const profilePath = getProfilePath(tenantId);
    const current = readJsonSafe(profilePath) || {
        tenantId: String(tenantId),
        phone: '',
        lid: '',
        isRoot: String(tenantId) === ROOT_TENANT_ID,
        pushName: '',
        bio: '',
        createdAt: Date.now()
    };
    current.ownerDisplayName = clean;
    // BUGFIX-3 — verified স্ট্যাম্প: এই নাম Tier-0/Tier-1 ওনার নিজে সেট
    // করেছেন (.setname/.myname/ask-once উত্তর) — শুধু এই নামই প্রম্পটে
    // ওনার-নাম হিসেবে ব্যবহার হয়। pushName/learn থেকে আসা নামে এই ফ্ল্যাগ
    // থাকে না, তাই readOwnerDisplayName সেগুলোকে গণ্য করে না।
    current.ownerDisplayNameVerified = true;
    current.updatedAt = Date.now();
    if (!atomicWriteJson(profilePath, current)) return null;
    try {
        const mtimeMs = fs.statSync(profilePath).mtimeMs;
        ownerNameCache.set(String(tenantId), { name: clean, mtimeMs });
    } catch {}
    return current;
}

/**
 * D4-6 (Final Directive §4, M-4(d)) — এই tenant-এর white-label কার্ড
 * টাইটেল সেট করে। এক লাইন, সর্বোচ্চ 40 অক্ষর (OWNER_NAME_MAX_LENGTH);
 * খালি স্ট্রিং দিলে ডিফল্ট ব্র্যান্ড টাইটেলে ফেরত যায় (clear)।
 * বৈধ হলে আপডেটেড প্রোফাইল, অবৈধ tenantId হলে null (কোনো লেখা হয় না)।
 * Auth কলারের দায়িত্ব (setOwnerDisplayName-এর মতোই) — শুধু সেশন-ওনার/
 * রুটই নিজের tenant-এর displayTitle বদলাতে পারে।
 */
function setDisplayTitle(tenantId, title = '') {
    if (!isSafeTenantId(tenantId)) return null;
    const clean = String(title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, OWNER_NAME_MAX_LENGTH);

    const profilePath = getProfilePath(tenantId);
    const current = readJsonSafe(profilePath) || {
        tenantId: String(tenantId),
        phone: '',
        lid: '',
        isRoot: String(tenantId) === ROOT_TENANT_ID,
        pushName: '',
        bio: '',
        createdAt: Date.now()
    };
    current.displayTitle = clean;
    current.updatedAt = Date.now();
    if (!atomicWriteJson(profilePath, current)) return null;
    return current;
}

/**
 * D4-6 — READ-ONLY: প্রোফাইল ফাইল থাকলে displayTitle পড়ে, না থাকলে ''।
 * কখনো ফাইল তৈরি/লেখে না — কার্ড-রেন্ডার পাথে ব্যবহারের জন্য নিরাপদ।
 */
function getDisplayTitle(tenantId) {
    if (!isSafeTenantId(tenantId)) return '';
    const profile = readJsonSafe(getProfilePath(tenantId));
    if (!profile || typeof profile.displayTitle !== 'string') return '';
    return profile.displayTitle.replace(/[\r\n]+/g, ' ').trim().slice(0, OWNER_NAME_MAX_LENGTH);
}

/**
 * READ-ONLY: প্রোফাইল ফাইল থাকলে ownerDisplayName পড়ে, না থাকলে null।
 * কখনো ফাইল তৈরি/লেখে না — প্রম্পট-বিল্ড পাথে ব্যবহারের জন্য নিরাপদ।
 * ছোট in-memory cache (mtime-ভিত্তিক invalidation)।
 * BUGFIX-3: শুধু VERIFIED নাম ফেরত দেয় (ownerDisplayNameVerified === true)।
 * পুরনো প্রোফাইলে pushName থেকে লিক হওয়া নাম (ফ্ল্যাগ ছাড়া) এখানে null
 * হয় — প্রম্পটে আর কখনো "Chup Kor"-জাতীয় নাম ওনার-নাম হিসেবে যায় না।
 */
function readOwnerDisplayName(tenantId) {
    if (!isSafeTenantId(tenantId)) return null;
    const tid = String(tenantId);
    const profilePath = getProfilePath(tid);
    let mtimeMs = -1;
    try { mtimeMs = fs.statSync(profilePath).mtimeMs; } catch { ownerNameCache.delete(tid); return null; }
    const cached = ownerNameCache.get(tid);
    if (cached && cached.mtimeMs === mtimeMs) return cached.name;
    const profile = readJsonSafe(profilePath);
    const name = (profile && typeof profile.ownerDisplayName === 'string'
        && profile.ownerDisplayName.trim()
        && !isEmptyOrEmojiOnlyName(profile.ownerDisplayName)
        && profile.ownerDisplayNameVerified === true)
        ? profile.ownerDisplayName.trim()
        : null;
    ownerNameCache.set(tid, { name, mtimeMs });
    if (ownerNameCache.size > 200) ownerNameCache.delete(ownerNameCache.keys().next().value);
    return name;
}

/**
 * BUGFIX-3 — READ-ONLY: এই সেশনের VERIFIED ওনার-নাম (প্রম্পটের জন্য)।
 * নাম সেট না থাকলে '' — কলার তখন নিরাপদ জেনেরিক পরিচয় ব্যবহার করবে
 * ("আমি মায়া, পার্সোনাল অ্যাসিস্ট্যান্ট"), কখনো pushName/অনুমান নয়।
 */
function getVerifiedOwnerDisplayName(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return '';
    return readOwnerDisplayName(identity.tenantId) || '';
}

/**
 * READ-ONLY per-session owner লেবেল — getOwnerDisplayLabel()-এর মতোই, কিন্তু
 * ডিস্ক-রাইট ছাড়া। Root: mayaCore identity / 'প্রাইম মনির' (ডিফল্ট)।
 * নামবিহীন sub-session: নিরপেক্ষ "আমার বস"।
 */
function getOwnerDisplayLabelReadOnly(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return NEUTRAL_OWNER_LABEL;
    if (identity.isRoot) {
        try {
            const id = require('./mayaCore').getIdentity?.();
            if (id?.ownerName) return id.ownerName;
        } catch {}
        return 'প্রাইম মনির';
    }
    return readOwnerDisplayName(identity.tenantId) || NEUTRAL_OWNER_LABEL;
}

/**
 * B10 (Phase B) — read-only per-session owner contact (Q8: canonicalize
 * the EXISTING phone/lid/ownerDisplayName — NO new fields). Never writes
 * to disk: resolveTenantIdentity is pure and readOwnerDisplayName only
 * reads an existing profile file. Returns { phone, lid,
 * ownerDisplayName } (empty strings when unknown; a nameless non-root
 * session reports '' — the display fallback 'আমার বস' belongs to the
 * label functions, not to this raw contact).
 */
function getSessionOwnerContact(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return { phone: '', lid: '', ownerDisplayName: '' };
    let ownerDisplayName = '';
    if (identity.isRoot) {
        try {
            const id = require('./mayaCore').getIdentity?.();
            if (id?.ownerName) ownerDisplayName = id.ownerName;
        } catch {}
        if (!ownerDisplayName) ownerDisplayName = 'প্রাইম মনির';
    } else {
        ownerDisplayName = readOwnerDisplayName(identity.tenantId) || '';
    }
    return { phone: identity.phone || '', lid: identity.lid || '', ownerDisplayName };
}

// ---- ask-once state (per-tenant, persisted) --------------------------------

function hasOwnerNameBeenAsked(tenantId) {
    if (!isSafeTenantId(tenantId)) return false;
    const tid = String(tenantId);
    if (ownerNameAskedCache.has(tid)) {
        // ফাইলই সত্যের উৎস — ফাইল মুছে গেলে (data wipe) cache-এর পুরোনো
        // true ভরসা করা যায় না; তখন আবার জিজ্ঞেস করা যায়।
        if (fs.existsSync(getOwnerNameAskPath(tid))) return true;
        ownerNameAskedCache.delete(tid);
        return false;
    }
    const rec = readJsonSafe(getOwnerNameAskPath(tid));
    if (rec && rec.asked === true) {
        ownerNameAskedCache.add(tid);
        return true;
    }
    return false;
}

function markOwnerNameAsked(tenantId) {
    if (!isSafeTenantId(tenantId)) return false;
    const ok = atomicWriteJson(getOwnerNameAskPath(tenantId), { asked: true, askedAt: Date.now() });
    if (ok) ownerNameAskedCache.add(String(tenantId));
    return ok;
}

/**
 * এই সেশনে নামের প্রশ্ন পাঠানো উচিত কি না — একবারই true দেয়: শুধু
 * non-root + নাম নেই + আগে জিজ্ঞেস করা হয়নি। true হলে asked-state
 * সাথে সাথে persist করে (একই কলে claim করা হয় — দুবার জিজ্ঞেস হয় না)।
 */
function requestOwnerNameAsk(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity || identity.isRoot) return false;
    if (readOwnerDisplayName(identity.tenantId)) return false;
    if (hasOwnerNameBeenAsked(identity.tenantId)) return false;
    return markOwnerNameAsked(identity.tenantId);
}

/**
 * নামের উত্তরের অপেক্ষায় আছে কি না: non-root + নাম এখনো নেই + জিজ্ঞেস
 * করা হয়েছে (অর্থাৎ owner-এর পরের Self-Chat উত্তর নাম হিসেবে নেওয়া হবে)।
 */
function isOwnerNameReplyPending(sock) {
    const identity = resolveTenantIdentity(sock);
    if (!identity || identity.isRoot) return false;
    if (readOwnerDisplayName(identity.tenantId)) return false;
    return hasOwnerNameBeenAsked(identity.tenantId);
}

// টেস্ট/রিসেট হেল্পার — ask-state মুছে ফেলে (নাম মোছে না)।
function clearOwnerNameAsk(tenantId) {
    if (!isSafeTenantId(tenantId)) return false;
    try { fs.unlinkSync(getOwnerNameAskPath(tenantId)); } catch {}
    ownerNameAskedCache.delete(String(tenantId));
    return true;
}

/**
 * .mybot <name> কমান্ডের জন্য — এই নির্দিষ্ট টেন্যান্ট-বটের নিজস্ব ডিসপ্লে-নাম সেট
 * করে (owner কে ডাকার নাম থেকে আলাদা — এটা বট নিজেকে কী নামে পরিচয় দেবে)।
 * একই অ্যান্টি-স্পুফিং গার্ড প্রযোজ্য।
 */
function setBotDisplayName(sock, name = '', { message = null, senderId = '' } = {}) {
    const identity = resolveTenantIdentity(sock);
    if (!identity) return null;
    if (message && !isAuthorizedToUpdateProfile(message, senderId, sock)) return getOrCreateProfile(sock);

    const clean = String(name || '').trim();
    if (!clean || isEmptyOrEmojiOnlyName(clean)) return getOrCreateProfile(sock);

    const profilePath = getProfilePath(identity.tenantId);
    const current = readJsonSafe(profilePath) || buildDefaultProfile(identity);
    current.botDisplayName = clean.slice(0, 60);
    current.updatedAt = Date.now();
    atomicWriteJson(profilePath, current);
    return current;
}

function getTenantDataPath(sock, ...segments) {
    const identity = resolveTenantIdentity(sock);
    const tenantId = identity ? identity.tenantId : 'unknown';
    return path.join(getTenantDir(tenantId), ...segments);
}

module.exports = {
    ROOT_TENANT_ID,
    NEUTRAL_OWNER_LABEL,
    OWNER_NAME_MAX_LENGTH,
    OWNER_NAME_ASK_TEXT,
    resolveTenantIdentity,
    getTenantDir,
    getTenantDataPath,
    getOrCreateProfile,
    syncProfileFromSock,
    setBotDisplayName,
    setOwnerDisplayName,
    // D4-6 — white-label card title (setter/getter).
    setDisplayTitle,
    getDisplayTitle,
    validateOwnerDisplayName,
    readOwnerDisplayName,
    // BUGFIX-3 — প্রম্পটের জন্য verified ওনার-নাম (read-only)।
    getVerifiedOwnerDisplayName,
    getOwnerDisplayLabelReadOnly,
    getSessionOwnerContact,
    requestOwnerNameAsk,
    isOwnerNameReplyPending,
    hasOwnerNameBeenAsked,
    markOwnerNameAsked,
    clearOwnerNameAsk,
    isAuthorizedToUpdateProfile,
    isEmptyOrEmojiOnlyName,
    getOwnerDisplayLabel,
    atomicWriteJson,
    readJsonSafe
};
