'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 8 (SET-B) — Settings presets.
 * lib/settings/presets.js — Settings v2.0 audit §5 + v6.0 §4.
 *
 * Four one-tap bundles. Contents were CONFIRMED by Prime on
 * 2026-12-02 14:38 (option tap) — build them exactly as specified,
 * never guessed. Every key is a schema key in lib/settings/engine.js
 * (23 global + 14 group); keys NOT listed in a bundle are left
 * untouched (stickerwm / linklimit are in no bundle — reaction is
 * set only by Standard).
 *
 * Apply path: validate the WHOLE bundle against the schema first,
 * then write key-by-key through the SET-A engine (engine.setSetting
 * -> the atomic toggle store for global keys, the userGroupData store
 * for group keys). Group keys need a group chatId — in a DM they are
 * SKIPPED and reported (a preset cannot set group settings without
 * a group). Every CHANGED key records one history entry
 * (old -> new, via `preset:<id>`); keys already at the bundle value
 * are written but NOT recorded — otherwise one preset would flood
 * the 15-entry history and evict the real changes.
 *
 * `stealth` the PRESET must not be confused with `stealth` the
 * single toggle (row 21) — the preset flips many keys at once.
 *
 * No WhatsApp sends, no secrets, no network.
 */

const engine = (() => {
    try { return require('./engine'); } catch { return null; }
})();

const history = (() => {
    try { return require('./history'); } catch { return null; }
})();

const PRESETS = Object.freeze([
    {
        id: 'stealth',
        name: 'Stealth',
        bn: 'স্টেলথ',
        desc: 'অদৃশ্য — প্রাইভেট, অফলাইন, সব অটো বন্ধ',
        values: Object.freeze({
            mode: 'private', presence: 'offline',
            autostatus: false, autoread: false, autotyping: false,
            autoreact: false, autostatusReact: false, autobio: false,
            autolike: false, startmessage: false,
            anticall: true, pmblocker: true, stealth: true,
            antidelete: false, antiedit: false, antiviewonce: false,
            human: true, voice: true, autoai: false, chatbotpm: false,
            chatbot: false, safe: true, antilink: false, antibadword: false,
            antitag: false, antibot: false, welcome: false, goodbye: false,
            antidemote: false, antipromote: false, antiforeign: false,
            antistatusmention: 'off', events: false, gcpresence: false
        })
    },
    {
        id: 'fortress',
        name: 'Fortress',
        bn: 'দুর্গ',
        desc: 'দুর্গ — সব শিল্ড চালু, গ্রুপ কড়া',
        values: Object.freeze({
            mode: 'private', presence: 'offline',
            anticall: true, pmblocker: true, antidelete: true,
            antiedit: true, antiviewonce: true, stealth: false,
            autostatus: false, autoread: false, autotyping: false,
            autoreact: false, autostatusReact: false, autobio: false,
            autolike: false,
            human: true, voice: true, autoai: false, chatbotpm: false,
            chatbot: false, safe: true, antilink: true, antibadword: true,
            antitag: true, antibot: true, welcome: true, goodbye: true,
            antidemote: true, antipromote: true, antiforeign: true,
            antistatusmention: 'kick', events: true, gcpresence: false
        })
    },
    {
        id: 'standard',
        name: 'Standard',
        bn: 'স্ট্যান্ডার্ড',
        desc: 'স্ট্যান্ডার্ড — ভারসাম্য, দৈনন্দিন ব্যবহার',
        values: Object.freeze({
            mode: 'public', presence: 'online',
            autostatus: false, autoread: true, autotyping: true,
            autoreact: true, autostatusReact: false, autobio: false,
            autolike: false, reaction: 'random', startmessage: true,
            anticall: false, pmblocker: false, antidelete: false,
            antiedit: false, antiviewonce: false, stealth: false,
            human: true, voice: true, autoai: false, chatbotpm: false,
            chatbot: false, safe: true, antilink: false, antibadword: false,
            antitag: false, antibot: false, welcome: true, goodbye: true,
            antidemote: false, antipromote: false, antiforeign: false,
            antistatusmention: 'warn', events: true, gcpresence: true
        })
    },
    {
        id: 'owner-only',
        name: 'Owner-Only',
        bn: 'শুধু মালিক',
        desc: 'শুধু মালিক — শুধু আপনার জন্য, সব বন্ধ',
        values: Object.freeze({
            mode: 'private', presence: 'offline',
            autostatus: false, autoread: false, autotyping: false,
            autoreact: false, autostatusReact: false, autobio: false,
            autolike: false, startmessage: false,
            anticall: true, pmblocker: true, stealth: true,
            antidelete: false, antiedit: false, antiviewonce: false,
            human: true, voice: true, autoai: false, chatbotpm: false,
            chatbot: false, safe: true, antilink: false, antibadword: false,
            antitag: false, antibot: false, welcome: false, goodbye: false,
            antidemote: false, antipromote: false, antiforeign: false,
            antistatusmention: 'off', events: false, gcpresence: false
        })
    }
]);

