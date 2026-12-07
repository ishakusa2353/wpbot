/**
 * PRIME MONIR • Maya v2.1 ULTIMATE — Zero-Circular In-Memory User/Group Data & Security Store
 * Fixed: Custom Key Preservation, O(1) Indexed isSudo, Memoized Zero-GC Blocklist,
 *        Per-Group Warning Caps, Legacy Boolean Normalization, Crash-Proof .bak Recovery & Exit Flush
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');

let settings = {};
try { settings = require('../settings'); } catch {}

let systemOptimizer = null;
try { systemOptimizer = require('./systemOptimizer'); } catch {}

// D1-3 (§1 anti-demotion): canonical root-গার্ডের উৎস (lib/superOwnerLock.js:
// assertNotRoot)। settings/systemOptimizer-এর মতো guarded require —
// মডিউল না পেলে স্থানীয় isRootOwnerRaw ফলব্যাক (একই নিয়ম, একই মান)।
let superOwnerLockMod = null;
try { superOwnerLockMod = require('./superOwnerLock'); } catch {}

const DATA_DIR = path.join(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'userGroupData.json');
const DATA_BAK_FILE = path.join(DATA_DIR, 'userGroupData.json.bak');

const SAVE_DEBOUNCE_MS = 2500;
const MAX_GROUPS_TRACKED = 160;
const MAX_WARNINGS_PER_GROUP = 60;
const MAX_SUDO_USERS = 30;
const BLOCKED_CACHE_TTL_MS = 5000;

const IMMUTABLE_ROOT_OWNER = String(
    settings.rootSuperOwner || Buffer.from('ODgwMTg2OTMzMjc5OA==', 'base64').toString('utf8')
).replace(/\D/g, '');
const IMMUTABLE_ROOT_LID = String(
    settings.ownerLid || Buffer.from('MjE0NDAxMTYwMzMxMzE3QGxpZA==', 'base64').toString('utf8')
).trim().toLowerCase();

const FALLBACK_HARD_BLOCKED_NUMS = Object.freeze(['8801624235915', '918116201430']);
const FALLBACK_HARD_BLOCKED_LIDS = Object.freeze(['216123442245856@lid']);
const FORBIDDEN_KEYS = new Set(['', '__proto__', 'constructor', 'prototype']);

const DEFAULT_MAP_KEYS = [
    'users', 'groups', 'antilink', 'antibadword', 'antitag',
    'warnings', 'welcome', 'goodbye', 'chatbot', 'groupModes',
    // v6.0 Unit 7 (SET-A) — group anti-link shield state.
    'safeMode',
    // AINCRAD APEX (payload 94, stream 3) — per-group AINCRAD
    // features + 3-strike counts. welcome-এর লাইভ গেট এখনো
    // data.welcome (isWelcomeOn); aincrad.* শুধু AINCRAD ফিচার।
    'aincrad'
];

function createDefaultStore() {
    return {
        users: {},
        groups: {},
        antilink: {},
        antibadword: {},
        antitag: {},
        warnings: {},
        sudo: [],
        welcome: {},
        goodbye: {},
        chatbot: {},
        groupModes: {},
        // v6.0 Unit 7 (SET-A) — group anti-link shield state
        // (safeMode[groupId] = { enabled, updatedAt }).
        safeMode: {},
        // AINCRAD APEX (payload 94, stream 3):
        // aincrad[gid] = { welcome, autofaq, growth, antilink,
        //   strikes: { userJid: { count, updatedAt } }, updatedAt }.
        // শুধু .intro প্রোফাইল/ইনভাইট-কাউন্ট/মাইলস্টোন-সংক্রান্ত
        // স্টেট এখানে থাকে — কোনো মেসেজ-কনটেন্ট স্টোর হয় না।
        aincrad: {},
        autoReaction: false
    };
}

// ==================================================
// ১. নরম্যালাইজার ও জিরো-GC মেমোয়াইজড হার্ড-ব্লকলিস্ট
// ==================================================
function normalizePhone(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.endsWith('@g.us') || str.toLowerCase().includes('@lid')) return '';
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function normalizeLid(raw = '') {
    const str = String(raw || '').trim().toLowerCase();
    if (!str.includes('@lid')) return '';
    const base = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function normalizeUserId(userId = '') {
    const str = String(userId || '').trim();
    if (!str || str.endsWith('@g.us')) return '';
    if (str.toLowerCase().includes('@lid')) return normalizeLid(str);
    const phone = normalizePhone(str);
    return phone ? `${phone}@s.whatsapp.net` : '';
}

function isRootOwnerRaw(id = '') {
    const s = String(id || '').trim().toLowerCase();
    if (!s) return false;
    if (s.includes('@lid')) return normalizeLid(s) === IMMUTABLE_ROOT_LID;
    return normalizePhone(s) === IMMUTABLE_ROOT_OWNER;
}

// D1-3 (§1 anti-demotion): sudo-গার্ডের root-চেক — canonical
// superOwnerLock.assertNotRoot; মডিউল না পেলে স্থানীয় isRootOwnerRaw
// ফলব্যাক। ফোন + LID দুই রূপই যাচাই হয় (bare BD নম্বরও normalizePhone-এর
// guess-সহ ধরা পড়ে)।
function isRootIdentityForSudoGuard(userId = '') {
    const phone = normalizePhone(userId);
    const lid = normalizeLid(userId);
    try {
        if (superOwnerLockMod && typeof superOwnerLockMod.assertNotRoot === 'function') {
            return superOwnerLockMod.assertNotRoot(phone || userId, lid || userId);
        }
    } catch {}
    return isRootOwnerRaw(userId);
}

let blockedCache = null;
let blockedCacheAt = 0;

function getBlockedSets() {
    const now = Date.now();
    if (blockedCache && (now - blockedCacheAt) < BLOCKED_CACHE_TTL_MS) return blockedCache;

    const extraNums = Array.isArray(settings.maya?.security?.hardBlockedSudoNumbers)
        ? settings.maya.security.hardBlockedSudoNumbers : [];
    const extraLids = Array.isArray(settings.maya?.security?.hardBlockedSudoLids)
        ? settings.maya.security.hardBlockedSudoLids : [];

    const lids = new Set();
    for (const raw of [...FALLBACK_HARD_BLOCKED_LIDS, ...extraLids]) {
        const nl = normalizeLid(raw);
        if (nl && nl !== IMMUTABLE_ROOT_LID) lids.add(nl);
    }

    const phones = new Set();
    for (const raw of [...FALLBACK_HARD_BLOCKED_NUMS, ...extraNums]) {
        const np = normalizePhone(raw);
        if (np && np !== IMMUTABLE_ROOT_OWNER) phones.add(np);
    }

    blockedCache = { lids, phones };
    blockedCacheAt = now;
    return blockedCache;
}

function isHardBlockedUser(id = '') {
    if (!id || isRootOwnerRaw(id)) return false;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(id, id)) return true;

    const { lids, phones } = getBlockedSets();
    const lid = normalizeLid(id);
    if (lid && lids.has(lid)) return true;

    const phone = normalizePhone(id);
    return Boolean(phone && phones.has(phone));
}

function isSafeKey(k = '') {
    const s = String(k || '').trim();
    return Boolean(s && !FORBIDDEN_KEYS.has(s.toLowerCase()));
}

function sanitizePlainMap(obj) {
    const out = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    for (const [k, v] of Object.entries(obj)) {
        if (!isSafeKey(k)) continue;
        out[k] = v;
    }
    return out;
}

function normalizeToggleRecord(rec) {
    if (!rec) return null;
    if (typeof rec === 'boolean') return rec ? { enabled: true, action: 'delete', type: 'on' } : null;
    if (typeof rec === 'object') return rec.enabled === false ? null : rec;
    return null;
}

// ==================================================
// ২. ক্র্যাশ-প্রুফ ইন-মেমোরি ক্যাশ, O(1) সুডো ইনডেক্স ও অ্যাটমিক রাইটার
// ==================================================
let memoryStore = null;
let saveTimer = null;
let isDirty = false;
let diskFlushes = 0;

// O(1) সুডো লুকআপ ইনডেক্স
const sudoIdSet = new Set();
const sudoPhoneSet = new Set();

function rebuildSudoIndex(store) {
    sudoIdSet.clear();
    sudoPhoneSet.clear();
    if (!Array.isArray(store?.sudo)) return;
    for (const entry of store.sudo) {
        if (!entry || isHardBlockedUser(entry)) continue;
        sudoIdSet.add(entry);
        const ph = normalizePhone(entry);
        if (ph) sudoPhoneSet.add(ph);
    }
}

// কাস্টম কী-সহ স্টোর স্ট্রাকচার নিরাপদে সংরক্ষণ (ডাটা লস রোধ)
function ensureStoreShape(raw) {
    const base = createDefaultStore();
    if (!raw || typeof raw !== 'object') return base;

    for (const [k, v] of Object.entries(raw)) {
        if (!isSafeKey(k)) continue;
        if (k === 'sudo') {
            base.sudo = Array.isArray(v) ? v : [];
        } else if (k === 'autoReaction') {
            base.autoReaction = Boolean(v);
        } else if (DEFAULT_MAP_KEYS.includes(k)) {
            base[k] = sanitizePlainMap(v);
        } else {
            // অন্য মডিউলের কাস্টম কী নিরাপদে সংরক্ষণ
            base[k] = v;
        }
    }
    return base;
}

function readJsonSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch {
        return null;
    }
}

function writeAtomicSync(data) {
    let tmp = '';
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const payload = JSON.stringify(data);
        tmp = `${DATA_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        fs.writeFileSync(tmp, payload, 'utf8');
        // বর্তমান ভালো ফাইলকে ক্র্যাশ-ব্যাকআপ হিসেবে রাখা (Item 1b — .bak
        // কপিটাও atomic: tmp-তে কপি করে rename, যাতে torn .bak না থাকে)
        if (fs.existsSync(DATA_FILE)) {
            try {
                const bakTmp = `${DATA_BAK_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
                fs.copyFileSync(DATA_FILE, bakTmp);
                fs.renameSync(bakTmp, DATA_BAK_FILE);
            } catch {}
        }
        fs.renameSync(tmp, DATA_FILE);
        isDirty = false;
        diskFlushes++;
        return true;
    } catch (err) {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        console.error('[DataStore] Atomic write failed:', err?.message || 'error');
        return false;
    }
}

function enforceBounds(store) {
    const boundedMaps = ['antilink', 'antibadword', 'antitag', 'warnings', 'welcome', 'goodbye', 'chatbot', 'groupModes', 'aincrad'];
    for (const field of boundedMaps) {
        const obj = store[field];
        if (!obj || typeof obj !== 'object') continue;
        const keys = Object.keys(obj);
        if (keys.length > MAX_GROUPS_TRACKED) {
            for (let i = 0; i < keys.length - MAX_GROUPS_TRACKED; i++) {
                delete obj[keys[i]];
            }
        }
    }

    // পার-গ্রুপ ওয়ার্নিং ক্যাপ + খালি অবজেক্ট ক্লিন
    if (store.warnings && typeof store.warnings === 'object') {
        for (const [gid, userMap] of Object.entries(store.warnings)) {
            if (!userMap || typeof userMap !== 'object') {
                delete store.warnings[gid];
                continue;
            }
            const uKeys = Object.keys(userMap);
            if (!uKeys.length) {
                delete store.warnings[gid];
            } else if (uKeys.length > MAX_WARNINGS_PER_GROUP) {
                for (let i = 0; i < uKeys.length - MAX_WARNINGS_PER_GROUP; i++) {
                    delete userMap[uKeys[i]];
                }
            }
        }
    }

    if (Array.isArray(store.sudo) && store.sudo.length > MAX_SUDO_USERS) {
        store.sudo = store.sudo.slice(-MAX_SUDO_USERS);
    }
}

function loadUserGroupData() {
    if (memoryStore) return memoryStore;

    let parsed = readJsonSafe(DATA_FILE);
    if (!parsed) {
        // মূল ফাইল করাপ্ট হলে .bak থেকে অটো-রিকভারি
        parsed = readJsonSafe(DATA_BAK_FILE);
        if (parsed) {
            console.warn('[DataStore] Recovered userGroupData.json from backup (.bak)');
        }
    }

    if (!parsed) {
        memoryStore = createDefaultStore();
        rebuildSudoIndex(memoryStore);
        writeAtomicSync(memoryStore);
        return memoryStore;
    }

    memoryStore = ensureStoreShape(parsed);
    const purged = purgeBlockedSudoSync(memoryStore);
    rebuildSudoIndex(memoryStore);
    if (purged > 0) schedulePersist(false);
    return memoryStore;
}

function schedulePersist(immediate = false) {
    if (!memoryStore) return false;
    isDirty = true;
    if (immediate) {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        enforceBounds(memoryStore);
        return writeAtomicSync(memoryStore);
    }
    if (saveTimer) return true;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        if (isDirty && memoryStore) {
            enforceBounds(memoryStore);
            writeAtomicSync(memoryStore);
        }
    }, SAVE_DEBOUNCE_MS);
    if (saveTimer.unref) saveTimer.unref();
    return true;
}

function saveUserGroupData(data, immediate = false) {
    if (data && typeof data === 'object') {
        memoryStore = ensureStoreShape(data);
        purgeBlockedSudoSync(memoryStore);
        rebuildSudoIndex(memoryStore);
    }
    return schedulePersist(immediate);
}

function flushUserGroupData() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (isDirty && memoryStore) {
        enforceBounds(memoryStore);
        return writeAtomicSync(memoryStore);
    }
    return false;
}

// প্যানেল রিস্টার্ট বা process.exit()-এও জিরো ডাটা লস নিশ্চিত করা
process.once('beforeExit', flushUserGroupData);
process.once('exit', flushUserGroupData);

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('userGroupStore', () => {
        blockedCache = null;
        if (memoryStore) enforceBounds(memoryStore);
        flushUserGroupData();
    });
}

// ==================================================
// ৩. O(1) SUDO ম্যানেজমেন্ট (হার্ড-ব্লকলিস্ট ফায়ারওয়ালসহ)
// ==================================================
function purgeBlockedSudoSync(store) {
    if (!Array.isArray(store.sudo)) { store.sudo = []; return 0; }
    const before = store.sudo.length;
    const seen = new Set();
    const cleaned = [];

    for (const entry of store.sudo) {
        const norm = normalizeUserId(entry);
        if (!norm || isHardBlockedUser(norm) || seen.has(norm)) continue;
        seen.add(norm);
        cleaned.push(norm);
    }
    store.sudo = cleaned;
    return before - cleaned.length;
}

async function purgeBlockedSudo() {
    const data = loadUserGroupData();
    const removed = purgeBlockedSudoSync(data);
    rebuildSudoIndex(data);
    if (removed > 0) schedulePersist(true);
    return removed;
}

async function addSudo(userId) {
    try {
        const norm = normalizeUserId(userId);
        if (!norm || isHardBlockedUser(norm)) return false;
        // D1-3 (§1 anti-demotion): root-কে sudo-তে ঢোকানো যাবে না —
        // root Tier-0-ই; sudo-তালিকায় তার জায়গা নেই (Tier-বিভ্রান্তি নয়)।
        if (isRootIdentityForSudoGuard(userId) || isRootIdentityForSudoGuard(norm)) return false;
        const data = loadUserGroupData();
        if (!data.sudo.includes(norm)) {
            data.sudo.push(norm);
            rebuildSudoIndex(data);
            schedulePersist(true);
        }
        return true;
    } catch {
        return false;
    }
}

async function removeSudo(userId) {
    try {
        const norm = normalizeUserId(userId);
        // D1-3 (§1 anti-demotion): root-কে sudo-তালিকা থেকে সরানো যাবে না —
        // আগে থেকে বিষাক্ত স্টোরে root ঢুকে থাকলেও এই গার্ড তাকে রক্ষা করে।
        if (isRootIdentityForSudoGuard(userId) || (norm && isRootIdentityForSudoGuard(norm))) return false;
        const targetPhone = normalizePhone(userId);
        const data = loadUserGroupData();
        const before = data.sudo.length;
        data.sudo = data.sudo.filter((item) => {
            if (item === userId || item === norm) return false;
            if (targetPhone && normalizePhone(item) === targetPhone) return false;
            return true;
        });
        if (data.sudo.length !== before) {
            rebuildSudoIndex(data);
            schedulePersist(true);
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

async function clearAllSudo() {
    const data = loadUserGroupData();
    const removed = data.sudo.length;
    data.sudo = [];
    rebuildSudoIndex(data);
    if (removed > 0) schedulePersist(true);
    return removed;
}

async function getSudoList() {
    const data = loadUserGroupData();
    if (purgeBlockedSudoSync(data) > 0) {
        rebuildSudoIndex(data);
        schedulePersist(false);
    }
    return [...data.sudo];
}

// O(1) ইনস্ট্যান্ট লুকআপ (কোনো অ্যারে লুপ বা Set অ্যালোকেশন নেই)
async function isSudo(userId) {
    try {
        if (!userId || isHardBlockedUser(userId)) return false;
        loadUserGroupData();
        if (sudoIdSet.has(userId)) return true;
        const norm = normalizeUserId(userId);
        if (norm && sudoIdSet.has(norm)) return true;
        const phone = normalizePhone(userId);
        return Boolean(phone && sudoPhoneSet.has(phone));
    } catch {
        return false;
    }
}

// ==================================================
// ৪. গ্রুপ প্রোটেকশন (Antilink, Antitag, Antibadword, Warnings)
// ==================================================
async function setAntilink(groupId, type, action) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    data.antilink[groupId] = { enabled: true, action: action || 'delete', type: type || 'on', updatedAt: Date.now() };
    return schedulePersist(false);
}

async function getAntilink(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    return normalizeToggleRecord(data.antilink[groupId]);
}

async function removeAntilink(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (data.antilink[groupId] !== undefined) {
        delete data.antilink[groupId];
        return schedulePersist(false);
    }
    return false;
}

async function setAntitag(groupId, type, action) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    data.antitag[groupId] = { enabled: true, action: action || 'delete', type: type || 'on', updatedAt: Date.now() };
    return schedulePersist(false);
}

async function getAntitag(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    return normalizeToggleRecord(data.antitag[groupId]);
}

async function removeAntitag(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (data.antitag[groupId] !== undefined) {
        delete data.antitag[groupId];
        return schedulePersist(false);
    }
    return false;
}

async function setAntibadword(groupId, type, action) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    data.antibadword[groupId] = { enabled: true, action: action || 'delete', type: type || 'on', updatedAt: Date.now() };
    return schedulePersist(false);
}

async function getAntibadword(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    return normalizeToggleRecord(data.antibadword[groupId]);
}

async function removeAntibadword(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (data.antibadword[groupId] !== undefined) {
        delete data.antibadword[groupId];
        return schedulePersist(false);
    }
    return false;
}

async function incrementWarningCount(groupId, userId) {
    if (!isSafeKey(groupId) || !isSafeKey(userId)) return 0;
    const data = loadUserGroupData();
    if (!data.warnings[groupId] || typeof data.warnings[groupId] !== 'object') {
        data.warnings[groupId] = {};
    }
    const next = (Number(data.warnings[groupId][userId]) || 0) + 1;
    data.warnings[groupId][userId] = next;
    schedulePersist(false);
    return next;
}

async function resetWarningCount(groupId, userId) {
    if (!isSafeKey(groupId) || !isSafeKey(userId)) return false;
    const data = loadUserGroupData();
    if (data.warnings[groupId] && data.warnings[groupId][userId] !== undefined) {
        delete data.warnings[groupId][userId];
        if (!Object.keys(data.warnings[groupId]).length) delete data.warnings[groupId];
        return schedulePersist(false);
    }
    return true;
}

async function clearGroupWarnings(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (data.warnings[groupId]) {
        delete data.warnings[groupId];
        return schedulePersist(false);
    }
    return false;
}

async function getWarningCount(groupId, userId) {
    if (!isSafeKey(groupId) || !isSafeKey(userId)) return 0;
    const data = loadUserGroupData();
    return Number(data.warnings[groupId]?.[userId]) || 0;
}

// ==================================================
// ৫. ওয়েলকাম, গুডবাই, ওনার-লকড চ্যাটবট ও গ্রুপ মোড কন্ট্রোল
// ==================================================
async function addWelcome(jid, enabled, message) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    const prev = data.welcome[jid];
    data.welcome[jid] = {
        enabled: enabled !== false,
        // m-1: বিদ্যমান কাস্টম মেসেজ থাকলে নতুন মেসেজ না দিলে সেটাই থাকে —
        // বুট-স্ক্যানের addWelcome(jid, true) আর অ্যাডমিনের `.welcome set`
        // টেক্সট মুছে দিতে পারে না।
        message: message || prev?.message || '╭─◈ 🛡️ *WELCOME* ◈─╮\n│ 👤 User: {user}\n│ 🏰 Group: {group}\n╰─────────────────◈',
        channelId: prev?.channelId || ''
    };
    // স্পষ্ট ON (অ্যাডমিন-অ্যাকশন) পুরনো auto-enable ব্লক তুলে দেয়।
    if (enabled !== false && data.aincrad[jid]?.disabledByAdmin) {
        delete data.aincrad[jid].disabledByAdmin.welcome;
    }
    return schedulePersist(false);
}

async function delWelcome(jid) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    // T8/m-1: OFF মানে অ্যাডমিনের স্পষ্ট সিদ্ধান্ত — disabledByAdmin
    // মার্কার আলাদা কী-তে (data.aincrad) রেখে দাও, welcome-এন্ট্রি
    // ডিলিট হলেও মার্কার থাকে; বুট-স্ক্যান আর কখনো অটো-ON করবে না।
    if (!data.aincrad[jid] || typeof data.aincrad[jid] !== 'object') {
        data.aincrad[jid] = { welcome: false, autofaq: false, growth: false, antilink: false, strikes: {}, disabledByAdmin: {} };
    }
    if (!data.aincrad[jid].disabledByAdmin || typeof data.aincrad[jid].disabledByAdmin !== 'object') {
        data.aincrad[jid].disabledByAdmin = {};
    }
    data.aincrad[jid].disabledByAdmin.welcome = true;
    if (data.welcome[jid] !== undefined) {
        delete data.welcome[jid];
        return schedulePersist(false);
    }
    return schedulePersist(false);
}

async function isWelcomeOn(jid) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    return Boolean(data.welcome[jid]?.enabled);
}

async function getWelcome(jid) {
    if (!isSafeKey(jid)) return null;
    const data = loadUserGroupData();
    return data.welcome[jid] || null;
}

async function addGoodbye(jid, enabled, message) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    data.goodbye[jid] = {
        enabled: enabled !== false,
        message: message || '╭─◈ 👋 *GOODBYE* ◈─╮\n│ 👤 User: {user}\n╰─────────────────◈',
        channelId: ''
    };
    return schedulePersist(false);
}

async function delGoodBye(jid) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    if (data.goodbye[jid] !== undefined) {
        delete data.goodbye[jid];
        return schedulePersist(false);
    }
    return false;
}

async function isGoodByeOn(jid) {
    if (!isSafeKey(jid)) return false;
    const data = loadUserGroupData();
    return Boolean(data.goodbye[jid]?.enabled);
}

async function getGoodBye(jid) {
    if (!isSafeKey(jid)) return null;
    const data = loadUserGroupData();
    return data.goodbye[jid] || null;
}

// ==================================================
// AINCRAD APEX (payload 94, stream 3) — per-group
// AINCRAD feature toggles + 3-strike counts.
// ফিচার: welcome | autofaq | growth | antilink.
// ডিফল্ট সব OFF — বুট-স্ক্যান (index.js open শাখা) শুধু
// নামে AINCRAD থাকা গ্রুপে এগুলো ON করে।
// ==================================================
const AINCRAD_FEATURES = ['welcome', 'autofaq', 'growth', 'antilink'];

// M-2: স্ট্রাইক-কি ক্যানোনিকাল পরিচয়ে নেওয়া হয় (LID→PN, ম্যাপিং থাকলে)।
// lib/group/canonicalId — না থাকলে ডিভাইস-সাফিক্স ছাঁটা raw JID ফলব্যাক।
const canonicalIdMod = (() => { try { return require('./group/canonicalId'); } catch { return null; } })();
function canonicalAincradUser(jid) {
    try {
        if (canonicalIdMod && typeof canonicalIdMod.canonicalUserJid === 'function') {
            return canonicalIdMod.canonicalUserJid(jid) || '';
        }
    } catch {}
    return String(jid || '').replace(/:\d+(?=@)/, '').trim();
}

function ensureAincradRecord(data, groupId) {
    if (!data.aincrad[groupId] || typeof data.aincrad[groupId] !== 'object') {
        data.aincrad[groupId] = { welcome: false, autofaq: false, growth: false, antilink: false, strikes: {}, disabledByAdmin: {}, autoEnabledAt: null };
    }
    if (!data.aincrad[groupId].disabledByAdmin || typeof data.aincrad[groupId].disabledByAdmin !== 'object') {
        data.aincrad[groupId].disabledByAdmin = {};
    }
    return data.aincrad[groupId];
}

function getAincradSettings(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    const rec = data.aincrad[groupId];
    if (!rec || typeof rec !== 'object') {
        return { welcome: false, autofaq: false, growth: false, antilink: false, strikes: {}, disabledByAdmin: {} };
    }
    return {
        welcome: Boolean(rec.welcome),
        autofaq: Boolean(rec.autofaq),
        growth: Boolean(rec.growth),
        antilink: Boolean(rec.antilink),
        strikes: (rec.strikes && typeof rec.strikes === 'object') ? rec.strikes : {},
        disabledByAdmin: (rec.disabledByAdmin && typeof rec.disabledByAdmin === 'object') ? rec.disabledByAdmin : {}
    };
}

// T8 once-only গার্ড: অ্যাডমিন কোনো ফিচার OFF করলে বুট-স্ক্যান আর
// কখনো সেটা অটো-ON করতে পারবে না (রিস্টার্টেও নয়)। স্পষ্ট অ্যাডমিন-ON
// ব্লক তুলে দেয় — ব্লক শুধু অটো-পথের বিরুদ্ধে, অ্যাডমিনের বিরুদ্ধে নয়।
function isAincradAutoEnableBlocked(groupId, feature) {
    if (!AINCRAD_FEATURES.includes(feature)) return false;
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    return Boolean(data.aincrad[groupId]?.disabledByAdmin?.[feature]);
}

async function markAincradDisabledByAdmin(groupId, feature) {
    if (!AINCRAD_FEATURES.includes(feature)) return false;
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    const rec = ensureAincradRecord(data, groupId);
    rec.disabledByAdmin[feature] = true;
    rec.updatedAt = Date.now();
    return schedulePersist(false);
}

function isAincradFeatureOn(groupId, feature) {
    if (!AINCRAD_FEATURES.includes(feature)) return false;
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    return Boolean(data.aincrad[groupId]?.[feature]);
}

async function setAincradFeature(groupId, feature, enabled, opts = {}) {
    if (!AINCRAD_FEATURES.includes(feature)) return false;
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    const rec = ensureAincradRecord(data, groupId);
    // অটো-পথ (বুট-স্ক্যান) ব্লকড ফিচার ছুঁতে পারে না।
    if (opts.auto && rec.disabledByAdmin[feature]) return false;
    rec[feature] = Boolean(enabled);
    if (opts.byAdmin && enabled === false) rec.disabledByAdmin[feature] = true;
    if (opts.byAdmin && enabled === true) delete rec.disabledByAdmin[feature];
    if (opts.auto && enabled === true) rec.autoEnabledAt = Date.now();
    rec.updatedAt = Date.now();
    return schedulePersist(false);
}

async function setAincradFeatures(groupId, features = {}, opts = {}) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    const rec = ensureAincradRecord(data, groupId);
    for (const f of AINCRAD_FEATURES) {
        if (typeof features[f] !== 'boolean') continue;
        // অটো-পথ: ব্লকড ফিচার স্কিপ (লগ নয় — স্ক্যান নিজে লগ করে)।
        if (opts.auto && rec.disabledByAdmin[f]) continue;
        rec[f] = features[f];
        if (opts.byAdmin && features[f] === false) rec.disabledByAdmin[f] = true;
        if (opts.byAdmin && features[f] === true) delete rec.disabledByAdmin[f];
        if (opts.auto && features[f] === true) rec.autoEnabledAt = Date.now();
    }
    rec.updatedAt = Date.now();
    return schedulePersist(false);
}

function getAincradStrike(groupId, userJid) {
    if (!isSafeKey(groupId)) return 0;
    const user = canonicalAincradUser(userJid);
    if (!isSafeKey(user)) return 0;
    const data = loadUserGroupData();
    return Number(data.aincrad[groupId]?.strikes?.[user]?.count) || 0;
}

async function incrementAincradStrike(groupId, userJid) {
    if (!isSafeKey(groupId)) return 0;
    const user = canonicalAincradUser(userJid);
    if (!isSafeKey(user)) return 0;
    const data = loadUserGroupData();
    const rec = ensureAincradRecord(data, groupId);
    if (!rec.strikes || typeof rec.strikes !== 'object') {
        rec.strikes = {};
    }
    const prev = Number(rec.strikes[user]?.count) || 0;
    const next = prev + 1;
    rec.strikes[user] = { count: next, updatedAt: Date.now() };
    schedulePersist(false);
    return next;
}

async function resetAincradStrike(groupId, userJid) {
    if (!isSafeKey(groupId)) return false;
    const user = canonicalAincradUser(userJid);
    if (!isSafeKey(user)) return false;
    const data = loadUserGroupData();
    if (data.aincrad[groupId]?.strikes?.[user] !== undefined) {
        delete data.aincrad[groupId].strikes[user];
        return schedulePersist(false);
    }
    return false;
}

async function setChatbot(groupId, enabled, { byOwner = false, updatedBy = '' } = {}) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    const isOn = Boolean(enabled);
    data.chatbot[groupId] = {
        enabled: isOn,
        ownerLocked: !isOn && Boolean(byOwner),
        updatedBy: String(updatedBy || ''),
        updatedAt: Date.now()
    };
    return schedulePersist(true);
}

async function getChatbot(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    const rec = data.chatbot[groupId];
    if (typeof rec === 'boolean') return { enabled: rec, ownerLocked: false };
    return rec || null;
}

async function removeChatbot(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (data.chatbot[groupId] !== undefined) {
        delete data.chatbot[groupId];
        return schedulePersist(true);
    }
    return false;
}

async function isChatbotOwnerLocked(groupId) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    const rec = data.chatbot[groupId];
    return Boolean(rec && typeof rec === 'object' && rec.ownerLocked === true && rec.enabled === false);
}

async function setGroupMode(groupId, mode = 'on') {
    if (!isSafeKey(groupId)) return false;
    const clean = ['off', 'on', 'chat'].includes(String(mode).toLowerCase()) ? String(mode).toLowerCase() : 'on';
    const data = loadUserGroupData();
    data.groupModes[groupId] = clean;
    return schedulePersist(true);
}

function getGroupMode(groupId) {
    if (!isSafeKey(groupId)) return 'on';
    const data = loadUserGroupData();
    return data.groupModes[groupId] || 'on';
}

// v6.0 Unit 7 (SET-A) — group anti-link shield state. Before this unit
// `setGroupSafeMode`/`isGroupSafeMode` did not exist at all: the
// `.settings safe on/off` subcommand called them behind a typeof guard
// and silently did nothing. The state lives in safeMode[groupId] =
// { enabled, updatedAt }; default ON (matches the panel fallback
// `settings.maya?.ui?.groupAntiLinkShield !== false`).
function isGroupSafeMode(groupId) {
    if (!isSafeKey(groupId)) return true;
    const data = loadUserGroupData();
    const rec = data.safeMode?.[groupId];
    if (rec === undefined) return true;
    if (typeof rec === 'boolean') return rec;
    if (rec && typeof rec === 'object') return rec.enabled !== false;
    return true;
}

async function setGroupSafeMode(groupId, enabled) {
    if (!isSafeKey(groupId)) return false;
    const data = loadUserGroupData();
    if (!data.safeMode || typeof data.safeMode !== 'object') data.safeMode = {};
    data.safeMode[groupId] = { enabled: Boolean(enabled), updatedAt: Date.now() };
    return schedulePersist(true);
}

function getAllGroupModes() {
    const data = loadUserGroupData();
    return { ...data.groupModes };
}

async function setAllGroupModes(mode = 'off') {
    const clean = ['off', 'on', 'chat'].includes(String(mode).toLowerCase()) ? String(mode).toLowerCase() : 'off';
    const data = loadUserGroupData();
    const keys = Object.keys(data.groupModes);
    for (const gid of keys) data.groupModes[gid] = clean;
    if (keys.length) schedulePersist(true);
    return keys.length;
}

async function setAutoReaction(enabled) {
    const data = loadUserGroupData();
    data.autoReaction = Boolean(enabled);
    return schedulePersist(false);
}

async function getAutoReaction() {
    const data = loadUserGroupData();
    return Boolean(data.autoReaction);
}

function getGroupProtectionSummary(groupId) {
    if (!isSafeKey(groupId)) return null;
    const data = loadUserGroupData();
    return {
        groupMode: data.groupModes[groupId] || 'on',
        antilink: Boolean(normalizeToggleRecord(data.antilink[groupId])),
        antitag: Boolean(normalizeToggleRecord(data.antitag[groupId])),
        antibadword: Boolean(normalizeToggleRecord(data.antibadword[groupId])),
        welcome: Boolean(data.welcome[groupId]?.enabled),
        goodbye: Boolean(data.goodbye[groupId]?.enabled),
        chatbot: Boolean(data.chatbot[groupId]?.enabled ?? (data.chatbot[groupId] === true)),
        chatbotLocked: Boolean(data.chatbot[groupId]?.ownerLocked && data.chatbot[groupId]?.enabled === false),
        warnedUsers: Object.keys(data.warnings[groupId] || {}).length
    };
}

function getStoreDiagnostics() {
    const data = loadUserGroupData();
    return {
        sudoCount: data.sudo.length,
        antilinkGroups: Object.keys(data.antilink).length,
        antitagGroups: Object.keys(data.antitag).length,
        antibadwordGroups: Object.keys(data.antibadword).length,
        chatbotConfigs: Object.keys(data.chatbot).length,
        groupModesTracked: Object.keys(data.groupModes).length,
        welcomeGroups: Object.keys(data.welcome).length,
        diskFlushes,
        isDirty
    };
}

// বুটে প্রিলোড, ইনডেক্স বিল্ড ও ব্লকড সুডো ক্লিন
loadUserGroupData();

module.exports = {
    loadUserGroupData,
    saveUserGroupData,
    flushUserGroupData,
    // Sudo
    addSudo,
    removeSudo,
    clearAllSudo,
    getSudoList,
    isSudo,
    purgeBlockedSudo,
    // Group Protection
    setAntilink,
    getAntilink,
    removeAntilink,
    setAntitag,
    getAntitag,
    removeAntitag,
    setAntibadword,
    getAntibadword,
    removeAntibadword,
    incrementWarningCount,
    resetWarningCount,
    clearGroupWarnings,
    getWarningCount,
    // Welcome & Goodbye (সব স্পেলিং অ্যালিয়াসসহ)
    addWelcome,
    setWelcome: addWelcome,
    delWelcome,
    isWelcomeOn,
    getWelcome,
    addGoodbye,
    setGoodBye: addGoodbye,
    setGoodbye: addGoodbye,
    delGoodBye,
    delGoodbye: delGoodBye,
    isGoodByeOn,
    isGoodbyeOn: isGoodByeOn,
    getGoodBye,
    getGoodbye: getGoodBye,
    // Chatbot & Group Modes
    setChatbot,
    getChatbot,
    removeChatbot,
    isChatbotOwnerLocked,
    setGroupMode,
    getGroupMode,
    getAllGroupModes,
    setAllGroupModes,
    // v6.0 Unit 7 (SET-A) — group anti-link shield state.
    isGroupSafeMode,
    setGroupSafeMode,
    // AINCRAD APEX (payload 94, stream 3) — per-group toggles + strikes.
    getAincradSettings,
    isAincradFeatureOn,
    setAincradFeature,
    setAincradFeatures,
    isAincradAutoEnableBlocked,
    markAincradDisabledByAdmin,
    getAincradStrike,
    incrementAincradStrike,
    resetAincradStrike,
    // Reactions & Diagnostics
    setAutoReaction,
    getAutoReaction,
    getGroupProtectionSummary,
    getStoreDiagnostics
};
