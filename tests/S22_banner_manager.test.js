'use strict';
/**
 * Maya Stage 1 S22 — banner manager tests (plan §3.4, §6 S22).
 *
 * Verifies (plain node:test + node:assert/strict; no live sends, no real
 * data/ touched — the test chdirs to a fresh tmp dir BEFORE requiring
 * bannerManager, because tenantManager resolves TENANTS_ROOT_DIR from
 * process.cwd() at load time, same pattern as the S21 test):
 *  T1  setBanner valid PNG (real magic-byte gate) → stored per-tenant,
 *      getBanner round-trip with sanitized caption
 *  T2  valid JPEG via bare assets-dir filename
 *  T3  >100KB refused (too_large); getBanner stays null
 *  T4  bad-magic (HTML / plain text) refused (bad_magic)
 *  T5  2-byte stub refused (too_small) — the real assets/ stubs must never
 *      install; a dir holding only a stub resolves to nothing (scanner)
 *  T6  missing file refused (not_found); empty source refused
 *  T7  getBanner/clearBanner round-trip; second clear → 'none'
 *  T8  cross-tenant isolation: A's banner never visible to B (and vice versa)
 *  T9  caption sanitized via the shared Markdown sanitizer
 *      ('**x**' → '*x*', unbalanced '*' balanced) — no second sanitizer
 *  T10 negation firewall (ITEM 6b pattern): "ব্যানার বদলিও না" /
 *      "ব্যানার চেঞ্জ করো না" / "don't change the banner" never change
 *      anything; positive "ব্যানার বদলাও" is NOT negated; unrelated
 *      "ব্যানারটা সুন্দর" classifies to nothing
 *  T11 BANNER_UPDATE natural-language routing: with a source file it sets
 *      the banner; without one it answers honestly (no silent change);
 *      BANNER_STATUS answers the current state
 *  T12 no-banner fallback is honest: fresh tenant getBanner null, bare
 *      `.banner` says no banner is set, no invented banner
 *  T13 assets-dir resolution reuses S9's scanner (dir → scanner pick)
 *  T14 dot-command: bare / clear / `set <src> [caption]` / negated phrase
 *  T15 main.js surgical wiring (source-level): one safeRequire, '.banner'
 *      in KNOWN_BUILTIN_CMDS, owner-only branch after the .bc branch with
 *      requireOwner, wake-path BANNER_UPDATE routing after the S7 router,
 *      magic-byte gate reused (isValidMediaHeader) with NO duplicate
 *      magic-byte table and NO second sanitizer in bannerManager
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const MANAGER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'bannerManager.js'), 'utf8');

// --- Temp cwd (must happen BEFORE requiring the manager) -------------------
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s22-'));
process.chdir(TMP_DIR);
const ASSETS_DIR = path.join(TMP_DIR, 'assets');
fs.mkdirSync(ASSETS_DIR, { recursive: true });

const bannerManager = require(path.join(APP_ROOT, 'lib', 'bannerManager'));

after(() => {
    // S6 pattern: cwd আগে repo root-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে
    // ফেললে node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(APP_ROOT); } catch {}
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const TENANT_A = '8801700000001';
const TENANT_B = '8801700000002';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

function validPngBuffer(size = 300) {
    const b = Buffer.alloc(size, 0);
    PNG_SIG.copy(b, 0);
    return b;
}
function validJpgBuffer(size = 300) {
    const b = Buffer.alloc(size, 0);
    JPG_SIG.copy(b, 0);
    return b;
}
function writeFixture(name, buf, dir = ASSETS_DIR) {
    const p = path.join(dir, name);
    fs.writeFileSync(p, buf);
    return p;
}

test('T1 setBanner valid PNG stores per-tenant + getBanner round-trip', () => {
    const p = writeFixture('mybanner.png', validPngBuffer(300));
    const res = bannerManager.setBanner(TENANT_A, p, '**অফার** আজই', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, true, res.reply);
    assert.equal(res.reason, 'ok');
    const got = bannerManager.getBanner(TENANT_A);
    assert.ok(got, 'getBanner should return the stored banner');
    assert.equal(got.tenantId, TENANT_A);
    assert.equal(got.fileName, 'mybanner.png');
    assert.equal(got.bytes, 300);
    assert.equal(got.caption, '*অফার* আজই', 'caption Markdown must be sanitized (**x** -> *x*)');
    // Record persisted on disk under this tenant only.
    const recPath = bannerManager.getBannerRecordPath(TENANT_A);
    assert.ok(fs.existsSync(recPath));
    assert.equal(JSON.parse(fs.readFileSync(recPath, 'utf8')).tenantId, TENANT_A);
    assert.equal(fs.existsSync(bannerManager.getBannerRecordPath(TENANT_B)), false);
});

test('T2 valid JPEG via bare assets-dir filename', () => {
    writeFixture('cover.jpg', validJpgBuffer(500));
    const res = bannerManager.setBanner(TENANT_B, 'cover.jpg', '', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, true, res.reply);
    assert.equal(bannerManager.getBanner(TENANT_B).fileName, 'cover.jpg');
});

test('T3 >100KB refused, nothing stored', () => {
    const p = writeFixture('huge.png', validPngBuffer(101 * 1024));
    const res = bannerManager.setBanner('tenant-huge', p, '', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'too_large');
    assert.match(res.reply, /100 KB/);
    assert.equal(bannerManager.getBanner('tenant-huge'), null);
});

test('T4 bad-magic HTML/text refused by the real gate', () => {
    const html = writeFixture('fake.png', Buffer.from('<html><body>403 Forbidden</body></html>'.padEnd(300, ' ')));
    const r1 = bannerManager.setBanner('tenant-html', html, '', { assetsDir: ASSETS_DIR });
    assert.equal(r1.ok, false);
    assert.equal(r1.reason, 'bad_magic');
    const txt = writeFixture('note.png', Buffer.from('this is plain text, not an image'.padEnd(300, ' ')));
    const r2 = bannerManager.setBanner('tenant-txt', txt, '', { assetsDir: ASSETS_DIR });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'bad_magic');
    assert.equal(bannerManager.getBanner('tenant-html'), null);
});

test('T5 2-byte stub refused; stub-only dir resolves to nothing', () => {
    const stub = writeFixture('stub.png', Buffer.from([0x89, 0x50]));
    const res = bannerManager.setBanner('tenant-stub', stub, '', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'too_small');
    assert.match(res.reply, /বদলানো হয়নি/);
    assert.equal(bannerManager.getBanner('tenant-stub'), null);
    const stubDir = path.join(TMP_DIR, 'stub-assets');
    fs.mkdirSync(stubDir, { recursive: true });
    fs.writeFileSync(path.join(stubDir, 'banner.png'), Buffer.from([0x89, 0x50]));
    assert.equal(bannerManager.resolveBannerSource(stubDir, { assetsDir: ASSETS_DIR }), '');
    const r2 = bannerManager.setBanner('tenant-stub2', stubDir, '', { assetsDir: ASSETS_DIR });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'not_found');
});

test('T6 missing file / empty source refused', () => {
    const r1 = bannerManager.setBanner('tenant-missing', path.join(ASSETS_DIR, 'nope.png'), '', { assetsDir: ASSETS_DIR });
    assert.equal(r1.ok, false);
    assert.equal(r1.reason, 'not_found');
    const r2 = bannerManager.setBanner('tenant-missing', '   ', '', { assetsDir: ASSETS_DIR });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'empty');
});

test('T7 getBanner/clearBanner round-trip; second clear is honest none', () => {
    const p = writeFixture('round.png', validPngBuffer(300));
    assert.equal(bannerManager.setBanner('tenant-rt', p, '', { assetsDir: ASSETS_DIR }).ok, true);
    assert.ok(bannerManager.getBanner('tenant-rt'));
    const c1 = bannerManager.clearBanner('tenant-rt');
    assert.equal(c1.ok, true);
    assert.equal(c1.reason, 'ok');
    assert.equal(bannerManager.getBanner('tenant-rt'), null);
    const c2 = bannerManager.clearBanner('tenant-rt');
    assert.equal(c2.ok, false);
    assert.equal(c2.reason, 'none');
});

test('T8 cross-tenant isolation', () => {
    const pA = writeFixture('a.png', validPngBuffer(300));
    const pB = writeFixture('b.jpg', validJpgBuffer(400));
    assert.equal(bannerManager.setBanner(TENANT_A, pA, 'A-র ব্যানার', { assetsDir: ASSETS_DIR }).ok, true);
    assert.equal(bannerManager.setBanner(TENANT_B, pB, 'B-র ব্যানার', { assetsDir: ASSETS_DIR }).ok, true);
    assert.equal(bannerManager.getBanner(TENANT_A).fileName, 'a.png');
    assert.equal(bannerManager.getBanner(TENANT_B).fileName, 'b.jpg');
    assert.equal(bannerManager.getBanner(TENANT_A).caption, 'A-র ব্যানার');
    bannerManager.clearBanner(TENANT_A);
    assert.equal(bannerManager.getBanner(TENANT_A), null);
    assert.equal(bannerManager.getBanner(TENANT_B).fileName, 'b.jpg', 'clearing A must not touch B');
});

test('T9 caption sanitizer balances unbalanced Markdown', () => {
    const p = writeFixture('cap.png', validPngBuffer(300));
    const res = bannerManager.setBanner('tenant-cap', p, '*খবর', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, true, res.reply);
    const cap = bannerManager.getBanner('tenant-cap').caption;
    assert.ok(cap.includes('খবর'));
    const stars = (cap.match(/\*/g) || []).length;
    assert.equal(stars % 2, 0, `unbalanced '*' must be closed by the sanitizer, got: ${cap}`);
    assert.ok(!cap.includes('**'), 'no double-star Markdown may survive');
});

