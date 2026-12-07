'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-2 session warm-up gate.
 *
 * A freshly (re)connected session is "cold": WhatsApp is far more
 * likely to flag a burst of heavy/automated traffic right after
 * connect. During warm-up (default 45 minutes after 'open') heavy
 * and automated work is BLOCKED while light text still flows:
 *
 *   BLOCKED during warm-up: 'ai', 'media', 'download', 'sticker',
 *   'broadcast', 'auto' (auto-status / auto-read / auto-typing and
 *   any other automated send).
 *   ALWAYS ALLOWED: 'text' and any unknown kind (fail-open for
 *   ordinary chat — warm-up must never silence the bot).
 *
 * Pure in-memory module: no socket, no I/O, no requires. State is
 * per session id; expiry is lazy (checked on read, so a long-lived
 * process never needs a timer). Callers:
 *  - sessionManager.js / index.js 'open' branch: startWarmup(id) and
 *    put { warmup: true, warmupUntil } in the WORKING payload.
 *  - Any heavy/auto send path: isBlocked(id, kind) before sending.
 *
 * Functions:
 *  - startWarmup(sessionId, opts): warmupUntil = now + warmupMinutes.
 *  - isWarmingUp(sessionId, now?): boolean (lazy expiry).
 *  - warmupRemainingMs(sessionId, now?): ms left, 0 when not warming.
 *  - isBlocked(sessionId, kind, now?): heavy/auto blocked during warm-up.
 *  - getStatus(sessionId, now?): { warmingUp, warmupUntil, remainingMs }.
 *  - endWarmup(sessionId): clear early (e.g. operator override).
 */

const DEFAULT_WARMUP_MINUTES = 45;

// Kinds blocked while warming up. Everything else is light text.
const HEAVY_KINDS = Object.freeze(new Set([
    'ai', 'media', 'download', 'sticker', 'broadcast', 'auto'
]));

const _warmups = new Map(); // sessionId -> warmupUntil (epoch ms)

function _minutes(opts) {
    const m = Number(opts?.warmupMinutes ?? DEFAULT_WARMUP_MINUTES);
    if (!Number.isFinite(m) || m <= 0) return DEFAULT_WARMUP_MINUTES;
    return Math.min(m, 24 * 60); // cap: 24h
}

function startWarmup(sessionId, opts = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
        throw new Error('startWarmup: sessionId must be a non-empty string');
    }
    const now = Number(opts.now ?? Date.now());
    const until = now + _minutes(opts) * 60 * 1000;
    _warmups.set(sessionId, until);
    return { sessionId, warmupUntil: until, warmupMinutes: _minutes(opts) };
}

function _expiry(sessionId, now) {
    const until = _warmups.get(sessionId);
    if (!until) return 0;
    if (now >= until) {
        _warmups.delete(sessionId);
        return 0;
    }
    return until;
}

function isWarmingUp(sessionId, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return false;
    return _expiry(sessionId, Number(now)) > 0;
}

function warmupRemainingMs(sessionId, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return 0;
    const until = _expiry(sessionId, Number(now));
    return until ? until - Number(now) : 0;
}

function isBlocked(sessionId, kind, now = Date.now()) {
    if (!HEAVY_KINDS.has(kind)) return false; // light text: never blocked
    return isWarmingUp(sessionId, now);
}

function getStatus(sessionId, now = Date.now()) {
    const t = Number(now);
    const until = _warmups.get(sessionId) || 0;
    const warmingUp = until > 0 && t < until;
    if (until > 0 && t >= until) _warmups.delete(sessionId);
    return {
        sessionId: sessionId || null,
        warmingUp,
        warmupUntil: warmingUp ? until : 0,
        remainingMs: warmingUp ? until - t : 0
    };
}

function endWarmup(sessionId) {
    return _warmups.delete(sessionId);
}

// Test-only: wipe all warm-up state (tests run in one process).
function _clearAll() {
    _warmups.clear();
}

module.exports = {
    DEFAULT_WARMUP_MINUTES,
    HEAVY_KINDS,
    startWarmup,
    isWarmingUp,
    warmupRemainingMs,
    isBlocked,
    getStatus,
    endWarmup,
    _clearAll
};
