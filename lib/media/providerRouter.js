'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — media provider router (v5.5-A §2).
 *
 * Replaces the bare `cooldowns` Map in lib/mediaResolve.js with three
 * things the v5.0 §2 chain was missing:
 *
 *   1. Rolling health scores — per-provider success rate + latency
 *      EMA. Scores are recorded on every attempt, exposed via
 *      healthSnapshot(), and used as the tiebreak when picking the
 *      half-open probe. They are deliberately NOT appended to the
 *      [MEDIA] attempt line — tests/play-railway-pipeline.test.js
 *      pins that line's exact shape. The Wave/Tail CHAIN ORDER is
 *      unchanged on purpose (Wave = concurrent first-success-wins,
 *      Tail = sequential with per-provider slots — reordering would
 *      break the 90s budget math and the existing pins).
 *   2. Half-open probe — when EVERY provider is cooling down AND the
 *      soonest-expiring cooldown is in its last 60s (never before
 *      half of it has passed), that provider gets ONE probe attempt
 *      instead of the user waiting out the full cooldown with zero
 *      attempts. A fresh cooldown still fails fast with zero attempts
 *      (the v5.0 §2 all-cooling contract, pinned by V5/8.1) — the
 *      probe is recovery near expiry, not a retry seconds after a
 *      429. The probe pick is the smallest-remaining cooldown,
 *      health score on ties.
 *   3. In-flight dedup — two identical concurrent resolves share
 *      ONE provider run (key = the resolve cache key: videoId +
 *      query). The entry is deleted on settle, so sequential calls
 *      are unaffected; the result itself is NOT cached here (that is
 *      the 10-min resolveCache in mediaResolve, opt-in).
 *
 * Cooldown durations are the v5.0 §2 failure-kind rules, unchanged:
 * timeout 60s, SSL 2m, hard (429/403/quota/402/DNS) 15m, 404 → 3m
 * fail, everything else 3m. Binary-broken (yt-dlp host) errors never
 * cool down — the caller checks that BEFORE recordFailure (as
 * mediaResolve.markFailed always did).
 *
 * Pure state + one require (mediaProviders.classifyError). No sends,
 * no secrets, no network.
 */

const mediaProviders = (() => {
    try { return require('../mediaProviders'); } catch { return null; }
})();

const TIMEOUT_COOLDOWN_MS = 60 * 1000;
const SSL_COOLDOWN_MS = 2 * 60 * 1000;
const LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
const FAIL_COOLDOWN_MS = 3 * 60 * 1000;

// Half-open probe window: a probe is only offered in the LAST 60s
// of a cooldown, and never before half of it has passed (see
// halfOpenCandidate — a provider that failed seconds ago is not
// plausibly recovered).
const HALF_OPEN_PROBE_WINDOW_MS = 60 * 1000;

// Health score: no history → 50 (neutral). Otherwise
//   score = clamp(rate * 80 + 20 - latencyPenalty, 0, 100)
// 100% success + fast → ~100; 0% success → ~20 (never 0 — a dead
// provider can still recover and the half-open probe needs a rank).
// Latency penalty: 0 below 1s EMA, up to -20 at 5s+ EMA.
const LATENCY_FREE_MS = 1000;
const LATENCY_FULL_MS = 5000;
const LATENCY_MAX_PENALTY = 20;

function cooldownMsFor(err) {
    const msg = String(err?.message || '').toLowerCase();
    const isSsl = /ssl|eproto/.test(msg);
    const isHard = /429|limit|quota|402|enotfound|403/.test(msg);
    let isTimeout = false;
    try { isTimeout = mediaProviders?.classifyError?.(err)?.kind === 'timeout'; } catch {}
    // ETIMEDOUT is a timeout too (mediaProviders.classifyError misses
    // it — 'etimedout' contains neither 'timeout' nor 'etimeout').
    if (!isTimeout) isTimeout = /timeout|timed ?out|etimeout|etimedout|econnaborted/.test(msg);
    if (isSsl) return SSL_COOLDOWN_MS;
    if (isHard) return LIMIT_COOLDOWN_MS;
    if (isTimeout) return TIMEOUT_COOLDOWN_MS;
    return FAIL_COOLDOWN_MS;
}