const ALIASES = Object.freeze({
    stealth: 'stealth', 'স্টেলথ': 'stealth',
    fortress: 'fortress', 'দুর্গ': 'fortress',
    standard: 'standard', 'স্ট্যান্ডার্ড': 'standard',
    'owner-only': 'owner-only', owneronly: 'owner-only', owner: 'owner-only',
    'শুধু মালিক': 'owner-only', 'শুধু-মালিক': 'owner-only'
});

function getPreset(idOrAlias) {
    const id = ALIASES[String(idOrAlias || '').toLowerCase().trim()];
    if (!id) return null;
    return PRESETS.find((p) => p.id === id) || null;
}

function listPresets() {
    return PRESETS;
}

// Read the current value of one key (global via the toggle store,
// group via the engine). Used to compute old -> new for history.
async function readCurrent(tenantId, key, opts = {}) {
    const entry = engine?.getSetting?.(key);
    if (!entry) return null;
    if (entry.scope === 'group') {
        if (!opts.chatId) return null;
        return engine.getGroupSetting(opts.chatId, key, opts.groupStore);
    }
    try {
        const store = require('../mayaToggleStore');
        if (store && typeof store.getToggle === 'function') {
            return await store.getToggle(tenantId, key);
        }
    } catch {}
    return null;
}

// Apply one preset. Validates the WHOLE bundle first (a bad bundle
// value aborts before ANY write), then writes key-by-key through the
// engine and records one history entry per CHANGED key only.
// Returns { preset, applied: [{key, oldValue, value}], skippedGroup: [keys], changed: n }.
async function applyPreset(tenantId, presetId, opts = {}) {
    if (!engine) throw new Error('[settings-presets] schema engine অনুপস্থিত');
    const preset = getPreset(presetId);
    if (!preset) throw new Error(`[settings-presets] অচেনা প্রিসেট: ${String(presetId)}`);
    const entries = Object.entries(preset.values);
    // 1) Validate everything first — nothing is written on a bad bundle.
    for (const [key, value] of entries) {
        const checked = engine.validateValue(key, value);
        if (!checked.ok) throw new Error(`[settings-presets] ${preset.name}: ${checked.error}`);
    }
    // 2) Apply. Group keys without a group chatId are skipped + reported.
    const applied = [];
    const skippedGroup = [];
    for (const [key, value] of entries) {
        const schema = engine.getSetting(key);
        if (schema && schema.scope === 'group' && !opts.chatId) {
            skippedGroup.push(key);
            continue;
        }
        const oldValue = await readCurrent(tenantId, key, opts);
        const res = await engine.setSetting(tenantId, key, value, opts);
        const next = res && res.value !== undefined ? res.value : value;
        applied.push({ key, oldValue, value: next });
        // History: CHANGED keys only — an unchanged key is not a
        // change, and recording all 34 would flood the 15-entry log.
        if (JSON.stringify(oldValue) !== JSON.stringify(next)) {
            try {
                history?.record?.(tenantId, {
                    actor: opts.actor || 'owner',
                    type: 'preset',
                    key,
                    label: schema?.label || key,
                    oldValue: oldValue === undefined ? null : oldValue,
                    newValue: next,
                    via: `preset:${preset.id}`
                });
            } catch {}
        }
    }
    const changed = applied.filter((a) => JSON.stringify(a.oldValue) !== JSON.stringify(a.value)).length;
    return { preset, applied, skippedGroup, changed };
}

module.exports = {
    PRESETS,
    ALIASES,
    getPreset,
    listPresets,
    applyPreset
};
