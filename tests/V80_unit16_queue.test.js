// v8.0 U16 A2 — tests/V80_unit16_queue.test.js
//
// A2.1 — REAL queueing (overflow = queue, not drop; position message);
// A2.2 — caps (10 normal + 2 priority, per-chat heavy 2, wait queue 120);
// A2.3 — light/heavy lanes + sender worker handoff (light overtakes heavy);
// A2.2 — memory backpressure (heavy jobs wait while RSS > 75%).
//
// Every engine is built with a small customConfig (fast, deterministic)
// and shut down in after() so no sweep timer keeps the process alive.

const test = require('node:test');
const assert = require('node:assert/strict');

const { ChatQueueEngine } = require('../lib/chatQueue');
const governor = require('../lib/media/resourceGovernor');
const _origMemoryPressure = governor.memoryPressure;

const engines = [];
function mkEngine(cfg) {
    const e = new ChatQueueEngine(cfg);
    engines.push(e);
    return e;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test.after(() => {
    for (const e of engines) {
        try { e.shutdown(); } catch {}
    }
    // Restore the governor's probe if a test stubbed it (never delete it).
    governor.memoryPressure = _origMemoryPressure;
});

test('A2.2 — defaults: 10 normal + 2 priority (total 12), per-chat 8, wait 120', () => {
    const e = mkEngine({});
    assert.equal(e.config.maxGlobalConcurrent, 10, 'heavy+light normal cap is 10');
    assert.equal(e.config.maxPriorityConcurrent, 2, 'priority cap is 2');
    assert.equal(e.config.maxLightConcurrent, 6, 'light lane cap is 6');
    assert.equal(e.config.maxPendingPerChat, 8, 'per-chat cap is 8');
    assert.equal(e.config.maxGlobalWaitQueue, 120, 'wait queue cap is 120');
    assert.equal(e.config.maxHeavyPerChat, 2, 'per-chat heavy cap is 2');
    assert.equal(e.config.waitNoticeMs, 10000, 'wait notice after ~10s');
});

test('A2.1 — overflow becomes queueing: 4 heavy jobs all run, FIFO, none dropped', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 2, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    const startOrder = [];
    const mkTask = (n) => async () => {
        startOrder.push(n);
        await sleep(60);
        return n;
    };
    const results = await Promise.all([
        e.enqueue('q1@test', mkTask(1), { heavy: true }),
        e.enqueue('q2@test', mkTask(2), { heavy: true }),
        e.enqueue('q3@test', mkTask(3), { heavy: true }),
        e.enqueue('q4@test', mkTask(4), { heavy: true }),
    ]);
    assert.deepEqual(results, [1, 2, 3, 4], 'all four complete (none dropped)');
    assert.deepEqual(startOrder, [1, 2, 3, 4], 'lane grants in FIFO order');
    assert.equal(e.metrics.totalDroppedOverflow, 0, 'zero overflow drops');
});

test('A2.1 — waiting job gets ONE position message (onWait) with N >= 1', async () => {
    // waitNoticeMs is clamped to a 1000 ms minimum (production notice is
    // ~10s), so the blocker must outlive the notice for it to fire.
    const e = mkEngine({ maxGlobalConcurrent: 1, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    const blocker = e.enqueue('w1@test', async () => { await sleep(1600); return 'blocker'; }, { heavy: true });
    const positions = [];
    const waiter = e.enqueue('w2@test', async () => 'waiter', {
        heavy: true,
        onWait: (pos) => { positions.push(pos); },
    });
    const [b, w] = await Promise.all([blocker, waiter]);
    assert.equal(b, 'blocker');
    assert.equal(w, 'waiter');
    assert.equal(positions.length, 1, 'exactly one position message per job');
    assert.ok(positions[0] >= 1, `position is >= 1 (got ${positions[0]})`);
});

test('A2.2 — priority never drops and never waits behind a full heavy queue', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 1, maxGlobalWaitQueue: 1, waitNoticeMs: 1000 });
    const blocker = e.enqueue('p1@test', async () => { await sleep(120); return 'blocker'; }, { heavy: true });
    const firstWaiter = e.enqueue('p2@test', async () => 'first-waiter', { heavy: true });
    const secondWaiter = e.enqueue('p3@test', async () => 'second-waiter', { heavy: true });
    // The priority job arrives AFTER the wait queue is full — it must
    // still run (its own lane), never drop.
    const priority = e.enqueue('p4@test', async () => 'owner', { priority: true });
    const [b, fw, sw, pr] = await Promise.all([blocker, firstWaiter, secondWaiter, priority]);
    assert.equal(b, 'blocker');
    assert.equal(fw, 'first-waiter', 'first waiter queues (wait queue has 1 slot)');
    assert.ok(sw && sw.dropped === true && sw.reason === 'global-saturated', 'second waiter drops (wait queue full — last resort only)');
    assert.equal(pr, 'owner', 'priority job runs even when the heavy wait queue is full');
});

