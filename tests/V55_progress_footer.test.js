'use strict';
/**
 * v5.5-A §3 — decimal-SI progress units (apkEngine.progressBar) +
 * final onProgress parity.
 *
 * The old bar rendered MiB (163,400,000 B → "155.8 MB") while the
 * caption rendered decimal MB ("163.4 MB") — a 4.8% disagreement for
 * the same file. The bar now uses fmtSizeDecimal, exactly like the
 * caption. The final onProgress call must carry received == total
 * (the old stream wiring never guaranteed the last tick).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const apkEngine = require('../lib/media/apkEngine');

const { progressBar, fmtSizeDecimal } = apkEngine;

test('V55/progress-1: progressBar uses decimal SI, matching the caption', () => {
    assert.equal(fmtSizeDecimal(163400000), '163.4 MB', 'decimal anchor (binary would be 155.8 MB)');
    const bar = progressBar(163400000, 163400000);
    assert.ok(bar.includes('163.4 MB'), `bar must say 163.4 MB, got: ${bar}`);
    assert.ok(!bar.includes('155.8 MB'), 'MiB value must be gone');
    assert.ok(bar.includes('100%'), 'full bar at 100%');

    const half = progressBar(81700000, 163400000);
    assert.ok(half.includes('81.7 MB/163.4 MB'), `half bar, got: ${half}`);
    assert.ok(half.includes('50%'), 'half bar at 50%');

    const small = progressBar(500, 2000);
    assert.ok(small.includes('500 B/2 KB'), `small sizes, got: ${small}`);
    assert.ok(small.includes('25%'));
});

test('V55/progress-2: no ✅ in any progressBar output (5.5-B owns the success mark, not the bar)', () => {
    for (const [r, t] of [[0, 0], [0, 1000], [500, 1000], [1000, 1000], [123456789, 987654321]]) {
        const bar = progressBar(r, t);
        assert.ok(!bar.includes('✅'), `bar must never contain ✅: ${bar}`);
        assert.ok(bar.includes('📥'), 'bar keeps the download glyph');
    }
});

test('V55/progress-3: bar shape — 10 blocks, percent, size part', () => {
    const bar = progressBar(300, 1000);
    assert.match(bar, /^\u{1F4E5} ডাউনলোড হচ্ছে\.\.\. \[[█░]{10}\] 30% • /u, `shape, got: ${bar}`);
    const filled = (bar.match(/█/g) || []).length;
    assert.equal(filled, 3, '30% → 3 filled blocks');
});

test('V55/progress-4: final onProgress call has received == total', async () => {
    const FULL = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(19996, 0x42)]);
    const httpGet = async () => ({ data: Readable.from([FULL]), headers: {} });
    const ticks = [];
    let res = null;
    try {
        res = await apkEngine.downloadApk({
            url: 'https://example.invalid/progress.apk',
            fileName: 'progress-test.apk',
            sizeBytes: FULL.length,
            onProgress: (received, total) => ticks.push([received, total]),
            httpGet,
            acceptRanges: false,
        });
        assert.ok(ticks.length >= 1, 'at least the final tick must fire');
        const last = ticks[ticks.length - 1];
        assert.deepEqual(last, [FULL.length, FULL.length], 'final tick: received == total');
        assert.equal(res.sizeBytes, FULL.length);
    } finally {
        if (res) await res.cleanupFile();
    }
});