test('T10 negation firewall: negated banner text never changes anything', () => {
    for (const t of ['ব্যানার বদলিও না', 'ব্যানার চেঞ্জ করো না', 'ব্যানার বদলাবে না', "don't change the banner", 'ব্যানারটা বদলিও না']) {
        assert.equal(bannerManager.isNegatedBannerChange(t), true, `must be negated: ${t}`);
        assert.equal(bannerManager.classifyBannerText(t).type, 'NEGATED_BANNER_UPDATE');
    }
    assert.equal(bannerManager.isNegatedBannerChange('ব্যানার বদলাও'), false);
    assert.equal(bannerManager.isNegatedBannerChange('ব্যানারটা সুন্দর'), false);
    assert.equal(bannerManager.classifyBannerText('ব্যানারটা সুন্দর'), null);
    assert.equal(bannerManager.classifyBannerText('ব্যানার বদলাও').type, 'BANNER_UPDATE');

    // handleBannerIntent on negated text: handled, reply promises no change,
    // and the stored banner (if any) is untouched.
    const p = writeFixture('neg.png', validPngBuffer(300));
    assert.equal(bannerManager.setBanner('tenant-neg', p, '', { assetsDir: ASSETS_DIR }).ok, true);
    const before = bannerManager.getBanner('tenant-neg');
    const r = bannerManager.handleBannerIntent({ tenantId: 'tenant-neg', userText: 'ব্যানার বদলিও না' });
    assert.equal(r.handled, true);
    assert.match(r.reply, /বদলানো হয়নি/);
    assert.deepEqual(bannerManager.getBanner('tenant-neg'), before);
    // Fresh tenant, negated text: still no banner.
    const r2 = bannerManager.handleBannerIntent({ tenantId: 'tenant-neg2', userText: 'ব্যানার চেঞ্জ করো না' });
    assert.equal(r2.handled, true);
    assert.equal(bannerManager.getBanner('tenant-neg2'), null);
});