test('A2.2 — per-chat heavy cap 2: the 3rd heavy slot for a chat waits', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 5, maxHeavyPerChat: 2, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    const l1 = await e.acquireSlot('heavy', 'cap@test');
    const l2 = await e.acquireSlot('heavy', 'cap@test');
    assert.equal(l1, 'heavy');
    assert.equal(l2, 'heavy', 'a chat may hold 2 heavy slots');
    let thirdResolved = false;
    const p3 = e.acquireSlot('heavy', 'cap@test');
    p3.then(() => { thirdResolved = true; });
    await sleep(60);
    assert.equal(thirdResolved, false, 'the 3rd heavy slot for the same chat waits');
    e.releaseSlot('heavy', 'cap@test');
    const l3 = await p3;
    assert.equal(l3, 'heavy', 'the 3rd slot is granted after a release');
    e.releaseSlot('heavy', 'cap@test');
    e.releaseSlot('heavy', 'cap@test');
    const stats = e.getStats();
    assert.equal(stats.activeHeavySlots, 0, 'all heavy slots released');
});

test('A2.3 — light overtakes heavy: a small job runs while a giant send blocks the heavy lane', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 1, maxLightConcurrent: 2, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    let heavyFinished = false;
    const heavy = e.enqueue('h1@test', async () => { await sleep(300); heavyFinished = true; return 'heavy'; }, { heavy: true });
    await sleep(30); // let the heavy job take the only heavy slot
    const lightStart = Date.now();
    const light = e.enqueue('l1@test', async () => 'light', { heavy: false });
    const lightResult = await Promise.race([light, sleep(200).then(() => 'TIMEOUT')]);
    assert.equal(lightResult, 'light', 'the light job finishes while the heavy job is still running');
    assert.ok(Date.now() - lightStart < 200, 'the light job did not wait for the heavy lane');
    assert.equal(heavyFinished, false, 'the heavy job is still running when the light job finishes');
    assert.equal(await heavy, 'heavy');
});

test('A2.2 — heavy cap respected: peak concurrent heavy never exceeds the cap', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 2, maxGlobalWaitQueue: 10, waitNoticeMs: 1000 });
    let current = 0;
    let peak = 0;
    const mkTask = (n) => async () => {
        current++;
        if (current > peak) peak = current;
        await sleep(80);
        current--;
        return n;
    };
    const results = await Promise.all([
        e.enqueue('c1@test', mkTask(1), { heavy: true }),
        e.enqueue('c2@test', mkTask(2), { heavy: true }),
        e.enqueue('c3@test', mkTask(3), { heavy: true }),
        e.enqueue('c4@test', mkTask(4), { heavy: true }),
        e.enqueue('c5@test', mkTask(5), { heavy: true }),
        e.enqueue('c6@test', mkTask(6), { heavy: true }),
    ]);
    assert.deepEqual(results, [1, 2, 3, 4, 5, 6], 'all six complete');
    assert.ok(peak <= 2, `peak concurrent heavy is ${peak}, never above the cap 2`);
});

test('A2.2 — getStats reports the lane breakdown', async () => {
    const e = mkEngine({ maxGlobalConcurrent: 1, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    const p = e.enqueue('s1@test', async () => { await sleep(80); return 'ok'; }, { heavy: true });
    await sleep(20);
    const stats = e.getStats();
    assert.equal(stats.activeHeavySlots, 1, 'one heavy slot active');
    assert.equal(stats.activeLightSlots, 0, 'no light slot active');
    assert.equal(stats.activePrioritySlots, 0, 'no priority slot active');
    assert.equal(stats.activeGlobalSlots, 1, 'aggregate still counts all lanes');
    assert.equal(await p, 'ok');
});

test('A2.2 — memory backpressure: a heavy job waits while RSS > 75%, runs when clear', async () => {
    const orig = governor.memoryPressure;
    governor.memoryPressure = () => ({ pressured: true, rss: 999, limit: 1000, threshold: 750, fraction: 0.75 });
    const e = mkEngine({ maxGlobalConcurrent: 2, maxGlobalWaitQueue: 5, waitNoticeMs: 1000 });
    let started = false;
    const p = e.enqueue('m1@test', async () => { started = true; return 'ok'; }, { heavy: true });
    await sleep(80);
    assert.equal(started, false, 'the heavy job does not start while memory is pressured');
    // Pressure clears — the 5s re-pump grants the slot.
    governor.memoryPressure = orig;
    const result = await Promise.race([p, sleep(9000).then(() => 'TIMEOUT')]);
    assert.equal(result, 'ok', 'the heavy job runs once memory pressure clears');
    assert.equal(started, true);
});
