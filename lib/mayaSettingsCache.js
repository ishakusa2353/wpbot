// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — Per-Tenant Settings Cache (Stage 3 Phase A, A6)
// lib/mayaSettingsCache.js — plan §3.4 contract (N-7) + §5 K-3 scope split.
//
//   get(tenantId, scope, key, loaderFn, options?) -> Promise<value>
//     scope: 'ui' | 'security'. TTL 5 min (settings.maya.cache.settingsTtlMs),
//     in-flight dedupe (concurrent calls for the same key run ONE loader),
//     300ms timeout-race (settings.maya.cache.timeoutRaceMs):
//       - loader wins  -> value is cached (TTL) and returned.
//       - timeout wins -> scope 'ui' returns options.defaultValue (the tenant
//         default the caller passes); scope 'security' THROWS (fail-closed —
//         no default, ever). A late loader result is never cached.
//       - loader throws -> the error propagates (nothing cached).
//     options (all optional): { defaultValue, ttlMs, timeoutMs } — the last
//     two exist so tests can use short TTL/timeout instead of waiting 5 min.
//   invalidate(tenantId, scope?) — drop cached + in-flight entries; scope
//     omitted => all scopes of that tenant. Called on every write.
//   resetForTests() — clear all cache + in-flight state.
//
// Scope rule (K-3) is the whole point: 'ui' may fall back to a default,
// 'security' must NEVER silently fall back — a timeout there is an error the
// caller must handle. No live caller in Phase A except tenantStateStore's
// group-settings read-through (scope 'ui' — Q3 defaults are the tenant
// default there; Phase C antilink can ask for 'security' if it wants
// fail-closed instead).
//
// Dependencies: NONE except an optional safe read of ../settings for the
// TTL/timeout numbers (hardcoded defaults apply when settings is absent).
// No Maya module requires — no load-order cycles.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 300;

const SCOPES = Object.freeze(['ui', 'security']);

function safeReadSettingsCache() {
    try {
        const settings = require('../settings');
        const block = settings && settings.maya && settings.maya.cache;
        return (block && typeof block === 'object') ? block : null;
    } catch {
        return null;
    }
}

function resolveTtlMs(options) {
    const override = Number(options && options.ttlMs);
    if (Number.isFinite(override) && override > 0) return override;
    const fromSettings = Number(safeReadSettingsCache()?.settingsTtlMs);
    if (Number.isFinite(fromSettings) && fromSettings > 0) return fromSettings;
    return DEFAULT_TTL_MS;
}

function resolveTimeoutMs(options) {
    const override = Number(options && options.timeoutMs);
    if (Number.isFinite(override) && override > 0) return override;
    const fromSettings = Number(safeReadSettingsCache()?.timeoutRaceMs);
    if (Number.isFinite(fromSettings) && fromSettings > 0) return fromSettings;
    return DEFAULT_TIMEOUT_MS;
}

function cacheKey(tenantId, scope, key) {
    return tenantId + '\0' + scope + '\0' + key;
}

// key -> { tenantId, scope, key, value, expiresAt }
const _entries = new Map();
// key -> { promise, token, tenantId, scope } (token guards against stale late caching)
const _inflight = new Map();

function timeoutError() {
    const err = new Error('[mayaSettingsCache] settings loader timed out');
    err._settingsCacheTimeout = true;
    return err;
}

function raceWithTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(timeoutError()), ms);
        if (typeof timer.unref === 'function') timer.unref();
        Promise.resolve(promise).then(
            (value) => { clearTimeout(timer); resolve(value); },
            (err) => { clearTimeout(timer); reject(err); }
        );
    });
}

function validateGetArgs(tenantId, scope, key, loaderFn) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
        throw new Error('[mayaSettingsCache] tenantId is required (non-empty string)');
    }
    if (!SCOPES.includes(scope)) {
        throw new Error(`[mayaSettingsCache] invalid scope: ${JSON.stringify(scope)} (expected 'ui' | 'security')`);
    }
    if (typeof key !== 'string' || key.length === 0 || key.includes('\0')) {
        throw new Error('[mayaSettingsCache] key is required (non-empty string, no NUL)');
    }
    if (typeof loaderFn !== 'function') {
        throw new Error('[mayaSettingsCache] loaderFn must be a function');
    }
}

function get(tenantId, scope, key, loaderFn, options = {}) {
    // Plain function (not async): concurrent callers get literally the SAME
    // in-flight promise object, and validation failures are rejected
    // promises (never a synchronous throw).
    try {
        validateGetArgs(tenantId, scope, key, loaderFn);
    } catch (err) {
        return Promise.reject(err);
    }
    const opts = (options && typeof options === 'object') ? options : {};
    const ttlMs = resolveTtlMs(opts);
    const timeoutMs = resolveTimeoutMs(opts);
    const k = cacheKey(tenantId, scope, key);
    const now = Date.now();
    const hit = _entries.get(k);
    if (hit) {
        if (hit.expiresAt > now) return Promise.resolve(hit.value);
        _entries.delete(k);
    }
    const pending = _inflight.get(k);
    if (pending) return pending.promise;
    const token = {};
    const promise = (async () => {
        try {
            // Loader call is deferred one microtask (Promise.resolve().then):
            // a synchronously-throwing loader must NOT settle this IIFE
            // before _inflight.set runs below — otherwise the rejected
            // promise stays in _inflight forever and the next get() would
            // return the stale rejection instead of retrying.
            const value = await raceWithTimeout(Promise.resolve().then(loaderFn), timeoutMs);
            _entries.set(k, { tenantId, scope, key, value, expiresAt: Date.now() + ttlMs });
            return value;
        } catch (err) {
            if (err && err._settingsCacheTimeout) {
                if (scope === 'security') {
                    throw new Error('[mayaSettingsCache] settings load timed out (fail-closed, security scope)');
                }
                return opts.defaultValue;
            }
            throw err;
        } finally {
            const current = _inflight.get(k);
            if (current && current.token === token) _inflight.delete(k);
        }
    })();
    _inflight.set(k, { promise, token, tenantId, scope });
    return promise;
}

// Drop cached + in-flight entries for a tenant (and one scope when given).
// Always safe to call — never throws.
function invalidate(tenantId, scope) {
    try {
        if (typeof tenantId !== 'string' || tenantId.length === 0) return false;
        for (const [k, entry] of [..._entries.entries()]) {
            if (entry.tenantId === tenantId && (scope === undefined || entry.scope === scope)) {
                _entries.delete(k);
            }
        }
        for (const [k, entry] of [..._inflight.entries()]) {
            if (entry.tenantId === tenantId && (scope === undefined || entry.scope === scope)) {
                _inflight.delete(k);
            }
        }
        return true;
    } catch {
        return false;
    }
}

// Tests only: clear all cache + in-flight state.
function resetForTests() {
    _entries.clear();
    _inflight.clear();
    return true;
}

// Tests only: how many entries are cached right now (assertions, not logic).
function _cachedCountForTests() {
    return _entries.size;
}

module.exports = {
    DEFAULT_TTL_MS,
    DEFAULT_TIMEOUT_MS,
    SCOPES,
    get,
    invalidate,
    resetForTests,
    _cachedCountForTests
};
