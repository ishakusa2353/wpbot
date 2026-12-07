'use strict';
// Stage 1 S5 — Signal floor-age fix + selfHealer active heartbeat.
// (plain node:test + node:assert/strict, no external deps.)
//
//  1. lib/systemOptimizer.js — six floor/age values (live require).
//  2. settings.js — healer.activeHeartbeatIntervalMs, 4-min default,
//     env override HEALER_ACTIVE_HEARTBEAT_MS.
//  3. lib/selfHealer.js — sendActiveHeartbeatPing exists, is wired on a
//     timer whose interval comes from settings (no hardcoded literal),
//     is cleared in stopSelfHealer, and behaves: success resets the
//     failure counter, 2 consecutive failures trigger reconnect.
//     The ping/interval functions are extracted from the real source and
//     run in a vm sandbox with stubbed getSock/recordSocketActivity/
//     logHealAction (same pattern as phase-5 A1_outbox_ttl.js) so the
//     heavy module is never required.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const soSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'systemOptimizer.js'), 'utf8');
const healerSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'selfHealer.js'), 'utf8');
const settingsSrc = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');

// --- 1. systemOptimizer floor-age values (live module) -----------------------
test('systemOptimizer: six floor/age values (S5)', () => {
    const so = require(path.join(APP_ROOT, 'lib', 'systemOptimizer'));
    const c = so.optimizer.config;
    assert.equal(c.minPreKeysFloor, 25);
    assert.equal(c.minSessionsFloor, 40);
    assert.equal(c.minSenderKeysFloor, 20);
    assert.equal(c.maxSessionAgeMs, 30 * DAY);
    assert.equal(c.maxPreKeyAgeMs, 14 * DAY);
    assert.equal(c.maxOtherSessionAgeMs, 7 * DAY);
    // Old values must be gone (a 2-day-silent contact's session was deleted -> Bad MAC).
    assert.ok(!/maxSessionAgeMs: 48 \* HOUR/.test(soSrc));
    assert.ok(!/maxPreKeyAgeMs: 72 \* HOUR/.test(soSrc));
    assert.ok(!/maxOtherSessionAgeMs: 12 \* HOUR/.test(soSrc));
});

// --- 2. settings.js heartbeat interval ---------------------------------------
test('settings: healer.activeHeartbeatIntervalMs defaults to 240000 (4 min)', () => {
    assert.match(
        settingsSrc,
        /activeHeartbeatIntervalMs: envNum\('HEALER_ACTIVE_HEARTBEAT_MS', 240000, \{ min: 60000, max: 3600000 \}\)/
    );
    delete process.env.HEALER_ACTIVE_HEARTBEAT_MS;
    const settings = require(path.join(APP_ROOT, 'settings'));
    assert.equal(settings.maya.healer.activeHeartbeatIntervalMs, 240000);
});

