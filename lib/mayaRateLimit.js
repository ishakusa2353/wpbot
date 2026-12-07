'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-5 outbound token bucket + human jitter.
 *
 * Per-session outbound Token Bucket for HEAVY sends (AI / media /
 * download / sticker / broadcast), human jitter 450–1400ms between
 * sends, and a 30s auto-cooldown when 428/440/Bad-MAC spikes arrive.
 *
 * WARN-ONLY PHASE (this step): checkOutbound() NEVER blocks — it
 * returns { allowed: true, warn, wouldBlock } and the caller LOGS the
 * warn. Enforcement flips on only when a caller passes enforce:true
 * (no caller does yet; the settings knob warnOnly defaults true).
 *
 * APPROVED RULE (Prime 2026-11-30 00:28, Q12): NO rate-limit on
 * Tier-0 super-owner admin/control commands — kind 'admin'/'control'
 * with tier 0 is fully exempt. Tier-0 heavy AI/media gets only the
 * light anti-loop guard (same loopKey 5x in 60s -> warn), never a
 * bucket block.
 *
 * Kinds: 'heavy-ai' | 'heavy-media' | 'text' | 'admin' | 'control'.
 * 'text' is never bucketed (ordinary chat must flow). Only heavy
 * kinds consume tokens.
 *
 * Functions:
 *  - checkOutbound({ sessionId, kind, tier, loopKey, enforce, now }):
 *      warn-only decision (see above).
 *  - jitterMs(): random 450–1400ms human delay between sends.
 *  - nextDelayMs(sessionId, now): jitter, or cooldown remainder.
 *  - recordSpike(sessionId, kind, now): '428'|'440'|'bad-mac'; 3 in
 *      60s -> 30s cooldown. Returns { coolingDown, spikes }.
 *  - isCoolingDown(sessionId, now) / getStatus(sessionId, now).
 */

const JITTER_MIN_MS = 450;
const JITTER_MAX_MS = 1400;
const COOLDOWN_MS = 30000;
const SPIKE_WINDOW_MS = 60000;
const SPIKE_THRESHOLD = 3;
const LOOP_WINDOW_MS = 60000;
const LOOP_THRESHOLD = 5;
const DEFAULT_HEAVY_CAPACITY = 10;
const DEFAULT_HEAVY_REFILL_MS = 2000; // 1 token per 2s

const HEAVY_KINDS = Object.freeze(new Set(['heavy-ai', 'heavy-media']));
const EXEMPT_KINDS = Object.freeze(new Set(['admin', 'control']));

const _buckets = new Map(); // sessionId -> { tokens, lastRefillAt }
const _cooldowns = new Map(); // sessionId -> cooldownUntil
const _spikes = new Map(); // sessionId -> [at, ...]
const _loops = new Map(); // sessionId:loopKey -> [at, ...]

function jitterMs() {
    return JITTER_MIN_MS + Math.floor(Math.random() * (JITTER_MAX_MS - JITTER_MIN_MS + 1));
}

function _refill(bucket, now, capacity, refillMs) {
    const elapsed = now - bucket.lastRefillAt;
    if (elapsed >= refillMs) {
        const gained = Math.floor(elapsed / refillMs);
        bucket.tokens = Math.min(capacity, bucket.tokens + gained);
        bucket.lastRefillAt += gained * refillMs;
    }
}

function _getBucket(sessionId, now, capacity) {
    let b = _buckets.get(sessionId);
    if (!b) {
        b = { tokens: capacity, lastRefillAt: now };
        _buckets.set(sessionId, b);
    }
    return b;
}

function isCoolingDown(sessionId, now = Date.now()) {
    const until = _cooldowns.get(sessionId) || 0;
    if (until && Number(now) >= until) {
        _cooldowns.delete(sessionId);
        return false;
    }
    return until > 0;
}

function cooldownRemainingMs(sessionId, now = Date.now()) {
    const until = _cooldowns.get(sessionId) || 0;
    if (!until || Number(now) >= until) return 0;
    return until - Number(now);
}

function nextDelayMs(sessionId, now = Date.now()) {
    const rem = cooldownRemainingMs(sessionId, now);
    if (rem > 0) return rem;
    return jitterMs();
}

function recordSpike(sessionId, kind, now = Date.now()) {
    if (!sessionId || typeof sessionId !== 'string') return { coolingDown: false, spikes: 0 };
    if (kind !== '428' && kind !== '440' && kind !== 'bad-mac') return { coolingDown: isCoolingDown(sessionId, now), spikes: 0 };
    const t = Number(now);
    const list = (_spikes.get(sessionId) || []).filter((at) => t - at < SPIKE_WINDOW_MS);
    list.push(t);
    _spikes.set(sessionId, list);
    if (list.length >= SPIKE_THRESHOLD) {
        _cooldowns.set(sessionId, t + COOLDOWN_MS);
        return { coolingDown: true, spikes: list.length, cooldownUntil: t + COOLDOWN_MS };
    }
    return { coolingDown: false, spikes: list.length };
}