test('T11 BANNER_UPDATE routing: with source it sets, without it asks honestly', () => {
    writeFixture('route.png', validPngBuffer(300));
    const r1 = bannerManager.handleBannerIntent({
        tenantId: 'tenant-route', userText: 'ব্যানার বদলাও route.png', deps: { assetsDir: ASSETS_DIR }
    });
    assert.equal(r1.handled, true);
    assert.equal(bannerManager.getBanner('tenant-route').fileName, 'route.png');
    const r2 = bannerManager.handleBannerIntent({ tenantId: 'tenant-route2', userText: 'ব্যানার বদলাও' });
    assert.equal(r2.handled, true, 'no-source update must still be handled (usage, not silence)');
    assert.equal(bannerManager.getBanner('tenant-route2'), null, 'no source = no silent change');
    assert.match(r2.reply, /কোন ফাইল/);
    const r3 = bannerManager.handleBannerIntent({ tenantId: 'tenant-route', userText: 'ব্যানার দেখাও' });
    assert.equal(r3.handled, true);
    assert.match(r3.reply, /route\.png/);
    assert.equal(bannerManager.handleBannerIntent({ tenantId: 'tenant-route', userText: 'আজ আবহাওয়া কেমন?' }).handled, false);
});

test('T12 no-banner fallback is honest', () => {
    assert.equal(bannerManager.getBanner('tenant-fresh'), null);
    const r = bannerManager.handleBannerCommand(null, null, null, '', { tenantId: 'tenant-fresh' });
    assert.equal(r.handled, true);
    assert.match(r.reply, /কোনো ব্যানার সেট করা নেই/);
    assert.ok(!/সেট করা আছে/.test(r.reply), 'must never claim a banner exists');
});

