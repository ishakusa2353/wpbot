/**
 * PRIME MONIR • Maya v1.0.0 — Per-Tenant State Isolation Store (Round 3, Pillar 3)
 *
 * সমস্যা (যা ফিক্স করা হচ্ছে): main.js-এ এতদিন `botPublicMode` একটা module-level
 * `let` ভ্যারিয়েবল হিসেবে ছিল, আর গ্রুপ-মোড (off/cmd/chat) state একটামাত্র শেয়ার্ড
 * ফাইলে (data/group_modes.json) সেভ হতো। একই Node.js প্রসেসে একাধিক সাব-বট/টেন্যান্ট
 * চললে এই দুটোই সব টেন্যান্টের মধ্যে শেয়ার হয়ে যেত — অর্থাৎ Rakib-এর সাব-বটে
 * `.mode private` করলে Root বা অন্য কোনো সাব-বটও সাথে সাথে PRIVATE হয়ে যেত, আর
 * একজনের গ্রুপ কিল-সুইচ আরেকজনের গ্রুপেও প্রভাব ফেলতো (cross-tenant state leak)।
 *
 * এই মডিউল প্রতিটি tenant-এর জন্য আলাদা data/tenants/<tenantId>/state.json-এ
 * publicMode + group-mode state রাখে — lib/tenantManager.js-এর resolveTenantIdentity/
 * atomicWriteJson/readJsonSafe পুনঃব্যবহার করে (zero-duplication)। lib/mayaProfile.js-এর
 * হার্ডওয়্যার-প্রোফাইল (LITE/STANDARD/ULTRA) অনুযায়ী প্রতি-টেন্যান্ট ট্র্যাকড গ্রুপের
 * সংখ্যা ক্যাপ করা হয়, যাতে ছোট কন্টেইনারে (256MB) RAM/ডিস্ক বাজেট রক্ষা পায়।
 *
 * Root tenant-এর জন্য পুরনো data/group_modes.json থেকে এক-কালীন (one-time) জিরো-
 * ডাউনগ্রেড মাইগ্রেশন আছে, যাতে আপগ্রেডের পর Root-এর আগের গ্রুপ-মোড সেটিংস না হারায়।
 */

'use strict';

const fs = require('fs');
const path = require('path');

function safeRequireLocal(p) {
    try { return require(p); } catch { return null; }
}

const tenantManager = safeRequireLocal('./tenantManager');
// Stage 3 Phase A (A1) — tracked-group cap now comes from the hardware
// profile (lib/mayaProfile.js), not the dead adaptationEngine tier
// (that file never existed in the repo — the old path always fell
// through to the 120 default). LITE 60 / STANDARD 120 / ULTRA 300.
const mayaProfile = safeRequireLocal('./mayaProfile');

// Stage 3 Phase A (A2, M-4) — saveState-এর inline tmp+rename fallback
// সরিয়ে সরাসরি mayaAtomicStore কল (tenantManager অনুপস্থিত থাকলেও চলে)।
const mayaAtomicStore = safeRequireLocal('./mayaAtomicStore');

// Stage 3 Phase A (A6, M-4) — per-tenant settings cache (read-through for
// group settings; invalidate on save). mayaSettingsCache কোনো Maya মডিউল
// require করে না, তাই cycle নেই। অনুপস্থিত থাকলে accessor সরাসরি state পড়ে।
const mayaSettingsCache = safeRequireLocal('./mayaSettingsCache');

// Group settings — per-group moderation/welcome settings (approved Q3
// defaults). Stored per group as OVERRIDES only; reads merge these defaults.
const GROUP_SETTINGS_DEFAULTS = Object.freeze({
    antilink: 'off',
    antitag: 'off',
    welcome: false,
    goodbye: false,
    antiforeign: 'off',
    warnLimit: 3
});
const GROUP_SETTINGS_MODES = Object.freeze(['off', 'on']);

