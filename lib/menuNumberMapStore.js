'use strict';
/**
 * PRIME MONIR • Maya v5.0 — Persistent menu-number map store.
 *
 * Issue C/B4 — the in-memory `_menuMap` (commands/help.js) dies on every
 * restart, so a number-reply to a menu sent before the restart can only
 * resolve via the quoted-text fallback. This store persists the map to
 * `data/menuNumberMap.json` through the proven `lib/mayaAtomicStore.js`
 * pattern (tmp + fsync + rename, envelope) so a restart within the map
 * TTL keeps the fast map path working.
 *
 * Shape (envelope payload): { menus: [{ id, chatId, entries: [[n, trigger]], ts }] }
 *   - TTL 48h on the FILE (retention hygiene); the in-memory map TTL
 *     (10 min, commands/help.js MENU_MAP_TTL_MS) still applies to each
 *     restored entry's original `ts` — a restored entry older than the
 *     map TTL expires on first resolve and falls through to the
 *     quoted-text fallback, exactly as if it had never been persisted.
 *   - Cap 200 menus (oldest evicted first); prune on read/write.
 *   - Sync I/O only, best-effort (never throws): a failed persist must
 *     never break sending a menu. All failures return false/[].
 *   - No Maya module is required (only fs/path + mayaAtomicStore), so
 *     there is no load-order cycle with commands/help.js.
 */

const fs = require('fs');
const path = require('path');

const mayaAtomicStore = (() => {
    try { return require('./mayaAtomicStore'); } catch { return null; }
})();

// v5.0 — JSON-file persistence (NOT SQLite: no sqlite anywhere in the
// repo, the Dockerfile installs only ffmpeg, and without a Railway
// Volume local disk is wiped on the same redeploy that wipes the
// in-memory map — a SQLite file buys nothing over this JSON file).
const STORE_TTL_MS = 48 * 60 * 60 * 1000;
const STORE_MAX_MENUS = 200;

// v6.0 Unit 7 (SET-A) — settings number-reply sessions share this
// file (same envelope, same 48h/prune hygiene). The SESSION window is
// 24h (SETTINGS_SESSION_TTL_MS); the FILE keeps entries 48h, and a
// session is only live while now <= expiresAt (same split as the menu
// map: file TTL vs live TTL). Cap 200 sessions (oldest evicted first).
const SETTINGS_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SETTINGS_SESSION_MAX = 200;

let _storePathOverride = null;

function getStorePath() {
    if (_storePathOverride) return _storePathOverride;
    return path.join(process.cwd(), 'data', 'menuNumberMap.json');
}

// Tests only: point the store at a scratch file so the suite never
// writes into the repo's data/ directory.
function setStorePathForTests(p) {
    _storePathOverride = p ? String(p) : null;
    return true;
}

function _prune(menus, now = Date.now()) {
    const live = [];
    for (const m of Array.isArray(menus) ? menus : []) {
        if (!m || typeof m.id !== 'string' || !m.id) continue;
        if (!Array.isArray(m.entries) || !m.entries.length) continue;
        if (!Number.isFinite(Number(m.ts)) || now - Number(m.ts) > STORE_TTL_MS) continue;
        live.push({ id: m.id, chatId: String(m.chatId || ''), entries: m.entries, ts: Number(m.ts) });
    }
    // Oldest first in the file; cap keeps the newest 200.
    live.sort((a, b) => a.ts - b.ts);
    return live.slice(-STORE_MAX_MENUS);
}

function _readRaw() {
    try {
        if (!mayaAtomicStore || typeof mayaAtomicStore.readJson !== 'function') {
            const p = getStorePath();
            if (!fs.existsSync(p)) return null;
            return JSON.parse(fs.readFileSync(p, 'utf8'));
        }
        return mayaAtomicStore.readJson(getStorePath(), null);
    } catch { return null; }
}

function _unwrap(raw) {
    if (!raw) return [];
    // Envelope shape: { version, updatedAt, tenantId, payload: { menus } }.
    const payload = raw && typeof raw === 'object' && Array.isArray(raw.payload?.menus)
        ? raw.payload
        : raw;
    if (!payload || !Array.isArray(payload.menus)) return [];
    return payload.menus;
}

// v6.0 Unit 7 (SET-A) — full envelope payload (menus + settings
// sessions). Handles both the envelope shape and a bare object.
function _unwrapPayload(raw) {
    if (!raw || typeof raw !== 'object') return { menus: [], settingsSessions: [] };
    const payload = (raw.payload && typeof raw.payload === 'object' &&
        (Array.isArray(raw.payload.menus) || Array.isArray(raw.payload.settingsSessions)))
        ? raw.payload : raw;
    return {
        menus: Array.isArray(payload.menus) ? payload.menus : [],
        settingsSessions: Array.isArray(payload.settingsSessions) ? payload.settingsSessions : []
    };
}

