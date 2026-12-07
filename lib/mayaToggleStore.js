// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — Per-Tenant Toggle Store (Final Directive §5)
// lib/mayaToggleStore.js — D5-1 (plan §3.1 N-14, §3.3 D5-1, Q24).
//
//   One source of truth for the 10 settings-panel toggles, per tenant:
//     data/tenants/<tenantId>/toggles.json   (atomic write, envelope:false —
//     same shape as the tenant profile files in lib/tenantManager.js)
//
//   Legacy read-through: a tenant file that does not mention a key falls
//   back to the OLD global file that used to own that toggle, then to the
//   built-in default. Tenant writes NEVER touch legacy files — except MODE
//   (see setToggle, Q23): `.mode` also syncs data/messageCount.json
//   `isPublic`, because the old panel + old readers still read that file.
//   That is the one deliberate dual-write, and it exists only to close the
//   MODE split-brain, not to reopen it.
//
//   Cache scope (approved Q28, plan §6): security toggles (ANTI CALL /
//   PM BLOCKER / ANTI DELETE) are read with scope 'security' through
//   lib/mayaSettingsCache — a load timeout there THROWS (fail-closed, never
//   a silent default). Every other toggle uses scope 'ui' (default on
//   timeout). scopeForKey() is the single place that decides.
//
//   Keys (23 — exactly the panel rows in lib/mayaSettingsPanel.js):
//     mode, autostatus, autoread, autotyping, autoreact, anticall,
//     pmblocker, antidelete, human, voice, autostatusReact (HF1-B),
//     antiedit, antiviewonce, autoai, autobio, autolike, chatbotpm,
//     presence, reaction, startmessage, stealth, stickerwm (M1 B),
//     linklimit (v6.0 Unit 7 SET-A — the first number-typed key).
//   Values: booleans, except mode which is 'public' | 'private',
//   text keys (presence/reaction/stickerwm) which are validated
//   strings, and linklimit which is an integer 0–5.
//   Unknown key / wrong value type -> throw (never a silent default).
//
//   No WhatsApp sends, no secrets, no network. Pure fs + the two cache/
//   atomic helpers (both guarded — the store still works when they are
//   absent, e.g. in the vm-extracted unit tests).
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const fs = require('fs');
const path = require('path');

const mayaAtomicStore = (() => {
    try { return require('./mayaAtomicStore'); } catch { return null; }
})();
const mayaSettingsCache = (() => {
    try { return require('./mayaSettingsCache'); } catch { return null; }
})();

// Default data dir (repo data/); tests override via setDataDirForTests().
let _dataDir = path.join(__dirname, '..', 'data');

function setDataDirForTests(dir) {
    _dataDir = String(dir || '');
    return _dataDir;
}

function getDataDir() {
    return _dataDir;
}

const TOGGLE_KEYS = Object.freeze([
    'mode', 'autostatus', 'autoread', 'autotyping', 'autoreact',
    'anticall', 'pmblocker', 'antidelete', 'human', 'voice',
    // HF1-B (Step 1 §1.1) — 11th key: `.autostatus react` gets its own
    // store key + panel row (row 11, so rows 1–10 are never renumbered).
    'autostatusReact',
    // মেগা-ল্যান্ডিং — M1 Settings ফ্র্যাগমেন্ট B-পরিবার (বুলিয়ান ৮টি +
    // টেক্সট-মান ৩টি)। B6 autoview বাদ — AUTO STATUS-এর ডুপ্লিকেট।
    // B-সারি 12–22 (HF1-B-র 11 নম্বর সারি অপরিবর্তিত রাখতে এক ঘর সরানো)।
    'antiedit', 'antiviewonce', 'autoai', 'autobio', 'autolike',
    'chatbotpm', 'startmessage', 'stealth',
    'presence', 'reaction', 'stickerwm',
    // v6.0 Unit 7 (SET-A) — 23rd key: LINK LIMIT (number type, the
    // FIRST number-typed setting — audit §4/§5: `linklimit 3` had no
    // home). Range 0–5 matches the sanitizer env cap
    // (settings.js PORTFOLIO_LINK_DAILY_LIMIT, min 0 max 5).
    'linklimit'
]);

