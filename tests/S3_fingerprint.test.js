'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-3 fingerprint tests (macOS identity).
 *
 * S3_fingerprint: fresh fingerprints are ONE fixed triple
 * ['Mac OS', 'Chrome', '159.0.8154.34'] (Linked Devices shows
 * "Chrome (Mac OS)"); every session gets the SAME version; a legacy
 * Ubuntu/20.0.0x file on disk is KEPT (stable per session); corrupt /
 * non-desktop files are rebuilt to macOS; waVersion resolution
 * untouched (source check). tmpDir isolation.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const fp = require('../lib/sessionFingerprint');

const MAC_TRIPLE = ['Mac OS', 'Chrome', '159.0.8154.34'];

test('build: fresh fingerprint is exactly the macOS triple', () => {
    const f = fp.buildFingerprint('8801000000000');
    assert.equal(f.platform, 'Mac OS');
    assert.equal(f.browser, 'Chrome');
    assert.equal(f.version, '159.0.8154.34');
    assert.deepEqual(f.socketBrowser, MAC_TRIPLE);
    assert.equal(fp.isDesktopFingerprint(f), true);
});

test('build: deterministic — same session id, same fingerprint', () => {
    assert.deepEqual(fp.buildFingerprint('8801000000000'), fp.buildFingerprint('8801000000000'));
    assert.deepEqual(fp.buildFingerprint('root'), fp.buildFingerprint('root'));
});

test('build: one fixed triple — all sessions get the SAME version', () => {
    const versions = new Set();
    for (let i = 0; i < 50; i++) versions.add(fp.buildFingerprint(`88010000000${String(i).padStart(2, '0')}`).version);
    assert.equal(versions.size, 1, `expected one version, got ${[...versions]}`);
    assert.equal([...versions][0], '159.0.8154.34');
});

test('build: NO mobile string can appear in any fingerprint', () => {
    for (let i = 0; i < 100; i++) {
        const f = fp.buildFingerprint(`session-${i}-8801${i}`);
        const joined = [f.platform, f.browser, f.version, ...f.socketBrowser].join(' ').toLowerCase();
        for (const token of fp.MOBILE_TOKENS) assert.ok(!joined.includes(token), token);
    }
});

test('build: throws on empty session id', () => {
    assert.throws(() => fp.buildFingerprint(''), /sessionId/);
    assert.throws(() => fp.buildFingerprint(null), /sessionId/);
});

test('isDesktopFingerprint: accepts current macOS + grandfathered Ubuntu, rejects the rest', () => {
    assert.equal(fp.isDesktopFingerprint({ platform: 'Android', browser: 'Chrome', version: '159.0.8154.34' }), false);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Mac OS', browser: 'Chrome', version: '159.0.8154.34', socketBrowser: MAC_TRIPLE }), true);
    // Legacy Ubuntu triple is grandfathered — an existing session
    // keeps its stable identity.
    assert.equal(fp.isDesktopFingerprint({ platform: 'Ubuntu', browser: 'Chrome', version: '20.0.04', socketBrowser: ['Ubuntu', 'Chrome', '20.0.04'] }), true);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Ubuntu', browser: 'Chrome', version: '20.0.09', socketBrowser: ['Ubuntu', 'Chrome', '20.0.09'] }), true);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Mac OS', browser: 'Safari', version: '159.0.8154.34' }), false);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Ubuntu', browser: 'Chrome', version: '21.0.01' }), false);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Mac OS', browser: 'Chrome', version: '20.0.04' }), false);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Ubuntu', browser: 'Chrome', version: '20.0.03' }), false);
    assert.equal(fp.isDesktopFingerprint({ platform: 'Mac OS', browser: 'Chrome', version: '159.0.8154.34', socketBrowser: ['Mac OS', 'Chrome', '159.0.8154.33'] }), false);
    assert.equal(fp.isDesktopFingerprint(null), false);
    assert.equal(fp.isDesktopFingerprint('Mac OS'), false);
});