test('T13 assets-dir resolution reuses the S9 scanner', () => {
    const dir = path.join(TMP_DIR, 'scan-assets');
    fs.mkdirSync(dir, { recursive: true });
    // Hotfix B1 — dir scan only picks banner-named files (generic 'random.jpg'
    // would resolve to nothing); the T13 intent (dir → scanner pick) is kept.
    fs.writeFileSync(path.join(dir, 'random-banner.jpg'), validJpgBuffer(600));
    const res = bannerManager.setBanner('tenant-scan', dir, '', { assetsDir: ASSETS_DIR });
    assert.equal(res.ok, true, res.reply);
    assert.equal(bannerManager.getBanner('tenant-scan').fileName, 'random-banner.jpg');
});

test('T14 dot-command: clear / set-prefix / negated phrase', () => {
    const p = writeFixture('dot.png', validPngBuffer(300));
    const r1 = bannerManager.handleBannerCommand(null, null, null, 'set dot.png আমার ক্যাপশন', { tenantId: 'tenant-dot', deps: { assetsDir: ASSETS_DIR } });
    assert.equal(r1.handled, true);
    assert.match(r1.reply, /সেট হয়েছে/);
    assert.equal(bannerManager.getBanner('tenant-dot').caption, 'আমার ক্যাপশন');
    const r2 = bannerManager.handleBannerCommand(null, null, null, 'clear', { tenantId: 'tenant-dot' });
    assert.match(r2.reply, /মুছে ফেলা হয়েছে/);
    assert.equal(bannerManager.getBanner('tenant-dot'), null);
    const r3 = bannerManager.handleBannerCommand(null, null, null, 'বদলিও না', { tenantId: 'tenant-dot2' });
    assert.equal(r3.handled, true);
    assert.match(r3.reply, /বদলানো হয়নি/);
    assert.equal(bannerManager.getBanner('tenant-dot2'), null);
});

test('T15 main.js surgical wiring + no duplicate magic-byte/sanitizer', () => {
    // One safeRequire, no direct require of the new module.
    assert.match(MAIN_SRC, /const bannerManagerMod = safeRequire\('\.\/lib\/bannerManager', null\);/);
    assert.ok(!/require\('\.\/lib\/bannerManager'\)/.test(MAIN_SRC.replace(/safeRequire\('\.\/lib\/bannerManager', null\)/, '')));
    // '.banner' in the known-commands set.
    assert.ok(MAIN_SRC.includes("'.banner'"), "'.banner' must be in KNOWN_BUILTIN_CMDS");
    // Owner-only branch after the .bc branch, requireOwner-gated.
    const bcIdx = MAIN_SRC.indexOf("if (base === '.bc')");
    const bannerIdx = MAIN_SRC.indexOf("if (base === '.banner')");
    assert.ok(bcIdx > 0 && bannerIdx > bcIdx, '.banner branch must sit after the .bc branch');
    const branch = MAIN_SRC.slice(bannerIdx, bannerIdx + 600);
    assert.ok(branch.includes('requireOwner(false)'), '.banner must be owner-only via requireOwner');
    assert.ok(branch.includes('handleBannerCommand'), '.banner must delegate to bannerManager');
    // Wake-path BANNER_UPDATE routing after the S7 router, before the wake ping.
    const wakeIdx = MAIN_SRC.indexOf('handleBannerIntent');
    const s7Idx = MAIN_SRC.indexOf('callOwnerIntentRouter(sock, chatId, message, userText, senderId, true)');
    const pingIdx = MAIN_SRC.indexOf('if (isPureWakePing(userText))');
    assert.ok(wakeIdx > s7Idx && wakeIdx < pingIdx, 'wake-path banner routing must sit after S7 and before isPureWakePing');
    assert.ok(MAIN_SRC.includes('BANNER_UPDATE'), 'BANNER_UPDATE intent must be named in main.js');
    // bannerManager reuses the shared gates — no duplicates of its own.
    assert.ok(MANAGER_SRC.includes('isValidMediaHeader'), 'must reuse viewOnceVault.isValidMediaHeader');
    assert.ok(MANAGER_SRC.includes('scanAssetsDirForBanner'), 'must reuse bannerScanner.scanAssetsDirForBanner');
    assert.ok(MANAGER_SRC.includes('normalizeWhatsAppMarkdown'), 'must reuse textSanitizer Markdown functions');
    assert.ok(!/0x89/.test(MANAGER_SRC), 'no own PNG magic bytes');
    assert.ok(!/function normalizeWhatsAppMarkdown/.test(MANAGER_SRC), 'no second sanitizer');
    assert.ok(!/function scanAssetsDirForBanner/.test(MANAGER_SRC), 'no duplicated directory scan');
    // No version touched, no CI file touched by this step (checked by the worker).
    assert.ok(!/1\.0\.0-ULTRA/.test(MANAGER_SRC), 'version must not change here');
});
