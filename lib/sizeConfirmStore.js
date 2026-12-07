'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A5 — size-confirm store
 * (SIZE-ROOT-CAUSE-AUDIT §8 G2, Prime 2026-12-03 23:46).
 *
 * lib/apkAskStore.js (A1.3 number-reply) pattern, cloned for the
 * হ্যাঁ/না download-confirmation card: a pending "is this big file
 * really wanted?" ask lives here for 5 minutes; a হ্যাঁ/না button
 * tap (quick_reply id `.sizeconfirm yes|no <askId>`) or a typed
 * হ্যাঁ/না reply (quoted to the card, or bare) consumes it one-shot
 * and the download either starts (resume via main.js) or is
 * cancelled with one short line. Timeout → the ask expires quietly
 * (no download — a late tap gets a short "মেয়াদ শেষ" line only when
 * the tap/reply itself proves the user meant THIS card).
 *
 * Pure + in-memory: a restart loses open asks (same as apkAskStore).
 *
 * Canonical-JID helpers — DUPLICATED from lib/apkAskStore.js (which
 * duplicated them from lib/mayaSettingsPanel.js, the U14 settings
 * fix) with a pointer, NOT imported: the settings module is heavy
 * and this store must stay light + cycle-free. The rule is the same:
 * phone digits or @lid, never the raw JID strings (a bare
 * `...@s.whatsapp.net` sender and a `...:47@s.whatsapp.net` sender
 * are the SAME person — the U14 bug was exactly this mismatch).
 * main.js is the source of truth for the canonicalization.
 */

const crypto = require('node:crypto');

const ASK_TTL_MS = 5 * 60 * 1000;
const MAX_ASKS = 50;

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

function canonicalSender(jid) {
    const s = String(jid || '').trim();
    if (!s) return '';
    return normalizePhoneDigitsLocal(s) || normalizeLidSafeLocal(s) || s.split('@')[0];
}

function askKey(chatJid, senderJid) {
    return `${String(chatJid || '')}::${canonicalSender(senderJid)}`;
}

const asks = new Map(); // key → entry (in-memory only; a restart loses open asks)

function pruneExpired(now) {
    const t = now || Date.now();
    for (const [k, e] of asks.entries()) {
        if (e.expiresAt <= t) asks.delete(k);
    }
}

function newAskId() {
    return crypto.randomBytes(4).toString('hex'); // 8 hex chars — unguessable, fits the 220-char button-id budget
}

/**
 * Register a pending size-confirm ask. `resume` is the serializable
 * descriptor sizeGate.sizeConfirmError() built ({ kind, ...args }) —
 * main.js resumes the exact download from it after a হ্যাঁ tap.
 * stanzaId: the sent confirm card's message id (set after sending
 * via setStanzaId — the askId must exist BEFORE sending because it
 * rides in the button ids). Returns the entry (with .id).
 */
function registerConfirm({ chatJid, senderJid, kind, label, source, sizeBytes, strong, resume, stanzaId, now } = {}) {
    const t = now || Date.now();
    pruneExpired(t);
    if (asks.size >= MAX_ASKS) {
        // Drop the oldest entry (never grow without bound).
        let oldestKey = null;
        let oldestAt = Infinity;
        for (const [k, e] of asks.entries()) {
            if (e.createdAt < oldestAt) { oldestAt = e.createdAt; oldestKey = k; }
        }
        if (oldestKey) asks.delete(oldestKey);
    }
    const entry = {
        id: newAskId(),
        kind: String(kind || ''),
        label: String(label || ''),
        source: String(source || ''),
        sizeBytes: Number(sizeBytes) || 0,
        strong: Boolean(strong),
        resume: resume || null,
        chatJid: String(chatJid || ''),
        askerJid: canonicalSender(senderJid),
        stanzaId: stanzaId ? String(stanzaId) : null,
        createdAt: t,
        expiresAt: t + ASK_TTL_MS,
    };
    asks.set(askKey(chatJid, senderJid), entry);
    return entry;
}

/** Attach the sent card's stanzaId after sendConfirmCard sends it. */
function setStanzaId(askId, stanzaId) {
    if (!askId || !stanzaId) return false;
    for (const e of asks.values()) {
        if (e.id === String(askId)) {
            e.stanzaId = String(stanzaId);
            return true;
        }
    }
    return false;
}

