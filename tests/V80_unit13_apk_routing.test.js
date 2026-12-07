'use strict';
/**
 * Maya v8.0 U13 — .apk রাউটিং: স্কোরিং + GitHub-মাত্র `.apk get` +
 * স্টোর-মাত্র `.apk` + `.sgit` + কার্ড-ফিল্ড (সোর্স/আপলোডার)।
 * Stubbed axios/sock/apkEngine (কমান্ড-পরীক্ষায়), আসল apkSources/
 * apkMatch/githubApk (ইউনিট-পরীক্ষায়); কোনো লাইভ নেটওয়ার্ক নয়।
 * টোকেনের জায়গায় শুধু 'TEST_TOKEN_123' (ভুয়া) — আসল টোকেন কখনো
 * টেস্টে আসে না; লগে টোকেন না-আসাও যাচাই করা হয়।
 */
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[v80-u13-apk] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const apkMatch = require('../lib/media/apkMatch');
const apkSources = require('../lib/media/apkSources');
const githubApk = require('../lib/media/githubApk');
const downloadCenter = require('../lib/media/downloadCenter');

const CHAT = '8801999999999@s.whatsapp.net';
const APK_PATH = require.resolve('../commands/apk');
const SGIT_PATH = require.resolve('../commands/sgit');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');
const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

const FAKE_TOKEN = 'TEST_TOKEN_123';
const _origToken = process.env.GITHUB_APK_TOKEN;
function setToken(v) {
    if (v === undefined) delete process.env.GITHUB_APK_TOKEN;
    else process.env.GITHUB_APK_TOKEN = v;
}
test.after(() => { setToken(_origToken); });

// --- scoring ----------------------------------------------------------------

test('U13/score: squashed exact — ghostlock ≡ Ghost Lock (100)', () => {
    assert.equal(apkMatch.nameScore('ghostlock', 'Ghost Lock'), 100);
    assert.equal(apkMatch.nameScore('freefire', 'Free Fire'), 100);
    assert.equal(apkMatch.nameScore('magisk', 'Magisk'), 100);
});

test('U13/score: ডেকয় কম স্কোর করে — ghostlock vs "3D Space Ghost Blocks…" (< 40)', () => {
    const s = apkMatch.scoreCandidate('ghostlock', {
        name: '3D Space Ghost Blocks Skins Running Run Adventure Maps',
        package: 'com.caniwow.RunRunRunCCMGhoseV8',
        downloads: 5000000,
        rating: 4.2,
    });
    assert.ok(s.score < apkMatch.AUTO_SEND_MIN_SCORE, `decoy score ${s.score} — থ্রেশহোল্ড ${apkMatch.AUTO_SEND_MIN_SCORE}-এর নিচে থাকা উচিত`);
});

test('U13/score: pickBest — ডেকয় প্রথমে থাকলেও আসল Ghost Lock জেতে', () => {
    const decoy = { name: '3D Space Ghost Blocks Skins Running Run Adventure Maps', package: 'com.caniwow.RunRunRunCCMGhoseV8', downloads: 5000000 };
    const real = { name: 'Ghost Lock', package: 'com.ghostlock.app', downloads: 100000 };
    const r = apkMatch.pickBest('ghostlock', [decoy, real]);
    assert.equal(r.best.package, 'com.ghostlock.app');
    assert.equal(r.confident, true);
    assert.equal(r.alternatives.length, 1);
    assert.equal(r.alternatives[0].package, 'com.caniwow.RunRunRunCCMGhoseV8');
});

test('U13/score: magisk/whatsapp — starts-with / exact মিলে confident', () => {
    assert.ok(apkMatch.scoreCandidate('magisk', { name: 'Magisk Manager' }).score >= 75);
    assert.equal(apkMatch.scoreCandidate('whatsapp', { name: 'WhatsApp' }).score, 100);
});

test('U13/score: থ্রেশহোল্ড 40 — ডেকয়-শ্রেণি (≤15) আর আংশিক-আসল (≥40)-এর মাঝে', () => {
    assert.equal(apkMatch.AUTO_SEND_MIN_SCORE, 40);
});

// --- resolver (mocked httpGet) ----------------------------------------------

