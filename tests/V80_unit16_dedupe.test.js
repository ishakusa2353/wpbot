'use strict';
/**
 * v8.0 U16 A3.7-12 — duplicate-command coalescing (lib/chatQueue.js).
 *
 * A queued job's user re-sends the identical dot-command: the twin
 * joins the queued job instead of queueing a second job (rate limiter
 * + queue used to double-queue it). The twin promise resolves to the
 * SAME value as the original; `.coalesced` marks it, and
 * `.coalescedNotify` is set only on the FIRST coalesce so the caller
 * sends the "already queued" notice exactly once. The key is deleted
 * on settle, so the next identical command enqueues fresh.
 * Pure queue test — no sock, no network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatQueueEngine } = require('../lib/chatQueue');

function defer() {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
}

test('V80/U16-A3.7-12: identical twin coalesces — one run, same result, first notifies', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        let calls = 0;
        const gate = defer();
        const p1 = engine.enqueue('chat@test', async () => { calls++; await gate.promise; return 'done'; }, { dedupeKey: '.apk lite' });
        const p2 = engine.enqueue('chat@test', async () => { calls++; return 'second'; }, { dedupeKey: '.apk lite' });
        assert.equal(p2.coalesced, true, 'twin is marked coalesced');
        assert.equal(p2.coalescedNotify, true, 'first coalesce notifies');
        // The first job starts on a microtask (chain .then) — yield so
        // it has started (and is now blocked on the gate) before
        // counting runs.
        await new Promise((r) => setImmediate(r));
        await new Promise((r) => setImmediate(r));
        assert.equal(calls, 1, 'only the original job runs');
        gate.resolve();
        const [v1, v2] = await Promise.all([p1, p2]);
        assert.equal(v1, 'done');
        assert.equal(v2, 'done', 'twin resolves to the original result');
        assert.equal(calls, 1);
        assert.equal(engine.metrics.totalCoalescedDuplicates, 1);
    } finally { engine.shutdown(); }
});

test('V80/U16-A3.7-12: only the FIRST twin notifies', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        const gate = defer();
        const p1 = engine.enqueue('chat@test', async () => { await gate.promise; return 'done'; }, { dedupeKey: '.apk lite' });
        const p2 = engine.enqueue('chat@test', async () => 'second', { dedupeKey: '.apk lite' });
        const p3 = engine.enqueue('chat@test', async () => 'third', { dedupeKey: '.apk lite' });
        assert.equal(p2.coalescedNotify, true);
        assert.equal(p3.coalesced, true);
        assert.equal(p3.coalescedNotify, undefined, 'second twin does not notify again');
        assert.equal(engine.metrics.totalCoalescedDuplicates, 2);
        gate.resolve();
        await Promise.all([p1, p2, p3]);
    } finally { engine.shutdown(); }
});

test('V80/U16-A3.7-12: a different key is a separate job', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        let calls = 0;
        const a = engine.enqueue('chat@test', async () => { calls++; return 'a'; }, { dedupeKey: '.apk lite' });
        const b = engine.enqueue('chat@test', async () => { calls++; return 'b'; }, { dedupeKey: '.apk free fire' });
        assert.equal(b.coalesced, undefined);
        assert.deepEqual(await Promise.all([a, b]), ['a', 'b']);
        assert.equal(calls, 2);
        assert.equal(engine.metrics.totalCoalescedDuplicates, 0);
    } finally { engine.shutdown(); }
});

test('V80/U16-A3.7-12: after settle, the same key enqueues fresh', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        let calls = 0;
        const p1 = engine.enqueue('chat@test', async () => { calls++; return 'first'; }, { dedupeKey: '.apk lite' });
        assert.equal(await p1, 'first');
        const p2 = engine.enqueue('chat@test', async () => { calls++; return 'second'; }, { dedupeKey: '.apk lite' });
        assert.equal(p2.coalesced, undefined, 'settled key is gone — no stale twin');
        assert.equal(await p2, 'second');
        assert.equal(calls, 2);
    } finally { engine.shutdown(); }
});

test('V80/U16-A3.7-12: bounded to 5 keys per chat — the oldest key is evicted', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        const gates = [];
        const jobs = [];
        for (let i = 1; i <= 6; i++) {
            const gate = defer();
            gates.push(gate);
            jobs.push(engine.enqueue('chat@test', async () => { await gate.promise; return `k${i}`; }, { dedupeKey: `.apk app${i}` }));
        }
        const perChat = engine.dedupeMap.get('chat@test');
        assert.equal(perChat.size, 5, 'at most 5 pending keys per chat');
        assert.equal(perChat.has('.apk app1'), false, 'oldest key evicted');
        assert.equal(perChat.has('.apk app6'), true);
        // The evicted key enqueues fresh instead of joining a dead twin.
        let freshCalls = 0;
        const fresh = engine.enqueue('chat@test', async () => { freshCalls++; return 'fresh'; }, { dedupeKey: '.apk app1' });
        assert.equal(fresh.coalesced, undefined);
        assert.equal(engine.dedupeMap.get('chat@test').size, 5, 'still bounded after the re-insert');
        for (const g of gates) g.resolve();
        const values = await Promise.all([...jobs, fresh]);
        assert.deepEqual(values, ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'fresh']);
        assert.equal(freshCalls, 1);
    } finally { engine.shutdown(); }
});

test('V80/U16-A3.7-12: no dedupeKey → no coalescing (other callers unaffected)', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, taskTimeoutMs: 10000 });
    try {
        let calls = 0;
        const a = engine.enqueue('chat@test', async () => { calls++; return 'a'; });
        const b = engine.enqueue('chat@test', async () => { calls++; return 'b'; });
        assert.equal(b.coalesced, undefined);
        assert.deepEqual(await Promise.all([a, b]), ['a', 'b']);
        assert.equal(calls, 2);
    } finally { engine.shutdown(); }
});
