'use strict';
/**
 * Maya v5.0 §3 — .APK v5.0: curated map + 4-tier resolver + দশমিক সাইজ
 * + ডিস্কের আসল সাইজ (fs.statSync)।
 * Stubbed axios/sock/animator/apkEngine (কমান্ড-পরীক্ষায়), আসল
 * apkSources/apkEngine (ইউনিট-পরীক্ষায়); কোনো লাইভ নেটওয়ার্ক নয়।
 * APKPure-এর লাইভ যাচাই এই নেটওয়ার্ক থেকে সম্ভব হয়নি
 * (Cloudflare 403) — এখানে mock-HTML দিয়ে পার্সার যাচাই। Uptodown
 * A3.2-এ ল্যাডার থেকে বাদ: সব পাথ 410/400, কোনো ডাইরেক্ট URL নেই।
 */
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[v5-s3-apk] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Readable } = require('node:stream');

const apkSources = require('../lib/media/apkSources');
const realEngine = require('../lib/media/apkEngine');

const CHAT = '8801999999999@s.whatsapp.net';
const APK_PATH = require.resolve('../commands/apk');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');

// --- resolver unit helpers -------------------------------------------------

const EMPTY_APTOIDE = { data: { datalist: { list: [] } } };
function aptoideHit(pkg, name = 'App', filesize = 123456) {
    return { data: { datalist: { list: [{ name, package: pkg, file: { path: 'https://cdn.example/app.apk', vername: '1.0.0', filesize }, stats: { downloads: 100 } }] } } };
}
function http403() {
    const e = new Error('Request failed with status code 403');
    e.response = { status: 403 };
    throw e;
}
/** URL-সাবস্ট্রিং → হ্যান্ডলার রাউটিংসহ mock httpGet। */
function routedHttpGet(routes) {
    return async (url, opts) => {
        for (const [match, fn] of routes) {
            if (String(url).includes(match)) return fn(url, opts);
        }
        throw new Error('unexpected url in mock: ' + url);
    };
}
const APKPure_FF_PAGE = '<html><head><title>Free Fire APK for Android Download</title>'
    + '<meta name="description" content="Free Fire 1.111.1 APK download for Android."></head>'
    + '<body><a href="/garena-free-fire/com.dts.freefireth/download">Download APK</a></body></html>';
const APKPure_FF_DOWNLOAD_302 = {
    status: 302,
    headers: { location: 'https://d.apkpure.com/b/APK/com.dts.freefireth?version=1.111.1' },
    data: '',
};

test('v5/s3: normalizeQuery — case/space/hyphen এক করে', () => {
    assert.equal(apkSources.normalizeQuery('  Free-Fire '), 'free fire');
    assert.equal(apkSources.normalizeQuery('FREE FIRE MAX'), 'free fire max');
    assert.equal(apkSources.normalizeQuery('Pubg_Mobile'), 'pubg mobile');
    assert.equal(apkSources.normalizeQuery('freefire'), 'freefire');
    assert.equal(apkSources.normalizeQuery(''), '');
});

test('v5/s3: curated map — 10টি এন্ট্রি, সঠিক package id', () => {
    const m = apkSources.CURATED_MAP;
    assert.equal(m['free fire'].package, 'com.dts.freefireth');
    assert.equal(m['free fire max'].package, 'com.dts.freefiremax');
    assert.equal(m['pubg mobile'].package, 'com.tencent.ig');
    assert.equal(m['pubg'].package, 'com.tencent.ig');
    assert.equal(m['whatsapp'].package, 'com.whatsapp');
    assert.equal(m['telegram'].package, 'org.telegram.messenger');
    assert.equal(m['tiktok'].package, 'com.zhiliaoapp.musically');
    assert.equal(m['facebook'].package, 'com.facebook.katana');
    assert.equal(m['instagram'].package, 'com.instagram.android');
    assert.equal(m['youtube'].package, 'com.google.android.youtube');
    assert.equal(m['messenger'].package, 'com.facebook.orca');
});

