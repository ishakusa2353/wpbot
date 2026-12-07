'use strict';
/**
 * v8.0 U16 A1.7 — lease object-granularity (tests/V80_unit16_lease.test.js).
 *
 * BUG G (live 2026-12-03 Banjaara "Failed: canceled"): all three
 * cancel/abort sites acted on the CURRENT registry entry BY CHAT ID —
 * main.js execMod timeout-catch (abortJobLease), execMod finally
 * (cancelJobLease), and the enqueue post-return cancel. A LATER message
 * in the same chat overwrites the registry entry, so a completing job's
 * finally could abort a DIFFERENT still-running job's lease, and a
 * dropped message's install+cancel could leave a handler reading an
 * already-aborted lease from the registry. The fix: abort/cancel the
 * lease OBJECT the job itself holds (_jobLease / _leaseAtStart in
 * execMod, the local _jobLease at the enqueue site), and restore the
 * previous live lease into the registry on drop.
 *
 * What this pins (mediaTimeout level — the semantics the fix relies on):
 *  (1) MOVIE-LEO U-M7b (2026-12-06, design §13.3) — installing lease B
 *      while A is LIVE does NOT overwrite the registry: installJobLease
 *      returns the ADOPTED live lease A (jobLease still returns A), so a
 *      guard abort hits the RUNNING download's lease — the old overwrite
 *      let tap 2 replace job 1's lease, and the guard's abort went to the
 *      wrong lease object while the real download ran on unkillable.
 *      A.cancel()/A.abort() settle A; only then does installing B return
 *      B. (The Bug G object-granularity still holds: cancelling A never
 *      touches a DIFFERENT live lease — B is simply never installed
 *      while A lives.)
 *  (2) jobLease/jobLeaseSignal always return the CURRENT registry entry.
 *  (3) a settled/cancelled lease's heartbeat() is a no-op (does not
 *      re-arm the stall timer or change lastBeatAt).
 *  (4) heartbeat re-arms the stall timer (heartbeat every 300ms for
 *      1.5s → not aborted); one heartbeat then silence past stallMs →
 *      aborted with reason 'lease-stall'.
 *  (5) main.js + index.js wiring (static, same pattern as the S7 wiring
 *      tests): execMod aborts/cancels the job's OWN lease object,
 *      the enqueue site cancels only its local lease and restores the
 *      previous live lease on drop, the ask interception + .dash line +
 *      inbound-stats wiring exist.
 *
 * No network, no live WhatsApp. All JIDs are fake test domains.
 * stallMs clamps to a 1000ms minimum (mediaTimeout.js), so the timing
 * tests use 1000ms windows with generous margins.
 */

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const mediaTimeout = require('../lib/mediaTimeout');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function uniqueChat(tag) {
    return `u16-lease-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test`;
}

// ─────────────────────────────────────────────────────────────────────
// (1) object-granularity: cancelling A never touches B
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-L1: live lease থাকলে install overwrite নয় — adopted A-ই ফেরে', () => {
    const chatId = uniqueChat('l1');
    const a = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    const b = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    try {
        assert.equal(mediaTimeout.installJobLease(chatId, a), a, 'প্রথম install-এ A বসে');
        assert.equal(mediaTimeout.jobLease(chatId), a, 'registry holds A');
        assert.equal(mediaTimeout.installJobLease(chatId, b), a, 'A live থাকতে B install করলে adopted A-ই ফেরে (overwrite নয় — U-M7b)');
        assert.equal(mediaTimeout.jobLease(chatId), a, 'registry এখনো A ধরে — B কখনো বসেনি');
        assert.equal(mediaTimeout.jobLeaseSignal(chatId), a.signal, 'jobLeaseSignal returns A’s signal');
        a.cancel('job-done');
        assert.equal(a.signal.aborted, true, 'A itself is cancelled');
        assert.equal(b.signal.aborted, false, 'B survives A.cancel() — B কখনো install-ই হয়নি');
        // A settle-এর পর B install করলে B-ই বসে।
        assert.equal(mediaTimeout.installJobLease(chatId, b), b, 'A settle-এর পর B install হয়');
        assert.equal(mediaTimeout.jobLease(chatId), b, 'registry holds B after A settles');
    } finally {
        try { a.cancel(); } catch {}
        try { b.cancel(); } catch {}
    }
});

