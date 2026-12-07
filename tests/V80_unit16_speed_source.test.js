// v8.0 U16 A2 — tests/V80_unit16_speed_source.test.js
//
// A2.6 — speed truthfulness: no speed until 2 own ticks + a >= 2s
// window; clamp 200 MB/s; the "⚡ শেয়ার্ড ডাউনলোড" line.
// A2.7 — distinct source progress: 12-cell ▰/▱ bar, word stages
// with →, NO (n/6); createSourceProgressTracker.

const test = require('node:test');
const assert = require('node:assert/strict');

const pe = require('../lib/ui/progressEngine');

const CHAT = '120363000000000000@g.us';
function fakeSock() {
    const calls = [];
    return {
        calls,
        sendMessage: async (jid, msg, _opts) => {
            calls.push({ jid, msg });
            if (msg && msg.delete) return {};
            return { key: { id: `k${calls.length}`, remoteJid: jid } };
        },
    };
}

// --- gateSpeed (pure) ------------------------------------------------------

test('A2.6 — gateSpeed: 0 ticks → no speed, even for a huge instant', () => {
    assert.equal(pe.gateSpeed({ speedBps: 500 * 1024 * 1024, tickCount: 0, windowMs: 10000 }), 0);
    assert.equal(pe.gateSpeed({ speedBps: 500 * 1024 * 1024, tickCount: 1, windowMs: 10000 }), 0, '1 own tick is not enough');
});

test('A2.6 — gateSpeed: 2 ticks but a < 2s window → no speed', () => {
    assert.equal(pe.gateSpeed({ speedBps: 10 * 1024 * 1024, tickCount: 2, windowMs: 1500 }), 0);
    assert.equal(pe.gateSpeed({ speedBps: 10 * 1024 * 1024, tickCount: 2, windowMs: 1999 }), 0);
    assert.equal(pe.gateSpeed({ speedBps: 10 * 1024 * 1024, tickCount: 2, windowMs: 2000 }), 10 * 1024 * 1024, '2 ticks + exactly 2s → the speed shows');
});

test('A2.6 — gateSpeed: never above 200 MB/s', () => {
    assert.equal(pe.gateSpeed({ speedBps: 400 * 1024 * 1024, tickCount: 5, windowMs: 9000 }), 200 * 1000 * 1000);
    assert.equal(pe.gateSpeed({ speedBps: 200 * 1000 * 1000, tickCount: 5, windowMs: 9000 }), 200 * 1000 * 1000, 'exactly 200 MB/s passes');
    assert.equal(pe.gateSpeed({ speedBps: 0, tickCount: 5, windowMs: 9000 }), 0, 'no speed → no line');
    assert.equal(pe.SPEED_MAX_BPS, 200 * 1000 * 1000, 'the cap is decimal 200 MB/s (as rendered by fmtSize)');
});

// --- buildProgressText: shared-flight line ---------------------------------

test('A2.6 — buildProgressText: the ⚡ line only when sharedFlight', () => {
    const shared = pe.buildProgressText({ title: 'PUBG', step: 'download', pct: 40, received: 400, total: 1000, sharedFlight: true });
    assert.match(shared, /⚡ শেয়ার্ড ডাউনলোড/);
    const solo = pe.buildProgressText({ title: 'PUBG', step: 'download', pct: 40, received: 400, total: 1000 });
    assert.ok(!solo.includes('শেয়ার্ড'), 'a solo download never claims to be shared');
    // The (n/6) step counter is still there for MEDIA progress.
    assert.match(shared, /\(3\/6\)/);
});

// --- text tracker: the gate + the latch -------------------------------------

test('A2.6 — tracker: no speed line until 2 ticks + 2s; then it shows, clamped', async () => {
    const sock = fakeSock();
    let now = 1000000;
    const tracker = pe.createProgressTracker(sock, CHAT, { title: 'PUBG', now: () => now });
    await tracker.start('download');
    // Tick 1 at t=0 — no speed line (1 own tick).
    await tracker.tick(0, 1000000000);
    assert.ok(!tracker.text().includes('গতি:'), 'tick 1: no speed line');
    // Tick 2 at t=+1s — still no speed (window < 2s).
    now += 1000;
    await tracker.tick(100000000, 1000000000);
    assert.ok(!tracker.text().includes('গতি:'), 'tick 2 at 1s: no speed line yet');
    // Tick 3 at t=+3s, 1.2 GB in 2s = 600 MB/s instant → clamped to 200.
    now += 2000;
    await tracker.tick(1200000000, 2000000000);
    const text = tracker.text();
    assert.match(text, /গতি:/, 'tick 3 (2s window): the speed line shows');
    assert.match(text, /200\.0 MB\/s/, 'a 600 MB/s burst is clamped to 200 MB/s');
    assert.ok(!text.includes('600'), 'the fantasy speed never appears');
});

