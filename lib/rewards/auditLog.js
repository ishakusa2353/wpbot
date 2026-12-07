'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — অডিট লগ (কনসেন্ট-গেটেড)।
 *
 * প্রতিটা ক্লাইম/রিডিম/কেনা/ট্রান্সফার/রিভোক/অনুমতির সময়, পরিমাণ,
 * ফলাফল — JSONL-এ append-only। Prime `.rewards log` দিয়ে দেখতে পারেন।
 * নিরাপত্তা: লেখার আগে রিডাকশন — otp/pin/token/secret/password/cvv
 * জাতীয় কী-র মান '[REDACTED]' হয়; টোকেনের কোনো অংশ লগে যায় না।
 * (কনসেন্ট-গেট: লগ তখনই লেখা হয় যখন rewards-কনসেন্ট চালু — অর্থাৎ এই
 * সিস্টেম ব্যবহার করছেন মানেই অডিটে সম্মতি আছে; বন্ধ করলে `.rewards off`।)
 */

const fs = require('node:fs');
const path = require('node:path');

const SENSITIVE_KEY = /(otp|pin|token|secret|password|passwd|pwd|cvv|card|session)/i;

// ফ্রি-টেক্সটের ভেতরেও সিক্রেট থাকতে পারে (যেমন detail: 'token=abc') —
// কী-নাম দেখে রিডাকশন যথেষ্ট নয়, মানের ভেতরের `token=...` প্যাটার্নও ঢাকা হয়।
const SENSITIVE_VALUE_RE = /(otp|pin|token|secret|password|passwd|pwd|cvv)(\s*[=:]\s*)([^\s,;]+)/gi;
function scrubText(s) {
    return String(s).replace(SENSITIVE_VALUE_RE, '$1$2[REDACTED]');
}

let _dataDir = null;
function setDataDirForTests(dir) { _dataDir = dir || null; }
function dataDir() { return _dataDir || path.join(process.cwd(), 'data', 'rewards'); }
function auditPath() { return path.join(dataDir(), 'audit.jsonl'); }

function redact(value) {
    if (typeof value === 'string') return scrubText(value);
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v);
        }
        return out;
    }
    return value;
}

function logEvent(event) {
    const entry = redact({
        ts: Date.now(),
        type: String(event.type || 'unknown'),
        operator: event.operator ? String(event.operator) : null,
        user: event.user ? String(event.user) : null,
        amount: event.amount != null ? Number(event.amount) : null,
        currency: event.currency ? String(event.currency) : null,
        to: event.to ? String(event.to) : null,
        result: String(event.result || ''),
        detail: event.detail ? String(event.detail) : null
    });
    try {
        fs.mkdirSync(dataDir(), { recursive: true });
        fs.appendFileSync(auditPath(), JSON.stringify(entry) + '\n', 'utf8');
    } catch { /* অডিট-লেখা ব্যর্থ হলেও মূল কাজ থামবে না */ }
    return entry;
}

function readEvents(filter = {}) {
    try {
        if (!fs.existsSync(auditPath())) return [];
        const lines = fs.readFileSync(auditPath(), 'utf8').split('\n').filter(Boolean);
        const out = [];
        for (const line of lines) {
            try {
                const e = JSON.parse(line);
                // per-user: অন্য ইউজারের লেজার কখনো পড়া হয় না (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)।
                if (filter.user && e.user !== filter.user) continue;
                if (filter.operator && e.operator !== filter.operator) continue;
                if (filter.type && e.type !== filter.type) continue;
                if (filter.since && e.ts < filter.since) continue;
                out.push(e);
            } catch { /* ভাঙা লাইন বাদ */ }
        }
        return out;
    } catch { return []; }
}

// এক ইউজারের সব অডিট-লাইন মুছে ফেলা (wipe) — ফাইলটি আবার লেখা হয়,
// অন্য ইউজারের লাইন অটুট থাকে।
function deleteUserEvents(userId) {
    try {
        if (!fs.existsSync(auditPath())) return 0;
        const lines = fs.readFileSync(auditPath(), 'utf8').split('\n').filter(Boolean);
        const kept = [];
        let removed = 0;
        for (const line of lines) {
            try {
                const e = JSON.parse(line);
                if (e.user === String(userId)) { removed += 1; continue; }
            } catch { /* ভাঙা লাইন রেখে দেওয়া হয় */ }
            kept.push(line);
        }
        fs.writeFileSync(auditPath(), kept.length ? kept.join('\n') + '\n' : '', 'utf8');
        return removed;
    } catch { return 0; }
}

// ট্রান্সফার-কাউন্টারের জন্য: এই ইউজারের + এই অপারেটরের ট্রান্সফার-ইতিহাস।
// 'instructed'-ও গোনা হয় (fail-closed: USSD-নির্দেশনা পেলে Prime ডায়াল
// করবেন ধরে সীমা ধরা হয় — না গুনলে সীমা ফাঁকি দেওয়া যেত)।
function transferHistory(userId, operatorId) {
    return readEvents({ user: userId, operator: operatorId, type: 'transfer' })
        .filter((e) => e.result === 'ok' || e.result === 'instructed')
        .map((e) => ({ operator: operatorId, amount: Number(e.amount) || 0, ts: Number(e.ts) || 0 }));
}

module.exports = { setDataDirForTests, dataDir, auditPath, redact, logEvent, readEvents, deleteUserEvents, transferHistory };