const EMPTY_APTOIDE = { data: { datalist: { list: [] } } };
function aptoideList(items) {
    return { data: { datalist: { list: items } } };
}
function aptoideItem(name, pkg, downloads = 1000) {
    return { name, package: pkg, file: { path: `https://cdn.example/${pkg}.apk`, vername: '1.0.0', filesize: 123456 }, stats: { downloads } };
}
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
// ম্যানিফেস্ট-ফেচ (tier-0) — এই টেস্টগুলোতে ম্যানিফেস্ট নেই (404)।
const MANIFEST_404 = async () => ({ status: 404, headers: {}, data: Buffer.from('') });

test('U13/resolve: Aptoide-এ ডেকয় প্রথমে + আসল দ্বিতীয় — আসলটাই ফেরত (প্রথম-হিট নয়)', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const get = routedHttpGet([
        ['prime-web.netlify.app', MANIFEST_404],
        ['aptoide', async () => aptoideList([
            aptoideItem('3D Space Ghost Blocks Skins Running Run Adventure Maps', 'com.caniwow.RunRunRunCCMGhoseV8', 5000000),
            aptoideItem('Ghost Lock', 'com.ghostlock.app', 100000),
        ])],
        ['apkpure', async () => http403()],
    ]);
    const r = await apkSources.resolveApk('ghostlock', { httpGet: get });
    assert.ok(r, 'resolver ফলাফল দেয়');
    assert.equal(r.source, 'aptoide');
    assert.equal(r.package, 'com.ghostlock.app', 'ডেকয় নয়, আসল Ghost Lock');
});

test('U13/resolve: শুধু ডেকয় থাকলে ambiguous — top-3, ভুল অ্যাপ নয়', async () => {
    downloadCenter.resetDownloadCenterForTests();
    const get = routedHttpGet([
        ['prime-web.netlify.app', MANIFEST_404],
        ['aptoide', async () => aptoideList([
            aptoideItem('3D Space Ghost Blocks Skins Running Run Adventure Maps', 'com.caniwow.RunRunRunCCMGhoseV8', 5000000),
            aptoideItem('Ghost Runner Game', 'com.ghost.runner', 2000000),
        ])],
        ['apkpure.com/search', async () => ({ status: 200, data: '<html><body>no results</body></html>' })],
    ]);
    const r = await apkSources.resolveApk('ghostlock', { httpGet: get });
    assert.ok(r, 'resolver ফলাফল দেয়');
    assert.equal(r.source, 'ambiguous');
    assert.equal(r.ambiguous, true);
    assert.equal(r.candidates.length, 2, 'top-3 (এখানে ২টি প্রার্থী)');
    assert.equal(r.candidates[0].package, 'com.caniwow.RunRunRunCCMGhoseV8');
    assert.ok(r.candidates.every((c) => typeof c.score === 'number'), 'প্রার্থীদের স্কোর আছে');
});

test('U13/resolve: curated কোয়েরি — free fire → no-file (U16 A1.4: curated-link বাতিল)', async () => {
    // v8.0 U16 A1.4 — Prime-এর নিয়ম: `.apk` ফাইলই দেয়, লিংক নয়।
    // কোনো সোর্স থেকে ফাইল না মিললে { source:'no-file', tried } —
    // লিংক-কার্ড আর নয়।
    downloadCenter.resetDownloadCenterForTests();
    const get = routedHttpGet([
        ['prime-web.netlify.app', MANIFEST_404],
        ['aptoide', async () => EMPTY_APTOIDE],
        ['apkpure', async () => http403()],
        ['f-droid.org', async () => ({ status: 404, data: { error: 'NOT_FOUND' } })],
    ]);
    const r = await apkSources.resolveApk('free fire', { httpGet: get });
    assert.equal(r.package, 'com.dts.freefireth');
    assert.equal(r.source, 'no-file', 'curated-link আর ফেরত যাবে না');
    assert.deepEqual(r.tried, ['Aptoide', 'APKPure', 'F-Droid']);
    assert.equal(r.url, null);
});

// --- GitHub (mocked, ভুয়া টোকেন) --------------------------------------------

function githubSearchPayload(items) {
    return { status: 200, data: { total_count: items.length, items } };
}
function ghRepo(fullName, stars, description, branch = 'main') {
    return {
        full_name: fullName,
        stargazers_count: stars,
        description,
        default_branch: branch,
        html_url: `https://github.com/${fullName}`,
        updated_at: '2026-11-01T00:00:00Z',
    };
}