/** Cancel (delete) a pending ask by id — e.g. card send failed. */
function cancelConfirm(askId) {
    if (!askId) return false;
    for (const [k, e] of asks.entries()) {
        if (e.id === String(askId)) {
            asks.delete(k);
            return true;
        }
    }
    return false;
}

/** `.sizeconfirm yes|no <8-hex>` (a quick_reply tap arrives as this text) → { answer, askId }, else null. */
function parseConfirmButton(text) {
    const m = /^\.sizeconfirm\s+(yes|no)\s+([0-9a-f]{8})$/.exec(String(text || '').trim());
    if (!m) return null;
    return { answer: m[1], askId: m[2] };
}

/** Typed হ্যাঁ/না (Bengali + English) → 'yes' | 'no' | null. */
function parseConfirmText(text) {
    const t = String(text || '').trim().toLowerCase();
    if (t === 'হ্যাঁ' || t === 'হ্যা' || t === 'yes') return 'yes';
    if (t === 'না' || t === 'no') return 'no';
    return null;
}

function findById(askId) {
    if (!askId) return null;
    for (const e of asks.values()) {
        if (e.id === String(askId)) return e;
    }
    return null;
}

function deleteEntry(entry) {
    for (const [k, v] of asks.entries()) {
        if (v === entry) asks.delete(k);
    }
}

/**
 * Consume a হ্যাঁ/না answer. Returns { entry, confirmed: true|false }
 * or null (no open ask / expired / quoted stanzaId mismatch / not a
 * confirm answer — the caller falls through to the chatbot/router).
 *
 * Matching (in order):
 *  1. button tap: the askId in `.sizeconfirm yes|no <id>` names the
 *     ask directly — but the asker must still own it (same asker, or
 *     exactly one ask open in this chat: a friend answering in a
 *     group is a feature, not a bug — apkAskStore rule 2);
 *  2. typed হ্যাঁ/না: the asker's own open ask in this chat, else
 *     exactly one ask open in this chat.
 * A quoted reply must quote THIS ask's card (stanzaId match — the
 * primary path, like settings/apks). A bare হ্যাঁ/না needs no quote.
 * One-shot: the entry is deleted on match, so a late tap/reply can
 * never start a download twice.
 */
function consumeConfirm({ chatJid, senderJid, text, quotedStanzaId, now } = {}) {
    const t = now || Date.now();
    pruneExpired(t);
    const button = parseConfirmButton(text);
    const typed = button ? button.answer : parseConfirmText(text);
    if (!typed) return null;
    let entry = null;
    if (button) {
        entry = findById(button.askId);
        if (entry) {
            const own = entry.chatJid === String(chatJid || '') && entry.askerJid === canonicalSender(senderJid);
            if (!own) {
                // Not the asker's own ask — allow only when it is the
                // single open ask in this chat (group friend answering).
                const inChat = [];
                for (const e of asks.values()) {
                    if (e.chatJid === String(chatJid || '')) inChat.push(e);
                }
                if (!(inChat.length === 1 && inChat[0] === entry)) return null;
            }
        }
    }
    if (!entry) {
        entry = asks.get(askKey(chatJid, senderJid)) || null;
        if (!entry) {
            const inChat = [];
            for (const e of asks.values()) {
                if (e.chatJid === String(chatJid || '')) inChat.push(e);
            }
            if (inChat.length === 1) entry = inChat[0];
        }
    }
    if (!entry) return null;
    if (quotedStanzaId && entry.stanzaId && String(quotedStanzaId) !== String(entry.stanzaId)) return null;
    deleteEntry(entry);
    return { entry, confirmed: typed === 'yes' };
}

function resetForTests() {
    asks.clear();
}

function _sizeForTests() {
    return asks.size;
}

module.exports = {
    ASK_TTL_MS,
    MAX_ASKS,
    canonicalSender,
    parseConfirmButton,
    parseConfirmText,
    registerConfirm,
    setStanzaId,
    cancelConfirm,
    consumeConfirm,
    resetForTests,
    _sizeForTests,
};