function validateGroupSettingsPatch(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('[tenantStateStore] group settings patch must be an object');
    }
    for (const [k, v] of Object.entries(patch)) {
        if (k === 'antilink' || k === 'antitag' || k === 'antiforeign') {
            if (!GROUP_SETTINGS_MODES.includes(v)) {
                throw new Error(`[tenantStateStore] group setting ${k} must be 'off' | 'on' (got ${JSON.stringify(v)})`);
            }
        } else if (k === 'welcome' || k === 'goodbye') {
            if (typeof v !== 'boolean') {
                throw new Error(`[tenantStateStore] group setting ${k} must be a boolean (got ${JSON.stringify(v)})`);
            }
        } else if (k === 'warnLimit') {
            if (!Number.isInteger(v) || v < 1) {
                throw new Error(`[tenantStateStore] group setting warnLimit must be an integer >= 1 (got ${JSON.stringify(v)})`);
            }
        } else {
            throw new Error(`[tenantStateStore] unknown group setting: ${k}`);
        }
    }
}

const VALID_GROUP_MODES = ['off', 'cmd', 'chat'];
const DEFAULT_MAX_TRACKED_GROUPS = 120;

const LEGACY_GROUP_MODES_FILE = path.join(process.cwd(), 'data', 'group_modes.json');

// প্রতি-প্রসেস in-memory ক্যাশ: tenantId -> state object (প্রতি মেসেজে ডিস্ক-রিড এড়াতে)
const cache = new Map();

function getTierMaxGroups() {
    try {
        const cap = mayaProfile?.getProfileCaps?.()?.maxTrackedGroups;
        if (Number.isFinite(Number(cap)) && Number(cap) > 0) return Number(cap);
    } catch {}
    return DEFAULT_MAX_TRACKED_GROUPS;
}

function getTenantIdOf(sock) {
    try { return tenantManager?.resolveTenantIdentity?.(sock)?.tenantId || 'unknown'; }
    catch { return 'unknown'; }
}

function getStatePath(sock) {
    return tenantManager?.getTenantDataPath?.(sock, 'state.json') || null;
}

function buildDefaultState(defaultPublicMode) {
    return {
        publicMode: Boolean(defaultPublicMode),
        groupModes: { globalMode: 'cmd', groups: Object.create(null) },
        // A6: per-group settings namespace (overrides only; reads merge Q3 defaults).
        groupSettings: Object.create(null),
        updatedAt: Date.now()
    };
}

/**
 * শুধুমাত্র Root tenant-এর জন্য, এবং শুধু তখনই, যখন এখনো নিজের
 * state.json তৈরি হয়নি — পুরনো data/group_modes.json থেকে এক-কালীন মাইগ্রেশন।
 */
function migrateLegacyRootStateOnce(defaultPublicMode) {
    try {
        if (!fs.existsSync(LEGACY_GROUP_MODES_FILE)) return null;
        const raw = JSON.parse(fs.readFileSync(LEGACY_GROUP_MODES_FILE, 'utf8'));
        if (!raw || typeof raw !== 'object') return null;
        return {
            publicMode: Boolean(defaultPublicMode),
            groupModes: {
                globalMode: VALID_GROUP_MODES.includes(raw.globalMode) ? raw.globalMode : 'cmd',
                groups: (raw.groups && typeof raw.groups === 'object') ? raw.groups : Object.create(null)
            },
            groupSettings: Object.create(null),
            updatedAt: Date.now(),
            migratedFromLegacy: true
        };
    } catch {
        return null;
    }
}