test('U13/gh: সার্চে Authorization Bearer হেডার যায়; তারকা-বেশি ডেকয় নয়, নাম-মিল জেতে', async () => {
    setToken(FAKE_TOKEN);
    const seenHeaders = [];
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async (url, opts) => {
            seenHeaders.push(opts && opts.headers);
            return githubSearchPayload([
                ghRepo('someguy/ghost-runner-game', 5000, 'A ghost game'),
                ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
            ]);
        }],
    ]);
    const r = await githubApk.searchGithubRepos('ghostlock', { httpGet: get });
    assert.equal(r.missingToken, undefined);
    assert.equal(r.best.fullName, 'ghostlock/ghost-lock', 'নাম-মিল জেতে, তারকা নয়');
    assert.equal(r.confident, true);
    assert.equal(seenHeaders[0].Authorization, `Bearer ${FAKE_TOKEN}`, 'Bearer হেডারে টোকেন যায়');
    assert.ok(!JSON.stringify(seenHeaders[0]).includes('github_pat_'), 'আসল PAT কখনো টেস্টে আসে না');
});

test('U13/gh: রিলিজ-APK থাকলে url + version + stars; না থাকলে রেপো-কার্ড', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
        ])],
        ['api.github.com/repos/ghostlock/ghost-lock/releases/latest', async () => ({
            status: 200,
            data: {
                tag_name: 'v2.1.0',
                assets: [{ name: 'ghost-lock-2.1.0.apk', size: 1234567, browser_download_url: 'https://github.com/ghostlock/ghost-lock/releases/download/v2.1.0/ghost-lock-2.1.0.apk' }],
            },
        })],
    ]);
    const r = await githubApk.resolveGithubApk('ghostlock', { httpGet: get });
    assert.equal(r.source, 'github');
    assert.equal(r.url, 'https://github.com/ghostlock/ghost-lock/releases/download/v2.1.0/ghost-lock-2.1.0.apk');
    assert.equal(r.version, '2.1.0');
    assert.equal(r.stars, 120);
    assert.equal(r.developer, 'ghostlock');

    const getNoRelease = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
        ])],
        ['api.github.com/repos/ghostlock/ghost-lock/releases/latest', async () => ({ status: 404, data: { message: 'Not Found' } })],
    ]);
    const card = await githubApk.resolveGithubApk('ghostlock', { httpGet: getNoRelease });
    assert.equal(card.source, 'github');
    assert.equal(card.url, null, 'রিলিজ নেই — রেপো-কার্ড');
    assert.equal(card.pageUrl, 'https://github.com/ghostlock/ghost-lock');
    assert.equal(card.kind, 'REPO');
});

test('U13/gh: টোকেন না থাকলে missingToken — ক্র্যাশ নয়, বার্তা-পথ', async () => {
    setToken(undefined);
    let called = false;
    const get = async () => { called = true; return { status: 200, data: { items: [] } }; };
    const r = await githubApk.resolveGithubApk('ghostlock', { httpGet: get });
    assert.equal(r.missingToken, true);
    assert.equal(called, false, 'টোকেন ছাড়া GitHub-এ কলই যায় না');
    assert.ok(!JSON.stringify(r).includes(FAKE_TOKEN), 'ফলাফলে টোকেন নেই');
});

test('U13/gh: codeload URL — owner/repo/branch থেকে zip', () => {
    assert.equal(
        githubApk.sourceZipUrl('ghostlock', 'ghost-lock', 'main'),
        'https://codeload.github.com/ghostlock/ghost-lock/zip/refs/heads/main',
    );
});

test('U13/gh: টোকেন কখনো লগে আসে না', async () => {
    setToken(FAKE_TOKEN);
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    try {
        const get = routedHttpGet([
            ['api.github.com/search/repositories', async () => githubSearchPayload([
                ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
            ])],
            ['api.github.com/repos/ghostlock/ghost-lock/releases/latest', async () => ({ status: 404, data: {} })],
        ]);
        await githubApk.resolveGithubApk('ghostlock', { httpGet: get });
    } finally {
        console.log = origLog;
    }
    assert.ok(!lines.some((l) => l.includes(FAKE_TOKEN)), 'কোনো লগ-লাইনে টোকেন নেই: ' + lines.join(' | '));
});

