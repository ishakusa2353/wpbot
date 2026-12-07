'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — Pairing/approval flow।
 *
 * ধারণার উৎস: nanobot `pairing/store.py` — generate_code (ABCD-EFGH),
 * approve_code / deny_code / is_approved / revoke, TTL + GC। Python
 * কোড কিছুই নেওয়া হয়নি — Maya-র সংস্করণ নতুন করে CJS-এ লেখা,
 * WhatsApp-উপযোগী ৬-সংখ্যার কোড দিয়ে।
 *
 * চুক্তি (ডিফল্ট SAFE — Final Directive §1/§4-এর সাথে মেলে):
 *  - অচেনা sender কখনো auto-approved হয় না — isApproved() শুধু
 *    স্পষ্ট approve-এর পরেই true দেয়।
 *  - request(): একই sender-এর সক্রিয় pending কোড থাকলে সেটাই ফেরে
 *    (ডুপ্লিকেট কোড বানানো হয় না); না থাকলে নতুন ৬-সংখ্যার কোড।
 *  - approve/deny: শুধু pending কোডে চলে; মেয়াদোত্তীর্ণ কোড GC হয়ে
 *    যায় (deny-র মতো আচরণ — "কোড পাওয়া যায়নি")।
 *  - revoke(): sender-এর approved এন্ট্রি মুছে দেয়।
 *  - Store: data/pairing.json (envelope) — লেখা withFileLock দিয়ে
 *    serialize করা হয়; পাঠে GC করা হয় (মেয়াদোত্তীর্ণ pending মুছে)।
 *  - নতুন sender-এর প্রথম মেসেজে কোড বানানো + ওনারকে জানানো wiring-এর
 *    কাজ (M6-WIRING.md); এই মডিউল শুধু স্টোর + স্টেট মেশিন।
 *  - dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 */

const crypto = require('crypto');
const path = require('path');
const { atomicWriteJson, readJson, withFileLock } = require('./mayaAtomicStore');

const PAIRING_FILE = 'pairing.json';
const CODE_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা
const CODE_LENGTH = 6;

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function _pairingFile(opts) {
    return path.join(resolveDataDir(opts), PAIRING_FILE);
}

function _unwrapState(parsed, fallback) {
    if (parsed && typeof parsed === 'object' && parsed.payload !== undefined && parsed.version !== undefined) {
        return parsed.payload;
    }
    if (parsed && typeof parsed === 'object') return parsed;
    return fallback;
}

function _emptyState() {
    return { pending: {}, approved: {} };
}

function _loadState(opts) {
    const state = _unwrapState(readJson(_pairingFile(opts), null), _emptyState());
    if (!state.pending || typeof state.pending !== 'object') state.pending = {};
    if (!state.approved || typeof state.approved !== 'object') state.approved = {};
    return state;
}

function _gcPending(state, now) {
    let changed = false;
    for (const [code, info] of Object.entries(state.pending)) {
        if (!info || typeof info.expiresAt !== 'number' || info.expiresAt <= now) {
            delete state.pending[code];
            changed = true;
        }
    }
    return changed;
}

function _saveState(state, opts) {
    return atomicWriteJson(_pairingFile(opts), state, { envelope: true });
}

function _newCode(state) {
    for (let i = 0; i < 5; i++) {
        const code = String(crypto.randomInt(0, 1000000)).padStart(CODE_LENGTH, '0');
        if (!state.pending[code]) return code;
    }
    return String(crypto.randomInt(100000, 1000000));
}

function _normalizeSender(senderId) {
    return String(senderId || '').trim();
}

