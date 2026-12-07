'use strict';
/**
 * Maya Stage 3 Phase B — B4 disconnect policy (pure module).
 *
 * classifyDisconnect() is the ONLY place that decides what a socket
 * close means. No socket, no I/O, no requires — trivially testable.
 *
 * Actions:
 *  - 'purge-401'       — loggedOut / 401: terminal, purge session creds.
 *  - 'restart-fast'    — restartRequired / 515: Baileys asks for restart.
 *  - 'restart'         — plain restart (reserved; currently unused — 515
 *                        maps to restart-fast, everything else backoffs).
 *  - 'refresh-version-retry' — 405 (stale WA Web version): clear the
 *                        in-memory WA version cache and reconnect with a
 *                        freshly resolved LIVE version. After
 *                        MAX_VERSION_REFRESH_405S such refreshes the
 *                        405 is treated as persistent => halt-notify
 *                        (haltKind 'version-405').
 *  - 'halt-notify'     — stop reconnecting + notify owner (440-conflict
 *                        threshold reached, max-retries exceeded, or
 *                        persistent 405 after version refreshes).
 *  - 'failed-no-retry' — SCAN_QR_CODE close: do NOT reconnect (a reconnect
 *                        would re-request a code/QR and inflate the count).
 *  - 'retry-backoff'   — everything else: reconnect with backoff.
 *
 * Rules (in order):
 *  1. 401 / loggedOut => purge-401 (the ONLY terminal+purge path).
 *  2. SCAN_QR_CODE close (and not 515) => failed-no-retry. 515 is the
 *     exception: restartRequired is Baileys' explicit restart signal, so
 *     a QR-waiting session that gets 515 still restarts (restart-fast).
 *  3. 515 / restartRequired => restart-fast.
 *  4. 440 / connectionReplaced => halt-notify once conflicts reach
 *     maxConflicts, else retry-backoff.
 *  5. 405 (stale WA Web version) => refresh-version-retry while
 *     consecutive405 < MAX_VERSION_REFRESH_405S, else halt-notify
 *     (haltKind 'version-405'). A 405 while waiting for a QR scan
 *     still hits rule 2 first (failed-no-retry) — that ordering is
 *     unchanged.
 *  6. retries > maxRetries => halt-notify (haltKind 'max-retries').
 *  7. 402 / 406 / 403 / forbidden => retry-backoff — NEVER terminal
 *     (K-1: only 401 is terminal).
 *  8. Anything else (incl. unknown / missing code) => retry-backoff.
 *
 * The full disconnect object is returned in `log` for debugging — the
 * callers log `policy.action + policy.reason`, never the raw error.
 */

const ACTIONS = Object.freeze({
    RESTART: 'restart',
    RESTART_FAST: 'restart-fast',
    HALT_NOTIFY: 'halt-notify',
    FAILED_NO_RETRY: 'failed-no-retry',
    PURGE_401: 'purge-401',
    RETRY_BACKOFF: 'retry-backoff',
    REFRESH_VERSION_RETRY: 'refresh-version-retry'
});

// How many consecutive 405 closes (each already retried with a freshly
// resolved live WA version) are tolerated before the 405 is treated as
// persistent and the socket stops retrying (halt-notify, 'version-405').
const MAX_VERSION_REFRESH_405S = 3;

function _num(code) {
    const n = Number(code);
    return Number.isFinite(n) ? n : null;
}

function classifyDisconnect(input = {}) {
    const statusCode = _num(input.statusCode);
    const state = typeof input.state === 'string' ? input.state : '';
    const connection = typeof input.connection === 'string' ? input.connection : 'close';
    const conflicts = Number.isFinite(Number(input.conflicts)) ? Number(input.conflicts) : 0;
    const maxConflicts = Number.isFinite(Number(input.maxConflicts)) ? Number(input.maxConflicts) : 4;
    const retries = Number.isFinite(Number(input.retries)) ? Number(input.retries) : 0;
    const maxRetries = Number.isFinite(Number(input.maxRetries)) ? Number(input.maxRetries) : 5;
    const consecutive405 = Number.isFinite(Number(input.consecutive405)) ? Number(input.consecutive405) : 0;
    const maxVersionRefresh405s = Number.isFinite(Number(input.maxVersionRefresh405s)) ? Number(input.maxVersionRefresh405s) : MAX_VERSION_REFRESH_405S;

    let action;
    let reason;
    let haltKind = null;

    if (statusCode === 401) {
        action = ACTIONS.PURGE_401;
        reason = 'loggedOut/401 — terminal, purge session';
    } else if (state === 'SCAN_QR_CODE' && connection === 'close' && statusCode !== 515) {
        action = ACTIONS.FAILED_NO_RETRY;
        reason = 'closed while waiting for QR scan — no reconnect (code/QR count protection)';
    } else if (statusCode === 515) {
        action = ACTIONS.RESTART_FAST;
        reason = 'restartRequired/515 — Baileys asks for a fast restart';
    } else if (statusCode === 440) {
        if (conflicts >= maxConflicts) {
            action = ACTIONS.HALT_NOTIFY;
            haltKind = 'conflict';
            reason = `440 conflict ${conflicts}x >= max ${maxConflicts} — halt + notify owner`;
        } else {
            action = ACTIONS.RETRY_BACKOFF;
            reason = `440 conflict ${conflicts}x/${maxConflicts} — backoff retry`;
        }
    } else if (statusCode === 405) {
        // Stale WA Web version: the caller clears the in-memory version
        // cache and reconnects with a freshly resolved live version.
        // After MAX_VERSION_REFRESH_405S consecutive fresh-version 405s
        // the version is NOT the problem any more — stop and escalate.
        if (consecutive405 >= maxVersionRefresh405s) {
            action = ACTIONS.HALT_NOTIFY;
            haltKind = 'version-405';
            reason = `405 persisted after ${consecutive405} fresh-version refresh(es) — halt + notify owner`;
        } else {
            action = ACTIONS.REFRESH_VERSION_RETRY;
            reason = `405 stale WA version (${consecutive405}/${maxVersionRefresh405s} refreshes) — clear version cache + reconnect`;
        }
    } else if (retries > maxRetries) {
        action = ACTIONS.HALT_NOTIFY;
        haltKind = 'max-retries';
        reason = `retries ${retries} > max ${maxRetries} — halt + notify owner`;
    } else if (statusCode === 402 || statusCode === 406 || statusCode === 403) {
        action = ACTIONS.RETRY_BACKOFF;
        reason = `${statusCode} is never terminal (K-1) — backoff retry`;
    } else {
        action = ACTIONS.RETRY_BACKOFF;
        reason = statusCode == null ? 'close with unknown code — backoff retry' : `code ${statusCode} — backoff retry`;
    }

    return {
        action,
        reason,
        haltKind,
        log: { statusCode, state, connection, conflicts, maxConflicts, retries, maxRetries, consecutive405, maxVersionRefresh405s, action, reason }
    };
}

module.exports = { ACTIONS, MAX_VERSION_REFRESH_405S, classifyDisconnect };
