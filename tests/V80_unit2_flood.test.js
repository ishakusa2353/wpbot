'use strict';
/**
 * v8.0 U2 — owner zero-flood (tests/V80_unit2_flood.test.js).
 *
 * What this pins (audit §2 / §9 V8-U2):
 *  (a) Owner enqueue NEVER drops at saturation — per-chat pending cap
 *      (5) or global wait queue (60) — while a non-owner task in the
 *      same state DOES drop. Priority waiters are also served first.
 *  (b) The execMod heavy gate passes the owner when 2 heavy jobs are
 *      already active, and still refuses a non-owner with the exact
 *      Bengali busy text.
 *  (c) Non-owner behaviour unchanged: still drops at saturation, and
 *      main.js still sends the `মেসেজের চাপ বেশি` notice for a dropped
 *      non-owner message — while an owner message gets {priority:true}
 *      and NO notice.
 *  (d) .play / .video per-chat lock + global cap: owner bypasses both
 *      and takes NO slot (a later non-owner call in the same chat is
 *      still refused while the first non-owner job runs — the owner's
 *      finally must not release what it never took).
 *  (e) Progress-edit messages never enter the chat queue at all
 *      (progressEngine edits via direct sock.sendMessage) — verified
 *      from the module source; a fromMe echo that re-enters via upsert
 *      gets priority from the enqueue site (covered by (c)).
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. All chat
 * JIDs and the stub bot number are fake (1234567890-style); the real
 * owner JID is derived at runtime via mayaCore.getOwnerJid, never
 * written as a literal.
 */

// Test-isolated media dir + token store (never touch the real data/).
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'v80-u2-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

// Real queue engine FIRST (saved reference), so the fake injected below
// for main.js cannot shadow it.
const { ChatQueueEngine } = require('../lib/chatQueue');

// ── Fake chatQueue for main.js: simulates a saturated queue ──────────
// Non-priority tasks ALWAYS drop (saturation); priority tasks always
// pass. Records every call so the tests can assert which opts main.js
// passed. main.js's other touchpoint (chatQueue.setBypassNumbers) is
// stubbed as a no-op.
const fakeQueueSeen = [];
const fakeQueue = {
    enqueueChat: async (chatId, fn, opts) => {
        fakeQueueSeen.push({ chatId, priority: Boolean(opts?.priority) });
        if (opts?.priority) return { ok: true, priority: true };
        return { dropped: true, reason: 'u2-test-saturation' };
    },
    chatQueue: { setBypassNumbers: () => {} },
    getQueueStats: () => ({}),
};
const chatQueuePath = require.resolve('../lib/chatQueue');
require.cache[chatQueuePath] = {
    id: chatQueuePath,
    filename: chatQueuePath,
    loaded: true,
    exports: fakeQueue,
};

