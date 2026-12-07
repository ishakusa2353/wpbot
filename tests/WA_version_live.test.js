'use strict';
// Maya WA-version fix (2026-12-01, HTTP 405 outage) — WaWeb-first resolver.
//   WhatsApp rejects the WA Web client version the bot presents when the
//   bundled / Baileys-repo version lags behind the live WaWeb version
//   (Baileys#2731). lib/waVersion.js now tries fetchLatestWaWebVersion
//   (live client_revision from web.whatsapp.com/sw.js) BEFORE the disk
//   cache, and falls back to fetchLatestBaileysVersion only when WaWeb
//   fails or is unavailable. Same trust rule for both: isLatest:false
//   is a bundled fallback, never a fresh fetch.
//   plain node:test + node:assert/strict. Run: node tests/WA_version_live.test.js
//   (also picked up by tests/run-all.js / npm test).
//   No real network, no WhatsApp sends: both fetch fns are injected stubs.
//   The two version triples below are INCIDENT FIXTURES (measured
//   2026-11-24: Baileys repo = 1043857760, live WaWeb = 1056109635),
//   not fallbacks — the resolver itself still never hardcodes a triple.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const waVersion = require(path.join(APP_ROOT, 'lib', 'waVersion'));

// Incident fixtures (see header): the stale Baileys-repo version the
// server started rejecting with 405, and the live WaWeb version.
const STALE = [2, 3000, 1043857760];
const LIVE = [2, 3000, 1056109635];
const TTL_MS = 24 * 60 * 60 * 1000;

function freshDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-ver-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function writeCache(dir, version, fetchedAt) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
        path.join(dir, 'baileys-version.json'),
        JSON.stringify({ version: [...version], fetchedAt })
    );
}

function readCache(dir) {
    return JSON.parse(fs.readFileSync(path.join(dir, 'baileys-version.json'), 'utf8'));
}

// Stubs: same { version, isLatest, error } contract as the real Baileys
// helpers (both never throw in production; the throwing stub below only
// proves the resolver survives a fetch that DOES throw).
const waWebLive = async () => ({ version: [...LIVE], isLatest: true });
const waWebNotLatest = async () => ({ version: [...LIVE], isLatest: false });
const waWebThrows = async () => { throw new Error('network down'); };
const baileysStale = async () => ({ version: [...STALE], isLatest: true });
const baileysThrows = async () => { throw new Error('network down'); };

async function resolve(t, dir, opts) {
    waVersion.clearMemoryCache();
    const logs = [];
    const out = await waVersion.resolveWaVersion({
        log: (line) => logs.push(line),
        settings: {},
        dataDir: dir,
        timeoutMs: 5000,
        ...opts
    });
    return { out, logs };
}

test('WaWeb result preferred when it returns a newer version', async (t) => {
    const dir = freshDir(t);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebLive,
        fetchLatestBaileysVersion: baileysStale
    });
    assert.deepEqual(out, LIVE);
    assert.ok(logs.some((l) => l.includes('from WaWeb network')),
        `expected a WaWeb-network log line, got: ${logs.join(' | ')}`);
    assert.ok(!logs.some((l) => l.includes('from Baileys network')),
        'Baileys fetch must not run once WaWeb succeeds');
    // Success refreshes the disk cache with the live version.
    assert.deepEqual(readCache(dir).version, LIVE);
});

test('Baileys used when WaWeb fails', async (t) => {
    const dir = freshDir(t);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebThrows,
        fetchLatestBaileysVersion: baileysStale
    });
    assert.deepEqual(out, STALE);
    assert.ok(logs.some((l) => l.includes('from Baileys network')),
        `expected a Baileys-network log line, got: ${logs.join(' | ')}`);
});

test('isLatest:false rejected for WaWeb too', async (t) => {
    const dir = freshDir(t);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebNotLatest,
        fetchLatestBaileysVersion: baileysStale
    });
    // WaWeb offered the newer triple but flagged it as a bundled
    // fallback — it must be rejected, and Baileys (valid + isLatest)
    // is used instead.
    assert.deepEqual(out, STALE);
    assert.ok(logs.some((l) => l.includes('WaWeb fetch failed') && l.includes('isLatest:false')),
        `expected an isLatest:false rejection log, got: ${logs.join(' | ')}`);
});

test('fresh-but-old disk cache does not shadow a newer WaWeb result', async (t) => {
    const dir = freshDir(t);
    // Cache written moments ago (fresh TTL) but holding the rejected
    // version — the pre-fix chain returned it without ever asking the
    // network, which is exactly how the 405 outage survived reboots.
    writeCache(dir, STALE, Date.now());
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebLive,
        fetchLatestBaileysVersion: baileysStale
    });
    assert.deepEqual(out, LIVE);
    assert.ok(logs.some((l) => l.includes('from WaWeb network')),
        `expected a WaWeb-network log line, got: ${logs.join(' | ')}`);
    assert.deepEqual(readCache(dir).version, LIVE);
});

test('expired disk cache does not shadow a newer WaWeb result', async (t) => {
    const dir = freshDir(t);
    writeCache(dir, STALE, Date.now() - TTL_MS - 1000);
    const { out } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebLive,
        fetchLatestBaileysVersion: baileysStale
    });
    assert.deepEqual(out, LIVE);
});

test('both fetches fail: stale disk copy is still used', async (t) => {
    const dir = freshDir(t);
    writeCache(dir, STALE, Date.now() - TTL_MS - 1000);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebThrows,
        fetchLatestBaileysVersion: baileysThrows
    });
    assert.deepEqual(out, STALE);
    assert.ok(logs.some((l) => l.includes('from stale disk cache')),
        `expected a stale-disk log line, got: ${logs.join(' | ')}`);
});

test('both fetches fail: pinned fallback from settings is used', async (t) => {
    const dir = freshDir(t);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebThrows,
        fetchLatestBaileysVersion: baileysThrows,
        settings: { waVersionFallback: [...STALE] }
    });
    assert.deepEqual(out, STALE);
    assert.ok(logs.some((l) => l.includes('from pinned fallback')),
        `expected a pinned-fallback log line, got: ${logs.join(' | ')}`);
});

test('both fetches fail and nothing else: undefined (Baileys bundled default)', async (t) => {
    const dir = freshDir(t);
    const { out, logs } = await resolve(t, dir, {
        fetchLatestWaWebVersion: waWebThrows,
        fetchLatestBaileysVersion: baileysThrows
    });
    assert.equal(out, undefined);
    assert.ok(logs.some((l) => l.includes('bundled default')),
        `expected a bundled-default log line, got: ${logs.join(' | ')}`);
});
