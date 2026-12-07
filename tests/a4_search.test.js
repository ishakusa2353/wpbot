'use strict';
/**
 * v8.0 U16 A4 — adult-video search: translate / parse / rank / ladder.
 * Pure + mocked fetch only — NO live site calls (the probes that proved
 * the structures live in /tmp, not in the suite).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const adult = require('../lib/media/adultVideo');

const XNXX_FIXTURE = `
<div class="thumb-block">
  <div class="thumb"><a href="/video-abc123/bangladeshi_bhabhi_hot"><img data-src="https://thumb.xnxx.com/t1.jpg"></a></div>
  <div class="thumb-under"><p><a href="/video-abc123/bangladeshi_bhabhi_hot" title="Bangladeshi bhabhi hot video">Bangladeshi bhabhi hot video</a></p>
  <p class="metadata"><span class="right">3.9M</span> 10min <span class="video-hd">1080p</span></p></div>
  <div class="uploader"><span class="name">DesiLover</span></div>
</div>
<div class="thumb-block">
  <div class="thumb"><a href="/video-def456/indian_wife"><img data-src="https://thumb.xnxx.com/t2.jpg"></a></div>
  <div class="thumb-under"><p><a href="/video-def456/indian_wife" title="Indian wife romance">Indian wife romance</a></p>
  <p class="metadata"><span class="right">120K</span> 5min</p></div>
</div>`;

const XHAMSTER_FIXTURE = `
<div class="video-thumb" data-video-id="111">
  <a data-role="thumb-link" href="https://xhamster.com/videos/desi-bangla-x111"><img class="thumb-image-container__image" src="https://thumb.xhcdn.com/a1.webp"></a>
  <div class="video-thumb-info__name">Desi bangla romantic village girl sex</div>
  <span data-role="video-duration">05:19</span>
  <span class="video-thumb-views">517.6K views</span>
  <span class="video-uploader__name">Evasexy02</span>
</div>
<div class="video-thumb" data-video-id="222">
  <a data-role="thumb-link" href="https://xhamster.com/videos/korean-couple-x222"><img class="thumb-image-container__image" src="https://thumb.xhcdn.com/a2.webp"></a>
  <div class="video-thumb-info__name">Korean couple homemade</div>
  <span data-role="video-duration">12:04</span>
  <span class="video-thumb-views">1.2M views</span>
</div>`;

const XHAMSTER_JSON_ONLY = `{"id":999,"duration":331,"created":1700000000,"title":"Desi bangla romantic village girl sex. Hot bhabi porn video.","thumbId":206,"videoType":"video","pageURL":"https://xhamster.com/videos/desi-bangla-x999","thumbURL":"https://thumb-nss.xhcdn.com/a/x.webp","views":517577,"landing":{"type":"person","id":1}}`;

test('A4/search-1: Bengali query translates (longest-match first)', () => {
    const t = adult.translateQuery('বাংলাদেশ ভাবি');
    assert.deepEqual(t.tokens, ['bangladeshi', 'bhabhi']);
    assert.equal(t.country, 'bangladeshi');
    assert.deepEqual(t.unmapped, []);
    const two = adult.translateQuery('স্টেপ মম বাংলাদেশ');
    assert.deepEqual(two.tokens, ['stepmom', 'bangladeshi']);
});

test('A4/search-2: "ছোট" is deliberately UNMAPPED (ambiguous — §6.11)', () => {
    const t = adult.translateQuery('ছোট বাংলাদেশ');
    assert.deepEqual(t.unmapped, ['ছোট']);
    assert.equal(t.country, 'bangladeshi');
    assert.ok(t.tokens.includes('bangladeshi'));
});

test('A4/search-3: xnxx fixture parses (title/url/thumb/views/duration/HD/uploader)', () => {
    const r = adult.parseXnxxSearch(XNXX_FIXTURE);
    assert.equal(r.length, 2);
    assert.equal(r[0].title, 'Bangladeshi bhabhi hot video');
    assert.equal(r[0].pageUrl, 'https://www.xnxx.com/video-abc123/bangladeshi_bhabhi_hot');
    assert.equal(r[0].thumbUrl, 'https://thumb.xnxx.com/t1.jpg');
    assert.equal(r[0].views, 3900000);
    assert.equal(r[0].durationSec, 600);
    assert.equal(r[0].isHd, true);
    assert.equal(r[0].quality, '1080p');
    assert.equal(r[0].uploader, 'DesiLover');
    assert.equal(r[0].site, 'xnxx');
    assert.equal(r[1].isHd, false);
    assert.equal(r[1].views, 120000);
    assert.equal(r[1].durationSec, 300);
});

test('A4/search-4: xhamster DOM cards parse (no HD signal on search pages)', () => {
    const r = adult.parseXhamsterSearch(XHAMSTER_FIXTURE);
    assert.equal(r.length, 2);
    assert.equal(r[0].title, 'Desi bangla romantic village girl sex');
    assert.equal(r[0].pageUrl, 'https://xhamster.com/videos/desi-bangla-x111');
    assert.equal(r[0].views, 517600);
    assert.equal(r[0].durationSec, 319);
    // Probe 2026-12-03: no HD signal exists on xhamster search pages
    // (DOM or JSON) — isHd:false means UNKNOWN, never guessed.
    assert.equal(r[0].isHd, false);
    assert.equal(r[0].uploader, 'Evasexy02');
    assert.equal(r[1].views, 1200000);
    assert.equal(r[1].durationSec, 724);
});

test('A4/search-5: xhamster JSON fallback parses title/duration/views', () => {
    const r = adult.parseXhamsterSearch(`<html><body>${XHAMSTER_JSON_ONLY}</body></html>`);
    assert.equal(r.length, 1);
    assert.equal(r[0].title, 'Desi bangla romantic village girl sex. Hot bhabi porn video.');
    assert.equal(r[0].durationSec, 331);
    assert.equal(r[0].views, 517577);
    assert.equal(r[0].pageUrl, 'https://xhamster.com/videos/desi-bangla-x999');
});

test('A4/search-6: rank — exact > close > related, unrelated EXCLUDED', () => {
    const results = [
        { title: 'German blonde beach', pageUrl: 'u1', views: 9000000, durationSec: 600, isHd: true, site: 'xnxx' },
        { title: 'Bangladeshi bhabhi hot video', pageUrl: 'u2', views: 100, durationSec: 600, isHd: false, site: 'xnxx' },
        { title: 'Bangladeshi bhabi romance', pageUrl: 'u3', views: 5000, durationSec: 600, isHd: false, site: 'xnxx' },
        { title: 'Bangladeshi village girl', pageUrl: 'u4', views: 8000, durationSec: 600, isHd: false, site: 'xnxx' },
    ];
    const ranked = adult.rankResults(results, ['bangladeshi', 'bhabhi'], { country: 'bangladeshi', fromCategory: false });
    assert.equal(ranked[0].pageUrl, 'u2', 'exact (all tokens) first even with few views');
    assert.ok(ranked.some((r) => r.pageUrl === 'u3'), 'close (fuzzy bhabi/bhabhi) kept');
    assert.ok(ranked.some((r) => r.pageUrl === 'u4'), 'related (shares a token) kept');
    assert.ok(!ranked.some((r) => r.pageUrl === 'u1'), 'zero-overlap unrelated NEVER padded in');
    assert.ok(ranked.every((r) => r.tier >= 1));
});

test('A4/search-7: quality ladder — best ≤720p first, then lower, then MP4s', () => {
    const variants = [
        { url: 'https://cdn/v1080.m3u8', height: 1080, bandwidth: 5000 },
        { url: 'https://cdn/v720.m3u8', height: 720, bandwidth: 3000 },
        { url: 'https://cdn/v480.m3u8', height: 480, bandwidth: 1500 },
    ];
    const ladder = adult.qualityLadder(variants, ['https://cdn/low.mp4']);
    assert.equal(ladder[0].url, 'https://cdn/v720.m3u8', '720p default first');
    assert.equal(ladder[1].url, 'https://cdn/v1080.m3u8');
    assert.equal(ladder[ladder.length - 1].url, 'https://cdn/low.mp4', 'direct MP4 last resort');
});

test('A4/search-8: filters — HD-only / duration / newest', () => {
    const results = [
        { title: 'a', views: 10, durationSec: 300, isHd: true },
        { title: 'b', views: 20, durationSec: 900, isHd: false },
        { title: 'c', views: 30, durationSec: 2000, isHd: true },
    ];
    assert.equal(adult.applyFilters(results, { hdOnly: true }).length, 2);
    assert.deepEqual(adult.applyFilters(results, { duration: 'short' }).map((r) => r.title), ['a']);
    assert.deepEqual(adult.applyFilters(results, { duration: 'medium' }).map((r) => r.title), ['b']);
    assert.deepEqual(adult.applyFilters(results, { duration: 'long' }).map((r) => r.title), ['c']);
    assert.deepEqual(adult.applyFilters(results, { sort: 'newest' }).map((r) => r.title), ['c', 'b', 'a']);
});

test('A4/search-9: search URLs — xnxx pages, xhamster ?page=N, categories', () => {
    assert.equal(adult.searchUrlFor('xnxx', 'bangladeshi_bhabhi', 1), 'https://www.xnxx.com/search/bangladeshi_bhabhi');
    assert.equal(adult.searchUrlFor('xnxx', 'bangladeshi_bhabhi', 2), 'https://www.xnxx.com/search/bangladeshi_bhabhi/1');
    assert.equal(adult.searchUrlFor('xhamster', 'bangladeshi', 2), 'https://xhamster.com/search/bangladeshi?page=2');
    assert.equal(adult.categoryUrlFor('xhamster', 'bangladeshi'), 'https://xhamster.com/categories/bangladeshi');
    assert.equal(adult.categoryUrlFor('xnxx', 'bangladeshi'), 'https://www.xnxx.com/search/bangladeshi');
});

test('A4/search-10: search() with mocked fetch — ok / challenge / layout-changed', async () => {
    adult.resetSiteStateForTests();
    const okGet = async () => ({ status: 200, data: XNXX_FIXTURE });
    const res = await adult.search('xnxx', 'bangladeshi_bhabhi', { httpGet: okGet });
    assert.equal(res.ok, true);
    assert.equal(res.results.length, 2);

    adult.resetSiteStateForTests();
    const blockedGet = async () => ({ status: 429, data: '' });
    const res2 = await adult.search('xnxx', 'bangladeshi_bhabhi', { httpGet: blockedGet });
    assert.equal(res2.ok, false);
    assert.equal(res2.error, 'challenge');

    adult.resetSiteStateForTests();
    // A4.1: a REAL layout-changed page is a FULL page (it carries its
    // search form) — the old fixture was a small form-less page, which
    // the shell detector now (correctly) calls a shell. Keep the
    // fixture honest: form present, results absent.
    const emptyGet = async () => ({ status: 200, data: `<html><body><form action="/search"><input name="q"></form>${'no videos here at all, layout moved. '.repeat(40)}</body></html>` });
    const res3 = await adult.search('xnxx', 'bangladeshi_bhabhi', { httpGet: emptyGet });
    assert.equal(res3.ok, false);
    assert.equal(res3.error, 'layout-changed');
});

test('A4/search-11: master m3u8 variants parse + resolveVideo (mocked)', async () => {
    const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=426x240
240p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080
1080p.m3u8`;
    const variants = adult.parseM3u8Variants(master, 'https://cdn.example.com/hls/master.m3u8');
    assert.deepEqual(variants.map((v) => v.height), [1080, 720, 240]);
    assert.equal(variants[0].url, 'https://cdn.example.com/hls/1080p.m3u8');

    adult.resetSiteStateForTests();
    const pageHtml = `<html><head><title>video page</title></head><body>${'<!-- filler to simulate a real video page over 500 chars --> '.repeat(12)}<script>setVideoHLS('https://hls.example.com/master.m3u8'); setVideoUrlHigh('https://cdn.example.com/high.mp4'); setVideoUrlLow('https://cdn.example.com/low.mp4');</script></body></html>`;
    const get = async (url) => {
        if (String(url).includes('master.m3u8')) return { status: 200, data: master };
        return { status: 200, data: pageHtml };
    };
    const resolved = await adult.resolveVideo('xnxx', 'https://www.xnxx.com/video-abc/test', { httpGet: get });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.m3u8, 'https://hls.example.com/master.m3u8');
    assert.equal(resolved.variants.length, 3);
    assert.deepEqual(resolved.mp4s, ['https://cdn.example.com/high.mp4', 'https://cdn.example.com/low.mp4']);
});

test('A4/search-12: formatViews / formatDuration', () => {
    assert.equal(adult.formatViews(3900000), '3.9M');
    assert.equal(adult.formatViews(120000), '120K');
    assert.equal(adult.formatViews(42), '42');
    assert.equal(adult.formatDuration(319), '5:19');
    assert.equal(adult.formatDuration(3723), '1:02:03');
});

// ── A4.1 — shell detection, space-form retry, JSON merge, cooling.

const SHELL_HTML = `<html><head><title>verify</title></head><body>${'Please verify your age to continue. '.repeat(800)}</body></html>`;
// ~29KB, 0 <form> — the xhamster shell fingerprint (probe 2026-12-04).

test('A4.1/search-13: shell page (parse-0 + small + 0 forms) → challenge + cooling', async () => {
    adult.resetSiteStateForTests();
    const shellGet = async () => ({ status: 200, data: SHELL_HTML });
    const res = await adult.search('xhamster', 'bangladeshi', { httpGet: shellGet });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'challenge', 'a shell is a challenge, never "layout-changed"');
    assert.equal(adult.isCooling('xhamster'), true, 'shell must start the 5-minute challenge cooling');
});

test('A4.1/search-14: xhamster underscore parse-0 retries in space-form and succeeds', async () => {
    adult.resetSiteStateForTests();
    const get = async (url) => {
        // The underscore URL shells (audit live failure); the space-form
        // URL serves the full page (probe 2026-12-04).
        if (String(url).includes('bangladeshi%20bhabhi')) return { status: 200, data: `<html><body>${XHAMSTER_FIXTURE}</body></html>` };
        return { status: 200, data: SHELL_HTML };
    };
    const res = await adult.search('xhamster', 'bangladeshi_bhabhi', { httpGet: get });
    assert.equal(res.ok, true, 'space-form retry must rescue the underscore shell');
    assert.equal(res.results.length, 2);
    assert.equal(res.source, 'search');
});

test('A4.1/search-15: JSON merge — DOM misses a name-less card, JSON recovers it', () => {
    const merged = adult.parseXhamsterSearch(`<html><body>${XHAMSTER_FIXTURE}<script>${XHAMSTER_JSON_ONLY}</script></body></html>`);
    assert.equal(merged.length, 3, '2 DOM cards + 1 JSON-only card');
    assert.ok(merged.some((r) => r.pageUrl === 'https://xhamster.com/videos/desi-bangla-x999'), 'JSON-only card must be merged in');
    assert.ok(merged.some((r) => r.pageUrl === 'https://xhamster.com/videos/desi-bangla-x111'), 'DOM cards stay');
    // No duplicates when the same video is in both DOM and JSON.
    const dup = adult.parseXhamsterSearch(`<html><body>${XHAMSTER_FIXTURE}<script>{"id":111,"duration":319,"title":"Desi bangla romantic village girl sex","pageURL":"https://xhamster.com/videos/desi-bangla-x111","thumbURL":"https://thumb.xhcdn.com/a1.webp","views":517600}</script></body></html>`);
    assert.equal(dup.length, 2, 'same video in DOM + JSON must appear once');
});

test('A4.1/search-16: parse-0 on a full page records the failure — 3× → cooling', async () => {
    adult.resetSiteStateForTests();
    const fullEmptyGet = async () => ({ status: 200, data: `<html><body><form action="/search"><input name="q"></form>${'no videos here at all, layout moved. '.repeat(40)}</body></html>` });
    for (let i = 0; i < 3; i++) {
        const res = await adult.search('xnxx', 'bangladeshi_bhabhi', { httpGet: fullEmptyGet });
        assert.equal(res.ok, false);
        assert.equal(res.error, 'layout-changed');
    }
    assert.equal(adult.isCooling('xnxx'), true, '3 consecutive parse-0 failures must cool the site (was never recorded before)');
    adult.resetSiteStateForTests();
});

// ── A4.2 — P0-3 fail-fast off, P0-4 form rotation, P0-5 coolingMs.

test('A4.2/search-17: challenged category falls through to the search URL (P0-3)', async () => {
    adult.resetSiteStateForTests();
    const get = async (url) => {
        if (String(url).includes('/categories/')) return { status: 429, data: '' };
        return { status: 200, data: `<html><body>${XHAMSTER_FIXTURE}</body></html>` };
    };
    const res = await adult.search('xhamster', 'bangladeshi_bhabhi', { httpGet: get, categorySlug: 'bangladeshi' });
    assert.equal(res.ok, true, 'a challenged category must NOT fail-fast — the search URL is tried');
    assert.equal(res.results.length, 2);
    assert.equal(res.source, 'category-fallback');
    adult.resetSiteStateForTests();
});

test('A4.2/search-18: cooling returns carry the remaining time (P0-5/P1-9)', async () => {
    adult.resetSiteStateForTests();
    const shellGet = async () => ({ status: 200, data: SHELL_HTML });
    const first = await adult.search('xhamster', 'bangladeshi', { httpGet: shellGet });
    assert.equal(first.ok, false);
    assert.equal(first.error, 'challenge');
    assert.equal(adult.isCooling('xhamster'), true, 'the shell must start the 5-minute cooling');
    const second = await adult.search('xhamster', 'bangladeshi', { httpGet: shellGet });
    assert.equal(second.ok, false);
    assert.equal(second.error, 'cooling');
    assert.ok(Number(second.coolingMs) > 0 && Number(second.coolingMs) <= 5 * 60 * 1000, 'coolingMs must be a positive remainder ≤ 5 min');
    adult.resetSiteStateForTests();
});

test('A4.2/search-19: form rotation reaches the single-token form (P0-4)', async () => {
    adult.resetSiteStateForTests();
    const seen = [];
    const get = async (url) => {
        seen.push(String(url));
        if (String(url).includes('/search/bhabhi')) return { status: 200, data: `<html><body>${XHAMSTER_FIXTURE}</body></html>` };
        return { status: 200, data: SHELL_HTML };
    };
    const res = await adult.search('xhamster', 'bangladeshi_bhabhi', { httpGet: get });
    assert.equal(res.ok, true, 'the third form (single token) must rescue two shelled forms');
    assert.equal(res.results.length, 2);
    assert.ok(seen.some((u) => u.includes('bangladeshi%20bhabhi')), 'space form tried');
    assert.ok(seen.some((u) => u.includes('bangladeshi_bhabhi')), 'underscore form tried');
    assert.ok(seen.some((u) => u.includes('/search/bhabhi')), 'single-token form tried');
    adult.resetSiteStateForTests();
});

test('A4.2/search-20: a single-token query fetches once — no duplicate form (P0-4)', async () => {
    adult.resetSiteStateForTests();
    let fetches = 0;
    const get = async () => { fetches += 1; return { status: 200, data: SHELL_HTML }; };
    const res = await adult.search('xhamster', 'bhabhi', { httpGet: get });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'challenge');
    assert.equal(fetches, 1, 'space == underscore == single-token for one word — one fetch, not three');
    adult.resetSiteStateForTests();
});

test('A4.2/search-21: xhamster cooling never blocks an xnxx search (P2-11)', async () => {
    adult.resetSiteStateForTests();
    const shellGet = async () => ({ status: 200, data: SHELL_HTML });
    const first = await adult.search('xhamster', 'bangladeshi', { httpGet: shellGet });
    assert.equal(first.ok, false);
    assert.equal(first.error, 'challenge');
    assert.equal(adult.isCooling('xhamster'), true, 'xhamster is cooling');
    assert.equal(adult.isCooling('xnxx'), false, 'xnxx has its own siteState');
    const res = await adult.search('xnxx', 'bangladeshi_bhabhi', { httpGet: async () => ({ status: 200, data: XNXX_FIXTURE }) });
    assert.equal(res.ok, true, 'xnxx searches while xhamster cools');
    assert.equal(res.results.length, 2);
    adult.resetSiteStateForTests();
});
