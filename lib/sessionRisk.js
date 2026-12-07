'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-4 session risk score (SHADOW ONLY).
 *
 * Risk score 0–100 per session, from disconnect/error signals in a
 * rolling window. Weights (per event, 24h window):
 *   401: +25 | Bad MAC: +20 | 428: +10 | 440: +15 | 515: +5 |
 *   CAPPED: +30 | timelock: +20 | flap (each open in the last hour): +6
 *   (capped at +30)
 *
 * SHADOW MODE (approved rule, Prime 2026-11-30 00:28 — supersedes the
 * plan's longer shadow window): the module only LOGS + NOTICES for the first
 * SHADOW_DAYS (default 7, range 5–7). Auto Safe Mode is OFF and can
 * only be enabled by Prime's toggle AFTER the shadow period ends —
 * evaluate() returns shouldSafeMode:false unless BOTH conditions hold
 * (shadow over AND autoSafeMode:true). No longer shadow window is
 * referenced anywhere in this module on purpose.
 *
 * Behaviour:
 *  - resetOnOpen(sessionId): clears the event score on a clean open
 *    (a fresh session starts at 0) but KEEPS the open counter, so
 *    reconnect flapping still scores.
 *  - evaluate(sessionId, { safeMode, alert, autoSafeMode, now }):
 *      { score, level: 'ok'|'alert'|'safe-mode', shouldAlert,
 *        shouldSafeMode, inShadow }.
 *    level 'alert' at score >= alert, 'safe-mode' at score >= safeMode.
 *    shouldAlert fires ONCE per crossing (deduped until the score
 *    drops below the threshold again). shouldSafeMode is false in
 *    shadow or when the toggle is off — Safe Mode NEVER engages by
 *    itself in this phase.
 *  - recordEvent(sessionId, kind): kinds '401'|'440'|'515'|'428'|
 *    'bad-mac'|'capped'|'timelock'. Unknown kinds are ignored.
 *  - recordOpen(sessionId, now): flap counter input (called by
 *    resetOnOpen).
 *
 * Pure in-memory module: no socket, no I/O, no requires. Callers feed
 * it from the close handlers (sessionManager.js / index.js) and reset
 * it on open.
 */

const WEIGHTS = Object.freeze({
    '401': 25,
    'bad-mac': 20,
    '428': 10,
    '440': 15,
    '515': 5,
    capped: 30,
    timelock: 20
});

const EVENT_WINDOW_MS = 24 * 60 * 60 * 1000; // 24h
const FLAP_WINDOW_MS = 60 * 60 * 1000; // 1h
const FLAP_PER_OPEN = 6;
const FLAP_MAX = 30;
const DEFAULT_SAFE_MODE = 70;
const DEFAULT_ALERT = 85;
const SHADOW_DAYS_DEFAULT = 7;
const SHADOW_DAYS_MIN = 5;
const SHADOW_DAYS_MAX = 7;

const _sessions = new Map(); // sessionId -> { events: [{kind, at}], opens: [at], firstSeenAt, alerted }

function _state(sessionId, now) {
    let st = _sessions.get(sessionId);
    if (!st) {
        st = { events: [], opens: [], firstSeenAt: now, alerted: false };
        _sessions.set(sessionId, st);
    }
    return st;
}

function _prune(st, now) {
    st.events = st.events.filter((e) => now - e.at < EVENT_WINDOW_MS);
    st.opens = st.opens.filter((at) => now - at < FLAP_WINDOW_MS);
}

function recordEvent(sessionId, kind, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return false;
    if (!Object.prototype.hasOwnProperty.call(WEIGHTS, kind)) return false;
    const t = Number(now);
    const st = _state(sessionId, t);
    _prune(st, t);
    st.events.push({ kind, at: t });
    return true;
}

function recordOpen(sessionId, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return false;
    const t = Number(now);
    const st = _state(sessionId, t);
    _prune(st, t);
    st.opens.push(t);
    return true;
}

/**
 * Clean open: event score resets (fresh session starts at 0) but the
 * open is recorded for flap detection. Returns the post-reset score.
 */
function resetOnOpen(sessionId, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return 0;
    const t = Number(now);
    const st = _state(sessionId, t);
    st.events = [];
    st.alerted = false;
    recordOpen(sessionId, t);
    return getScore(sessionId, t);
}

function getScore(sessionId, now = Date.now()) {
    const st = _sessions.get(sessionId);
    if (!st) return 0;
    const t = Number(now);
    _prune(st, t);
    let score = 0;
    for (const e of st.events) score += WEIGHTS[e.kind] || 0;
    score += Math.min(FLAP_MAX, st.opens.length * FLAP_PER_OPEN);
    return Math.max(0, Math.min(100, score));
}

function inShadow(sessionId, now = Date.now(), shadowDays = SHADOW_DAYS_DEFAULT) {
    const st = _sessions.get(sessionId);
    if (!st) return true; // never seen: shadow (no data yet)
    const days = Math.max(SHADOW_DAYS_MIN, Math.min(SHADOW_DAYS_MAX, Number(shadowDays) || SHADOW_DAYS_DEFAULT));
    return Number(now) < st.firstSeenAt + days * 24 * 60 * 60 * 1000;
}

function evaluate(sessionId, opts = {}) {
    const now = Number(opts.now ?? Date.now());
    const safeMode = Number(opts.safeMode ?? DEFAULT_SAFE_MODE);
    const alert = Number(opts.alert ?? DEFAULT_ALERT);
    const shadowDays = Number(opts.shadowDays ?? SHADOW_DAYS_DEFAULT);
    const autoSafeMode = opts.autoSafeMode === true;
    const score = getScore(sessionId, now);
    const shadow = inShadow(sessionId, now, shadowDays);
    const level = score >= safeMode ? 'safe-mode' : (score >= alert ? 'alert' : 'ok');
    // Alert dedup: fire once per crossing; re-arms when the score drops
    // back below the alert threshold.
    const st = _sessions.get(sessionId);
    let shouldAlert = false;
    if (st) {
        if (score >= alert && !st.alerted) {
            st.alerted = true;
            shouldAlert = true;
        } else if (score < alert) {
            st.alerted = false;
        }
    }
    // Auto Safe Mode engages ONLY after the shadow period AND only when
    // Prime's toggle is on. Shadow-only phase: always false.
    const shouldSafeMode = !shadow && autoSafeMode && score >= safeMode;
    return { sessionId, score, level, shouldAlert, shouldSafeMode, inShadow: shadow };
}

function getStats(sessionId, now = Date.now()) {
    const st = _sessions.get(sessionId);
    if (!st) return { sessionId, score: 0, events: 0, opensLastHour: 0, firstSeenAt: 0, inShadow: true };
    _prune(st, Number(now));
    return {
        sessionId,
        score: getScore(sessionId, now),
        events: st.events.length,
        opensLastHour: st.opens.length,
        firstSeenAt: st.firstSeenAt,
        inShadow: inShadow(sessionId, now)
    };
}

// Test-only: wipe all risk state (tests run in one process).
function _clearAll() {
    _sessions.clear();
}

module.exports = {
    WEIGHTS,
    EVENT_WINDOW_MS,
    FLAP_WINDOW_MS,
    DEFAULT_SAFE_MODE,
    DEFAULT_ALERT,
    SHADOW_DAYS_DEFAULT,
    SHADOW_DAYS_MIN,
    SHADOW_DAYS_MAX,
    recordEvent,
    recordOpen,
    resetOnOpen,
    getScore,
    inShadow,
    evaluate,
    getStats,
    _clearAll
};
