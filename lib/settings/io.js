'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 8 (SET-B) — Settings export / import.
 * lib/settings/io.js — Settings v2.0 audit §5 + v6.0 §4.
 *
 * Export: allowlisted JSON of the current settings — schema keys
 * ONLY (no secrets by construction; the settings model holds no
 * secrets at all — AI keys live in env, never in toggles). Shape:
 *   { version: 2, app: 'maya-settings', exportedAt, settings: {
 *       global: { mode, autostatus, ... },
 *       group: { '<groupJid>': { chatbot, safe, ... } }   // only in a group
 *   } }
 * Import: whole-file schema validation BEFORE any write — an unknown
 * key, a wrong type, an out-of-range number or a >64KB file rejects
 * the WHOLE file (nothing is applied, 1-line error). A valid file
 * applies through the SET-A engine + records one history entry per
 * CHANGED key (via 'import'); keys already at the imported value
 * are written but NOT recorded — otherwise a full 23-key import
 * would flood the 15-entry history and evict the real changes.
 * Group entries apply only to the group the command runs in; in a
 * DM the group section is ignored.
 *
 * No WhatsApp sends from this module except through the sock the
 * caller passes to extractQuotedJson. No secrets, no network.
 */

const engine = (() => {
    try { return require('./engine'); } catch { return null; }
})();

const history = (() => {
    try { return require('./history'); } catch { return null; }
})();

const MAX_IMPORT_BYTES = 64 * 1024;
const EXPORT_VERSION = 2;

// ── Export ─────────────────────────────────────────────────────────

async function buildExport(tenantId, opts = {}) {
    if (!engine) throw new Error('[settings-io] schema engine অনুপস্থিত');
    const global = {};
    try {
        const store = require('../mayaToggleStore');
        const all = store && typeof store.getAllToggles === 'function'
            ? await store.getAllToggles(tenantId)
            : {};
        for (const entry of engine.getSchema()) {
            if (entry.scope !== 'global') continue;
            if (Object.prototype.hasOwnProperty.call(all, entry.key)) {
                global[entry.key] = all[entry.key];
            } else {
                global[entry.key] = entry.default;
            }
        }
    } catch {
        for (const entry of engine.getSchema()) {
            if (entry.scope === 'global') global[entry.key] = entry.default;
        }
    }
    const doc = {
        version: EXPORT_VERSION,
        app: 'maya-settings',
        exportedAt: new Date().toISOString(),
        settings: { global }
    };
    // Group section only when the command runs inside a group.
    if (opts.chatId && String(opts.chatId).endsWith('@g.us')) {
        const group = {};
        for (const entry of engine.getSchema()) {
            if (entry.scope !== 'group') continue;
            group[entry.key] = engine.getGroupSetting(opts.chatId, entry.key, opts.groupStore);
        }
        doc.settings.group = { [String(opts.chatId)]: group };
    }
    return doc;
}

// ── Import validation (whole file, before any write) ───────────────

function validateSection(section, scope, errorPrefix) {
    if (!section || typeof section !== 'object' || Array.isArray(section)) {
        return { ok: false, error: `${errorPrefix} — ঠিকমতো লেখা হয়নি` };
    }
    const out = {};
    for (const [key, value] of Object.entries(section)) {
        const entry = engine.getSetting(key);
        if (!entry) return { ok: false, error: `অচেনা সেটিং: ${String(key)} — পুরো ফাইল বাতিল` };
        if (entry.scope !== scope) {
            return { ok: false, error: `'${entry.label}' ${scope === 'global' ? 'গ্লোবাল' : 'গ্রুপ'} অংশে দাও — পুরো ফাইল বাতিল` };
        }
        const checked = engine.validateValue(key, value);
        if (!checked.ok) return { ok: false, error: `${checked.error} — পুরো ফাইল বাতিল` };
        out[key] = checked.value;
    }
    return { ok: true, values: out };
}

