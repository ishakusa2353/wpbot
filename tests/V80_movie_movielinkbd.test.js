'use strict';
/**
 * v8.0 `.movie` — movielinkbd ডাউনলোড ইউনিট।
 *
 * প্রমাণিত লুপহোল (deep trace 2026-12-03 19:44–19:50, লাইভ re-verify
 * 20:15–20:16, ডোমেইন তখন akrgcn): movie page-এর data-dl/data-ds/data-dr
 * অ্যাঙ্কর → LCG-XOR ডিকোড → /file/<টোকেন> → One Click/FSL → R2
 * presigned URL + TURBO fnckcdn মিরর। GP কখনো ফলো করা হয় না।
 *
 * এই ফাইলের সব ফিক্সচার হাতে-লেখা (সিনথেটিক টোকেন/URL) — লাইভ ফেচ
 * নেই, কোনো আসল টোকেন/presigned URL নেই। ডিকোডের সঠিকতা প্রমাণের
 * জন্য টেস্ট-সাইড এনকোডার দিয়ে টোকেন বানিয়ে ডিকোড করা হয়।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Readable } = require('node:stream');

const movieLink = require('../lib/media/movieLink');
const mediaTimeout = require('../lib/mediaTimeout');
const main = require('../main');
const { isDownloaderCommand } = require('../lib/typoSuggest');
const { scanCommands } = require('../lib/mayaCommandRegistry');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

// ── test-side encoder (পেজের ডিকোডারের উল্টো — একই LCG-XOR) ───────────────
function encodeToken(plain, seedHex, rounds) {
    let x = (parseInt(seedHex, 16) >>> 0) || 0;
    for (let i = 0; i < rounds; i++) x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const bytes = Buffer.from(plain, 'latin1');
    const out = Buffer.alloc(bytes.length);
    for (let j = 0; j < bytes.length; j++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        out[j] = bytes[j] ^ ((x >>> 16) & 255);
    }
    return out.toString('base64');
}

const TOKEN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
function fakeToken(seed) {
    let s = 'B';
    for (let i = 0; i < 106; i++) s += TOKEN_CHARS[(seed + i * 7) % TOKEN_CHARS.length];
    return s;
}

const T1_480 = `/file/${fakeToken(11)}`;
const T1_720 = `/file/${fakeToken(23)}`;
const T1_1080 = `/file/${fakeToken(37)}`;
const T2_OC = `/file/${fakeToken(51)}`;
const T2_FSL = `/file/${fakeToken(67)}`;
const T2_GP1 = `/file/${fakeToken(83)}`;
const T2_GP2 = `/file/${fakeToken(97)}`;
const T2_TG = `/file/${fakeToken(113)}`;

function anchorFor(plain, seedHex, label) {
    return `<a class="mlbd-live-server-btn" data-dl="${encodeToken(plain, seedHex, 300)}" data-ds="${seedHex}" data-dr="300"><b class="btn-text"><i class="fas fa-cloud-download-alt"></i> ${label} <i class="fas fa-angle-right"></i></b></a>`;
}

const MOVIE_PAGE_HTML = `<!doctype html><html><head><title>Rusty Blade (2022) Hindi ORG - MovieLinkBD.com</title></head><body>
<h1>Rusty Blade (2022)</h1>
${anchorFor(T1_480, 'a1b2c3d4', 'Download [480p • 286 MB]')}
${anchorFor(T1_720, 'deadbeef', 'Download [720p • 785 MB]')}
${anchorFor(T1_1080, '01234567', 'Download [1080p • 1.8 GB]')}
</body></html>`;

const FILE_PAGE_HTML = `<!doctype html><html><head><title>MovieLinkBD.com - Rusty.Blade.2022.480p.Dual[Hindi-Chinese].AAC.WEB-DL.h264.ESub.mkv</title></head><body>
<a href="${T2_OC}">One Click Download সরাসরি · হা</a>
<a href="${T2_FSL}">FSL — Fastest Download সবচেয়ে</a>
<a href="${T2_GP1}">GP High-Speed Server Google সা</a>
<a href="${T2_GP2}">GP High-Speed Server Google সা</a>
<a href="${T2_TG}">Telegram Download সরাসরি টেলিগ</a>
</body></html>`;

const DOWNLOAD_PAGE_HTML = `<!doctype html><html><body>
<a href="https://abc123.r2.cloudflarestorage.com/movielinkbd/media/ch92pEw4/main?X-Amz-Algorithm=AWS4-HMAC-SHA256&amp;X-Amz-Credential=test%2F20261203%2Fus-east-1%2Fs3%2Faws4_request&amp;X-Amz-Expires=172800&amp;X-Amz-Signature=deadbeef">Download [Fast Cloud] BEST</a>
<a href="https://cdn.fnckcdn.com/movielinkbd/media/ch92pEw4/main?token=abc&amp;x=1">TURBO</a>
</body></html>`;

const MANIFEST = { ready: 1, schema: '77.90.62', v: '20261203141628-ebd009ec', count: 17316, shards: 1296 };
const SHARD_RU = [
    ['Rusty Blade (2022) Hindi ORG', 'rusty-blade-2022', 'poster1.jpg', 'movie', 2022, 0],
    ['Rustom (2016)', 'rustom-2016', 'poster2.jpg', 'movie', 2016, 0],
    ['Rudra: The Edge of Darkness', 'rudra-the-edge-of-darkness-2022', 'poster3.jpg', 'movie', 2022, 0],
];

// ── stub httpGet: URL → fixture (লাইভ ফেচ নয়) ─────────────────────────────
function makeStubHttpGet({ downloadPage = DOWNLOAD_PAGE_HTML } = {}) {
    const seen = [];
    const routes = new Map([
        ['https://fbhnxc.movielinkbd.de', { data: '<html>home</html>', responseUrl: 'https://akrgcn.movielinkbd.de/' }],
        ['https://akrgcn.movielinkbd.de/search-suggest/manifest?r=', { data: MANIFEST, responseUrl: 'https://akrgcn.movielinkbd.de/search-suggest/manifest?r=x' }],
        ['https://akrgcn.movielinkbd.de/search-suggest/20261203141628-ebd009ec/ru', { data: SHARD_RU, responseUrl: 'https://akrgcn.movielinkbd.de/search-suggest/20261203141628-ebd009ec/ru' }],
        // 'bl' shard: Rusty Blade is NOT here (live probe 20:20) — the
        // union must still find it via 'ru', and an empty shard is fine.
        ['https://akrgcn.movielinkbd.de/search-suggest/20261203141628-ebd009ec/bl', { data: [], responseUrl: 'https://akrgcn.movielinkbd.de/search-suggest/20261203141628-ebd009ec/bl' }],
        ['https://akrgcn.movielinkbd.de/movie/rusty-blade-2022', { data: MOVIE_PAGE_HTML, responseUrl: 'https://akrgcn.movielinkbd.de/movie/mKs_freshid1234567890abcdef' }],
        [`https://akrgcn.movielinkbd.de${T1_480}`, { data: FILE_PAGE_HTML, responseUrl: `https://akrgcn.movielinkbd.de${T1_480}` }],
        [`https://akrgcn.movielinkbd.de${T2_OC}`, { data: downloadPage, responseUrl: `https://akrgcn.movielinkbd.de${T2_OC}` }],
        [`https://akrgcn.movielinkbd.de${T2_FSL}`, { data: downloadPage, responseUrl: `https://akrgcn.movielinkbd.de${T2_FSL}` }],
    ]);
    const get = async (url, _opts) => {
        seen.push(url);
        for (const [prefix, val] of routes) {
            if (url === prefix || (prefix.endsWith('?r=') && url.startsWith(prefix))) {
                return { status: 200, data: val.data, config: { url }, request: { res: { responseUrl: val.responseUrl } } };
            }
        }
        // Any other /file/ token page (other qualities) → the file page.
        if (/^https:\/\/akrgcn\.movielinkbd\.de\/file\/[A-Za-z0-9_-]+$/.test(url)) {
            return { status: 200, data: FILE_PAGE_HTML, config: { url }, request: { res: { responseUrl: url } } };
        }
        throw new Error(`stub: unexpected URL ${url}`);
    };
    get.seen = seen;
    return get;
}

// ─────────────────────────────────────────────────────────────────────
// decode
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/D1: LCG-XOR decode — round-trip (এনকোড → ডিকোড = /file/ টোকেন)', () => {
    const plain = `/file/${fakeToken(5)}`;
    const dl = encodeToken(plain, 'cafebabe', 300);
    const out = movieLink.decodeFileToken(dl, 'cafebabe', 300);
    assert.equal(out, plain, 'ডিকোড করা প্লেইনটেক্সট মেলেনি');
    assert.ok(/^\/file\/[A-Za-z0-9_-]{107}$/.test(out), 'টোকেনের আকৃতি ভুল');
});

test('MOVIE/D2: ভুল seed → আবর্জনা, টোকেনের আকৃতি মেলে না (seed-ই চাবি)', () => {
    const plain = `/file/${fakeToken(5)}`;
    const dl = encodeToken(plain, 'cafebabe', 300);
    const out = movieLink.decodeFileToken(dl, 'deadbeef', 300);
    assert.notEqual(out, plain, 'ভুল seed-এও ডিকোড হলে ডিকোডার ভুল');
    assert.ok(!/^\/file\/[A-Za-z0-9_-]{107}$/.test(out), 'ভুল seed-এর আউটপুট টোকেন-আকৃতি পাওয়া যাবে না');
});

test('MOVIE/D3: parseMoviePage — nested-tag লেবেল থেকে ৩ কোয়ালিটি (লাইভ আকৃতি)', () => {
    const { title, qualities } = movieLink.parseMoviePage(MOVIE_PAGE_HTML);
    assert.equal(title, 'Rusty Blade (2022) Hindi ORG');
    assert.equal(qualities.length, 3, '৩টি কোয়ালিটি পাওয়া উচিত');
    assert.deepEqual(qualities.map((q) => q.quality), ['480p', '720p', '1080p']);
    assert.deepEqual(qualities.map((q) => q.sizeLabel), ['286 MB', '785 MB', '1.8 GB']);
    assert.deepEqual(qualities.map((q) => q.sizeBytes), [286000000, 785000000, 1800000000]);
    assert.ok(qualities.every((q) => /^\/file\/[A-Za-z0-9_-]{107}$/.test(q.filePath)), 'প্রতিটি filePath টোকেন-আকৃতি');
    assert.equal(qualities[0].filePath, T1_480);
});

test('MOVIE/D4: parseMoviePage — ভুল seed-এর অ্যাঙ্কর বাদ যায়, ভালোটা থাকে', () => {
    const bad = anchorFor('/file/BAD', '11111111', 'Download [480p • 286 MB]');
    const html = MOVIE_PAGE_HTML.replace(/<a class="mlbd-live-server-btn" data-dl="[^"]+" data-ds="a1b2c3d4"[^>]*>[\s\S]*?<\/a>/, bad);
    const { qualities } = movieLink.parseMoviePage(html);
    assert.equal(qualities.length, 2, 'খারাপ অ্যাঙ্কর বাদ গিয়ে ২টি থাকা উচিত');
    assert.deepEqual(qualities.map((q) => q.quality), ['720p', '1080p']);
});

// ─────────────────────────────────────────────────────────────────────
// file page + download page
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/F1: parseFilePage — সার্ভার শ্রেণিবিন্যাস (One Click/FSL/GP×2/Telegram)', () => {
    const { title, servers } = movieLink.parseFilePage(FILE_PAGE_HTML);
    assert.ok(title.includes('Rusty.Blade.2022.480p'), 'টাইটেল থেকে ফাইল-নাম');
    assert.equal(servers.oneClick, T2_OC);
    assert.equal(servers.fsl, T2_FSL);
    assert.deepEqual(servers.gp, [T2_GP1, T2_GP2]);
    assert.equal(servers.telegram, T2_TG);
});

test('MOVIE/F2: parseDownloadPage — &amp; আনএসকেপ হয় (না হলে R2 400 দেয়)', () => {
    const { r2Url, turboUrl } = movieLink.parseDownloadPage(DOWNLOAD_PAGE_HTML);
    assert.ok(r2Url.includes('.r2.cloudflarestorage.com'), 'R2 host');
    assert.ok(!r2Url.includes('&amp;'), 'এসকেপড &amp; থাকা যাবে না');
    assert.ok(r2Url.includes('&X-Amz-Credential='), 'presigned প্যারামিটার অক্ষত');
    assert.ok(r2Url.includes('X-Amz-Expires=172800'), '48h expiry প্যারামিটার');
    assert.ok(turboUrl.includes('cdn.fnckcdn.com'), 'TURBO মিরর');
    assert.ok(!turboUrl.includes('&amp;'), 'TURBO-তেও &amp; থাকা যাবে না');
});

test('MOVIE/F3: unescapeHref — সব নামযুক্ত এনটিটি + সংখ্যা-এনটিটি', () => {
    assert.equal(movieLink.unescapeHref('a&amp;b&lt;c&gt;d&quot;e&#39;f'), "a&b<c>d\"e'f");
    assert.equal(movieLink.unescapeHref('x&#38;y'), 'x&y');
});

// ─────────────────────────────────────────────────────────────────────
// search + full chain (stubbed)
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/S1: searchMovies — shard key = প্রথম + শেষ শব্দ (union); সব শব্দ মিলতে হবে', async () => {
    const httpGet = makeStubHttpGet();
    const hits = await movieLink.searchMovies('rusty blade', { httpGet });
    assert.equal(hits.length, 1, 'rusty blade → শুধু Rusty Blade');
    assert.equal(hits[0].slug, 'rusty-blade-2022');
    assert.equal(hits[0].title, 'Rusty Blade (2022) Hindi ORG');
    assert.equal(hits[0].year, '2022');
    assert.ok(httpGet.seen.some((u) => u.includes('/search-suggest/20261203141628-ebd009ec/ru')), 'shard ru ফেচ হয়');
    assert.ok(httpGet.seen.some((u) => u.includes('/search-suggest/20261203141628-ebd009ec/bl')), 'shard bl-ও ফেচ হয় (union)');
    assert.ok(httpGet.seen.some((u) => u.includes('/search-suggest/manifest?r=')), 'manifest আগে');
});

test('MOVIE/S2: searchMovies — এক শব্দে একাধিক মিল, shard-ক্রম ধরে রাখে', async () => {
    const httpGet = makeStubHttpGet();
    const hits = await movieLink.searchMovies('ru', { httpGet });
    assert.equal(hits.length, 3, 'ru → ৩টি');
    assert.deepEqual(hits.map((h) => h.slug), ['rusty-blade-2022', 'rustom-2016', 'rudra-the-edge-of-darkness-2022']);
});

test('MOVIE/C1: resolveMovieFile — পুরো চেইন (পেজ → /file/ → One Click → R2+TURBO)', async () => {
    const httpGet = makeStubHttpGet();
    const stages = [];
    const out = await movieLink.resolveMovieFile('rusty-blade-2022', '480p', { httpGet, onStage: (s) => stages.push(s) });
    assert.equal(out.code, undefined, 'সফল রেজোলভে code থাকবে না');
    assert.equal(out.title, 'Rusty Blade (2022) Hindi ORG');
    assert.equal(out.quality, '480p');
    assert.equal(out.sizeLabel, '286 MB');
    assert.equal(out.sizeBytes, 286000000);
    assert.ok(out.r2Url.includes('.r2.cloudflarestorage.com'), 'R2 URL');
    assert.ok(out.turboUrl.includes('cdn.fnckcdn.com'), 'TURBO URL');
    assert.ok(out.fileName.includes('Rusty.Blade.2022.480p'), 'ফাইল-নাম পেজ-টাইটেল থেকে');
    assert.ok(out.fileName.endsWith('.mkv'), '.mkv এক্সটেনশন');
    assert.deepEqual(stages, ['page', 'link'], 'onStage page → link');
    assert.ok(!httpGet.seen.some((u) => u.includes(T2_GP1.slice(6)) || u.includes(T2_GP2.slice(6))), 'GP href কখনো ফেচ করা হয়নি');
});

test('MOVIE/C2: resolveMovieFile — GP-শুধু ডাউনলোড পেজ → NO_FILE_URL (GP বাদ, নথিভুক্ত)', async () => {
    const httpGet = makeStubHttpGet({ downloadPage: '<html><body>no links here</body></html>' });
    const out = await movieLink.resolveMovieFile('rusty-blade-2022', '480p', { httpGet });
    assert.equal(out.code, 'NO_FILE_URL');
    assert.equal(out.quality, '480p');
});

test('MOVIE/C3: resolveMovieFile — অজানা কোয়ালিটি → NEED_QUALITY + তালিকা', async () => {
    const httpGet = makeStubHttpGet();
    const out = await movieLink.resolveMovieFile('rusty-blade-2022', '4k', { httpGet });
    assert.equal(out.code, 'NEED_QUALITY');
    assert.deepEqual(out.qualities.map((q) => q.quality), ['480p', '720p', '1080p']);
});

test('MOVIE/C4: resolveMovieFile — 1080p লেবেল (1.8 GB decimal) confirm-strong; MiB-সীমানা (1800 MiB) এখন link-only (A5 decimal-নিয়ম)', async () => {
    const httpGet = makeStubHttpGet();
    const out = await movieLink.resolveMovieFile('rusty-blade-2022', '1080p', { httpGet });
    assert.equal(out.quality, '1080p');
    assert.equal(out.sizeBytes, 1800000000);
    // A5-র tier-টেবিল decimal (HARD_MAX 1,800,000,000 B) — tierFor এখন
    // sizeGate-র named tier দেয় ('unknown' | 'auto' | 'confirm' |
    // 'confirm-strong' | 'link-only'); পুরনো numeric 2/3 আর নেই।
    // লেবেল 1.8 GB decimal ঠিক সীমানায় → confirm-strong; MiB-সীমানা
    // (1800×1024×1024 = 1,887,436,800) decimal-সীমানার উপরে → link-only।
    assert.equal(movieLink.tierFor(out.sizeBytes), 'confirm-strong', 'লেবেল-আকার confirm-strong');
    assert.equal(movieLink.tierFor(1800 * 1024 * 1024 + 1), 'link-only', 'MiB সীমানা+1 = link-only');
    assert.equal(movieLink.tierFor(1800 * 1024 * 1024), 'link-only', 'MiB সীমানা ঠিক = link-only');
});

// ─────────────────────────────────────────────────────────────────────
// streaming download (stubbed stream, ছোট ফাইল — ভিডিও ডাউনলোড নয়)
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/DL1: downloadMovieFile — স্ট্রিম লিখে, সাইজ মেলে, cleanup মোছে', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-dl1-'));
    const payload = Buffer.alloc(100 * 1024, 0xab);
    const httpGet = async () => ({
        status: 200,
        headers: { 'content-type': 'video/x-matroska' },
        data: Readable.from([payload]),
    });
    const out = await movieLink.downloadMovieFile('https://example.invalid/fake.mkv', {
        fileName: 'test-480p.mkv', sizeBytes: payload.length, httpGet, dir,
    });
    assert.equal(out.sizeBytes, payload.length);
    assert.equal(fs.statSync(out.diskPath).size, payload.length);
    assert.equal(fs.readFileSync(out.diskPath)[0], 0xab);
    out.cleanupFile();
    assert.ok(!fs.existsSync(out.diskPath), 'cleanup ফাইল মোছে');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('MOVIE/DL2: downloadMovieFile — HTML কনটেন্ট-টাইপ → NOT_A_FILE, আংশিক মোছে', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-dl2-'));
    const httpGet = async () => ({
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        data: Readable.from([Buffer.from('<html>error</html>')]),
    });
    await assert.rejects(
        () => movieLink.downloadMovieFile('https://example.invalid/fake.mkv', { fileName: 'x.mkv', httpGet, dir }),
        (e) => e.code === 'NOT_A_FILE',
    );
    assert.equal(fs.readdirSync(dir).length, 0, 'আংশিক ফাইল থাকবে না');
    fs.rmSync(dir, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────
// progress text (pure)
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/P1: buildMovieProgressText — ১২-ঘর বার + ধাপের শব্দ + বর্তমান ধাপ বোল্ড', () => {
    const { buildMovieProgressText } = require('../commands/movie');
    const text = buildMovieProgressText({
        title: 'Rusty Blade', quality: '480p', stage: 'download',
        pct: 50, received: 143000000, total: 286000000, speedBps: 2000000, etaSec: 71, elapsedSec: 30,
    });
    assert.ok(text.includes('▰▰▰▰▰▰▱▱▱▱▱▱'), '৫০% = ৬ ভরা + ৬ খালি ঘর');
    assert.ok(text.includes('50%'), 'শতাংশ');
    assert.ok(text.includes('*⬇ ডাউনলোড*'), 'বর্তমান ধাপ বোল্ড');
    assert.ok(text.includes('🔍 খোঁজা') && text.includes('📄 পেজ') && text.includes('🔗 লিংক') && text.includes('📤 পাঠানো'), '৫ ধাপই আছে');
    assert.ok(text.includes('143.0 MB / 286.0 MB'), 'আসল MB লাইন');
    assert.ok(text.includes('Rusty Blade') && text.includes('480p'), 'টাইটেল + কোয়ালিটি');
});

// ─────────────────────────────────────────────────────────────────────
// timeout tier + routing + pins
// ─────────────────────────────────────────────────────────────────────

test('MOVIE/T1: timeout tier — movie 600s; video 300s অটুট; play 200s অটুট', () => {
    assert.equal(mediaTimeout.MEDIA_MOVIE_TIMEOUT_MS, 600000, 'movie tier 600s');
    assert.equal(mediaTimeout.mediaTimeoutForCommand('movie'), 600000, '.movie → 600s');
    assert.equal(mediaTimeout.mediaTimeoutForCommand('video'), 300000, '.video → 300s (অটুট)');
    assert.equal(mediaTimeout.mediaTimeoutForCommand('play'), 200000, '.play → 200s (অটুট)');
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.movie rusty blade' } }), 600000);
    assert.equal(mediaTimeout.isMediaPipelineMessage({ message: { conversation: '.movie rusty blade' } }), true);
});

test('MOVIE/T2: main.js — .movie early-dispatch 600s tier-সহ', () => {
    assert.ok(MAIN_SRC.includes("if (base === '.movie')"), '.movie শাখা নেই');
    assert.ok(MAIN_SRC.includes("timeoutMs: mediaTimeoutFor('movie')"), '.movie tier পাস হয়নি');
    assert.ok(MAIN_SRC.includes("timeoutMs: mediaTimeoutFor('video')"), '.video tier অটুট');
});

test('MOVIE/T3: typoSuggest — .movie ডাউনলোডার-সেটে আছে', () => {
    assert.ok(isDownloaderCommand('.movie'), '.movie ডাউনলোডার নয়');
    assert.ok(isDownloaderCommand('.video'), '.video অটুট');
});

test('MOVIE/T4: pins — OPCMD +1 (.rewards হাব; movie আগে থেকেই live, নতুন alias নেই) + AINCRAD APEX +10 ফাইল / +9 ট্রিগার', () => {
    const d = main.getRouterDiagnostics();
    assert.equal(d.discoveredCommands, 323, 'files 323');
    assert.equal(d.liveFiles, 320, 'live files 320');
    assert.equal(d.liveTriggers, 392, 'live triggers 392');
    assert.equal(d.liveTypedTriggers, 439, 'typed 439');
    const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
    const list = registry.list();
    assert.equal(list.length, 311, 'registry 311');
    const movie = list.find((e) => String(e.name || '').replace(/^\./, '') === 'movie');
    assert.ok(movie, 'movie registry-তে নেই');
    assert.equal(movie.category, 'search', 'movie-র category search-ই থাকে');
    assert.equal(movie.descBengali, 'মুভি খুঁজে ডাউনলোড করো', 'menu-তে নতুন desc');
});

// ─────────────────────────────────────────────────────────────────────
// handler smoke (stubbed resolver — লাইভ ফেচ নয়)
// ─────────────────────────────────────────────────────────────────────

function mockSock() {
    const calls = [];
    const sock = {
        sendMessage: async (jid, content, opts) => {
            calls.push({ jid, content, opts });
            return { key: { remoteJid: jid, id: `mock-${calls.length}`, fromMe: true } };
        },
    };
    return { sock, calls };
}

function mockMessage(text) {
    return {
        key: { remoteJid: 'movie-user@s.whatsapp.net', id: 'movie-msg-1', fromMe: false },
        message: { conversation: text },
    };
}

test('MOVIE/H1: handler — সার্চ → ফলাফলের কার্ড (শুধু single_select ড্রয়ার; কোয়ালিটি চিপ নয় — F4)', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => {
            // MOVIE-LEO M4-a — লেজি লোডিং: সার্চ 20ms নিলে 10ms-ডিলের
            // লোডিং মেসেজ ফায়ার হয় (নইলে লোডিং আসেই না — সেটাই M4-a)।
            await new Promise((r) => setTimeout(r, 20));
            return [
                { title: 'Rusty Blade (2022) Hindi ORG', slug: 'rusty-blade-2022', type: 'movie', year: 2022 },
                { title: 'Rustom (2016)', slug: 'rustom-2016', type: 'movie', year: 2016 },
            ];
        },
        getMovieQualities: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [
                { quality: '480p', sizeLabel: '286 MB', sizeBytes: 286000000, filePath: T1_480 },
                { quality: '720p', sizeLabel: '785 MB', sizeBytes: 785000000, filePath: T1_720 },
            ],
        }),
    };
    const stubButton = {
        sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); },
    };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 10 });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie rusty blade'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1, 'একটি কার্ড যাওয়া উচিত');
    const card = cardCalls[0];
    const select = card.buttons.find((b) => b.type === 'single_select');
    assert.ok(select, 'single_select নেই');
    assert.equal(select.sections[0].rows.length, 2, '২টি ফলাফল');
    assert.equal(select.sections[0].rows[0].id, '.movie pick rusty-blade-2022');
    assert.ok(select.text.includes('(2টি)'), 'ড্রয়ার হেডারে মোট রো-সংখ্যা (F4)');
    assert.equal(card.buttons.filter((b) => b.type === 'quick_reply').length, 0, 'সার্চ-কার্ডে কোয়ালিটি চিপ থাকবে না (F4 — চিপ শুধু কোয়ালিটি-কার্ডে)');
    assert.ok(card.body.includes('Rusty Blade'), 'কার্ডে টাইটেল');
    assert.ok(card.body.includes('480p • ≈286.0 MB'), 'টপ মুভির সেরা কোয়ালিটির সাইজ (P2-1; MOVIEXN F2 — সাইট-লেবেলে ≈; MOVIE-LEO A6 — sizeBytes থেকে fmtSizeDecimal: 286.0 MB)');
    assert.ok(card.body.includes('সোর্স: MovieLinkBD'), 'সোর্স লাইন (P2-1)');
    // F5: সার্চের আগে লোডিং মেসেজ, কার্ডের আগে ডিলিট।
    // (mockSock প্রতিটি send-এ `mock-N` key দেয় — N = calls-এ ক্রম।)
    const loadingIdx = calls.findIndex((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('খুঁজছি'));
    assert.ok(loadingIdx >= 0, 'লোডিং মেসেজ আসেনি (F5)');
    const loadingKeyId = `mock-${loadingIdx + 1}`;
    const loadingDelIdx = calls.findIndex((c) => c.content && c.content.delete && c.content.delete.id === loadingKeyId);
    assert.ok(loadingDelIdx > loadingIdx, 'লোডিং মেসেজ ডিলিট হয়নি');
});

test('MOVIE/H2: handler — .movie get → document পাঠায় (299 MB, 100MB-এর বেশি)', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-h2-'));
    // MOVIEXN F1 — fake ffmpeg: probe বলে h264+AAC, remux = sparse-truncate
    // (আউটপুটের stat-সাইজ ইনপুটের সমান — কপির খরচ ছাড়া)।
    const fakeFfmpeg = {
        probeFfmpeg: async () => true,
        probeContainer: async () => ({ format: 'matroska,webm', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
        inspectMedia: async () => ({ video: 'h264', audio: 'aac', height: 480 }),
        remuxFaststart: async (input, output) => { fs.writeFileSync(output, Buffer.alloc(0)); fs.truncateSync(output, fs.statSync(input).size); },
        runFfmpeg: async () => {},
    };
    const stubLink = {
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: (n) => (n <= 450 * 1024 * 1024 ? 1 : 2),
        fmtSizeDecimal: (n) => `${n} B`,
        resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
            if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
            return {
                title: 'Rusty Blade (2022) Hindi ORG', quality: '480p', sizeLabel: '286 MB',
                sizeBytes: 299703763, fileName: 'Rusty.Blade.2022.480p.mkv',
                r2Url: 'https://abc123.r2.cloudflarestorage.com/x/main', turboUrl: '',
            };
        },
        downloadMovieFile: async (_url, { fileName, dir: _d, onProgress } = {}) => {
            const p = path.join(dir, fileName);
            // MOVIEXN F1 — মাপা সত্যই নিয়ম: ফাইলটা আসলেই 299,703,763 B
            // (sparse — ডিস্কে প্রায় জায়গা নেয় না)।
            fs.writeFileSync(p, Buffer.alloc(0));
            fs.truncateSync(p, 299703763);
            if (typeof onProgress === 'function') onProgress(1024, 1024);
            return { diskPath: p, sizeBytes: 299703763, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
        },
    };
    const stubApk = {
        preflightHead: async () => ({ sizeBytes: 299703763, acceptRanges: true, contentType: 'video/x-matroska' }),
    };
    movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: stubApk, progressEngine: null, buttonEngine: null, ffmpeg: fakeFfmpeg });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 480p'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    const docCall = calls.find((c) => c.content && c.content.document);
    assert.ok(docCall, 'document পাঠানো হয়নি');
    // MOVIEXN F1 — .mkv নামের ফাইল প্রোব+রিমাক্স হয়ে .mp4 হিসেবে যায়,
    // mime আর ফাইলনাম দেখে নয়, প্রোব-প্রমাণিত video/mp4।
    assert.equal(docCall.content.fileName, 'Rusty.Blade.2022.480p.mp4');
    assert.equal(docCall.content.mimetype, 'video/mp4', 'mime প্রোব-প্রমাণিত video/mp4 হওয়া উচিত');
    assert.ok(docCall.content.caption.includes('Rusty Blade'), 'ক্যাপশনে টাইটেল');
    assert.ok(!calls.some((c) => c.content && c.content.video), '299 MB ভিডিও হিসেবে যাবে না');
    const delCall = calls.find((c) => c.content && c.content.delete);
    assert.ok(delCall, 'প্রগ্রেস মেসেজ মোছা হয়নি');
    // D1: পাঠানোর পর ফাইল ১০ মিনিট ধরে রাখা হয় (নীরব রিসেন্ড-উইন্ডো) —
    // সঙ্গে সঙ্গে cleanup নয়; উইন্ডো শেষে / স্টোর খালি করলে মোছে।
    // MOVIEXN F1 — কাঁচা .mkv রিমাক্সের পরেই মোছা হয়; .mp4-টাই থাকে।
    assert.ok(!fs.existsSync(path.join(dir, 'Rusty.Blade.2022.480p.mkv')), 'D1: কাঁচা .mkv রিমাক্সের পর থাকবে না');
    const kept = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4'));
    assert.equal(kept.length, 1, 'D1: ঠিক একটা .mp4 রিসেন্ড-উইন্ডোতে থাকা উচিত');
    movieCommand.__clearResendStore();
    assert.equal(fs.readdirSync(dir).length, 0, 'স্টোর খালি করলে ফাইল মোছা হয়নি');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('MOVIE/H3: handler — .movie info চাবি ছাড়া → NO_KEY (OMDb আগের মতোই)', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const saved = process.env.OMDB_API_KEY;
    delete process.env.OMDB_API_KEY;
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie info Leo'));
    } finally {
        if (saved !== undefined) process.env.OMDB_API_KEY = saved;
    }
    const textCall = calls.find((c) => c.content && typeof c.content.text === 'string');
    assert.ok(textCall && textCall.content.text.includes('OMDB_API_KEY'), 'NO_KEY বার্তা আসেনি');
    assert.ok(!calls.some((c) => c.content && (c.content.image || c.content.video || c.content.document)), 'info-তে কোনো ফাইল যাবে না');
});

test('MOVIE/H4: handler — খালি query → USAGE; অজানা মুভি → not-found + info হিন্ট', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const stubLink = { searchMovies: async () => [] };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: null, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie'));
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie zzzqqq'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
    assert.ok(texts.some((t) => t.includes('.movie <সিনেমার নাম>')), 'USAGE আসেনি');
    assert.ok(texts.some((t) => t.includes('পাওয়া যায়নি') && t.includes('.movie info')), 'not-found + info হিন্ট আসেনি');
});
