'use strict';
/**
 * P2-10 — no-blur proof (Prime 2026-12-05 17:22) + banner18 (Prime
 * 2026-12-05 21:15: NO adult pic on .xh/.xn at all — the 18+ banner
 * replaces every pic).
 *
 * History: noblur proved the thumbnail that would be SENT was
 * byte-equal to the RAW fetched thumb (blur never applied). Banner18
 * supersedes it: the adult path no longer fetches ANY thumb —
 * commands/xh.js calls getAdultBanner() at exactly 3 sites (search
 * card header, video delivery, post-delivery drawer header) and
 * fetchRawThumb( 0 times. commands/xn.js is a thin wrapper over
 * xh.run, so the same path covers .xn.
 *
 * Tests 1–3 still prove the blurThumb module itself (fetchRawThumb
 * returns raw bytes byte-identical) — the module is NOT deleted, the
 * standalone .blur image-command path still uses it. The banner18
 * tests below prove the NEW behavior: the banner buffer is
 * byte-equal to assets/adult-18plus.jpg, cached, gated (JPEG magic,
 * 200 B–100 KB), and a missing/invalid file degrades to null —
 * never a crash, never a wrong image.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sharp = require('sharp');
const { blurImageBuffer, fetchRawThumb } = require('../lib/media/blurThumb');
const { getAdultBanner, loadBannerBuffer, isValidBanner, _resetForTest } = require('../lib/media/adultBanner');

/** Same recognizable fixture as tests/a4_blur.test.js: a FINE 16px
 * checkerboard (red/blue/white/black) with a green circle — built
 * from a raw RGB buffer, so it works on the CI runner too. */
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

test('P2-10/noblur-1: fetchRawThumb returns the fetched bytes byte-identical — NOT blurred', async () => {
    const raw = await makeRawThumb();
    const okGet = async () => ({ data: raw });
    const res = await fetchRawThumb('https://thumb.example.com/t1.jpg', { httpGet: okGet });
    assert.ok(res.raw, 'fetch must return raw bytes');
    assert.ok(res.raw.equals(raw), 'sent thumb MUST be byte-equal to the fetched RAW thumb');
    assert.ok(!('blurred' in res), 'result must never carry a blurred buffer');
    // And it must NOT be the blurred version of the same bytes.
    const blurred = await blurImageBuffer(raw);
    assert.ok(!res.raw.equals(blurred), 'sent thumb MUST NOT be the blurred version');
});

test('P2-10/noblur-2: fetchRawThumb failure → null (never a partial/blurred thumb)', async () => {
    const raw = await makeRawThumb();
    const failGet = async () => { throw new Error('boom'); };
    const res = await fetchRawThumb('https://thumb.example.com/t1.jpg', { httpGet: failGet });
    assert.equal(res.raw, null, 'thumb fetch failure → NO thumbnail');
    assert.equal(res.reason, 'fetch-failed');

    const res2 = await fetchRawThumb('not-a-url', { httpGet: async () => ({ data: raw }) });
    assert.equal(res2.raw, null);
    assert.equal(res2.reason, 'bad-url');
});

test('P2-10/noblur-3: THE PROOF — sent jpegThumbnail is byte-equal to the RAW thumb', async () => {
    const raw = await makeRawThumb();
    const res = await fetchRawThumb('https://thumb.example.com/t1.jpg', { httpGet: async () => ({ data: raw }) });
    // Exactly what deliverVideo sends: { video, jpegThumbnail: raw }.
    const videoMessage = {
        video: { url: '/tmp/xh-fake.mp4' },
        mimetype: 'video/mp4',
        fileName: 'video.mp4',
        caption: 'Video title number 1 here\n👁 1K ভিউ • 5:00',
        jpegThumbnail: res.raw,
    };
    assert.ok(videoMessage.jpegThumbnail.equals(raw), 'sent thumb MUST be byte-equal to the RAW thumb');
    assert.ok(!videoMessage.jpegThumbnail.equals(await blurImageBuffer(raw)), 'sent thumb MUST NOT be blurred');
});

test('banner18-4: seam — xh.js never fetches a thumb; exactly 3 banner sites', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'xh.js'), 'utf8');
    assert.equal((src.match(/fetchAndBlurThumb/g) || []).length, 0, 'xh.js must not call fetchAndBlurThumb anywhere');
    assert.equal((src.match(/blurRes|blurPromise/g) || []).length, 0, 'no leftover blur identifiers in xh.js');
    assert.equal((src.match(/fetchRawThumb\(/g) || []).length, 0, 'adult path must not fetch any thumb (banner18: no thumb fetch at all)');
    assert.equal((src.match(/getAdultBanner\(\)/g) || []).length, 3, 'exactly 3 banner sites (search header, delivery, next drawer)');
    // The .xn wrapper delegates to xh.run, so the same path covers .xn.
    const xn = fs.readFileSync(path.join(__dirname, '..', 'commands', 'xn.js'), 'utf8');
    assert.match(xn, /require\('\.\/xh'\)/, '.xn must delegate to xh.js');
    assert.equal((xn.match(/fetchAndBlurThumb|blurThumb|adultBanner/g) || []).length, 0, '.xn must not touch the thumb/banner path directly');
});

test('banner18-1: getAdultBanner returns the disk file byte-identical, cached', () => {
    _resetForTest();
    const disk = fs.readFileSync(path.join(__dirname, '..', 'assets', 'adult-18plus.jpg'));
    const b1 = getAdultBanner();
    assert.ok(Buffer.isBuffer(b1), 'banner buffer must load');
    assert.ok(b1.equals(disk), 'banner buffer MUST be byte-equal to assets/adult-18plus.jpg');
    assert.ok(b1.length > 200 && b1.length <= 100 * 1024, 'banner within the 200B–100KB gate');
    const b2 = getAdultBanner();
    assert.strictEqual(b2, b1, 'second call returns the same cached buffer (no re-read)');
});

test('banner18-2: banner bytes are a real JPEG (magic + gate)', () => {
    const b = getAdultBanner();
    assert.ok(b, 'banner must load');
    assert.equal(b[0], 0xFF, 'JPEG magic byte 0');
    assert.equal(b[1], 0xD8, 'JPEG magic byte 1');
    assert.equal(b[2], 0xFF, 'JPEG magic byte 2');
    assert.ok(isValidBanner(b), 'the shipped banner must pass the gate');
    assert.ok(!isValidBanner(Buffer.from('not a jpeg')), 'non-JPEG must fail the gate');
    assert.ok(!isValidBanner(Buffer.alloc(100, 0xFF)), 'too-small buffer must fail the gate');
});

test('banner18-3: missing/invalid file degrades to null — never a crash', () => {
    assert.equal(loadBannerBuffer(path.join(__dirname, 'does-not-exist.jpg')), null, 'missing file → null');
    assert.equal(loadBannerBuffer(path.join(__dirname, '..', 'package.json')), null, 'non-JPEG file → null');
    assert.equal(loadBannerBuffer(path.join(__dirname, '..', 'commands', 'xh.js')), null, 'valid file but not a JPEG → null');
});