function validateImport(doc) {
    if (!engine) return { ok: false, error: 'schema engine অনুপস্থিত' };
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        return { ok: false, error: 'JSON ঠিকমতো পড়া যায়নি — পুরো ফাইল বাতিল' };
    }
    if (doc.version !== undefined && doc.version !== EXPORT_VERSION) {
        return { ok: false, error: `ভার্সন ${String(doc.version)} সাপোর্ট করে না (v${EXPORT_VERSION} চাই) — পুরো ফাইল বাতিল` };
    }
    const settings = doc.settings;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return { ok: false, error: 'settings অংশ পেলাম না — পুরো ফাইল বাতিল' };
    }
    const result = { ok: true, global: {}, group: {} };
    // Grouped shape: { global: {...}, group: { '<gid>': {...} } }.
    // Flat shape: { <key>: <value> } = global keys only.
    const hasGrouped = settings.global !== undefined || settings.group !== undefined;
    if (hasGrouped) {
        if (settings.global !== undefined) {
            const g = validateSection(settings.global, 'global', 'global অংশ');
            if (!g.ok) return { ok: false, error: g.error };
            result.global = g.values;
        }
        if (settings.group !== undefined) {
            if (!settings.group || typeof settings.group !== 'object' || Array.isArray(settings.group)) {
                return { ok: false, error: 'group অংশ ঠিকমতো লেখা হয়নি — পুরো ফাইল বাতিল' };
            }
            for (const [gid, section] of Object.entries(settings.group)) {
                if (!String(gid).endsWith('@g.us')) {
                    return { ok: false, error: `গ্রুপ আইডি ঠিক নয়: ${String(gid)} — পুরো ফাইল বাতিল` };
                }
                const g = validateSection(section, 'group', `group ${gid} অংশ`);
                if (!g.ok) return { ok: false, error: g.error };
                result.group[String(gid)] = g.values;
            }
        }
        return result;
    }
    const g = validateSection(settings, 'global', 'settings অংশ');
    if (!g.ok) return { ok: false, error: g.error };
    result.global = g.values;
    return result;
}

// Apply a validated import. Group entries apply ONLY to the group the
// command runs in (other groups' entries are ignored, never applied).
// Returns { applied: [{key, scope, oldValue, value}], ignoredGroup: n }.
async function applyImport(tenantId, validated, opts = {}) {
    if (!engine) throw new Error('[settings-io] schema engine অনুপস্থিত');
    const applied = [];
    let ignoredGroup = 0;
    const recordOne = (key, oldValue, next, scope) => {
        try {
            const schema = engine.getSetting(key);
            history?.record?.(tenantId, {
                actor: opts.actor || 'owner',
                type: 'import',
                key,
                label: schema?.label || key,
                oldValue: oldValue === undefined ? null : oldValue,
                newValue: next,
                via: 'import'
            });
        } catch {}
    };
    for (const [key, value] of Object.entries(validated.global || {})) {
        let oldValue = null;
        try {
            const store = require('../mayaToggleStore');
            if (store && typeof store.getToggle === 'function') oldValue = await store.getToggle(tenantId, key);
        } catch {}
        const res = await engine.setSetting(tenantId, key, value, opts);
        applied.push({ key, scope: 'global', oldValue, value: res?.value !== undefined ? res.value : value });
        if (JSON.stringify(oldValue) !== JSON.stringify(applied[applied.length - 1].value)) {
            recordOne(key, oldValue, applied[applied.length - 1].value, 'global');
        }
    }
    const groupEntries = validated.group || {};
    for (const [gid, section] of Object.entries(groupEntries)) {
        if (!opts.chatId || String(gid) !== String(opts.chatId)) {
            ignoredGroup += Object.keys(section || {}).length;
            continue;
        }
        for (const [key, value] of Object.entries(section || {})) {
            const oldValue = engine.getGroupSetting(opts.chatId, key, opts.groupStore);
            const res = await engine.setSetting(tenantId, key, value, opts);
            applied.push({ key, scope: 'group', oldValue, value: res?.value !== undefined ? res.value : value });
            if (JSON.stringify(oldValue) !== JSON.stringify(applied[applied.length - 1].value)) {
                recordOne(key, oldValue, applied[applied.length - 1].value, 'group');
            }
        }
    }
    return { applied, ignoredGroup };
}

// ── History rendering ──────────────────────────────────────────────