// --- command-level (.apk / .apk get / .sgit) ---------------------------------

const sent = [];
const engineState = { preflightSize: 52428800 };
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
            acceptRanges: '',
        }),
        downloadApk: async ({ onProgress } = {}) => {
            if (typeof onProgress === 'function') {
                const total = engineState.preflightSize || 52428800;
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
function loadCmd(cmdPath) {
    delete require.cache[cmdPath];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: {} };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngine() };
    return require(cmdPath);
}
function resetAll() {
    sent.length = 0;
    engineState.preflightSize = 52428800;
    downloadCenter.resetDownloadCenterForTests();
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
function sentTexts() {
    return sent.filter((s) => typeof s.content.text === 'string').map((s) => s.content.text);
}
function sentCaptions() {
    return sent.filter((s) => s.content.document).map((s) => s.content.caption || '');
}

test('U13/cmd: `.apk get ghostlock` — GitHub-মাত্র: Aptoide/APKPure-এ কল যায় না, কার্ডে সোর্স+আপলোডার', async () => {
    resetAll();
    setToken(FAKE_TOKEN);
    const urls = [];
    const apkCmd = loadCmd(APK_PATH);
    mockAxiosGet(async (url, opts) => {
        urls.push(String(url));
        if (String(url).includes('api.github.com/search/repositories')) {
            return githubSearchPayload([
                ghRepo('someguy/ghost-runner-game', 5000, 'A ghost game'),
                ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
            ]);
        }
        if (String(url).includes('api.github.com/repos/ghostlock/ghost-lock/releases/latest')) {
            return {
                status: 200,
                data: {
                    tag_name: 'v2.1.0',
                    assets: [{ name: 'ghost-lock-2.1.0.apk', size: 1234567, browser_download_url: 'https://github.com/ghostlock/ghost-lock/releases/download/v2.1.0/ghost-lock-2.1.0.apk' }],
                },
            };
        }
        throw new Error('unexpected url in mock: ' + url);
    });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk get ghostlock'), 'get ghostlock');
    } finally { restoreAxios(); }
    assert.ok(!urls.some((u) => u.includes('aptoide') || u.includes('apkpure')), '.apk get স্টোরে যায় না: ' + urls.join(', '));
    assert.ok(urls.some((u) => u.includes('api.github.com')), 'GitHub-এ কল গেছে');
    assert.equal(sent.filter((s) => s.content.document).length, 1, 'document পাঠানো হয়েছে');
    const caption = sentCaptions()[0] || '';
    assert.ok(caption.includes('▸ সোর্স: GitHub • ghostlock/ghost-lock'), 'কার্ডে সোর্স: ' + caption);
    assert.ok(caption.includes('▸ আপলোডার: ghostlock'), 'কার্ডে আপলোডার: ' + caption);
    assert.ok(caption.includes('120 স্টার'), 'কার্ডে স্টার: ' + caption);
});

test('U13/cmd: `.apk ghostlock` — স্টোর-মাত্র: GitHub-এ কল যায় না; শুধু ডেকয় থাকলে জিজ্ঞেস-কার্ড, document নয়', async () => {
    resetAll();
    const urls = [];
    const apkCmd = loadCmd(APK_PATH);
    mockAxiosGet(async (url) => {
        urls.push(String(url));
        if (String(url).includes('prime-web.netlify.app')) return MANIFEST_404();
        if (String(url).includes('aptoide')) {
            return aptoideList([
                aptoideItem('3D Space Ghost Blocks Skins Running Run Adventure Maps', 'com.caniwow.RunRunRunCCMGhoseV8', 5000000),
            ]);
        }
        if (String(url).includes('apkpure.com/search')) return { status: 200, data: '<html><body>no results</body></html>' };
        throw new Error('unexpected url in mock: ' + url);
    });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk ghostlock'), 'ghostlock');
    } finally { restoreAxios(); }
    assert.ok(!urls.some((u) => u.includes('api.github.com')), '.apk GitHub-এ যায় না: ' + urls.join(', '));
    assert.equal(sent.filter((s) => s.content.document).length, 0, 'ডেকয় document হিসেবে যায় না');
    const texts = sentTexts().join('\n');
    assert.ok(/ঠিক কোন অ্যাপটা চাও/.test(texts), 'জিজ্ঞেস-কার্ড আসে');
    assert.ok(texts.includes('3D Space Ghost Blocks'), 'top-3-তে ডেকয়ের নাম আছে');
});

