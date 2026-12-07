'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A1.3 — ambiguous-ask store (apk/sgit
 * number-reply; U16 A4 extends it to .xh/.xn video asks, 1–10).
 * Pure + in-memory: a pending "which one?" ask lives here — 5 minutes
 * for .apk/.sgit, 30 minutes for .xh/.xn (MOVIEXN F3, per-kind TTL); a
 * consumes it one-shot and the chosen candidate is delivered
 * through the exact-package funnel (no re-scoring, no wrong-app send).
 * .xh/.xn asks accept 1–10 and keep up to 10 candidates.
 *
 * Live 2026-12-03 18:21: Prime replied "1" to an `.apk` ask and the
 * bot answered with AI ("বস, আমি মায়া") — there was NO number-reply
 * code at all for the apk ask (the settings interceptor is owner-only
 * and settings-only). And MSk's identical command never reached the
 * bot, so the ask must work for ANY sender in public mode, never
 * owner-only.
 *
 * Canonical-JID helpers — DUPLICATED from lib/mayaSettingsPanel.js
 * (normalizePhoneDigitsLocal/normalizeLidSafeLocal, the U14 settings
 * fix) with a pointer, NOT imported: the settings module is heavy and
 * this store must stay light + cycle-free. The rule is the same:
 * phone digits or @lid, never the raw JID strings (a bare
 * `...@s.whatsapp.net` sender and a `...:47@s.whatsapp.net` sender
 * are the SAME person — the U14 bug was exactly this mismatch).
 * main.js is the source of truth for the canonicalization.
 */

const ASK_TTL_MS = 5 * 60 * 1000;
// MOVIEXN F3 — per-kind TTL: .xh/.xn-এর তালিকা ৩০ মিনিট বাঁচে
// (ড্রয়ার TTL-এর সাথে মিলিয়ে — লাইভ-কেস: ১১ মিনিটে ট্যাপ মরেছিল);
// .apk/.sgit আগের মতোই ৫ মিনিট (গ্লোবাল বদলালে ওরাও বদলে যেত)।
const ASK_TTL_BY_KIND = Object.freeze({ xh: 30 * 60 * 1000, xn: 30 * 60 * 1000 });
function askTtlFor(kind) {
    return ASK_TTL_BY_KIND[kind] || ASK_TTL_MS;
}
const MAX_ASKS = 50;
// v8.0 U16 A4 — .xh/.xn asks carry up to 10 video candidates (the
// numbered list shows 1–10); apk/sgit keep their cap of 3.
const MAX_CANDIDATES_APK = 3;
const MAX_CANDIDATES_X = 10;
const ASK_KINDS = new Set(['apk', 'sgit', 'xh', 'xn']);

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

/**
 * Register a pending ask. candidates: top-3 [{name, package, ...}]
 * (apk) or [{name(fullName), owner, repo, defaultBranch, stars, ...}]
 * (sgit). stanzaId: the sent ask card's message id (quoted-reply
 * match). Returns the entry.
 */
function registerAsk({ chatJid, senderJid, kind, query, candidates, stanzaId, now } = {}) {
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
        kind: ASK_KINDS.has(kind) ? kind : 'apk',
        query: String(query || ''),
        candidates: (Array.isArray(candidates) ? candidates : []).slice(0, (kind === 'xh' || kind === 'xn') ? MAX_CANDIDATES_X : MAX_CANDIDATES_APK),
        chatJid: String(chatJid || ''),
        askerJid: canonicalSender(senderJid),
        stanzaId: stanzaId ? String(stanzaId) : null,
        createdAt: t,
        expiresAt: t + askTtlFor(ASK_KINDS.has(kind) ? kind : 'apk'),
    };
    asks.set(askKey(chatJid, senderJid), entry);
    return entry;
}

/** Parse a bare "1"–"10" (Bengali digits ১২৩ accepted) → number, else 0. */
function parseAskNumber(text) {
    const t = normalizeBnDigits(String(text || '').trim());
    const m = /^(10|[1-9])$/.exec(t);
    if (!m) return 0;
    return Number(m[1]);
}

/**
 * Consume a number-reply. Returns { kind, query, candidate, number }
 * or null (no open ask / expired / wrong number / quoted stanzaId
 * mismatch — the caller falls through to the chatbot).
 *
 * Matching (in order):
 *  1. the asker's own open ask in this chat (same chat + same asker);
 *  2. if the asker has none but EXACTLY ONE ask is open in this chat,
 *     that ask answers (a friend answering in a group is a feature,
 *     not a bug — the ask belongs to the chat's open question).
 * A quoted reply must quote THIS ask's card (stanzaId match — the
 * primary path, like settings). A bare number needs no quote. The
 * number must be within the candidate count. One-shot: the entry is
 * deleted on match, so a late "1" falls through to the chatbot and
 * can never send the wrong app.
 */
function consumeAsk({ chatJid, senderJid, text, quotedStanzaId, now } = {}) {
    const n = parseAskNumber(text);
    if (!n) return null;
    const t = now || Date.now();
    pruneExpired(t);
    let entry = asks.get(askKey(chatJid, senderJid)) || null;
    if (!entry) {
        const inChat = [];
        for (const e of asks.values()) {
            if (e.chatJid === String(chatJid || '')) inChat.push(e);
        }
        if (inChat.length === 1) entry = inChat[0];
    }
    if (!entry) return null;
    if (quotedStanzaId && entry.stanzaId && String(quotedStanzaId) !== String(entry.stanzaId)) return null;
    if (n < 1 || n > entry.candidates.length) return null;
    for (const [k, v] of asks.entries()) {
        if (v === entry) asks.delete(k);
    }
    return { kind: entry.kind, query: entry.query, candidate: entry.candidates[n - 1], number: n };
}

/**
 * Non-consuming read of the open ask for (chat, sender) — the entry is
 * NOT deleted and the TTL is NOT refreshed. v8.0 U16 A4: main.js peeks
 * the ask BEFORE consumeAsk so the full candidate list survives for
 * the "list below the video" re-presentation (consumeAsk returns only
 * the single chosen candidate). Returns a shallow copy or null.
 */
function peekAsk({ chatJid, senderJid, now } = {}) {
    const t = now || Date.now();
    pruneExpired(t);
    const entry = asks.get(askKey(chatJid, senderJid)) || null;
    if (!entry) return null;
    return { ...entry, candidates: [...entry.candidates] };
}

function resetForTests() {
    asks.clear();
}

/**
 * MOVIEXN F4 — একটা ask মুছে ফেলো (ড্রয়ার close করলে: "বন্ধ করো"-র
 * পর আর নম্বর লিখলেও ভিডিও আসবে না)। না থাকলে false, থাকলে true।
 */
function deleteAsk({ chatJid, senderJid } = {}) {
    pruneExpired();
    return asks.delete(askKey(chatJid, senderJid));
}

function _sizeForTests() {
    return asks.size;
}

module.exports = {
    ASK_TTL_MS,
    ASK_TTL_BY_KIND,
    MAX_ASKS,
    MAX_CANDIDATES_APK,
    MAX_CANDIDATES_X,
    ASK_KINDS,
    canonicalSender,
    parseAskNumber,
    registerAsk,
    consumeAsk,
    peekAsk,
    deleteAsk,
    resetForTests,
    _sizeForTests,
};
