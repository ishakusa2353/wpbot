'use strict';
/**
 * Maya Final Directive §1 — Super Owner Lock helpers (N-1).
 *
 * D1-2-এ যা আছে:
 *  - verifyEnvRoot() — Q3-modified (Prime 00:28): বুট কখনো fail-closed
 *    নয়; .env-এ ভুল ROOT_SUPER_OWNER / ROOT_SUPER_OWNER_LID থাকলে সেটি
 *    উপেক্ষিত হয় (কখনো তা দিয়ে চলা হয় না) → ফ্রোজেন রুটেই চলবে +
 *    loud warn + Self-Chat অ্যালার্ট (one-shot; index.js open-শাখায়
 *    takeEnvRootAlert() দিয়ে পাঠায়)। env মান ফ্রোজেনের সমান হলে সেটাই
 *    "সঠিক" — ফলাফল একই।
 *  - queueLearnedRootLid() — Q4 (Prime 00:28): নীরব auto-learn বন্ধ।
 *    শেখা root-LID আর সরাসরি verified-সেটে যায় না — data/
 *    pending_root_lids.json কিউতে যায় (atomic write, cap 10 FIFO,
 *    dedupe); root-এর Self-Chat confirm-এ তবেই ROOT-000-এ যোগ হবে
 *    (D2-1 migration সেই কিউ পড়বে)।
 *  - getFrozenRoot() / assertNotRoot() / isSuperOwnerUid() — N-1-এর
 *    বাকি helper (D1-3-এর addSudo/removeSudo গার্ড assertNotRoot()
 *    ব্যবহার করবে; isSuperOwnerUid() D2-1-এ গ্রাফে বাঁধা হবে — আপাতত
 *    শুধু ROOT-000 ধ্রুবক-চেক)।
 *
 * কোনো settings/isOwner require নেই (cycle এড়াতে) — ফ্রোজেন মান এখানেই
 * literal, settings.js-এর DEFAULT_ROOT_* মানের সাথে একই (S25-তে assertion)।
 * কোনো WhatsApp send নেই; কোনো সিক্রেট নেই।
 */
const fs = require('fs');
const path = require('path');

const FROZEN_ROOT_PHONE = Object.freeze('8801869332798');
const FROZEN_ROOT_LID = Object.freeze('214401160331317@lid');

// নীরব auto-learn থেকে রক্ষার জন্য denylist — settings.js-এর
// PERMANENT_BLOCKED_LIDS-এর একই literal (public constant, সিক্রেট নয়)।
const FALLBACK_BLOCKED_LIDS = Object.freeze(['216123442245856@lid']);

const PENDING_FILE = 'pending_root_lids.json';
const MAX_PENDING = 10;

let DATA_DIR = path.join(__dirname, '..', 'data');
// One-shot per process: settings-লোডে mismatch ধরা পড়লে এখানে জমা হয়,
// index.js primary open-এ takeEnvRootAlert() দিয়ে একবারই পাঠায়।
let pendingEnvRootAlert = null;

function getFrozenRoot() {
    return { phone: FROZEN_ROOT_PHONE, lid: FROZEN_ROOT_LID };
}

