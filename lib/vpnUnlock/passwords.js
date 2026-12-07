'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/passwords.js — পাসওয়ার্ড ফ্লো (M-R3)।
 *
 *  - Flow A inline: `.unlock <password>` — remainder হুবহু, কোনো normalisation
 *    নয় (case-folding নয়, বাংলা-অঙ্ক রূপান্তর নয়, ভেতরের space trim নয়;
 *    শুধু separator-এর আনা leading/trailing ASCII space রান ছাড়াও)।
 *  - Flow B reply-with-password: বটের লকড-নোটিস মেসেজের রিপ্লাই, শুধু
 *    পাসওয়ার্ড, TTL 5 মিনিট, one-shot (ডিকোড শুরুর আগেই এন্ট্রি মুছে যায়)।
 *  - পাসওয়ার্ড Buffer-এ (UTF-8) থাকে, শুধু decode(buf, {password})-এ যায়,
 *    finally-তে buf.fill(0) দিয়ে মোছা হয় — কখনো lingering string নয়,
 *    কখনো template-এ interpolate নয়, কখনো লগ নয়।
 *  - প্রতি ফাইলে প্রতি 10 মিনিটে সর্বোচ্চ 3 চেষ্টা (ফাইল SHA-256 + চ্যাট)।
 *  - কোনো common-password তালিকা নেই — সেটা অন্য নামে brute force, নিষিদ্ধ।
 */
const crypto = require('crypto');

const PASS_TTL_MS = 5 * 60 * 1000; // Flow B pending এন্ট্রি: 5 মিনিট।
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000; // 10 মিনিট।
const MAX_ATTEMPTS = 3;

// noticeMessageId → { fileHash, fileName, protocol, chatId, createdAt, buf }
// buf শুধু RAM-এ থাকে (Live RAM Vault প্যাটার্ন, .vv-এর মতো) — কখনো ডিস্কে
// নয়, কখনো লগে নয়; consume/expire-এ রেফারেন্স ছেড়ে দেওয়া হয়।
const _pending = new Map();
const MAX_PENDING = 10;
// `${fileHash}:${chatId}` → { count, windowStart }
const _attempts = new Map();

/**
 * Flow A পার্সিং — raw মেসেজ টেক্সট থেকে। `.unlock` prefix + একটিমাত্র
 * separator space-রান সরিয়ে বাকিটা হুবহু। খালি remainder → null (Flow C)।
 * args-স্ট্রিং (ইতিমধ্যে trim করা) দিলেও একই নিয়মে চলে।
 */
function parseInlinePassword(rawText, commandWord = '.unlock') {
    const text = String(rawText || '');
    const word = String(commandWord || '.unlock');
    let rest;
    if (text.toLowerCase().startsWith(word.toLowerCase())) {
        rest = text.slice(word.length);
    } else {
        rest = text;
    }
    // শুধু separator-এর ASCII space রান: leading + trailing।
    rest = rest.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
    if (!rest) return null;
    return rest;
}

/**
 * পাসওয়ার্ড Buffer-এ রেখে fn চালাও, finally-তে zero-fill।
 * fn-কে Buffer দেওয়া হয়; ফেরত মান অপরিবর্তিত থাকে।
 */
async function withPasswordBuffer(passwordStr, fn) {
    const buf = Buffer.from(String(passwordStr == null ? '' : passwordStr), 'utf8');
    try {
        return await fn(buf);
    } finally {
        try { buf.fill(0); } catch {}
    }
}

/** Flow B — লকড-নোটিস পাঠানোর সময় pending এন্ট্রি তৈরি করো। buf (ফাইল
 * বাইট) শুধু RAM-এ রাখা হয় যাতে রিপ্লাই-পাসওয়ার্ডে আবার ডাউনলোড না লাগে;
 * সর্বোচ্চ 10 এন্ট্রি — বেশি হলে সবচেয়ে পুরনোটি ছেড়ে দেওয়া হয়। */