test('v5/s3: .apk free fire — Aptoide খালি (list: []) হলেও curated map থেকে com.dts.freefireth মেলে', async () => {
    // v8.0 U16 A1.4 — curated-link বাতিল: কোনো সোর্স থেকে ফাইল না
    // মিললে { source:'no-file', tried } — লিংক-কার্ড আর নয়।
    const get = routedHttpGet([['aptoide', async () => EMPTY_APTOIDE], ['apkpure', async () => http403()]]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.ok(r, 'resolver ফলাফল দেয়');
    assert.equal(r.package, 'com.dts.freefireth');
    assert.equal(r.source, 'no-file');
    assert.equal(r.url, null, 'সরাসরি APK URL নেই — no-file বার্তা, লিংক-কার্ড নয়');
    assert.deepEqual(r.tried, ['Aptoide', 'APKPure', 'F-Droid']);
});

test('v5/s3: .apk Free Fire Max — case-insensitive, com.dts.freefiremax মেলে', async () => {
    // v8.0 U16 A1.4 — curated-link বাতিল → no-file (উপরে দেখো)।
    const get = routedHttpGet([['aptoide', async () => EMPTY_APTOIDE], ['apkpure', async () => http403()]]);
    const r = await apkSources.resolveApk('Free Fire Max', { httpGet: get });
    assert.equal(r.package, 'com.dts.freefiremax');
    assert.equal(r.source, 'no-file');
    assert.equal(r.url, null);
});

test('v5/s3: ক্লোন বাতিল — Aptoide "Free Terrorism Fire Free" দিলেও curated package-ই জেতে', async () => {
    const get = routedHttpGet([
        ['aptoide', async () => aptoideHit('com.gaboom.free.terrorism.fire', 'Free Terrorism Fire Free')],
        ['apkpure', async () => http403()],
    ]);
    const r = await apkSources.resolveApk('Free Fire Max', { httpGet: get });
    assert.equal(r.package, 'com.dts.freefiremax', 'ক্লোনের package নেওয়া হয় না');
    assert.notEqual(r.source, 'aptoide');
});

test('v5/s3: APKPure পেজ-পার্স — স্টোরের নিজের লিংক থেকে CDN URL আসে (আন্দাজে নয়)', async () => {
    const get = routedHttpGet([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['apkpure.com/garena-free-fire/com.dts.freefireth/download', async () => APKPure_FF_DOWNLOAD_302],
        ['apkpure', async () => ({ status: 200, data: APKPure_FF_PAGE })],
    ]);
    // download-পেজের URL-এ 'garena-free-fire' আছে — রাউট অর্ডার: নির্দিষ্ট আগে।
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.source, 'apkpure');
    assert.equal(r.url, 'https://d.apkpure.com/b/APK/com.dts.freefireth?version=1.111.1');
    assert.equal(r.version, '1.111.1');
    assert.equal(r.package, 'com.dts.freefireth');
});

test('v5/s3: APKPure Cloudflare চ্যালেঞ্জ ধরা পড়ে — unavailable, ভুল URL নয়', async () => {
    const challenge = '<html><head><title>Just a moment...</title></head><body>challenges.cloudflare.com</body></html>';
    const get = routedHttpGet([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['apkpure', async () => ({ status: 200, data: challenge })],
    ]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.source, 'no-file', 'চ্যালেঞ্জে APKPure বাদ, no-file-এ পড়ে (curated-link বাতিল, U16 A1.4)');
    assert.equal(r.package, 'com.dts.freefireth');
});

test('v5/s3: non-curated কোয়েরি — APKPure সার্চ (mock) থেকে package + CDN URL', async () => {
    const searchHtml = '<html><body><a href="/some-app/com.example.someapp">Some App</a></body></html>';
    const appPage = '<html><head></head><body><a href="/some-app/com.example.someapp/download">Download APK</a></body></html>';
    const get = routedHttpGet([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['apkpure.com/search', async () => ({ status: 200, data: searchHtml })],
        ['apkpure.com/some-app/com.example.someapp/download', async () => ({ status: 302, headers: { location: 'https://d.apkpure.com/b/APK/com.example.someapp?x=1' }, data: '' })],
        ['apkpure', async () => ({ status: 200, data: appPage })],
    ]);
    const r = await apkSources.resolveApk('some app xyz', { httpGet: get });
    assert.equal(r.source, 'apkpure');
    assert.equal(r.package, 'com.example.someapp');
    assert.equal(r.url, 'https://d.apkpure.com/b/APK/com.example.someapp?x=1');
});

test('v5/s3: সব tier ট্রান্সপোর্ট-ব্যর্থ হলে resolveApk throw করে (আগের axios-throw আচরণ)', async () => {
    const get = async () => { throw new Error('network down'); };
    await assert.rejects(
        () => apkSources.resolveApk('whatsapp', { httpGet: get }),
        /পৌঁছানো যায়নি/
    );
    await assert.rejects(
        () => apkSources.resolveApk('nosuchapp', { httpGet: get }),
        /পৌঁছানো যায়নি/
    );
});

