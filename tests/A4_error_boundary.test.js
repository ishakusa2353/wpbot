'use strict';
/**
 * Maya Stage 3 Phase A (A4) — mayaErrorBoundary টেস্ট।
 *
 * যাচাই (plan §6 A4):
 *  - throw -> { ok:false } (কখনো throw নয়); success -> { ok:true, value }
 *  - timeout ডিফল্ট 30s < dispatch 60s (PA-4); timeoutMs clamp 60s-এ
 *  - 3-বার-ফেল -> auto-disable (3rd failure থেকে isDisabled true)
 *  - ledger সঠিক: count / firstAt / lastAt / lastError
 *  - fn না হলে { ok:false } — throw নয়
 *
 * Run: node tests/A4_error_boundary.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const boundary = require('../lib/mayaErrorBoundary');

test('throw -> { ok:false } — runIsolated কখনো throw নয়', async () => {
    boundary.resetForTests();
    const r1 = await boundary.runIsolated(async () => { throw new Error('sync-boom'); }, { name: 't-throw-async' });
    assert.equal(r1.ok, false);
    assert.ok(r1.error instanceof Error);
    assert.match(r1.error.message, /sync-boom/);

    const r2 = await boundary.runIsolated(() => { throw new Error('sync-throw'); }, { name: 't-throw-sync' });
    assert.equal(r2.ok, false);
    assert.match(r2.error.message, /sync-throw/);

    const r3 = await boundary.runIsolated(async () => { throw 'plain-string'; }, { name: 't-throw-str' });
    assert.equal(r3.ok, false);
    assert.ok(r3.error instanceof Error);
});

test('success -> { ok:true, value } (async + sync fn)', async () => {
    boundary.resetForTests();
    const r1 = await boundary.runIsolated(async () => 42, { name: 't-ok-async' });
    assert.deepEqual(r1, { ok: true, value: 42 });
    const r2 = await boundary.runIsolated(() => 'hi', { name: 't-ok-sync' });
    assert.deepEqual(r2, { ok: true, value: 'hi' });
    assert.equal(Object.keys(boundary.getFailureLedger()).length, 0);
});

test('timeout ডিফল্ট 30s < dispatch 60s; clamp 60s-এ (PA-4)', async () => {
    boundary.resetForTests();
    assert.equal(boundary.DEFAULT_TIMEOUT_MS, 30 * 1000);
    assert.equal(boundary.MAX_TIMEOUT_MS, 60 * 1000);
    assert.ok(boundary.DEFAULT_TIMEOUT_MS < boundary.MAX_TIMEOUT_MS);
    assert.equal(boundary.clampTimeoutMs(90 * 1000), 60 * 1000);
    assert.equal(boundary.clampTimeoutMs(60 * 1000), 60 * 1000);
    assert.equal(boundary.clampTimeoutMs(0), 30 * 1000);
    assert.equal(boundary.clampTimeoutMs(-5), 30 * 1000);
    assert.equal(boundary.clampTimeoutMs(NaN), 30 * 1000);
    assert.equal(boundary.clampTimeoutMs(100), 100);

    // ধীর fn timeoutMs: 50-এ ~50ms-এ ফেল করে — 30s অপেক্ষা করতে হয় না।
    const start = Date.now();
    const r = await boundary.runIsolated(() => new Promise(() => {}), { name: 't-timeout', timeoutMs: 50 });
    const elapsed = Date.now() - start;
    assert.equal(r.ok, false);
    assert.match(r.error.message, /timeout/);
    assert.ok(elapsed >= 40 && elapsed < 5000, `elapsed ${elapsed}ms should be ~50ms, not 30s/60s`);
    assert.equal(boundary.getFailureLedger()['t-timeout'].count, 1);
});

test('3-বার-ফেল -> auto-disable (3rd failure থেকে isDisabled true)', async () => {
    boundary.resetForTests();
    const failing = async () => { throw new Error('kaboom'); };
    assert.equal(boundary.isDisabled('t-disable'), false);
    await boundary.runIsolated(failing, { name: 't-disable' });
    assert.equal(boundary.isDisabled('t-disable'), false);
    await boundary.runIsolated(failing, { name: 't-disable' });
    assert.equal(boundary.isDisabled('t-disable'), false);
    await boundary.runIsolated(failing, { name: 't-disable' });
    assert.equal(boundary.isDisabled('t-disable'), true);
    // 4th failure-ও disabled-ই থাকে।
    await boundary.runIsolated(failing, { name: 't-disable' });
    assert.equal(boundary.isDisabled('t-disable'), true);
    assert.equal(boundary.getFailureLedger()['t-disable'].count, 4);
    // অন্য নাম প্রভাবিত হয় না।
    assert.equal(boundary.isDisabled('t-other'), false);
});

test('ledger সঠিক: count / firstAt / lastAt / lastError', async () => {
    boundary.resetForTests();
    await boundary.runIsolated(async () => { throw new Error('first-err'); }, { name: 't-ledger' });
    await boundary.runIsolated(async () => { throw new Error('second-err'); }, { name: 't-ledger' });
    const entry = boundary.getFailureLedger()['t-ledger'];
    assert.equal(entry.count, 2);
    assert.equal(typeof entry.firstAt, 'number');
    assert.equal(typeof entry.lastAt, 'number');
    assert.ok(entry.firstAt > 0 && entry.lastAt >= entry.firstAt);
    assert.equal(entry.lastError, 'second-err');
    // বাইরে থেকে বদলালে ভেতরের ledger বদলায় না (কপি ফেরত দেয়)।
    entry.count = 999;
    assert.equal(boundary.getFailureLedger()['t-ledger'].count, 2);
    // resetForTests খালি করে (ledger null-prototype অবজেক্ট ফেরত দেয়,
    // তাই deepEqual({}) নয় — key-গোনা দিয়ে যাচাই)।
    boundary.resetForTests();
    assert.equal(Object.keys(boundary.getFailureLedger()).length, 0);
    assert.equal(boundary.isDisabled('t-ledger'), false);
});

test('fn না হলে { ok:false } — throw নয়; recordFailure সরাসরি কাজ করে', async () => {
    boundary.resetForTests();
    const r = await boundary.runIsolated(null, { name: 't-nofn' });
    assert.equal(r.ok, false);
    assert.ok(r.error instanceof Error);
    assert.equal(boundary.getFailureLedger()['t-nofn'].count, 1);

    const entry = boundary.recordFailure('t-direct', new Error('direct-err'));
    assert.equal(entry.count, 1);
    assert.equal(entry.lastError, 'direct-err');
    assert.equal(boundary.DISABLE_AFTER_FAILURES, 3);
});