async function requestPairing(senderId, opts) {
    const sender = _normalizeSender(senderId);
    if (!sender) return null;
    const o = opts || {};
    const now = Number(o.now || Date.now());
    const channel = String(o.channel || 'whatsapp');
    const ttlMs = Math.max(60000, Number(o.ttlMs || CODE_TTL_MS));
    return withFileLock(_pairingFile(o), () => {
        const state = _loadState(o);
        if (_gcPending(state, now)) _saveState(state, o);
        for (const [code, info] of Object.entries(state.pending)) {
            if (info && info.senderId === sender && info.channel === channel) {
                return { code, isNew: false, expiresAt: info.expiresAt, senderId: sender };
            }
        }
        const code = _newCode(state);
        state.pending[code] = { senderId: sender, channel, createdAt: now, expiresAt: now + ttlMs };
        _saveState(state, o);
        return { code, isNew: true, expiresAt: now + ttlMs, senderId: sender };
    });
}

async function approvePairing(code, opts) {
    const clean = String(code || '').trim();
    if (!clean) return { ok: false, reason: 'খালি কোড' };
    const o = opts || {};
    const now = Number(o.now || Date.now());
    const by = String(o.by || 'owner');
    return withFileLock(_pairingFile(o), () => {
        const state = _loadState(o);
        _gcPending(state, now);
        const info = state.pending[clean];
        if (!info) return { ok: false, reason: 'কোড পাওয়া যায়নি (ভুল বা মেয়াদোত্তীর্ণ)' };
        delete state.pending[clean];
        state.approved[info.senderId] = { approvedAt: now, by, code: clean, channel: info.channel };
        _saveState(state, o);
        return { ok: true, senderId: info.senderId, channel: info.channel };
    });
}

async function denyPairing(code, opts) {
    const clean = String(code || '').trim();
    if (!clean) return { ok: false, reason: 'খালি কোড' };
    const o = opts || {};
    const now = Number(o.now || Date.now());
    return withFileLock(_pairingFile(o), () => {
        const state = _loadState(o);
        _gcPending(state, now);
        const info = state.pending[clean];
        if (!info) return { ok: false, reason: 'কোড পাওয়া যায়নি (ভুল বা মেয়াদোত্তীর্ণ)' };
        delete state.pending[clean];
        _saveState(state, o);
        return { ok: true, senderId: info.senderId, channel: info.channel };
    });
}

async function revokePairing(senderId, opts) {
    const sender = _normalizeSender(senderId);
    if (!sender) return { ok: false, reason: 'খালি sender' };
    const o = opts || {};
    return withFileLock(_pairingFile(o), () => {
        const state = _loadState(o);
        if (!state.approved[sender]) return { ok: false, reason: 'এই sender অনুমোদিত নয়' };
        delete state.approved[sender];
        _saveState(state, o);
        return { ok: true, senderId: sender };
    });
}

function isPairingApproved(senderId, opts) {
    const sender = _normalizeSender(senderId);
    if (!sender) return false;
    const state = _loadState(opts || {});
    return !!state.approved[sender];
}

function listPendingPairings(opts) {
    const o = opts || {};
    const now = Number(o.now || Date.now());
    const state = _loadState(o);
    const changed = _gcPending(state, now);
    if (changed) _saveState(state, o);
    return Object.entries(state.pending)
        .map(([code, info]) => ({
            code,
            senderId: info.senderId,
            channel: info.channel,
            createdAt: info.createdAt,
            expiresAt: info.expiresAt,
            expiresInMs: Math.max(0, info.expiresAt - now)
        }))
        .sort((a, b) => a.createdAt - b.createdAt);
}

function getPairingStatus(opts) {
    const state = _loadState(opts || {});
    const now = Number((opts && opts.now) || Date.now());
    _gcPending(state, now);
    return {
        pending: Object.keys(state.pending).length,
        approved: Object.keys(state.approved).length
    };
}

module.exports = {
    PAIRING_FILE,
    CODE_TTL_MS,
    CODE_LENGTH,
    resolveDataDir,
    requestPairing,
    approvePairing,
    denyPairing,
    revokePairing,
    isPairingApproved,
    listPendingPairings,
    getPairingStatus
};
