'use strict';
/**
 * v5.5-A §3 — heartbeat lease (lib/mediaTimeout.js) + integration
 * (apkEngine.downloadApk + a stalled stream).
 *
 * The lease is the policy that replaces the static 200s race: a stall
 * abort DESTROYS the stream (the old race never cancelled anything —
 * the 1.5GB PUBG symptom). Integration: a mock httpGet returns a
 * stream that emits the APK magic + 5KB and then stalls forever; the
 * lease must abort on stall and downloadApk must reject with
 * DOWNLOAD_TIMEOUT and delete the partial file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// v8.0 U16 A2.4 — media-dir isolation: lease-5 snapshots the media
// dir and asserts NO new entries (the partial file is deleted). The
// governor's dir is SHARED (/tmp) and parallel suite runs (A3/A4/
// button builds) create temp dirs there concurrently, which trips the
// assert. The governor SKIPS tmpfs dirs, so the isolated dir must
// live on the real disk (same statfs check as apk-status). Set BEFORE
// any governor require (each test file is its own process).
const TMPFS_MAGIC = 0x1021994;
function isTmpfsDir(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return false;
        const st = fs.statfsSync(dir);
        return st && typeof st.type === 'number' && st.type === TMPFS_MAGIC;
    } catch { return false; }
}
function makeIsolatedTmp() {
    for (const base of [os.homedir(), path.join(__dirname, '..', '..'), os.tmpdir()]) {
        try {
            if (isTmpfsDir(base)) continue;
            return fs.mkdtempSync(path.join(base, '.maya-v55-lease-'));
        } catch {}
    }
    return fs.mkdtempSync(path.join(os.tmpdir(), 'maya-v55-lease-'));
}
const ISOLATED_TMP = makeIsolatedTmp();
process.env.MEDIA_TMP_DIR = ISOLATED_TMP;
test.after(() => {
    try { fs.rmSync(ISOLATED_TMP, { recursive: true, force: true }); } catch {}
});

const {
    createHeartbeatLease,
    installJobLease,
    jobLease,
    cancelJobLease,
} = require('../lib/mediaTimeout');
const apkEngine = require('../lib/media/apkEngine');
const governor = require('../lib/media/resourceGovernor');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('V55/lease-1: heartbeats past the stall window survive; no beat aborts with lease-stall', async () => {
    // The lease clamps both windows to a 1000ms floor (sub-second
    // windows would abort constantly on a slow network), so timing
    // tests use 1000ms windows and ~1300ms waits.
    assert.equal(createHeartbeatLease({ stallMs: 100 }).stallMs, 1000, 'stall window floor is 1000ms');
    assert.equal(createHeartbeatLease({ budgetMs: 150 }).budgetMs, 1000, 'hard-cap floor is 1000ms');
    const alive = createHeartbeatLease({ budgetMs: 10000, stallMs: 1000 });
    alive.heartbeat(100);
    await sleep(400);
    alive.heartbeat(200);
    await sleep(400);
    alive.heartbeat(300);
    await sleep(400);
    assert.equal(alive.aborted, false, 'steady heartbeats must keep the lease alive');
    assert.equal(alive.lastBytes, 300);
    alive.cancel();

    const stalled = createHeartbeatLease({ budgetMs: 10000, stallMs: 1000 });
    let reason = null;
    stalled.signal.addEventListener('abort', () => { reason = stalled.signal.reason; });
    stalled.heartbeat(1); // arms the stall timer; then silence
    await sleep(1300);
    assert.equal(stalled.aborted, true, 'silence past the stall window must abort');
    assert.equal(reason, 'lease-stall');
    stalled.cancel();
});

test('V55/lease-2: hard cap aborts with lease-expired; manual abort keeps its reason', async () => {
    const capped = createHeartbeatLease({ budgetMs: 1000, stallMs: 60000 });
    let reason = null;
    capped.signal.addEventListener('abort', () => { reason = capped.signal.reason; });
    await sleep(1300);
    assert.equal(capped.aborted, true);
    assert.equal(reason, 'lease-expired');

    const manual = createHeartbeatLease({ budgetMs: 10000, stallMs: 60000 });
    let manualReason = null;
    manual.signal.addEventListener('abort', () => { manualReason = manual.signal.reason; });
    manual.abort('queue-timeout');
    assert.equal(manual.aborted, true);
    assert.equal(manualReason, 'queue-timeout');
    // Post-abort heartbeat is a no-op (never throws, never un-aborts).
    manual.heartbeat(999);
    assert.equal(manual.aborted, true);
    assert.equal(manual.lastBytes, 0, 'no heartbeat was recorded before the abort');
    manual.cancel();
});

test('V55/lease-3: registry — install / lookup / self-removal on settle', () => {
    const lease = createHeartbeatLease({ budgetMs: 10000, stallMs: 60000 });
    assert.equal(jobLease('v55-lease-test@s.whatsapp.net'), null);
    installJobLease('v55-lease-test@s.whatsapp.net', lease);
    assert.equal(jobLease('v55-lease-test@s.whatsapp.net'), lease);
    cancelJobLease('v55-lease-test@s.whatsapp.net');
    assert.equal(jobLease('v55-lease-test@s.whatsapp.net'), null, 'cancelled lease leaves the registry');
    assert.equal(lease.aborted, true);
});

test('V55/lease-4: pipeline + lease signal — a stalled stream is destroyed', async () => {
    // A slow Readable that yields two chunks and then never yields or
    // ends again: without the lease signal the pipeline would hang
    // until the 300s engine timer. With it, the stall aborts it.
    const chunks = [Buffer.from('hello '), Buffer.from('world')];
    let idx = 0;
    const slow = new Readable({
        read() {
            if (idx < chunks.length) {
                this.push(chunks[idx++]);
            }
            // else: never push, never end — a stalled stream.
        },
    });
    const lease = createHeartbeatLease({ budgetMs: 10000, stallMs: 1000 });
    const out = [];
    const { Writable } = require('node:stream');
    const sink = new Writable({ write(c, _e, cb) { out.push(c); cb(); } });
    // One heartbeat (the first chunk arriving) arms the stall timer;
    // then silence → stall abort destroys the pipeline.
    lease.heartbeat(6);
    await assert.rejects(
        pipeline(slow, sink, { signal: lease.signal }),
        (e) => lease.signal.aborted === true,
        'pipeline must reject once the lease aborts'
    );
    assert.equal(lease.signal.aborted, true);
    assert.equal(lease.signal.reason, 'lease-stall');
    assert.ok(out.length >= 1, 'chunks before the stall were delivered');
    lease.cancel();
});

test('V55/lease-5: downloadApk stalls mid-download → DOWNLOAD_TIMEOUT, partial deleted', async () => {
    const dir = governor.resolveMediaDir();
    const before = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
    const lease = createHeartbeatLease({ budgetMs: 10000, stallMs: 1000 });
    const prefix = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(5000, 0x41)]);
    const stalledStream = new Readable({ read() {} });
    setImmediate(() => { stalledStream.push(prefix); });
    // Never push again, never end — the engine's gate heartbeats once,
    // then the lease stall timer fires and destroys the stream.
    const httpGet = async () => ({ data: stalledStream, headers: { 'content-type': 'application/vnd.android.package-archive' } });
    const err = await apkEngine.downloadApk({
        url: 'https://example.invalid/stall.apk',
        fileName: 'stall-test.apk',
        sizeBytes: 0,
        httpGet,
        acceptRanges: false,
        lease,
    }).then(
        () => null,
        (e) => e
    );
    assert.ok(err, 'stalled download must reject');
    assert.equal(err.code, 'DOWNLOAD_TIMEOUT', `stall abort maps to DOWNLOAD_TIMEOUT, got ${err && err.code}: ${err && err.message}`);
    assert.equal(lease.signal.aborted, true);
    assert.equal(lease.signal.reason, 'lease-stall');
    const after = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const leftovers = after.filter((f) => !before.has(f));
    assert.deepEqual(leftovers, [], `partial file must be deleted, leftovers: ${leftovers.join(',')}`);
    assert.equal(apkEngine._flightSize(), 0, 'single-flight entry cleaned up');
    lease.cancel();
});