// v6.0 Unit 7 (SET-A) — number-typed keys + linklimit range (mirrored
// in lib/settings/engine.js schema; the two MUST agree — pinned in
// tests/SET_settings_engine.test.js).
const NUMBER_KEYS = Object.freeze(['linklimit']);
const LINKLIMIT_MIN = 0;
const LINKLIMIT_MAX = 5;

// মেগা-ল্যান্ডিং — টেক্সট-মানের টগল: বুলিয়ান নয়, যাচাইকৃত স্ট্রিং।
const TEXT_KEYS = Object.freeze(['presence', 'reaction', 'stickerwm']);
const PRESENCE_MODES = Object.freeze(['online', 'offline', 'typing', 'paused']);

// Q28 — these three are read fail-closed (scope 'security').
const SECURITY_KEYS = Object.freeze(['anticall', 'pmblocker', 'antidelete']);

const DEFAULTS = Object.freeze({
    mode: 'public',
    autostatus: false,
    autoread: false,
    autotyping: false,
    autoreact: false,
    anticall: false,
    pmblocker: false,
    antidelete: false,
    human: true,
    voice: true,
    autostatusReact: false,
    // মেগা-ল্যান্ডিং M1 ফ্র্যাগমেন্ট — B-পরিবার ডিফল্ট (ডক §B অনুযায়ী)।
    antiedit: false,
    antiviewonce: false,
    autoai: false,
    autobio: false,
    autolike: false,
    chatbotpm: false,
    startmessage: false,
    stealth: false,
    presence: 'online',
    reaction: 'random',
    stickerwm: '',
    // v6.0 Unit 7 (SET-A) — linklimit default 1 = sanitizer env default.
    linklimit: 1
});

function scopeForKey(key) {
    return SECURITY_KEYS.includes(key) ? 'security' : 'ui';
}

function isValidTenantId(tenantId) {
    return typeof tenantId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(tenantId);
}

function assertTenantId(tenantId) {
    if (!isValidTenantId(tenantId)) {
        throw new Error(`[mayaToggleStore] invalid tenantId: ${JSON.stringify(tenantId)}`);
    }
}

function assertKey(key) {
    if (!TOGGLE_KEYS.includes(key)) {
        throw new Error(`[mayaToggleStore] unknown toggle key: ${JSON.stringify(key)} (expected one of ${TOGGLE_KEYS.join(', ')})`);
    }
}

// Normalise a caller-supplied value: booleans, plus 'on'/'off'/'true'/
// 'false' strings; mode takes 'public'/'private' only. Text keys take a
// validated string (presence: 4 modes; reaction: 'random' or one emoji;
// stickerwm: ≤40 chars). Number keys take an integer in their range.
// Anything else throws — a typo must never silently become a toggle flip.
function normalizeValue(key, value) {
    if (key === 'mode') {
        const v = String(value || '').toLowerCase().trim();
        if (v === 'public' || v === 'private') return v;
        throw new Error(`[mayaToggleStore] invalid value for 'mode': ${JSON.stringify(value)} (expected 'public' | 'private')`);
    }
    // v6.0 Unit 7 (SET-A) — number-typed keys (linklimit 0–5).
    if (NUMBER_KEYS.includes(key)) {
        const n = typeof value === 'number' ? value : Number(String(value == null ? '' : value).trim());
        if (Number.isInteger(n) && n >= LINKLIMIT_MIN && n <= LINKLIMIT_MAX) return n;
        throw new Error(`[mayaToggleStore] invalid value for '${key}': ${JSON.stringify(value)} (expected integer ${LINKLIMIT_MIN}–${LINKLIMIT_MAX})`);
    }
    // মেগা-ল্যান্ডিং M1 — টেক্সট-মানের কী।
    if (TEXT_KEYS.includes(key)) {
        const v = String(value == null ? '' : value).trim();
        if (key === 'presence') {
            const low = v.toLowerCase();
            if (PRESENCE_MODES.includes(low)) return low;
            throw new Error(`[mayaToggleStore] invalid value for 'presence': ${JSON.stringify(value)} (expected one of ${PRESENCE_MODES.join(', ')})`);
        }
        if (key === 'reaction') {
            const low = v.toLowerCase();
            if (low === 'random') return 'random';
            const cps = Array.from(v);
            if (cps.length >= 1 && cps.length <= 2 && /[^\p{L}\p{N}\s]/u.test(v)) return v;
            throw new Error(`[mayaToggleStore] invalid value for 'reaction': ${JSON.stringify(value)} (expected 'random' or one emoji)`);
        }
        if (key === 'stickerwm') {
            if (v.length <= 40) return v;
            throw new Error(`[mayaToggleStore] invalid value for 'stickerwm': too long (max 40 chars)`);
        }
    }
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
        const v = value.toLowerCase().trim();
        if (v === 'on' || v === 'true') return true;
        if (v === 'off' || v === 'false') return false;
    }
    throw new Error(`[mayaToggleStore] invalid value for '${key}': ${JSON.stringify(value)} (expected boolean | 'on' | 'off')`);
}