function _pruneSessions(sessions, now = Date.now()) {
    const live = [];
    for (const s of Array.isArray(sessions) ? sessions : []) {
        if (!s || typeof s.key !== 'string' || !s.key) continue;
        if (!Number.isFinite(Number(s.ts)) || now - Number(s.ts) > STORE_TTL_MS) continue;
        live.push({
            key: s.key,
            tenantId: String(s.tenantId || ''),
            chatId: String(s.chatId || ''),
            senderId: String(s.senderId || ''),
            messageKey: s.messageKey || null,
            expiresAt: Number(s.expiresAt) || 0,
            ts: Number(s.ts)
        });
    }
    // Oldest first in the file; cap keeps the newest 200.
    live.sort((a, b) => a.ts - b.ts);
    return live.slice(-SETTINGS_SESSION_MAX);
}

// Write the whole envelope (menus + sessions) in one atomic write.
// Never throws.
function _writePayload(menus, sessions) {
    try {
        if (mayaAtomicStore && typeof mayaAtomicStore.atomicWriteJson === 'function') {
            return mayaAtomicStore.atomicWriteJson(getStorePath(), { menus, settingsSessions: sessions }, { envelope: true }) === true;
        }
        fs.mkdirSync(path.dirname(getStorePath()), { recursive: true });
        fs.writeFileSync(getStorePath(), JSON.stringify({ menus, settingsSessions: sessions }, null, 2), 'utf8');
        return true;
    } catch { return false; }
}

// Load persisted settings sessions (pruned to 48h / 200). Never throws.
function loadSettingsSessions(now = Date.now()) {
    try { return _pruneSessions(_unwrapPayload(_readRaw()).settingsSessions, now); } catch { return []; }
}

// Upsert one settings session (by `${tenantId}:${chatId}:${senderId}`)
// and persist. Never throws.
function saveSettingsSession(entry) {
    try {
        if (!entry || typeof entry.key !== 'string' || !entry.key) return false;
        const now = Date.now();
        const payload = _unwrapPayload(_readRaw());
        const sessions = _pruneSessions(payload.settingsSessions, now).filter((s) => s.key !== entry.key);
        sessions.push({
            key: entry.key,
            tenantId: String(entry.tenantId || ''),
            chatId: String(entry.chatId || ''),
            senderId: String(entry.senderId || ''),
            messageKey: entry.messageKey || null,
            expiresAt: Number(entry.expiresAt) || 0,
            ts: Number(entry.ts) || now
        });
        return _writePayload(_prune(payload.menus, now), _pruneSessions(sessions, now));
    } catch { return false; }
}

// Get one live settings session (null when absent or expired). Never throws.
function getSettingsSession(key, now = Date.now()) {
    try {
        const found = loadSettingsSessions(now).find((s) => s.key === key);
        if (!found) return null;
        if (now > found.expiresAt) return null;
        return found;
    } catch { return null; }
}

// Drop one settings session. Never throws.
function clearSettingsSession(key) {
    try {
        const payload = _unwrapPayload(_readRaw());
        const sessions = _pruneSessions(payload.settingsSessions).filter((s) => s.key !== key);
        return _writePayload(_prune(payload.menus), sessions);
    } catch { return false; }
}

// Drop ALL settings sessions (tests / reset). Menus are untouched.
// Never throws.
function clearSettingsSessions() {
    try {
        const payload = _unwrapPayload(_readRaw());
        return _writePayload(_prune(payload.menus), []);
    } catch { return false; }
}

// Load persisted menus (pruned to 48h / 200). Never throws.
function loadMenuMap() {
    try { return _prune(_unwrap(_readRaw())); } catch { return []; }
}

// Save the full menu list (pruned on write). Settings sessions in the
// same envelope are preserved. Never throws.
function saveMenuMap(menus) {
    try {
        const payload = _unwrapPayload(_readRaw());
        return _writePayload(_prune(menus), _pruneSessions(payload.settingsSessions));
    } catch { return false; }
}

// Upsert one menu (by sent message id) and persist. Never throws.
function upsertMenu(menu) {
    try {
        if (!menu || typeof menu.id !== 'string' || !menu.id) return false;
        if (!Array.isArray(menu.entries) || !menu.entries.length) return false;
        const now = Date.now();
        const menus = _prune(_unwrap(_readRaw()), now).filter((m) => m.id !== menu.id);
        menus.push({ id: menu.id, chatId: String(menu.chatId || ''), entries: menu.entries, ts: Number(menu.ts) || now });
        return saveMenuMap(menus);
    } catch { return false; }
}

// Drop the persisted file entirely (tests / reset). Never throws.
function clearMenuMapStore() {
    try {
        const p = getStorePath();
        if (fs.existsSync(p)) fs.unlinkSync(p);
        const bak = `${p}.bak`;
        if (fs.existsSync(bak)) fs.unlinkSync(bak);
        return true;
    } catch { return false; }
}

module.exports = {
    STORE_TTL_MS,
    STORE_MAX_MENUS,
    SETTINGS_SESSION_TTL_MS,
    SETTINGS_SESSION_MAX,
    getStorePath,
    setStorePathForTests,
    loadMenuMap,
    saveMenuMap,
    upsertMenu,
    clearMenuMapStore,
    loadSettingsSessions,
    saveSettingsSession,
    getSettingsSession,
    clearSettingsSession,
    clearSettingsSessions
};
