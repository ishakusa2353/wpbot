'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — approved-list store (.xh/.xn).
 *
 * The ONLY place the approved list is read/written. Owner always passes
 * (checked FIRST — a list bug must never lock Prime out); everyone else
 * must be in the list. Denials are silent at the handler (the gate logs
 * only a sender hash — the feature is hidden by design).
 *
 * Store: data/xApproved.json (created on the first .xadd) via
 * mayaAtomicStore (tmp → fsync → rename; never a bare writeFileSync on
 * the live file). NEVER in code, NEVER in a test fixture (tests use
 * setStorePathForTests), NEVER pushed (data/ is never in a payload).
 * The file holds phone-derived identifiers — never log its contents.
 *
 * Canonical-JID helpers — DUPLICATED from lib/mayaSettingsPanel.js
 * (normalizePhoneDigitsLocal/normalizeLidSafeLocal, the U14 settings
 * fix) with a pointer, NOT imported: the settings module is heavy and
 * this store must stay light + cycle-free. Same rule as apkAskStore.js:
 * phone digits or @lid, never the raw JID strings.
 *
 * Rate limit (design §3.8): 20 videos / approved user / UTC day.
 * Counters are IN-MEMORY ONLY — a restart resets the day counter
 * (a restart is a natural reset point; the cap is abuse-bounding,
 * not billing). The approved LIST itself persists in data/.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const atomicStore = (() => {
    try { return require('./mayaAtomicStore'); } catch { return null; }
})();
const isOwnerMod = (() => {
    try { return require('./isOwner'); } catch { return null; }
})();

const DEFAULT_STORE_PATH = path.join(__dirname, '..', 'data', 'xApproved.json');
const DAILY_CAP = 20;

let storePathOverride = null;
function storePath() {
    return storePathOverride || DEFAULT_STORE_PATH;
}
function setStorePathForTests(p) {
    storePathOverride = p ? String(p) : null;
}

const BN_DIGIT_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });
function normalizeBnDigits(s) {
    return String(s || '').replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d]);
}

