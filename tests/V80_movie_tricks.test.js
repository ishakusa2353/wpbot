'use strict';
/**
 * V80 .movie TRICKS follow-up — GP mirror, fnckcdn-first ladder, HLS,
 * suggestions drawer, Bengali search, MP4 branch, subtitles, poster
 * thumbs, same-day R2 cache with mandatory Range proof.
 *
 * All fixtures are local (no live calls). GP/HLS/R2 URLs are mocked.
 * MOVIE/C1 (GP never fetched on the happy path), MOVIE/C2 (GP-only page
 * → NO_FILE_URL) and MOVIE/C3 ('4k' → NEED_QUALITY) are re-asserted here
 * against the NEW ladder, so a regression in the tricks build is caught.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('../lib/media/mlbdCrypto');
const movieLink = require('../lib/media/movieLink');
const movieSuggest = require('../lib/media/movieSuggest');

const ORIGIN = 'https://f8vqrr.movielinkbd.de';
// X-Amz-Date is generated at run time (not hardcoded): a fixed date makes
// this a time-bomb — cacheR2Url() expires the entry 48h after X-Amz-Date,
// so TRICKS/R1 can only pass while the fixture date is in the future
// (it failed from 2026-12-06T00:00:00Z, when 20261204+172800s lapsed).
const R2_AMZ_DATE = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const R2_URL = `https://abc123.r2.cloudflarestorage.com/movielinkbd/media/ch92pEw4/main?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=${R2_AMZ_DATE}&X-Amz-Expires=172800&X-Amz-Signature=deadbeef'`;
const TURBO_URL = 'https://cdn.fnckcdn.com/dl/ch92pEw4.mkv';

/** Test-side LCG-XOR encoder (the page's own public algorithm) — builds real tokens for fixtures. */
function encodeToken(plain, seedHex, rounds) {
    let x = (parseInt(seedHex, 16) >>> 0) || 0;
    for (let i = 0; i < rounds; i++) x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const bytes = [];
    for (let j = 0; j < plain.length; j++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        bytes.push(plain.charCodeAt(j) ^ ((x >>> 16) & 255));
    }
    return Buffer.from(bytes).toString('base64');
}
const T1_720 = `/file/${'B'.repeat(107)}`;
const T1_1080 = `/file/${'C'.repeat(107)}`;

const MOVIE_PAGE_HTML = `<html><head><title>Rusty Blade (2022) | MovieLinkBD</title>
<meta property="og:title" content="Rusty Blade (2022)">
<meta property="og:image" content="https://img.movielinkapp.com/posters/rusty.jpg">
</head><body>
<div class="movie-info">🗣️ Language: Dual [Hindi–Chinese] | 🎬 Genre: Action, Thriller | ⭐ IMDb: 7.2 | Released: 10 Jan 2022</div>
<a href="/media/sub/abc123?dl=1&fn=Rusty.Blade.2022.vtt">English Subtitle</a>
<div class="quality-list">
<a href="#" data-dl="${encodeToken(T1_720, '1a2b3c', 300)}" data-ds="1a2b3c" data-dr="300">[720p • 785 MB]</a>
<a href="#" data-dl="${encodeToken(T1_1080, '1a2b3c', 300)}" data-ds="1a2b3c" data-dr="300">[1080p • 1.8 GB]</a>
</div>
</body></html>`;

const FILE_PAGE_HTML = `<html><head><title>MovieLinkBD.com - Rusty Blade 720p</title></head><body>
<a href="/file/AAAA">One Click Download</a>
<a href="/file/BBBB">FSL — Fastest Download</a>
<a href="/file/CCCC">GP — Google Drive</a>
<a href="https://t.me/movielinkbd">Telegram</a>
</body></html>`;

const DOWNLOAD_PAGE_HTML = `<html><body>
<a href="${R2_URL}">Download [Fast Cloud] BEST</a>
<a href="${TURBO_URL}">TURBO</a>
</body></html>`;

const HLS_MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2900000,RESOLUTION=1920x1080
https://cdn.example.com/hls/1080p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=1280x720
https://cdn.example.com/hls/720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480
https://cdn.example.com/hls/480p.m3u8`;