function loadState(sock, defaultPublicMode = true) {
    const tenantId = getTenantIdOf(sock);
    if (cache.has(tenantId)) return cache.get(tenantId);

    const p = getStatePath(sock);
    let state = p ? tenantManager?.readJsonSafe?.(p, null) : null;

    if (!state && tenantId === 'root') {
        state = migrateLegacyRootStateOnce(defaultPublicMode);
        if (state && p) {
            try { tenantManager.atomicWriteJson(p, state); } catch {}
        }
    }

    if (!state || typeof state !== 'object' || !state.groupModes) {
        state = buildDefaultState(defaultPublicMode);
    }
    if (!VALID_GROUP_MODES.includes(state.groupModes.globalMode)) state.groupModes.globalMode = 'cmd';
    if (!state.groupModes.groups || typeof state.groupModes.groups !== 'object') state.groupModes.groups = Object.create(null);
    // A6: পুরোনো state.json-এ groupSettings নেই — না থাকলে খালি namespace।
    if (!state.groupSettings || typeof state.groupSettings !== 'object') state.groupSettings = Object.create(null);

    cache.set(tenantId, state);
    return state;
}

function enforceGroupCap(state) {
    const cap = getTierMaxGroups();
    const keys = Object.keys(state.groupModes.groups);
    if (keys.length > cap) {
        keys.sort((a, b) => (state.groupModes.groups[a]?.updatedAt || 0) - (state.groupModes.groups[b]?.updatedAt || 0));
        for (let i = 0; i < keys.length - cap; i++) delete state.groupModes.groups[keys[i]];
    }
}

function saveState(sock, state) {
    state.updatedAt = Date.now();
    enforceGroupCap(state);
    const tenantId = getTenantIdOf(sock);
    cache.set(tenantId, state);
    // A6: লেখার সাথে সাথে settings cache invalidate — পরের read নতুন মান দেয়।
    // safeRequire + try/catch: ক্যাশ অনুপস্থিত থাকলে save ব্যর্থ হবে না।
    try { mayaSettingsCache?.invalidate?.(tenantId); } catch {}

    const p = getStatePath(sock);
    if (!p) return false;
    if (typeof tenantManager?.atomicWriteJson === 'function') return tenantManager.atomicWriteJson(p, state);
    // A2: tenantManager অনুপস্থিত থাকলে সরাসরি atomic store — আগের inline
    // tmp+rename fallback সরানো হয়েছে (PA-2: দ্বিতীয় কপি নিষিদ্ধ)।
    if (typeof mayaAtomicStore?.atomicWriteJson === 'function') return mayaAtomicStore.atomicWriteJson(p, state, { envelope: false });
    return false;
}

// ---------------- Public Mode (PUBLIC/PRIVATE) ----------------

function getPublicMode(sock, defaultPublicMode = true) {
    return Boolean(loadState(sock, defaultPublicMode).publicMode);
}

function setPublicMode(sock, isPublic) {
    const state = loadState(sock);
    state.publicMode = Boolean(isPublic);
    saveState(sock, state);
    return state.publicMode;
}

// ---------------- Group Modes (off/cmd/chat) ----------------

function getGlobalGroupMode(sock) {
    return loadState(sock).groupModes.globalMode;
}

function getEffectiveGroupMode(sock, groupJid = '') {
    if (!groupJid || !String(groupJid).endsWith('@g.us')) return 'chat';
    const state = loadState(sock);
    const entry = state.groupModes.groups[groupJid];
    if (entry && VALID_GROUP_MODES.includes(entry.mode)) return entry.mode;
    return state.groupModes.globalMode || 'cmd';
}

/** একটা নির্দিষ্ট ট্র্যাকড গ্রুপের পুরো এন্ট্রি (mode/name/updatedAt) — না থাকলে null। */
function getGroupEntry(sock, groupJid = '') {
    if (!groupJid) return null;
    const state = loadState(sock);
    const entry = state.groupModes.groups[groupJid];
    return entry ? { jid: groupJid, ...entry } : null;
}

// ---------------- Group Settings (A6 — per-group moderation/welcome) ----------------