test('v5/s3: নিশ্চিত খালি Aptoide + non-curated → null (not-found পথ)', async () => {
    const get = routedHttpGet([
        ['aptoide', async () => EMPTY_APTOIDE],
        ['apkpure.com/search', async () => ({ status: 200, data: '<html><body>no results</body></html>' })],
    ]);
    assert.equal(await apkSources.resolveApk('nosuchapp', { httpGet: get }), null);
});

// --- engine: দশমিক সাইজ + statSize -----------------------------------------

test('v5/s3: fmtSizeDecimal — 163400000 → "163.4 MB", "155.8 MB" কখনো নয়', () => {
    assert.equal(realEngine.fmtSizeDecimal(163400000), '163.4 MB');
    assert.notEqual(realEngine.fmtSizeDecimal(163400000), '155.8 MB');
    assert.equal(realEngine.fmtSizeDecimal(52428800), '52.4 MB');
    assert.equal(realEngine.fmtSizeDecimal(2000000000), '2.00 GB');
    assert.equal(realEngine.fmtSizeDecimal(500), '500 B');
    // পুরনো MiB ফরম্যাটার শুধু প্রোগ্রেস বারের জন্য থাকে — মান বদলায়নি।
    assert.equal(realEngine.fmtSize(163400000), '163.4 MB', 'v8.0 U16 A5 (G0): fmtSize এখন decimal — MiB duality মৃত');
});

test('v5/s3: statSize — fs.statSync-এর সাইজই ফেরত দেয়', () => {
    const p = require.resolve('../package.json');
    assert.equal(realEngine.statSize(p), fs.statSync(p).size);
    assert.equal(realEngine.statSize('/nonexistent/nope.apk'), null);
});

test('v5/s3: downloadApk — sizeBytes এখন ডিস্কের আসল সাইজ (statSync), স্ট্রিম-গোনা নয়', async () => {
    const FAKE = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(12341, 0x61)]);
    const httpGet = async () => ({ data: Readable.from([FAKE]), headers: { 'content-type': 'application/vnd.android.package-archive' } });
    const cap = captureConsole();
    let r;
    try {
        r = await realEngine.downloadApk({ url: 'https://cdn.example/fake.apk', fileName: 'fake.apk', sizeBytes: FAKE.length, httpGet });
        assert.equal(r.sizeBytes, FAKE.length);
        assert.equal(r.sizeBytes, fs.statSync(r.diskPath).size, 'sizeBytes == ডিস্কের সাইজ');
        assert.equal(r.tier, 'auto', 'v8.0 U16 A5: tier এখন string');
        assert.ok(cap.lines.some((l) => l.includes('[apkEngine] download start')), 'ইঞ্জিন start লগ করে');
    } finally {
        cap.restore();
        if (r) {
            r.cleanupFile();
            assert.equal(fs.existsSync(r.diskPath), false);
        }
    }
});

// --- command-level ----------------------------------------------------------

const sent = [];
const animCalls = { finish: [], fail: [], stop: 0 };
const engineState = { preflightSize: 52428800, downloadBehavior: 'ok' };
function stubApkEngine() {
    const MB = 1024 * 1024;
    return {
        TIER1_MAX_BYTES: 100000000,
        TIER2_MAX_BYTES: 1800000000,
        tierFor(n) {
            const s = Number(n) || 0;
            if (s <= 0) return 'unknown';
            if (s <= 100000000) return 'auto';
            if (s <= 500000000) return 'confirm';
            if (s <= 1800000000) return 'confirm-strong';
            return 'link-only';
        },
        preflightHead: async () => ({
            sizeBytes: engineState.preflightSize,
            contentType: 'application/vnd.android.package-archive',
            finalUrl: 'https://cdn.example/wa.apk',
        }),
        downloadApk: async ({ onProgress } = {}) => {
            // v5.0: আসল ইঞ্জিনের মতো প্রোগ্রেস কলব্যাক ডাকা হয় (মাইলস্টোন লগ যাচাইয়ের জন্য)।
            if (typeof onProgress === 'function') {
                const total = engineState.preflightSize || 52428800;
                onProgress(Math.floor(total * 0.3), total);
                onProgress(Math.floor(total * 0.6), total);
                onProgress(total, total);
            }
            return {
                diskPath: '/tmp/fake-wa.apk',
                sizeBytes: engineState.preflightSize || 52428800,
                tier: 1,
                contentType: 'application/vnd.android.package-archive',
                cleanupFile: () => {},
            };
        },
        progressBar: (r, t) => `progress ${r}/${t}`,
        fmtSize(n) {
            n = Number(n) || 0;
            if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
            return `${n} B`;
        },
        fmtSizeDecimal(n) {
            n = Number(n) || 0;
            if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
            if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
            if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
            return `${n} B`;
        },
        detectObb: () => null,
    };
}
function stubAnimator() {
    return {
        message: { key: { id: 'anim-1' } },
        key: { id: 'anim-1' },
        startAuto() {},
        async finish(text) { animCalls.finish.push(text); },
        async fail(text) { animCalls.fail.push(text); },
        stop() { animCalls.stop += 1; },
    };
}
function loadApk() {
    delete require.cache[APK_PATH];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: { createLiveAnimator: async () => stubAnimator() } };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngine() };
    return require('../commands/apk');
}
function resetAll() {
    sent.length = 0;
    animCalls.finish.length = 0;
    animCalls.fail.length = 0;
    animCalls.stop = 0;
    engineState.preflightSize = 52428800;
    engineState.downloadBehavior = 'ok';
}
function makeSock() {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
    };
}
function fakeMsg(text) {
    return { key: { remoteJid: CHAT, fromMe: false, id: 'm1' }, message: { conversation: text } };
}
const origAxiosGet = axios.get;
function mockAxiosGet(impl) { axios.get = impl; }
function restoreAxios() { axios.get = origAxiosGet; }