test('V80/U16-L2: A.abort() — adopted lease-ই abort হয়, B অক্ষত (timeout path)', () => {
    const chatId = uniqueChat('l2');
    const a = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    const b = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    try {
        mediaTimeout.installJobLease(chatId, a);
        assert.equal(mediaTimeout.installJobLease(chatId, b), a, 'B install করলে adopted A ফেরে');
        a.abort('exec-timeout');
        assert.equal(a.signal.aborted, true, 'A itself is aborted');
        assert.equal(a.signal.reason, 'exec-timeout', 'A carries the abort reason');
        assert.equal(b.signal.aborted, false, 'B survives A.abort() — B কখনো install-ই হয়নি');
        assert.equal(mediaTimeout.jobLease(chatId), null, 'A settle-এ registry খালি হয় (B বসেনি)');
    } finally {
        try { a.cancel(); } catch {}
        try { b.cancel(); } catch {}
    }
});

test('V80/U16-L3: by-chatId helpers still act on the CURRENT entry only (documented, not removed)', () => {
    const chatId = uniqueChat('l3');
    const a = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    const b = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    try {
        mediaTimeout.installJobLease(chatId, a);
        assert.equal(mediaTimeout.installJobLease(chatId, b), a, 'B install করলে adopted A ফেরে');
        // cancelJobLease(chatId) cancels A (the current entry) — the
        // helper keeps its by-chatId meaning for the sites that genuinely
        // mean "the current job"; execMod/enqueue no longer use it.
        assert.equal(mediaTimeout.cancelJobLease(chatId), true);
        assert.equal(a.signal.aborted, true, 'current entry A is cancelled');
        assert.equal(b.signal.aborted, false, 'never-installed B is untouched by the by-chatId cancel');
        assert.equal(mediaTimeout.jobLease(chatId), null, 'registry entry cleared once the current lease settles');
    } finally {
        try { a.cancel(); } catch {}
        try { b.cancel(); } catch {}
    }
});

// ─────────────────────────────────────────────────────────────────────
// (3)(4) heartbeat semantics — the A1.7d resolver heartbeat relies on these
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-L4: a settled lease’s heartbeat() is a no-op (no resurrection)', async () => {
    const chatId = uniqueChat('l4');
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 60000, stallMs: 1000 });
    mediaTimeout.installJobLease(chatId, lease);
    lease.heartbeat(100);
    const beatAt = lease.lastBeatAt;
    assert.ok(beatAt > 0, 'first heartbeat recorded');
    lease.cancel('job-done');
    assert.equal(lease.signal.aborted, true, 'cancelled');
    lease.heartbeat(200);
    assert.equal(lease.lastBeatAt, beatAt, 'heartbeat after settle does not move lastBeatAt');
    assert.equal(lease.lastBytes, 100, 'heartbeat after settle does not record bytes');
    await sleep(1300);
    assert.equal(lease.signal.reason, 'job-done', 'reason stays the cancel reason — no stall re-arm');
});

test('V80/U16-L5: heartbeat re-arms the stall timer; silence past stallMs aborts with lease-stall', async () => {
    const chatId = uniqueChat('l5');
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 60000, stallMs: 1000 });
    mediaTimeout.installJobLease(chatId, lease);
    try {
        lease.heartbeat(1);
        // Heartbeat every 300ms for 1.5s — each re-arms the 1000ms stall
        // window, so the lease must survive.
        for (let i = 0; i < 5; i++) {
            await sleep(300);
            lease.heartbeat(i + 2);
            assert.equal(lease.signal.aborted, false, `lease alive after heartbeat ${i + 1}`);
        }
        // Then silence: no heartbeat for >1000ms → stall abort.
        await sleep(1300);
        assert.equal(lease.signal.aborted, true, 'silence past stallMs aborts the lease');
        assert.equal(lease.signal.reason, 'lease-stall', 'stall reason is lease-stall');
    } finally {
        try { lease.cancel(); } catch {}
    }
});

