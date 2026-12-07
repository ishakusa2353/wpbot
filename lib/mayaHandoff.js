'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — Human handoff / HITL ইঞ্জিন।
 *
 * ধারণার উৎস: botpress `plugins/hitl/` — start-hitl / stop-hitl,
 * conversation manager, `/end` close command, agent-assigned timeout,
 * হ্যান্ডঅফ মেসেজ। TS কোড কিছুই নেওয়া হয়নি — Maya-র সংস্করণ নতুন করে
 * CJS-এ লেখা, WhatsApp-উপযোগী স্টেট মেশিন হিসেবে।
 *
 * চুক্তি:
 *  - প্রতি চ্যাটে একটাই অবস্থা: idle | paused। paused থাকলে Maya ওই
 *    চ্যাটে অটো-রিপ্লাই বন্ধ রাখে (এই লিব শুধু অবস্থা ধরে; রিপ্লাই
 *    থামানো main.js গার্ডের কাজ — M6-WIRING.md)।
 *  - paused চলাকালীন আসা মেসেজ recordForwarded() দিয়ে সারি (queue) হয়
 *    (সর্বোচ্চ ৫০, FIFO) — ওনার দেখে resume করলে drainForwarded() দিয়ে
 *    একসাথে পায়।
 *  - resume/cancel — শুধু ওনার (wiring-এ গার্ড); timeout: timeoutMin > 0
 *    হলে checkHandoffTimeouts() মেয়াদোত্তীর্ণ pause অটো-resume করে;
 *    ডিফল্ট 0 = অটো-resume বন্ধ (pause থাকেই, যতক্ষণ না ওনার ফেরায়)।
 *  - Store: data/handoff.json (envelope) — লেখা withFileLock দিয়ে।
 *  - `.human` কমান্ড main.js-এ আগেই আছে — এই লিব তার ইঞ্জিন (পরে wiring);
 *    এখানে কোনো `.human`/`.resume` কমান্ড বানানো হয়নি।
 *  - dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 */

const path = require('path');
const { atomicWriteJson, readJson, withFileLock } = require('./mayaAtomicStore');

const HANDOFF_FILE = 'handoff.json';
const MAX_FORWARDED = 50;

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function _handoffFile(opts) {
    return path.join(resolveDataDir(opts), HANDOFF_FILE);
}

function _unwrapState(parsed, fallback) {
    if (parsed && typeof parsed === 'object' && parsed.payload !== undefined && parsed.version !== undefined) {
        return parsed.payload;
    }
    if (parsed && typeof parsed === 'object') return parsed;
    return fallback;
}

function _loadState(opts) {
    const state = _unwrapState(readJson(_handoffFile(opts), null), { chats: {} });
    if (!state.chats || typeof state.chats !== 'object') state.chats = {};
    return state;
}

function _saveState(state, opts) {
    return atomicWriteJson(_handoffFile(opts), state, { envelope: true });
}

function _chatKey(chatId) {
    return String(chatId || '');
}

function handoffNoticeText(input) {
    const reason = String((input && input.reason) || '').trim();
    return '👋 আসসালামু আলাইকুম! আপনার মেসেজটি মানুষের (প্রাইম মনির) কাছে পাঠানো হয়েছে।'
        + (reason ? '\nকারণ: ' + reason : '')
        + '\nতিনি শীঘ্রই নিজে উত্তর দেবেন — Ishak Ai আপাতত অপেক্ষা করছে।';
}

function resumeNoticeText() {
    return '✅ প্রাইম মনির চ্যাটে ফিরেছেন — Ishak Ai আবার উত্তর দিচ্ছে।';
}

async function startHandoff(chatId, opts) {
    const key = _chatKey(chatId);
    if (!key) return { ok: false, reason: 'খালি চ্যাট' };
    const o = opts || {};
    const now = Number(o.now || Date.now());
    return withFileLock(_handoffFile(o), () => {
        const state = _loadState(o);
        const prev = state.chats[key];
        if (prev && prev.status === 'paused') return { ok: true, already: true, startedAt: prev.startedAt };
        state.chats[key] = {
            status: 'paused',
            startedAt: now,
            reason: String(o.reason || '').slice(0, 200),
            by: String(o.by || 'owner'),
            forwarded: (prev && Array.isArray(prev.forwarded)) ? prev.forwarded : [],
            history: (prev && Array.isArray(prev.history)) ? prev.history : []
        };
        _saveState(state, o);
        return { ok: true, already: false, startedAt: now };
    });
}

function isHandoffPaused(chatId, opts) {
    const state = _loadState(opts || {});
    const entry = state.chats[_chatKey(chatId)];
    return !!(entry && entry.status === 'paused');
}

function getHandoffStatus(chatId, opts) {
    const state = _loadState(opts || {});
    const entry = state.chats[_chatKey(chatId)];
    if (!entry) return { status: 'idle', forwardedCount: 0 };
    return {
        status: entry.status || 'idle',
        startedAt: entry.startedAt || 0,
        reason: entry.reason || '',
        by: entry.by || '',
        forwardedCount: Array.isArray(entry.forwarded) ? entry.forwarded.length : 0
    };
}