test('v5/s3: .apk free fire — Aptoide খালি হলেও no-file বার্তা আসে (লিংক-কার্ড নয়)', async () => {
    // v8.0 U16 A1.4 — curated-link বাতিল: ফাইল না মিললে চেষ্টা-করা
    // সোর্সের নাম-সহ সৎ বার্তা + `.apk get` পরামর্শ — লিংক-কার্ড নয়।
    resetAll();
    const apkCmd = loadApk();
    mockAxiosGet(async (url) => {
        if (String(url).includes('aptoide')) return EMPTY_APTOIDE;
        return http403();
    });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk free fire'), 'free fire');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'no-file-এ document নয়');
    const msg = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('সরাসরি APK ফাইল পাওয়া যায়নি'));
    assert.ok(msg, 'no-file বার্তা থাকা উচিত');
    assert.match(msg.content.text, /চেষ্টা করা হয়েছে: Aptoide, APKPure, F-Droid/);
    assert.match(msg.content.text, /\.apk get com\.dts\.freefireth/);
    assert.ok(!sent.some((s) => typeof s.content.text === 'string' && s.content.text.includes('apkpure.com/garena-free-fire/com.dts.freefireth')), 'স্টোর-পেজের লিংক-কার্ড আর নয়');
});

test('v5/s3: .apk Free Fire Max — case-insensitive, একই no-file বার্তা', async () => {
    // v8.0 U16 A1.4 — curated-link বাতিল → no-file বার্তা (উপরে দেখো)।
    resetAll();
    const apkCmd = loadApk();
    mockAxiosGet(async (url) => {
        if (String(url).includes('aptoide')) return EMPTY_APTOIDE;
        return http403();
    });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk Free Fire Max'), 'Free Fire Max');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'no-file-এ document নয়');
    const msg = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('সরাসরি APK ফাইল পাওয়া যায়নি'));
    assert.ok(msg, 'no-file বার্তা থাকা উচিত');
    assert.match(msg.content.text, /com\.dts\.freefiremax/);
    assert.ok(!sent.some((s) => typeof s.content.text === 'string' && s.content.text.includes('apkpure.com/free-fire-max/com.dts.freefiremax')), 'স্টোর-পেজের লিংক-কার্ড আর নয়');
});

test('v5/s3: ক্যাপশনে দশমিক সাইজ — 52428800 B → "52.4 MB", "50.0 MB" কোথাও নয় (v8.0 U16 A5: auto টিয়ারেই ডকুমেন্ট)', async () => {
    resetAll();
    const apkCmd = loadApk();
    engineState.preflightSize = 52428800;
    // v8.0 U16 A5 (G5) — Aptoide-সাইজ preflight-এর 2×-এর ভেতরে হতে হয়,
    // নইলে mismatch-এ থামে (আগের 123456 ফিক্সচার 163MB-র সাথে মিলত না)।
    mockAxiosGet(async () => aptoideHit('com.whatsapp', 'WhatsApp', 52428800));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    const doc = sent.find((s) => s.content.document);
    assert.ok(doc, 'document পাঠানো হয়েছে');
    assert.match(doc.content.caption, /52\.4 MB/);
    assert.ok(!doc.content.caption.includes('50.0 MB'), 'MiB-ভিত্তিক "50.0 MB" ক্যাপশনে নেই');
});