test('A2.6 — tracker: a shared tick latches the ⚡ line (it stays)', async () => {
    const sock = fakeSock();
    let now = 2000000;
    const tracker = pe.createProgressTracker(sock, CHAT, { title: 'PUBG', now: () => now });
    await tracker.start('download');
    await tracker.tick(100, 1000, false);
    assert.ok(!tracker.text().includes('শেয়ার্ড'), 'not shared yet');
    await tracker.tick(200, 1000, true);
    assert.match(tracker.text(), /⚡ শেয়ার্ড ডাউনলোড/, 'a shared tick latches the line');
    await tracker.tick(300, 1000, false);
    assert.match(tracker.text(), /⚡ শেয়ার্ড ডাউনলোড/, 'the line stays once shared');
});

// --- buildSourceProgressText (pure) -----------------------------------------

test('A2.7 — buildSourceProgressText: 12-cell bar, word stages with →, no (n/6)', () => {
    const t = pe.buildSourceProgressText({
        title: 'KernelsuOrg/KernelSU', step: 'clone',
        pct: 50, received: 5000000, total: 10000000, speedBps: 5 * 1024 * 1024,
    });
    assert.match(t, /^⌘ KernelsuOrg\/KernelSU/m, 'the repo is the title');
    assert.match(t, /খোঁজা → \*ক্লোন\* → প্যাক → পাঠানো/, 'word stages with →, current stage bold');
    assert.ok(!t.includes('/6)'), 'NO (n/6) step counter anywhere');
    assert.ok(!t.includes('(2/6)') && !t.includes('(3/6)'), 'no media-style counter');
    // 12-cell bar at 50%: exactly 6 ▰ + 6 ▱.
    const barLine = t.split('\n').find((l) => l.includes('▰') || l.includes('▱'));
    assert.ok(barLine, 'a bar line exists');
    const cells = (barLine.match(/[▰▱]/g) || []).length;
    assert.equal(cells, 12, `the source bar has 12 cells (got ${cells})`);
    assert.equal((barLine.match(/▰/g) || []).length, 6, '50% → 6 filled cells');
    assert.match(t, /গতি:/, 'the speed line renders when a (gated) speed is passed');
});

test('A2.7 — buildSourceProgressText: upload step has no bar; done has no counter', () => {
    const up = pe.buildSourceProgressText({ title: 'a/b', step: 'upload', received: 1000, total: 1000, elapsedSec: 12 });
    assert.match(up, /পাঠানো হচ্ছে/);
    assert.ok(!up.includes('▰') && !up.includes('/6)'), 'upload: no bar, no counter');
    const done = pe.buildSourceProgressText({ title: 'a/b', step: 'done' });
    assert.match(done, /সম্পন্ন/);
    assert.ok(!done.includes('/6)'), 'done: no counter');
    const shared = pe.buildSourceProgressText({ title: 'a/b', step: 'clone', pct: 10, received: 1, total: 10, sharedFlight: true });
    assert.match(shared, /⚡ শেয়ার্ড ডাউনলোড/);
});

// --- createSourceProgressTracker ---------------------------------------------

test('A2.7 — createSourceProgressTracker: mode source, stages, speed gate, finish', async () => {
    const sock = fakeSock();
    let now = 3000000;
    const tracker = pe.createSourceProgressTracker(sock, CHAT, { title: 'meta/flow', now: () => now });
    assert.equal(tracker.mode, 'source');
    assert.equal(tracker.step, 'search');
    const sent = await tracker.start('clone');
    assert.ok(sent && sent.key, 'start() sends the status message');
    assert.match(sock.calls[0].msg.text, /^⌘ meta\/flow/);
    assert.match(sock.calls[0].msg.text, /খোঁজা → \*ক্লোন\*/);
    assert.ok(!sock.calls[0].msg.text.includes('/6)'), 'no (n/6) in the live message');

    // Tick 1 — no speed line yet.
    await tracker.tick(1000000, 10000000);
    assert.ok(!tracker.text().includes('গতি:'), 'tick 1: no speed');
    // Tick 2 after 3s — the speed line appears.
    now += 3000;
    await tracker.tick(4000000, 10000000);
    assert.match(tracker.text(), /গতি:/, 'tick 2 after 3s: speed shows');

    // setStep moves the bold stage word.
    await tracker.setStep('pack');
    assert.equal(tracker.step, 'pack');
    assert.match(tracker.text(), /ক্লোন → \*প্যাক\* → পাঠানো/);

    // finish() deletes the status message (the START message's key).
    assert.equal(await tracker.finish(), true);
    assert.equal(tracker.done, true);
    assert.deepEqual(sock.calls[sock.calls.length - 1].msg.delete, sent.key);
});