const RAIL_HTML = `
<div class="movie-card">
<a href="/movie/leo"><img data-src="https://img.movielinkapp.com/leo.jpg"></a>
<div class="movie-title"><a href="/movie/leo">Leo</a></div>
<span>⭐7.2</span><span>WEB-DL</span><span>Bangla</span>
</div>
<div class="movie-card">
<a href="/movie/tandob"><img data-src="https://img.movielinkapp.com/t.jpg"></a>
<div class="movie-title"><a href="/movie/tandob">Tandob</a></div>
<span>⭐8.1</span><span>WEB-DL</span><span>Bangla</span>
</div>
<div class="movie-card">
<a href="/series/xyz"><img data-src="https://img.movielinkapp.com/x.jpg"></a>
<div class="movie-title"><a href="/series/xyz">Some Series</a></div>
<span>⭐9.0</span><span>WEB-DL</span><span>Hindi</span>
</div>
<div class="movie-card">
<a href="/movie/rusty-blade"><img data-src="https://img.movielinkapp.com/r.jpg"></a>
<div class="movie-title"><a href="/movie/rusty-blade">Rusty Blade</a></div>
<span>⭐6.5</span><span>Blu-Ray</span><span>Dual [Hindi–Chinese]</span>
</div>`;

/** Minimal axios-shaped stub: routes by URL substring. */
function stubGet(routes) {
    const seen = [];
    const fn = async (url, opts = {}) => {
        seen.push({ url, headers: opts.headers || {} });
        for (const [needle, reply] of routes) {
            if (String(url).includes(needle)) {
                const out = typeof reply === 'function' ? reply(url, opts) : reply;
                if (out instanceof Error) throw out;
                return out;
            }
        }
        throw new Error(`stub: unrouted ${url}`);
    };
    fn.seen = seen;
    return fn;
}

function resp(data, extra = {}) {
    return { status: 200, data, headers: {}, request: {}, config: {}, ...extra };
}

// ── crypto ──────────────────────────────────────────────────────────────

test('TRICKS/C1: LCG-XOR decode — known plaintext round-trips', () => {
    // Encode with the page's own algorithm (public constants), then decode.
    const plain = '/file/AbC123xYz_-token-107chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const seed = 0x1a2b3c;
    let x = seed >>> 0;
    for (let i = 0; i < 300; i++) x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const bytes = [];
    for (let j = 0; j < plain.length; j++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        bytes.push(plain.charCodeAt(j) ^ ((x >>> 16) & 255));
    }
    const b64 = Buffer.from(bytes).toString('base64');
    assert.equal(crypto.decodeFileToken(b64, '1a2b3c', '300'), plain);
    assert.equal(movieLink.decodeFileToken(b64, '1a2b3c', '300'), plain);
    assert.equal(crypto.decodeFileToken('', '1a2b3c', '300'), '');
    assert.equal(crypto.decodeFileToken('!!!not-base64!!!', 'zz', '300'), '');
});

test('TRICKS/C2: repeating-key XOR decode + key extraction from the page', () => {
    const key = 'e8d107685f03f36269ef8cfa';
    const plain = '/go/AbC123token-1807chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const enc = Buffer.from(plain, 'utf8').map((b, i) => b ^ key.charCodeAt(i % key.length));
    const dataG = enc.toString('base64');
    assert.equal(crypto.decodeGoToken(dataG, key), plain);
    assert.equal(crypto.extractGoKey(`<script>var K="${key}";</script>`), key);
    assert.equal(crypto.extractGoKey('<html>no key here</html>'), '');
    assert.equal(crypto.decodeGoToken(dataG, ''), '');
    assert.equal(crypto.decodeGoToken('!!!', key), '');
});

// ── GP mirror (mocked) ──────────────────────────────────────────────────

test('TRICKS/G1: GP resolves once with mlbd_gk cookie + browser headers', async () => {
    const key = 'e8d107685f03f36269ef8cfa';
    const plain = '/go/AbC123token';
    const enc = Buffer.from(plain, 'utf8').map((b, i) => b ^ key.charCodeAt(i % key.length));
    const page = `<html><head><script>var K="${key}";</script></head><body><a data-g="${enc.toString('base64')}" href="#">GP — Google Drive</a></body></html>`;
    const httpGet = stubGet([
        ['/go/AbC123token', resp('', { request: { res: { responseUrl: 'https://video-downloads.googleusercontent.com/xyz' } } })],
    ]);
    const url = await movieLink.resolveGpMirror(page, { httpGet, origin: ORIGIN, referer: `${ORIGIN}/file/AAAA` });
    assert.equal(url, 'https://video-downloads.googleusercontent.com/xyz');
    const call = httpGet.seen.find((s) => s.url.includes('/go/'));
    assert.ok(call.headers.Cookie.includes(`mlbd_gk=${key}`));
    assert.ok(String(call.headers.Referer).includes('/file/AAAA'));
    assert.ok(String(call.headers['User-Agent']).includes('Chrome'));
});