async function recordForwarded(chatId, msg, opts) {
    const key = _chatKey(chatId);
    if (!key) return { ok: false, reason: 'খালি চ্যাট' };
    const o = opts || {};
    const text = String((msg && (msg.text || msg.body)) || '').trim();
    if (!text) return { ok: false, reason: 'খালি মেসেজ' };
    return withFileLock(_handoffFile(o), () => {
        const state = _loadState(o);
        const entry = state.chats[key];
        if (!entry || entry.status !== 'paused') return { ok: false, reason: 'হ্যান্ডঅফ চালু নেই' };
        if (!Array.isArray(entry.forwarded)) entry.forwarded = [];
        entry.forwarded.push({
            from: String((msg && msg.from) || ''),
            text: text.slice(0, 1000),
            ts: Number((msg && msg.ts) || o.now || Date.now())
        });
        while (entry.forwarded.length > MAX_FORWARDED) entry.forwarded.shift();
        _saveState(state, o);
        return { ok: true, queued: entry.forwarded.length };
    });
}

function getForwarded(chatId, opts) {
    const state = _loadState(opts || {});
    const entry = state.chats[_chatKey(chatId)];
    if (!entry || !Array.isArray(entry.forwarded)) return [];
    return entry.forwarded.map((f) => ({ ...f }));
}

async function drainForwarded(chatId, opts) {
    const key = _chatKey(chatId);
    if (!key) return [];
    const o = opts || {};
    return withFileLock(_handoffFile(o), () => {
        const state = _loadState(o);
        const entry = state.chats[key];
        if (!entry || !Array.isArray(entry.forwarded)) return [];
        const out = entry.forwarded.map((f) => ({ ...f }));
        entry.forwarded = [];
        _saveState(state, o);
        return out;
    });
}

async function _finishHandoff(chatId, opts, how) {
    const key = _chatKey(chatId);
    if (!key) return { ok: false, reason: 'খালি চ্যাট' };
    const o = opts || {};
    const now = Number(o.now || Date.now());
    return withFileLock(_handoffFile(o), () => {
        const state = _loadState(o);
        const entry = state.chats[key];
        if (!entry || entry.status !== 'paused') return { ok: false, reason: 'হ্যান্ডঅফ চালু নেই', wasPaused: false };
        const forwardedCount = Array.isArray(entry.forwarded) ? entry.forwarded.length : 0;
        if (!Array.isArray(entry.history)) entry.history = [];
        entry.history.push({ startedAt: entry.startedAt, endedAt: now, how, by: String(o.by || 'owner'), forwardedCount });
        if (entry.history.length > 20) entry.history = entry.history.slice(-20);
        entry.status = 'idle';
        entry.forwarded = [];
        entry.endedAt = now;
        _saveState(state, o);
        return { ok: true, wasPaused: true, forwardedCount };
    });
}

async function resumeHandoff(chatId, opts) {
    return _finishHandoff(chatId, opts, 'resumed');
}

async function cancelHandoff(chatId, opts) {
    return _finishHandoff(chatId, opts, 'cancelled');
}

function listPausedHandoffs(opts) {
    const state = _loadState(opts || {});
    return Object.entries(state.chats)
        .filter(([, e]) => e && e.status === 'paused')
        .map(([chatId, e]) => ({
            chatId,
            startedAt: e.startedAt || 0,
            reason: e.reason || '',
            by: e.by || '',
            forwardedCount: Array.isArray(e.forwarded) ? e.forwarded.length : 0
        }))
        .sort((a, b) => a.startedAt - b.startedAt);
}

async function checkHandoffTimeouts(opts) {
    const o = opts || {};
    const timeoutMin = Number(o.timeoutMin || 0);
    if (!timeoutMin || timeoutMin <= 0) return [];
    const now = Number(o.now || Date.now());
    const limitMs = timeoutMin * 60 * 1000;
    return withFileLock(_handoffFile(o), () => {
        const state = _loadState(o);
        const resumed = [];
        for (const [chatId, entry] of Object.entries(state.chats)) {
            if (!entry || entry.status !== 'paused') continue;
            if (now - (entry.startedAt || 0) < limitMs) continue;
            const forwardedCount = Array.isArray(entry.forwarded) ? entry.forwarded.length : 0;
            if (!Array.isArray(entry.history)) entry.history = [];
            entry.history.push({ startedAt: entry.startedAt, endedAt: now, how: 'timeout', by: 'system', forwardedCount });
            if (entry.history.length > 20) entry.history = entry.history.slice(-20);
            entry.status = 'idle';
            entry.forwarded = [];
            entry.endedAt = now;
            resumed.push({ chatId, by: 'timeout' });
        }
        if (resumed.length) _saveState(state, o);
        return resumed;
    });
}

module.exports = {
    HANDOFF_FILE,
    MAX_FORWARDED,
    resolveDataDir,
    handoffNoticeText,
    resumeNoticeText,
    startHandoff,
    isHandoffPaused,
    getHandoffStatus,
    recordForwarded,
    getForwarded,
    drainForwarded,
    resumeHandoff,
    cancelHandoff,
    listPausedHandoffs,
    checkHandoffTimeouts
};