const main = require('../main');
const { getOwnerJid } = require('../lib/mayaCore');
const playCommand = require('../commands/play');
const videoCommand = require('../commands/video');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond, label, timeoutMs = 3000) {
    const start = Date.now();
    for (;;) {
        if (cond()) return;
        if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for: ${label}`);
        await sleep(10);
    }
}

function mockSock() {
    const calls = { sendMessage: [], relayMessage: [], uploads: 0 };
    let n = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            calls.sendMessage.push({ chatId, content, opts });
            return { key: { id, remoteJid: chatId } };
        },
        relayMessage: async (chatId, message, opts) => {
            calls.relayMessage.push({ chatId, message, opts });
            return { key: { id: `relay-${++n}` } };
        },
        waUploadToServer: async () => {
            calls.uploads += 1;
            return { mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' };
        },
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u2-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u2-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

const textOf = (c) => String(c?.content?.text || '');
const hasText = (calls, needle) => calls.sendMessage.some((c) => textOf(c).includes(needle));

test.after(() => {
    try { playCommand._clearTestDeps(); } catch {}
    try { videoCommand._clearTestDeps(); } catch {}
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// ─────────────────────────────────────────────────────────────────────
// (a) Queue engine — priority lane honours owner end to end
// ─────────────────────────────────────────────────────────────────────

test('V80/U2-A1: per-chat cap drops non-owner, never drops owner (priority)', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 2, maxGlobalConcurrent: 10, maxGlobalWaitQueue: 5, taskTimeoutMs: 10000 });
    try {
        let release;
        const gate = new Promise((r) => { release = r; });
        const t1 = engine.enqueue('u2-a1@test', async () => { await gate; return 't1'; });
        const t2 = engine.enqueue('u2-a1@test', async () => { await gate; return 't2'; });
        await waitFor(() => engine.getStats().totalEnqueued === 2, 'two tasks enqueued');
        const dropped = await engine.enqueue('u2-a1@test', async () => 't3');
        assert.equal(dropped?.dropped, true, '3rd non-priority task in a full chat must drop');
        assert.equal(dropped?.reason, 'per-chat-overflow');
        assert.equal(engine.getStats().totalDroppedOverflow, 1);
        // Owner task in the SAME saturated chat: never drops — it queues
        // behind the chain (per-chat order kept) and runs once it drains.
        const pri = engine.enqueue('u2-a1@test', async () => 'owner-ok', { priority: true });
        release();
        assert.equal(await pri, 'owner-ok', 'owner task must run, not drop');
        assert.equal(await t1, 't1');
        assert.equal(await t2, 't2');
        assert.equal(engine.getStats().totalDroppedOverflow, 1, 'owner enqueue adds no drop');
    } finally {
        engine.shutdown();
    }
});

test('V80/U2-A2: global wait queue full drops non-owner, owner takes a reserved slot at once', async () => {
    // v8.0 U16 A2.3 — lanes: these tasks are LIGHT (no heavy flag), so
    // the light lane cap (maxLightConcurrent) + light wait cap must be
    // set, not just the heavy cap (maxGlobalConcurrent).
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, maxGlobalConcurrent: 1, maxLightConcurrent: 1, maxGlobalWaitQueue: 2, maxLightWaitQueue: 2, taskTimeoutMs: 10000 });
    try {
        let release;
        const gate = new Promise((r) => { release = r; });
        const hold = engine.enqueue('u2-a2-hold@test', async () => { await gate; return 'hold'; });
        await waitFor(() => engine.getStats().activeGlobalSlots === 1, 'holder took the only slot');
        const w1 = engine.enqueue('u2-a2-w1@test', async () => 'w1');
        const w2 = engine.enqueue('u2-a2-w2@test', async () => 'w2');
        await waitFor(() => engine.getStats().waitingGlobalTasks === 2, 'two normal waiters queued');
        const dropped = await engine.enqueue('u2-a2-w3@test', async () => 'w3');
        assert.equal(dropped?.dropped, true, '3rd waiter past a full 60-cap wait queue must drop');
        assert.equal(dropped?.reason, 'global-saturated');
        // Owner task: the reserved priority lane (2 slots) is free, so it
        // runs AT ONCE — without waiting for the holder — and never drops.
        const pri = engine.enqueue('u2-a2-owner@test', async () => 'owner-ok', { priority: true });
        assert.equal(await Promise.race([pri, sleep(500).then(() => 'still-waiting')]), 'owner-ok', 'owner must run immediately on a reserved priority slot');
        release();
        assert.equal(await hold, 'hold');
        assert.equal(await w1, 'w1');
        assert.equal(await w2, 'w2');
    } finally {
        engine.shutdown();
    }
});

test('V80/U2-A2b: all slots full — owner waiter joins PAST the cap, never drops', async () => {
    // v8.0 U16 A2.3 — lanes: light tasks need the light lane caps.
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, maxGlobalConcurrent: 1, maxLightConcurrent: 1, maxGlobalWaitQueue: 2, maxLightWaitQueue: 2, taskTimeoutMs: 10000 });
    try {
        let releaseN, releaseP1, releaseP2;
        const gN = new Promise((r) => { releaseN = r; });
        const gP1 = new Promise((r) => { releaseP1 = r; });
        const gP2 = new Promise((r) => { releaseP2 = r; });
        const holdN = engine.enqueue('u2-a2b-n@test', async () => { await gN; return 'n'; });
        await waitFor(() => engine.getStats().activeGlobalSlots === 1, 'normal holder took its slot');
        const holdP1 = engine.enqueue('u2-a2b-p1@test', async () => { await gP1; return 'p1'; }, { priority: true });
        const holdP2 = engine.enqueue('u2-a2b-p2@test', async () => { await gP2; return 'p2'; }, { priority: true });
        await waitFor(() => engine.getStats().activeGlobalSlots === 3, 'all 3 slots taken (1 normal + 2 priority)');
        const w1 = engine.enqueue('u2-a2b-w1@test', async () => 'w1');
        const w2 = engine.enqueue('u2-a2b-w2@test', async () => 'w2');
        await waitFor(() => engine.getStats().waitingGlobalTasks === 2, 'wait queue at cap');
        const dropped = await engine.enqueue('u2-a2b-w3@test', async () => 'w3');
        assert.equal(dropped?.dropped, true, 'non-owner still drops past the cap');
        assert.equal(dropped?.reason, 'global-saturated');
        // Owner task: every slot full, so it JOINS the wait queue past
        // the cap (len 3 > 2) instead of dropping.
        const pri = engine.enqueue('u2-a2b-owner@test', async () => 'owner-ok', { priority: true });
        await waitFor(() => engine.getStats().waitingGlobalTasks === 3, 'owner waiter joins past the cap');
        // Freeing ONE priority slot serves the owner waiter first.
        releaseP1();
        assert.equal(await pri, 'owner-ok', 'owner waiter must run once a priority slot frees');
        releaseN(); releaseP2();
        assert.equal(await holdN, 'n');
        assert.equal(await holdP1, 'p1');
        assert.equal(await holdP2, 'p2');
        assert.equal(await w1, 'w1');
        assert.equal(await w2, 'w2');
    } finally {
        engine.shutdown();
    }
});

test('V80/U2-A3: priority waiter is served BEFORE normal waiters', async () => {
    // v8.0 U16 A2.3 — lanes: light tasks need the light lane caps.
    const engine = new ChatQueueEngine({ maxPendingPerChat: 10, maxGlobalConcurrent: 1, maxLightConcurrent: 1, maxGlobalWaitQueue: 10, maxLightWaitQueue: 10, taskTimeoutMs: 10000 });
    try {
        const order = [];
        let releaseN, releaseP1, releaseP2;
        const gN = new Promise((r) => { releaseN = r; });
        const gP1 = new Promise((r) => { releaseP1 = r; });
        const gP2 = new Promise((r) => { releaseP2 = r; });
        // Fill ALL slots (1 normal + 2 priority) so both waiters must queue.
        const holdN = engine.enqueue('u2-a3-hold@test', async () => { await gN; return 'hold'; });
        await waitFor(() => engine.getStats().activeGlobalSlots === 1, 'holder took the normal slot');
        const holdP1 = engine.enqueue('u2-a3-p1@test', async () => { await gP1; return 'p1'; }, { priority: true });
        const holdP2 = engine.enqueue('u2-a3-p2@test', async () => { await gP2; return 'p2'; }, { priority: true });
        await waitFor(() => engine.getStats().activeGlobalSlots === 3, 'all slots taken');
        const w = engine.enqueue('u2-a3-w@test', async () => { order.push('W'); return 'w'; });
        await waitFor(() => engine.getStats().waitingGlobalTasks === 1, 'normal waiter queued');
        const p = engine.enqueue('u2-a3-p@test', async () => { order.push('P'); return 'p'; }, { priority: true });
        await waitFor(() => engine.getStats().waitingGlobalTasks === 2, 'priority waiter queued behind it');
        // Freeing a priority slot serves the priority waiter first.
        releaseP1();
        assert.equal(await p, 'p');
        releaseN(); releaseP2();
        assert.equal(await holdN, 'hold');
        assert.equal(await holdP1, 'p1');
        assert.equal(await holdP2, 'p2');
        assert.equal(await w, 'w');
        assert.deepEqual(order, ['P', 'W'], 'priority waiter must run before the normal waiter');
    } finally {
        engine.shutdown();
    }
});

test('V80/U2-A4: progress-edit messages never enter the chat queue', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ui', 'progressEngine.js'), 'utf8');
    assert.ok(!/enqueueChat|chatQueue/.test(src), 'progressEngine must not route edits through chatQueue');
    assert.ok(/edit: key/.test(src), 'progress edits go via direct sock.sendMessage({edit:key})');
});

// ─────────────────────────────────────────────────────────────────────
// (b) execMod heavy gate — owner fast path
// ─────────────────────────────────────────────────────────────────────

test('V80/U2-B1: heavy gate passes owner at 2/2 jobs, still refuses non-owner', async () => {
    const { sock, calls } = mockSock();
    const { execMod } = main;
    assert.equal(typeof execMod, 'function', 'main must export execMod (U2 test hook)');
    let releaseHeavy;
    const heavyGate = new Promise((r) => { releaseHeavy = r; });
    const blockFn = async () => { await heavyGate; return 'heavy-done'; };
    const chatId = 'u2-heavy@test';
    // Two non-owner heavy jobs take both slots.
    const job1 = execMod('video', null, blockFn, sock, chatId, mockMessage('.video x'), '.video', { heavy: true });
    const job2 = execMod('video', null, blockFn, sock, chatId, mockMessage('.video y'), '.video', { heavy: true });
    await sleep(50);
    // Owner via the router flag passes…
    const ownerFlag = await execMod('video', null, async () => 'owner-done', sock, chatId, mockMessage('.video z'), '.video', { heavy: true, owner: true });
    assert.equal(ownerFlag, true, 'owner (flag) must pass the heavy gate at 2/2');
    // …and so does the owner via message derivation (fromMe, no flag)…
    const ownerDerived = await execMod('video', null, async () => 'owner-done-2', sock, chatId, mockMessage('.video w', { fromMe: true }), '.video', { heavy: true });
    assert.equal(ownerDerived, true, 'owner (fromMe derivation) must pass the heavy gate at 2/2');
    // …while a non-owner is refused with the exact busy text.
    const refused = await execMod('video', null, async () => 'must-not-run', sock, chatId, mockMessage('.video v'), '.video', { heavy: true });
    assert.equal(refused, false, 'non-owner must be refused at 2/2');
    assert.ok(hasText(calls, 'অন্য একটি মিডিয়া কাজ চলছে'), 'non-owner refusal sends the exact busy text');
    releaseHeavy();
    assert.equal(await job1, true);
    assert.equal(await job2, true);
});

test('V80/U2-B2: heavy gate still admits a non-owner when a slot is free', async () => {
    const { sock } = mockSock();
    const ok = await main.execMod('video', null, async () => 'done', sock, 'u2-heavy-free@test', mockMessage('.video x'), '.video', { heavy: true });
    assert.equal(ok, true, 'non-owner heavy job must run when slots are free');
});

// ─────────────────────────────────────────────────────────────────────
// (c) Enqueue site + drop notice wiring (main.handleMessages, fake queue)
// ─────────────────────────────────────────────────────────────────────

test('V80/U2-C1: non-owner drop still gets the notice, owner gets priority + no notice', async () => {
    const { sock, calls } = mockSock();
    const ownerJid = getOwnerJid(sock);
    assert.ok(ownerJid && ownerJid.endsWith('@s.whatsapp.net'), 'owner JID derives from the stub sock');

    // 1) Non-owner message: fake queue drops it → notice must arrive.
    fakeQueueSeen.length = 0;
    const userChat = 'u2-c1-user@s.whatsapp.net';
    await main.handleMessages(sock, { messages: [mockMessage('hello', { remoteJid: userChat })] });
    assert.equal(fakeQueueSeen.length, 1, 'one enqueue attempt');
    assert.equal(fakeQueueSeen[0].priority, false, 'non-owner enqueues WITHOUT priority');
    assert.ok(hasText(calls, 'মেসেজের চাপ বেশি'), 'dropped non-owner message still gets the flood notice');

    // 2) Owner DM (chatId === ownerJid): priority + NO notice.
    fakeQueueSeen.length = 0;
    const beforeOwner = calls.sendMessage.length;
    await main.handleMessages(sock, { messages: [mockMessage('.ping', { remoteJid: ownerJid })] });
    assert.equal(fakeQueueSeen.length, 1, 'one enqueue attempt');
    assert.equal(fakeQueueSeen[0].priority, true, 'owner DM enqueues WITH priority');
    assert.equal(calls.sendMessage.length, beforeOwner, 'owner DM gets NO flood notice');

    // 3) Owner's own send in someone else's DM (fromMe): priority + NO notice.
    fakeQueueSeen.length = 0;
    const beforeFromMe = calls.sendMessage.length;
    await main.handleMessages(sock, { messages: [mockMessage('.ping', { fromMe: true, remoteJid: 'u2-c1-other@s.whatsapp.net' })] });
    assert.equal(fakeQueueSeen.length, 1, 'one enqueue attempt');
    assert.equal(fakeQueueSeen[0].priority, true, 'fromMe enqueues WITH priority');
    assert.equal(calls.sendMessage.length, beforeFromMe, 'fromMe message gets NO flood notice');

    // 4) Owner's own send in a group (fromMe): still the owner — priority.
    fakeQueueSeen.length = 0;
    const beforeGroup = calls.sendMessage.length;
    await main.handleMessages(sock, { messages: [mockMessage('.ping', { fromMe: true, remoteJid: 'u2-c1-group@g.us' })] });
    assert.equal(fakeQueueSeen.length, 1, 'one enqueue attempt');
    assert.equal(fakeQueueSeen[0].priority, true, 'fromMe in a group is still the owner — priority');
    assert.equal(calls.sendMessage.length, beforeGroup, 'fromMe group message gets NO flood notice');
});

// ─────────────────────────────────────────────────────────────────────
// (d) .play locks — owner bypasses per-chat lock + global cap, takes no slot
// ─────────────────────────────────────────────────────────────────────

function makePlayStubs() {
    const searchCalls = [];
    const fetchCalls = [];
    const gates = new Map(); // query -> { promise, release }
    const gateFor = (query) => {
        if (!gates.has(query)) {
            let release;
            const promise = new Promise((r) => { release = r; });
            gates.set(query, { promise, release });
        }
        return gates.get(query);
    };
    const dummyMp3 = path.join(TMP_ROOT, 'dummy.mp3');
    fs.writeFileSync(dummyMp3, Buffer.from('ID3' + 'x'.repeat(100)));
    return {
        searchCalls, fetchCalls, gates, gateFor,
        deps: {
            mediaResolve: {
                searchYouTube: async (query) => {
                    searchCalls.push(query);
                    return [{ url: `https://www.youtube.com/watch?v=stub-${query.length}`, title: query, timestamp: '3:00', views: '1', author: 'Tester', thumbnail: '' }];
                },
                normalizeSearchItem: (v) => v,
                formatResolveError: () => 'test error',
            },
            audioEngine: {
                fetchAudio: async ({ query }) => {
                    fetchCalls.push(query);
                    await gateFor(query).promise;
                    return { filePath: dummyMp3, sizeBytes: 12345, mime: 'audio/mpeg', provider: 'Stub', title: query, cleanupFile: async () => {} };
                },
            },
        },
    };
}

