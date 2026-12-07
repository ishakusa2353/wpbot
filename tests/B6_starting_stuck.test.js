'use strict';
/**
 * Maya Stage 3 Phase B — B6 STARTING-stuck detection.
 *
 * Verifies lib/sessionState.js (note/check/mark + episode reset) directly
 * plus source-level wiring checks for lib/sessionManager.js / index.js /
 * settings.js. Default is LOG + NOTICE ONLY (Q2): autoFail=false NEVER
 * auto-FAILEDs a session.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const sessionState = require('../lib/sessionState');
const settings = require('../settings');

const SM_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');

test('B6: count threshold — 10 consecutive STARTING observations => stuck (count)', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t1', 'STARTING');
    for (let i = 0; i < 9; i++) {
        sessionState.noteStartingObservation('t1');
        assert.equal(sessionState.checkStartingStuck('t1', { thresholdCount: 10, thresholdMs: 300000 }).stuck, false, `stuck too early at ${i + 1} obs`);
    }
    sessionState.noteStartingObservation('t1');
    const chk = sessionState.checkStartingStuck('t1', { thresholdCount: 10, thresholdMs: 300000 });
    assert.equal(chk.stuck, true);
    assert.equal(chk.reason, 'count');
    assert.equal(chk.observations, 10);
    assert.equal(chk.action, 'notice', 'default (autoFail=false) must be notice-only');
});

test('B6: time threshold — 300s in STARTING => stuck (time), even with few observations', () => {
    sessionState._clearAll();
    const t0 = Date.now();
    sessionState.setSessionState('t2', 'STARTING');
    sessionState.noteStartingObservation('t2', t0);
    const before = sessionState.checkStartingStuck('t2', { thresholdCount: 10, thresholdMs: 300000, nowMs: t0 + 299000 });
    assert.equal(before.stuck, false);
    const chk = sessionState.checkStartingStuck('t2', { thresholdCount: 10, thresholdMs: 300000, nowMs: t0 + 300000 });
    assert.equal(chk.stuck, true);
    assert.equal(chk.reason, 'time');
    assert.ok(chk.elapsedMs >= 300000);
});

test('B6: not stuck below thresholds; not stuck when not STARTING', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t3', 'STARTING');
    sessionState.noteStartingObservation('t3');
    assert.equal(sessionState.checkStartingStuck('t3', { thresholdCount: 10, thresholdMs: 300000 }).stuck, false);
    sessionState.setSessionState('t3', 'WORKING');
    const chk = sessionState.checkStartingStuck('t3', { thresholdCount: 10, thresholdMs: 300000 });
    assert.equal(chk.stuck, false);
    assert.equal(chk.action, 'none');
});

test('B6: noteStartingObservation only counts while STARTING', () => {
    sessionState._clearAll();
    assert.equal(sessionState.noteStartingObservation('t4').counted, false, 'no record yet');
    sessionState.setSessionState('t4', 'WORKING');
    assert.equal(sessionState.noteStartingObservation('t4').counted, false);
    sessionState.setSessionState('t4', 'STARTING');
    assert.equal(sessionState.noteStartingObservation('t4').counted, true);
    assert.equal(sessionState.getSessionState('t4').startingObservations, 1);
});

test('B6: notice is once per episode — alreadyNotified after mark', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t5', 'STARTING');
    for (let i = 0; i < 10; i++) sessionState.noteStartingObservation('t5');
    assert.equal(sessionState.checkStartingStuck('t5').alreadyNotified, false);
    assert.equal(sessionState.markStartingStuckNotified('t5'), true);
    assert.equal(sessionState.checkStartingStuck('t5').alreadyNotified, true);
    // Leaving STARTING resets the notice flag (new episode).
    sessionState.setSessionState('t5', 'WORKING');
    assert.equal(sessionState.getSessionState('t5').stuckNotifiedAt, 0);
    assert.equal(sessionState.getSessionState('t5').startingObservations, 0);
});

test('B6: autoFail=true => action fail; default => notice (Q2)', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t6', 'STARTING');
    for (let i = 0; i < 10; i++) sessionState.noteStartingObservation('t6');
    assert.equal(sessionState.checkStartingStuck('t6', { autoFail: false }).action, 'notice');
    assert.equal(sessionState.checkStartingStuck('t6', { autoFail: true }).action, 'fail');
    assert.equal(sessionState.checkStartingStuck('t6').action, 'notice', 'opts omitted must default to notice');
});

test('B6: leaving STARTING resets the episode (observations + streak + since)', () => {
    sessionState._clearAll();
    sessionState.setSessionState('t7', 'STARTING');
    sessionState.noteStartingObservation('t7');
    sessionState.noteStartingObservation('t7');
    sessionState.setSessionState('t7', 'FAILED');
    const rec = sessionState.getSessionState('t7');
    assert.equal(rec.startingObservations, 0);
    assert.equal(rec.startingStreak, 0);
    assert.equal(rec.startingSinceMs, 0);
    // Re-entering STARTING starts a fresh episode at 0 observations.
    sessionState.setSessionState('t7', 'STARTING');
    assert.equal(sessionState.getSessionState('t7').startingObservations, 0);
});

test('B6: settings knobs — thresholdCount 10 / thresholdMs 300000 / autoFail false', () => {
    assert.deepEqual(settings.maya.session.startingStuck, { thresholdCount: 10, thresholdMs: 300000, autoFail: false });
});

test('B6: sessionManager hooks — helper + connecting observation + no-retry gate', () => {
    assert.ok(SM_SRC.includes('function _checkStartingStuck(cleanPhone)'), 'helper missing');
    assert.ok(SM_SRC.includes("noteStartingObservation?.(cleanPhone)"), 'observation note missing');
    assert.ok(SM_SRC.includes("_checkStartingStuck(cleanPhone);"), 'connecting hook must call the check');
    assert.ok(SM_SRC.includes('if (record.startingStuckFailed)'), 'close-handler no-retry gate missing');
    assert.ok(SM_SRC.includes('record.startingStuckFailed = false;'), 'open branch must clear the marker');
    assert.ok(SM_SRC.includes('autoFail OFF (default): log + notice only'), 'default must be log+notice only');
    assert.ok(SM_SRC.includes('startingStuck: true, reason: chk.reason'), 'autoFail path must mark FAILED with reason');
});

test('B6: index.js hooks — primary helper + connecting observation + gate + reset', () => {
    assert.ok(INDEX_SRC.includes('function _checkPrimaryStartingStuck()'), 'primary helper missing');
    assert.ok(INDEX_SRC.includes("noteStartingObservation?.('root')"), 'primary observation note missing');
    assert.ok(INDEX_SRC.includes('let primaryStartingStuckFailed = false;'), 'primary stuck flag missing');
    assert.ok(INDEX_SRC.includes('if (primaryStartingStuckFailed)'), 'primary no-retry gate missing');
    assert.ok(INDEX_SRC.includes('primaryStartingStuckFailed = false;'), 'open branch must clear the flag');
    assert.ok(INDEX_SRC.includes("sessionLabel: 'primary'"), 'notice must use the reporter with sessionLabel primary');
});
