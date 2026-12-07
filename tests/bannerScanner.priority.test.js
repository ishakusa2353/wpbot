'use strict';
/**
 * Maya Hotfix B1 (2026-11-29) — bannerScanner exact-name priority.
 *
 * Bug: scanAssetsDirForBanner() fell back to the alphabetically-first valid
 * image when no banner-named file was valid — so a meme/sticker in assets/
 * became the banner while the real banner.png was a 2-byte stub.
 * Fix (lib/bannerScanner.js): only banner-named files are eligible —
 * Tier 0 exact stems in order banner.* → maya_banner.* → menu.*,
 * Tier 3 any name containing 'banner' (mybanner.png, banner-final.png),
 * Tier 4 'menu-'/'menu_' prefix. Generic images (meme/sticker/screenshot)
 * are NEVER promoted to banner; 'cover'/'logo' are no longer banner names.
 *
 * Plain node:test + node:assert/strict. Run: node tests/bannerScanner.priority.test.js
 * (also picked up by tests/run-all.js / npm test). No live sends, no real
 * data/ touched — all fixtures live in a fresh tmp dir.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { scanAssetsDirForBanner, BANNER_STEMS } = require(path.join(APP_ROOT, 'lib', 'bannerScanner'));

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-b1-'));
after(() => { try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {} });

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP_SIG = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x00, 0x00, 0x00, 0x00]), Buffer.from('WEBP')]);

function validBuf(sig, size = 300) {
    return Buffer.concat([sig, Buffer.alloc(Math.max(0, size - sig.length))]);
}

let dirN = 0;
function makeDir(files) {
    const d = path.join(TMP_DIR, `case${++dirN}`);
    fs.mkdirSync(d, { recursive: true });
    for (const [name, buf] of Object.entries(files)) {
        fs.writeFileSync(path.join(d, name), buf);
    }
    return d;
}

test('B1 exports: priority stems are banner, maya_banner, menu (in order)', () => {
    assert.deepStrictEqual(BANNER_STEMS, ['banner', 'maya_banner', 'menu']);
});

test('T1 exact banner.png beats alphabetically-first meme', () => {
    const d = makeDir({
        'aaa-meme.jpg': validBuf(JPG_SIG),
        'banner.png': validBuf(PNG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'banner.png'));
});

test('T2 only generic images (meme + sticker) → empty, never a banner', () => {
    const d = makeDir({
        'meme.jpg': validBuf(JPG_SIG),
        'sticker.webp': validBuf(WEBP_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), '');
});

test('T3 maya_banner beats menu when no banner.* exists', () => {
    const d = makeDir({
        'menu.png': validBuf(PNG_SIG),
        'maya_banner.jpg': validBuf(JPG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'maya_banner.jpg'));
});

test('T4 menu.png alone is a banner', () => {
    const d = makeDir({ 'menu.png': validBuf(PNG_SIG) });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'menu.png'));
});

test('T5 2-byte stub banner.png + valid meme → empty (stub invalid, meme ineligible)', () => {
    const d = makeDir({
        'banner.png': Buffer.from([0x89, 0x50]),
        'meme.jpg': validBuf(JPG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), '');
});

test('T6 banner-name prefix (banner-final.png) beats meme', () => {
    const d = makeDir({
        'aaa-meme.jpg': validBuf(JPG_SIG),
        'banner-final.png': validBuf(PNG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'banner-final.png'));
});

test('T7 cover/logo only → empty (no longer banner names)', () => {
    const d = makeDir({
        'cover.png': validBuf(PNG_SIG),
        'logo.jpg': validBuf(JPG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), '');
});

test('T8 priority order: banner.* beats maya_banner.*', () => {
    const d = makeDir({
        'maya_banner.jpg': validBuf(JPG_SIG),
        'banner.png': validBuf(PNG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'banner.png'));
});

test('T9 missing dir / file path → empty, never throws', () => {
    assert.strictEqual(scanAssetsDirForBanner(path.join(TMP_DIR, 'no-such-dir')), '');
    const f = path.join(TMP_DIR, 'not-a-dir.txt');
    fs.writeFileSync(f, 'x'.repeat(300));
    assert.strictEqual(scanAssetsDirForBanner(f), '');
    assert.strictEqual(scanAssetsDirForBanner(''), '');
    assert.strictEqual(scanAssetsDirForBanner(null), '');
});

test('T10 uppercase BANNER.JPG is picked (case-insensitive)', () => {
    const d = makeDir({
        'aaa-meme.jpg': validBuf(JPG_SIG),
        'BANNER.JPG': validBuf(JPG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'BANNER.JPG'));
});

test('T11 HTML error page named banner.png is refused (bad magic)', () => {
    const d = makeDir({
        'banner.png': Buffer.from('<html><body>403 Forbidden</body></html>'.padEnd(300, ' ')),
        'meme.jpg': validBuf(JPG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), '');
});

test('T12 name containing banner (mybanner.png) is picked over generic', () => {
    const d = makeDir({
        'aaa-meme.jpg': validBuf(JPG_SIG),
        'mybanner.png': validBuf(PNG_SIG)
    });
    assert.strictEqual(scanAssetsDirForBanner(d), path.join(d, 'mybanner.png'));
});
