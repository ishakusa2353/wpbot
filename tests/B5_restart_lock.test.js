'use strict';
/**
 * Maya Stage 3 Phase B — B5 debounced restart + per-session lock.
 *
 * Verifies lib/restartDebouncer.js + lib/sessionLock.js directly
 * (fake-timer + real-timer concurrency checks) plus vm checks for the
 * profile-based boot gap and source-level wiring checks for index.js /
 * lib/sessionManager.js / main.js / settings.js.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const debouncer = require('../lib/restartDebouncer');
const sessionLock = require('../lib/sessionLock');
const settings = require('../settings');

const SM_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const SESSION_MANAGER_SRC = SM_SRC;

// ---- deterministic fake timers (manual clock) ----
function makeFakeTimers() {
    let now = 0;
    let seq = 0;
    const jobs = new Map();
    const setTimeout = (fn, ms) => {
        const id = ++seq;
        jobs.set(id, { fireAt: now + (Number(ms) || 0), fn });
        return id;
    };
    const clearTimeout = (id) => { jobs.delete(id); };
    const advance = (ms) => {
        now += ms;
        let guard = 0;
        for (;;) {
            const due = [...jobs.entries()]
                .filter(([, j]) => j.fireAt <= now)
                .sort((a, b) => a[1].fireAt - b[1].fireAt || a[0] - b[0]);
            if (!due.length || guard++ > 100) break;
            for (const [id, j] of due) {
                if (!jobs.has(id)) continue;
                jobs.delete(id);
                j.fn();
            }
        }
    };
    return { setTimeout, clearTimeout, advance, pending: () => jobs.size, now: () => now };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('B5: debouncer — two normal schedules collapse into ONE job', () => {
    debouncer._clearAll();
    const fake = makeFakeTimers();
    let runs = 0;
    const r1 = debouncer.scheduleRestart('a', () => { runs++; }, 1000, { timer: fake });
    const r2 = debouncer.scheduleRestart('a', () => { runs++; }, 1000, { timer: fake });
    assert.equal(r1.scheduled, true);
    assert.equal(r2.scheduled, false);
    assert.equal(r2.reason, 'already-pending');
    assert.equal(debouncer.isRestartPending('a'), true);
    fake.advance(1000);
    assert.equal(runs, 1, 'only one restart must fire');
    assert.equal(debouncer.isRestartPending('a'), false);
});

test('B5: debouncer — high priority preempts a pending slow timer', () => {
    debouncer._clearAll();
    const fake = makeFakeTimers();
    const fired = [];
    debouncer.scheduleRestart('a', () => { fired.push('slow'); }, 5000, { timer: fake });
    const r = debouncer.scheduleRestart('a', () => { fired.push('fast'); }, 100, { priority: 'high', timer: fake });
    assert.equal(r.scheduled, true);
    assert.equal(r.preempted, true);
    fake.advance(5000);
    assert.deepEqual(fired, ['fast'], 'slow job must never fire after preemption');
});

test('B5: debouncer — different ids are independent', () => {
    debouncer._clearAll();
    const fake = makeFakeTimers();
    let runs = 0;
    debouncer.scheduleRestart('a', () => { runs++; }, 100, { timer: fake });
    debouncer.scheduleRestart('b', () => { runs++; }, 100, { timer: fake });
    fake.advance(100);
    assert.equal(runs, 2);
});

test('B5: debouncer — stopSession cancels + blocks; markSessionActive re-arms', () => {
    debouncer._clearAll();
    const fake = makeFakeTimers();
    let runs = 0;
    debouncer.scheduleRestart('a', () => { runs++; }, 100, { timer: fake });
    const stopped = debouncer.stopSession('a');
    assert.equal(stopped.cancelled, true);
    assert.equal(debouncer.shouldRestart('a'), false);
    fake.advance(5000);
    assert.equal(runs, 0, 'stopped session must never restart');
    const refused = debouncer.scheduleRestart('a', () => { runs++; }, 100, { timer: fake });
    assert.equal(refused.scheduled, false);
    assert.equal(refused.reason, 'stopped');
    debouncer.markSessionActive('a');
    assert.equal(debouncer.shouldRestart('a'), true);
    const ok = debouncer.scheduleRestart('a', () => { runs++; }, 100, { timer: fake });
    assert.equal(ok.scheduled, true);
    fake.advance(100);
    assert.equal(runs, 1);
});

test('B5: debouncer — cancelRestart + bad args', () => {
    debouncer._clearAll();
    const fake = makeFakeTimers();
    assert.equal(debouncer.cancelRestart('nobody'), false);
    assert.equal(debouncer.isRestartPending('nobody'), false);
    debouncer.scheduleRestart('a', () => {}, 100, { timer: fake });
    assert.equal(debouncer.cancelRestart('a'), true);
    assert.equal(debouncer.isRestartPending('a'), false);
    assert.throws(() => debouncer.scheduleRestart('', () => {}));
    assert.throws(() => debouncer.scheduleRestart('a', 'not-a-fn'));
    // Bad delay falls back to the 4000ms default (job still schedules).
    const r = debouncer.scheduleRestart('b', () => {}, 'garbage', { timer: fake });
    assert.equal(r.scheduled, true);
    assert.equal(r.delayMs, 4000);
    debouncer._clearAll();
});

test('B5: lock — concurrent calls for the SAME id serialize (no overlap)', async () => {
    sessionLock._clearAll();
    const order = [];
    const slow = async (name, ms) => {
        order.push(`${name}-start`);
        await tick(ms);
        order.push(`${name}-end`);
        return name;
    };
    const p1 = sessionLock.withTenantLock('a', () => slow('1', 30));
    const p2 = sessionLock.withTenantLock('a', () => slow('2', 10));
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual([r1, r2], ['1', '2']);
    assert.deepEqual(order, ['1-start', '1-end', '2-start', '2-end']);
});

test('B5: lock — different ids run in parallel', async () => {
    sessionLock._clearAll();
    const order = [];
    const slow = async (name, ms) => {
        order.push(`${name}-start`);
        await tick(ms);
        order.push(`${name}-end`);
        return name;
    };
    const p1 = sessionLock.withTenantLock('a', () => slow('a', 30));
    const p2 = sessionLock.withTenantLock('b', () => slow('b', 10));
    await Promise.all([p1, p2]);
    assert.deepEqual(order, ['a-start', 'b-start', 'b-end', 'a-end']);
});

test('B5: lock — timeout errors (separate test, never silent)', async () => {
    sessionLock._clearAll();
    let release;
    const gate = new Promise((r) => { release = r; });
    await assert.rejects(
        sessionLock.withTenantLock('x', () => gate, { timeoutMs: 50 }),
        /timeout \(50ms\): x/
    );
    release('done');
    // Lock is free again after the holder settles.
    assert.equal(await sessionLock.withTenantLock('x', async () => 'ok', { timeoutMs: 1000 }), 'ok');
    assert.equal(sessionLock.isLocked('x'), false);
});

test('B5: lock — a timed-out caller does NOT let the next waiter run early', async () => {
    sessionLock._clearAll();
    let release;
    const gate = new Promise((r) => { release = r; });
    const p1 = sessionLock.withTenantLock('x', () => gate.then(() => 'first'), { timeoutMs: 50 });
    await assert.rejects(p1, /timeout/);
    let p2done = false;
    const p2 = sessionLock.withTenantLock('x', async () => 'second', { timeoutMs: 2000 });
    p2.then(() => { p2done = true; });
    await tick(80);
    assert.equal(p2done, false, 'second waiter must still wait for the first fn');
    release();
    assert.equal(await p2, 'second');
});

test('B5: lock — fn errors propagate and release the lock', async () => {
    sessionLock._clearAll();
    await assert.rejects(sessionLock.withTenantLock('a', async () => { throw new Error('boom'); }), /boom/);
    assert.equal(sessionLock.isLocked('a'), false);
    assert.equal(await sessionLock.withTenantLock('a', async () => 'after'), 'after');
    // withTenantLock is async — bad args reject (not sync-throw).
    await assert.rejects(sessionLock.withTenantLock('', async () => {}), /id must be a non-empty string/);
    await assert.rejects(sessionLock.withTenantLock('a', null), /fn must be a function/);
});

test('B5: settings knobs — restart debounce + per-profile boot gap (Q4)', () => {
    assert.equal(settings.maya.session.restart.debounceMs, 4000);
    assert.deepEqual(settings.maya.session.bootGapMs, { lite: 5000, standard: 2000, ultra: 2000 });
});

// ---- boot gap via the A1 vm harness (real sessionManager source) ----
function loadSessionManagerVm(profileName) {
    const identityFn = (s) => s;
    const chalkStub = new Proxy({}, { get: () => identityFn });
    const pinoStub = () => ({ child: () => ({ info: () => {}, warn: () => {}, error: () => {} }), info: () => {}, warn: () => {}, error: () => {} });
    class NodeCacheStub { constructor() { this._m = new Map(); } get(k) { return this._m.get(k); } set(k, v) { this._m.set(k, v); return true; } del(k) { this._m.delete(k); } keys() { return [...this._m.keys()]; } flushAll() { this._m.clear(); } }
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(APP_ROOT, 'lib'),
        __filename: path.join(APP_ROOT, 'lib', 'sessionManager.js'),
        process, Buffer, console, setTimeout, clearTimeout, setInterval, clearInterval,
        require: (id) => {
            if (id === 'chalk') return chalkStub;
            if (id === 'pino') return pinoStub;
            if (id === 'node-cache') return NodeCacheStub;
            if (id === '@whiskeysockets/baileys') {
                return { default: () => ({}), useMultiFileAuthState: () => ({}), DisconnectReason: {}, jidDecode: () => null, jidNormalizedUser: (j) => j, makeCacheableSignalKeyStore: () => ({}), delay: async () => {} };
            }
            if (id === '../settings') return settings;
            if (id === './hardwareScanner') return { getHardwareSnapshot: () => ({ ramTotalMb: 4096, vcpu: 2, diskFreeMb: 30000, diskTotalMb: 40000 }) };
            if (id === './mayaProfile') return { getProfileReport: () => ({ profile: profileName, caps: { maxSubSessions: 15 } }) };
            if (id === './waVersion') return { resolveWaVersion: () => ({}) };
            if (id === './lightweight_store') return {};
            if (id === './myfunc') return { smsg: () => ({}) };
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SESSION_MANAGER_SRC, sandbox, { filename: 'sessionManager.vm.js' });
    return sandbox.module.exports;
}

test('B5: boot gap is profile-based — LITE 5s / STANDARD 2s / ULTRA 2s + jitter 0–1s', () => {
    for (const [profile, lo, hi] of [['LITE', 5000, 6000], ['STANDARD', 2000, 3000], ['ULTRA', 2000, 3000]]) {
        const sm = loadSessionManagerVm(profile);
        assert.equal(typeof sm.getBootGapMs, 'function', 'getBootGapMs must be exported');
        for (let i = 0; i < 5; i++) {
            const gap = sm.getBootGapMs();
            // randomInt(0, 1000) is inclusive at both ends: [base, base+1000].
            assert.ok(gap >= lo && gap <= hi, `${profile} gap ${gap} outside [${lo}, ${hi}]`);
        }
    }
});

test('B5: sessionManager wraps the 4 entry points + boot in the lock (inners stay lock-free)', () => {
    // D3-6 — start/restart now go through mayaMessageStore.withSocketLock
    // (built ON sessionLock.withTenantLock, same serialization); the
    // literal withTenantLock form is accepted as the fallback path.
    assert.ok(SM_SRC.includes('withTenantLock(cleanPhone, () => _startSubSessionInner') || SM_SRC.includes('_socketLock(cleanPhone, () => _startSubSessionInner'), 'startSubSession not lock-wrapped');
    assert.ok(SM_SRC.includes('withTenantLock(cleanPhone, () => _restartSubSessionInner') || SM_SRC.includes('_socketLock(cleanPhone, () => _restartSubSessionInner'), 'restartSubSession not lock-wrapped');
    assert.ok(SM_SRC.includes('withTenantLock(cleanPhone, () => _removeSubSessionInner'), 'removeSubSession not lock-wrapped');
    assert.ok(SM_SRC.includes("withTenantLock('__boot__', () => _bootSavedSubSessionsInner"), 'boot not lock-wrapped');
    assert.ok(SM_SRC.includes('restartDebouncer?.stopSession?.(cleanPhone)'), 'remove must cancel pending restarts');
    // No inner calls a public (locked) sibling — that would deadlock.
    const startInner = SM_SRC.slice(SM_SRC.indexOf('async function _startSubSessionInner('), SM_SRC.indexOf('async function _restartSubSessionInner('));
    assert.ok(!startInner.includes('removeSubSession(') || startInner.includes('_removeSubSessionInner('), 'start inner must call the inner remove');
    assert.ok(!/[^_]removeSubSession\(/.test(startInner.replace(/_removeSubSessionInner\(/g, '')), 'start inner calls locked remove (deadlock risk)');
    assert.ok(SM_SRC.includes('await delay(getBootGapMs())'), 'boot gap must use getBootGapMs()');
    assert.ok(!SM_SRC.includes('await delay(3500 + randomInt(0, getMultiSessionKnobs().bootJitterMs))'), 'old fixed 3500ms boot gap still present');
});

test('B5: sessionManager exports the shared shutdown flag + clear', () => {
    assert.ok(SM_SRC.includes('isSessionManagerShuttingDown,'), 'shutdown getter not exported');
    assert.ok(SM_SRC.includes('clearShutdownFlag,'), 'clearShutdownFlag not exported');
    assert.ok(SM_SRC.includes('function clearShutdownFlag()'), 'clearShutdownFlag body missing');
});

test('B5: index.js scheduleReconnect delegates to the debouncer + shouldRestart', () => {
    assert.ok(INDEX_SRC.includes("require('./lib/restartDebouncer'") || INDEX_SRC.includes("'./lib/restartDebouncer'"), 'debouncer require missing');
    assert.ok(INDEX_SRC.includes("scheduleRestart('root'"), 'scheduleReconnect must delegate restarts to the debouncer');
    assert.ok(INDEX_SRC.includes("priority: reason === '401_repair' ? 'high' : 'normal'"), '401_repair must preempt as high priority');
    assert.ok(INDEX_SRC.includes('let shouldRestartPrimary = true;'), 'shouldRestart flag missing');
    assert.ok(INDEX_SRC.includes('if (!shouldRestartPrimary) return;'), 'scheduleReconnect must check shouldRestart');
    assert.ok(INDEX_SRC.includes('isSessionManagerShuttingDown?.()'), 'shared shutdown check missing');
    assert.ok(INDEX_SRC.includes("restartDebouncerMod?.stopSession?.('root')"), 'gracefulShutdown must stop the root session');
    assert.ok(INDEX_SRC.includes("markSessionActive?.('root')"), 'soft-restart hook must re-arm restartability');
});

test('B5: main.js soft restart clears the sessionManager shutdown flag', () => {
    assert.ok(MAIN_SRC.includes('clearShutdownFlag?.()'), 'triggerGracefulRestart must clear the shutdown flag (soft restart stays in-process)');
});
