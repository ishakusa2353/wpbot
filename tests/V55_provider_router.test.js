'use strict';
/**
 * v5.5-A §2 — provider router (lib/media/providerRouter.js).
 *
 * Pins the three router behaviours the chain depends on, including
 * the half-open probe GATE (added after V5/8.1 caught the first
 * version probing on ANY all-cooling state — and picking the
 * LONGEST-remaining provider, backwards):
 *   - fresh all-cooling → NO probe (all-cooling fail-fast stands);
 *   - probe only in the last 60s of a cooldown, never before half
 *     of it has passed; the pick is the SOONEST-expiring provider.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { ProviderRouter, router } = require('../lib/media/providerRouter');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('V55/router-1: health scores — no history 50; success raises, failure lowers', () => {
    const r = new ProviderRouter();
    assert.equal(r.healthScore('Fresh'), 50, 'no history is neutral 50');
    r.recordSuccess('A', 200);
    assert.ok(r.healthScore('A') > 90, 'one fast success scores high');
    r.recordFailure('B', new Error('HTTP 429 Too Many Requests'));
    assert.ok(r.healthScore('B') < 50, 'a failure scores below neutral');
    const snap = r.healthSnapshot('A');
    assert.equal(snap.successes, 1);
    assert.equal(snap.cooling, false);
});

test('V55/router-2: cooldown durations by kind — timeout 60s, hard 15m, ssl 2m, other 3m', () => {
    const r = new ProviderRouter();
    assert.equal(r.recordFailure('T', new Error('request timed out')), 60000);
    assert.equal(r.recordFailure('H', new Error('HTTP 429 Too Many Requests')), 900000);
    assert.equal(r.recordFailure('S', new Error('SSL handshake failed')), 120000);
    assert.equal(r.recordFailure('F', new Error('weird thing happened')), 180000);
    assert.ok(r.isCooling('T') && r.isCooling('H') && r.isCooling('S') && r.isCooling('F'));
    assert.ok(r.cooldownRemainingMs('H') > 800000, 'hard cooldown is ~15m');
});

test('V55/router-3: half-open gate — fresh all-cooling gives NO probe', () => {
    const r = new ProviderRouter();
    const names = ['P1', 'P2', 'P3'];
    for (const n of names) r.recordFailure(n, new Error('HTTP 429 Too Many Requests'));
    assert.equal(r.halfOpenCandidate(names), null, 'fresh 15m cooldowns must not be probed');
    assert.equal(r.halfOpenCandidate(['P1', 'P2']), null, 'subset all-cooling also no probe');
    r.recordSuccess('P1', 100);
    assert.equal(r.halfOpenCandidate(names), null, 'a live provider needs no probe');
});

test('V55/router-4: half-open gate — probe only in the last 60s, soonest-expiring wins', () => {
    const r = new ProviderRouter();
    const names = ['A', 'B', 'C'];
    for (const n of names) r.recordFailure(n, new Error('HTTP 429 Too Many Requests'));
    // Age the cooldowns: A has 30s left (14.5m elapsed), B has 50s
    // left, C has 300s left — only A/B are inside the 60s window,
    // and A expires soonest, so A is the probe.
    const now = Date.now();
    const state = (n) => r.providers.get(n);
    state('A').cooldownStartedAt = now - (15 * 60 * 1000 - 30000);
    state('A').cooldownUntil = now + 30000;
    state('B').cooldownStartedAt = now - (15 * 60 * 1000 - 50000);
    state('B').cooldownUntil = now + 50000;
    state('C').cooldownStartedAt = now - (15 * 60 * 1000 - 300000);
    state('C').cooldownUntil = now + 300000;
    assert.equal(r.halfOpenCandidate(names), 'A', 'soonest-expiring inside the window wins');
    // A success clears the cooldown — A is live, so no probe is
    // needed at all now.
    r.recordSuccess('A', 100);
    assert.equal(r.halfOpenCandidate(names), null, 'a live provider needs no probe');
    // Re-poison A fresh (15m left) — B (50s left) is now the
    // soonest-expiring inside the window, so the probe moves to B.
    r.recordFailure('A', new Error('HTTP 429 Too Many Requests'));
    assert.equal(r.halfOpenCandidate(names), 'B');
});

test('V55/router-5: half-open gate — a 60s timeout is not probed in its first half', () => {
    const r = new ProviderRouter();
    const names = ['T1', 'T2'];
    for (const n of names) r.recordFailure(n, new Error('request timed out'));
    assert.equal(r.halfOpenCandidate(names), null, 'fresh 60s timeouts must not be probed');
    // Simulate 40s elapsed (20s left): past half, inside the window.
    const now = Date.now();
    for (const n of names) {
        const s = r.providers.get(n);
        s.cooldownStartedAt = now - 40000;
        s.cooldownUntil = now + 20000;
    }
    assert.ok(names.includes(r.halfOpenCandidate(names)), 'second-half timeouts may be probed');
});

test('V55/router-6: dedup — concurrent identical calls share one run; sequential re-runs', async () => {
    const r = new ProviderRouter();
    let runs = 0;
    const fn = async () => { runs++; await sleep(30); return 'v'; };
    const [a, b] = await Promise.all([r.dedup('k1', fn), r.dedup('k1', fn)]);
    assert.equal(a, 'v');
    assert.equal(b, 'v');
    assert.equal(runs, 1, 'concurrent identical calls share one run');
    await r.dedup('k1', fn);
    assert.equal(runs, 2, 'sequential calls re-run');
});

test('V55/router-7: shared singleton exists and orderProviders ranks live-first', () => {
    assert.ok(router, 'shared router singleton exported');
    const r = new ProviderRouter();
    r.recordFailure('Cool', new Error('HTTP 429 Too Many Requests'));
    r.recordSuccess('Live', 100);
    const ordered = r.orderProviders(['Cool', 'Live', 'New']);
    assert.equal(ordered[0], 'Live', 'live providers rank before cooling ones');
    assert.equal(ordered[ordered.length - 1], 'Cool', 'cooling provider ranks last');
    assert.ok(r.reset || typeof r.reset === 'function', 'reset exists');
    r.reset();
    assert.equal(r.healthScore('Cool'), 50, 'reset clears history');
    assert.equal(r.isCooling('Cool'), false);
});