test('U13/cmd: `.apk get` টোকেন ছাড়া — স্পষ্ট বার্তা, document নয়', async () => {
    resetAll();
    setToken(undefined);
    const apkCmd = loadCmd(APK_PATH);
    mockAxiosGet(async () => { throw new Error('must not be called without token'); });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk get ghostlock'), 'get ghostlock');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0);
    const texts = sentTexts().join('\n');
    assert.ok(texts.includes('GITHUB_APK_TOKEN'), 'টোকেন-বার্তা আসে: ' + texts);
    assert.ok(!texts.includes(FAKE_TOKEN), 'বার্তায় টোকেনের মান নেই');
});

test('U13/cmd: `.sgit ghostlock` — codeload zip document হিসেবে যায়', async () => {
    resetAll();
    setToken(FAKE_TOKEN);
    const urls = [];
    const sgitCmd = loadCmd(SGIT_PATH);
    mockAxiosGet(async (url, opts) => {
        urls.push(String(url));
        if (String(url).includes('api.github.com/search/repositories')) {
            return githubSearchPayload([
                ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android', 'main'),
            ]);
        }
        throw new Error('unexpected url in mock: ' + url);
    });
    try {
        await sgitCmd(makeSock(), CHAT, fakeMsg('.sgit ghostlock'), 'ghostlock');
    } finally { restoreAxios(); }
    // preflight HEAD codeload-এ যায় — stubbed apkEngine-এর preflightHead
    // আসল URL দেখে না, তাই urls-এ codeload নেই; document-ই প্রমাণ।
    const docs = sent.filter((s) => s.content.document);
    assert.equal(docs.length, 1, 'zip document পাঠানো হয়েছে');
    assert.equal(docs[0].content.mimetype, 'application/zip');
    assert.equal(docs[0].content.fileName, 'ghost-lock-main.zip');
    assert.ok((docs[0].content.caption || '').includes('ghostlock/ghost-lock'), 'ক্যাপশনে রেপো-নাম');
    assert.ok(urls.some((u) => u.includes('api.github.com/search/repositories')), 'GitHub সার্চ হয়েছে');
});

test('U13/cmd: `.sg ghostlock` — alias-পথে একই codeload zip document যায় (অডিও নয়)', async () => {
    resetAll();
    setToken(FAKE_TOKEN);
    const main = require('../main');
    const norm = main.normalizeIncomingCommand('.sg ghostlock');
    assert.equal(norm.base, '.sgit', '.sg → .sgit রেজলভ হয়নি: ' + JSON.stringify(norm));
    assert.equal(norm.args, 'ghostlock');
    const urls = [];
    const sgitCmd = loadCmd(SGIT_PATH);
    mockAxiosGet(async (url, opts) => {
        urls.push(String(url));
        if (String(url).includes('api.github.com/search/repositories')) {
            return githubSearchPayload([
                ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android', 'main'),
            ]);
        }
        throw new Error('unexpected url in mock: ' + url);
    });
    try {
        await sgitCmd(makeSock(), CHAT, fakeMsg('.sg ghostlock'), norm.args);
    } finally { restoreAxios(); }
    const docs = sent.filter((s) => s.content.document);
    assert.equal(docs.length, 1, 'zip document পাঠানো হয়েছে');
    assert.equal(docs[0].content.mimetype, 'application/zip');
    assert.equal(docs[0].content.fileName, 'ghost-lock-main.zip');
    assert.ok((docs[0].content.caption || '').includes('ghostlock/ghost-lock'), 'ক্যাপশনে রেপো-নাম');
    assert.ok(urls.some((u) => u.includes('api.github.com/search/repositories')), 'GitHub সার্চ হয়েছে');
    assert.ok(!urls.some((u) => u.includes('aptoide') || u.includes('apkpure')), '.sg স্টোরে যায় না');
});

test('U13/cmd: `.sgit` টোকেন ছাড়া — স্পষ্ট বার্তা, document নয়', async () => {
    resetAll();
    setToken(undefined);
    const sgitCmd = loadCmd(SGIT_PATH);
    mockAxiosGet(async () => { throw new Error('must not be called without token'); });
    try {
        await sgitCmd(makeSock(), CHAT, fakeMsg('.sgit ghostlock'), 'ghostlock');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0);
    assert.ok(sentTexts().join('\n').includes('GITHUB_APK_TOKEN'), 'টোকেন-বার্তা আসে');
});

