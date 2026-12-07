'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-2 warm-up gate tests.
 *
 * S3_warmup: open sets warmupUntil; heavy/auto blocked during warm-up,
 * light text flows; expiry returns to full mode; WORKING payload
 * carries the warmup flag. tmpDir-free (pure in-memory module).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const w = require('../lib/sessionWarmup');
const sessionState = require('../lib/sessionState');

test('startWarmup: default 45 minutes from now', () => {
    w._clearAll();
    const now = Date.now();
    const r = w.startWarmup('8801000000000', { now });
    assert.equal(r.warmupMinutes, 45);
    assert.equal(r.warmupUntil, now + 45 * 60 * 1000);
    assert.equal(w.isWarmingUp('8801000000000', now), true);
    assert.equal(w.warmupRemainingMs('8801000000000', now), 45 * 60 * 1000);
    w._clearAll();
});

test('startWarmup: custom minutes respected, capped at 24h', () => {
    w._clearAll();
    const now = 1000000;
    assert.equal(w.startWarmup('a', { now, warmupMinutes: 10 }).warmupUntil, now + 10 * 60 * 1000);
    assert.equal(w.startWarmup('b', { now, warmupMinutes: 99999 }).warmupMinutes, 24 * 60);
    assert.equal(w.startWarmup('c', { now, warmupMinutes: -5 }).warmupMinutes, 45);
    w._clearAll();
});

test('warm-up: heavy/auto kinds blocked, light text allowed', () => {
    w._clearAll();
    const now = Date.now();
    w.startWarmup('s1', { now });
    for (const kind of ['ai', 'media', 'download', 'sticker', 'broadcast', 'auto']) {
        assert.equal(w.isBlocked('s1', kind, now), true, kind);
    }
    assert.equal(w.isBlocked('s1', 'text', now), false);
    assert.equal(w.isBlocked('s1', 'unknown-kind', now), false);
    w._clearAll();
});

test('warm-up: expiry returns to full mode (heavy allowed again)', () => {
    w._clearAll();
    const now = 5000000;
    w.startWarmup('s1', { now, warmupMinutes: 45 });
    const after = now + 45 * 60 * 1000;
    assert.equal(w.isWarmingUp('s1', after), false);
    assert.equal(w.isBlocked('s1', 'ai', after), false);
    assert.equal(w.warmupRemainingMs('s1', after), 0);
    const st = w.getStatus('s1', after);
    assert.equal(st.warmingUp, false);
    assert.equal(st.warmupUntil, 0);
    w._clearAll();
});

test('warm-up: per-session isolation (one session warm, another full)', () => {
    w._clearAll();
    const now = Date.now();
    w.startWarmup('warm-one', { now });
    assert.equal(w.isWarmingUp('warm-one', now), true);
    assert.equal(w.isWarmingUp('cold-one', now), false);
    assert.equal(w.isBlocked('cold-one', 'ai', now), false);
    w._clearAll();
});

test('warm-up: endWarmup clears early; restart re-arms', () => {
    w._clearAll();
    const now = Date.now();
    w.startWarmup('s1', { now });
    assert.equal(w.endWarmup('s1'), true);
    assert.equal(w.isWarmingUp('s1', now), false);
    assert.equal(w.endWarmup('s1'), false);
    const r = w.startWarmup('s1', { now, warmupMinutes: 5 });
    assert.equal(w.isWarmingUp('s1', now), true);
    assert.equal(r.warmupMinutes, 5);
    w._clearAll();
});

test('warm-up: getStatus reports remaining ms while warming', () => {
    w._clearAll();
    const now = 9000000;
    w.startWarmup('s1', { now, warmupMinutes: 30 });
    const st = w.getStatus('s1', now + 10 * 60 * 1000);
    assert.equal(st.warmingUp, true);
    assert.equal(st.remainingMs, 20 * 60 * 1000);
    assert.equal(st.warmupUntil, now + 30 * 60 * 1000);
    w._clearAll();
});

test('warm-up: unknown session is never warming', () => {
    w._clearAll();
    assert.equal(w.isWarmingUp('nope'), false);
    assert.equal(w.isBlocked('nope', 'ai'), false);
    assert.deepEqual(w.getStatus('nope'), { sessionId: 'nope', warmingUp: false, warmupUntil: 0, remainingMs: 0 });
});

test('warm-up: startWarmup throws on empty session id', () => {
    assert.throws(() => w.startWarmup(''), /sessionId/);
    assert.throws(() => w.startWarmup(null), /sessionId/);
});

test('WORKING payload: warmup flag merges into sessionState data', () => {
    const id = 'warmup-payload-test';
    sessionState.setSessionState(id, 'WORKING', { warmup: true, warmupUntil: 123456789 });
    const got = sessionState.getSessionState(id);
    assert.equal(got.state, 'WORKING');
    assert.equal(got.data.warmup, true);
    assert.equal(got.data.warmupUntil, 123456789);
    sessionState.setSessionState(id, 'WORKING', { warmup: false, warmupUntil: 0 });
    assert.equal(sessionState.getSessionState(id).data.warmup, false);
});

test('settings: session.warmupMinutes knob exists, default 45', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /warmupMinutes:\s*envNum\('SESSION_WARMUP_MINUTES',\s*45/);
});

test('wiring: open branches start warm-up + set WORKING warmup flag', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(sm, /sessionWarmup\?\.startWarmup\?\.\(cleanPhone/);
    assert.match(sm, /warmup:\s*true/);
    assert.match(ix, /sessionWarmupMod\?\.startWarmup\?\.\('root'/);
    assert.match(ix, /warmup:\s*true/);
});
