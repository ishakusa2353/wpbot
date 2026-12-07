'use strict';
/**
 * Maya D7-1 (§7, Q21) — reporter gaps: quiet-hours enforcement +
 * sessionLabel in command-crash cards + primary 440 report (B4, verify).
 *
 * Q21 (Prime-approved): quiet hours DEFAULT OFF; critical/401/security
 * alerts are NEVER muted. Non-P0 inside the window is QUEUED
 * (queuedReason 'quiet-hours'), never dropped; flushQueue() sends it
 * later. Window is Dhaka local time, 23–7 by default.
 *
 * Run: node tests/S7_reporter_gaps.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const reporter = require('../lib/mayaErrorReporter');
const settings = require('../settings');
const mayaProfile = require('../lib/mayaProfile');

// Dhaka clock epochs (UTC ms): 02:00 = inside window, 10:00 = outside.
const T_0200_DHAKA = 1795982400000; // 2026-11-30 02:00 Dhaka
const T_1000_DHAKA = 1795924800000; // 2026-11-29 10:00 Dhaka
const T_2259_DHAKA = 1795971540000; // 22:59 Dhaka
const T_2300_DHAKA = 1795971600000; // 23:00 Dhaka
const T_0659_DHAKA = 1796000340000; // 06:59 Dhaka
const T_0700_DHAKA = 1796000400000; // 07:00 Dhaka

let nowMs = T_0200_DHAKA;
let sentCards = [];
let sentTexts = [];

function freshLedger() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-errrep-s7-'));
    nowMs = T_0200_DHAKA;
    sentCards = [];
    sentTexts = [];
    reporter.resetForTests();
    reporter.setClockForTests(() => nowMs);
    reporter.setLedgerPathForTests(path.join(dir, 'maya_error_reports.json'));
    reporter.setSenders({
        sendCard: async (card) => { sentCards.push(card); return true; },
        sendText: async (card) => { sentTexts.push(card); return true; }
    });
    mayaProfile._setScannerForTests({ getHardwareSnapshot: () => ({ ramTotalMb: 4096, diskFreeMb: 40000, diskTotalMb: 40000, vcpu: 2 }) });
    mayaProfile._clearCacheForTests();
    return dir;
}

function enableQuiet() {
    settings.maya.reporter.quietHoursEnabled = true;
    settings.maya.reporter.quietStartHour = 23;
    settings.maya.reporter.quietEndHour = 7;
}

function restoreQuiet() {
    settings.maya.reporter.quietHoursEnabled = false;
    settings.maya.reporter.quietStartHour = 23;
    settings.maya.reporter.quietEndHour = 7;
}

test('Q21 default: quiet hours OFF out of the box', () => {
    const cfg = reporter.getReporterConfig();
    assert.equal(cfg.quietHoursEnabled, false);
    assert.equal(cfg.quietStartHour, 23);
    assert.equal(cfg.quietEndHour, 7);
});

test('quiet window: non-P0 report is QUEUED (never sent, never dropped)', async () => {
    freshLedger();
    try {
        enableQuiet();
        const res = await reporter.report({
            type: 'command', message: 's7-quiet-plain-error', file: 'commands/test.js', function: 'run', command: '.test'
        });
        assert.equal(res.ok, true);
        assert.equal(res.queued, true);
        assert.equal(res.queuedReason, 'quiet-hours');
        assert.equal(sentCards.length, 0);
        assert.equal(sentTexts.length, 0);
        const q = reporter.getQueueForTests();
        assert.equal(q.length, 1);
        assert.equal(q[0].queuedReason, 'quiet-hours');
        const stats = reporter.getReporterStats();
        assert.equal(stats.queued, 1);
        assert.equal(stats.quietQueued, 1);
        assert.equal(stats.sent, 0);
    } finally { restoreQuiet(); }
});

test('Q21 P0 bypass: crash / security / 401-message are NEVER muted in the window', async () => {
    freshLedger();
    try {
        enableQuiet();
        const r1 = await reporter.report({ type: 'crash', message: 's7-quiet-crash', file: 'index.js', function: 'main' });
        assert.equal(r1.sent, true);
        const r2 = await reporter.report({ type: 'security', message: 's7-quiet-security', file: 'lib/x.js', function: 'f' });
        assert.equal(r2.sent, true);
        const r3 = await reporter.report({ type: 'command', message: 's7-quiet-401 session 401 logged out', file: 'lib/sessionManager.js', function: 'f', command: '.x' });
        assert.equal(r3.sent, true);
        assert.equal(sentCards.length, 3);
        assert.equal(reporter.getReporterStats().quietQueued, 0);
    } finally { restoreQuiet(); }
});

test('outside the window: non-P0 sends normally even with quiet enabled', async () => {
    freshLedger();
    try {
        enableQuiet();
        nowMs = T_1000_DHAKA;
        const res = await reporter.report({ type: 'command', message: 's7-daytime-error', file: 'commands/test.js', function: 'run', command: '.test' });
        assert.equal(res.sent, true);
        assert.equal(sentCards.length, 1);
    } finally { restoreQuiet(); }
});

test('window boundaries (Dhaka): 22:59 sends, 23:00 queues, 06:59 queues, 07:00 sends', async () => {
    freshLedger();
    try {
        enableQuiet();
        nowMs = T_2259_DHAKA;
        assert.equal((await reporter.report({ type: 'command', message: 's7-bound-2259', file: 'commands/test.js', function: 'run', command: '.t1' })).sent, true);
        nowMs = T_2300_DHAKA;
        assert.equal((await reporter.report({ type: 'command', message: 's7-bound-2300', file: 'commands/test.js', function: 'run', command: '.t2' })).queuedReason, 'quiet-hours');
        nowMs = T_0659_DHAKA;
        assert.equal((await reporter.report({ type: 'command', message: 's7-bound-0659', file: 'commands/test.js', function: 'run', command: '.t3' })).queuedReason, 'quiet-hours');
        nowMs = T_0700_DHAKA;
        assert.equal((await reporter.report({ type: 'command', message: 's7-bound-0700', file: 'commands/test.js', function: 'run', command: '.t4' })).sent, true);
        // 07:00-র send-টি piggyback-এ queue-র quiet-এন্ট্রি flush-ও করে
        // (burst-cap 3-এ আটকে 1টি বাকি থাকতে পারে) — তাই কার্ড >= 2।
        assert.equal(sentCards.length >= 2, true);
        assert.equal(reporter.getReporterStats().quietQueued, 2);
    } finally { restoreQuiet(); }
});

test('quiet-queued entry flushes later via flushQueue() once the window ends', async () => {
    freshLedger();
    try {
        enableQuiet();
        await reporter.report({ type: 'command', message: 's7-flush-later', file: 'commands/test.js', function: 'run', command: '.test' });
        assert.equal(sentCards.length, 0);
        nowMs = T_1000_DHAKA;
        const flushed = await reporter.flushQueue();
        assert.equal(flushed.flushed >= 1, true);
        assert.equal(sentCards.length, 1);
        assert.equal(reporter.getQueueForTests().length, 0);
    } finally { restoreQuiet(); }
});

test('sessionLabel: buildErrorCard shows the session line; main.js execMod catch passes it', () => {
    const card = reporter.buildErrorCard({
        type: 'command', file: 'commands/test.js', command: '.test',
        reason: 'boom', sessionLabel: 'primary', stack: '', count: 1
    });
    assert.match(card, /সেশন/);
    assert.match(card, /primary/);
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(mainSrc, /sessionLabel: _sessionLabel/);
    assert.match(mainSrc, /sock\?\.user\?\.id/);
    const cardNoSession = reporter.buildErrorCard({
        type: 'command', file: 'commands/test.js', command: '.test',
        reason: 'boom', sessionLabel: '', stack: '', count: 1
    });
    assert.doesNotMatch(cardNoSession, /সেশন:/);
});

test('primary 440 report already exists (B4) — verify, not re-implement', () => {
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(indexSrc, /440 কনফ্লিক্ট/);
    assert.match(indexSrc, /type: 'connection'/);
    assert.match(indexSrc, /sessionLabel: 'primary'/);
    // settings.js comment no longer claims the wiring is missing (D7-1).
    const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.doesNotMatch(settingsSrc, /enforcement এখনো wiring-এ নেই/);
    assert.match(settingsSrc, /D7-1: enforcement lib\/mayaErrorReporter\.js-এ wired/);
});
