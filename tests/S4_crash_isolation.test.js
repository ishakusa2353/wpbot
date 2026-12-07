'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-5 crash-isolation tests.
 *
 * S4_crash_isolation: guardSession never throws (sync or async
 * failures become {ok:false}); the circuit breaker trips after 5
 * consecutive failures and re-arms after reset/cooldown; one tripped
 * session never blocks another; guardEventHandler is safe to attach
 * to a socket emitter; the wiring in sessionManager/index.js/main.js
 * is in place.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const guard = require('../lib/sessionCrashGuard');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('guardSession: success passes the value through, failure never throws', async () => {
    guard.resetAll();
    const ok = await guard.guardSession('s1', async () => 42);
    assert.deepEqual(ok, { ok: true, value: 42 });
    const syncFail = await guard.guardSession('s1', () => { throw new Error('boom-sync'); });
    assert.equal(syncFail.ok, false);
    assert.match(syncFail.error, /boom-sync/);
    const asyncFail = await guard.guardSession('s1', async () => { throw new Error('boom-async'); });
    assert.equal(asyncFail.ok, false);
    assert.match(asyncFail.error, /boom-async/);
    // A success resets the consecutive-failure counter.
    await guard.guardSession('s1', async () => 'fine');
    assert.equal(guard.getCrashStats().sessions.s1.consecutiveFailures, 0);
    assert.equal(guard.getCrashStats().sessions.s1.failures, 2);
});

test('circuit breaker: trips after 5 consecutive failures, blocks calls, reset re-arms', async () => {
    guard.resetAll();
    let calls = 0;
    const boom = async () => { calls += 1; throw new Error(`fail-${calls}`); };
    let last;
    for (let i = 0; i < 5; i++) last = await guard.guardSession('trip', boom);
    assert.equal(last.ok, false);
    assert.equal(last.error, 'circuit_open');
    assert.equal(last.tripped, true);
    assert.equal(guard.isTripped('trip'), true);
    assert.equal(calls, 5);
    // Tripped: the handler is NOT invoked any more.
    const blocked = await guard.guardSession('trip', boom);
    assert.equal(blocked.error, 'circuit_open');
    assert.equal(calls, 5);
    // Reset re-arms immediately.
    guard.resetSession('trip');
    assert.equal(guard.isTripped('trip'), false);
    const after = await guard.guardSession('trip', async () => 'back');
    assert.deepEqual(after, { ok: true, value: 'back' });
    assert.equal(calls, 5);
});

test('circuit breaker: cooldown expiry re-arms without a manual reset', async () => {
    guard.resetAll();
    let calls = 0;
    const boom = async () => { calls += 1; throw new Error('x'); };
    const opts = { maxConsecutiveFailures: 2, tripCooldownMs: 50 };
    await guard.guardSession('cool', boom, opts);
    const tripped = await guard.guardSession('cool', boom, opts);
    assert.equal(tripped.error, 'circuit_open');
    assert.equal(calls, 2);
    await sleep(70);
    const again = await guard.guardSession('cool', boom, opts);
    assert.equal(again.ok, false);
    assert.notEqual(again.error, 'circuit_open');
    assert.equal(calls, 3);
});

test('isolation: one tripped session never blocks another session', async () => {
    guard.resetAll();
    const boom = async () => { throw new Error('a-crash'); };
    for (let i = 0; i < 5; i++) await guard.guardSession('aaa', boom);
    assert.equal(guard.isTripped('aaa'), true);
    const b = await guard.guardSession('bbb', async () => 'b-ok');
    assert.deepEqual(b, { ok: true, value: 'b-ok' });
    const bFail = await guard.guardSession('bbb', boom);
    assert.equal(bFail.ok, false);
    assert.notEqual(bFail.error, 'circuit_open');
    assert.equal(guard.getCrashStats().sessions.bbb.consecutiveFailures, 1);
});

test('guardEventHandler: safe as an emitter callback — never throws, returns value or undefined', async () => {
    guard.resetAll();
    let n = 0;
    const handler = guard.guardEventHandler('ev1', async (x) => { n += 1; if (x === 'bad') throw new Error('handler-boom'); return `got-${x}`; });
    assert.equal(await handler('good'), 'got-good');
    assert.equal(await handler('bad'), undefined);
    assert.equal(await handler('good'), 'got-good');
    assert.equal(n, 3);
    assert.equal(guard.getCrashStats().sessions.ev1.failures, 1);
    // A throwing handler attached to a fake emitter cannot break the emitter.
    const calls = [];
    const fakeEv = { on: (ev, fn) => calls.push(fn) };
    fakeEv.on('messages.upsert', guard.guardEventHandler('ev2', async () => { throw new Error('emitter-boom'); }));
    await calls[0]({ messages: [] });
    assert.equal(guard.getCrashStats().sessions.ev2.failures, 1);
});

test('getCrashStats: recent log is bounded (max 50)', async () => {
    guard.resetAll();
    const boom = async () => { throw new Error('many'); };
    for (let i = 0; i < 60; i++) {
        await guard.guardSession(`many-${i}`, boom);
    }
    const stats = guard.getCrashStats();
    assert.equal(stats.recent.length, 50);
    assert.equal(Object.keys(stats.sessions).length, 60);
    guard.resetAll();
    assert.deepEqual(guard.getCrashStats(), { sessions: {}, recent: [] });
});

test('wiring: start/restart + both socket handlers guarded in sessionManager, index.js, main.js', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    assert.match(sm, /sessionCrashGuard/);
    assert.match(sm, /guardSession\(cleanPhone, _run\)/);
    assert.match(sm, /const _subUpsertHandler = async \(chatUpdate\)/);
    assert.match(sm, /guardEventHandler\?\.?\(cleanPhone, _subUpsertHandler\)/);
    assert.match(sm, /const _subConnHandler = async \(s\)/);
    assert.match(sm, /guardEventHandler\?\.?\(cleanPhone, _subConnHandler\)/);
    // The B5 lock is still the inner mechanism (guard wraps it, not replaces it).
    assert.match(sm, /withSocketLock \|\| sessionLock\?\.withTenantLock/);

    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(ix, /sessionCrashGuard/);
    assert.match(ix, /const _primeUpsertHandler = async \(chatUpdate\)/);
    assert.match(ix, /guardEventHandler\?\.?\('root', _primeUpsertHandler\)/);
    assert.match(ix, /const _primeConnHandler = async \(s\)/);
    assert.match(ix, /guardEventHandler\?\.?\('root', _primeConnHandler\)/);

    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(main, /sessionCrashGuard/);
    assert.match(main, /async function _handleMessagesInner\(sock, chatUpdate\)/);
    assert.match(main, /guardSession\(sid, \(\) => _handleMessagesInner\(sock, chatUpdate\)\)/);
    // The export name is unchanged (callers still get handleMessages).
    assert.match(main, /^\s*handleMessages,$/m);
});
