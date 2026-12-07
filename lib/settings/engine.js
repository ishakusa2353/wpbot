'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 7 (SET-A) — Typed settings schema engine.
 * lib/settings/engine.js — Settings v2.0 audit §5 + v6.0 §4.
 *
 * ONE schema table for every setting the panel knows:
 *   { id, key, category, type, options?, min?, max?, default,
 *     scope: 'global' | 'group', ownerOnly, label, desc }
 *
 * Types: boolean | enum | number | string. The FIRST number-typed key
 * is `linklimit` (0–5, matching the sanitizer env cap) — the audit's
 * "number type first" requirement. `scope` decides the write path:
 *   - global -> the EXISTING atomic mayaToggleStore path (tmp→rename,
 *     lib/mayaToggleStore.js:326-327 — never re-implemented here)
 *   - group  -> the EXISTING userGroupData store (lib/index.js):
 *     dedicated setters where they exist (chatbot / antilink /
 *     antibadword / antitag / welcome / goodbye / safe), direct
 *     record mutation + saveUserGroupData(data, true) elsewhere.
 *     Group keys are display-only in the panel until this unit; the
 *     write path lands here (audit SET-A step 3). Group number-reply
 *     stays DM-only (main.js gate unchanged).
 *
 * Honest limits (documented, not hidden):
 *   - `linklimit` is ARMED but its enforcement reader (the sanitizer)
 *     still reads the env config, not the tenant store — same pattern
 *     as the `voice` toggle (D5-4). The panel shows/sets the tenant
 *     value; the sanitizer opts in later.
 *   - Group toggles whose enforcement hooks are still open (M1
 *     fragment: participant/join/status-mention/presence) can be
 *     flipped before their enforcement lands — pre-existing gap.
 *   - Presets / export / import / history are SET-B, not here.
 *
 * No WhatsApp sends, no secrets, no network. Pure validation + the
 * two existing stores. The group store is injectable (4th arg) so
 * tests never touch the repo's real data/userGroupData.json.
 */

const mayaToggleStore = (() => {
    try { return require('../mayaToggleStore'); } catch { return null; }
})();

const CATEGORIES = Object.freeze([
    { id: 'core', title: '🌐 Core & Automation', icon: '🌐' },
    { id: 'security', title: '🛡️ Security & Shield', icon: '🛡️' },
    { id: 'ai', title: '🧠 AI & Voice Studio', icon: '🧠' },
    { id: 'media', title: '🎬 Media & Performance', icon: '🎬' },
    { id: 'group', title: '👥 Group Settings', icon: '👥' }
]);