function normalizePhoneDigitsLocal(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = normalizeBnDigits(str).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function normalizeLidSafeLocal(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

/** Canonical sender key: phone digits, or @lid — never the raw JID. */
function canonicalSender(jid) {
    const s = String(jid || '').trim();
    if (!s) return '';
    return normalizePhoneDigitsLocal(s) || normalizeLidSafeLocal(s) || s.split('@')[0];
}

/** sha256-prefix-8 of a canonical sender — for denial logs (never the raw id). */
function senderHash(jid) {
    try {
        return crypto.createHash('sha256').update(canonicalSender(jid)).digest('hex').slice(0, 8);
    } catch { return '????????'; }
}

/**
 * Mask a normalized number for chat: 8801869332798 → 018••••••98
 * (local 11-digit form, first 3 + bullets + last 2). Never the full number.
 */
function maskNumber(digits) {
    const d = String(digits || '');
    if (!d) return '••••••';
    let local = d;
    if (/^8801[3-9]/.test(d) && d.length === 13) local = `0${d.slice(3)}`;
    if (local.length < 6) return `${local.slice(0, 2)}••••••`;
    return `${local.slice(0, 3)}••••••${local.slice(-2)}`;
}

function emptyStore() {
    return { version: 1, updatedAt: null, updatedBy: null, approved: [] };
}

function readStore() {
    try {
        if (!atomicStore) return emptyStore();
        const data = atomicStore.readJson(storePath(), null);
        if (!data || !Array.isArray(data.approved)) return emptyStore();
        return data;
    } catch {
        return emptyStore();
    }
}

function writeStore(data) {
    try {
        if (!atomicStore) return false;
        return atomicStore.atomicWriteJson(storePath(), data) === true;
    } catch {
        return false;
    }
}

/**
 * Gate: true if the sender is the owner (checked FIRST) or in the
 * approved list. Any store read error → false (fail-closed) + a log line.
 * `sock` is passed through to the owner check (may be null in tests).
 * `message` is passed through to the owner check too (A4.1) — see below.
 */
function isXApproved(senderJid, sock = null, message = null) {
    try {
        const ownerFn = isOwnerMod?.isSuperOwnerSync;
        if (typeof ownerFn === 'function') {
            let owner = false;
            // A4.1: pass the message through — isSuperOwnerSync's
            // fromMe branch (lib/isOwner.js) only runs when it sees
            // the message. With null, a fromMe command in someone
            // else's DM could never pass the owner check (live
            // 2026-12-04: .xh/.xn silent in MSkBro0's DM, .m worked).
            try { owner = !!ownerFn(senderJid, '', message || null, sock); } catch { owner = false; }
            if (owner) return true;
        }
    } catch {}
    try {
        const key = canonicalSender(senderJid);
        if (!key) return false;
        const store = readStore();
        return store.approved.some((e) => String(e?.jid || '') === key);
    } catch (err) {
        try { console.log(`[XH] gate error → deny (${String(err?.message || err).slice(0, 60)})`); } catch {}
        return false;
    }
}

/** Add one number (any of 018… / +88018… / 88018…). Idempotent. */
function addApproved(number, addedBy = '') {
    const key = normalizePhoneDigitsLocal(number);
    if (!key) return { ok: false, reason: 'bad-number' };
    const store = readStore();
    const existing = store.approved.find((e) => String(e?.jid || '') === key);
    if (existing) return { ok: true, added: false, jid: key };
    const entry = { jid: key, addedAt: new Date().toISOString(), addedBy: String(addedBy || '') };
    store.approved.push(entry);
    store.updatedAt = entry.addedAt;
    store.updatedBy = String(addedBy || '');
    const saved = writeStore(store);
    return saved ? { ok: true, added: true, jid: key } : { ok: false, reason: 'store-error' };
}

/** Remove one number. */
function removeApproved(number) {
    const key = normalizePhoneDigitsLocal(number);
    if (!key) return { ok: false, reason: 'bad-number' };
    const store = readStore();
    const before = store.approved.length;
    store.approved = store.approved.filter((e) => String(e?.jid || '') !== key);
    if (store.approved.length === before) return { ok: true, removed: false, jid: key };
    store.updatedAt = new Date().toISOString();
    const saved = writeStore(store);
    return saved ? { ok: true, removed: true, jid: key } : { ok: false, reason: 'store-error' };
}

/** Owner-only list (masked numbers + added dates). The raw number is
 *  NEVER returned — callers only ever need the masked form. */
function listApproved() {
    try {
        const store = readStore();
        return store.approved.map((e) => ({
            masked: maskNumber(e?.jid),
            addedAt: e?.addedAt || null,
            addedBy: e?.addedBy || '',
        }));
    } catch {
        return [];
    }
}

// ── Daily rate limit (in-memory only; a restart resets the counter) ──
const dailyCounts = new Map(); // canonicalSender → { date: 'YYYY-MM-DD', count }
function _todayKey() {
    return new Date().toISOString().slice(0, 10);
}

/**
 * Check + record one video send for a sender. Returns
 * { ok: true, count } or { ok: false, reason: 'daily-limit', count }.
 * The count increments only when the call returns ok (call AFTER a
 * successful send, or check-then-record via recordVideoSent).
 */
function checkRate(jid) {
    const key = canonicalSender(jid);
    if (!key) return { ok: false, reason: 'bad-sender', count: 0 };
    const today = _todayKey();
    const rec = dailyCounts.get(key);
    const count = rec && rec.date === today ? rec.count : 0;
    if (count >= DAILY_CAP) return { ok: false, reason: 'daily-limit', count };
    return { ok: true, count };
}

function recordVideoSent(jid) {
    const key = canonicalSender(jid);
    if (!key) return 0;
    const today = _todayKey();
    const rec = dailyCounts.get(key);
    const count = rec && rec.date === today ? rec.count + 1 : 1;
    dailyCounts.set(key, { date: today, count });
    return count;
}

function resetForTests() {
    dailyCounts.clear();
}

module.exports = {
    DAILY_CAP,
    storePath,
    setStorePathForTests,
    canonicalSender,
    normalizePhoneDigitsLocal,
    normalizeLidSafeLocal,
    senderHash,
    maskNumber,
    isXApproved,
    addApproved,
    removeApproved,
    listApproved,
    checkRate,
    recordVideoSent,
    resetForTests,
};
