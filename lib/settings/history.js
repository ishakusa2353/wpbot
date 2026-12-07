'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 8 (SET-B) — Settings change history.
 * lib/settings/history.js — Settings v2.0 audit §5 + v6.0 §4.
 *
 * Append-only JSON history of settings changes (last 15 entries):
 *   { ts, actor, type, key, label, oldValue, newValue, via }
 *   - type: 'toggle' | 'preset' | 'import'
 *   - via: 'set' | 'number' | 'preset:<id>' | 'import'
 *
 * One file per tenant, next to the toggle store:
 *   <dataDir>/tenants/<tenantId>/settingsHistory.json
 * The data dir is resolved lazily from lib/mayaToggleStore.getDataDir()
 * (so tests that setDataDirForTests() isolate history automatically);
 * setDataDirForTests() overrides it directly. Writes are tmp→rename
 * (same pattern as the toggle store's own fallback) and NEVER throw —
 * a failed history write must never break a settings change.
 *
 * No WhatsApp sends, no secrets, no network.
 */

const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 15;

let _dataDirOverride = null;

function setDataDirForTests(dir) {
    _dataDirOverride = String(dir || '');
    return _dataDirOverride;
}

function resolveDataDir() {
    if (_dataDirOverride) return _dataDirOverride;
    try {
        const store = require('../mayaToggleStore');
        if (store && typeof store.getDataDir === 'function') {
            const d = store.getDataDir();
            if (d) return d;
        }
    } catch {}
    return path.join(__dirname, '..', '..', 'data');
}

function sanitizeTenantId(tenantId) {
    const t = String(tenantId || 'root').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    return t || 'root';
}

function historyFilePath(tenantId) {
    return path.join(resolveDataDir(), 'tenants', sanitizeTenantId(tenantId), 'settingsHistory.json');
}

// Read the stored entries (oldest first). Corrupt/missing file -> [].
function readEntries(tenantId) {
    try {
        const raw = fs.readFileSync(historyFilePath(tenantId), 'utf8');
        const parsed = JSON.parse(raw);
        const entries = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.entries) ? parsed.entries : []);
        return entries.filter((e) => e && typeof e === 'object');
    } catch {
        return [];
    }
}

function writeEntries(tenantId, entries) {
    const target = historyFilePath(tenantId);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8');
        fs.renameSync(tmp, target);
        return true;
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

// Record one change. Never throws; returns true when stored.
function record(tenantId, entry = {}) {
    try {
        if (!entry || typeof entry !== 'object' || !entry.key) return false;
        const stored = readEntries(tenantId);
        stored.push({
            ts: Number(entry.ts) || Date.now(),
            actor: String(entry.actor || 'owner'),
            type: String(entry.type || 'toggle'),
            key: String(entry.key),
            label: String(entry.label || entry.key),
            oldValue: entry.oldValue === undefined ? null : entry.oldValue,
            newValue: entry.newValue === undefined ? null : entry.newValue,
            via: String(entry.via || 'set')
        });
        return writeEntries(tenantId, stored.slice(-MAX_ENTRIES));
    } catch {
        return false;
    }
}

// Last N entries, newest first.
function list(tenantId, limit = MAX_ENTRIES) {
    const n = Number.isInteger(limit) && limit > 0 ? limit : MAX_ENTRIES;
    return readEntries(tenantId).slice(-n).reverse();
}

function resetForTests() {
    _dataDirOverride = null;
    return true;
}

module.exports = {
    MAX_ENTRIES,
    setDataDirForTests,
    resolveDataDir,
    historyFilePath,
    readEntries,
    record,
    list,
    resetForTests
};