test('v5/s3: regression — টিয়ার সীমা 100MB/500MB/1.8GB (decimal SI, v8.0 U16 A5)', () => {
    const apkCmd = loadApk();
    assert.equal(apkCmd.TIER1_MAX_BYTES, 100000000);
    assert.equal(apkCmd.TIER2_MAX_BYTES, 1800000000);
    assert.equal(realEngine.tierFor(100000000), 'auto');
    assert.equal(realEngine.tierFor(100000001), 'confirm');
    assert.equal(realEngine.tierFor(500000000), 'confirm');
    assert.equal(realEngine.tierFor(500000001), 'confirm-strong');
    assert.equal(realEngine.tierFor(1800000000), 'confirm-strong');
    assert.equal(realEngine.tierFor(1800000001), 'link-only');
});

// ---------------------------------------------------------------------------
// v5.0 §3-followup — Railway-ডিবাগ লগ: প্রতিটি outcome পথে লাইন আসে।
// ---------------------------------------------------------------------------

/** console.log/error ক্যাপচার করে (test শেষে restore)। */
function captureConsole() {
    const lines = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    console.error = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; console.error = origErr; } };
}

test('v5/s3-log: .apk free fire — search/resolved/no-file প্রতিটি পথে লগ আসে', async () => {
    // v8.0 U16 A1.4 — curated-link বাতিল: resolved=no-file + no-file লগ।
    resetAll();
    const apkCmd = loadApk();
    mockAxiosGet(async (url) => {
        if (String(url).includes('aptoide')) return EMPTY_APTOIDE;
        return http403();
    });
    const cap = captureConsole();
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk free fire'), 'free fire');
    } finally { cap.restore(); restoreAxios(); }

    assert.ok(cap.lines.some((l) => l.includes('[apk] start query="free fire"')), 'start লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apkSources] aptoide') && l.includes('empty')), 'Aptoide খালি-লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] resolved source=no-file')), 'resolved লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] no-file query="free fire"') && l.includes('com.dts.freefireth') && l.includes('tried=Aptoide,APKPure,F-Droid')), 'no-file লগ');
});

test('v5/s3-log: সফল ডাউনলোডে start/download start/progress/download ok/document sent লগ আসে', async () => {
    resetAll();
    const apkCmd = loadApk();
    engineState.preflightSize = 52428800;
    mockAxiosGet(async () => aptoideHit('com.whatsapp', 'WhatsApp', 52428800));
    const cap = captureConsole();
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { cap.restore(); restoreAxios(); }

    assert.ok(cap.lines.some((l) => l.includes('[apk] start query="whatsapp"')), 'start লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] resolved source=aptoide')), 'resolved লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] preflight size=52428800 tier=auto')), 'preflight লগ (v8.0 U16 A5: string টিয়ার)');
    assert.ok(cap.lines.some((l) => l.includes('[apk] download start')), 'download start লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] progress 30%')), 'progress মাইলস্টোন লগ (30%)');
    assert.ok(cap.lines.some((l) => l.includes('[apk] progress 100%')), 'progress মাইলস্টোন লগ (100%)');
    assert.ok(cap.lines.some((l) => l.includes('[apk] download ok sizeBytes=52428800')), 'download ok লগ');
    assert.ok(cap.lines.some((l) => l.includes('[apk] document sent')), 'document sent লগ');
});

test('v5/s3-log: bare .apk — usage লগ; অচেনা অ্যাপ — not-found লগ', async () => {
    resetAll();
    const apkCmd = loadApk();
    const cap = captureConsole();
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk'), '');
        assert.ok(cap.lines.some((l) => l.includes('[apk] usage')), 'bare কোয়েরিতে usage লগ');

        mockAxiosGet(async (url) => {
            if (String(url).includes('aptoide')) return EMPTY_APTOIDE;
            if (String(url).includes('apkpure.com/search')) return { status: 200, data: '<html><body>no results</body></html>' };
            return http403();
        });
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk nosuchapp'), 'nosuchapp');
        assert.ok(cap.lines.some((l) => l.includes('[apk] not-found query="nosuchapp"')), 'not-found লগ');
    } finally { cap.restore(); restoreAxios(); }
});

test('v5/s3-log: সব tier ডাউন হলে outer-catch-এ query-সহ fetch failed লগ আসে', async () => {
    resetAll();
    const apkCmd = loadApk();
    mockAxiosGet(async () => { throw new Error('network down'); });
    const cap = captureConsole();
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { cap.restore(); restoreAxios(); }

    assert.ok(cap.lines.some((l) => l.includes('[apk] fetch failed') && l.includes('whatsapp')), 'fetch failed লগে query আছে');
});
