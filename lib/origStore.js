'use strict';
/**
 * Maya mega-menu original ideas (O1–O21) — shared state + reply helpers.
 *
 * State rule (design): ONLY lib/mayaAtomicStore.js is the low-level write
 * path — never in-memory globals, never raw fs writes to data files.
 * All original-idea state lives under data/orig/<namespace>/<id>.json
 * (repo-rooted via __dirname, NOT process.cwd() — tests may run from
 * anywhere). Tests may override the root with MAYA_ORIG_DATA_DIR.
 */
const path = require('path');
const store = require('./mayaAtomicStore');
const fmt = require('./mayaFormatter');
const { BRAND_FOOTER } = require('./ui/brandFooter');

// v6.0 Unit 6 (§6) — ফুটার এখন একটাই সোর্স; plain রূপ (BRAND_FOOTER)
// কারণ mayaFormatter.footer() নিজেই '_' দিয়ে মোড়ায়।
const FOOTER = BRAND_FOOTER;
const TZ = 'Asia/Dhaka';

function dataRoot() {
    if (process.env.MAYA_ORIG_DATA_DIR) return path.resolve(process.env.MAYA_ORIG_DATA_DIR);
    return path.join(__dirname, '..', 'data', 'orig');
}

function safeId(id) {
    return store.sanitizeSegment(String(id || 'unknown'));
}

function nsPath(ns, id) {
    return path.join(dataRoot(), safeId(ns), safeId(id) + '.json');
}

const _MISSING = {}; // sentinel: readJson's default fallback is null, so an
// explicit undefined would be swallowed — use a unique object instead.
function load(ns, id, fallback) {
    const v = store.readJson(nsPath(ns, id), _MISSING);
    return v === _MISSING ? fallback : v;
}

function save(ns, id, data) {
    return store.atomicWriteJson(nsPath(ns, id), data);
}

/** Sender JID from a Baileys message (group participant, else remoteJid). */
function senderId(message) {
    try {
        return message?.key?.participant || message?.key?.remoteJid || 'unknown';
    } catch { return 'unknown'; }
}

function senderName(message) {
    try {
        const n = String(message?.pushName || '').trim();
        return n || 'বন্ধু';
    } catch { return 'বন্ধু'; }
}

/** Short display name for a JID (phone part only, no full JID leak). */
function shortId(jid) {
    const s = String(jid || '');
    return s.split('@')[0].slice(-11) || s;
}

/** Raw text of the incoming message (conversation / extendedText / caption). */
function messageText(message) {
    try {
        const m = message?.message || {};
        return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
    } catch { return ''; }
}

/**
 * Args string: the router passes it as the 4th param; fall back to
 * parsing the message text (strip leading ".<cmd>").
 */
function getArgs(message, args, cmdName) {
    if (typeof args === 'string' && args.trim()) return args.trim();
    const text = messageText(message).trim();
    if (!text) return '';
    const m = text.match(/^\.[^\s]+\s+([\s\S]*)$/);
    if (m) return m[1].trim();
    return '';
}

async function reply(sock, chatId, message, text) {
    const out = String(text || '').trim() || '…';
    try {
        // A4.1: return the sent message — callers that need the key
        // (e.g. .xh close deleting its own text list) read .key off
        // it. Callers that ignore the return are unaffected.
        return await sock.sendMessage(chatId, { text: out }, { quoted: message });
    } catch (e) {
        try { return await sock.sendMessage(chatId, { text: out }); } catch { return undefined; }
    }
}

function card(title, rows, footerText) {
    try {
        return fmt.card({ title, rows, footer: footerText || FOOTER });
    } catch {
        const lines = [];
        if (title) lines.push('*' + title + '*');
        for (const r of rows || []) lines.push(String(r));
        lines.push('_' + (footerText || FOOTER) + '_');
        return lines.join('\n');
    }
}

function ok(text) { try { return fmt.success(text); } catch { return '✅ ' + text; } }
function err(text) { try { return fmt.error(text); } catch { return '❌ ' + text; } }
function info(text) { try { return fmt.info(text); } catch { return 'ℹ️ ' + text; } }

/** YYYY-MM-DD in Asia/Dhaka. */
function todayKey(date = new Date()) {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    } catch { return date.toISOString().slice(0, 10); }
}

/** Day-of-year (1-based) in Asia/Dhaka — drives daily rotation. */
function dayOfYear(date = new Date()) {
    const key = todayKey(date);
    const parts = key.split('-').map(Number);
    const start = Date.UTC(parts[0], 0, 1);
    const cur = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    return Math.floor((cur - start) / 86400000) + 1;
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function bn(n) {
    return String(n).replace(/\d/g, (ch) => BN_DIGITS[Number(ch)]);
}
function enDigits(s) {
    return String(s || '').replace(/[০-৯]/g, (d) => BN_DIGITS.indexOf(d));
}
function parseAmount(s) {
    const n = Number(enDigits(String(s || '').replace(/[,৳টাকা]/g, '').trim()));
    return Number.isFinite(n) && n > 0 ? n : null;
}
function money(n) {
    return '৳' + bn(Math.round(Number(n) || 0).toLocaleString('en-US'));
}

/** "HH:MM" (Bengali digits accepted) -> {h, m} or null. */
function parseTimeHHMM(s) {
    // Bengali digits first (\d matches ASCII only) — then plain match.
    const m = enDigits(String(s || '').trim()).match(/^(\d{1,2})[:ঃ](\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return { h, m: min };
}

function fmtTimeHHMM(h, m) {
    return bn(String(h).padStart(2, '0')) + ':' + bn(String(m).padStart(2, '0'));
}

/** YYYY-MM-DD -> Date at UTC midnight or null. */
function parseDateISO(s) {
    const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(d.getTime())) return null;
    return d;
}

function daysBetween(aKey, bKey) {
    const a = parseDateISO(aKey);
    const b = parseDateISO(bKey);
    if (!a || !b) return null;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
}

module.exports = {
    FOOTER, TZ, dataRoot, nsPath, load, save, senderId, senderName, shortId,
    messageText, getArgs, reply, card, ok, err, info,
    todayKey, dayOfYear, bn, enDigits, parseAmount, money,
    parseTimeHHMM, fmtTimeHHMM, parseDateISO, daysBetween
};
