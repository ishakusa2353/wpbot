'use strict';
/**
 * Maya M5 — Chat Labels (gateway capability, evolution-api + waha-core adapt).
 *
 * Evolution উৎস: `label.router.ts` (findLabels + handleLabel — চ্যাটে
 * লেবেল লাগানো/খোলা)। WAHA উৎস: `labels.controller.ts:45-166` (CRUD +
 * per-chat get/put + chats-by-label; সর্বোচ্চ ২০ কাস্টম লেবেল, নাম-অনন্য,
 * রঙ + colorHex)।
 * Maya শেল নতুন (CJS) — স্টোর per-tenant `maya_labels.json`
 * (mayaAtomicStore envelope + lock)।
 *
 * আকৃতি: labels: [{ id, name, color, colorHex, createdAt }],
 * chatLabels: { <chatJid>: [labelId, ...] }।
 * লেবেল-মিউটেশন (create/rename/delete/tag/untag) `.label` কমান্ডে শুধু
 * ওনারের — লেবেল পরে অটোমেশন-নিয়মের ইনপুট হবে বলে M5-এ মালিকানা
 * ওনার-কেন্দ্রিক রাখা হয়েছে (M5-WIRING.md দেখো)।
 */

const path = require('path');

const mayaAtomicStore = require('./mayaAtomicStore');

const LABELS_FILE = 'maya_labels.json';
const MAX_LABELS = 20;
const MAX_LABEL_NAME_LEN = 30;

const LABEL_COLORS = Object.freeze({
    red: '#EA4335',
    green: '#34A853',
    blue: '#4285F4',
    yellow: '#FBBC04',
    purple: '#9334E6',
    orange: '#FF6D01',
    teal: '#00ACC1',
    pink: '#EC407A',
    brown: '#8D6E63',
    grey: '#5F6368'
});
const DEFAULT_LABEL_COLOR = 'grey';

function _isSafeTenantId(tenantId) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) return false;
    if (tenantId === '.' || tenantId === '..' || tenantId === 'unknown') return false;
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tenantId);
}

function _tenantFilePath(tenantId, baseDir) {
    const id = _isSafeTenantId(tenantId) ? tenantId : 'root';
    const root = baseDir
        ? path.resolve(String(baseDir))
        : path.resolve(process.cwd(), 'data', 'tenants', id);
    const resolved = path.resolve(root, LABELS_FILE);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error('[mayaLabels] containment ব্যর্থ: ' + LABELS_FILE);
    }
    return resolved;
}

function _unwrap(raw) {
    if (raw && typeof raw === 'object' && raw.payload && typeof raw.payload === 'object') return raw.payload;
    if (raw && typeof raw === 'object' && Array.isArray(raw.labels)) return raw;
    return null;
}

function _defaultData() {
    return { version: 1, labels: [], chatLabels: {} };
}

function _sanitize(data) {
    const out = _defaultData();
    if (data && typeof data === 'object') {
        if (Array.isArray(data.labels)) {
            out.labels = data.labels
                .filter((l) => l && typeof l === 'object' && typeof l.id === 'string' && typeof l.name === 'string')
                .slice(0, MAX_LABELS)
                .map((l) => ({
                    id: String(l.id),
                    name: String(l.name),
                    color: LABEL_COLORS[String(l.color)] ? String(l.color) : DEFAULT_LABEL_COLOR,
                    colorHex: LABEL_COLORS[String(l.color)] || LABEL_COLORS[DEFAULT_LABEL_COLOR],
                    createdAt: Number(l.createdAt) || Date.now()
                }));
        }
        if (data.chatLabels && typeof data.chatLabels === 'object') {
            for (const [jid, ids] of Object.entries(data.chatLabels)) {
                if (!isChatJid(jid) || !Array.isArray(ids)) continue;
                const kept = ids.filter((id) => out.labels.some((l) => l.id === id));
                if (kept.length > 0) out.chatLabels[jid] = [...new Set(kept)];
            }
        }
    }
    return out;
}

function isChatJid(jid) {
    if (typeof jid !== 'string' || !jid) return false;
    return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@g.us') || jid.endsWith('@lid');
}

function _cleanName(name) {
    if (typeof name !== 'string') return '';
    return name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_LABEL_NAME_LEN + 20);
}