test('TRICKS/G2: GP returns empty — no key, no data-g, wrong final host', async () => {
    const httpGet = stubGet([
        ['/go/', resp('', { request: { res: { responseUrl: 'https://movielinkbd.de/' } } })],
    ]);
    assert.equal(await movieLink.resolveGpMirror('<html>no key</html>', { httpGet, origin: ORIGIN }), '');
    assert.equal(await movieLink.resolveGpMirror('<script>var K="abc";</script>', { httpGet, origin: ORIGIN }), '');
});

// ── ladder + MP4 branch ─────────────────────────────────────────────────

test('TRICKS/L1: MP4 branch — /stream.mp4 wins over TURBO and R2', () => {
    const page = `<html><body>
<a href="https://abc.r2.cloudflarestorage.com/movielinkbd/media/ch92pEw4/stream.mp4?X-Amz-Date=20261204T000000Z">Download [Fast Cloud] BEST</a>
<a href="https://abc.r2.cloudflarestorage.com/movielinkbd/media/ch92pEw4/main?X-Amz-Date=20261204T000000Z">Download [Fast Cloud]</a>
<a href="https://cdn.fnckcdn.com/dl/x.mkv">TURBO</a>
</body></html>`;
    const parsed = movieLink.parseDownloadPage(page);
    assert.ok(/\/stream\.mp4/.test(parsed.mp4Url));
    assert.ok(/\/main/.test(parsed.r2Url));
    assert.equal(movieLink.pickMirror(parsed).mirror, 'mp4');
    assert.equal(movieLink.pickMirror({ turboUrl: TURBO_URL, r2Url: R2_URL }).mirror, 'turbo');
    assert.equal(movieLink.pickMirror({ r2Url: R2_URL }).mirror, 'r2');
    assert.equal(movieLink.pickMirror({}).mirror, '');
});

test('TRICKS/L2: fnckcdn-first when R2 is absent', () => {
    const parsed = movieLink.parseDownloadPage(`<html><body><a href="${TURBO_URL}">TURBO</a></body></html>`);
    assert.equal(parsed.r2Url, '');
    assert.equal(parsed.mp4Url, '');
    assert.equal(parsed.turboUrl, TURBO_URL);
    assert.equal(movieLink.pickMirror(parsed).mirror, 'turbo');
});

test('TRICKS/L3: resolve — MP4 mirror picked, GP never fetched (C1 kept)', async () => {
    const httpGet = stubGet([
        ['/movie/rusty-blade', resp(MOVIE_PAGE_HTML, { request: { res: { responseUrl: `${ORIGIN}/movie/rusty-blade` } } })],
        ['/file/AAAA', resp(`<html><body><a href="${R2_URL.replace('/main', '/stream.mp4')}">Download [Fast Cloud] BEST</a><a href="${TURBO_URL}">TURBO</a></body></html>`)],
        ['/file/', resp(FILE_PAGE_HTML)],
    ]);
    const r = await movieLink.resolveMovieFile('movie/rusty-blade', '720p', { httpGet, base: ORIGIN });
    assert.equal(r.code, undefined);
    assert.equal(r.mirror, 'mp4');
    assert.ok(/\/stream\.mp4/.test(r.directUrl));
    assert.equal(r.languageBn, 'হিন্দি + চাইনিজ (ডুয়াল)');
    assert.ok(r.subtitleUrl.includes('/media/sub/'));
    assert.equal(httpGet.seen.filter((s) => s.url.includes('/go/')).length, 0);
});

test('TRICKS/L4: 2160p is a quality, "4k" still means NEED_QUALITY (C3 kept)', () => {
    assert.equal(movieLink.normalizeQuality('2160'), '2160p');
    assert.equal(movieLink.normalizeQuality('4k'), null);
    assert.equal(movieLink.normalizeQuality('720p'), '720p');
});

// ── HLS ─────────────────────────────────────────────────────────────────

