'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-6 tenant-scoped message store +
 * single-flight socket lock.
 *
 * MESSAGE STORE: a ring-buffer getMessage store for decryption
 * retries, keyed by tenantId + messageId so two tenants can hold the
 * same message id without colliding. It sits BESIDE the shared
 * lightweight_store (which stays the fallback): getMessage checks
 * this store first, then the shared store. Capacity is profile-based
 * (LITE 200 / STANDARD 500 / ULTRA 1500); the oldest entry is evicted
 * first (FIFO). In-memory only — a restart clearing it is acceptable
 * (decryption retries then fall back to the shared store).
 *
 * SOCKET LOCK: single-flight start/restart per session, built ON
 * Phase B B5's lib/sessionLock.withTenantLock (same serialization
 * semantics — a concurrent start for the SAME session waits its turn
 * instead of opening a second socket; different sessions run in
 * parallel). withSocketLock() is the named entry point so call sites
 * say what they mean; if sessionLock cannot load it runs the fn
 * directly (fail-open, documented).
 *
 * Functions (store):
 *  - capacityForProfile(profile): 200 / 500 / 1500 (default 500).
 *  - put(tenantId, messageId, message, opts): false on bad key.
 *  - get(tenantId, messageId): full stored message or undefined.
 *  - getMessage(tenantId, key): Baileys-shaped — returns the stored
 *      message's `.message` (or undefined), like the existing call sites.
 *  - has / size / clear / _clearAll.
 *
 * Functions (lock):
 *  - withSocketLock(sessionId, fn, opts): serialized per session.
 *  - isSocketLocked(sessionId): boolean.
 */

const sessionLock = (() => {
    try { return require('./sessionLock'); } catch { return null; }
})();

const PROFILE_CAPACITY = Object.freeze({
    lite: 200,
    standard: 500,
    ultra: 1500
});
const DEFAULT_CAPACITY = 500;

function capacityForProfile(profile) {
    const p = String(profile || '').trim().toLowerCase();
    return PROFILE_CAPACITY[p] || DEFAULT_CAPACITY;
}

// tenantId -> { cap, order: [messageId...], map: Map(messageId -> message) }
const _stores = new Map();

function _storeFor(tenantId, opts) {
    let st = _stores.get(tenantId);
    if (!st) {
        const cap = Number(opts?.capacity) > 0
            ? Math.floor(Number(opts.capacity))
            : capacityForProfile(opts?.profile);
        st = { cap, order: [], map: new Map() };
        _stores.set(tenantId, st);
    }
    return st;
}

function put(tenantId, messageId, message, opts = {}) {
    if (!tenantId || typeof tenantId !== 'string') return false;
    if (!messageId || typeof messageId !== 'string') return false;
    if (!message || typeof message !== 'object') return false;
    const st = _storeFor(tenantId, opts);
    if (!st.map.has(messageId)) {
        st.order.push(messageId);
        while (st.order.length > st.cap) {
            const oldest = st.order.shift();
            st.map.delete(oldest);
        }
    }
    st.map.set(messageId, message);
    return true;
}

function get(tenantId, messageId) {
    if (!tenantId || typeof tenantId !== 'string') return undefined;
    if (!messageId || typeof messageId !== 'string') return undefined;
    return _stores.get(tenantId)?.map.get(messageId);
}

async function getMessage(tenantId, key) {
    const id = key?.id;
    if (!id || typeof id !== 'string') return undefined;
    const stored = get(tenantId, id);
    return stored?.message || undefined;
}

function has(tenantId, messageId) {
    return get(tenantId, messageId) !== undefined;
}

function size(tenantId) {
    return _stores.get(tenantId)?.map.size || 0;
}

function clear(tenantId) {
    return _stores.delete(tenantId);
}

async function withSocketLock(sessionId, fn, opts = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
        throw new Error('withSocketLock: sessionId must be a non-empty string');
    }
    if (typeof fn !== 'function') {
        throw new Error('withSocketLock: fn must be a function');
    }
    if (sessionLock?.withTenantLock) {
        return sessionLock.withTenantLock(sessionId, fn, opts);
    }
    // Fail-open fallback (sessionLock absent): run directly.
    return fn();
}

function isSocketLocked(sessionId) {
    if (sessionLock?.isLocked) return sessionLock.isLocked(sessionId);
    return false;
}

// Test-only: wipe all store + lock state (tests run in one process).
function _clearAll() {
    _stores.clear();
    try { sessionLock?._clearAll?.(); } catch {}
}

module.exports = {
    PROFILE_CAPACITY,
    DEFAULT_CAPACITY,
    capacityForProfile,
    put,
    get,
    getMessage,
    has,
    size,
    clear,
    withSocketLock,
    isSocketLocked,
    _clearAll
};