function createPendingPassword({ noticeMessageId, fileHash, fileName, protocol, chatId, buf }) {
    if (!noticeMessageId) return null;
    sweepExpiredPending();
    if (_pending.size >= MAX_PENDING) {
        let oldest = null;
        for (const [k, v] of _pending) {
            if (!oldest || v.createdAt < oldest[1].createdAt) oldest = [k, v];
        }
        if (oldest) _pending.delete(oldest[0]);
    }
    const entry = {
        noticeMessageId: String(noticeMessageId),
        fileHash: String(fileHash || ''),
        fileName: String(fileName || ''),
        protocol: String(protocol || 'unknown'),
        chatId: String(chatId || ''),
        createdAt: Date.now(),
        buf: Buffer.isBuffer(buf) ? buf : null
    };
    _pending.set(entry.noticeMessageId, entry);
    return entry;
}

function sweepExpiredPending() {
    const now = Date.now();
    for (const [k, v] of _pending) {
        if (now - v.createdAt > PASS_TTL_MS) _pending.delete(k);
    }
}

function getPendingPassword(noticeMessageId) {
    const entry = _pending.get(String(noticeMessageId || ''));
    if (!entry) return null;
    if (Date.now() - entry.createdAt > PASS_TTL_MS) {
        _pending.delete(String(noticeMessageId));
        return { expired: true, entry };
    }
    return { entry };
}

/** ডিকোড শুরুর আগেই এন্ট্রি মুছে ফেলো (one-shot — রিট্রাই পুনর্ব্যবহার নয়)। */
function consumePendingPassword(noticeMessageId) {
    const key = String(noticeMessageId || '');
    const entry = _pending.get(key) || null;
    _pending.delete(key);
    return entry;
}

function pendingCount() { return _pending.size; }
function _clearPendingForTests() { _pending.clear(); _attempts.clear(); }

/** quoted message id বের করো (Flow B মিলের জন্য)। */
function extractQuotedId(message) {
    try {
        const ctx = message?.message?.extendedTextMessage?.contextInfo
            || message?.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;
        return ctx?.stanzaId || ctx?.quotedMessageId || null;
    } catch { return null; }
}

/**
 * জেনেরিক মেসেজ লগারের redaction হুক (M-R3b): কোনো মেসেজ বটের
 * লকড-নোটিসের রিপ্লাই হলে (quoted id pending-এ আছে) তার টেক্সট কখনো
 * লগে যাবে না — পাসওয়ার্ড substring লগে থাকা চলবে না।
 */
function shouldRedactMessage(message) {
    const qid = extractQuotedId(message);
    if (!qid) return false;
    return _pending.has(String(qid));
}

function redactLogText(message, text) {
    return shouldRedactMessage(message) ? '[REDACTED-PASSWORD]' : String(text || '');
}

/** ভুল-পাসওয়ার্ড কাউন্টার: ফাইল SHA-256 + চ্যাট দিয়ে কী করা। */
function recordPasswordAttempt(fileHash, chatId) {
    const key = `${String(fileHash || '')}:${String(chatId || '')}`;
    const now = Date.now();
    const cur = _attempts.get(key);
    if (!cur || now - cur.windowStart > ATTEMPT_WINDOW_MS) {
        _attempts.set(key, { count: 1, windowStart: now });
        return { count: 1, lockedOut: false };
    }
    cur.count += 1;
    if (cur.count >= MAX_ATTEMPTS) return { count: cur.count, lockedOut: true };
    return { count: cur.count, lockedOut: false };
}

function passwordAttemptsLeft(fileHash, chatId) {
    const key = `${String(fileHash || '')}:${String(chatId || '')}`;
    const cur = _attempts.get(key);
    if (!cur || Date.now() - cur.windowStart > ATTEMPT_WINDOW_MS) return MAX_ATTEMPTS;
    return Math.max(0, MAX_ATTEMPTS - cur.count);
}

function fileHashOf(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

module.exports = {
    PASS_TTL_MS, ATTEMPT_WINDOW_MS, MAX_ATTEMPTS, MAX_PENDING,
    parseInlinePassword, withPasswordBuffer,
    createPendingPassword, getPendingPassword, consumePendingPassword,
    sweepExpiredPending,
    pendingCount, extractQuotedId, shouldRedactMessage, redactLogText,
    recordPasswordAttempt, passwordAttemptsLeft, fileHashOf,
    _clearPendingForTests
};
