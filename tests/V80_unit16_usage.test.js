'use strict';
/**
 * v8.0 U16 A3.6 — usage visibility (lib/systemOptimizer.js).
 *
 * Live memory/disk was UNVERIFIED (§1.5: Observability empty, no
 * figures in the logs) — the next sizing cannot be evidence-based
 * until this exists. getUsageSnapshot() is cheap and never throws;
 * formatUsageLine() renders the one line for the 5-min [USAGE] log
 * and the .dash line; start()/stop() own the unref'd timer.
 * No network. CI=true so start() skips the boot deep-clean.
 */
process.env.CI = 'true';
const test = require('node:test');
const assert = require('node:assert/strict');
const sysOpt = require('../lib/systemOptimizer');
const { optimizer } = sysOpt;

test('V80/U16-A3.6: the snapshot renders with sane numbers', () => {
    const snap = sysOpt.getUsageSnapshot();
    assert.ok(snap, 'snapshot exists');
    assert.equal(typeof snap.rssMb, 'number');
    assert.ok(snap.rssMb > 0, `RSS ${snap.rssMb}MB should be positive`);
    assert.equal(typeof snap.heapUsedMb, 'number');
    assert.ok(snap.heapUsedMb > 0, `heap ${snap.heapUsedMb}MB should be positive`);
    assert.equal(typeof snap.diskFreeMb, 'number');
    assert.ok(snap.diskFreeMb > 0, `disk free ${snap.diskFreeMb}MB should be positive`);
    assert.equal(typeof snap.uptimeSec, 'number');
    assert.ok(snap.uptimeSec >= 0);
    assert.equal(typeof snap.line, 'string');
    assert.match(snap.line, /RAM \d+MB/);
    assert.match(snap.line, /হিপ \d+MB/);
    assert.match(snap.line, /ডিস্ক খালি/);
    assert.match(snap.line, /ডাউনলোড/);
    assert.match(snap.line, /কিউ/);
    assert.match(snap.line, /আপটাইম/);
});

test('V80/U16-A3.6: formatUsageLine with a fabricated snapshot', () => {
    const line = sysOpt.formatUsageLine({
        rssMb: 412, heapUsedMb: 180, diskFreeMb: 12700,
        activeDownloads: 2, queueDepth: 3, uptimeSec: 5 * 3600 + 12 * 60,
    });
    assert.match(line, /RAM 412MB/);
    assert.match(line, /হিপ 180MB/);
    assert.match(line, /ডিস্ক খালি 12\.4GB/);
    assert.match(line, /ডাউনলোড 2টি/);
    assert.match(line, /কিউ 3টি/);
    assert.match(line, /আপটাইম 5ঘ 12মি/);
});

test('V80/U16-A3.6: formatUsageLine never throws on missing figures', () => {
    const line = sysOpt.formatUsageLine({});
    assert.equal(typeof line, 'string');
    assert.match(line, /RAM \?/);
    assert.match(line, /ডিস্ক খালি \?/);
    assert.doesNotThrow(() => sysOpt.formatUsageLine(null));
    assert.doesNotThrow(() => sysOpt.getUsageSnapshot());
});

test('V80/U16-A3.6: start/stop own the 5-min usage timer', () => {
    optimizer.start();
    try {
        assert.ok(optimizer.usageLogTimer, 'usage timer runs after start');
    } finally {
        optimizer.stop();
    }
    assert.equal(optimizer.usageLogTimer, null, 'stop() clears the usage timer');
});