function newProviderState() {
    return {
        successes: 0,
        failures: 0,
        latencyEmaMs: 0,
        lastSuccessAt: 0,
        lastFailAt: 0,
        cooldownUntil: 0,
        cooldownMs: 0,
        cooldownStartedAt: 0,
        cooldownReason: '',
    };
}

class ProviderRouter {
    constructor() {
        this.providers = new Map(); // name -> state
        this.inFlight = new Map(); // dedup key -> Promise
    }

    _state(name) {
        const key = String(name || '');
        let s = this.providers.get(key);
        if (!s) {
            s = newProviderState();
            this.providers.set(key, s);
        }
        return s;
    }

    recordSuccess(name, ms) {
        const s = this._state(name);
        s.successes += 1;
        s.lastSuccessAt = Date.now();
        const latency = Number(ms);
        if (Number.isFinite(latency) && latency >= 0) {
            s.latencyEmaMs = s.latencyEmaMs > 0
                ? Math.round(s.latencyEmaMs * 0.7 + latency * 0.3)
                : Math.round(latency);
        }
        // A success clears the cooldown (was: markHealthy).
        s.cooldownUntil = 0;
        s.cooldownMs = 0;
        s.cooldownStartedAt = 0;
        s.cooldownReason = '';
        return this.healthScore(name);
    }

    recordFailure(name, err) {
        const s = this._state(name);
        s.failures += 1;
        s.lastFailAt = Date.now();
        const waitMs = cooldownMsFor(err);
        s.cooldownUntil = Date.now() + waitMs;
        s.cooldownMs = waitMs;
        s.cooldownStartedAt = Date.now();
        s.cooldownReason = String(err?.message || '').slice(0, 60);
        return waitMs;
    }

    isCooling(name) {
        const s = this.providers.get(String(name || ''));
        if (!s || !s.cooldownUntil) return false;
        if (Date.now() >= s.cooldownUntil) {
            s.cooldownUntil = 0;
            s.cooldownMs = 0;
            s.cooldownStartedAt = 0;
            s.cooldownReason = '';
            return false;
        }
        return true;
    }

    cooldownRemainingMs(name) {
        if (!this.isCooling(name)) return 0;
        return Math.max(0, this.providers.get(String(name)).cooldownUntil - Date.now());
    }

    /** Test/compat hook: cooldown end (ms epoch) or 0. */
    _cooldownUntil(name) {
        if (!this.isCooling(name)) return 0;
        return this.providers.get(String(name)).cooldownUntil;
    }

    healthScore(name) {
        const s = this.providers.get(String(name || ''));
        if (!s) return 50;
        const total = s.successes + s.failures;
        if (!total) return 50;
        const rate = s.successes / total;
        const over = Math.max(0, s.latencyEmaMs - LATENCY_FREE_MS);
        const penalty = Math.min(
            LATENCY_MAX_PENALTY,
            (over / Math.max(1, LATENCY_FULL_MS - LATENCY_FREE_MS)) * LATENCY_MAX_PENALTY
        );
        return Math.max(0, Math.min(100, Math.round(rate * 80 + 20 - penalty)));
    }

    /** Snapshot of one provider's health (for logs / .doctor later). */
    healthSnapshot(name) {
        const s = this.providers.get(String(name || ''));
        if (!s) return { name: String(name || ''), score: 50, successes: 0, failures: 0, latencyEmaMs: 0, cooling: false, remainingMs: 0 };
        return {
            name: String(name || ''),
            score: this.healthScore(name),
            successes: s.successes,
            failures: s.failures,
            latencyEmaMs: s.latencyEmaMs,
            cooling: this.isCooling(name),
            remainingMs: this.cooldownRemainingMs(name),
        };
    }

