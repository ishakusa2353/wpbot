'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-5 per-session crash isolation.
 *
 * One sub-session's crash must never stop other sessions (or the
 * primary): every socket event handler and every start/restart path
 * runs inside guardSession(), which
 *   - catches sync throws AND async rejections (never throws itself),
 *   - counts consecutive failures per session id,
 *   - trips a circuit breaker after MAX_CONSECUTIVE_FAILURES (default
 *     5) consecutive failures: further calls for that session return
 *     { ok:false, error:'circuit_open' } WITHOUT invoking the handler,
 *     until resetSession() or the trip cooldown (default 5 min) passes,
 *   - keeps a bounded in-memory log of recent failures (max 50).
 *
 * This module is pure (no WhatsApp / fs deps) and holds NO secrets.
 * The breaker is deliberately conservative: a session that crashes 5
 * times in a row is almost certainly wedged, and retrying it on every
 * incoming event would only burn CPU and spam the logs.
 *
 * API:
 *  - guardSession(sessionId, fn, opts) -> Promise<{ok,value}|{ok:false,error,tripped?}>
 *  - guardEventHandler(sessionId, handler, opts) -> async (...args) => value|undefined
 *      (safe to pass straight to sock.ev.on — never throws/rejects)
 *  - getCrashStats() -> { sessions, recent }
 *  - resetSession(sessionId), resetAll(), isTripped(sessionId)
 */

const DEFAULT_MAX_CONSECUTIVE_FAILURES = 5;
const DEFAULT_TRIP_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_RECENT_ERRORS = 50;

// sessionId -> { consecutiveFailures, failures, trippedUntil, lastErrorAt, lastError }
const _stats = new Map();
const _recent = [];

function _sessionStats(sessionId) {
    let s = _stats.get(sessionId);
    if (!s) {
        s = { consecutiveFailures: 0, failures: 0, trippedUntil: 0, lastErrorAt: 0, lastError: '' };
        _stats.set(sessionId, s);
    }
    return s;
}

function _recordFailure(sessionId, err) {
    const s = _sessionStats(sessionId);
    const msg = (err && (err.message || String(err))) || 'unknown error';
    s.failures += 1;
    s.consecutiveFailures += 1;
    s.lastErrorAt = Date.now();
    s.lastError = String(msg).slice(0, 200);
    _recent.push({ sessionId: String(sessionId), at: s.lastErrorAt, error: s.lastError });
    if (_recent.length > MAX_RECENT_ERRORS) _recent.splice(0, _recent.length - MAX_RECENT_ERRORS);
    return s;
}

function isTripped(sessionId) {
    const s = _stats.get(String(sessionId || ''));
    return Boolean(s && s.trippedUntil > Date.now());
}

async function guardSession(sessionId, fn, opts = {}) {
    const id = String(sessionId || 'unknown');
    const maxFails = Number(opts.maxConsecutiveFailures) || DEFAULT_MAX_CONSECUTIVE_FAILURES;
    const cooldownMs = Number(opts.tripCooldownMs) || DEFAULT_TRIP_COOLDOWN_MS;
    const logger = opts.logger || console;
    const s = _sessionStats(id);

    // Tripped: refuse without invoking (cooldown expiry re-arms).
    if (s.trippedUntil > Date.now()) {
        return { ok: false, error: 'circuit_open', tripped: true };
    }
    if (s.trippedUntil && s.trippedUntil <= Date.now()) {
        s.trippedUntil = 0;
        s.consecutiveFailures = 0;
    }

    try {
        const value = await fn();
        s.consecutiveFailures = 0;
        return { ok: true, value };
    } catch (err) {
        const st = _recordFailure(id, err);
        try { logger.warn?.(`[CRASH-GUARD] session ${id} failed (${st.consecutiveFailures}/${maxFails}): ${st.lastError}`); } catch {}
        if (st.consecutiveFailures >= maxFails) {
            st.trippedUntil = Date.now() + cooldownMs;
            try { logger.warn?.(`[CRASH-GUARD] session ${id} TRIPPED — breaker open for ${Math.round(cooldownMs / 1000)}s (no handler calls until reset/cooldown)`); } catch {}
            return { ok: false, error: 'circuit_open', tripped: true };
        }
        return { ok: false, error: st.lastError };
    }
}

/**
 * Wrap a socket event handler so Baileys' emitter can never see a
 * throw/rejection from it. Returns the handler's value on success,
 * undefined on failure (the failure is logged + counted, not rethrown).
 */
function guardEventHandler(sessionId, handler, opts = {}) {
    const fn = typeof handler === 'function' ? handler : async () => {};
    return async (...args) => {
        const r = await guardSession(sessionId, () => fn(...args), opts);
        return r.ok ? r.value : undefined;
    };
}

function resetSession(sessionId) {
    _stats.delete(String(sessionId || ''));
}

function resetAll() {
    _stats.clear();
    _recent.length = 0;
}

function getCrashStats() {
    const sessions = {};
    for (const [id, s] of _stats) {
        sessions[id] = {
            failures: s.failures,
            consecutiveFailures: s.consecutiveFailures,
            tripped: s.trippedUntil > Date.now(),
            lastErrorAt: s.lastErrorAt,
            lastError: s.lastError
        };
    }
    return { sessions, recent: _recent.slice() };
}

module.exports = {
    DEFAULT_MAX_CONSECUTIVE_FAILURES,
    DEFAULT_TRIP_COOLDOWN_MS,
    guardSession,
    guardEventHandler,
    getCrashStats,
    resetSession,
    resetAll,
    isTripped
};
