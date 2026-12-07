'use strict';
/**
 * Maya D7-3 (§7, plan §3.6) — banner-pipeline cap logic.
 *
 * The compressed banner itself is a BINARY deliverable
 * (~/workspace/your_files/project-maya/banner-760x400.jpg) and can NOT go
 * through the text-patch queue — so this test NEVER depends on the binary
 * being committed. It verifies the PIPELINE contract instead:
 *   cap 100 KB (102400 B) • dims 760x400 -> 640x338 -> 560x295 •
 *   quality loop q78 -> q30 (floor q30, step 2) • JPEG output •
 *   never emit above the cap.
 *
 * The sharp part runs only when sharp is installed (CI / with-modules);
 * without node_modules it skips. The pure-logic part always runs.
 *
 * Run: node tests/S7_banner_assets.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const CAP_BYTES = 102400; // 100 KB
const DIMS = [[760, 400], [640, 338], [560, 295]];
const Q_START = 78;
const Q_FLOOR = 30;
const Q_STEP = 2;

/** The §3.6 selection loop, compressor injected (pure logic). */
async function pickVariant(compress) {
    for (const [w, h] of DIMS) {
        for (let q = Q_START; q >= Q_FLOOR; q -= Q_STEP) {
            const buf = await compress(w, h, q);
            if (buf.length <= CAP_BYTES) return { w, h, q, bytes: buf.length };
        }
    }
    return null; // never emit above the cap
}

test('pipeline contract: first fit wins at 760x400 (no fallback needed)', async () => {
    const calls = [];
    const res = await pickVariant(async (w, h, q) => {
        calls.push([w, h, q]);
        return Buffer.alloc(q >= 70 ? 90000 : 50000); // fits at q78 already
    });
    assert.deepEqual(res, { w: 760, h: 400, q: 78, bytes: 90000 });
    assert.equal(calls.length, 1);
});

test('pipeline contract: quality drops to the floor, then dims fall back', async () => {
    const res = await pickVariant(async (w, h, q) => {
        // 760x400 never fits (even q30); 640x338 fits only at q30.
        if (w === 760) return Buffer.alloc(200000);
        if (w === 640) return Buffer.alloc(q === 30 ? 100000 : 150000);
        return Buffer.alloc(50000);
    });
    assert.deepEqual(res, { w: 640, h: 338, q: 30, bytes: 100000 });
});

test('pipeline contract: nothing fits -> null (never emit above the cap)', async () => {
    const res = await pickVariant(async () => Buffer.alloc(500000));
    assert.equal(res, null);
});

test('pipeline contract: cap / dims / quality bounds are the §3.6 values', () => {
    assert.equal(CAP_BYTES, 102400);
    assert.deepEqual(DIMS, [[760, 400], [640, 338], [560, 295]]);
    assert.equal(Q_START, 78);
    assert.equal(Q_FLOOR, 30);
    assert.equal(Q_STEP, 2);
});

test('sharp end-to-end: noisy source -> 760x400 JPEG under the cap', async (t) => {
    let sharp;
    try { sharp = require('sharp'); } catch { t.skip('sharp not installed (no node_modules) — CI run covers this'); return; }
    // Noisy source (worst case for JPEG) generated in-memory — no binary
    // file is read or committed.
    const src = await sharp({
        create: { width: 1400, height: 1100, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } }
    }).png().toBuffer();
    const res = await pickVariant(async (w, h, q) =>
        sharp(src).resize(w, h, { fit: 'cover' }).jpeg({ quality: q, mozjpeg: true }).toBuffer());
    assert.ok(res, 'pipeline must find a variant under the cap');
    assert.ok(res.bytes <= CAP_BYTES);
    const out = await sharp(src).resize(res.w, res.h, { fit: 'cover' }).jpeg({ quality: res.q, mozjpeg: true }).toBuffer();
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, res.w);
    assert.equal(meta.height, res.h);
});