// --- routing / registry pins -------------------------------------------------
// U13-amend: `.sg` এখন `.sgit`-এর সংক্ষিপ্ত alias — `.play`-এর নয়।

test('U13/route: `.sg` → `.sgit` (normalizer); `.play` আর `.sg` পায় না', () => {
    const main = require('../main');
    const sg = main.normalizeIncomingCommand('.sg ghostlock');
    assert.equal(sg.base, '.sgit', '.sg → .sgit হওয়া উচিত: ' + JSON.stringify(sg));
    assert.equal(sg.args, 'ghostlock');
    assert.equal(main.normalizeIncomingCommand('.sg').base, '.sgit', 'আর্গুমেন্ট ছাড়া .sg-ও .sgit');
    assert.equal(main.normalizeIncomingCommand('.sgit ghostlock').base, '.sgit');
    assert.equal(main.normalizeIncomingCommand('.source git ghostlock').base, '.sgit');
    assert.equal(main.normalizeIncomingCommand('.play paisa').base, '.play');
    assert.equal(main.normalizeIncomingCommand('.pl paisa').base, '.play');
});

test('U13/route: `.source git` normalizer main.js-এ আছে; `.sg` এখন .sgit-এর', () => {
    assert.ok(MAIN_SRC.includes('.source\\s+git'), 'normalizer নেই');
    assert.ok(MAIN_SRC.includes("'.sgit$1'"), '.sgit টার্গেট নেই');
    assert.ok(MAIN_SRC.includes("'.sg': '.sgit'"), '.sg এখন .sgit-এর alias থাকা উচিত');
    assert.ok(!MAIN_SRC.includes("'.sg': '.play'"), '.sg আর .play-এর alias থাকা যাবে না');
});

test('U13/route: registry-তে sgit আছে (311 এন্ট্রি — 301 + AINCRAD APEX 10)', () => {
    const { scanCommands } = require('../lib/mayaCommandRegistry');
    const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
    const list = registry.list();
    assert.equal(list.length, 311, `registry 311 হওয়া উচিত, পাওয়া গেছে ${list.length}`);
    const sgit = list.find((e) => String(e.name || '').replace(/^\./, '') === 'sgit');
    assert.ok(sgit, 'sgit registry-তে নেই');
    assert.equal(sgit.category, 'media');
    assert.equal(sgit.descBengali, 'GitHub থেকে অ্যাপের সোর্স কোড নামাও');
    // U13-amend: `.sg` এখন sgit-এর alias; play-এর alias-তালিকায় আর নেই।
    assert.ok((sgit.aliases || []).includes('.sg'), 'sgit-এর alias-এ .sg থাকা উচিত');
    const play = list.find((e) => String(e.name || '').replace(/^\./, '') === 'play');
    assert.ok(play, 'play registry-তে নেই');
    assert.ok(!(play.aliases || []).includes('.sg'), 'play-এর alias-এ .sg থাকা যাবে না');
    assert.deepEqual((play.aliases || []).slice().sort(), ['.pl', '.ytmp3']);
});

test('U13/route: buildApkCard-এ সোর্স+আপলোডার লাইন; না দিলে লাইন আসে না', () => {
    const { buildApkCard } = require('../lib/ui/mediaCardBuilder');
    const withFields = buildApkCard({ name: 'Ghost Lock', source: 'GitHub • ghostlock/ghost-lock', uploader: 'ghostlock' });
    assert.ok(withFields.includes('▸ সোর্স: GitHub • ghostlock/ghost-lock'), 'সোর্স লাইন নেই');
    assert.ok(withFields.includes('▸ আপলোডার: ghostlock'), 'আপলোডার লাইন নেই');
    const plain = buildApkCard({ name: 'Ghost Lock' });
    assert.ok(!plain.includes('সোর্স:'), 'ফিল্ড না দিলে সোর্স লাইন আসা যাবে না');
    assert.ok(!plain.includes('আপলোডার:'), 'ফিল্ড না দিলে আপলোডার লাইন আসা যাবে না');
});