/**
 * একটা গ্রুপের settings (Q3 defaults + stored overrides merged)।
 * ASYNC — mayaSettingsCache read-through (scope 'ui': timeout হলে Q3 defaults
 * ফেরত; ক্যাশ অনুপস্থিত থাকলে সরাসরি state থেকে পড়ে)। Phase C-র antilink-এর
 * ভিত্তি — antilink সেখানে এই ফাংশন await করবে।
 */
async function getGroupSettings(sock, groupJid = '') {
    const tenantId = getTenantIdOf(sock);
    const key = 'group:' + String(groupJid || 'default');
    const loader = () => {
        const state = loadState(sock);
        const stored = state.groupSettings && state.groupSettings[groupJid];
        return { ...GROUP_SETTINGS_DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {}) };
    };
    if (mayaSettingsCache && typeof mayaSettingsCache.get === 'function') {
        return mayaSettingsCache.get(tenantId, 'ui', key, loader, { defaultValue: { ...GROUP_SETTINGS_DEFAULTS } });
    }
    return loader();
}

/**
 * একটা গ্রুপের settings আপডেট (শুধু দেওয়া কীগুলো — overrides হিসেবে জমা হয়;
 * Q3 defaults ডিস্কে লেখা হয় না, read-এ merge হয়)। Sync — saveState-এর
 * মাধ্যমে লেখে (আর saveState settings cache invalidate করে, তাই পরের
 * getGroupSettings নতুন মান দেয়)। অচেনা কী / ভুল মান হলে throw।
 */
function setGroupSettings(sock, groupJid = '', patch = {}) {
    if (!groupJid || typeof groupJid !== 'string') {
        throw new Error('[tenantStateStore] groupJid is required (non-empty string)');
    }
    validateGroupSettingsPatch(patch);
    const state = loadState(sock);
    if (!state.groupSettings || typeof state.groupSettings !== 'object') state.groupSettings = Object.create(null);
    const current = state.groupSettings[groupJid];
    const next = { ...(current && typeof current === 'object' ? current : {}), ...patch };
    state.groupSettings[groupJid] = next;
    saveState(sock, state);
    return { ...GROUP_SETTINGS_DEFAULTS, ...next };
}

function setGlobalGroupMode(sock, mode) {
    if (!VALID_GROUP_MODES.includes(mode)) return false;
    const state = loadState(sock);
    state.groupModes.globalMode = mode;
    for (const jid of Object.keys(state.groupModes.groups)) {
        state.groupModes.groups[jid].mode = mode;
        state.groupModes.groups[jid].updatedAt = Date.now();
    }
    saveState(sock, state);
    return true;
}

function setGroupMode(sock, groupJid, mode, name = '') {
    if (!groupJid || !VALID_GROUP_MODES.includes(mode)) return false;
    const state = loadState(sock);
    const prevName = state.groupModes.groups[groupJid]?.name || '';
    state.groupModes.groups[groupJid] = { mode, name: (name || prevName), updatedAt: Date.now() };
    saveState(sock, state);
    return true;
}

function listTrackedGroups(sock) {
    const state = loadState(sock);
    return Object.entries(state.groupModes.groups).map(([jid, info]) => ({ jid, ...info }));
}

function getTrackedGroupCount(sock) {
    return Object.keys(loadState(sock).groupModes.groups).length;
}

// শুধু ইউনিট টেস্টে ব্যবহারের জন্য — একই প্রসেসে একাধিক tenantId টেস্ট করার সময়
// in-memory ক্যাশ রিসেট করতে। প্রোডাকশন কোডে এটা ব্যবহার করার দরকার নেই।
function _clearCacheForTests() {
    cache.clear();
}

module.exports = {
    getPublicMode,
    setPublicMode,
    getGlobalGroupMode,
    getEffectiveGroupMode,
    getGroupEntry,
    setGlobalGroupMode,
    setGroupMode,
    listTrackedGroups,
    getTrackedGroupCount,
    getTierMaxGroups,
    getGroupSettings,
    setGroupSettings,
    GROUP_SETTINGS_DEFAULTS,
    _clearCacheForTests
};
