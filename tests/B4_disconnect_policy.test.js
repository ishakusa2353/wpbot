'use strict';
/**
 * Maya Stage 3 Phase B — B4 disconnect policy.
 *
 * Verifies lib/disconnectPolicy.js (pure — loaded directly) plus
 * source-level wiring checks for the sessionManager / index.js close
 * handlers (live sockets are not started here).
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ACTIONS, classifyDisconnect } = require('../lib/disconnectPolicy');

const REPO_ROOT = path.join(__dirname, '..');
const SM_SRC = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
const POLICY_SRC = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'disconnectPolicy.js'), 'utf8');

test('B4: policy module is pure (no requires, no I/O)', () => {
    assert.ok(!POLICY_SRC.includes('require('), 'disconnectPolicy must not require anything');
    assert.ok(!POLICY_SRC.includes('fs.'), 'disconnectPolicy must do no I/O');
    assert.deepEqual(Object.keys(ACTIONS).sort(), [
        'FAILED_NO_RETRY', 'HALT_NOTIFY', 'PURGE_401',
        'REFRESH_VERSION_RETRY', 'RESTART', 'RESTART_FAST', 'RETRY_BACKOFF'
    ]);
});

test('B4: 401 => purge-401 (the ONLY terminal+purge path)', () => {
    const r = classifyDisconnect({ statusCode: 401, state: 'WORKING', connection: 'close' });
    assert.equal(r.action, 'purge-401');
    assert.equal(r.haltKind, null);
    // 401 wins even in QR-wait and even at max conflicts.
    assert.equal(classifyDisconnect({ statusCode: 401, state: 'SCAN_QR_CODE', connection: 'close' }).action, 'purge-401');
    assert.equal(classifyDisconnect({ statusCode: 401, conflicts: 99, maxConflicts: 4 }).action, 'purge-401');
});

test('B4: 515 / restartRequired => restart-fast', () => {
    assert.equal(classifyDisconnect({ statusCode: 515 }).action, 'restart-fast');
    assert.equal(classifyDisconnect({ statusCode: 515, retries: 99, maxRetries: 5 }).action, 'restart-fast');
});

test('B4: SCAN_QR_CODE close => failed-no-retry', () => {
    const r = classifyDisconnect({ statusCode: 428, state: 'SCAN_QR_CODE', connection: 'close' });
    assert.equal(r.action, 'failed-no-retry');
    // Unknown code in QR-wait is still no-retry.
    assert.equal(classifyDisconnect({ state: 'SCAN_QR_CODE', connection: 'close' }).action, 'failed-no-retry');
});

test('B4: SCAN_QR_CODE + 515 => restart-fast (documented exception)', () => {
    // 515 is Baileys' explicit restart signal — it outranks the QR rule.
    assert.equal(classifyDisconnect({ statusCode: 515, state: 'SCAN_QR_CODE', connection: 'close' }).action, 'restart-fast');
});

test('B4: 440 below threshold => retry-backoff; at threshold => halt-notify', () => {
    const below = classifyDisconnect({ statusCode: 440, conflicts: 2, maxConflicts: 4 });
    assert.equal(below.action, 'retry-backoff');
    const at = classifyDisconnect({ statusCode: 440, conflicts: 4, maxConflicts: 4 });
    assert.equal(at.action, 'halt-notify');
    assert.equal(at.haltKind, 'conflict');
    const over = classifyDisconnect({ statusCode: 440, conflicts: 7, maxConflicts: 4 });
    assert.equal(over.action, 'halt-notify');
});

test('B4: 402 / 406 / 403 are NEVER terminal (K-1)', () => {
    for (const code of [402, 406, 403]) {
        const r = classifyDisconnect({ statusCode: code });
        assert.equal(r.action, 'retry-backoff', `code ${code} must not be terminal`);
        assert.notEqual(r.action, 'purge-401');
        assert.notEqual(r.action, 'halt-notify');
    }
});

test('B4: retries over max => halt-notify (max-retries)', () => {
    const r = classifyDisconnect({ statusCode: 428, retries: 6, maxRetries: 5 });
    assert.equal(r.action, 'halt-notify');
    assert.equal(r.haltKind, 'max-retries');
    assert.equal(classifyDisconnect({ statusCode: 428, retries: 5, maxRetries: 5 }).action, 'retry-backoff');
});

test('B4: generic codes => retry-backoff (500, 428, 408, unknown, missing)', () => {
    for (const code of [500, 428, 408, 503, undefined, null, 'weird']) {
        assert.equal(classifyDisconnect({ statusCode: code }).action, 'retry-backoff', `code ${String(code)}`);
    }
});

test('B4: result carries a debug log object (never the raw error)', () => {
    const r = classifyDisconnect({ statusCode: 440, state: 'WORKING', connection: 'close', conflicts: 1, maxConflicts: 4 });
    assert.equal(r.log.statusCode, 440);
    assert.equal(r.log.action, 'retry-backoff');
    assert.ok(typeof r.reason === 'string' && r.reason.length > 0);
});

test('B4: defaults are safe when inputs are missing', () => {
    const r = classifyDisconnect();
    assert.equal(r.action, 'retry-backoff');
    const r2 = classifyDisconnect({ statusCode: 440 });
    assert.equal(r2.action, 'retry-backoff', 'default conflicts 0 < default maxConflicts 4');
});

test('B4: sessionManager close handler is policy-driven', () => {
    assert.ok(SM_SRC.includes("require('./disconnectPolicy')"), 'disconnectPolicy require missing');
    assert.ok(SM_SRC.includes('classifyDisconnect'), 'policy call missing');
    assert.ok(SM_SRC.includes("policy.action === 'purge-401'"), 'purge branch must be policy-gated');
    assert.ok(SM_SRC.includes("policy.action === 'failed-no-retry'"), 'QR-close branch missing');
    assert.ok(SM_SRC.includes("policy.action === 'halt-notify' && policy.haltKind === 'conflict'"), '440-halt branch must be policy-gated');
    assert.ok(SM_SRC.includes("policy.action === 'halt-notify' && policy.haltKind === 'max-retries'"), 'max-retries halt branch must be policy-gated');
    assert.ok(SM_SRC.includes("disconnect policy: ${policy.action}"), 'policy decision must be logged');
});

test('B4: 401-purge regression — purge bodies survive in both handlers', () => {
    // B5 renamed the entry points to _Inner versions (public wrappers add
    // the per-session lock); the purge body itself is unchanged.
    assert.ok(SM_SRC.includes("_removeSubSessionInner(cleanPhone, { deleteFolder: true })"), 'sub-session 401 purge body gone');
    assert.ok(INDEX_SRC.includes("purgeAllSessionArtifacts('401_loggedOut')"), 'primary 401 purge body gone');
});

test('B4: reconnect-timer leak fix — old timer cleared before a new one', () => {
    const idx = SM_SRC.indexOf('record.reconnectTimer = setTimeout');
    assert.ok(idx > 0, 'reconnect timer set missing');
    const before = SM_SRC.slice(Math.max(0, idx - 400), idx);
    assert.ok(before.includes('clearTimeout(record.reconnectTimer)'), 'old timer must be cleared before arming a new one');
});

test('B4: index.js — dead isTransient deleted, policy drives close', () => {
    assert.ok(!INDEX_SRC.includes('const isTransient ='), 'dead isTransient declaration still present');
    assert.ok(INDEX_SRC.includes("require('./lib/disconnectPolicy')") || INDEX_SRC.includes("'./lib/disconnectPolicy'"), 'disconnectPolicy require missing in index.js');
    assert.ok(INDEX_SRC.includes('classifyDisconnect'), 'policy call missing in index.js');
    assert.ok(INDEX_SRC.includes("policy.action === 'purge-401'"), 'primary purge must be policy-gated');
    assert.ok(INDEX_SRC.includes("policy.action === 'halt-notify'"), 'primary 440-halt must be policy-gated');
});

test('B4: index.js — 440-halt has a U1 reporter report (DM backup)', () => {
    const idx = INDEX_SRC.indexOf('440 কনফ্লিক্ট');
    assert.ok(idx > 0, '440-halt block missing');
    const block = INDEX_SRC.slice(idx, idx + 2500);
    assert.ok(block.includes('mayaErrorReporterMod?.report?.'), '440-halt reporter report missing');
    assert.ok(block.includes("type: 'connection'"), '440-halt report must be a connection report');
});

test('B4: index.js — pairing expiry sends an owner notice (not just a log)', () => {
    const idx = INDEX_SRC.indexOf('Code expired');
    assert.ok(idx > 0, 'pairing-expiry block missing');
    const block = INDEX_SRC.slice(idx, idx + 2000);
    assert.ok(block.includes('mayaErrorReporterMod?.report?.'), 'pairing-expiry reporter notice missing');
    assert.ok(block.includes("type: 'pairing'"), 'pairing-expiry notice must be a pairing report');
});

test('B4: no raw disconnect object is logged as JSON in either handler', () => {
    assert.ok(!SM_SRC.includes('JSON.stringify(lastDisconnect'), 'raw disconnect JSON must not be logged (sub)');
    assert.ok(!INDEX_SRC.includes('JSON.stringify(lastDisconnect'), 'raw disconnect JSON must not be logged (primary)');
});
