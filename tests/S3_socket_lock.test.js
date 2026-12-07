'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-6 single-flight socket-lock tests.
 *
 * S3_socket_lock: concurrent starts for the SAME session serialize
 * (one socket); different sessions run in parallel; lock timeout
 * errors the caller (never a silent pass-through); stop/cancel
 * semantics stay in B5's restartDebouncer (not re-tested here).
 * Built ON lib/sessionLock (B5) — delegation proven by behaviour.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ms = require('../lib/mayaMessageStore');

const delay = (ms) => new Promise((res) => setTimeout(res, ms));

test('single-flight: two concurrent starts for one session run one after the other', async () => {
    ms._clearAll();
    const order = [];
    const slow = async () => { order.push('first-start'); await delay(30); order.push('first-end'); return 'first'; };
    const fast = async () => { order.push('second-start'); return 'second'; };
    const p1 = ms.withSocketLock('8801000000000', slow);
    const p2 = ms.withSocketLock('8801000000000', fast);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, 'first');
    assert.equal(r2, 'second');
    assert.deepEqual(order, ['first-start', 'first-end', 'second-start']);
    ms._clearAll();
});

test('single-flight: different sessions run in parallel', async () => {
    ms._clearAll();
    const order = [];
    const a = ms.withSocketLock('aaa', async () => { order.push('a-start'); await delay(30); order.push('a-end'); });
    const b = ms.withSocketLock('bbb', async () => { order.push('b-start'); await delay(10); order.push('b-end'); });
    await Promise.all([a, b]);
    assert.deepEqual(order, ['a-start', 'b-start', 'b-end', 'a-end']);
    ms._clearAll();
});

test('single-flight: lock timeout errors the caller, never silently passes', async () => {
    ms._clearAll();
    const slow = ms.withSocketLock('s1', async () => { await delay(200); return 'slow'; }, { timeoutMs: 5000 });
    const quick = ms.withSocketLock('s1', async () => 'quick', { timeoutMs: 50 });
    await assert.rejects(quick, /timeout/);
    // The slow holder still finishes on its own (the lock is held
    // until fn settles — B5 semantics, inherited).
    assert.equal(await slow, 'slow');
    ms._clearAll();
});

test('single-flight: isSocketLocked reflects an in-flight start', async () => {
    ms._clearAll();
    assert.equal(ms.isSocketLocked('s1'), false);
    let release;
    const gate = new Promise((res) => { release = res; });
    const p = ms.withSocketLock('s1', async () => { await gate; return 'done'; });
    await delay(10);
    assert.equal(ms.isSocketLocked('s1'), true);
    release();
    assert.equal(await p, 'done');
    assert.equal(ms.isSocketLocked('s1'), false);
    ms._clearAll();
});

test('single-flight: bad args throw (programmer error)', async () => {
    await assert.rejects(ms.withSocketLock('', async () => {}), /sessionId/);
    await assert.rejects(ms.withSocketLock('s1', 'not-a-fn'), /fn must be a function/);
});

test('wiring: start/restart go through withSocketLock (B5 lock underneath)', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    assert.match(sm, /mayaMessageStore\?\.withSocketLock/);
    assert.match(sm, /_socketLock\(cleanPhone, \(\) => _startSubSessionInner/);
    assert.match(sm, /_socketLock\(cleanPhone, \(\) => _restartSubSessionInner/);
    // The B5 lock is still the engine underneath (module requires it).
    const mod = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaMessageStore.js'), 'utf8');
    assert.match(mod, /require\('\.\/sessionLock'\)/);
    assert.match(mod, /sessionLock\.withTenantLock/);
});
