'use strict';
/**
 * Maya Stage 3 Phase B — B9 message dedup.
 *
 * Pure module: no socket, no I/O, no requires. Key is
 * `${tenantId}:${messageId}`; entries live for TTL_MS (5 min) and are
 * removed by a lazy sweep (on every call once the sweep interval has
 * passed, plus whenever the map grows past the sweep threshold).
 *
 * Contract:
 *  - isDuplicate(tenantId, messageId, nowMs?) => true when the same
 *    tenant+message was already seen inside the TTL; false otherwise
 *    (and the pair is recorded).
 *  - A missing/empty tenantId or messageId is NEVER a duplicate
 *    (fail-open: the router must not stop a message it cannot identify).
 *  - getStats() => { size, seen, duplicates, ttlMs } (safe aggregates).
 *
 * SCOPE (B9): this is the router-stage dedup only. The live dispatch
 * is still unwired (the router is not called from main.js yet) and the
 * upsert-level Set dedup stays untouched.
 */

const TTL_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const SWEEP_SIZE_THRESHOLD = 1000;

// key -> firstSeenAtMs
const _seen = new Map();
let _lastSweepMs = 0;
let _seenCount = 0;
let _duplicateCount = 0;

function _key(tenantId, messageId) {
    return `${tenantId}:${messageId}`;
}

function _sweep(nowMs) {
    _lastSweepMs = nowMs;
    for (const [key, at] of _seen) {
        if (nowMs - at >= TTL_MS) _seen.delete(key);
    }
}

/**
 * True when this tenant+message was already seen inside the TTL.
 * Records first-time pairs. nowMs is injectable for tests.
 */
function isDuplicate(tenantId, messageId, nowMs) {
    if (!tenantId || typeof tenantId !== 'string' || !messageId || typeof messageId !== 'string') {
        return false;
    }
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    if (_seen.size >= SWEEP_SIZE_THRESHOLD || now - _lastSweepMs >= SWEEP_INTERVAL_MS) {
        _sweep(now);
    }
    const key = _key(tenantId, messageId);
    const firstSeen = _seen.get(key);
    if (firstSeen !== undefined && now - firstSeen < TTL_MS) {
        _duplicateCount += 1;
        return true;
    }
    _seen.set(key, now);
    _seenCount += 1;
    return false;
}

function getStats() {
    return { size: _seen.size, seen: _seenCount, duplicates: _duplicateCount, ttlMs: TTL_MS };
}

// Test-only: wipe all state.
function _clearAll() {
    _seen.clear();
    _lastSweepMs = 0;
    _seenCount = 0;
    _duplicateCount = 0;
}

module.exports = {
    TTL_MS,
    SWEEP_INTERVAL_MS,
    SWEEP_SIZE_THRESHOLD,
    isDuplicate,
    getStats,
    _clearAll
};
