'use strict';
/**
 * Maya Stage 3 Phase B — B1 session state machine.
 *
 * Verifies lib/sessionState.js (pure module — loaded directly) plus
 * source-level wiring checks that sessionManager / index.js / main.js
 * call it at the right lifecycle points (live sockets are not started
 * here; the hub text regression is covered by the record.status checks).
 *
 * Plain node:test + node:assert/strict. No repo files are written.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const sessionState = require('../lib/sessionState');

const REPO_ROOT = path.join(__dirname, '..');
const SM_SRC = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(REPO_ROOT, 'main.js'), 'utf8');

test('B1: 7-state enum is frozen and complete', () => {
    assert.deepEqual(Object.keys(sessionState.STATES).sort(), [
        'FAILED', 'PASSKEY_CONFIRMATION_REQUIRED', 'PASSKEY_REQUIRED',
        'SCAN_QR_CODE', 'STARTING', 'STOPPED', 'WORKING'
    ]);
    assert.ok(Object.isFrozen(sessionState.STATES));
    assert.ok(sessionState.isValidState('WORKING'));
    assert.ok(!sessionState.isValidState('open'));
});

test('B1: unknown tenant defaults to STOPPED', () => {
    sessionState._clearAll();
    const s = sessionState.getSessionState('nobody');
    assert.equal(s.state, 'STOPPED');
    assert.deepEqual(s.history, []);
    assert.equal(s.startingStreak, 0);
});

test('B1: set STARTING reports changed + streak 1', () => {
    sessionState._clearAll();
    const r = sessionState.setSessionState('t1', 'STARTING');
    assert.equal(r.changed, true);
    assert.equal(sessionState.getSessionState('t1').startingStreak, 1);
    assert.ok(sessionState.getSessionState('t1').startingSinceMs > 0);
});

test('B1: same state + same data twice => no change (dedup)', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t1', 'WORKING', { capped: false });
    const r = sessionState.setSessionState('t1', 'WORKING', { capped: false });
    assert.equal(r.changed, false);
    assert.equal(sessionState.getSessionState('t1').history.length, 1);
});

test('B1: restriction carry-over — data omitted keeps timelock/capping', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t1', 'WORKING', { timelockUntil: 123456 });
    sessionState.setSessionState('t1', 'WORKING', { capped: true });
    let d = sessionState.getSessionState('t1').data;
    assert.equal(d.timelockUntil, 123456);
    assert.equal(d.capped, true);
    // No data at all => previous data survives.
    sessionState.setSessionState('t1', 'WORKING');
    d = sessionState.getSessionState('t1').data;
    assert.equal(d.timelockUntil, 123456);
    assert.equal(d.capped, true);
});

test('B1: history keeps only the last 3 status points', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t1', 'STARTING');
    sessionState.setSessionState('t1', 'SCAN_QR_CODE');
    sessionState.setSessionState('t1', 'WORKING');
    sessionState.setSessionState('t1', 'FAILED');
    const h = sessionState.getSessionState('t1').history;
    assert.equal(h.length, 3);
    assert.deepEqual(h.map((x) => x.state), ['SCAN_QR_CODE', 'WORKING', 'FAILED']);
    assert.ok(h.every((x) => Number.isFinite(x.at)));
});

test('B1: startingStreak resets on non-STARTING state', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t1', 'STARTING');
    sessionState.setSessionState('t1', 'STARTING', { attempt: 2 }); // data differs => counts
    assert.equal(sessionState.getStartingStreak('t1'), 2);
    sessionState.setSessionState('t1', 'WORKING');
    assert.equal(sessionState.getStartingStreak('t1'), 0);
    assert.equal(sessionState.getSessionState('t1').startingSinceMs, 0);
});

test('B1: invalid state / tenant throws', () => {
    assert.throws(() => sessionState.setSessionState('t1', 'open'));
    assert.throws(() => sessionState.setSessionState('', 'WORKING'));
    assert.throws(() => sessionState.setSessionState(null, 'WORKING'));
});

test('B1: getSessionsSnapshot shape + extras merge + legacy status map', () => {
    sessionState._clearAll();
    sessionState.setSessionState('8801', 'WORKING');
    sessionState.setSessionState('8802', 'SCAN_QR_CODE');
    const snap = sessionState.getSessionsSnapshot(new Map([
        ['8801', { status: 'open', uptimeMs: 5000, retries: 1, conflicts: 2 }]
    ]));
    assert.equal(snap.length, 2);
    assert.equal(snap[0].tenantId, '8801');
    assert.equal(snap[0].state, 'WORKING');
    assert.equal(snap[0].status, 'open');
    assert.equal(snap[0].uptimeMs, 5000);
    assert.equal(snap[0].retries, 1);
    assert.equal(snap[0].conflicts, 2);
    assert.equal(snap[1].status, 'pairing'); // SCAN_QR_CODE -> legacy 'pairing'
    assert.equal(snap[1].uptimeMs, 0); // no extras => safe defaults
});

test('B1: resetSessionState clears one tenant only', () => {
    sessionState._clearAll();
    sessionState.setSessionState('a', 'WORKING');
    sessionState.setSessionState('b', 'FAILED');
    sessionState.resetSessionState('a');
    assert.equal(sessionState.getSessionState('a').state, 'STOPPED');
    assert.equal(sessionState.getSessionState('b').state, 'FAILED');
});

test('B1: sessionManager wires setSessionState at open/close/qr/pause', () => {
    assert.ok(SM_SRC.includes("require('./sessionState')"), 'sessionManager does not require sessionState');
    assert.ok(SM_SRC.includes('WORKING)') && SM_SRC.includes('setSessionState?.(cleanPhone'), 'open -> WORKING missing');
    assert.ok(SM_SRC.includes('FAILED, { statusCode'), 'close -> FAILED missing');
    assert.ok(SM_SRC.includes('SCAN_QR_CODE, { qrAt'), 'qr -> SCAN_QR_CODE missing');
    assert.ok(SM_SRC.includes('STOPPED, { paused: true'), 'pause -> STOPPED missing');
    assert.ok(SM_SRC.includes('function getSessionsSnapshot()'), 'getSessionsSnapshot missing in sessionManager');
});

test('B1: hub text unchanged — legacy record.status strings still present', () => {
    assert.ok(SM_SRC.includes("record.status = 'open'"), 'record.status open gone');
    assert.ok(SM_SRC.includes("record.status = 'closed'"), 'record.status closed gone');
    assert.ok(SM_SRC.includes("record.status = 'paused'"), 'record.status paused gone');
    assert.ok(SM_SRC.includes("status: requestPairing ? 'pairing' : 'connecting'"), 'record creation status gone');
    assert.ok(SM_SRC.includes('function formatSessionsReport()'), 'formatSessionsReport gone');
});

test('B1: index.js sets root state + /health carries subSessions', () => {
    assert.ok(INDEX_SRC.includes("setSessionState?.('root', 'WORKING')"), 'root WORKING missing');
    assert.ok(INDEX_SRC.includes("setSessionState?.('root', 'SCAN_QR_CODE'"), 'root SCAN_QR_CODE missing');
    assert.ok(INDEX_SRC.includes("setSessionState?.('root', isShuttingDown ? 'STOPPED' : 'FAILED'"), 'root close state missing');
    assert.ok(INDEX_SRC.includes('healthExtra.subSessions = snap'), '/health subSessions missing');
});

test('B1: main.js .dash carries a session-summary line', () => {
    assert.ok(MAIN_SRC.includes('getSessionsSnapshot?.()'), '.dash snapshot read missing');
    assert.ok(MAIN_SRC.includes('🧩 *সেশন:*'), '.dash session line missing');
});
