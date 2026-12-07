'use strict';
/**
 * 405 recovery policy — stale WA Web version.
 *
 * A 405 close means WhatsApp rejected the WA version the socket
 * presented. The classifier must say 'refresh-version-retry' (caller
 * clears the in-memory version cache and reconnects with a freshly
 * resolved LIVE version) for the first 3 consecutive 405s, then
 * 'halt-notify' with haltKind 'version-405' — never an infinite
 * retry-backoff loop. 401/515/440/402/403/406 keep their exact old
 * behaviour (regression pins). A 405 while waiting for a QR scan
 * still hits failed-no-retry first (existing rule order).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ACTIONS, MAX_VERSION_REFRESH_405S, classifyDisconnect } = require('../lib/disconnectPolicy');

test('405: first fresh-version 405 -> refresh-version-retry', () => {
    const p = classifyDisconnect({ statusCode: 405, consecutive405: 1 });
    assert.equal(p.action, 'refresh-version-retry');
    assert.equal(p.action, ACTIONS.REFRESH_VERSION_RETRY);
    assert.equal(p.haltKind, null);
});

test('405: second consecutive 405 -> still refresh-version-retry', () => {
    assert.equal(classifyDisconnect({ statusCode: 405, consecutive405: 2 }).action, 'refresh-version-retry');
});

test('405: at MAX_VERSION_REFRESH_405S (3) -> halt-notify + version-405', () => {
    assert.equal(MAX_VERSION_REFRESH_405S, 3);
    const p = classifyDisconnect({ statusCode: 405, consecutive405: 3 });
    assert.equal(p.action, 'halt-notify');
    assert.equal(p.haltKind, 'version-405');
    const p4 = classifyDisconnect({ statusCode: 405, consecutive405: 4 });
    assert.equal(p4.action, 'halt-notify');
    assert.equal(p4.haltKind, 'version-405');
});

test('405: counter defaults to 0 -> refresh-version-retry', () => {
    assert.equal(classifyDisconnect({ statusCode: 405 }).action, 'refresh-version-retry');
    assert.equal(classifyDisconnect({ statusCode: 405, consecutive405: 0 }).action, 'refresh-version-retry');
});

test('405: maxVersionRefresh405s override is honoured', () => {
    assert.equal(classifyDisconnect({ statusCode: 405, consecutive405: 1, maxVersionRefresh405s: 1 }).action, 'halt-notify');
    assert.equal(classifyDisconnect({ statusCode: 405, consecutive405: 1, maxVersionRefresh405s: 1 }).haltKind, 'version-405');
    assert.equal(classifyDisconnect({ statusCode: 405, consecutive405: 1, maxVersionRefresh405s: 5 }).action, 'refresh-version-retry');
});

test('405: SCAN_QR_CODE close still hits failed-no-retry first (rule order)', () => {
    const p = classifyDisconnect({ statusCode: 405, state: 'SCAN_QR_CODE', connection: 'close', consecutive405: 1 });
    assert.equal(p.action, 'failed-no-retry');
});

test('regression: 401/515/440/402/403/406/unknown unchanged', () => {
    assert.equal(classifyDisconnect({ statusCode: 401 }).action, 'purge-401');
    assert.equal(classifyDisconnect({ statusCode: 515 }).action, 'restart-fast');
    assert.equal(classifyDisconnect({ statusCode: 440, conflicts: 4 }).action, 'halt-notify');
    assert.equal(classifyDisconnect({ statusCode: 440, conflicts: 4 }).haltKind, 'conflict');
    assert.equal(classifyDisconnect({ statusCode: 440, conflicts: 2 }).action, 'retry-backoff');
    assert.equal(classifyDisconnect({ statusCode: 402 }).action, 'retry-backoff');
    assert.equal(classifyDisconnect({ statusCode: 403 }).action, 'retry-backoff');
    assert.equal(classifyDisconnect({ statusCode: 406 }).action, 'retry-backoff');
    assert.equal(classifyDisconnect({ statusCode: 500 }).action, 'retry-backoff');
    assert.equal(classifyDisconnect({}).action, 'retry-backoff');
    // A 405 streak must not leak into other codes.
    assert.equal(classifyDisconnect({ statusCode: 500, consecutive405: 3 }).action, 'retry-backoff');
});

test('wiring: primary (index.js) clears the version cache + halts on persistent 405', () => {
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(ix, /clearMemoryCache: clearWaVersionMemoryCache/);
    assert.ok(ix.includes('consecutive405: consecutive405Count'), 'primary must pass the 405 streak to the policy');
    assert.ok(ix.includes("policy.action === 'refresh-version-retry'"), 'refresh-version-retry branch missing in index.js');
    assert.ok(ix.includes("scheduleReconnect('code_405_refresh'"), '405 refresh must schedule a reconnect');
    assert.ok(ix.includes("policy.haltKind === 'version-405'"), 'version-405 halt branch missing in index.js');
});

test('wiring: sub-sessions (sessionManager.js) clear the version cache + pause on persistent 405', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    assert.match(sm, /clearMemoryCache: clearWaVersionMemoryCache/);
    assert.ok(sm.includes('consecutive405: nextConsecutive405'), 'sub-session must pass the 405 streak to the policy');
    assert.ok(sm.includes("policy.action === 'refresh-version-retry'"), 'refresh-version-retry branch missing in sessionManager.js');
    assert.ok(sm.includes("pauseSubSessionRecord('version-405')"), 'version-405 pause missing in sessionManager.js');
});