test('TRICKS/H1: HLS master parsing + variant pick (exact / below / lowest)', () => {
    const variants = movieLink.parseHlsMaster(HLS_MASTER, 'https://example.com/master.m3u8');
    assert.equal(variants.length, 3);
    assert.equal(variants[0].quality, '1080p');
    assert.equal(variants[0].bandwidth, 2900000);
    assert.equal(movieLink.pickHlsVariant(variants, '720p').quality, '720p');
    assert.equal(movieLink.pickHlsVariant(variants, '1080p').quality, '1080p');
    assert.equal(movieLink.pickHlsVariant(variants, '2160p').quality, '1080p'); // highest below
    assert.equal(movieLink.pickHlsVariant(variants, '480p').quality, '480p');
    assert.equal(movieLink.pickHlsVariant([], '720p'), null);
});

test('TRICKS/H2: resolveHls — iframe → __PD2 → master → picked variant', async () => {
    const page = MOVIE_PAGE_HTML.replace('</body>', '<iframe src="/p/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"></iframe></body>');
    const httpGet = stubGet([
        ['/movie/rusty-blade', resp(page, { request: { res: { responseUrl: `${ORIGIN}/movie/rusty-blade` } } })],
        ['/p/AAAA', resp(`<html><script>window.__PD2 = {"master":"https://example.com/master.m3u8","title":"Rusty Blade","langs":["Hindi"],"poster":"https://img.movielinkapp.com/p.jpg"};</script></html>`)],
        ['master.m3u8', resp(HLS_MASTER)],
    ]);
    const r = await movieLink.resolveHls('movie/rusty-blade', '720p', { httpGet, base: ORIGIN });
    assert.equal(r.code, undefined);
    assert.equal(r.picked.quality, '720p');
    assert.equal(r.picked.url, 'https://cdn.example.com/hls/720p.m3u8');
    assert.deepEqual(r.langs, ['Hindi']);
});

test('TRICKS/H3: resolveHls — no iframe → NO_HLS (never throws)', async () => {
    const httpGet = stubGet([
        ['/movie/rusty-blade', resp(MOVIE_PAGE_HTML, { request: { res: { responseUrl: `${ORIGIN}/movie/rusty-blade` } } })],
    ]);
    const r = await movieLink.resolveHls('movie/rusty-blade', '720p', { httpGet, base: ORIGIN });
    assert.equal(r.code, 'NO_HLS');
});

// ── search: Bengali + type filter + live fallback ───────────────────────

test('TRICKS/S1: Bengali query romanizes — "প্রিয়তমা" → "priyotoma"', async () => {
    assert.equal(movieLink.transliterateBn('প্রিয়তমা'), 'priyotoma');
    assert.equal(movieLink.romanizeQuery('প্রিয়তমা'), 'priyotoma');
    const rows = [['Priyotoma', 'movie/priyotoma', 'https://img.movielinkapp.com/p.jpg', 'movie', '2023']];
    const httpGet = stubGet([
        ['/search-suggest/manifest', resp({ v: '99', ready: 1, schema: '77.90.62' })],
        ['/search-suggest/99/pr', resp(rows)],
        ['/search-suggest/99/po', resp([])],
    ]);
    const out = await movieLink.searchMovies('প্রিয়তমা', { httpGet, base: ORIGIN });
    assert.equal(out.length, 1);
    assert.equal(out[0].title, 'Priyotoma');
    assert.equal(out[0].poster, 'https://img.movielinkapp.com/p.jpg');
});

test('TRICKS/S2: search filters non-movie rows (B1) — series/drama/18+ never enter', () => {
    const rows = [
        ['Leo', 'movie/leo', '', 'movie', '2023'],
        ['Leo Series', 'series/leo', '', 'series', '2023'],
        ['Leo Drama', 'drama/leo', '', 'drama', '2023'],
        ['Leo 18', 'download18plus/leo', '', 'download18plus', '2023'],
    ];
    const out = movieLink.scoreSearchRows(rows, ['leo']);
    assert.equal(out.length, 1);
    assert.equal(out[0].type, 'movie');
});