test('V80/U2-D1: .play global cap refuses non-owner, owner passes + takes no slot', async () => {
    const stubs = makePlayStubs();
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock: sockA, calls: callsA } = mockSock();
        const { sock: sockB, calls: callsB } = mockSock();
        const { sock: sockC, calls: callsC } = mockSock();
        const { sock: sockD, calls: callsD } = mockSock();
        void callsA; void callsB; void callsD;
        // Two non-owner jobs take both global slots (MAX_GLOBAL_PLAYS = 2).
        const jobA = playCommand(sockA, 'u2-play-a@test', mockMessage('.play doc Song A'));
        const jobB = playCommand(sockB, 'u2-play-b@test', mockMessage('.play doc Song B'));
        await waitFor(() => stubs.fetchCalls.length === 2, 'two non-owner plays reached fetchAudio');
        // Third non-owner: refused at the global cap, never reaches download.
        await playCommand(sockC, 'u2-play-c@test', mockMessage('.play doc Song C'));
        assert.ok(hasText(callsC, 'এখন অন্য চ্যাটে গান ডাউনলোড হচ্ছে'), '3rd non-owner gets the global-cap refusal');
        assert.ok(!stubs.fetchCalls.includes('Song C'), 'refused non-owner never reaches fetchAudio');
        // Owner (fromMe): passes the cap AND reaches the download.
        const jobD = playCommand(sockD, 'u2-play-d@test', mockMessage('.play doc Song D', { fromMe: true }));
        await waitFor(() => stubs.fetchCalls.includes('Song D'), 'owner play reached fetchAudio past the cap');
        assert.ok(!hasText(callsD, 'এখন অন্য চ্যাটে গান ডাউনলোড হচ্ছে'), 'owner never gets the cap refusal');
        // Release everything; all three real jobs complete…
        for (const g of stubs.gates.values()) g.release();
        await jobA; await jobB; await jobD;
        // …and the slots are back: a fresh non-owner job proceeds.
        const { sock: sockE, calls: callsE } = mockSock();
        const jobE = playCommand(sockE, 'u2-play-a@test', mockMessage('.play doc Song E'));
        await waitFor(() => stubs.fetchCalls.includes('Song E'), 'fresh non-owner play proceeds after release');
        stubs.gateFor('Song E').release();
        await jobE;
        assert.ok(!hasText(callsE, 'এখন অন্য চ্যাটে গান ডাউনলোড হচ্ছে'), 'fresh job is not refused after slots free');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U2-D2: .play per-chat lock refuses non-owner, owner passes, lock survives owner', async () => {
    const stubs = makePlayStubs();
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const chatId = 'u2-play-lock@test';
        const jobA = playCommand(sock, chatId, mockMessage('.play doc Song A'));
        await waitFor(() => stubs.fetchCalls.includes('Song A'), 'first play took the per-chat lock');
        // Second non-owner call in the SAME chat: per-chat refusal.
        await playCommand(sock, chatId, mockMessage('.play doc Song B'));
        assert.ok(hasText(calls, 'এই চ্যাটে ইতিমধ্যে একটি গান প্রস্তুত হচ্ছে'), '2nd non-owner in same chat gets the per-chat refusal');
        assert.ok(!stubs.fetchCalls.includes('Song B'), 'refused call never reaches fetchAudio');
        // Owner in the SAME chat: bypasses the per-chat lock.
        const jobOwner = playCommand(sock, chatId, mockMessage('.play doc Song C', { fromMe: true }));
        await waitFor(() => stubs.fetchCalls.includes('Song C'), 'owner play bypassed the per-chat lock');
        // Owner finishes FIRST — the non-owner lock must survive: a
        // further non-owner call is STILL refused while job A runs
        // (proves the owner's finally did not release what it never took).
        stubs.gateFor('Song C').release();
        await jobOwner;
        await playCommand(sock, chatId, mockMessage('.play doc Song D'));
        assert.ok(hasText(calls, 'এই চ্যাটে ইতিমধ্যে একটি গান প্রস্তুত হচ্ছে'), 'lock survives the owner finishing first');
        assert.ok(!stubs.fetchCalls.includes('Song D'), 'still-locked call never reaches fetchAudio');
        // Release the first job; the lock frees for real.
        stubs.gateFor('Song A').release();
        await jobA;
        const jobE = playCommand(sock, chatId, mockMessage('.play doc Song E'));
        await waitFor(() => stubs.fetchCalls.includes('Song E'), 'lock frees after the first job ends');
        stubs.gateFor('Song E').release();
        await jobE;
    } finally {
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (e) .video locks — same guarantees as .play
// ─────────────────────────────────────────────────────────────────────

function makeVideoStubs() {
    const previewCalls = [];
    const fetchCalls = [];
    const gates = new Map();
    const gateFor = (title) => {
        if (!gates.has(title)) {
            let release;
            const promise = new Promise((r) => { release = r; });
            gates.set(title, { promise, release });
        }
        return gates.get(title);
    };
    const dummyMp4 = path.join(TMP_ROOT, 'dummy.mp4');
    fs.writeFileSync(dummyMp4, Buffer.alloc(2048, 0x42));
    return {
        previewCalls, fetchCalls, gates, gateFor,
        deps: {
            searchPreview: async (query) => {
                previewCalls.push(query);
                return { url: 'https://www.youtube.com/watch?v=stubvideo', id: 'stubvideo', title: query, timestamp: '4:32', views: '1M', ago: '', author: 'Tester', thumbnail: '', uploadDate: '01 Dec 2026' };
            },
            fetchFormats: async () => ({
                title: 'Stub Video', uploadDate: '01 Dec 2026', durationSec: 272,
                formats: [{ formatId: '18', quality: '360p', height: 360, ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', hasAudio: true, filesize: 8000000, sizeText: '7.6 MB' }],
            }),
            videoEngine: {
                fetchVideo: async ({ title }) => {
                    fetchCalls.push(title);
                    await gateFor(title).promise;
                    return { kind: 'video', filePath: dummyMp4, sizeBytes: 8000000, mime: 'video/mp4', provider: 'Stub', title, quality: '360p', remuxed: false, cacheHit: false, cleanupFile: async () => {} };
                },
            },
        },
    };
}

test('V80/U2-E1: .video global cap refuses non-owner, owner passes + takes no slot', async () => {
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock: sockA } = mockSock();
        const { sock: sockB } = mockSock();
        const { sock: sockC, calls: callsC } = mockSock();
        const { sock: sockD, calls: callsD } = mockSock();
        const jobA = videoCommand(sockA, 'u2-video-a@test', mockMessage('.video Clip A'));
        const jobB = videoCommand(sockB, 'u2-video-b@test', mockMessage('.video Clip B'));
        await waitFor(() => stubs.fetchCalls.length === 2, 'two non-owner videos reached fetchVideo');
        await videoCommand(sockC, 'u2-video-c@test', mockMessage('.video Clip C'));
        assert.ok(hasText(callsC, 'এখন অন্য চ্যাটে ভিডিও ডাউনলোড হচ্ছে'), '3rd non-owner gets the global-cap refusal');
        assert.ok(!stubs.fetchCalls.includes('Clip C'), 'refused non-owner never reaches fetchVideo');
        const jobD = videoCommand(sockD, 'u2-video-d@test', mockMessage('.video Clip D', { fromMe: true }));
        await waitFor(() => stubs.fetchCalls.includes('Clip D'), 'owner video reached fetchVideo past the cap');
        assert.ok(!hasText(callsD, 'এখন অন্য চ্যাটে ভিডিও ডাউনলোড হচ্ছে'), 'owner never gets the cap refusal');
        for (const g of stubs.gates.values()) g.release();
        await jobA; await jobB; await jobD;
        const { sock: sockE, calls: callsE } = mockSock();
        const jobE = videoCommand(sockE, 'u2-video-a@test', mockMessage('.video Clip E'));
        await waitFor(() => stubs.fetchCalls.includes('Clip E'), 'fresh non-owner video proceeds after release');
        stubs.gateFor('Clip E').release();
        await jobE;
        assert.ok(!hasText(callsE, 'এখন অন্য চ্যাটে ভিডিও ডাউনলোড হচ্ছে'), 'fresh job is not refused after slots free');
    } finally {
        videoCommand._clearTestDeps();
    }
});

test('V80/U2-E2: .video per-chat lock refuses non-owner, owner passes, lock survives owner', async () => {
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const chatId = 'u2-video-lock@test';
        const jobA = videoCommand(sock, chatId, mockMessage('.video Clip A'));
        await waitFor(() => stubs.fetchCalls.includes('Clip A'), 'first video took the per-chat lock');
        await videoCommand(sock, chatId, mockMessage('.video Clip B'));
        assert.ok(hasText(calls, 'এই চ্যাটে ইতিমধ্যে একটি ভিডিও প্রস্তুত হচ্ছে'), '2nd non-owner in same chat gets the per-chat refusal');
        assert.ok(!stubs.fetchCalls.includes('Clip B'), 'refused call never reaches fetchVideo');
        const jobOwner = videoCommand(sock, chatId, mockMessage('.video Clip C', { fromMe: true }));
        await waitFor(() => stubs.fetchCalls.includes('Clip C'), 'owner video bypassed the per-chat lock');
        stubs.gateFor('Clip C').release();
        await jobOwner;
        await videoCommand(sock, chatId, mockMessage('.video Clip D'));
        assert.ok(hasText(calls, 'এই চ্যাটে ইতিমধ্যে একটি ভিডিও প্রস্তুত হচ্ছে'), 'lock survives the owner finishing first');
        assert.ok(!stubs.fetchCalls.includes('Clip D'), 'still-locked call never reaches fetchVideo');
        stubs.gateFor('Clip A').release();
        await jobA;
        const jobE = videoCommand(sock, chatId, mockMessage('.video Clip E'));
        await waitFor(() => stubs.fetchCalls.includes('Clip E'), 'lock frees after the first job ends');
        stubs.gateFor('Clip E').release();
        await jobE;
    } finally {
        videoCommand._clearTestDeps();
    }
});