function createLabelStore(opts = {}) {
    const tenantId = _isSafeTenantId(opts.tenantId) ? opts.tenantId : 'root';
    const filePath = _tenantFilePath(tenantId, opts.baseDir);

    function load() {
        const raw = mayaAtomicStore.readJson(filePath, null);
        return _sanitize(_unwrap(raw));
    }

    function save(data) {
        return mayaAtomicStore.atomicWriteJson(filePath, _sanitize(data), { envelope: true, tenantId });
    }

    function listLabels() {
        return load().labels.map((l) => ({ id: l.id, name: l.name, color: l.color, colorHex: l.colorHex }));
    }

    function getLabel(idOrName) {
        const data = load();
        const key = String(idOrName || '').trim();
        return data.labels.find((l) => l.id === key)
            || data.labels.find((l) => l.name.toLowerCase() === key.toLowerCase())
            || null;
    }

    function findLabelByName(name) {
        const data = load();
        const n = _cleanName(name).toLowerCase();
        if (!n) return null;
        return data.labels.find((l) => l.name.toLowerCase() === n) || null;
    }

    function createLabel(name, color) {
        const clean = _cleanName(name);
        if (!clean) return { ok: false, error: 'লেবেলের নাম খালি' };
        if (clean.length > MAX_LABEL_NAME_LEN) {
            return { ok: false, error: 'লেবেলের নাম সর্বোচ্চ ' + MAX_LABEL_NAME_LEN + ' অক্ষর' };
        }
        const data = load();
        if (data.labels.some((l) => l.name.toLowerCase() === clean.toLowerCase())) {
            return { ok: false, error: 'এই নামে লেবেল আগেই আছে' };
        }
        if (data.labels.length >= MAX_LABELS) {
            return { ok: false, error: 'সর্বোচ্চ ' + MAX_LABELS + 'টি লেবেল' };
        }
        const colorName = LABEL_COLORS[String(color || '').toLowerCase()] ? String(color).toLowerCase() : DEFAULT_LABEL_COLOR;
        const label = {
            id: 'lbl_' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36),
            name: clean,
            color: colorName,
            colorHex: LABEL_COLORS[colorName],
            createdAt: Date.now()
        };
        data.labels.push(label);
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true, label: { id: label.id, name: label.name, color: label.color, colorHex: label.colorHex } };
    }

    function renameLabel(idOrName, newName) {
        const clean = _cleanName(newName);
        if (!clean) return { ok: false, error: 'নতুন নাম খালি' };
        if (clean.length > MAX_LABEL_NAME_LEN) {
            return { ok: false, error: 'লেবেলের নাম সর্বোচ্চ ' + MAX_LABEL_NAME_LEN + ' অক্ষর' };
        }
        const data = load();
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি' };
        if (data.labels.some((l) => l.id !== label.id && l.name.toLowerCase() === clean.toLowerCase())) {
            return { ok: false, error: 'এই নামে লেবেল আগেই আছে' };
        }
        const target = data.labels.find((l) => l.id === label.id);
        target.name = clean;
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true, label: { id: target.id, name: target.name, color: target.color, colorHex: target.colorHex } };
    }

    function setLabelColor(idOrName, color) {
        const colorName = String(color || '').toLowerCase();
        if (!LABEL_COLORS[colorName]) {
            return { ok: false, error: 'রঙ হতে হবে: ' + Object.keys(LABEL_COLORS).join(', ') };
        }
        const data = load();
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি' };
        const target = data.labels.find((l) => l.id === label.id);
        target.color = colorName;
        target.colorHex = LABEL_COLORS[colorName];
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true, label: { id: target.id, name: target.name, color: target.color, colorHex: target.colorHex } };
    }

    function deleteLabel(idOrName) {
        const data = load();
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি' };
        data.labels = data.labels.filter((l) => l.id !== label.id);
        for (const jid of Object.keys(data.chatLabels)) {
            data.chatLabels[jid] = data.chatLabels[jid].filter((id) => id !== label.id);
            if (data.chatLabels[jid].length === 0) delete data.chatLabels[jid];
        }
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function assignLabel(chatJid, idOrName) {
        if (!isChatJid(chatJid)) return { ok: false, error: 'চ্যাট JID ভুল' };
        const data = load();
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি' };
        const list = data.chatLabels[chatJid] || [];
        if (list.includes(label.id)) return { ok: true, already: true, label };
        list.push(label.id);
        data.chatLabels[chatJid] = list;
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true, label };
    }

    function unassignLabel(chatJid, idOrName) {
        if (!isChatJid(chatJid)) return { ok: false, error: 'চ্যাট JID ভুল' };
        const data = load();
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি' };
        const list = data.chatLabels[chatJid] || [];
        if (!list.includes(label.id)) return { ok: false, error: 'এই চ্যাটে লেবেলটি লাগানো নেই' };
        data.chatLabels[chatJid] = list.filter((id) => id !== label.id);
        if (data.chatLabels[chatJid].length === 0) delete data.chatLabels[chatJid];
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function getChatLabels(chatJid) {
        if (!isChatJid(chatJid)) return [];
        const data = load();
        const ids = data.chatLabels[chatJid] || [];
        return data.labels.filter((l) => ids.includes(l.id))
            .map((l) => ({ id: l.id, name: l.name, color: l.color, colorHex: l.colorHex }));
    }

    function getChatsByLabel(idOrName) {
        const label = getLabel(idOrName);
        if (!label) return { ok: false, error: 'লেবেল পাওয়া যায়নি', chats: [] };
        const data = load();
        const chats = Object.keys(data.chatLabels).filter((jid) => (data.chatLabels[jid] || []).includes(label.id));
        return { ok: true, label: { id: label.id, name: label.name }, chats };
    }

    function getStats() {
        const data = load();
        return { labels: data.labels.length, assignedChats: Object.keys(data.chatLabels).length };
    }

    return {
        filePath,
        listLabels,
        getLabel,
        findLabelByName,
        createLabel,
        renameLabel,
        setLabelColor,
        deleteLabel,
        assignLabel,
        unassignLabel,
        getChatLabels,
        getChatsByLabel,
        getStats
    };
}

module.exports = {
    LABELS_FILE,
    MAX_LABELS,
    MAX_LABEL_NAME_LEN,
    LABEL_COLORS,
    DEFAULT_LABEL_COLOR,
    isChatJid,
    createLabelStore
};