test('TRICKS/S3: invalid manifest → live fallback; live down → [] (never throws)', async () => {
    const rows = [['Leo', 'movie/leo', '', 'movie', '2023']];
    const ok = stubGet([
        ['/search-suggest/manifest', resp({ v: '99', ready: 0, schema: 'x' })],
        ['search-suggest-live.php?k=le', resp(rows)],
    ]);
    const out = await movieLink.searchMovies('leo', { httpGet: ok, base: ORIGIN });
    assert.equal(out.length, 1);
    assert.equal(out[0].title, 'Leo');
    const down = stubGet([
        ['/search-suggest/manifest', resp({ v: '99', ready: 0, schema: 'x' })],
        ['search-suggest-live.php', new Error('live down')],
    ]);
    assert.deepEqual(await movieLink.searchMovies('leo', { httpGet: down, base: ORIGIN }), []);
});

// ── movie info: language + poster ───────────────────────────────────────

test('TRICKS/I1: language ONLY from the info-line — title "Hindi ORG" never wins', () => {
    const info = movieLink.parseMovieInfo(MOVIE_PAGE_HTML);
    assert.equal(info.language, 'Dual [Hindi–Chinese]');
    assert.equal(info.languageBn, 'হিন্দি + চাইনিজ (ডুয়াল)');
    assert.equal(info.genre, 'Action, Thriller');
    assert.equal(info.imdb, '7.2');
    assert.equal(info.year, '2022');
    assert.equal(info.poster, 'https://img.movielinkapp.com/posters/rusty.jpg');
    assert.ok(info.subtitleUrl.includes('.vtt'));
    assert.equal(movieLink.languageToBn('Bangla'), 'বাংলা');
    assert.equal(movieLink.languageToBn('Hindi Dubbed'), 'হিন্দি ডাব');
    assert.equal(movieLink.languageToBn(''), null);
    assert.equal(movieLink.languageToBn('Klingon'), null);
});

test('TRICKS/I2: fetchPosterThumb — real JPEG → 320px JPEG; fail → null', async () => {
    const sharp = require('sharp');
    const big = await sharp({ create: { width: 640, height: 360, channels: 3, background: { r: 200, g: 30, b: 30 } } }).jpeg().toBuffer();
    assert.ok(big.length > 100);
    const ok = await movieLink.fetchPosterThumb('https://img.movielinkapp.com/posters/rusty.jpg', {
        fetchFn: async () => ({ status: 200, data: big }),
    });
    assert.ok(Buffer.isBuffer(ok));
    const meta = await sharp(ok).metadata();
    assert.equal(meta.width, 320);
    assert.equal(meta.format, 'jpeg');
    // Wrong host, fetch throw, tiny body → null (send WITHOUT a thumbnail).
    assert.equal(await movieLink.fetchPosterThumb('https://evil.example.com/p.jpg', { fetchFn: async () => ({ status: 200, data: big }) }), null);
    assert.equal(await movieLink.fetchPosterThumb('https://img.movielinkapp.com/p.jpg', { fetchFn: async () => { throw new Error('down'); } }), null);
    assert.equal(await movieLink.fetchPosterThumb('https://img.movielinkapp.com/p.jpg', { fetchFn: async () => ({ status: 200, data: Buffer.alloc(10) }) }), null);
    assert.equal(await movieLink.fetchPosterThumb(''), null);
});

// ── suggestions ─────────────────────────────────────────────────────────

test('TRICKS/U1: rail parse — poster link is not the title; series dropped at rank', () => {
    const rail = movieSuggest.parseAlsoDownloadRail(RAIL_HTML);
    assert.equal(rail.length, 4);
    assert.equal(rail[0].title, 'Leo');
    assert.equal(rail[0].poster, 'https://img.movielinkapp.com/leo.jpg');
    assert.equal(rail[0].rating, 7.2);
    const ranked = movieSuggest.rankSuggestions({
        current: { slug: 'movie/rusty-blade', genre: 'Action', year: '2022', language: 'Dual [Hindi–Chinese]' },
        rail,
        filterResults: [],
        shownSlugs: ['movie/leo'],
    });
    // Leo is shown already, series is dropped, Rusty Blade is the current movie.
    assert.deepEqual(ranked.map((r) => r.slug), ['movie/tandob']);
});

