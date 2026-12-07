'use strict';
/**
 * v8.0 U16 A3.1 + A3.2 — APKPure search reasons, direct-endpoint
 * homepage rejection, and the Uptodown removal (lib/media/apkSources.js).
 *
 * Probe 2026-12-03 (this VM): APKPure search + app pages → 403
 * Cloudflare "Just a moment..."; version API → 200 but always an
 * empty version_list; d.apkpure.net → 404 (unknown pkg) / 302 to the
 * bare homepage (known pkg). Uptodown: app pages, search, /download
 * and the dw.uptodown.com endpoint → 410/400 — no working path has
 * EVER been observed. So: the search returns a NAMED reason (never a
 * silent error), the direct endpoint rejects a homepage redirect,
 * and Uptodown is REMOVED from the ladder (not left "unprobed").
 * Mocked httpGet only; no network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const apkSources = require('../lib/media/apkSources');
const downloadCenter = require('../lib/media/downloadCenter');

const { tryApkpureSearch, tryApkpureDirect, isChallengePage } = apkSources._internals;

function http403() {
    const e = new Error('Request failed with status code 403');
    e.response = { status: 403 };
    throw e;
}
function routedHttpGet(routes) {
    return async (url, opts) => {
        for (const [match, fn] of routes) {
            if (String(url).includes(match)) return fn(url, opts);
        }
        throw new Error('unexpected url in mock: ' + url);
    };
}
function captureConsole() {
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; } };
}

const CHALLENGE_HTML = '<html><head><title>Just a moment...</title></head><body>challenges.cloudflare.com</body></html>';
const EMPTY_APTOIDE = { data: { datalist: { list: [] } } };
const MANIFEST_404 = async () => ({ status: 404, headers: {}, data: Buffer.from('') });
const VERSION_API_EMPTY = { status: 200, data: { retcode: 0, errmsg: 'success', version_list: [] } };

test('V80/U16-A3.1: APKPure search — challenge page → reason challenge', async () => {
    const get = routedHttpGet([['apkpure.com/search', async () => ({ status: 200, data: CHALLENGE_HTML })]]);
    const r = await tryApkpureSearch(get, 'kernelsu');
    assert.equal(r.error, true);
    assert.equal(r.reason, 'challenge');
    assert.equal(r.found, null);
});

test('V80/U16-A3.1: APKPure search — 403 in the error body with a challenge → reason challenge', async () => {
    const get = routedHttpGet([['apkpure.com/search', async () => {
        const e = new Error('Request failed with status code 403');
        e.response = { status: 403, data: CHALLENGE_HTML };
        throw e;
    }]]);
    const r = await tryApkpureSearch(get, 'kernelsu');
    assert.equal(r.error, true);
    assert.equal(r.reason, 'challenge');
});

test('V80/U16-A3.1: APKPure search — plain 403 (no challenge) → reason transport', async () => {
    const get = routedHttpGet([['apkpure.com/search', async () => http403()]]);
    const r = await tryApkpureSearch(get, 'kernelsu');
    assert.equal(r.error, true);
    assert.equal(r.reason, 'transport');
});

test('V80/U16-A3.1: APKPure search — non-200 response → reason http', async () => {
    const get = routedHttpGet([['apkpure.com/search', async () => ({ status: 403, data: 'Forbidden' })]]);
    const r = await tryApkpureSearch(get, 'kernelsu');
    assert.equal(r.error, true);
    assert.equal(r.reason, 'http');
});

test('V80/U16-A3.1: APKPure search — 200 with no app links → reason empty (not an error)', async () => {
    const get = routedHttpGet([['apkpure.com/search', async () => ({ status: 200, data: '<html><body>no results found</body></html>' })]]);
    const r = await tryApkpureSearch(get, 'kernelsu');
    assert.equal(r.error, false);
    assert.equal(r.reason, 'empty');
    assert.deepEqual(r.candidates, []);
});

test('V80/U16-A3.1: APKPure search — app link found → reason ok', async () => {
    const html = '<html><body><a href="/some-app/com.example.someapp">Some App</a></body></html>';
    const get = routedHttpGet([['apkpure.com/search', async () => ({ status: 200, data: html })]]);
    const r = await tryApkpureSearch(get, 'someapp');
    assert.equal(r.error, false);
    assert.equal(r.reason, 'ok');
    assert.equal(r.found.package, 'com.example.someapp');
});

test('V80/U16-A3.1: APKPure direct — 302 to the bare homepage is NOT a file', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => VERSION_API_EMPTY],
        ['d.apkpure.net', async () => ({ status: 302, headers: { location: 'https://apkpure.com/' }, data: '' })],
    ]);
    const r = await tryApkpureDirect(get, 'com.whatsapp');
    assert.equal(r.ok, 'none', 'homepage redirect must never be handed out as an APK URL');
});

test('V80/U16-A3.1: APKPure direct — 302 to a real file URL still wins', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => VERSION_API_EMPTY],
        ['d.apkpure.net', async () => ({ status: 302, headers: { location: 'https://d.apkpure.com/b/APK/com.whatsapp?version=latest' }, data: '' })],
    ]);
    const r = await tryApkpureDirect(get, 'com.whatsapp');
    assert.equal(r.ok, 'download');
    assert.equal(r.url, 'https://d.apkpure.com/b/APK/com.whatsapp?version=latest');
});

test('V80/U16-A3.1: the Tier-3b log line names the reason (no silent error)', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const cap = captureConsole();
    try {
        const get = routedHttpGet([
            ['prime-web.netlify.app', MANIFEST_404],
            ['aptoide', async () => EMPTY_APTOIDE],
            ['apkpure.com/search', async () => ({ status: 200, data: CHALLENGE_HTML })],
            ['f-droid.org', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
        ]);
        const r = await apkSources.resolveApk('someappxyz', { httpGet: get });
        // Non-curated + no candidate anywhere → null ("not found") is
        // the honest answer here; the point of THIS test is the log
        // line, not the return: the search failure is NAMED.
        assert.equal(r, null);
    } finally { cap.restore(); }
    assert.ok(
        cap.lines.some((l) => l.includes('apkpure-search') && l.includes('error=challenge')),
        'log must carry error=challenge — the gate is zero UNEXPLAINED apkpure-search errors'
    );
});

test('V80/U16-A3.2: Uptodown is removed — no helper, no tried entry, no URL ever fetched', async () => {
    assert.equal(typeof apkSources.uptodownPageUrl, 'undefined', 'uptodownPageUrl removed');
    assert.equal(typeof apkSources._internals.tryUptodown, 'undefined', 'tryUptodown removed');
    downloadCenter.resetDownloadCenterForTests();
    const fetched = [];
    const get = routedHttpGet([
        ['prime-web.netlify.app', MANIFEST_404],
        ['aptoide', async (url) => { fetched.push(url); return EMPTY_APTOIDE; }],
        ['apkpure', async (url) => { fetched.push(url); return http403(); }],
        ['f-droid.org', async (url) => { fetched.push(url); return { status: 404, data: { error: 'NOT_FOUND' } }; }],
    ]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.source, 'no-file');
    assert.deepEqual(r.tried, ['Aptoide', 'APKPure', 'F-Droid']);
    assert.ok(!fetched.some((u) => String(u).includes('uptodown')), 'no Uptodown URL is ever requested');
    assert.ok(isChallengePage(CHALLENGE_HTML), 'challenge detector sanity');
});