// ─────────────────────────────────────────────────────────────────────
// (5) main.js + index.js wiring (static)
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-L6: main.js — execMod aborts/cancels the job’s OWN lease object, never by chatId', () => {
    assert.ok(MAIN_SRC.includes("(_jobLease || _leaseAtStart)?.abort?.('exec-timeout')"), 'timeout catch aborts (_jobLease || _leaseAtStart)');
    assert.ok(MAIN_SRC.includes("(_jobLease || _leaseAtStart)?.cancel?.('job-done')"), 'finally cancels (_jobLease || _leaseAtStart)');
    assert.ok(MAIN_SRC.includes('_leaseAtStart = mediaTimeoutMod?.jobLease?.(chatId)'), 'execMod captures the enqueue-installed lease at start');
    assert.ok(!MAIN_SRC.includes("mediaTimeoutMod?.abortJobLease?.(chatId, 'exec-timeout')"), 'no by-chatId abort left in the execMod timeout catch');
});

test('V80/U16-L7: main.js — enqueue site cancels only its local lease and restores the previous live lease on drop', () => {
    // MOVIE-LEO U-M7b: adopted (শেয়ার্ড) lease cancel নয় — শুধু এই
    // মেসেজের নিজের fresh lease-ই cancel হয় (_jobLease !== _prevLease)।
    assert.ok(MAIN_SRC.includes("_jobLease !== _prevLease"), 'enqueue post-return cancels only a non-adopted local lease');
    assert.ok(MAIN_SRC.includes("_jobLease.cancel?.('job-done')"), 'local _jobLease object cancel exists');
    assert.ok(MAIN_SRC.includes('_jobLease = mediaTimeoutMod.installJobLease?.(jid, _freshLease) || _freshLease'), 'install-এর রিটার্নই adopted lease');
    assert.ok(MAIN_SRC.includes('_prevLease = mediaTimeoutMod.jobLease?.(jid)'), 'previous lease captured before install');
    assert.ok(MAIN_SRC.includes('installJobLease?.(jid, _prevLease)'), 'previous live lease restored into the registry on drop');
    assert.ok(MAIN_SRC.includes('_qr.dropped === true && _prevLease'), 'restore runs only on drop with a live previous lease');
});

test('V80/U16-L8: main.js — ask interception (A1.3) sits before the dot-command router, no owner gate', () => {
    const askAt = MAIN_SRC.indexOf('apkAskStoreMod.consumeAsk');
    assert.ok(askAt > 0, 'consumeAsk call exists');
    assert.ok(MAIN_SRC.includes('deliverApkSelection'), 'apk ask selection delivery exists');
    assert.ok(MAIN_SRC.includes('deliverRepoSelection'), 'sgit ask selection delivery exists');
    // The interception block must come before the dot-command router.
    const routerAt = MAIN_SRC.indexOf('ডট-কমান্ড রাউটার');
    assert.ok(askAt < routerAt, 'ask interception is before the dot-command router');
    // And after the settings number-reply block (settings wins on a clash).
    const settingsAt = MAIN_SRC.indexOf('consumeNumberReply');
    assert.ok(askAt > settingsAt, 'ask interception is after the settings number-reply block');
});

test('V80/U16-L9: main.js + index.js — inbound-stats wiring (A1.8) exists', () => {
    assert.ok(MAIN_SRC.includes('inboundStatsMod'), 'main.js requires inboundStats');
    assert.ok(MAIN_SRC.includes('inboundStatsMod?.snapshot?.()'), '.dash line reads the inbound snapshot');
    assert.ok(INDEX_SRC.includes('inboundStatsMod?.recordDropped?.'), 'upsert handler records undecryptable drops');
    assert.ok(INDEX_SRC.includes('inboundStatsMod?.recordReceived?.()'), 'upsert handler records received messages');
    assert.ok(INDEX_SRC.includes('inboundStatsMod?.recordDisconnect?.()'), 'connection close opens a gap window');
    assert.ok(INDEX_SRC.includes('inboundStatsMod?.recordReconnect?.()'), 'connection open closes the gap window');
    assert.ok(INDEX_SRC.includes('undecryptable message dropped'), 'drop is WARN-logged with chat + id (no content)');
});