test('TRICKS/U2: ranking — genre tier first, then rating; cap 8; empty → []', () => {
    const rail = [];
    for (let i = 0; i < 12; i++) {
        rail.push({ title: `M${i}`, slug: `movie/m${i}`, poster: '', rating: 5 + (i % 5) / 10, quality: 'WEB-DL', language: 'Bangla', type: 'movie', genre: i < 3 ? 'Action' : 'Drama', year: '2023' });
    }
    const ranked = movieSuggest.rankSuggestions({
        current: { slug: 'movie/current', genre: 'Action', year: '2023', language: 'Bangla' },
        rail, filterResults: [], shownSlugs: [],
    });
    assert.equal(ranked.length, 8);
    assert.equal(ranked[0]._tier, 1);
    assert.ok(ranked.slice(0, 3).every((r) => r._tier === 1));
    assert.deepEqual(movieSuggest.rankSuggestions({ current: {}, rail: [], filterResults: [], shownSlugs: [] }), []);
    assert.deepEqual(movieSuggest.parseAlsoDownloadRail('<html>no rail</html>'), []);
});

test('TRICKS/U3: /filter top-up — movie cards only, deduped by slug', async () => {
    const httpGet = stubGet([
        ['/filter?genre[]=action', resp(RAIL_HTML)],
        ['/filter?genre[]=action&yr[]=2022', resp(RAIL_HTML)],
    ]);
    const out = await movieSuggest.filterTopUp({ httpGet, base: ORIGIN, genre: 'Action', year: '2022' });
    assert.equal(out.length, 3); // Leo, Tandob, Rusty Blade (series dropped, dupes removed)
    assert.ok(out.every((c) => c.type === 'movie'));
    assert.deepEqual(await movieSuggest.filterTopUp({ httpGet: stubGet([]), base: ORIGIN, genre: '' }), []);
});

test('TRICKS/U4: vote JSON parse', () => {
    const v = movieSuggest.parseVoteJson('<script>{"recommended_percent":67,"total":3,"version":"1.0"}</script>');
    assert.deepEqual(v, { recommendedPercent: 67, total: 3 });
    assert.equal(movieSuggest.parseVoteJson('<html>none</html>'), null);
});

// ── R2 cache: Range proof is mandatory ──────────────────────────────────

test('TRICKS/R1: cache hit + 206 proof → cached URL, /file/ never fetched', async () => {
    movieLink._resetR2Cache();
    movieLink.cacheR2Url('movie/rusty-blade', '720p', R2_URL, { sizeBytes: 299703763, fileName: 'Rusty Blade 720p.mkv' });
    const httpGet = stubGet([
        ['/movie/rusty-blade', resp(MOVIE_PAGE_HTML, { request: { res: { responseUrl: `${ORIGIN}/movie/rusty-blade` } } })],
        ['r2.cloudflarestorage.com', resp(Buffer.from('x'), { status: 206, headers: { 'content-range': 'bytes 0-0/299703763' } })],
    ]);
    const r = await movieLink.resolveMovieFile('movie/rusty-blade', '720p', { httpGet, base: ORIGIN });
    assert.equal(r.mirror, 'r2');
    assert.equal(r.directUrl, R2_URL);
    assert.equal(httpGet.seen.filter((s) => s.url.includes('/file/')).length, 0);
    movieLink._resetR2Cache();
});

test('TRICKS/R2: cache hit + Range FAIL → entry dropped, full chain runs, GP-only page → NO_FILE_URL (C2 kept)', async () => {
    movieLink._resetR2Cache();
    movieLink.cacheR2Url('movie/rusty-blade', '720p', R2_URL, { sizeBytes: 299703763, fileName: 'Rusty Blade 720p.mkv' });
    const httpGet = stubGet([
        ['/movie/rusty-blade', resp(MOVIE_PAGE_HTML, { request: { res: { responseUrl: `${ORIGIN}/movie/rusty-blade` } } })],
        ['r2.cloudflarestorage.com', new Error('403')],
        ['/file/AAAA', resp('<html><body><p>link expired — no file here</p></body></html>')],
        ['/file/', resp('<html><body><a href="/file/AAAA">One Click Download</a></body></html>')],
    ]);
    const r = await movieLink.resolveMovieFile('movie/rusty-blade', '720p', { httpGet, base: ORIGIN });
    assert.equal(r.code, 'NO_FILE_URL');
    assert.equal(movieLink.getCachedR2('movie/rusty-blade', '720p'), null);
    movieLink._resetR2Cache();
});

test('TRICKS/R3: no X-Amz-Date → never cached (never guess validity)', () => {
    movieLink._resetR2Cache();
    movieLink.cacheR2Url('movie/x', '720p', 'https://abc.r2.cloudflarestorage.com/movielinkbd/media/o/main?X-Amz-Expires=172800');
    assert.equal(movieLink.getCachedR2('movie/x', '720p'), null);
});