test('loadOrCreate: persists to disk, second load returns the same file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s3fp-'));
    const first = fp.loadOrCreate('8801000000000', { dir });
    assert.equal(fs.existsSync(path.join(dir, 'fingerprint.json')), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'fingerprint.json'), 'utf8')).socketBrowser, first.socketBrowser);
    const second = fp.loadOrCreate('8801000000000', { dir });
    assert.deepEqual(second, first);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('loadOrCreate: legacy Ubuntu file on disk is KEPT (stable per session)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s3fp-'));
    const legacy = { platform: 'Ubuntu', browser: 'Chrome', version: '20.0.06', socketBrowser: ['Ubuntu', 'Chrome', '20.0.06'] };
    fs.writeFileSync(path.join(dir, 'fingerprint.json'), JSON.stringify(legacy), 'utf8');
    const f = fp.loadOrCreate('8801000000000', { dir });
    assert.deepEqual(f, legacy);
    // The file on disk is untouched — no silent rewrite to macOS.
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'fingerprint.json'), 'utf8')), legacy);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('loadOrCreate: corrupt / non-desktop file on disk is rebuilt to macOS, never trusted', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s3fp-'));
    fs.writeFileSync(path.join(dir, 'fingerprint.json'), JSON.stringify({ platform: 'Android', browser: 'Chrome', version: '159.0.8154.34' }), 'utf8');
    const f = fp.loadOrCreate('8801000000000', { dir });
    assert.equal(fp.isDesktopFingerprint(f), true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'fingerprint.json'), 'utf8')).platform, 'Mac OS');
    fs.writeFileSync(path.join(dir, 'fingerprint.json'), '{torn json', 'utf8');
    const g = fp.loadOrCreate('8801000000000', { dir });
    assert.equal(fp.isDesktopFingerprint(g), true);
    assert.deepEqual(g.socketBrowser, MAC_TRIPLE);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('loadOrCreate: no dir -> in-memory build, no throw', () => {
    assert.equal(fp.isDesktopFingerprint(fp.loadOrCreate('8801000000000')), true);
    assert.equal(fp.isDesktopFingerprint(fp.loadOrCreate('8801000000000', {})), true);
});

test('getSocketBrowser: returns the macOS triple, falls back safely', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s3fp-'));
    const b = fp.getSocketBrowser('8801000000000', { dir });
    assert.deepEqual(b, MAC_TRIPLE);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('settings: session.fingerprint knob exists, enabled by default', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /fingerprint:\s*\{/);
    assert.match(src, /SESSION_FINGERPRINT_ENABLED',\s*true/);
});

test('wiring: both socket call sites use sessionFingerprint, fallbacks are the macOS triple', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(sm, /sessionFingerprint\?\.getSocketBrowser\?\.\(cleanPhone/);
    assert.match(ix, /sessionFingerprintMod\?\.getSocketBrowser\?\.\('root'/);
    assert.ok(!sm.includes("browser: ['Ubuntu', 'Chrome', '20.0.04']"), 'hardcoded Ubuntu browser left in sessionManager');
    assert.ok(!ix.includes("browser: ['Ubuntu', 'Chrome', '20.0.04']"), 'hardcoded Ubuntu browser left in index.js');
    assert.ok(!sm.includes("['Ubuntu', 'Chrome', '20.0.04']"), 'Ubuntu fallback left in sessionManager');
    assert.ok(!ix.includes("['Ubuntu', 'Chrome', '20.0.04']"), 'Ubuntu fallback left in index.js');
    assert.ok(sm.includes("['Mac OS', 'Chrome', '159.0.8154.34']"), 'macOS fallback missing in sessionManager');
    assert.ok(ix.includes("['Mac OS', 'Chrome', '159.0.8154.34']"), 'macOS fallback missing in index.js');
    // waVersion resolution untouched: shared resolver still required.
    assert.match(sm, /require\('\.\/waVersion'\)/);
    assert.match(ix, /require\('\.\/lib\/waVersion'\)/);
});
