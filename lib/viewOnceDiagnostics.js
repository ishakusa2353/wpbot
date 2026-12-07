// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — View-Once Diagnostics (Final Directive §6)
// lib/viewOnceDiagnostics.js — D6-1 (plan §3.1 N-15, §3.3 D6-1, Q19).
//
//   LOG-ONLY passive diagnostic logger. It answers ONE question the code
//   cannot answer by reading: on a LINKED companion device, does
//   messages.upsert actually carry mediaKey + directPath for view-once
//   messages? The refresh logic (D6-2) is only built after 24–48h of
//   these logs (or Prime's 3–5 live tests) — building it blind would be
//   shooting in the dark.
//
//   What is recorded: booleans + metadata ONLY — hasMediaKey,
//   hasDirectPath, hasUrl, wrapper name, chat kind (group/dm), message
//   age in seconds. NEVER a key, a byte, a URL, a phone number, a JID,
//   or a caption. Extra fields passed to logArrival() are ignored (the
//   test proves a sentinel key/phone never lands in the diagnostics).
//
//   Window: rolling 24h. On rollover the counters reset and
//   windowsCompleted increments (the previous window's summary is kept
//   as lastWindow so /health can still show it).
//
//   NO fake Android/iOS OS spoof, ever — this module only observes.
//
//   Pure in-memory; no disk writes, no network, no WhatsApp sends.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const WINDOW_MS = 24 * 60 * 60 * 1000;

function emptyWindow(windowStart) {
    return {
        windowStart,
        total: 0,
        hasMediaKey: 0,
        hasDirectPath: 0,
        hasUrl: 0,
        withNeither: 0,
        byWrapper: {},
        byChatKind: {}
    };
}

let _current = emptyWindow(Date.now());
let _lastWindow = null;
let _windowsCompleted = 0;
let _refreshes = { attempted: 0, ok: 0, failed: 0, byReason: {} };

function _rolloverIfNeeded(now) {
    if (now - _current.windowStart >= WINDOW_MS) {
        _lastWindow = { ..._current, byWrapper: { ..._current.byWrapper }, byChatKind: { ..._current.byChatKind } };
        _current = emptyWindow(now);
        _windowsCompleted += 1;
    }
}

function _bool(v) {
    return v === true;
}

// Log one view-once arrival. Only the listed boolean/metadata fields
// are read; anything else on the input object is ignored.
function logArrival(input = {}, now = Date.now()) {
    try {
        const o = (input && typeof input === 'object') ? input : {};
        _rolloverIfNeeded(now);
        const hasMediaKey = _bool(o.hasMediaKey);
        const hasDirectPath = _bool(o.hasDirectPath);
        const hasUrl = _bool(o.hasUrl);
        _current.total += 1;
        if (hasMediaKey) _current.hasMediaKey += 1;
        if (hasDirectPath) _current.hasDirectPath += 1;
        if (hasUrl) _current.hasUrl += 1;
        if (!hasMediaKey && !hasDirectPath && !hasUrl) _current.withNeither += 1;
        const wrapper = typeof o.wrapper === 'string' && o.wrapper ? o.wrapper.slice(0, 40) : 'unknown';
        _current.byWrapper[wrapper] = (_current.byWrapper[wrapper] || 0) + 1;
        const chatKind = o.chatKind === 'group' ? 'group' : 'dm';
        _current.byChatKind[chatKind] = (_current.byChatKind[chatKind] || 0) + 1;
        return true;
    } catch {
        return false;
    }
}

// Count a refresh attempt (D6-2's future caller; the logger exists now
// so the counters are ready). reason is a short code, never a payload.
function logRefresh({ reason = '', ok = false } = {}, now = Date.now()) {
    try {
        _rolloverIfNeeded(now);
        _refreshes.attempted += 1;
        if (ok) _refreshes.ok += 1;
        else _refreshes.failed += 1;
        const r = typeof reason === 'string' && reason ? reason.slice(0, 40) : 'unknown';
        _refreshes.byReason[r] = (_refreshes.byReason[r] || 0) + 1;
        return true;
    } catch {
        return false;
    }
}