// ── handler (stubbed resolver — লাইভ ফেচ নয়) ────────────────────────────

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// MOVIEXN F1 — fake ffmpeg: probe বলে h264+AAC, remux = copy।
const fakeFfmpeg = {
    probeFfmpeg: async () => true,
    probeContainer: async () => ({ format: 'mov,mp4,m4a,3gp,3g2,mj2', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
    inspectMedia: async () => ({ video: 'h264', audio: 'aac', height: 480 }),
    remuxFaststart: async (input, output) => { fs.copyFileSync(input, output); },
    runFfmpeg: async () => {},
};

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

test('TRICKS/H4: handler — search card gains a SUGGESTIONS section, numbering continues', async () => {
    const movieCommand = require('../commands/movie');
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [
            { title: 'Rusty Blade (2022) Hindi ORG', slug: 'rusty-blade-2022', type: 'movie', year: 2022 },
            { title: 'Rustom (2016)', slug: 'rustom-2016', type: 'movie', year: 2016 },
        ],
        getMovieQualities: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [{ quality: '480p', sizeLabel: '286 MB', sizeBytes: 286000000, filePath: '/file/x' }],
            genre: 'Action, Thriller',
            language: 'Dual [Hindi–Chinese]',
            info: { year: '2022' },
            rail: [],
        }),
        suggestForMovie: async () => [
            { title: 'Tandob', slug: 'movie/tandob', language: 'Bangla', rating: 8.1, type: 'movie', year: '2024', _tier: 3 },
            { title: 'Leo', slug: 'movie/leo', language: 'Bangla', rating: 7.2, type: 'movie', year: '2023', _tier: 3 },
        ],
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie rusty blade'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    const card = cardCalls[0];
    const select = card.buttons.find((b) => b.type === 'single_select');
    assert.ok(select, 'single_select নেই');
    assert.equal(select.sections[0].title, 'MOVIES');
    assert.equal(select.sections[0].rows.length, 2);
    assert.equal(select.sections[1].title, 'SUGGESTIONS');
    assert.equal(select.sections[1].rows.length, 2);
    assert.ok(select.sections[1].rows[0].title.startsWith('❖ 3.'), 'নাম্বারিং সার্চের পর থেকে চলবে (3, 4)');
    assert.ok(select.sections[1].rows[1].title.startsWith('❖ 4.'));
    assert.equal(select.sections[1].rows[0].id, '.movie pick movie/tandob');
    assert.ok(select.text.includes('(4টি)'), 'ড্রয়ার হেডারে মোট রো-সংখ্যা: ২ মুভি + ২ সাজেশন (F4)');
    assert.ok(card.body.includes('আরও সাজেশন'), 'বডিতে সাজেশন ব্লক');
    assert.equal(card.buttons.filter((b) => b.type === 'single_select').length, 1, 'একটাই list বোতাম');
});

test('TRICKS/H5: handler — quality card shows language + IMDb lines', async () => {
    const movieCommand = require('../commands/movie');
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        getMovieQualities: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [{ quality: '720p', sizeLabel: '785 MB', sizeBytes: 785000000, filePath: '/file/x' }],
            languageBn: 'হিন্দি + চাইনিজ (ডুয়াল)',
            imdb: '7.2',
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie pick rusty-blade-2022'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    assert.ok(cardCalls[0].body.includes('ভাষা: হিন্দি + চাইনিজ (ডুয়াল)'));
    assert.ok(cardCalls[0].body.includes('IMDb: 7.2/10'));
});

