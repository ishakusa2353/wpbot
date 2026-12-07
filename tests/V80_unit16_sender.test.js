'use strict';
/**
 * v8.0 U16 A2.3 — sender worker (lib/senderWorker.js).
 *
 * Live 2026-12-03 18:14–18:16: PUBG (1.48 GB) hit 100%, the document
 * arrived 112s/132s later — and the whole per-chat chain sat behind
 * the send. The worker detaches the giant send from the chain: the
 * command hands it over and returns immediately.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { SenderWorker, GIANT_SEND_BYTES } = require('../lib/senderWorker');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('V80/U16-A2.3: handoff returns immediately — the send runs detached', async () => {
    const w = new SenderWorker({ maxConcurrent: 2 });
    let started = false;
    let finished = false;
    const r = w.enqueueSend({
        sendFn: async () => { started = true; await sleep(120); finished = true; return 'sent-id'; },
        label: 'pubg', sizeBytes: 1480766155, chatId: 'c1@test',
    });
    assert.equal(r.accepted, true, 'giant send must be accepted');
    // The caller does NOT await the send: enqueueSend returns at once and
    // the send is still running (finished=false) — the chain advances.
    assert.equal(finished, false, 'enqueueSend must return before the send completes');
    assert.equal(typeof r.done.then, 'function', 'the done promise tracks the background send');
    const out = await r.done;
    assert.equal(out.ok, true);
    assert.equal(out.result, 'sent-id');
    assert.equal(started, true);
    assert.equal(finished, true);
    assert.equal(w.getStats().totalCompleted, 1);
});

test('V80/U16-A2.3: max 2 concurrent giant sends — the 3rd waits', async () => {
    const w = new SenderWorker({ maxConcurrent: 2 });
    const order = [];
    const mk = (label, ms) => w.enqueueSend({
        sendFn: async () => { order.push(`start:${label}`); await sleep(ms); order.push(`end:${label}`); return label; },
        label, sizeBytes: 100 * 1024 * 1024, chatId: `chat-${label}`,
    });
    const a = mk('a', 80);
    const b = mk('b', 80);
    const c = mk('c', 10);
    await sleep(30);
    // Only a + b run; c waits (peakActive never exceeds 2).
    assert.ok(order.includes('start:a') && order.includes('start:b'), 'first two must start: ' + order.join(','));
    assert.ok(!order.includes('start:c'), 'third must wait while two run: ' + order.join(','));
    assert.ok(w.getStats().peakActive <= 2, 'peakActive must stay <= 2');
    await Promise.all([a.done, b.done, c.done]);
    assert.ok(order.indexOf('start:c') > order.indexOf('end:a') || order.indexOf('start:c') > order.indexOf('end:b'),
        'c starts only after a slot frees: ' + order.join(','));
    assert.equal(w.getStats().totalCompleted, 3);
});

test('V80/U16-A2.3: FIFO within one chat', async () => {
    const w = new SenderWorker({ maxConcurrent: 1 });
    const order = [];
    const mk = (label) => w.enqueueSend({
        sendFn: async () => { order.push(label); await sleep(20); return label; },
        label, sizeBytes: 60 * 1024 * 1024, chatId: 'same@test',
    });
    const r1 = mk('first');
    const r2 = mk('second');
    const r3 = mk('third');
    await Promise.all([r1.done, r2.done, r3.done]);
    assert.deepEqual(order, ['first', 'second', 'third']);
});

test('V80/U16-A2.3: per-chat cap — one chat cannot hold >2 at once (fair pump)', async () => {
    const w = new SenderWorker({ maxConcurrent: 4, maxPerChat: 2 });
    const order = [];
    // Chat X enqueues 3 giant sends; chat Y enqueues 1. With 4 slots the
    // fair pump must start Y's send before X's 3rd (X already holds 2).
    const gates = {};
    const mk = (chat, label) => {
        let release = null;
        const gate = new Promise((res) => { release = res; });
        gates[label] = release;
        return w.enqueueSend({
            sendFn: async () => { order.push(`start:${label}`); await gate; order.push(`end:${label}`); return label; },
            label, sizeBytes: 60 * 1024 * 1024, chatId: chat,
        });
    };
    const x1 = mk('x@test', 'x1');
    const x2 = mk('x@test', 'x2');
    const x3 = mk('x@test', 'x3');
    const y1 = mk('y@test', 'y1');
    await sleep(40);
    // x1, x2 run (X holds 2); y1 must start before x3 (fair pump).
    assert.ok(order.includes('start:x1') && order.includes('start:x2'), 'x1+x2 run: ' + order.join(','));
    assert.ok(order.includes('start:y1'), 'y1 must overtake x3 (fair pump): ' + order.join(','));
    assert.ok(!order.includes('start:x3'), 'x3 waits while X holds 2: ' + order.join(','));
    assert.equal(w.activeCountFor('x@test'), 2, 'one chat holds at most 2');
    gates.x1(); gates.x2(); gates.y1();
    await Promise.all([x1.done, x2.done, y1.done]);
    await sleep(20);
    assert.ok(order.includes('start:x3'), 'x3 starts once a slot frees');
    gates.x3();
    await x3.done;
    assert.equal(w.getStats().totalCompleted, 4);
});

test('V80/U16-A2.3: onTick refreshes the progress card while the send runs', async () => {
    const w = new SenderWorker({ maxConcurrent: 1, tickMs: 15 });
    let ticks = 0;
    const r = w.enqueueSend({
        sendFn: async () => { await sleep(70); return 'ok'; },
        label: 'tick-test', sizeBytes: 60 * 1024 * 1024, chatId: 't@test',
        onTick: () => { ticks += 1; },
    });
    await r.done;
    assert.ok(ticks >= 2, `onTick must fire repeatedly during a long send (got ${ticks})`);
});

test('V80/U16-A2.3: onDone/onError carry the outcome; a failed send never throws into the worker', async () => {
    const w = new SenderWorker({ maxConcurrent: 2 });
    let doneArg = null;
    let errArg = null;
    const ok = w.enqueueSend({
        sendFn: async () => 'sent-ok', label: 'ok', sizeBytes: 60 * 1024 * 1024, chatId: 'd@test',
        onDone: (res) => { doneArg = res; },
    });
    const bad = w.enqueueSend({
        sendFn: async () => { throw new Error('socket closed'); },
        label: 'bad', sizeBytes: 60 * 1024 * 1024, chatId: 'd@test',
        onError: (e) => { errArg = e; },
    });
    const [o1, o2] = await Promise.all([ok.done, bad.done]);
    assert.equal(o1.ok, true);
    assert.equal(o2.ok, false);
    assert.equal(doneArg, 'sent-ok');
    assert.match(String(errArg && errArg.message), /socket closed/);
    assert.equal(w.getStats().totalCompleted, 1);
    assert.equal(w.getStats().totalFailed, 1);
});

test('V80/U16-A2.3: queue full is the only rejection — the caller falls back to inline', () => {
    const w = new SenderWorker({ maxConcurrent: 1, maxQueue: 2 });
    const mk = (label) => w.enqueueSend({
        sendFn: async () => { await sleep(200); return label; },
        label, sizeBytes: 60 * 1024 * 1024, chatId: 'q@test',
    });
    // 1 running + 2 queued = full; the 4th is rejected.
    mk('one');
    mk('two');
    mk('three');
    const r = w.enqueueSend({
        sendFn: async () => 'four', label: 'four', sizeBytes: 60 * 1024 * 1024, chatId: 'q@test',
    });
    assert.equal(r.accepted, false, 'queue-full must reject the handoff');
    assert.equal(r.reason, 'worker-queue-full');
    assert.equal(w.getStats().totalRejected, 1);
});

test('V80/U16-A2.3: giant threshold is 50 MB (governor BIG_JOB_BYTES)', () => {
    assert.equal(GIANT_SEND_BYTES, 50 * 1024 * 1024, 'a send >= 50 MB is giant');
});