    /**
     * orderProviders(names) — non-cooling first (score desc), cooling
     * last (remaining asc, score desc on ties). The resolve chain does
     * NOT consume this order (Wave/Tail order is contractual); it is
     * the ranking the half-open probe and future callers use.
     */
    orderProviders(names) {
        const list = (Array.isArray(names) ? names : []).map(String);
        const cooling = [];
        const live = [];
        for (const n of list) {
            (this.isCooling(n) ? cooling : live).push(n);
        }
        live.sort((a, b) => this.healthScore(b) - this.healthScore(a));
        cooling.sort((a, b) => {
            const d = this.cooldownRemainingMs(a) - this.cooldownRemainingMs(b);
            return d !== 0 ? d : this.healthScore(b) - this.healthScore(a);
        });
        return [...live, ...cooling];
    }

    /**
     * halfOpenCandidate(names) — when EVERY named provider is cooling,
     * return the soonest-expiring one (smallest remaining; highest
     * score on ties) for ONE probe attempt. Returns null unless all
     * are cooling (a live provider needs no probe).
     *
     * GATE (v5.5-A §3 fix): the probe fires ONLY in the last 60s of
     * the cooldown, and never before half of it has passed. A provider
     * that failed seconds ago is not plausibly recovered — probing it
     * would break the all-cooling fail-fast contract (V5/8.1: ZERO
     * attempts inside a fresh cooldown) and hammer a rate-limited
     * provider. (The first version of this method probed on ANY
     * all-cooling state AND picked the LONGEST-remaining provider —
     * both backwards — and V5/8.1 caught it.)
     */
    halfOpenCandidate(names) {
        const list = (Array.isArray(names) ? names : []).map(String);
        if (!list.length) return null;
        for (const n of list) {
            if (!this.isCooling(n)) return null;
        }
        // orderProviders sorts cooling by remaining ASC, so [0] is
        // the soonest-expiring.
        const ordered = this.orderProviders(list);
        const candidate = ordered[0] || null;
        if (!candidate) return null;
        const s = this.providers.get(candidate);
        const remaining = this.cooldownRemainingMs(candidate);
        if (remaining >= HALF_OPEN_PROBE_WINDOW_MS) return null;
        const elapsed = Date.now() - (s.cooldownStartedAt || 0);
        if (elapsed < (s.cooldownMs || 0) / 2) return null;
        return candidate;
    }

    /**
     * dedup(key, fn) — identical concurrent calls share one run.
     * The entry is deleted on settle; sequential calls always re-run.
     * The key must describe the REQUEST (videoId + query), never the
     * injected test doubles — concurrent calls with different stubs
     * but the same key share, by design.
     */
    dedup(key, fn) {
        const k = String(key || '');
        if (!k || typeof fn !== 'function') return Promise.resolve(fn());
        const existing = this.inFlight.get(k);
        if (existing) return existing;
        const p = Promise.resolve()
            .then(() => fn())
            .finally(() => {
                if (this.inFlight.get(k) === p) this.inFlight.delete(k);
            });
        this.inFlight.set(k, p);
        return p;
    }

    /** Test hook: how many dedup entries are in flight right now. */
    _inFlightSize() {
        return this.inFlight.size;
    }

    /** Clear all provider state + in-flight entries (tests / retry path). */
    reset() {
        this.providers.clear();
        this.inFlight.clear();
    }
}

// The resolve chain uses ONE shared router (cooldowns are global).
const router = new ProviderRouter();

module.exports = {
    ProviderRouter,
    router,
    TIMEOUT_COOLDOWN_MS,
    SSL_COOLDOWN_MS,
    LIMIT_COOLDOWN_MS,
    FAIL_COOLDOWN_MS,
    cooldownMsFor,
};
