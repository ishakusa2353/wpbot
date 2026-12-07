'use strict';
/**
 * v6.0 Unit 2 — boot banner hard-gate tests.
 *
 * §7 proof 1 needs all three lines green in the Railway boot log:
 *   FFMPEG ✅ (already existed) / YT-DLP ✅ / HTTP_HEADER_MAX: 131072 ✅
 * This file pins the two NEW lines:
 *   - lib/ytdlp.js getYtDlpVersion(): cached, never throws, NO download
 *     at boot (YTDLP_PATH / data/yt-dlp only), version `YYYY.MM.DD`.
 *   - lib/core/netGuard.js getEffectiveMaxHeaderSize(): reads the real
 *     ceiling from process.execArgv (NODE_OPTIONS lands there), env
 *     fallback, Node default 16384 otherwise.
 *   - index.js: printBootDashboard prints both lines, the boot call
 *     site passes them, and the one-time BOOT log lines carry the exact
 *     grep substrings the live proof checks for.
 *
 * No network, no real yt-dlp binary needed — the version probe is
 * tested against a tiny fake binary script in os.tmpdir().
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { getEffectiveMaxHeaderSize } = require('../lib/core/netGuard');
const ytdlp = require('../lib/ytdlp');
const indexJs = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');

test('V6/boot-1: getEffectiveMaxHeaderSize — execArgv wins', () => {
    assert.deepEqual(
        getEffectiveMaxHeaderSize(['node', '--max-http-header-size=131072', 'index.js'], ''),
        { value: 131072, source: 'execArgv' }
    );
});

test('V6/boot-2: getEffectiveMaxHeaderSize — env NODE_OPTIONS fallback', () => {
    assert.deepEqual(
        getEffectiveMaxHeaderSize(['node', 'index.js'], '--max-http-header-size=131072'),
        { value: 131072, source: 'env' }
    );
});

test('V6/boot-3: getEffectiveMaxHeaderSize — nothing set means Node default 16384', () => {
    assert.deepEqual(
        getEffectiveMaxHeaderSize(['node', 'index.js'], ''),
        { value: 16384, source: 'default' }
    );
    assert.deepEqual(
        getEffectiveMaxHeaderSize([], undefined),
        { value: 16384, source: 'default' }
    );
});

test('V6/boot-4: getEffectiveMaxHeaderSize — garbage is ignored, not parsed as a number', () => {
    assert.deepEqual(
        getEffectiveMaxHeaderSize(['node', '--max-http-header-size=abc'], ''),
        { value: 16384, source: 'default' }
    );
});

test('V6/boot-5: getYtDlpVersion — fake binary via YTDLP_PATH returns its version', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-ytdlp-ver-'));
    const fake = path.join(dir, 'yt-dlp');
    fs.writeFileSync(fake, '#!/bin/sh\necho 2026.11.23\n', { mode: 0o755 });
    const prev = process.env.YTDLP_PATH;
    process.env.YTDLP_PATH = fake;
    try {
        ytdlp._resetYtDlpVersionCache();
        const info = await ytdlp.getYtDlpVersion();
        assert.deepEqual(info, { available: true, version: '2026.11.23' });
        // Cached: a second call returns the same object without re-spawning.
        assert.equal(await ytdlp.getYtDlpVersion(), info);
    } finally {
        if (prev === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prev;
        ytdlp._resetYtDlpVersionCache();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V6/boot-6: getYtDlpVersion — failing binary / missing binary means unavailable, never throws', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-ytdlp-ver-'));
    const fake = path.join(dir, 'yt-dlp');
    fs.writeFileSync(fake, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const prev = process.env.YTDLP_PATH;
    process.env.YTDLP_PATH = fake;
    try {
        ytdlp._resetYtDlpVersionCache();
        assert.deepEqual(await ytdlp.getYtDlpVersion(), { available: false, version: null });
    } finally {
        if (prev === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prev;
        ytdlp._resetYtDlpVersionCache();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    process.env.YTDLP_PATH = path.join(dir, 'does-not-exist');
    try {
        ytdlp._resetYtDlpVersionCache();
        assert.deepEqual(await ytdlp.getYtDlpVersion(), { available: false, version: null });
    } finally {
        if (prev === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prev;
        ytdlp._resetYtDlpVersionCache();
    }
});

test('V6/boot-7: index.js dashboard prints YT-DLP + HTTP_HEADER_MAX lines (✅ only at 131072)', () => {
    assert.match(indexJs, /`  > YT-DLP: \$\{ytdlpShort \? `\$\{ytdlpShort\} ✅` : 'NOT FOUND \(degrade\)'\}`/);
    assert.match(indexJs, /`  > HTTP_HEADER_MAX: \$\{headerMax\?\.value \? `\$\{headerMax\.value\}\$\{headerMaxOk \? ' ✅' : ' \(expected 131072\)'\}` : 'unknown'\}`/);
    assert.match(indexJs, /const headerMaxOk = Number\(headerMax\?\.value\) === 131072;/);
});

test('V6/boot-8: index.js boot call site probes yt-dlp + header ceiling and passes both to the dashboard', () => {
    assert.match(indexJs, /ytdlpBootInfo = await ytdlpMod\?\.getYtDlpVersion\?\.?\(\)/);
    assert.match(indexJs, /headerMaxInfo = netGuardMod\?\.getEffectiveMaxHeaderSize\?\.?\(\)/);
    assert.match(indexJs, /ytdlp: ytdlpBootInfo,\n\s+headerMax: headerMaxInfo/);
});

test('V6/boot-9: index.js one-time BOOT log lines carry the exact §7 proof-1 substrings', () => {
    assert.match(indexJs, /logEvent\('BOOT', `YT-DLP ✅ \$\{ytdlpBootInfo\.version/);
    assert.match(indexJs, /logEvent\('BOOT', 'HTTP_HEADER_MAX: 131072 ✅'/);
    assert.match(indexJs, /__MAYA_YTDLP_BOOT_LOGGED__/);
});
