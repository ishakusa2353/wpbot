'use strict';
/**
 * Shotfix O — lib/mediaProviders.js টেস্ট।
 *   - মৃত প্রোভাইডার (Yupra/Prince/Elite/Okatsu/Izumi/Hanggts) কখনো কল হয় না
 *     (স্টাব সফল ফিরিয়ে দিলেও)।
 *   - dead-provider → পরের প্রোভাইডারে ফলব্যাক করে সফল হয়।
 *   - সব ব্যর্থ হলে MediaDownloadError — সৎ বাংলা বার্তা + পুরো হিসাব,
 *     কখনো raw ENOTFOUND throw নয়।
 *   - probeMediaUrl: content-type/সাইজ যাচাই; ENOTFOUND-এও throw নয়।
 *   - Twitter vxTwitter পার্সিং; Facebook Knight-একমাত্র চেইন।
 * লাইভ নেটওয়ার্ক ব্যবহার করা হয় না — সব fetch/api স্টাব।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const mp = require('../lib/mediaProviders');

// --- স্টাব fetch -----------------------------------------------------------
function headersStub(map) {
    const lower = {};
    for (const [k, v] of Object.entries(map || {})) lower[k.toLowerCase()] = v;
    return { get: (name) => lower[String(name).toLowerCase()] ?? null };
}
function resStub({ status = 200, contentType = 'audio/mpeg', contentLength = '3859197' } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: headersStub({ 'content-type': contentType, 'content-length': contentLength }),
        body: { cancel: async () => {} }
    };
}
function probeFetchOk() {
    return async (url, opts = {}) => {
        if ((opts.method || 'GET') === 'GET' && opts.headers?.Range) {
            return resStub({ status: 206, contentType: 'video/mp4', contentLength: '9094159' });
        }
        return resStub({ status: 200, contentType: 'audio/mpeg', contentLength: '3859197' });
    };
}

// --- classifyError ---------------------------------------------------------
test('O1/1: classifyError — ENOTFOUND→dns, 402/404→gone, 429→limit, timeout→timeout', () => {
    assert.equal(mp.classifyError(new Error('getaddrinfo ENOTFOUND api.yupra.my.id')).kind, 'dns');
    assert.equal(mp.classifyError(new Error('request to https://x failed, reason: getaddrinfo ENOTFOUND y')).kind, 'dns');
    assert.equal(mp.classifyError(new Error('Payment required DEPLOYMENT_DISABLED')).kind, 'gone');
    assert.equal(mp.classifyError(new Error('EliteProTech ytdown 404')).kind, 'gone');
    assert.equal(mp.classifyError(new Error('Knight API HTTP 429')).kind, 'limit');
    assert.equal(mp.classifyError(new Error('Knight timeout')).kind, 'timeout');
    assert.equal(mp.classifyError(new Error('No valid download URL')).kind, 'no-url');
});

// --- dead list ---------------------------------------------------------------
test('O1/2: মৃত প্রোভাইডার তালিকা — Yupra/Prince/Elite/Okatsu/Izumi/Hanggts dead; Knight/Mahiru alive', () => {
    for (const host of ['api.yupra.my.id', 'api.princetechn.com', 'eliteprotech-apis.zone.id',
        'okatsu-rolezapiiz.vercel.app', 'izumiiiiiiii.dpdns.org', 'api.hanggts.xyz']) {
        assert.ok(mp.isDeadHost(`https://${host}/x`), `${host} dead হওয়া উচিত`);
    }
    for (const name of ['Yupra', 'Prince', 'EliteProTech', 'Okatsu', 'Izumi', 'Hanggts']) {
        assert.ok(mp.isDeadProviderName(name), `${name} dead হওয়া উচিত`);
    }
    assert.ok(!mp.isDeadHost('https://knightbotapi.stream/api/download/ytaudio'), 'Knight alive');
    assert.ok(!mp.isDeadHost('https://mahiru-shiina-ai.vercel.app/api/status'), 'Mahiru alive');
    assert.ok(!mp.isDeadProviderName('Knight'), 'Knight dead নয়');
    assert.ok(!mp.isDeadProviderName('MahiruAPI'), 'MahiruAPI dead নয়');
});

// --- probeMediaUrl -----------------------------------------------------------
test('O1/3: probeMediaUrl — আসল audio/mpeg + সাইজ ok', async () => {
    const r = await mp.probeMediaUrl('https://knightbotapi.stream/files/1.mp3', {
        kind: 'audio', fetchImpl: probeFetchOk()
    });
    assert.equal(r.ok, true);
    assert.ok(r.sizeMb > 3 && r.sizeMb < 4, `sizeMb ${r.sizeMb}`);
    assert.equal(r.mime, 'audio/mpeg');
});

test('O1/4: probeMediaUrl — text/html পেলোড রিজেক্ট', async () => {
    const f = async () => resStub({ status: 200, contentType: 'text/html; charset=utf-8', contentLength: '1234' });
    const r = await mp.probeMediaUrl('https://example.com/fake.mp3', { kind: 'audio', fetchImpl: f });
    assert.equal(r.ok, false);
    assert.match(r.reason, /ভিডিও\/অডিও নয়/);
});

test('O1/5: probeMediaUrl — 10KB-এর ছোট ফাইল corrupt', async () => {
    const f = async () => resStub({ status: 200, contentType: 'audio/mpeg', contentLength: '100' });
    const r = await mp.probeMediaUrl('https://example.com/tiny.mp3', { kind: 'audio', fetchImpl: f });
    assert.equal(r.ok, false);
    assert.match(r.reason, /নষ্ট ছোট ফাইল/);
});

test('O1/6: probeMediaUrl — HEAD 405 হলে Range GET ফলব্যাক', async () => {
    let calls = 0;
    const f = async (url, opts = {}) => {
        calls++;
        if ((opts.method || 'GET') === 'HEAD') return resStub({ status: 405, contentType: 'text/html', contentLength: '0' });
        return resStub({ status: 206, contentType: 'video/mp4', contentLength: '9094159' });
    };
    const r = await mp.probeMediaUrl('https://example.com/v.mp4', { kind: 'video', fetchImpl: f });
    assert.equal(r.ok, true);
    assert.equal(calls, 2);
    assert.equal(r.mime, 'video/mp4');
});

test('O1/7: probeMediaUrl — ENOTFOUND-এ throw নয়, ok:false + DNS-কারণ', async () => {
    const f = async () => { throw new Error('getaddrinfo ENOTFOUND api.yupra.my.id'); };
    const r = await mp.probeMediaUrl('https://api.yupra.my.id/api/downloader/ytmp3?url=x', { kind: 'audio', fetchImpl: f });
    assert.equal(r.ok, false);
    assert.match(r.reason, /DNS/);
});

test('O1/8: probeMediaUrl — ভুল kind (video-তে audio চাওয়া) রিজেক্ট; IP-locked CDN রিজেক্ট', async () => {
    const f = async () => resStub({ status: 200, contentType: 'video/mp4', contentLength: '5000000' });
    const wrongKind = await mp.probeMediaUrl('https://example.com/v.mp4', { kind: 'audio', fetchImpl: f });
    assert.equal(wrongKind.ok, false);
    const locked = await mp.probeMediaUrl('https://rr1---sn.googlevideo.com/videoplayback?id=x', { kind: 'video', fetchImpl: f });
    assert.equal(locked.ok, false);
    assert.match(locked.reason, /IP-locked/);
});

// --- resolveYouTubeVideo -----------------------------------------------------
test('O1/12: resolveYouTubeVideo — Mahiru ব্যর্থ → Knight ভিডিও সফল; মৃত ৪টি কল হয় না', async () => {
    const calls = { yupra: 0, prince: 0, elite: 0, okatsu: 0, knight: 0, hector: 0 };
    const api = {
        knightVideoDownload: async () => { calls.knight++; return { download: 'https://cdn.example.com/k.mp4', title: 'K Video' }; },
        hectorVideoDownload: async () => { calls.hector++; return { download: 'https://cdn.example.com/h.mp4' }; },
        princeVideoDownload: async () => { calls.prince++; return { download: 'https://example.com/p.mp4' }; },
        getEliteProTechVideoByUrl: async () => { calls.elite++; return { download: 'https://example.com/e.mp4' }; },
        getYupraVideoByUrl: async () => { calls.yupra++; return { download: 'https://example.com/y.mp4' }; },
        getOkatsuVideoByUrl: async () => { calls.okatsu++; return { download: 'https://example.com/o.mp4' }; },
        isIpLockedCdn: () => false
    };
    const backupAI = { resolveMahiruMediaUrl: async () => { throw new Error('Mahiru video unavailable'); } };
    const fetchImpl = async (url, opts = {}) => resStub({ status: 200, contentType: 'video/mp4', contentLength: '9094159' });
    const r = await mp.resolveYouTubeVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ', '360p', {
        api, backupAI, fetchImpl, perProviderTimeoutMs: 5000, totalBudgetMs: 20000
    });
    assert.equal(r.provider, 'Knight');
    assert.equal(r.url, 'https://cdn.example.com/k.mp4');
    assert.equal(calls.yupra, 0);
    assert.equal(calls.prince, 0);
    assert.equal(calls.elite, 0);
    assert.equal(calls.okatsu, 0);
    assert.equal(calls.hector, 0, 'Knight সফল হলে Hector-এ যাওয়া যাবে না');
});

// --- Facebook -----------------------------------------------------------------
test('O1/13: resolveFacebookVideo — Knight ব্যর্থ হলে honest error; Hanggts skippedDead-এ', async () => {
    const api = {
        knightFacebookDownload: async () => { throw new Error('Knight API HTTP 500'); },
        isIpLockedCdn: () => false
    };
    const fetchImpl = async () => resStub({ status: 200, contentType: 'video/mp4', contentLength: '5000000' });
    let err = null;
    try {
        await mp.resolveFacebookVideo('https://www.facebook.com/reel/123', { api, fetchImpl, perProviderTimeoutMs: 5000, totalBudgetMs: 20000 });
    } catch (e) { err = e; }
    assert.ok(err);
    assert.equal(err.name, 'MediaDownloadError');
    assert.ok(err.skippedDead.includes('Hanggts'));
    assert.match(err.bengaliMessage, /Facebook ভিডিও ডাউনলোড ব্যর্থ/);
    assert.match(err.bengaliMessage, /Knight/);
});

// --- Twitter ------------------------------------------------------------------
test('O1/14: parseTwitterStatus — x.com/twitter.com পার্স; ভুল লিংকে null', () => {
    assert.deepEqual(mp.parseTwitterStatus('https://x.com/elonmusk/status/1234567890123456789'), { user: 'elonmusk', id: '1234567890123456789' });
    assert.deepEqual(mp.parseTwitterStatus('https://twitter.com/nasa/status/999?x=1'), { user: 'nasa', id: '999' });
    assert.equal(mp.parseTwitterStatus('https://x.com/elonmusk'), null);
    assert.equal(mp.parseTwitterStatus('not a url'), null);
});

test('O1/15: resolveTwitterMedia — vxTwitter JSON পার্স + ভিডিও প্রোব', async () => {
    const vxJson = {
        text: 'Test tweet',
        media_extended: [
            { type: 'video', url: 'https://video.twimg.com/test.mp4', thumbnail_url: 'https://pbs.twimg.com/thumb.jpg' },
            { type: 'image', url: 'https://pbs.twimg.com/photo.jpg' }
        ]
    };
    const fetchImpl = async (url, opts = {}) => {
        if (String(url).includes('api.vxtwitter.com')) {
            return { ok: true, status: 200, json: async () => vxJson, headers: headersStub({}), body: { cancel: async () => {} } };
        }
        return resStub({ status: 200, contentType: 'video/mp4', contentLength: '5000000' });
    };
    const r = await mp.resolveTwitterMedia('https://x.com/test/status/123', { fetchImpl, perProviderTimeoutMs: 5000 });
    assert.equal(r.provider, 'vxTwitter');
    assert.equal(r.videos[0].url, 'https://video.twimg.com/test.mp4');
    assert.equal(r.images[0].url, 'https://pbs.twimg.com/photo.jpg');
    assert.equal(r.thumbnail, 'https://pbs.twimg.com/thumb.jpg');
});

test('O1/16: resolveTwitterMedia — মিডিয়া না থাকলে honest error (Elite/Prince skippedDead-এ)', async () => {
    const fetchImpl = async () => ({
        ok: true, status: 200,
        json: async () => ({ text: 'no media here', media_extended: [] }),
        headers: headersStub({}), body: { cancel: async () => {} }
    });
    let err = null;
    try {
        await mp.resolveTwitterMedia('https://x.com/test/status/123', { fetchImpl, perProviderTimeoutMs: 5000 });
    } catch (e) { err = e; }
    assert.ok(err);
    assert.equal(err.name, 'MediaDownloadError');
    assert.ok(err.skippedDead.includes('EliteProTech') && err.skippedDead.includes('Prince'));
    assert.match(err.bengaliMessage, /Twitter ভিডিও ডাউনলোড ব্যর্থ/);
});