// VV-FIX D1 — shared arrival logger for the sub-session cache and the
// legacy fallback (the lib capture has its own inline call). Reads
// booleans/metadata ONLY off the peeled message — never keys, bytes,
// URLs, JIDs or captions. The descent is read-only (no mutation).
// Returns false when the input is not a view-once-shaped message.
function logArrivalFromMessage(mek, peeled) {
    try {
        const o = (mek && typeof mek === 'object') ? mek : {};
        let cur = (peeled && typeof peeled === 'object') ? peeled : o.message;
        if (!cur || typeof cur !== 'object') return false;
        for (let i = 0; i < 6; i++) {
            if (cur?.viewOnceMessageV2?.message) cur = cur.viewOnceMessageV2.message;
            else if (cur?.viewOnceMessage?.message) cur = cur.viewOnceMessage.message;
            else if (cur?.viewOnceMessageV2Extension?.message) cur = cur.viewOnceMessageV2Extension.message;
            else break;
        }
        const node = cur?.imageMessage || cur?.videoMessage || cur?.audioMessage || cur?.ptvMessage || null;
        const raw = o.message || {};
        const wrapper = raw?.ephemeralMessage ? 'ephemeralMessage'
            : raw?.viewOnceMessageV2Extension ? 'viewOnceMessageV2Extension'
            : raw?.viewOnceMessageV2 ? 'viewOnceMessageV2'
            : raw?.viewOnceMessage ? 'viewOnceMessage'
            : raw?.deviceSentMessage ? 'deviceSentMessage' : 'direct';
        return logArrival({
            hasMediaKey: Boolean(node?.mediaKey),
            hasDirectPath: Boolean(node?.directPath),
            hasUrl: Boolean(node?.url),
            wrapper,
            chatKind: String(o.key?.remoteJid || '').endsWith('@g.us') ? 'group' : 'dm'
        });
    } catch { return false; }
}

function _rate(count, total) {
    if (!total) return null;
    return Math.round((count / total) * 1000) / 1000;
}

// Safe aggregates for /health and .dash — counts + rates only.
function getDiagnostics(now = Date.now()) {
    try {
        _rolloverIfNeeded(now);
        const w = _current;
        return {
            windowStart: w.windowStart,
            windowHours: 24,
            windowsCompleted: _windowsCompleted,
            total: w.total,
            hasMediaKey: w.hasMediaKey,
            hasDirectPath: w.hasDirectPath,
            hasUrl: w.hasUrl,
            withNeither: w.withNeither,
            mediaKeyRate: _rate(w.hasMediaKey, w.total),
            directPathRate: _rate(w.hasDirectPath, w.total),
            urlRate: _rate(w.hasUrl, w.total),
            byWrapper: { ...w.byWrapper },
            byChatKind: { ...w.byChatKind },
            refreshes: { ..._refreshes, byReason: { ..._refreshes.byReason } },
            lastWindow: _lastWindow ? {
                total: _lastWindow.total,
                hasMediaKey: _lastWindow.hasMediaKey,
                hasDirectPath: _lastWindow.hasDirectPath,
                mediaKeyRate: _rate(_lastWindow.hasMediaKey, _lastWindow.total),
                directPathRate: _rate(_lastWindow.hasDirectPath, _lastWindow.total)
            } : null
        };
    } catch {
        return {
            windowStart: 0, windowHours: 24, windowsCompleted: 0,
            total: 0, hasMediaKey: 0, hasDirectPath: 0, hasUrl: 0, withNeither: 0,
            mediaKeyRate: null, directPathRate: null, urlRate: null,
            byWrapper: {}, byChatKind: {},
            refreshes: { attempted: 0, ok: 0, failed: 0, byReason: {} },
            lastWindow: null
        };
    }
}

function resetForTests(now = Date.now()) {
    _current = emptyWindow(now);
    _lastWindow = null;
    _windowsCompleted = 0;
    _refreshes = { attempted: 0, ok: 0, failed: 0, byReason: {} };
    return true;
}

module.exports = {
    WINDOW_MS,
    logArrival,
    logArrivalFromMessage,
    logRefresh,
    getDiagnostics,
    resetForTests
};