test('settings: HEALER_ACTIVE_HEARTBEAT_MS env override is honoured', () => {
    const code = `process.chdir(${JSON.stringify(APP_ROOT)});` +
        `const s = require(${JSON.stringify(path.join(APP_ROOT, 'settings'))});` +
        'console.log(s.maya.healer.activeHeartbeatIntervalMs);';
    const r = spawnSync(process.execPath, ['-e', code], {
        env: { ...process.env, HEALER_ACTIVE_HEARTBEAT_MS: '120000' },
        encoding: 'utf8'
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '120000');
});

// --- 3a. selfHealer static wiring -------------------------------------------
test('selfHealer: heartbeat fn + timer wiring (static)', () => {
    assert.match(healerSrc, /async function sendActiveHeartbeatPing\(\) \{/);
    assert.match(healerSrc, /function getActiveHeartbeatIntervalMs\(\) \{/);
    // Timer interval comes from settings via the getter — no hardcoded literal.
    const timerLine = healerSrc.split('\n').find((l) => l.includes('activePingTimer = setInterval'));
    assert.ok(timerLine, 'activePingTimer setInterval line missing');
    assert.match(timerLine, /sendActiveHeartbeatPing\(\)\.catch\(\(\) => \{\}\)/);
    assert.match(timerLine, /getActiveHeartbeatIntervalMs\(\)/);
    assert.doesNotMatch(timerLine, /4 \* 60 \* 1000|240000|240 \* 1000/);
    // Timer lives in initSelfHealer and is cleared in stopSelfHealer.
    assert.ok(healerSrc.indexOf('function initSelfHealer') < healerSrc.indexOf('activePingTimer = setInterval'));
    assert.ok(healerSrc.indexOf('activePingTimer = setInterval') < healerSrc.indexOf('function stopSelfHealer'));
    assert.match(healerSrc, /clearInterval\(activePingTimer\);/);
    assert.match(healerSrc, /ramTimer = integrityTimer = heartbeatTimer = activePingTimer = backupTimer = outboxFlushTimer = null;/);
    // Exports (so callers/tests can reach the new functions).
    assert.match(healerSrc, /sendActiveHeartbeatPing,/);
    assert.match(healerSrc, /getActiveHeartbeatIntervalMs,/);
    // Ping contract: presence 'available', 8s timeout, 2 consecutive failures -> reconnect.
    assert.ok(healerSrc.includes("sock.sendPresenceUpdate('available')"));
    assert.match(healerSrc, /timeoutId = setTimeout\(\(\) => reject\(new Error\('ping_timeout'\)\), 8000\)/);
    assert.match(healerSrc, /finally \{\s*\n\s*clearTimeout\(timeoutId\);/);
    assert.match(healerSrc, /if \(consecutivePingFailures >= 2\) \{/);
    // Only OPEN sockets are probed; checkSocketHeartbeat still exists.
    assert.match(healerSrc, /if \(wsState !== 1\) return;/);
    assert.match(healerSrc, /function checkSocketHeartbeat\(\) \{/);
    assert.ok(!/^(<{7}|={7}|>{7})/m.test(healerSrc), 'conflict markers');
});

// --- 3b. selfHealer behavioural (vm sandbox, real extracted functions) ------
function extractFn(src, name, isAsync) {
    const re = new RegExp((isAsync ? 'async function ' : 'function ') + name + '\\(\\) \\{[\\s\\S]*?\\n\\}\\n');
    const m = src.match(re);
    assert.ok(m, `${name} not found in selfHealer.js source`);
    return m[0];
}

function makeSandbox() {
    const sb = { console, settings: {}, setTimeout, clearTimeout };
    vm.createContext(sb);
    vm.runInContext(`
        let consecutivePingFailures = 0;
        let reconnectCallbackFn = null;
        let __sock = null;
        let __activityCalls = 0;
        let __logCalls = [];
        let __presenceCalls = [];
        function getSock() { return __sock; }
        function recordSocketActivity() { __activityCalls++; }
        function logHealAction(cat, detail) { __logCalls.push(cat + ': ' + detail); }
    `, sb);
    vm.runInContext(extractFn(healerSrc, 'getActiveHeartbeatIntervalMs', false), sb);
    vm.runInContext(extractFn(healerSrc, 'sendActiveHeartbeatPing', true), sb);
    return sb;
}

test('selfHealer: getActiveHeartbeatIntervalMs honours settings + clamps', async () => {
    const sb = makeSandbox();
    sb.settings = {};
    assert.equal(vm.runInContext('getActiveHeartbeatIntervalMs()', sb), 240000);
    sb.settings = { maya: { healer: { activeHeartbeatIntervalMs: 300000 } } };
    assert.equal(vm.runInContext('getActiveHeartbeatIntervalMs()', sb), 300000);
    sb.settings = { maya: { healer: { activeHeartbeatIntervalMs: 1000 } } };
    assert.equal(vm.runInContext('getActiveHeartbeatIntervalMs()', sb), 60000);
    sb.settings = { maya: { healer: { activeHeartbeatIntervalMs: 99999999 } } };
    assert.equal(vm.runInContext('getActiveHeartbeatIntervalMs()', sb), 3600000);
    sb.settings = { maya: { healer: { activeHeartbeatIntervalMs: 'bogus' } } };
    assert.equal(vm.runInContext('getActiveHeartbeatIntervalMs()', sb), 240000);
});

test('selfHealer: ping success sends presence + records activity', async () => {
    const sb = makeSandbox();
    vm.runInContext(`
        __sock = { ws: { readyState: 1 },
            sendPresenceUpdate: async (mode) => { __presenceCalls.push(mode); } };
        reconnectCallbackFn = () => { __logCalls.push('RECONNECT'); };
    `, sb);
    await vm.runInContext('sendActiveHeartbeatPing()', sb);
    // Cross-realm array: compare serialised, not by reference.
    assert.equal(JSON.stringify(vm.runInContext('__presenceCalls', sb)), JSON.stringify(['available']));
    assert.equal(vm.runInContext('__activityCalls', sb), 1);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 0);
    assert.equal(vm.runInContext('__logCalls.length', sb), 0);
});

test('selfHealer: ping is a no-op without sock / non-OPEN ws / no method', async () => {
    const sb = makeSandbox();
    await vm.runInContext('sendActiveHeartbeatPing()', sb); // no sock
    vm.runInContext('__sock = { ws: { readyState: 3 }, sendPresenceUpdate: async () => { __presenceCalls.push(1); } };', sb);
    await vm.runInContext('sendActiveHeartbeatPing()', sb); // CLOSED
    vm.runInContext('__sock = { ws: { readyState: 1 } };', sb);
    await vm.runInContext('sendActiveHeartbeatPing()', sb); // no sendPresenceUpdate
    assert.equal(vm.runInContext('__presenceCalls.length', sb), 0);
    assert.equal(vm.runInContext('__activityCalls', sb), 0);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 0);
});

test('selfHealer: 2 consecutive ping failures trigger one reconnect', async () => {
    const sb = makeSandbox();
    vm.runInContext(`
        __sock = { ws: { readyState: 1 },
            sendPresenceUpdate: async () => { throw new Error('stream dead'); } };
        reconnectCallbackFn = () => { __logCalls.push('RECONNECT'); };
    `, sb);
    await vm.runInContext('sendActiveHeartbeatPing()', sb);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 1);
    assert.equal(vm.runInContext("__logCalls.filter((l) => l === 'RECONNECT').length", sb), 0);
    await vm.runInContext('sendActiveHeartbeatPing()', sb);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 0);
    assert.equal(vm.runInContext("__logCalls.filter((l) => l === 'RECONNECT').length", sb), 1);
});

test('selfHealer: success after a failure resets the counter (no reconnect)', async () => {
    const sb = makeSandbox();
    vm.runInContext(`
        let __failOnce = true;
        __sock = { ws: { readyState: 1 },
            sendPresenceUpdate: async (mode) => { if (__failOnce) { __failOnce = false; throw new Error('flaky'); } __presenceCalls.push(mode); } };
        reconnectCallbackFn = () => { __logCalls.push('RECONNECT'); };
    `, sb);
    await vm.runInContext('sendActiveHeartbeatPing()', sb);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 1);
    await vm.runInContext('sendActiveHeartbeatPing()', sb);
    assert.equal(vm.runInContext('consecutivePingFailures', sb), 0);
    assert.equal(vm.runInContext("__logCalls.filter((l) => l === 'RECONNECT').length", sb), 0);
});