function normalizeLidSimple(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function normalizePhoneSimple(raw = '') {
    return String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function buildEnvRootAlertText(check) {
    const lines = [
        '🛡️ *Ishak Ai • রুট-গার্ড অ্যালার্ট*',
        '`.env`-এ ভুল `ROOT_SUPER_OWNER` পাওয়া গেছে — সেটি উপেক্ষা করা হয়েছে; বট অটুট ফ্রোজেন রুট (`+8801869332798`) দিয়েই চলছে।'
    ];
    if (check.phoneIgnored) lines.push(`• উপেক্ষিত নম্বর: \`+${check.phoneIgnored}\``);
    if (check.lidIgnored) lines.push(`• উপেক্ষিত LID: \`${check.lidIgnored}\``);
    lines.push('• ঠিক করতে: `.env`-এ `ROOT_SUPER_OWNER=8801869332798` ও `ROOT_SUPER_OWNER_LID=214401160331317@lid` বসাও, অথবা লাইন দুটি মুছে দাও।');
    return lines.join('\n');
}

// Q3-modified: env মান যাচাই করে — ভুল হলে উপেক্ষা + warning; ফলাফলের
// phone/lid সবসময় ফ্রোজেন (env কখনো রুট বদলাতে পারে না)। Pure — কোনো
// I/O নেই, শুধু stashAlert=true হলে one-shot অ্যালার্ট জমা হয়।
function verifyEnvRoot({ envPhone = '', envLid = '', stashAlert = false } = {}) {
    const warnings = [];
    let phoneIgnored = '';
    let lidIgnored = '';
    const ep = normalizePhoneSimple(envPhone);
    const el = normalizeLidSimple(envLid);
    if (ep && ep !== FROZEN_ROOT_PHONE) {
        phoneIgnored = ep;
        warnings.push(`ভুল .env ROOT_SUPER_OWNER (+${ep}) উপেক্ষিত — ফ্রোজেন রুট +${FROZEN_ROOT_PHONE} প্রযোজ্য।`);
    }
    if (el && el !== FROZEN_ROOT_LID) {
        lidIgnored = el;
        warnings.push(`ভুল .env ROOT_SUPER_OWNER_LID (${el}) উপেক্ষিত — ফ্রোজেন রুট-LID ${FROZEN_ROOT_LID} প্রযোজ্য।`);
    }
    const result = {
        ok: warnings.length === 0,
        phone: FROZEN_ROOT_PHONE,
        lid: FROZEN_ROOT_LID,
        phoneIgnored,
        lidIgnored,
        warnings
    };
    if (stashAlert && warnings.length) pendingEnvRootAlert = buildEnvRootAlertText(result);
    return result;
}

// One-shot অ্যালার্ট নাও (পড়ার সাথে সাথে মুছে যায় — reconnect-এ spam নয়)।
function takeEnvRootAlert() {
    const alert = pendingEnvRootAlert;
    pendingEnvRootAlert = null;
    return alert;
}

function peekEnvRootAlert() {
    return pendingEnvRootAlert;
}

// গার্ড-হেল্পার (D1-3 ব্যবহার করবে): পরিচয়টি root হলে true —
// grant/revoke/sudo/ban/demote পথে root-কে ছোঁয়া যাবে না।
function assertNotRoot(phone = '', lid = '') {
    const ph = normalizePhoneSimple(phone);
    if (ph && ph === FROZEN_ROOT_PHONE) return true;
    const nl = normalizeLidSimple(lid);
    if (nl && nl === FROZEN_ROOT_LID) return true;
    const ph2 = normalizePhoneSimple(lid);
    if (ph2 && ph2 === FROZEN_ROOT_PHONE) return true;
    const nl2 = normalizeLidSimple(phone);
    if (nl2 && nl2 === FROZEN_ROOT_LID) return true;
    return false;
}

// §2 UID-চেকের ন্যূনতম সংস্করণ — D2-1-এ identityGraph-এ বাঁধা হবে।
// আপাতত শুধু ROOT-000 ধ্রুবক-চেক (কোনো গ্রাফ নেই, কোনো অনুমান নেই)।
function isSuperOwnerUid(uid = '') {
    return String(uid || '').trim().toUpperCase() === 'ROOT-000';
}

// ---------- Pending root-LID queue (Q4) ----------

function getPendingFile() {
    return path.join(DATA_DIR, PENDING_FILE);
}

function readPendingQueue() {
    try {
        const raw = fs.readFileSync(getPendingFile(), 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((e) => e && typeof e.lid === 'string' && normalizeLidSimple(e.lid));
    } catch {
        return [];
    }
}

function atomicWriteJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

// শেখা LID কিউতে ঢোকাও — কখনো সরাসরি verified নয়।
// ফেরত: { ok, queued, reason, entry, dropped? }
function queueLearnedRootLid(rawLid, { source = '', phone = '' } = {}) {
    const lid = normalizeLidSimple(rawLid);
    if (!lid) return { ok: false, queued: false, reason: 'invalid' };
    if (lid === FROZEN_ROOT_LID) return { ok: false, queued: false, reason: 'already-root' };
    if (FALLBACK_BLOCKED_LIDS.includes(lid)) return { ok: false, queued: false, reason: 'blocked' };

    const queue = readPendingQueue();
    const existing = queue.find((e) => normalizeLidSimple(e.lid) === lid);
    if (existing) return { ok: true, queued: false, reason: 'duplicate', entry: existing };

    let dropped = null;
    while (queue.length >= MAX_PENDING) {
        const old = queue.shift();
        if (old) dropped = normalizeLidSimple(old.lid);
    }
    const entry = {
        lid,
        phone: normalizePhoneSimple(phone),
        source: String(source || '').slice(0, 40),
        firstSeenAt: new Date().toISOString(),
        status: 'pending'
    };
    queue.push(entry);
    if (!atomicWriteJson(getPendingFile(), queue)) {
        return { ok: false, queued: false, reason: 'write-failed' };
    }
    return { ok: true, queued: true, reason: 'queued', entry, dropped };
}

function getPendingRootLids() {
    return readPendingQueue();
}

// Owner-confirm পথ (D2-1 migration পড়বে): approve = কিউ-স্টেটাস বদল,
// আসল verified-সেটে প্রয়োগ D2-1-এর কাজ — এখানে শুধু কিউ-স্টেট।
function approvePendingRootLid(rawLid) {
    const lid = normalizeLidSimple(rawLid);
    if (!lid) return { ok: false, reason: 'invalid' };
    const queue = readPendingQueue();
    const entry = queue.find((e) => normalizeLidSimple(e.lid) === lid);
    if (!entry) return { ok: false, reason: 'not-found' };
    if (entry.status === 'approved') return { ok: true, reason: 'already-approved', entry };
    entry.status = 'approved';
    entry.decidedAt = new Date().toISOString();
    if (!atomicWriteJson(getPendingFile(), queue)) return { ok: false, reason: 'write-failed' };
    return { ok: true, reason: 'approved', entry };
}

function rejectPendingRootLid(rawLid) {
    const lid = normalizeLidSimple(rawLid);
    if (!lid) return { ok: false, reason: 'invalid' };
    const queue = readPendingQueue();
    const next = queue.filter((e) => normalizeLidSimple(e.lid) !== lid);
    if (next.length === queue.length) return { ok: false, reason: 'not-found' };
    if (!atomicWriteJson(getPendingFile(), next)) return { ok: false, reason: 'write-failed' };
    return { ok: true, reason: 'rejected' };
}

// Test-hook: কিউ-ফাইলের ডিরেক্টরি বদলাও (S25 tmpDir-isolation)।
function _setDataDirForTests(dir) {
    DATA_DIR = String(dir || '');
}

function _resetDataDirForTests() {
    DATA_DIR = path.join(__dirname, '..', 'data');
}

module.exports = {
    FROZEN_ROOT_PHONE,
    FROZEN_ROOT_LID,
    MAX_PENDING,
    getFrozenRoot,
    verifyEnvRoot,
    buildEnvRootAlertText,
    takeEnvRootAlert,
    peekEnvRootAlert,
    assertNotRoot,
    isSuperOwnerUid,
    queueLearnedRootLid,
    getPendingRootLids,
    approvePendingRootLid,
    rejectPendingRootLid,
    _setDataDirForTests,
    _resetDataDirForTests
};
