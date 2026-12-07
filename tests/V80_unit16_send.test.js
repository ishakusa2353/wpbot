'use strict';
/**
 * v8.0 U16 A1.6 — PUBG silent send gap (lib/ui/progressEngine.js).
 *
 * Live 2026-12-03 18:21: PUBG (1.48 GB) hit 100% at 18:14:02, the
 * "document sent" line came at 18:15:54 (Self) / 18:16:14 (MSk) —
 * 112s/132s of SILENCE with ZERO send lines between. The card kept
 * showing the download bar at 100% with a (fake) speed while the user
 * saw nothing. Two parts:
 *   (a) RENDERER (this file, testable now): the upload step renders
 *       `📤 পাঠানো হচ্ছে — <size> • <elapsed mm:ss>` with NO bar, NO %,
 *       NO speed (Baileys gives no upload callback — a % here would be
 *       a lie). The download steps are unchanged.
 *   (b) WATCHDOG (commands/apk.js `sendDocumentWithWatchdog`, tested
 *       below): send start/done log lines + a size-aware timeout +
 *       ONE retry from the local file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const progress = require('../lib/ui/progressEngine');

test('V80/U16-A1.6: upload step — send phase, no bar/%/speed, elapsed time', () => {
    const text = progress.buildProgressText({
        title: 'PUBG MOBILE', step: 'upload',
        received: 1480766155, total: 1480766155, pct: 100,
        speedBps: 5000000, elapsedSec: 132, etaSec: 0,
    });
    assert.match(text, /📤 পাঠানো হচ্ছে/);
    assert.match(text, /1\.48 GB/);
    assert.match(text, /02:12/, '১৩২ সেকেন্ড → 02:12');
    assert.ok(!text.includes('█'), 'সেন্ড-ধাপে বার থাকবে না');
    assert.ok(!text.includes('100%'), 'সেন্ড-ধাপে % থাকবে না');
    assert.ok(!text.includes('গতি'), 'সেন্ড-ধাপে গতি থাকবে না');
    assert.ok(!text.includes('বাকি'), 'সেন্ড-ধাপে ETA থাকবে না');
    assert.match(text, /\(5\/6\)/, 'ধাপ-সংখ্যা (5/6) অপরিবর্তিত');
});

test('V80/U16-A1.6: upload step — thumb caption, same rule', () => {
    const cap = progress.buildThumbCaption({
        title: 'PUBG MOBILE', step: 'upload',
        received: 1480766155, total: 1480766155, pct: 100,
        speedBps: 5000000, elapsedSec: 65, etaSec: 0,
        thumbnailUrl: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
    });
    assert.match(cap, /📤 পাঠানো হচ্ছে/);
    assert.match(cap, /01:05/);
    assert.ok(!cap.includes('100%'), 'থাম্ব-ক্যাপশনেও সেন্ড-ধাপে % নয়');
    assert.ok(!cap.includes('গতি'), 'থাম্ব-ক্যাপশনেও সেন্ড-ধাপে গতি নয়');
    assert.match(cap, /📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে/, 'status-লেবেল অপরিবর্তিত');
});

test('V80/U16-A1.6: download step — bar/%/speed unchanged (no regression)', () => {
    const text = progress.buildProgressText({
        title: 'গান', step: 'download',
        received: 5000000, total: 10000000, pct: 50,
        speedBps: 250000, elapsedSec: 20, etaSec: 20,
    });
    assert.match(text, /50%/);
    assert.match(text, /█/);
    assert.match(text, /গতি/);
    assert.match(text, /বাকি/);
});

test('V80/U16-A1.6: formatElapsedMmSs — pure table', () => {
    assert.equal(progress.formatElapsedMmSs(0), '00:00');
    assert.equal(progress.formatElapsedMmSs(5), '00:05');
    assert.equal(progress.formatElapsedMmSs(65), '01:05');
    assert.equal(progress.formatElapsedMmSs(132), '02:12');
    assert.equal(progress.formatElapsedMmSs(3600), '60:00');
    assert.equal(progress.formatElapsedMmSs(-3), '00:00');
});

// ─────────────────────────────────────────────────────────────────────
// (b) WATCHDOG — commands/apk.js `sendDocumentWithWatchdog`
// ─────────────────────────────────────────────────────────────────────
// The real budget is max(120s, size/5MBps) — the timing tests pass the
// TEST-ONLY 6th parameter (a 50ms budget) instead of waiting 120s+.
// Production callers never pass it.

const apkCmd = require('../commands/apk');
const { sendDocumentWithWatchdog, sendWatchdogMs } = apkCmd;

function captureConsole() {
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; } };
}

function mockWatchSock({ neverResolve = false, failTimes = 0, failError = null } = {}) {
    let calls = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async () => {
            calls += 1;
            if (calls <= failTimes) throw (failError || new Error('send failed'));
            if (neverResolve) return new Promise(() => {}); // hangs forever
            return { key: { id: `sent-${calls}` } };
        },
    };
    return { sock, get calls() { return calls; } };
}

const DOC = { document: { url: '/tmp/fake.apk' }, mimetype: 'application/vnd.android.package-archive', fileName: 'Test.apk', caption: 'test' };

test('V80/U16-A1.6-W1: sendWatchdogMs — 120s floor, then size/5MBps (PUBG 1.48GB → ~282s)', () => {
    assert.equal(sendWatchdogMs(0), 120000, '0 bytes → 120s floor');
    assert.equal(sendWatchdogMs(12344), 120000, 'small file → 120s floor');
    assert.equal(sendWatchdogMs(600 * 1024 * 1024), 120000, '600MB → 120s (600/5=120s, at the floor)');
    assert.equal(sendWatchdogMs(1480766155), 282000, 'PUBG 1.48GB → 282s (1480766155/5242880=282.47 → floor 282)');
    assert.equal(sendWatchdogMs(-5), 120000, 'negative → floor');
    assert.equal(sendWatchdogMs(undefined), 120000, 'undefined → floor');
});

test('V80/U16-A1.6-W2: fast send — one attempt, send start/done logs with the id', async () => {
    const { sock } = mockWatchSock();
    const cap = captureConsole();
    try {
        const res = await sendDocumentWithWatchdog(sock, 'u16-w2@test', DOC, {}, 12344);
        assert.equal(res?.key?.id, 'sent-1', 'first attempt returns its result');
        assert.ok(cap.lines.some((l) => l.includes('[apk] send start size=12344 budgetMs=120000')), 'send start logged with size + budget');
        assert.ok(cap.lines.some((l) => l.includes('[apk] send done ms=') && l.includes('id=sent-1')), 'send done logged with the id');
        assert.ok(!cap.lines.some((l) => l.includes('retry')), 'no retry on a fast send');
    } finally {
        cap.restore();
    }
});

test('V80/U16-A1.6-W3: hanging send — SEND_TIMEOUT after the budget, ONE retry from the local file, retry success', async () => {
    // First attempt hangs, second resolves (the retry re-uses the same
    // local file — no re-download; the mock counts attempts).
    let calls = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async () => {
            calls += 1;
            if (calls === 1) return new Promise(() => {}); // hangs → timeout
            return { key: { id: `sent-${calls}` } };
        },
    };
    const cap = captureConsole();
    try {
        const res = await sendDocumentWithWatchdog(sock, 'u16-w3@test', DOC, {}, 12344, 50);
        assert.equal(res?.key?.id, 'sent-2', 'retry (attempt 2) returns its result');
        assert.equal(calls, 2, 'exactly 2 attempts — one retry, never more');
        assert.ok(cap.lines.some((l) => l.includes('send timeout after 50ms — retrying once from local file')), 'timeout + retry logged');
        assert.ok(cap.lines.some((l) => l.includes('[apk] send done (retry) ms=') && l.includes('id=sent-2')), 'retry done logged');
    } finally {
        cap.restore();
    }
});

test('V80/U16-A1.6-W4: both attempts hang — throws SEND_TIMEOUT (no third attempt)', async () => {
    const m = mockWatchSock({ neverResolve: true });
    const cap = captureConsole();
    try {
        await assert.rejects(
            sendDocumentWithWatchdog(m.sock, 'u16-w4@test', DOC, {}, 12344, 50),
            (e) => e.code === 'SEND_TIMEOUT',
            'second timeout throws SEND_TIMEOUT'
        );
        assert.equal(m.calls, 2, 'exactly 2 attempts — the watchdog never retries twice');
        assert.ok(cap.lines.some((l) => l.includes('send timeout after 50ms')), 'timeout logged');
    } finally {
        cap.restore();
    }
});

test('V80/U16-A1.6-W5: immediate send error (not a timeout) — propagates at once, NO retry', async () => {
    const err = new Error('canceled');
    err.name = 'CanceledError';
    err.code = 'ERR_CANCELED';
    const m = mockWatchSock({ failTimes: 99, failError: err });
    const cap = captureConsole();
    try {
        await assert.rejects(
            sendDocumentWithWatchdog(m.sock, 'u16-w5@test', DOC, {}, 12344, 50),
            (e) => e.name === 'CanceledError',
            'a thrown send error propagates unchanged'
        );
        assert.equal(m.calls, 1, 'no retry on a thrown error — only SEND_TIMEOUT retries');
        assert.ok(!cap.lines.some((l) => l.includes('retrying once')), 'no retry logged');
    } finally {
        cap.restore();
    }
});
