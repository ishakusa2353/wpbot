'use strict';
/**
 * v8.0 U16 A1.4 — `.apk` delivers the FILE, never a link (lib/media/apkSources.js).
 *
 * Live 2026-12-03 18:21: `.apk free fire` downloaded 18% (30,932,992 B)
 * then was ABANDONED with no error line → a curated-link card. And
 * Prime's rule (18:13): `.apk` must deliver the APK FILE itself in
 * WhatsApp, NEVER a store link. The ladder now ends in a FILE:
 *   Tier 0 manifest → Tier 1 Aptoide direct → Tier 2 APKPure DIRECT
 *   (version API + d.apkpure.net, best-effort) → Tier 3 F-Droid
 *   direct (API-verified) → no-file (Uptodown A3.2-এ বাদ:
 *   সব পাথ 410/400, কোনো ডাইরেক্ট URL নেই)।
 *   (tried-sources message, never a link card).
 * Mocked httpGet only; no network. The F-Droid URL pattern was
 * verified live 2026-12-03 (200, application/vnd.android.package-archive).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const apkSources = require('../lib/media/apkSources');
const downloadCenter = require('../lib/media/downloadCenter');

const EMPTY_APTOIDE = { data: { datalist: { list: [] } } };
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
const MANIFEST_404 = async () => ({ status: 404, headers: {}, data: Buffer.from('') });
function baseRoutes(extra) {
    return routedHttpGet([
        ['prime-web.netlify.app', MANIFEST_404],
        ...(extra || []),
    ]);
}

test('V80/U16-A1.4: APKPure DIRECT — version API returns a .apk URL', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => ({
            status: 200,
            data: { data: { download_url: 'https://download.apkpure.com/b/APK/com.dts.freefireth?version=latest&sig=abc.apk' } },
        })],
    ]);
    const r = await apkSources._internals.tryApkpureDirect(get, 'com.dts.freefireth');
    assert.equal(r.ok, 'download');
    assert.ok(r.url.endsWith('.apk'), 'URL .apk-তে শেষ হওয়া উচিত: ' + r.url);
});

test('V80/U16-A1.4: APKPure DIRECT — d.apkpure.net 302 → file URL', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => ({ status: 200, data: {} })],
        ['d.apkpure.net', async () => ({
            status: 302,
            headers: { location: 'https://cdn.apkpure.net/file.apk?x=1' },
            data: '',
        })],
    ]);
    const r = await apkSources._internals.tryApkpureDirect(get, 'com.dts.freefireth');
    assert.equal(r.ok, 'download');
    assert.equal(r.url, 'https://cdn.apkpure.net/file.apk?x=1');
});

test('V80/U16-A1.4: APKPure DIRECT — both endpoints fail → none (ladder moves on)', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => http403()],
        ['d.apkpure.net', async () => http403()],
    ]);
    const r = await apkSources._internals.tryApkpureDirect(get, 'com.dts.freefireth');
    assert.equal(r.ok, 'none');
    // A non-https redirect is rejected (never a guessed URL).
    const getHttp = routedHttpGet([
        ['tapi.pureapk.com', async () => ({ status: 200, data: {} })],
        ['d.apkpure.net', async () => ({ status: 302, headers: { location: 'http://evil.example/x.apk' }, data: '' })],
    ]);
    assert.equal((await apkSources._internals.tryApkpureDirect(getHttp, 'com.x')).ok, 'none');
});

test('V80/U16-A1.4: F-Droid — API → suggestedVersionCode → repo URL pattern', async () => {
    const get = routedHttpGet([
        ['f-droid.org/api/v1/packages/org.telegram.messenger', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
        ['f-droid.org/api/v1/packages/org.fdroid.fdroid', async () => ({
            status: 200,
            data: {
                suggestedVersionCode: 2000053,
                packages: [
                    { versionCode: 2000052, versionName: '1.22.0' },
                    { versionCode: 2000053, versionName: '1.23.0' },
                ],
            },
        })],
    ]);
    assert.equal((await apkSources._internals.tryFdroid(get, 'org.telegram.messenger')).ok, 'none', 'F-Droid-এ নেই — none');
    const r = await apkSources._internals.tryFdroid(get, 'org.fdroid.fdroid');
    assert.equal(r.ok, 'download');
    assert.equal(r.url, 'https://f-droid.org/repo/org.fdroid.fdroid_2000053.apk');
    assert.equal(r.version, '1.23.0');
});

test('V80/U16-A1.4: curated ladder — APKPure DIRECT wins before page-scrape', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const get = baseRoutes([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['tapi.pureapk.com', async () => ({ status: 200, data: { download_url: 'https://cdn.example/freefire.apk' } })],
        ['f-droid.org', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
    ]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.source, 'apkpure', 'DIRECT-ই জেতা উচিত (পেজ-স্ক্র্যাপের আগে)');
    assert.equal(r.url, 'https://cdn.example/freefire.apk');
    assert.equal(r.package, 'com.dts.freefireth');
});

test('V80/U16-A1.4: curated ladder — F-Droid wins when APKPure fails', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const get = baseRoutes([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['tapi.pureapk.com', async () => http403()],
        ['d.apkpure.net', async () => http403()],
        ['apkpure.com', async () => http403()],
        ['f-droid.org/api/v1/packages/com.dts.freefireth', async () => ({
            status: 200,
            data: { suggestedVersionCode: 12345, packages: [{ versionCode: 12345, versionName: '1.0' }] },
        })],
    ]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.source, 'fdroid');
    assert.equal(r.url, 'https://f-droid.org/repo/com.dts.freefireth_12345.apk');
});

test('V80/U16-A1.4: resolveApkExact — no re-scoring, direct tiers only', async () => {
    const get = routedHttpGet([
        ['tapi.pureapk.com', async () => ({ status: 200, data: { download_url: 'https://cdn.example/x.apk' } })],
    ]);
    const r = await apkSources.resolveApkExact('com.example.app', { httpGet: get });
    assert.equal(r.source, 'apkpure');
    assert.equal(r.package, 'com.example.app');
    assert.equal(r.url, 'https://cdn.example/x.apk');

    const getFd = routedHttpGet([
        ['tapi.pureapk.com', async () => http403()],
        ['d.apkpure.net', async () => http403()],
        ['f-droid.org', async () => ({
            status: 200,
            data: { suggestedVersionCode: 7, packages: [{ versionCode: 7, versionName: '0.7' }] },
        })],
    ]);
    const r2 = await apkSources.resolveApkExact('org.example', { httpGet: getFd });
    assert.equal(r2.source, 'fdroid');
    assert.equal(r2.version, '0.7');

    const getNone = routedHttpGet([
        ['tapi.pureapk.com', async () => http403()],
        ['d.apkpure.net', async () => http403()],
        ['f-droid.org', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
    ]);
    const r3 = await apkSources.resolveApkExact('com.nowhere', { httpGet: getNone });
    assert.equal(r3.source, 'no-file');
    assert.deepEqual(r3.tried, ['APKPure', 'F-Droid']);
    assert.equal(await apkSources.resolveApkExact('', { httpGet: getNone }), null);
});

test('V80/U16-A1.4: non-curated confident candidate with no file → no-file (never a link card)', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const get = baseRoutes([
        ['aptoide', async () => EMPTY_APTOIDE],
        // APKPure search finds a confident candidate (exact slug match).
        ['apkpure.com/search', async () => ({
            status: 200,
            data: '<html><body><a href="/kernelsu/me.weihu.kernelsu">KernelSU</a></body></html>',
        })],
        ['tapi.pureapk.com', async () => http403()],
        ['d.apkpure.net', async () => http403()],
        // APKPure page exists but has no download link.
        ['apkpure.com/kernelsu/me.weihu.kernelsu', async () => ({
            status: 200, data: '<html><body>KernelSU page, no download button</body></html>',
        })],
        ['f-droid.org', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
    ]);
    const r = await apkSources.resolveApk('kernelsu', { httpGet: get });
    assert.equal(r.source, 'no-file', 'পেজ থাকলেও লিংক-কার্ড নয়');
    assert.equal(r.package, 'me.weihu.kernelsu');
    assert.ok((r.tried || []).includes('APKPure'), 'tried-তে APKPure থাকা উচিত');
    assert.ok((r.tried || []).includes('F-Droid'), 'tried-তে F-Droid থাকা উচিত');
});