function togglesFilePath(tenantId) {
    assertTenantId(tenantId);
    return path.join(_dataDir, 'tenants', tenantId, 'toggles.json');
}

function readJsonFileSync(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return (parsed && typeof parsed === 'object') ? parsed : fallback;
    } catch {
        return fallback;
    }
}

function readTenantTogglesSync(tenantId) {
    try {
        return readJsonFileSync(togglesFilePath(tenantId), {});
    } catch {
        return {};
    }
}

// Legacy global file for a key (read-only source, never written —
// except MODE, see setToggle). Returns { value, source } or null.
function readLegacyValue(key) {
    try {
        switch (key) {
            case 'mode': {
                const cfg = readJsonFileSync(path.join(_dataDir, 'messageCount.json'), null);
                if (cfg && typeof cfg.isPublic === 'boolean') {
                    return { value: cfg.isPublic ? 'public' : 'private', source: 'legacy:messageCount.json' };
                }
                return null;
            }
            case 'autoreact': {
                const ugd = readJsonFileSync(path.join(_dataDir, 'userGroupData.json'), null);
                if (ugd && typeof ugd.autoReaction === 'boolean') {
                    return { value: ugd.autoReaction, source: 'legacy:userGroupData.json' };
                }
                return null;
            }
            // HF1-B — `.autostatus react` legacy home: data/autoStatus.json
            // `reactOn` (the same file that used to hold `enabled`).
            case 'autostatusReact': {
                const cfg = readJsonFileSync(path.join(_dataDir, 'autoStatus.json'), null);
                if (cfg && typeof cfg.reactOn === 'boolean') {
                    return { value: cfg.reactOn, source: 'legacy:autoStatus.json' };
                }
                return null;
            }
            case 'human': {
                // D5-4 — `.human` path check: the REAL source is
                // data/chatbot_pro_config.json `humanMode` (commands/
                // chatbot.js handleHumanCommand writes it). The old panel
                // read userGroupData.humanPersona — a field nothing ever
                // writes. Config wins; the dead field is only a fallback
                // for installs that set it by hand.
                const cfg = readJsonFileSync(path.join(_dataDir, 'chatbot_pro_config.json'), null);
                if (cfg && typeof cfg.humanMode === 'boolean') {
                    return { value: cfg.humanMode, source: 'legacy:chatbot_pro_config.json' };
                }
                const ugd = readJsonFileSync(path.join(_dataDir, 'userGroupData.json'), null);
                if (ugd && typeof ugd.humanPersona === 'boolean') {
                    return { value: ugd.humanPersona, source: 'legacy:userGroupData.json' };
                }
                return null;
            }
            case 'voice': {
                const prefs = readJsonFileSync(path.join(_dataDir, 'voice_prefs.json'), null);
                // D5-4 — `.voice` path check: lib/voiceEngine.js reads
                // voice_prefs.json `globalMode` ('auto'/'always'/…; voice
                // is off only when globalMode === 'off'). A top-level
                // `enabled` boolean, when present, wins over globalMode.
                // NOTE: no live voice path consumes the tenant 'voice'
                // toggle yet — the panel toggle is armed (read-through
                // parity proven here) but inert until a voice path opts
                // in (same pattern as D3-2/D3-5).
                if (prefs && typeof prefs.enabled === 'boolean') {
                    return { value: prefs.enabled, source: 'legacy:voice_prefs.json' };
                }
                if (prefs && typeof prefs.globalMode === 'string') {
                    return { value: prefs.globalMode.toLowerCase() !== 'off', source: 'legacy:voice_prefs.json' };
                }
                return null;
            }
            // v6.0 Unit 7 (SET-A) — linklimit legacy home: the sanitizer
            // env cap (PORTFOLIO_LINK_DAILY_LIMIT, 0–5, default 1).
            // Read straight from process.env — no settings.js require
            // (keeps the store cycle-free). The tenant value, once
            // written, wins over this; the sanitizer reader itself still
            // reads the env config (opt-in later, same as `voice`).
            case 'linklimit': {
                const n = Number(process.env.PORTFOLIO_LINK_DAILY_LIMIT);
                if (Number.isFinite(n)) {
                    return { value: Math.max(LINKLIMIT_MIN, Math.min(LINKLIMIT_MAX, Math.trunc(n))), source: 'legacy:env:PORTFOLIO_LINK_DAILY_LIMIT' };
                }
                return null;
            }
            default: {
                // autostatus/autoread/autotyping/anticall/pmblocker/
                // antidelete: data/<key>.json — { enabled: bool }.
                const fileMap = {
                    autostatus: 'autoStatus.json',
                    autoread: 'autoread.json',
                    autotyping: 'autotyping.json',
                    anticall: 'anticall.json',
                    pmblocker: 'pmblocker.json',
                    antidelete: 'antidelete.json'
                };
                const file = fileMap[key];
                if (!file) return null;
                const cfg = readJsonFileSync(path.join(_dataDir, file), null);
                if (cfg && typeof cfg.enabled === 'boolean') {
                    return { value: cfg.enabled, source: 'legacy:' + file };
                }
                return null;
            }
        }
    } catch {
        return null;
    }
}

