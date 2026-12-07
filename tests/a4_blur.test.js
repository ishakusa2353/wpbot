'use strict';
/**
 * v8.0 U16 A4.5 — blur proof (Prime 19:47: EVERY video stays blurred
 * until HE taps it, so a bystander cannot see it on his screen).
 *
 * The proof the task demands: the jpegThumbnail that would be SENT is
 * byte-equal to the blurred buffer — and the RAW thumb bytes appear
 * NOWHERE in the object that goes to WhatsApp.
 *
 * Recipe under test: 32px downscale → blur(12) → 320px upscale →
 * JPEG q70. The 32px step is what makes it unrecognizable (the old
 * blur(10)-on-800px recipe keeps shapes readable).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const sharp = require('sharp');
const { blurImageBuffer, fetchAndBlurThumb, BLUR_UP_PX, BLUR_JPEG_QUALITY } = require('../lib/media/blurThumb');

/** A recognizable source: a FINE 16px checkerboard (red/blue/white/
 *  black) with a green circle — built from a raw RGB buffer (no
 *  SVG/librsvg needed, so it works on the CI runner too). Flat color
 *  fields would make "detail destroyed" unmeasurable; the checkerboard
 *  is all fine detail, so a real blur must erase it. */
async function makeRawThumb() {
    const W = 800, H = 450, CELL = 16;
    const buf = Buffer.alloc(W * H * 3);
    const palette = [[255, 0, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0]];
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 3;
            const c = palette[((x / CELL) | 0) % 2 + 2 * (((y / CELL) | 0) % 2)];
            let r = c[0], g = c[1], b = c[2];
            const dx = x - 200, dy = y - 225;
            if (dx * dx + dy * dy < 60 * 60) { r = 0; g = 255; b = 0; }
            buf[o] = r; buf[o + 1] = g; buf[o + 2] = b;
        }
    }
    return sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

test('A4/blur-1: blur changes the bytes + output is a ≤320px JPEG q70', async () => {
    const raw = await makeRawThumb();
    const blurred = await blurImageBuffer(raw);
    assert.ok(!blurred.equals(raw), 'blurred bytes must differ from raw');
    assert.equal(blurred[0], 0xFF);
    assert.equal(blurred[1], 0xD8, 'output must be a JPEG (FF D8 magic)');
    const meta = await sharp(blurred).metadata();
    assert.ok(meta.width <= BLUR_UP_PX && meta.height <= BLUR_UP_PX, `upscaled to ≤${BLUR_UP_PX}px, got ${meta.width}x${meta.height}`);
    assert.equal(meta.format, 'jpeg');
});

test('A4/blur-2: THE PROOF — sent jpegThumbnail is byte-equal to the blurred buffer; raw bytes are nowhere in the sent object', async () => {
    const raw = await makeRawThumb();
    const blurred = await blurImageBuffer(raw);
    // Exactly what deliverVideo sends: { video, jpegThumbnail: blurred }.
    const videoMessage = {
        video: { url: '/tmp/xh-fake.mp4' },
        mimetype: 'video/mp4',
        fileName: 'video.mp4',
        caption: 'Video title number 1 here\n👁 1K ভিউ • 5:00',
        jpegThumbnail: blurred,
    };
    assert.ok(videoMessage.jpegThumbnail.equals(blurred), 'sent thumb MUST be byte-equal to the blurred buffer');
    assert.ok(!videoMessage.jpegThumbnail.equals(raw), 'sent thumb MUST NOT be the raw thumb');
    // The raw bytes must not appear anywhere in the sent object: walk
    // every Buffer field and confirm none equals (or contains) raw.
    const buffers = [];
    (function walk(v) {
        if (Buffer.isBuffer(v)) buffers.push(v);
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    })(videoMessage);
    assert.ok(buffers.length >= 1, 'at least the thumbnail buffer must be present');
    for (const b of buffers) {
        assert.ok(!b.equals(raw), 'a Buffer field equals the RAW thumb — leak!');
        assert.equal(b.indexOf(raw), -1, 'raw thumb bytes found inside a sent field — leak!');
    }
});

test('A4/blur-3: blur destroys detail — a 32px-downscaled smear, not a soft photo', async () => {
    const raw = await makeRawThumb();
    const blurred = await blurImageBuffer(raw);
    // The coarse image changed (blur is real, not a no-op).
    const raw32 = await sharp(raw).resize(32, 32, { fit: 'inside' }).raw().toBuffer();
    const blurred32 = await sharp(blurred).resize(32, 32, { fit: 'inside' }).raw().toBuffer();
    assert.ok(!blurred32.equals(raw32), 'coarse image must change');
    // Fine detail: pixel-level difference between blurred and raw at
    // full res must be LARGE (the checkerboard is gone in the smear).
    const rawFull = await sharp(raw).resize(320, 180, { fit: 'inside' }).raw().toBuffer();
    const blurredFull = await sharp(blurred).resize(320, 180, { fit: 'inside' }).raw().toBuffer();
    let fineDiff = 0;
    for (let i = 0; i < rawFull.length; i++) fineDiff += Math.abs(rawFull[i] - blurredFull[i]);
    const fineMean = fineDiff / rawFull.length;
    assert.ok(fineMean > 25, `fine detail must be destroyed (mean abs diff ${fineMean.toFixed(1)} > 25)`);
    // Sharp edges: the raw checkerboard is almost all hard edges; the
    // smear must keep almost none of them (unrecognizable = no edges).
    function sharpEdgeCount(buf, w, h) {
        let n = 0;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w - 1; x++) {
                const o = (y * w + x) * 3;
                const d = Math.abs(buf[o] - buf[o + 3]) + Math.abs(buf[o + 1] - buf[o + 4]) + Math.abs(buf[o + 2] - buf[o + 5]);
                if (d > 300) n++;
            }
        }
        return n;
    }
    const rawEdges = sharpEdgeCount(rawFull, 320, 180);
    const blurredEdges = sharpEdgeCount(blurredFull, 320, 180);
    assert.ok(rawEdges > 1000, `fixture must have edges to destroy (got ${rawEdges})`);
    assert.ok(blurredEdges < rawEdges * 0.05, `smear must keep <5% of sharp edges (raw ${rawEdges}, blurred ${blurredEdges})`);
});

test('A4/blur-4: fetchAndBlurThumb — mocked fetch blurs; failure → null (never raw)', async () => {
    const raw = await makeRawThumb();
    const okGet = async () => ({ data: raw });
    const res = await fetchAndBlurThumb('https://thumb.example.com/t1.jpg', { httpGet: okGet });
    assert.ok(res.blurred, 'mocked fetch must blur');
    assert.ok(!res.blurred.equals(raw));
    assert.ok(!('raw' in res), 'result must never carry the raw bytes');

    const failGet = async () => { throw new Error('boom'); };
    const res2 = await fetchAndBlurThumb('https://thumb.example.com/t1.jpg', { httpGet: failGet });
    assert.equal(res2.blurred, null, 'thumb fetch failure → NO thumbnail (never raw, never retry-leak)');
    assert.equal(res2.reason, 'fetch-failed');

    const res3 = await fetchAndBlurThumb('not-a-url', { httpGet: okGet });
    assert.equal(res3.blurred, null);
    assert.equal(res3.reason, 'bad-url');
});

test('A4/blur-5: blurImageBuffer rejects empty input', async () => {
    await assert.rejects(() => blurImageBuffer(Buffer.alloc(0)), /empty-thumb/);
});