const DHAKA_FMT = (() => {
    try {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short',
            hour: '2-digit', minute: '2-digit', hour12: false
        });
    } catch { return null; }
})();

function formatHistoryTime(ts) {
    try {
        return DHAKA_FMT ? DHAKA_FMT.format(new Date(Number(ts) || 0)) : new Date(Number(ts) || 0).toISOString();
    } catch {
        return String(ts);
    }
}

function formatHistoryValue(key, value) {
    if (value === null || value === undefined) return '—';
    try {
        return engine?.describeValue?.(key, value) ?? String(value);
    } catch {
        return String(value);
    }
}

function renderHistoryText(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) return '📋 *সেটিংস হিস্টোরি:* এখনো কোনো পরিবর্তন জমা নেই।';
    const lines = ['📋 *সেটিংস হিস্টোরি (শেষ ১৫টি):*'];
    for (const e of list) {
        lines.push(`• ${formatHistoryTime(e.ts)} · ${e.label || e.key} · ${formatHistoryValue(e.key, e.oldValue)} → ${formatHistoryValue(e.key, e.newValue)} · ${e.via || e.type || ''}`);
    }
    return lines.join('\n');
}

// ── Quoted JSON extraction (import source) ─────────────────────────

function unwrapMessage(message) {
    let m = (message && message.message) || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    return m;
}

function quotedTextOf(m) {
    const ctx = m.extendedTextMessage?.contextInfo || null;
    const q = ctx?.quotedMessage || null;
    if (!q) return null;
    return q.conversation || q.extendedTextMessage?.text || null;
}

// Pull the JSON text the user replied to: a quoted document (downloaded)
// or quoted plain text. Also accepts a document sent with the command
// itself. Returns { ok: true, text } or { ok: false, error } (Bengali).
async function extractQuotedJson(sock, chatId, message, opts = {}) {
    try {
        const m = unwrapMessage(message);
        const ctx = m.extendedTextMessage?.contextInfo || null;
        const quoted = ctx?.quotedMessage || null;
        const downloadFn = opts.downloadMediaMessage
            || (sock && typeof sock.downloadMediaMessage === 'function'
                ? sock.downloadMediaMessage.bind(sock) : null);
        const downloadOne = async (dlMsg) => {
            if (!downloadFn) return null;
            const buf = await downloadFn(dlMsg, 'buffer', {}, { logger: undefined, reuploadRequest: sock?.updateMediaMessage });
            if (!buf) return null;
            return Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
        };
        // 1) Quoted document.
        if (quoted?.documentMessage) {
            const dlMsg = {
                key: { remoteJid: chatId, id: ctx.stanzaId, participant: ctx.participant },
                message: quoted
            };
            const text = await downloadOne(dlMsg);
            if (text) return checkSize(text);
            return { ok: false, error: 'ডকুমেন্ট ডাউনলোড করা যায়নি — আবার চেষ্টা করো।' };
        }
        // 2) Quoted plain text.
        const qtext = quotedTextOf(m);
        if (qtext && qtext.trim()) return checkSize(qtext.trim());
        // 3) Document sent with the command itself.
        if (m.documentMessage) {
            const text = await downloadOne(message);
            if (text) return checkSize(text);
            return { ok: false, error: 'ডকুমেন্ট ডাউনলোড করা যায়নি — আবার চেষ্টা করো।' };
        }
        return { ok: false, error: 'ইমপোর্ট করতে JSON ফাইল/টেক্সটের রিপ্লাই দিয়ে লেখো: .settings import' };
    } catch {
        return { ok: false, error: 'JSON পড়া যায়নি — ফাইলটা ঠিক আছে কি না দেখো।' };
    }
}

function checkSize(text) {
    const t = String(text || '');
    if (Buffer.byteLength(t, 'utf8') > MAX_IMPORT_BYTES) {
        return { ok: false, error: 'ফাইলটা অনেক বড় (৬৪KB-এর বেশি) — পুরো ফাইল বাতিল' };
    }
    return { ok: true, text: t };
}

module.exports = {
    MAX_IMPORT_BYTES,
    EXPORT_VERSION,
    buildExport,
    validateImport,
    applyImport,
    renderHistoryText,
    formatHistoryTime,
    extractQuotedJson
};
