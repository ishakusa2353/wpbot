'use strict';
/**
 * PRIME MONIR • Maya — Rewards2 (2026-12-05) — OTP reply-form (ফর্ম ২)
 * pending-স্টোর।
 *
 * ডিজাইন: OPCMD-DRAWER-LOGIN-DESIGN-2026-12-05.md §4.3 ফর্ম ২ — OTP-কার্ডে
 * reply দিয়ে শুধু কোড লেখা (`.unlock` Flow B-র মতো stanzaId-ম্যাচড
 * one-shot reply)। ফর্ম ১ (`.rewards otp <কোড>`, লাইভ) আগের মতোই চলে।
 *
 * প্যাটার্ন: lib/apkAskStore.js (A1.3) + lib/vpnUnlock/passwords.js
 * (Flow B) — in-memory, ৫ মিনিট TTL, সর্বোচ্চ ৫০ এন্ট্রি, bare কোড
 * (quote ছাড়া) চললে একই চ্যাটে ওই ইউজারের একটাই pending এন্ট্রি
 * থাকতে হয়; quote থাকলে stanzaId মিলতে হবে।
 *
 * সততা/নিরাপত্তা:
 * - OTP কোড কখনো এই ফাইলে লগ হয় না — এন্ট্রিতে কোড রাখাই হয় না
 *   (শুধু operatorId + masked number + stanzaId + গণনা)।
 * - ভুল-OTP গণনা শুধু আসল ভুল-OTP-তে হয় (ভেরিফায়ার জানায়) —
 *   RE-pending ব্যর্থতা গণনায় আসে না (সেটা ভুল OTP নয়, যাচাই বন্ধ)।
 *   ৩ বার ভুল হলে এন্ট্রি মুছে যায় — নতুন OTP নিতে হয়।
 * - shouldRedactMessage: OTP-কার্ডের reply-মেসেজের টেক্সট কখনো লগে
 *   যাবে না (passwords.js-র redaction-হুকের মতো)।
 */

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 50;
const MAX_WRONG_ATTEMPTS = 3;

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

function pendingKey(chatJid, senderJid) {
    return `${String(chatJid || '')}::${canonicalSender(senderJid)}`;
}

/** খালি ৪–৮ ডিজিটের কোড (বাংলা ডিজিট ১২৩৪৫৬-সহ) → কোড, নইলে null। */
function parseOtpCode(text) {
    const t = normalizeBnDigits(String(text || '').trim());
    if (!/^\d{4,8}$/.test(t)) return null;
    return t;
}

/** quoted message id বের করো (Flow B মিলের জন্য — passwords.js-র মতো)। */
function extractQuotedId(message) {
    try {
        const ctx = message?.message?.extendedTextMessage?.contextInfo
            || message?.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;
        return ctx?.stanzaId || ctx?.quotedMessageId || null;
    } catch { return null; }
}

const pending = new Map(); // key → entry (in-memory only; রিস্টার্টে হারায়)

function pruneExpired(now) {
    const t = now || Date.now();
    for (const [k, e] of pending.entries()) {
        if (e.expiresAt <= t) pending.delete(k);
    }
}

/**
 * OTP-কার্ড পাঠানোর সময় pending এন্ট্রি তৈরি করো। number: নরমালাইজড
 * ডিজিট-মাত্র (মাস্কড আকারে রাখা হয় — পুরো নম্বর এখানে নয়)।
 * একই ইউজারের পুরোনো এন্ট্রি থাকলে সেটা বদলে যায় (এক অপারেটরে এক
 * নম্বর — v1, ডিজাইন §4.5)।
 */
function registerPendingOtp({ chatJid, senderJid, operatorId, maskedNumber, stanzaId, now } = {}) {
    const t = now || Date.now();
    pruneExpired(t);
    if (pending.size >= MAX_PENDING) {
        let oldestKey = null;
        let oldestAt = Infinity;
        for (const [k, e] of pending.entries()) {
            if (e.createdAt < oldestAt) { oldestAt = e.createdAt; oldestKey = k; }
        }
        if (oldestKey) pending.delete(oldestKey);
    }
    const entry = {
        operatorId: String(operatorId || ''),
        maskedNumber: String(maskedNumber || ''),
        chatJid: String(chatJid || ''),
        senderKey: canonicalSender(senderJid),
        stanzaId: stanzaId ? String(stanzaId) : null,
        wrongAttempts: 0,
        createdAt: t,
        expiresAt: t + OTP_TTL_MS
    };
    pending.set(pendingKey(chatJid, senderJid), entry);
    return entry;
}

/**
 * Pending এন্ট্রি দেখো (মুছে না) — quoted stanzaId থাকলে সেটা মিলতে
 * হবে; মেয়াদোত্তীর্ণ হলে মুছে { expired: true } ফেরে।
 */
function peekPendingOtp({ chatJid, senderJid, quotedStanzaId, now } = {}) {
    const t = now || Date.now();
    const entry = pending.get(pendingKey(chatJid, senderJid));
    if (!entry) return null;
    if (entry.expiresAt <= t) {
        pending.delete(pendingKey(chatJid, senderJid));
        return { expired: true, entry };
    }
    if (quotedStanzaId && entry.stanzaId && String(quotedStanzaId) !== entry.stanzaId) return null;
    return { entry };
}

/** এন্ট্রি মুছে ফেলো (সফল যাচাই / ৩ বার ভুল / নতুন লগইন)। */
function removePendingOtp({ chatJid, senderJid } = {}) {
    return pending.delete(pendingKey(chatJid, senderJid));
}

/**
 * আসল ভুল-OTP গুনো — RE-pending ব্যর্থতায় ডেকো না (কলার সেটা জানে)।
 * ৩য় ভুলে এন্ট্রি মুছে true ফেরে (লক — নতুন OTP নিতে হবে)।
 */
function noteWrongAttempt(entry) {
    if (!entry) return false;
    entry.wrongAttempts = (entry.wrongAttempts || 0) + 1;
    if (entry.wrongAttempts >= MAX_WRONG_ATTEMPTS) {
        for (const [k, e] of pending.entries()) {
            if (e === entry) { pending.delete(k); break; }
        }
        return true;
    }
    return false;
}

/**
 * জেনেরিক মেসেজ লগারের redaction হুক (passwords.js-র মতো): কোনো
 * মেসেজ বটের OTP-কার্ডের রিপ্লাই হলে (quoted id pending-এ আছে) তার
 * টেক্সট কখনো লগে যাবে না — OTP কোড লগে থাকা চলবে না।
 */
function shouldRedactMessage(message) {
    const qid = extractQuotedId(message);
    if (!qid) return false;
    for (const e of pending.values()) {
        if (e.stanzaId && String(e.stanzaId) === String(qid)) return true;
    }
    return false;
}

function pendingCount() { return pending.size; }
function _clearPendingForTests() { pending.clear(); }

module.exports = {
    OTP_TTL_MS,
    MAX_WRONG_ATTEMPTS,
    parseOtpCode,
    extractQuotedId,
    canonicalSender,
    registerPendingOtp,
    peekPendingOtp,
    removePendingOtp,
    noteWrongAttempt,
    shouldRedactMessage,
    pendingCount,
    _clearPendingForTests
};
