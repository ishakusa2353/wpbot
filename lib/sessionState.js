'use strict';
/**
 * Maya Stage 3 Phase B — B1 session state machine.
 *
 * Single observation/gate layer for session lifecycle state. Pure module:
 * no socket, no I/O, no requires — safe to load from tests and from
 * sessionManager / index.js / main.js alike.
 *
 * States (Blueprint §8.1):
 *   STOPPED, STARTING, SCAN_QR_CODE, PASSKEY_REQUIRED,
 *   PASSKEY_CONFIRMATION_REQUIRED, WORKING, FAILED
 *
 * Mapping (Baileys connection -> state):
 *   open            -> WORKING
 *   close           -> FAILED (or STOPPED when shutting down / paused)
 *   qr field set    -> SCAN_QR_CODE
 *   connecting (no qr) -> STARTING
 *
 * Contract (§3.4):
 *  - setSessionState(tenantId, state, data?) is the ONLY mutation path.
 *  - data omitted => previous restriction data (timelock/capping) is
 *    CARRIED OVER, never lost; data given => shallow-merged over it.
 *  - Same state + same (merged) data twice in a row => no change, no emit
 *    ({ changed: false }).
 *  - Last 3 status points kept in history (with timestamps).
 *  - startingStreak counts consecutive entries into STARTING (B6 uses it
 *    for STARTING-stuck detection); any other state resets it to 0.
 *  - B6 — startingObservations counts consecutive STARTING *observations*
 *    (each 'connecting' update / boot attempt while STARTING); the time
 *    threshold uses startingSinceMs. Both reset when the session leaves
 *    STARTING (new episode). stuckNotifiedAt throttles the owner notice to
 *    once per stuck episode.
 *  - The legacy record.status strings ('pairing'/'connecting'/'open'/
 *    'closed'/'paused') stay untouched in sessionManager (PB-3) — this
 *    module sits BESIDE them, it does not replace them.
 */

const STATES = Object.freeze({
    STOPPED: 'STOPPED',
    STARTING: 'STARTING',
    SCAN_QR_CODE: 'SCAN_QR_CODE',
    PASSKEY_REQUIRED: 'PASSKEY_REQUIRED',
    PASSKEY_CONFIRMATION_REQUIRED: 'PASSKEY_CONFIRMATION_REQUIRED',
    WORKING: 'WORKING',
    FAILED: 'FAILED'
});

// Legacy record.status -> state (for getSessionsSnapshot().status).
const STATE_TO_LEGACY = Object.freeze({
    STOPPED: 'closed',
    STARTING: 'connecting',
    SCAN_QR_CODE: 'pairing',
    PASSKEY_REQUIRED: 'pairing',
    PASSKEY_CONFIRMATION_REQUIRED: 'pairing',
    WORKING: 'open',
    FAILED: 'closed'
});

const HISTORY_MAX = 3;

// tenantId -> { state, data, at, history: [{ state, at }], startingStreak,
//   startingSinceMs, startingObservations, stuckNotifiedAt }
const _store = new Map();

function isValidState(state) {
    return typeof state === 'string' && Object.values(STATES).includes(state);
}

function _sameData(a, b) {
    return JSON.stringify(a || {}) === JSON.stringify(b || {});
}

function _cloneData(data) {
    return data ? { ...data } : {};
}

function setSessionState(tenantId, state, data) {
    if (!tenantId || typeof tenantId !== 'string') {
        throw new Error('setSessionState: tenantId must be a non-empty string');
    }
    if (!isValidState(state)) {
        throw new Error(`setSessionState: unknown state "${state}"`);
    }
    const now = Date.now();
    const prev = _store.get(tenantId);
    // Restriction carry-over: data given => merge over previous data;
    // data omitted => keep previous data as-is.
    const mergedData = data === undefined ? _cloneData(prev?.data) : { ..._cloneData(prev?.data), ..._cloneData(data) };
    if (prev && prev.state === state && _sameData(prev.data, mergedData)) {
        return { changed: false, state, data: _cloneData(prev.data) };
    }
    const history = [...(prev?.history || [])];
    history.push({ state, at: now });
    while (history.length > HISTORY_MAX) history.shift();
    const enteringStarting = state === STATES.STARTING;
    // B6 — observations/notified belong to one STARTING episode: a fresh
    // entry (previous state was NOT STARTING) resets both; staying in
    // STARTING keeps them (setSessionState dedups identical repeats, so
    // re-entries with new data keep the running count).
    const stayingStarting = enteringStarting && prev?.state === STATES.STARTING;
    const next = {
        state,
        data: mergedData,
        at: now,
        history,
        startingStreak: enteringStarting ? (prev?.startingStreak || 0) + 1 : 0,
        startingSinceMs: enteringStarting ? (prev?.startingSinceMs || now) : 0,
        startingObservations: stayingStarting ? (prev?.startingObservations || 0) : 0,
        stuckNotifiedAt: stayingStarting ? (prev?.stuckNotifiedAt || 0) : 0
    };
    _store.set(tenantId, next);
    return { changed: true, prevState: prev?.state || null, state, data: _cloneData(mergedData) };
}