// Resolve one toggle: tenant file wins, then legacy, then the default.
// Returns { value, source } where source is 'tenant' | 'legacy:<file>' |
// 'default'. Synchronous — the cache wrapper (getToggle) calls this
// through the loader; callers that need the scope rule use getToggle.
function resolveToggleSync(tenantId, key) {
    assertTenantId(tenantId);
    assertKey(key);
    const tenant = readTenantTogglesSync(tenantId);
    if (tenant && Object.prototype.hasOwnProperty.call(tenant, key)) {
        try {
            return { value: normalizeValue(key, tenant[key]), source: 'tenant' };
        } catch {
            // A corrupt tenant value must not brick the panel — fall
            // through to legacy/default (the bad value is NOT repaired
            // silently; the next setToggle overwrites it).
        }
    }
    const legacy = readLegacyValue(key);
    if (legacy) return legacy;
    return { value: DEFAULTS[key], source: 'default' };
}

// Q23 — MODE dual-write: the tenant file is the single source, but the
// old readers (panel legacy path, messageCount.json consumers) still read
// data/messageCount.json, so a mode write syncs its `isPublic` flag too.
// One function, one place — no other key ever writes legacy files.
function syncLegacyMode(modeValue) {
    try {
        const file = path.join(_dataDir, 'messageCount.json');
        const cfg = readJsonFileSync(file, {});
        cfg.isPublic = (modeValue === 'public');
        if (mayaAtomicStore && typeof mayaAtomicStore.atomicWriteJson === 'function') {
            mayaAtomicStore.atomicWriteJson(file, cfg, { envelope: false });
        } else {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
        }
        return true;
    } catch {
        return false;
    }
}