test('TRICKS/H6: handler — HLS_READY → ffmpeg remux → video sent with language caption', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-hls-'));
    const stubLink = {
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        resolveMovieFile: async () => ({
            code: 'HLS_READY', title: 'Rusty Blade (2022) Hindi ORG', quality: '720p',
            sizeLabel: '785 MB', sizeBytes: 785000000, fileName: 'Rusty.Blade.2022.720p.mp4',
            hlsUrl: 'https://cdn.example.com/hls/720p.m3u8', hlsVariants: [{ quality: '720p', url: 'https://cdn.example.com/hls/720p.m3u8' }],
            mirror: 'hls', languageBn: 'বাংলা', poster: '', subtitleUrl: '',
        }),
        downloadHlsToMp4: async (_url, { fileName }) => {
            const p = path.join(dir, fileName);
            fs.writeFileSync(p, Buffer.alloc(1024, 0x22));
            return { diskPath: p, sizeBytes: 50000000, contentType: 'video/mp4', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
        },
    };
    movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: null, progressEngine: null, buttonEngine: null, ffmpeg: fakeFfmpeg });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 720p'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    const vidCall = calls.find((c) => c.content && c.content.video);
    assert.ok(vidCall, 'HLS পথে ভিডিও পাঠানো হয়নি');
    assert.equal(vidCall.content.fileName, 'Rusty.Blade.2022.720p.mp4');
    assert.ok(vidCall.content.caption.includes('ভাষা: বাংলা'), 'ক্যাপশনে ভাষা');
    // D1: রিমাক্স-ফাইল রিসেন্ড-উইন্ডোতে রাখা হয়; স্টোর খালি করলে মোছে।
    assert.ok(fs.existsSync(path.join(dir, 'Rusty.Blade.2022.720p.mp4')), 'D1: ফাইল রিসেন্ড-উইন্ডোতে রাখা হয়নি');
    movieCommand.__clearResendStore();
    assert.ok(!fs.existsSync(path.join(dir, 'Rusty.Blade.2022.720p.mp4')), 'স্টোর খালি করলে ফাইল মোছা হয়নি');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('TRICKS/H7: handler — direct delivery carries poster thumbnail + subtitle line', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-thumb-'));
    const thumbBuf = Buffer.from('fake-jpeg-thumb');
    const stubLink = {
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: (n) => (n <= 450 * 1024 * 1024 ? 1 : 2),
        resolveMovieFile: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG', quality: '720p', sizeLabel: '785 MB',
            sizeBytes: 50000000, fileName: 'Rusty.Blade.2022.720p.mp4',
            r2Url: 'https://abc123.r2.cloudflarestorage.com/x/main', turboUrl: '',
            directUrl: 'https://abc123.r2.cloudflarestorage.com/x/main', mirror: 'r2',
            languageBn: 'হিন্দি', poster: 'https://img.movielinkapp.com/p.jpg',
            subtitleUrl: '/media/sub/abc?dl=1&fn=Rusty.vtt',
        }),
        downloadMovieFile: async (_url, { fileName }) => {
            const p = path.join(dir, fileName);
            fs.writeFileSync(p, Buffer.alloc(1024, 0x33));
            return { diskPath: p, sizeBytes: 50000000, contentType: 'video/mp4', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
        },
        fetchPosterThumb: async () => thumbBuf,
    };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 50000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: stubApk, progressEngine: null, buttonEngine: null, ffmpeg: fakeFfmpeg });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 720p'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    const vidCall = calls.find((c) => c.content && c.content.video);
    assert.ok(vidCall, 'ভিডিও পাঠানো হয়নি');
    assert.equal(vidCall.content.jpegThumbnail, thumbBuf);
    assert.ok(vidCall.content.caption.includes('ভাষা: হিন্দি'));
    assert.ok(vidCall.content.caption.includes('সাবটাইটেল আছে'));
    movieCommand.__clearResendStore();
    fs.rmSync(dir, { recursive: true, force: true });
});

test('TRICKS/H8: handler — link-only tier link card names the mirror + 48h', async () => {
    const movieCommand = require('../commands/movie');
    const { sock, calls } = mockSock();
    const stubLink = {
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: () => 'link-only',
        fmtSizeDecimal: (n) => `${(n / 1e9).toFixed(1)} GB`,
        resolveMovieFile: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG', quality: '1080p', sizeLabel: '1.8 GB',
            sizeBytes: 2000000000, fileName: 'Rusty.Blade.2022.1080p.mkv',
            r2Url: 'https://abc123.r2.cloudflarestorage.com/x/main',
            mp4Url: 'https://abc123.r2.cloudflarestorage.com/x/stream.mp4',
            turboUrl: '', mirror: 'mp4',
        }),
    };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 2000000000, acceptRanges: true, contentType: 'video/x-matroska' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: stubApk, progressEngine: null, buttonEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 1080p'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    const textCall = calls.find((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('৪৮ ঘণ্টা'));
    assert.ok(textCall, 'লিংক কার্ড আসেনি');
    assert.ok(textCall.content.text.includes('মিরর: MP4'));
    assert.ok(textCall.content.text.includes('MP4: https://abc123.r2.cloudflarestorage.com/x/stream.mp4'));
});