function _loopWarn(sessionId, loopKey, now) {
    if (!loopKey || typeof loopKey !== 'string') return null;
    const mapKey = `${sessionId}:${loopKey}`;
    const list = (_loops.get(mapKey) || []).filter((at) => now - at < LOOP_WINDOW_MS);
    list.push(now);
    _loops.set(mapKey, list);
    if (list.length >= LOOP_THRESHOLD) {
        return `loop-suspected: ${loopKey} x${list.length} in 60s`;
    }
    return null;
}

/**
 * Warn-only outbound check. Returns:
 *  { allowed: true, warn: string|null, wouldBlock: boolean,
 *    delayMs, reason }
 * In warn-only mode allowed is ALWAYS true (wouldBlock says what an
 * enforcing caller would have done). enforce:true is the future
 * opt-in — no caller passes it in this phase.
 */
function checkOutbound(input = {}) {
    const sessionId = typeof input.sessionId === 'string' && input.sessionId ? input.sessionId : 'root';
    const kind = typeof input.kind === 'string' ? input.kind : 'text';
    const tier = Number(input.tier ?? 1);
    const enforce = input.enforce === true;
    const now = Number(input.now ?? Date.now());
    const capacity = Number(input.capacity ?? DEFAULT_HEAVY_CAPACITY) || DEFAULT_HEAVY_CAPACITY;
    const refillMs = Number(input.refillMs ?? DEFAULT_HEAVY_REFILL_MS) || DEFAULT_HEAVY_REFILL_MS;

    // Tier-0 admin/control: fully exempt (approved Q12 rule).
    if (tier === 0 && EXEMPT_KINDS.has(kind)) {
        return { allowed: true, warn: null, wouldBlock: false, delayMs: 0, reason: 'tier0-exempt' };
    }

    const loopWarn = _loopWarn(sessionId, input.loopKey, now);
    const coolingDown = isCoolingDown(sessionId, now);

    if (!HEAVY_KINDS.has(kind)) {
        // Light text: never bucketed; only the loop guard can warn.
        return {
            allowed: true,
            warn: loopWarn,
            wouldBlock: false,
            delayMs: coolingDown ? cooldownRemainingMs(sessionId, now) : 0,
            reason: loopWarn ? 'loop-guard' : 'light-ok'
        };
    }

    const bucket = _getBucket(sessionId, now, capacity);
    _refill(bucket, now, capacity, refillMs);
    let warn = loopWarn;
    let wouldBlock = false;
    let reason = 'ok';
    if (coolingDown) {
        warn = warn || 'cooling-down';
        wouldBlock = true;
        reason = 'cooldown';
    } else if (bucket.tokens < 1) {
        warn = warn || 'bucket-empty';
        wouldBlock = true;
        reason = 'bucket-empty';
    } else {
        bucket.tokens -= 1;
    }
    const allowed = enforce ? !wouldBlock : true;
    return {
        allowed,
        warn,
        wouldBlock,
        delayMs: coolingDown ? cooldownRemainingMs(sessionId, now) : jitterMs(),
        reason
    };
}

function getStatus(sessionId, now = Date.now()) {
    const t = Number(now);
    const bucket = _buckets.get(sessionId);
    return {
        sessionId,
        tokens: bucket ? bucket.tokens : null,
        coolingDown: isCoolingDown(sessionId, t),
        cooldownRemainingMs: cooldownRemainingMs(sessionId, t),
        spikesLastMin: (_spikes.get(sessionId) || []).filter((at) => t - at < SPIKE_WINDOW_MS).length
    };
}

// Test-only: wipe all limiter state (tests run in one process).
function _clearAll() {
    _buckets.clear();
    _cooldowns.clear();
    _spikes.clear();
    _loops.clear();
}

module.exports = {
    JITTER_MIN_MS,
    JITTER_MAX_MS,
    COOLDOWN_MS,
    SPIKE_WINDOW_MS,
    SPIKE_THRESHOLD,
    LOOP_THRESHOLD,
    DEFAULT_HEAVY_CAPACITY,
    DEFAULT_HEAVY_REFILL_MS,
    HEAVY_KINDS,
    EXEMPT_KINDS,
    jitterMs,
    nextDelayMs,
    recordSpike,
    isCoolingDown,
    cooldownRemainingMs,
    checkOutbound,
    getStatus,
    _clearAll
};