function getSessionState(tenantId) {
    const rec = _store.get(tenantId);
    if (!rec) {
        return { state: STATES.STOPPED, data: {}, at: 0, history: [], startingStreak: 0, startingSinceMs: 0, startingObservations: 0, stuckNotifiedAt: 0 };
    }
    return {
        state: rec.state,
        data: _cloneData(rec.data),
        at: rec.at,
        history: rec.history.map((h) => ({ ...h })),
        startingStreak: rec.startingStreak,
        startingSinceMs: rec.startingSinceMs,
        startingObservations: rec.startingObservations || 0,
        stuckNotifiedAt: rec.stuckNotifiedAt || 0
    };
}

/**
 * B6 — count one STARTING observation (a 'connecting' update / boot
 * attempt while the state is STARTING). Only counts while STARTING:
 * observations after WORKING/FAILED belong to another episode and are
 * ignored. Returns { counted, observations, sinceMs }.
 */
function noteStartingObservation(tenantId, nowMs) {
    const rec = _store.get(tenantId);
    if (!rec || rec.state !== STATES.STARTING) {
        return { counted: false, observations: 0, sinceMs: 0 };
    }
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    rec.startingObservations = (rec.startingObservations || 0) + 1;
    if (!rec.startingSinceMs) rec.startingSinceMs = now;
    return { counted: true, observations: rec.startingObservations, sinceMs: rec.startingSinceMs };
}

/**
 * B6 — STARTING-stuck threshold check. Pure read (never mutates):
 *   stuck when observations >= thresholdCount OR the session has been
 *   in STARTING for >= thresholdMs. action is 'fail' only when
 *   autoFail is true — the DEFAULT (autoFail=false) is 'notice' only:
 *   log + owner notice, never auto-FAILED (Q2).
 * Returns { stuck, reason ('count'|'time'|null), observations,
 *   elapsedMs, alreadyNotified, action ('notice'|'fail'|'none') }.
 */
function checkStartingStuck(tenantId, opts) {
    const o = opts || {};
    const thresholdCount = Number.isFinite(o.thresholdCount) ? o.thresholdCount : 10;
    const thresholdMs = Number.isFinite(o.thresholdMs) ? o.thresholdMs : 300000;
    const autoFail = o.autoFail === true;
    const now = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const rec = _store.get(tenantId);
    const base = { stuck: false, reason: null, observations: rec?.startingObservations || 0, elapsedMs: rec?.startingSinceMs ? now - rec.startingSinceMs : 0, alreadyNotified: Boolean(rec?.stuckNotifiedAt), action: 'none' };
    if (!rec || rec.state !== STATES.STARTING) return base;
    const byCount = base.observations >= thresholdCount;
    const byTime = base.elapsedMs >= thresholdMs;
    if (!byCount && !byTime) return base;
    return { ...base, stuck: true, reason: byCount ? 'count' : 'time', action: autoFail ? 'fail' : 'notice' };
}

/** B6 — mark the stuck notice as sent (once per episode). */
function markStartingStuckNotified(tenantId, nowMs) {
    const rec = _store.get(tenantId);
    if (!rec) return false;
    rec.stuckNotifiedAt = Number.isFinite(nowMs) ? nowMs : Date.now();
    return true;
}

function getStartingStreak(tenantId) {
    return _store.get(tenantId)?.startingStreak || 0;
}

function resetSessionState(tenantId) {
    _store.delete(tenantId);
}

/**
 * Snapshot for .dash / /health / .bots-hub (Q11).
 * extras: optional map tenantId -> { status, uptimeMs, retries, conflicts }
 * (live record fields owned by sessionManager — merged here, never stored).
 */
function getSessionsSnapshot(extras) {
    const out = [];
    for (const [tenantId, rec] of _store.entries()) {
        const ex = (extras && (extras.get ? extras.get(tenantId) : extras[tenantId])) || {};
        out.push({
            tenantId,
            state: rec.state,
            status: ex.status || STATE_TO_LEGACY[rec.state] || 'closed',
            at: rec.at,
            uptimeMs: Number.isFinite(ex.uptimeMs) ? ex.uptimeMs : 0,
            retries: Number.isFinite(ex.retries) ? ex.retries : 0,
            conflicts: Number.isFinite(ex.conflicts) ? ex.conflicts : 0,
            history: rec.history.map((h) => ({ ...h }))
        });
    }
    out.sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0));
    return out;
}

// Test-only: wipe the whole store (tests run in one process).
function _clearAll() {
    _store.clear();
}

module.exports = {
    STATES,
    STATE_TO_LEGACY,
    HISTORY_MAX,
    isValidState,
    setSessionState,
    getSessionState,
    getStartingStreak,
    noteStartingObservation,
    checkStartingStuck,
    markStartingStuckNotified,
    resetSessionState,
    getSessionsSnapshot,
    _clearAll
};