// desc ≤72 chars (picker row descriptions, NativeFlow rule).
const SCHEMA = Object.freeze([
    // ── 🌐 CORE & AUTOMATION (11) ──────────────────────────────
    { id: 'mode', key: 'mode', category: 'core', type: 'enum', options: ['public', 'private'], default: 'public', scope: 'global', ownerOnly: true, label: 'MODE', desc: 'বট পাবলিক না প্রাইভেট মোডে চলবে' },
    { id: 'autostatus', key: 'autostatus', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO STATUS', desc: 'অন্যের স্ট্যাটাস অটো দেখা' },
    { id: 'autoread', key: 'autoread', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO READ', desc: 'মেসেজ অটো পড়া (সিন)' },
    { id: 'autotyping', key: 'autotyping', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO TYPING', desc: 'টাইপিং দেখানো' },
    { id: 'autoreact', key: 'autoreact', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO REACT', desc: 'মেসেজে অটো রিঅ্যাক্ট' },
    { id: 'autostatusReact', key: 'autostatusReact', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO STATUS REACT', desc: 'স্ট্যাটাসে অটো রিঅ্যাক্ট' },
    { id: 'autobio', key: 'autobio', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO BIO', desc: 'অটো বায়ো আপডেট' },
    { id: 'autolike', key: 'autolike', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO LIKE', desc: 'স্ট্যাটাসে অটো লাইক' },
    { id: 'presence', key: 'presence', category: 'core', type: 'enum', options: ['online', 'offline', 'typing', 'paused'], default: 'online', scope: 'global', ownerOnly: true, label: 'PRESENCE', desc: 'অনলাইন / অফলাইন / টাইপিং' },
    { id: 'reaction', key: 'reaction', category: 'core', type: 'string', default: 'random', scope: 'global', ownerOnly: true, label: 'REACTION', desc: 'রিঅ্যাক্ট ইমোজি (random/❤️)' },
    { id: 'startmessage', key: 'startmessage', category: 'core', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'START MESSAGE', desc: 'শুরুর মেসেজ পাঠানো' },
    // ── 🛡️ SECURITY & SHIELD (6) ──────────────────────────────
    { id: 'anticall', key: 'anticall', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'ANTI CALL', desc: 'অচেনা কল ব্লক' },
    { id: 'pmblocker', key: 'pmblocker', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'PM BLOCKER', desc: 'অচেনা DM ব্লক' },
    { id: 'antidelete', key: 'antidelete', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'ANTI DELETE', desc: 'মোছা মেসেজ ধরা' },
    { id: 'antiedit', key: 'antiedit', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'ANTI EDIT', desc: 'এডিট করা মেসেজ ধরা' },
    { id: 'antiviewonce', key: 'antiviewonce', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'ANTI VIEW-ONCE', desc: 'ভিউ-ওয়ান্স মেসেজ ধরা' },
    { id: 'stealth', key: 'stealth', category: 'security', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'STEALTH MODE', desc: 'স্টেলথ মোড' },
    // ── 🧠 AI & VOICE STUDIO (4) ──────────────────────────────
    { id: 'human', key: 'human', category: 'ai', type: 'boolean', default: true, scope: 'global', ownerOnly: true, label: 'HUMAN PERSONA', desc: 'মানুষের মতো কথা বলা' },
    { id: 'voice', key: 'voice', category: 'ai', type: 'boolean', default: true, scope: 'global', ownerOnly: true, label: 'AI/VOICE', desc: 'ভয়েস/AI উত্তর' },
    { id: 'autoai', key: 'autoai', category: 'ai', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'AUTO AI', desc: 'অটো AI উত্তর' },
    { id: 'chatbotpm', key: 'chatbotpm', category: 'ai', type: 'boolean', default: false, scope: 'global', ownerOnly: true, label: 'PM CHATBOT', desc: 'DM-এ চ্যাটবট' },
    // ── 🎬 MEDIA & PERFORMANCE (2) ────────────────────────────
    { id: 'stickerwm', key: 'stickerwm', category: 'media', type: 'string', default: '', scope: 'global', ownerOnly: true, label: 'STICKER WM', desc: 'স্টিকার ওয়াটারমার্ক' },
    { id: 'linklimit', key: 'linklimit', category: 'media', type: 'number', min: 0, max: 5, default: 1, scope: 'global', ownerOnly: true, label: 'LINK LIMIT', desc: 'প্রতি চ্যাটে দৈনিক লিংক সীমা' },
    // ── 👥 GROUP SETTINGS (14, scope: group) ──────────────────
    { id: 'group.chatbot', key: 'chatbot', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'CHATBOT', desc: 'গ্রুপে চ্যাটবট' },
    { id: 'group.safe', key: 'safe', category: 'group', type: 'boolean', default: true, scope: 'group', ownerOnly: true, label: 'LINK SHIELD', desc: 'গ্রুপ অ্যান্টি-লিংক শিল্ড' },
    { id: 'group.antilink', key: 'antilink', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTILINK', desc: 'গ্রুপে লিংক ব্লক' },
    { id: 'group.antibadword', key: 'antibadword', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTIBADWORD', desc: 'খারাপ শব্দ ব্লক' },
    { id: 'group.antitag', key: 'antitag', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTITAG', desc: 'ট্যাগ স্প্যাম ব্লক' },
    { id: 'group.antibot', key: 'antibot', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTIBOT', desc: 'বট-মেসেজ ব্লক' },
    { id: 'group.welcome', key: 'welcome', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'WELCOME', desc: 'নতুন সদস্যকে স্বাগতম' },
    { id: 'group.goodbye', key: 'goodbye', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'GOODBYE', desc: 'বিদায় মেসেজ' },
    { id: 'group.antidemote', key: 'antidemote', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTI DEMOTE', desc: 'অ্যাডমিন নামানো রোধ' },
    { id: 'group.antipromote', key: 'antipromote', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTI PROMOTE', desc: 'অ্যাডমিন বানানো রোধ' },
    { id: 'group.antiforeign', key: 'antiforeign', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'ANTI FOREIGN', desc: 'বিদেশি নম্বর রোধ' },
    { id: 'group.antistatusmention', key: 'antistatusmention', category: 'group', type: 'enum', options: ['off', 'warn', 'kick'], default: 'off', scope: 'group', ownerOnly: true, label: 'STATUS MENTION', desc: 'স্ট্যাটাস-মেনশন (off/warn/kick)' },
    { id: 'group.events', key: 'events', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'GROUP EVENTS', desc: 'গ্রুপ ইভেন্ট নোটিশ' },
    { id: 'group.gcpresence', key: 'gcpresence', category: 'group', type: 'boolean', default: false, scope: 'group', ownerOnly: true, label: 'GROUP PRESENCE', desc: 'গ্রুপ প্রেজেন্স' }
]);

const BY_KEY = new Map(SCHEMA.map((s) => [s.key, s]));
const BY_ID = new Map(SCHEMA.map((s) => [s.id, s]));

function getSetting(key) {
    return BY_KEY.get(String(key || '')) || null;
}

function getSchema() {
    return SCHEMA;
}

function listByCategory(categoryId) {
    return SCHEMA.filter((s) => s.category === categoryId);
}

// Validate + normalise a value against the schema. Returns
// { ok: true, value } or { ok: false, error } (Bengali, safe to show).
function validateValue(key, value) {
    const entry = getSetting(key);
    if (!entry) return { ok: false, error: `অচেনা সেটিং: ${String(key)}` };
    if (entry.type === 'boolean') {
        if (typeof value === 'boolean') return { ok: true, value };
        if (typeof value === 'string') {
            const v = value.toLowerCase().trim();
            if (v === 'on' || v === 'true' || v === 'চালু') return { ok: true, value: true };
            if (v === 'off' || v === 'false' || v === 'বন্ধ') return { ok: true, value: false };
        }
        return { ok: false, error: `'${entry.label}'-এ on/off দাও` };
    }
    if (entry.type === 'enum') {
        const v = String(value == null ? '' : value).toLowerCase().trim();
        if (entry.options.includes(v)) return { ok: true, value: v };
        return { ok: false, error: `'${entry.label}'-এ ${entry.options.join('/')} দাও` };
    }
    if (entry.type === 'number') {
        const n = typeof value === 'number' ? value : Number(String(value == null ? '' : value).trim());
        if (Number.isInteger(n) && n >= entry.min && n <= entry.max) return { ok: true, value: n };
        return { ok: false, error: `'${entry.label}'-এ ${entry.min}–${entry.max}-এর মধ্যে সংখ্যা দাও` };
    }
    // string
    const v = String(value == null ? '' : value).trim();
    if (entry.key === 'stickerwm' && v.length > 40) return { ok: false, error: `'${entry.label}' সর্বোচ্চ ৪০ অক্ষর` };
    if (entry.key === 'reaction') {
        const low = v.toLowerCase();
        if (low === 'random') return { ok: true, value: 'random' };
        const cps = Array.from(v);
        if (cps.length >= 1 && cps.length <= 2 && /[^\p{L}\p{N}\s]/u.test(v)) return { ok: true, value: v };
        return { ok: false, error: `'${entry.label}'-এ random বা একটি ইমোজি দাও` };
    }
    return { ok: true, value: v };
}

// Display string for a stored value (panel + confirmation lines).
function describeValue(key, value) {
    const entry = getSetting(key);
    if (!entry) return String(value == null ? '—' : value);
    if (entry.type === 'boolean') return value ? '🟢 ON' : '⚪ OFF';
    if (entry.type === 'enum' || entry.type === 'number') return String(value).toUpperCase();
    const v = String(value == null ? '' : value).trim();
    return v ? (entry.key === 'stickerwm' ? `"${v}"` : v) : '—';
}

// ── Group read/write (scope: group) ──────────────────────────────────

function defaultGroupStore() {
    try { return require('../index'); } catch { return null; }
}

// Is a stored group record "on"? Readers accept boolean or {enabled}.
function recordEnabled(rec) {
    if (typeof rec === 'boolean') return rec;
    if (rec && typeof rec === 'object') return rec.enabled === true;
    return false;
}

// Current group value for a key (schema-typed). Null store -> default.
function getGroupSetting(chatId, key, groupStore) {
    const entry = getSetting(key);
    if (!entry || entry.scope !== 'group') return null;
    const store = groupStore || defaultGroupStore();
    if (!store || typeof store.loadUserGroupData !== 'function') return entry.default;
    try {
        const data = store.loadUserGroupData() || {};
        if (entry.type === 'enum') {
            const raw = data[entry.key]?.[String(chatId)];
            const v = String(raw == null ? '' : raw).toLowerCase();
            return entry.options.includes(v) ? v : entry.default;
        }
        const rec = data[entry.key]?.[String(chatId)];
        if (rec === undefined) return entry.default;
        return recordEnabled(rec);
    } catch { return entry.default; }
}

// Write one group setting through the existing userGroupData store.
// Dedicated setters where they exist; otherwise a direct record
// mutation in the reader-expected shape + immediate atomic persist.
// Returns { key, value, source: 'group' }. Throws on unknown key /
// bad value / missing store.
async function setGroupSetting(chatId, key, value, groupStore) {
    const entry = getSetting(key);
    if (!entry) throw new Error(`[settings-engine] unknown setting: ${JSON.stringify(key)}`);
    if (entry.scope !== 'group') throw new Error(`[settings-engine] '${key}' is not a group setting`);
    const checked = validateValue(key, value);
    if (!checked.ok) throw new Error(`[settings-engine] ${checked.error}`);
    const store = groupStore || defaultGroupStore();
    if (!store) throw new Error('[settings-engine] userGroupData store অনুপস্থিত');
    const next = checked.value;
    const gid = String(chatId);

    // Dedicated setters (lib/index.js) where they exist. A branch only
    // returns when it actually acted — when the store lacks the setter,
    // control falls through to the direct-mutation block below instead
    // of silently reporting success (a bare store must still write).
    if (entry.key === 'chatbot' && typeof store.setChatbot === 'function') {
        await store.setChatbot(gid, next, { byOwner: true });
        return { key, value: next, source: 'group' };
    }
    if (entry.key === 'antilink' || entry.key === 'antibadword' || entry.key === 'antitag') {
        const setter = entry.key === 'antilink' ? store.setAntilink : entry.key === 'antibadword' ? store.setAntibadword : store.setAntitag;
        const remover = entry.key === 'antilink' ? store.removeAntilink : entry.key === 'antibadword' ? store.removeAntibadword : store.removeAntitag;
        if (next && typeof setter === 'function') {
            await setter(gid, 'on', 'delete');
            return { key, value: next, source: 'group' };
        }
        if (!next && typeof remover === 'function') {
            await remover(gid);
            return { key, value: next, source: 'group' };
        }
    }
    if (entry.key === 'welcome') {
        if (next && typeof store.addWelcome === 'function') {
            await store.addWelcome(gid, true);
            return { key, value: next, source: 'group' };
        }
        if (!next && typeof store.delWelcome === 'function') {
            await store.delWelcome(gid);
            return { key, value: next, source: 'group' };
        }
    }
    if (entry.key === 'goodbye') {
        if (next && typeof store.addGoodbye === 'function') {
            await store.addGoodbye(gid, true);
            return { key, value: next, source: 'group' };
        }
        if (!next && typeof store.delGoodbye === 'function') {
            await store.delGoodbye(gid);
            return { key, value: next, source: 'group' };
        }
    }
    if (entry.key === 'safe' && typeof store.setGroupSafeMode === 'function') {
        await store.setGroupSafeMode(gid, next);
        return { key, value: next, source: 'group' };
    }

    // Direct record mutation (keys with no dedicated setter + safe
    // fallback): the reader-expected shape, immediate atomic persist.
    if (typeof store.loadUserGroupData !== 'function' || typeof store.saveUserGroupData !== 'function') {
        throw new Error('[settings-engine] userGroupData store-এ লেখা যাচ্ছে না');
    }
    const data = store.loadUserGroupData() || {};
    const mapKey = entry.key;
    if (!data[mapKey] || typeof data[mapKey] !== 'object') data[mapKey] = {};
    if (entry.type === 'enum') {
        data[mapKey][gid] = next;
    } else {
        data[mapKey][gid] = { enabled: Boolean(next), updatedAt: Date.now() };
    }
    await store.saveUserGroupData(data, true);
    return { key, value: next, source: 'group' };
}

// ── Unified write ────────────────────────────────────────────────────

// Write one setting (global or group). `opts.chatId` is required for
// group-scoped keys. Returns the store result { key, value, source }.
async function setSetting(tenantId, key, value, opts = {}) {
    const entry = getSetting(key);
    if (!entry) throw new Error(`[settings-engine] unknown setting: ${JSON.stringify(key)}`);
    if (entry.scope === 'group') {
        if (!opts.chatId) throw new Error(`[settings-engine] '${key}' শুধু গ্রুপে বদলানো যায়`);
        return setGroupSetting(opts.chatId, key, value, opts.groupStore);
    }
    if (!mayaToggleStore) throw new Error('[settings-engine] mayaToggleStore অনুপস্থিত');
    return mayaToggleStore.setToggle(tenantId, key, value);
}

module.exports = {
    CATEGORIES,
    SCHEMA,
    getSetting,
    getSchema,
    listByCategory,
    validateValue,
    describeValue,
    getGroupSetting,
    setGroupSetting,
    setSetting
};
