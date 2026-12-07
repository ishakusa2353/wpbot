'use strict';
/**
 * Maya Stage 3 Phase B — B9 message dedup.
 *
 * Verifies lib/dedup.js directly (first-seen / duplicate / tenant
 * isolation / TTL expiry / lazy sweep / fail-open on bad ids) plus the
 * router stage-7 wiring in lib/mayaCommandRouter.js through the real
 * createRouter + dispatch (a duplicate stops at stage 7, a fresh
 * message executes; no-id messages pass through).
 *
 * Scope: router-stage dedup only. Live dispatch is still unwired and
 * the upsert-level Set dedup is untouched.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const dedup = require('../lib/dedup');
const { createRouter } = require('../lib/mayaCommandRouter');

const ROUTER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaCommandRouter.js'), 'utf8');

const T0 = 1000000000000;

test('B9: first sight is not a duplicate; second sight is', () => {
    dedup._clearAll();
    assert.equal(dedup.isDuplicate('root', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 1000), true);
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 2000), true);
    assert.deepEqual(dedup.getStats(), { size: 1, seen: 1, duplicates: 2, ttlMs: 300000 });
});

test('B9: same message id in a different tenant is not a duplicate', () => {
    dedup._clearAll();
    assert.equal(dedup.isDuplicate('root', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('8801711111111', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 1000), true);
    assert.equal(dedup.isDuplicate('8801711111111', 'm1', T0 + 1000), true);
});

test('B9: different message ids are not duplicates', () => {
    dedup._clearAll();
    assert.equal(dedup.isDuplicate('root', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('root', 'm2', T0), false);
    assert.equal(dedup.getStats().size, 2);
});

test('B9: TTL expiry — the same id after 5 minutes is fresh again', () => {
    dedup._clearAll();
    assert.equal(dedup.isDuplicate('root', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 299999), true, 'inside the TTL');
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 300000), false, 'at the TTL boundary it is fresh');
    assert.equal(dedup.isDuplicate('root', 'm1', T0 + 300001), true);
});

test('B9: lazy sweep — expired entries leave the map', () => {
    dedup._clearAll();
    dedup.isDuplicate('root', 'm1', T0);
    dedup.isDuplicate('root', 'm2', T0);
    assert.equal(dedup.getStats().size, 2);
    // A call 61s later triggers the sweep (interval 60s) and drops both.
    dedup.isDuplicate('root', 'm3', T0 + 61000 + 300000);
    assert.equal(dedup.getStats().size, 1, 'only the fresh entry survives the sweep');
});

test('B9: bad ids are never duplicates (fail-open)', () => {
    dedup._clearAll();
    assert.equal(dedup.isDuplicate('', 'm1', T0), false);
    assert.equal(dedup.isDuplicate('root', '', T0), false);
    assert.equal(dedup.isDuplicate(null, null, T0), false);
    assert.equal(dedup.isDuplicate('root', 123, T0), false);
    assert.equal(dedup.getStats().size, 0, 'nothing recorded for bad ids');
});

test('B9: router stage 7 — a duplicate dispatch stops at stage 7', () => {
    dedup._clearAll();
    const router = createRouter();
    let runs = 0;
    router.register({ name: '.ping', permission: 'any', execute: () => { runs++; return 'pong'; } });
    const ctx = { m: { key: { id: 'dup-1' } }, text: '.ping', tenant: 'root', prefix: '.' };
    const first = router.dispatch(ctx);
    assert.deepEqual(first, { ok: true, value: 'pong' });
    assert.equal(runs, 1);
    const second = router.dispatch(ctx);
    assert.deepEqual(second, { ok: true, stopped: true, stage: 7, reason: 'duplicate' });
    assert.equal(runs, 1, 'execute must not run twice');
});

test('B9: router stage 7 — a fresh message id executes; no id passes through', () => {
    dedup._clearAll();
    const router = createRouter();
    let runs = 0;
    router.register({ name: '.ping', permission: 'any', execute: () => { runs++; return 'pong'; } });
    const a = router.dispatch({ m: { key: { id: 'a-1' } }, text: '.ping', tenant: 'root', prefix: '.' });
    const b = router.dispatch({ m: { key: { id: 'b-1' } }, text: '.ping', tenant: 'root', prefix: '.' });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(runs, 2);
    // No message id at all: passes through (fail-open), executes.
    const c = router.dispatch({ text: '.ping', tenant: 'root', prefix: '.' });
    assert.equal(c.ok, true);
    assert.equal(runs, 3);
});

test('B9: router stage 7 — different tenants do not dedup each other', () => {
    dedup._clearAll();
    const router = createRouter();
    let runs = 0;
    router.register({ name: '.ping', permission: 'any', execute: () => { runs++; return 'pong'; } });
    const ctx = (tenant) => ({ m: { key: { id: 'same-1' } }, text: '.ping', tenant, prefix: '.' });
    assert.equal(router.dispatch(ctx('root')).ok, true);
    assert.equal(router.dispatch(ctx('8801711111111')).ok, true);
    assert.equal(runs, 2);
});

test('B9: router stage 7 is injectable (override still wins)', () => {
    dedup._clearAll();
    const router = createRouter({ stages: { 7: () => undefined } });
    let runs = 0;
    router.register({ name: '.ping', permission: 'any', execute: () => { runs++; return 'pong'; } });
    const ctx = { m: { key: { id: 'x-1' } }, text: '.ping', tenant: 'root', prefix: '.' };
    router.dispatch(ctx);
    router.dispatch(ctx);
    assert.equal(runs, 2, 'injected stage 7 replaces the dedup stage');
});

test('B9: router wiring — stage 7 is the real dedup, not passThrough', () => {
    assert.ok(ROUTER_SRC.includes('7: defaultDedupStage'), 'DEFAULT_STAGES[7] must be the dedup stage');
    assert.ok(ROUTER_SRC.includes('dedupMod?.isDuplicate?.'), 'stage 7 must call dedup.isDuplicate');
    assert.ok(ROUTER_SRC.includes("reason: 'duplicate'"), 'duplicate must stop with reason duplicate');
    assert.ok(!ROUTER_SRC.includes('7: passThrough'), 'passThrough must no longer occupy stage 7');
});
