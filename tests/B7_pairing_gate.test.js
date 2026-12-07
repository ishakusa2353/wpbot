'use strict';
/**
 * Maya Stage 3 Phase B — B7 pairing gate + QR card.
 *
 * Verifies lib/pairingGate.js directly (gate rules, caps, cooldown,
 * QR card via the real `qrcode` package when installed) plus
 * source-level wiring checks for lib/sessionManager.js / index.js /
 * settings.js. The QR card's real WhatsApp rendering is NOT verifiable
 * here — never claimed (Phase H). commands/pair.js is NOT touched (Q1
 * deferred — U3-5 owns it).
 *
 * Note: the full suite runs WITHOUT node_modules, where `qrcode` is
 * absent — buildQrCard then degrades with a clear error instead of
 * crashing, and the tests assert that path. With node_modules present
 * the same tests assert the real PNG.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const pairingGate = require('../lib/pairingGate');
const settings = require('../settings');

const SM_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const GATE_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'pairingGate.js'), 'utf8');
const PAIR_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'pair.js'), 'utf8');

let qrcodeAvailable = false;
try { require.resolve('qrcode'); qrcodeAvailable = true; } catch {}

const T0 = 1000000000000;
const step = (i) => T0 + i * 61000; // past the 60s cooldown each time

test('B7: gate — allowed while SCAN_QR_CODE; allowed while STARTING + QR', () => {
    pairingGate._clearAll();
    const r1 = pairingGate.tryRequestCode('s1', 'manual', { state: 'SCAN_QR_CODE', nowMs: T0 });
    assert.equal(r1.allowed, true);
    assert.equal(r1.reason, 'ok');
    assert.equal(r1.attemptsLeft, 9);
    const r2 = pairingGate.tryRequestCode('s2', 'manual', { state: 'STARTING', hasQr: true, nowMs: T0 });
    assert.equal(r2.allowed, true);
});

test('B7: gate — denied (state) when WORKING / STARTING without QR / STOPPED', () => {
    pairingGate._clearAll();
    for (const [state, hasQr] of [['WORKING', false], ['WORKING', true], ['STARTING', false], ['STOPPED', true], ['', false], ['FAILED', true]]) {
        const r = pairingGate.tryRequestCode('s', 'manual', { state, hasQr, nowMs: T0 });
        assert.equal(r.allowed, false, `state=${state} hasQr=${hasQr} must be denied`);
        assert.equal(r.reason, 'state');
        assert.equal(r.notifyCap, false);
    }
    // A state denial consumes no attempts.
    assert.equal(pairingGate.getGateStats('s').manual, 0);
});

test('B7: gate — manual cap 10, then cap denial + notice once', () => {
    pairingGate._clearAll();
    for (let i = 0; i < 10; i++) {
        const r = pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(i) });
        assert.equal(r.allowed, true, `attempt ${i + 1} must be allowed`);
    }
    const denied = pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(10) });
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'cap');
    assert.equal(denied.attemptsLeft, 0);
    assert.equal(denied.notifyCap, true, 'first cap denial must flag the owner notice');
    const denied2 = pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(11) });
    assert.equal(denied2.notifyCap, false, 'notice must fire only once per cap episode');
});

test('B7: gate — recovery cap is a SEPARATE counter (10 + 10)', () => {
    pairingGate._clearAll();
    for (let i = 0; i < 10; i++) {
        assert.equal(pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(i) }).allowed, true);
    }
    assert.equal(pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(10) }).allowed, false);
    for (let i = 0; i < 10; i++) {
        assert.equal(pairingGate.tryRequestCode('s', 'recovery', { state: 'SCAN_QR_CODE', nowMs: step(i) }).allowed, true, `recovery ${i + 1} must be allowed`);
    }
    assert.equal(pairingGate.tryRequestCode('s', 'recovery', { state: 'SCAN_QR_CODE', nowMs: step(10) }).reason, 'cap');
    assert.deepEqual(pairingGate.getGateStats('s'), { manual: 10, recovery: 10, manualCapNotified: true, recoveryCapNotified: true });
});

test('B7: gate — 60s cooldown between attempts; allowed again after it', () => {
    pairingGate._clearAll();
    assert.equal(pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: T0 }).allowed, true);
    const early = pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: T0 + 1000 });
    assert.equal(early.allowed, false);
    assert.equal(early.reason, 'cooldown');
    assert.ok(early.remainingMs > 0 && early.remainingMs <= 60000);
    assert.equal(early.attemptsUsed, 1, 'a cooldown denial consumes no attempt');
    const later = pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: T0 + 60000 });
    assert.equal(later.allowed, true);
});

test('B7: gate — resetGate clears counters + cap notice', () => {
    pairingGate._clearAll();
    for (let i = 0; i < 10; i++) pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(i) });
    assert.equal(pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(10) }).reason, 'cap');
    pairingGate.resetGate('s');
    assert.deepEqual(pairingGate.getGateStats('s'), { manual: 0, recovery: 0, manualCapNotified: false, recoveryCapNotified: false });
    assert.equal(pairingGate.tryRequestCode('s', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(11) }).allowed, true);
});

test('B7: gate — different sessions are independent', () => {
    pairingGate._clearAll();
    for (let i = 0; i < 10; i++) pairingGate.tryRequestCode('a', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(i) });
    assert.equal(pairingGate.tryRequestCode('a', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(10) }).allowed, false);
    assert.equal(pairingGate.tryRequestCode('b', 'manual', { state: 'SCAN_QR_CODE', nowMs: step(10) }).allowed, true);
});

test('B7: QR card — real PNG when qrcode is installed, clear error when not', async () => {
    if (!qrcodeAvailable) {
        await assert.rejects(pairingGate.buildQrCard('test-qr-string'), /qrcode package unavailable/);
        const res = await pairingGate.sendQrCard(async () => {}, '8801xxxxxxxxx@s.whatsapp.net', 'test-qr-string');
        assert.equal(res.sent, false);
        assert.match(res.reason, /qrcode package unavailable/);
        return;
    }
    const card = await pairingGate.buildQrCard('test-qr-string-for-maya-b7', { validSeconds: 45 });
    assert.equal(card.mime, 'image/png');
    assert.equal(card.validSeconds, 45);
    assert.ok(Buffer.isBuffer(card.buffer), 'PNG must be a Buffer');
    assert.ok(card.buffer.length > 1000, `PNG suspiciously small (${card.buffer.length} bytes)`);
    assert.deepEqual([...card.buffer.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'not a PNG (magic bytes)');
    assert.ok(card.expiryText.includes('45'), 'expiry text must carry the validity window');
    assert.ok(!card.expiryText.includes('test-qr-string'), 'expiry text must never contain the QR string');
});

test('B7: QR card — buildQrCard rejects an empty QR string', async () => {
    await assert.rejects(pairingGate.buildQrCard(''), /qrText must be a non-empty string/);
    await assert.rejects(pairingGate.buildQrCard(null), /qrText must be a non-empty string/);
});

test('B7: QR card — sendQrCard sends ONLY to the given owner JID', async () => {
    if (!qrcodeAvailable) {
        // Degrade path already covered above; nothing to send.
        assert.equal(qrcodeAvailable, false);
        return;
    }
    const calls = [];
    const sendFn = async (jid, msg) => { calls.push({ jid, msg }); };
    const owner = '8801869332798@s.whatsapp.net';
    const res = await pairingGate.sendQrCard(sendFn, owner, 'test-qr-string-for-maya-b7', { validSeconds: 45 });
    assert.equal(res.sent, true);
    assert.ok(res.bytes > 1000);
    assert.equal(calls.length, 1, 'exactly one send');
    assert.equal(calls[0].jid, owner, 'must send ONLY to the owner JID');
    assert.ok(Buffer.isBuffer(calls[0].msg.image), 'image must be a PNG buffer');
    assert.deepEqual([...calls[0].msg.image.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.ok(typeof calls[0].msg.caption === 'string' && calls[0].msg.caption.includes('45'));
});

test('B7: QR card — sendQrCard refuses a bad owner JID / missing sender', async () => {
    const calls = [];
    const sendFn = async (jid, msg) => { calls.push({ jid, msg }); };
    assert.deepEqual((await pairingGate.sendQrCard(sendFn, '', 'qr')).reason, 'bad-owner-jid');
    assert.deepEqual((await pairingGate.sendQrCard(sendFn, 'not-a-jid', 'qr')).reason, 'bad-owner-jid');
    assert.deepEqual((await pairingGate.sendQrCard(null, '8801@s.whatsapp.net', 'qr')).reason, 'no-sender');
    assert.equal(calls.length, 0, 'nothing sent on refusal');
});

test('B7: settings knobs — maxAttempts 10 / maxRecoveryAttempts 10 / cooldown 60000 / qrTimeout 45000', () => {
    assert.equal(settings.pairing.maxAttempts, 10);
    assert.equal(settings.pairing.maxRecoveryAttempts, 10);
    assert.equal(settings.pairing.attemptCooldownMs, 60000);
    assert.equal(settings.pairing.qrTimeoutMs, 45000);
});

test('B7: pairingGate never logs the code/QR', () => {
    assert.ok(!GATE_SRC.includes('console.log'), 'gate module must not log at all');
    assert.ok(!GATE_SRC.includes('logSub') && !GATE_SRC.includes('logEvent'), 'gate module must not log');
});

test('B7: sessionManager — pairing site gate + QR-card branch + reset on open', () => {
    assert.ok(SM_SRC.includes("tryRequestCode?.(cleanPhone, 'manual'"), 'sub pairing site must call the gate');
    assert.ok(SM_SRC.includes("record.pairingSent = false;"), 'denied gate must reset pairingSent');
    assert.ok(SM_SRC.includes("if (qr && needsPair && !requestPairing && record.lastQrSent !== qr)"), 'QR-card branch condition wrong');
    assert.ok(SM_SRC.includes("sendQrCard?.("), 'QR-card branch must send via pairingGate');
    assert.ok(SM_SRC.includes('record.lastQrSent = null;'), 'open branch must clear QR dedupe');
    assert.ok(SM_SRC.includes('pairingGate?.resetGate?.(cleanPhone)'), 'open branch must reset the gate');
    assert.ok(!SM_SRC.includes('logSub(\'QR-CARD\', `+${cleanPhone} QR card sent to owner (${qr}'), 'QR string must never be logged');
});

test('B7: index.js — primary pairing site gate, 10-cap, old 3-attempt counters gone', () => {
    assert.ok(INDEX_SRC.includes("tryRequestCode?.('root', 'manual'"), 'primary pairing site must call the gate');
    assert.ok(INDEX_SRC.includes("MAX_PAIRING_CODE_ATTEMPTS = Number(settings.pairing?.maxAttempts) || 10"), '10-cap must come from settings');
    assert.ok(!INDEX_SRC.includes('pairingCodeAttempts++'), 'old 3-attempt counter must be gone');
    assert.ok(!INDEX_SRC.includes('pairingCodeBlockedUntil = Date.now()'), 'old cooldown bookkeeping must be gone');
    assert.ok(!INDEX_SRC.includes('Pairing code failed 3 times'), 'old "3 times" message must be gone');
    assert.ok(INDEX_SRC.includes("pairingGateMod?.resetGate?.('root')"), 'open branch must reset the gate');
});

test('B7: commands/pair.js untouched (Q1 deferred — U3-5 owns it)', () => {
    assert.ok(!PAIR_SRC.includes('pairingGate'), 'pair.js must not reference the gate');
    assert.ok(!PAIR_SRC.includes('B7'), 'pair.js must not carry a B7 marker');
});