function writeTenantTogglesSync(tenantId, toggles) {
    const file = togglesFilePath(tenantId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (mayaAtomicStore && typeof mayaAtomicStore.atomicWriteJson === 'function') {
        return mayaAtomicStore.atomicWriteJson(file, toggles, { envelope: false });
    }
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(toggles, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return true;
}

function invalidateCache(tenantId) {
    try {
        if (mayaSettingsCache && typeof mayaSettingsCache.invalidate === 'function') {
            mayaSettingsCache.invalidate(tenantId);
        }
    } catch {}
}

// Async read through the settings cache (scope rule = Q28). Security
// keys throw on load timeout (fail-closed); ui keys fall back to the
// resolved default. Returns the plain value.
async function getToggle(tenantId, key) {
    assertTenantId(tenantId);
    assertKey(key);
    const scope = scopeForKey(key);
    const loader = () => resolveToggleSync(tenantId, key).value;
    if (mayaSettingsCache && typeof mayaSettingsCache.get === 'function') {
        const resolved = resolveToggleSync(tenantId, key);
        return mayaSettingsCache.get(tenantId, scope, 'toggles:' + key, loader, {
            defaultValue: resolved.value
        });
    }
    return resolveToggleSync(tenantId, key).value;
}

// Async read with provenance (panel/debug): { value, source }.
async function getToggleDetailed(tenantId, key) {
    assertTenantId(tenantId);
    assertKey(key);
    const scope = scopeForKey(key);
    const loader = () => resolveToggleSync(tenantId, key);
    if (mayaSettingsCache && typeof mayaSettingsCache.get === 'function') {
        return mayaSettingsCache.get(tenantId, scope, 'toggles-detail:' + key, loader, {
            defaultValue: resolveToggleSync(tenantId, key)
        });
    }
    return resolveToggleSync(tenantId, key);
}

async function getAllToggles(tenantId) {
    assertTenantId(tenantId);
    const out = {};
    for (const key of TOGGLE_KEYS) {
        out[key] = await getToggle(tenantId, key);
    }
    return out;
}

// Write one toggle. Validates key + value (throw on bad input), writes
// the tenant file atomically, invalidates the tenant cache, and — MODE
// only — syncs the legacy messageCount.json flag (Q23). Returns
// { key, value, source: 'tenant' }.
async function setToggle(tenantId, key, value) {
    assertTenantId(tenantId);
    assertKey(key);
    const next = normalizeValue(key, value);
    const current = readTenantTogglesSync(tenantId);
    const updated = { ...current, [key]: next };
    writeTenantTogglesSync(tenantId, updated);
    if (key === 'mode') syncLegacyMode(next);
    invalidateCache(tenantId);
    return { key, value: next, source: 'tenant' };
}

// Flip a boolean toggle (mode flips public <-> private). Text keys
// cycle instead: presence online->offline->typing->paused->online;
// reaction random<->❤️; stickerwm ''<->'Maya'. Number keys have no
// flip — a bare toggle on one throws (the caller must give a value,
// e.g. `.set linklimit 3` / number-reply `23 3`). Returns the same
// shape as setToggle.
async function flipToggle(tenantId, key) {
    assertTenantId(tenantId);
    assertKey(key);
    const current = await getToggle(tenantId, key);
    if (NUMBER_KEYS.includes(key)) {
        throw new Error(`[mayaToggleStore] '${key}' সংখ্যা-সেটিং — মান দাও (যেমন: '.set ${key} 3'), ফ্লিপ করা যায় না`);
    }
    if (key === 'mode') return setToggle(tenantId, key, current === 'public' ? 'private' : 'public');
    if (key === 'presence') {
        const i = PRESENCE_MODES.indexOf(String(current || 'online').toLowerCase());
        return setToggle(tenantId, key, PRESENCE_MODES[(i + 1) % PRESENCE_MODES.length]);
    }
    if (key === 'reaction') {
        return setToggle(tenantId, key, String(current || 'random').toLowerCase() === 'random' ? '❤️' : 'random');
    }
    if (key === 'stickerwm') {
        return setToggle(tenantId, key, String(current || '').trim() ? '' : 'Maya');
    }
    const next = !current;
    return setToggle(tenantId, key, next);
}

module.exports = {
    TOGGLE_KEYS,
    TEXT_KEYS,
    PRESENCE_MODES,
    SECURITY_KEYS,
    NUMBER_KEYS,
    LINKLIMIT_MIN,
    LINKLIMIT_MAX,
    DEFAULTS,
    scopeForKey,
    isValidTenantId,
    normalizeValue,
    resolveToggleSync,
    readTenantTogglesSync,
    readLegacyValue,
    getToggle,
    getToggleDetailed,
    getAllToggles,
    setToggle,
    flipToggle,
    syncLegacyMode,
    setDataDirForTests,
    getDataDir
};
