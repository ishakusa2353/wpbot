'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — adult-video site resolvers
 * (xhamster.com + xnxx.com) + smart search / ranking.
 *
 * Public pages only — no account, no login, no cookies, no age-gate
 * bypass beyond a plain Accept of the public page. Both sites serve
 * video as HLS (m3u8); ffmpeg remuxes/transcodes to MP4 (toWhatsAppMp4).
 * No yt-dlp path for these sites; no video file is downloaded at search
 * time (metadata + thumb URL only, until the user picks).
 *
 * PROBE RESULTS (2026-12-03, plain curl + browser UA from this VM —
 * the Railway container's egress may differ; the named failures below
 * cover that case at runtime):
 *  - xnxx search/category pages: HTTP 200, STATIC HTML. Structure:
 *    `.thumb-block` > `.thumb img[data-src]` (thumb) +
 *    `.thumb-under p a` (title + /video-<eid>/<slug>) +
 *    `.metadata .right` ("3.9M" before the eye icon) + "10min" duration
 *    + `.video-hd` (presence + "1080p" text). Video page: 200,
 *    `setVideoHLS('<master m3u8>')` + `setVideoUrlHigh/Low` (direct MP4s).
 *    Master m3u8 = standard multivariant (250p/360p/480p/720p/1080p).
 *  - xhamster search: HTTP 200, URL `xhamster.com/search/<query>`
 *    (VERIFIED — the design had it unverified) + `?page=N` pagination.
 *    Listings ARE in the static HTML (`.video-thumb[data-video-id]`
 *    cards + hydrated JSON), despite the "JavaScript is required" shell
 *    text. Card: `.video-thumb-info__name` (title),
 *    `a[data-role="thumb-link"]` (page URL), `img` src (thumb webp),
 *    `[data-role="video-duration"]` ("05:19"), `.video-thumb-views`
 *    ("517.6K views"). JSON objects carry pageURL/thumbURL/views/
 *    duration-seconds. NO HD signal anywhere on the search page (DOM or
 *    JSON) — xhamster results report isHd:false (honest unknown; the
 *    delivered video's card shows the real resolved variant quality).
 *    Category pages: `xhamster.com/categories/<slug>` — 200, same cards.
 *    Video page: 200 (first attempt returned empty — transient; retry
 *    with Referer + Accept headers worked), master m3u8 with
 *    `_TPL_.av1.mp4.m3u8` template + variants 144p–1080p, plus one direct
 *    `480p.h264.mp4` link. Mobile host 301-redirects to desktop.
 *  - Neither site challenged the VM egress (no 403/429/captcha in any
 *    probe). If Railway's egress IS challenged, the named failures
 *    ('challenge' / 'blocked') apply — never a silent hang, never a
 *    solver/proxy/login.
 *
 * PRIVACY: no log line in this module ever carries a query, title, or
 * page URL — attempt logs carry site/status/ms/results only.
 */

const { URL } = require('node:url');

const cheerio = (() => {
    try { return require('cheerio'); } catch { return null; }
})();
const apkMatch = (() => {
    try { return require('./apkMatch'); } catch { return null; }
})();

const XNXX_ORIGIN = 'https://www.xnxx.com';
const XHAMSTER_ORIGIN = 'https://xhamster.com';
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 15000;
const MIN_REQUEST_GAP_MS = 1000;
const MAX_NETWORK_RETRIES = 2;
const COOLDOWN_CHALLENGE_MS = 5 * 60 * 1000;
const COOLDOWN_REPEATED_FAIL_MS = 2 * 60 * 1000;

// ── Bengali → site slug term map (design §3.3 starter set) ─────────────
// Grows ONLY by build-time additions (Prime names a word, the next unit
// adds the mapping + a test). Never guesses a mapping it does not contain.
// "ছোট" is deliberately UNMAPPED (ambiguous — §6.11).
const BN_TERM_MAP = Object.freeze({
    'বাংলাদেশ': 'bangladeshi',
    'বাংলাদেশি': 'bangladeshi',
    'ভারত': 'indian',
    'ভারতীয়': 'indian',
    'পাকিস্তান': 'pakistani',
    'পাকিস্তানি': 'pakistani',
    'কোরিয়া': 'korean',
    'কোরিয়ান': 'korean',
    'জাপান': 'japanese',
    'জাপানি': 'japanese',
    'এশিয়া': 'asian',
    'এশিয়ান': 'asian',
    'আরব': 'arab',
    'আরবি': 'arab',
    'আমেরিকা': 'american',
    'আমেরিকান': 'american',
    'ব্রিটিশ': 'british',
    'ইংল্যান্ড': 'british',
    'রাশিয়া': 'russian',
    'রাশিয়ান': 'russian',
    'জার্মানি': 'german',
    'জার্মান': 'german',
    'ভাবি': 'bhabhi',
    'স্টেপ মম': 'stepmom',
    'সৎ মা': 'stepmom',
    'মা': 'mom',
    'বউ': 'wife',
    'বড়': 'big',
});

const COUNTRY_SLUGS = Object.freeze(new Set([
    'bangladeshi', 'indian', 'pakistani', 'korean', 'japanese', 'asian',
    'arab', 'american', 'british', 'russian', 'german', 'canadian', 'dutch',
]));

// xhamster category slugs verified as listed category names (§1.4).
const XHAMSTER_CATEGORIES = Object.freeze(new Set([
    'bangladeshi', 'indian', 'pakistani', 'korean', 'japanese', 'asian',
    'arab', 'canadian', 'german', 'dutch', 'amateur', 'mature', 'old-young',
    'lesbian', 'anal', 'granny', '18-year-old', 'mom', 'milf', 'big-tits',
    'big-natural-tits', 'teen', 'cum-in-mouth', 'bdsm', 'porn-for-women',
    'russian', 'vintage', 'hairy', 'brutal-sex',
]));

// ── small pure helpers ──────────────────────────────────────────────────

function slugifyToken(s) {
    return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function parseViews(text) {
    const s = String(text || '').trim().replace(/,/g, '');
    if (!s) return 0;
    const m = /^([\d.]+)\s*([kKmM])?\b/.exec(s);
    if (!m) {
        const n = parseInt(s.replace(/\D/g, ''), 10);
        return Number.isFinite(n) ? n : 0;
    }
    const v = parseFloat(m[1]) || 0;
    const mult = m[2] === 'M' || m[2] === 'm' ? 1000000 : (m[2] === 'K' || m[2] === 'k' ? 1000 : 1);
    return Math.round(v * mult);
}

function parseDurationXnxx(text) {
    const s = String(text || '').trim().toLowerCase();
    if (!s) return 0;
    const hm = /(\d+)\s*h(?:ours?)?\s*(\d+)\s*min/.exec(s);
    if (hm) return Number(hm[1]) * 3600 + Number(hm[2]) * 60;
    const mm = /(\d+)\s*min/.exec(s);
    if (mm) return Number(mm[1]) * 60;
    const sm = /(\d+)\s*sec/.exec(s);
    if (sm) return Number(sm[1]);
    return 0;
}

function parseDurationHMS(text) {
    const s = String(text || '').trim();
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s);
    if (!m) return 0;
    const h = m[1] ? Number(m[1]) : 0;
    return h * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function formatViews(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(v);
}

function formatDuration(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
}

function normalizeTitle(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
}

function titleTokens(title) {
    return normalizeTitle(title).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Translate a raw query: Bengali tokens → site slugs (longest-match
 * first: two-word phrases before single words). Returns
 * { tokens: [slugs/kept words in order], unmapped: [Bengali tokens],
 *   country: slug|null }.
 * Unmapped tokens are kept VERBATIM for the site-search fallback AND
 * reported, so the handler can tell the user which word it could not
 * translate — never a silent wrong result.
 */
function translateQuery(rawQuery) {
    const words = String(rawQuery || '').trim().split(/\s+/).filter(Boolean);
    const tokens = [];
    const unmapped = [];
    let country = null;
    let i = 0;
    while (i < words.length) {
        const two = `${words[i]} ${words[i + 1] || ''}`.trim();
        if (i + 1 < words.length && BN_TERM_MAP[two]) {
            tokens.push(BN_TERM_MAP[two]);
            if (!country && COUNTRY_SLUGS.has(BN_TERM_MAP[two])) country = BN_TERM_MAP[two];
            i += 2;
            continue;
        }
        const one = words[i];
        if (BN_TERM_MAP[one]) {
            tokens.push(BN_TERM_MAP[one]);
            if (!country && COUNTRY_SLUGS.has(BN_TERM_MAP[one])) country = BN_TERM_MAP[one];
        } else if (/[\u0980-\u09FF]/.test(one)) {
            unmapped.push(one);
            tokens.push(one);
        } else {
            tokens.push(slugifyToken(one) || one.toLowerCase());
        }
        i += 1;
    }
    return { tokens, unmapped, country };
}

// ── site HTML parsers (pure: HTML string in, results out) ──────────────

/**
 * xnxx search page → results. Cheerio first; the §1.1 regexes are the
 * fallback when cheerio finds no thumb-block (layout drift).
 * Result: { title, pageUrl, thumbUrl, durationSec, views, isHd,
 *           quality, uploader, site: 'xnxx' }.
 */
function parseXnxxSearch(html) {
    const out = [];
    const src = String(html || '');
    if (!src) return out;
    if (cheerio) {
        try {
            const $ = cheerio.load(src);
            $('.thumb-block').each((_, el) => {
                const $el = $(el);
                const $link = $el.find('.thumb-under p a').first();
                const title = normalizeTitle($link.text() || $link.attr('title') || '');
                const href = $link.attr('href') || $el.find('.thumb a').first().attr('href') || '';
                if (!title || !href) return;
                const pageUrl = href.startsWith('http') ? href : `${XNXX_ORIGIN}${href.startsWith('/') ? '' : '/'}${href}`;
                const $img = $el.find('.thumb img').first();
                const thumbUrl = $img.attr('data-src') || $img.attr('src') || '';
                const metaText = $el.find('.metadata').text() || '';
                const rightText = $el.find('.metadata .right').first().text() || '';
                const views = parseViews(rightText);
                const durationSec = parseDurationXnxx(metaText);
                const $hd = $el.find('.video-hd');
                const quality = normalizeTitle($hd.text().replace(/-/g, '').trim());
                const uploader = normalizeTitle($el.find('.uploader .name').first().text() || '');
                out.push({
                    title, pageUrl, thumbUrl,
                    durationSec, views,
                    isHd: $hd.length > 0,
                    quality: /^\d+p$/i.test(quality) ? quality.toLowerCase() : '',
                    uploader, site: 'xnxx',
                });
            });
            if (out.length) return out;
        } catch {}
    }
    // Regex fallback (§1.1): /<a href="\/(video-[^"]+)" title="([^"]+)"/.
    const seen = new Set();
    const re = /<a href="(\/video-[^"]+)"[^>]*title="([^"]+)"/g;
    let m;
    while ((m = re.exec(src)) !== null && out.length < 40) {
        const pageUrl = `${XNXX_ORIGIN}${m[1]}`;
        if (seen.has(pageUrl)) continue;
        seen.add(pageUrl);
        out.push({
            title: normalizeTitle(m[2]), pageUrl, thumbUrl: '',
            durationSec: 0, views: 0, isHd: false, quality: '',
            uploader: '', site: 'xnxx',
        });
    }
    return out;
}

/**
 * xhamster search/category page → results. DOM cards first
 * (`.video-thumb[data-video-id]`); the hydrated JSON objects
 * (pageURL/views/duration) are MERGED in for cards the DOM missed —
 * the DOM yields only cards WITH a name element (7 of 51 on a
 * category page, audit §1.3) — deduped by pageUrl. A4.1 recall fix.
 */
function parseXhamsterSearch(html) {
    const out = [];
    const src = String(html || '');
    if (!src) return out;
    const seen = new Set();
    if (cheerio) {
        try {
            const $ = cheerio.load(src);
            $('.video-thumb[data-video-id]').each((_, el) => {
                const $el = $(el);
                const $name = $el.find('.video-thumb-info__name').first();
                const title = normalizeTitle($name.text() || $name.attr('title') || '');
                const $link = $el.find('a[data-role="thumb-link"]').first();
                const href = $link.attr('href') || $name.attr('href') || '';
                if (!title || !href) return;
                const pageUrl = href.startsWith('http') ? href : `${XHAMSTER_ORIGIN}${href.startsWith('/') ? '' : '/'}${href}`;
                if (seen.has(pageUrl)) return;
                seen.add(pageUrl);
                const $img = $el.find('img.thumb-image-container__image').first();
                const thumbUrl = $img.attr('src') || $img.attr('data-src') || '';
                const durText = $el.find('[data-role="video-duration"]').first().text() || '';
                const durationSec = parseDurationHMS(durText);
                const viewsText = $el.find('.video-thumb-views').first().text() || '';
                const views = parseViews(viewsText);
                const uploader = normalizeTitle($el.find('.video-uploader__name').first().text() || '');
                out.push({
                    title, pageUrl, thumbUrl,
                    durationSec, views,
                    // No HD signal exists on xhamster search pages (probe
                    // 2026-12-03: DOM + JSON both) — false = unknown, never guessed.
                    isHd: false, quality: '',
                    uploader, site: 'xhamster',
                });
            });
            // A4.1: NO early return — the JSON scan below merges the
            // cards the DOM missed (name-less cards are skipped above).
        } catch {}
    }
    // JSON fallback: hydrated objects with pageURL + views + duration.
    // Object layout (probe 2026-12-03): {"id":…,"duration":331,"title":"…",
    // "pageURL":"…","thumbURL":"…","views":517577,"landing":{…}} — title and
    // duration sit BEFORE pageURL, views AFTER it. Scan both directions.
    try {
        const re = /"pageURL":"(https:\/\/xhamster\.com\/videos\/[^"]+)"/g;
        let m;
        while ((m = re.exec(src)) !== null && out.length < 40) {
            const pageUrl = m[1];
            if (seen.has(pageUrl)) continue;
            seen.add(pageUrl);
            const back = src.slice(Math.max(0, m.index - 2000), m.index);
            const fwd = src.slice(m.index, m.index + 600);
            const titleM = /"title":"((?:[^"\\]|\\.){1,200})"/.exec(back);
            const durM = /"duration":(\d+)/.exec(back);
            const viewsM = /"views":(\d+)/.exec(fwd);
            const thumbM = /"thumbURL":"(https:[^"]+)"/.exec(fwd);
            const title = titleM ? normalizeTitle(titleM[1].replace(/\\"/g, '"')) : '';
            if (!title) continue;
            out.push({
                title, pageUrl,
                thumbUrl: thumbM ? thumbM[1] : '',
                durationSec: durM ? Number(durM[1]) : 0,
                views: viewsM ? Number(viewsM[1]) : 0,
                isHd: false, quality: '', uploader: '', site: 'xhamster',
            });
        }
        return out;
    } catch {
        return out;
    }
}

/** Parse a master m3u8 (text) → variants [{url, height, bandwidth}] desc. */
function parseM3u8Variants(m3u8Text, baseUrl) {
    const out = [];
    const lines = String(m3u8Text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const inf = /^#EXT-X-STREAM-INF:(.*)$/.exec(lines[i].trim());
        if (!inf) continue;
        const attrs = inf[1];
        const bw = /BANDWIDTH=(\d+)/.exec(attrs);
        const res = /RESOLUTION=(\d+)x(\d+)/.exec(attrs);
        const rel = (lines[i + 1] || '').trim();
        if (!rel || rel.startsWith('#')) continue;
        let url = rel;
        try { url = new URL(rel, baseUrl).toString(); } catch {}
        out.push({
            url,
            height: res ? Number(res[2]) : 0,
            bandwidth: bw ? Number(bw[1]) : 0,
        });
    }
    out.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    return out;
}

/**
 * xnxx video page → { hls, mp4High, mp4Low, thumbUrl }.
 * HLS is primary; the direct MP4s are the fallback.
 */
function parseXnxxVideoPage(html) {
    const src = String(html || '');
    const hls = /setVideoHLS\('([^']+)'\)/.exec(src)?.[1] || '';
    const mp4High = /setVideoUrlHigh\('([^']+)'\)/.exec(src)?.[1] || '';
    const mp4Low = /setVideoUrlLow\('([^']+)'\)/.exec(src)?.[1] || '';
    const thumb = /data-src="([^"]+)"|poster="([^"]+)"/.exec(src);
    return { hls, mp4High, mp4Low, thumbUrl: thumb?.[1] || thumb?.[2] || '' };
}

/**
 * xhamster video page → { m3u8, mp4s: [urls] }.
 * The master m3u8 carries a _TPL_ template (variants inside the playlist).
 */
function parseXhamsterVideoPage(html) {
    const src = String(html || '');
    const m3u8 = /https:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/.exec(src)?.[0] || '';
    const mp4s = [];
    const re = /https:\/\/[^"'\\\s]+\.h264\.mp4[^"'\\\s]*/g;
    let m;
    while ((m = re.exec(src)) !== null && mp4s.length < 5) {
        if (!mp4s.includes(m[0])) mp4s.push(m[0]);
    }
    return { m3u8, mp4s };
}

// ── fetching (axios, polite, named failures) ─────────────────────────────

const siteState = {
    // fails = consecutive FETCH failures (reset by a successful fetch).
    // parseFails = consecutive parse-0 failures on fetched pages —
    // a successful fetch RESETS `fails`, so it can never count
    // parse-0s; the parse streak drives parse-0 cooling instead.
    xhamster: { lastAt: 0, coolingUntil: 0, fails: 0, parseFails: 0 },
    xnxx: { lastAt: 0, coolingUntil: 0, fails: 0, parseFails: 0 },
};

function _logAttempt(site, status, ms, extra = '') {
    try { console.log(`[XH] attempt site=${site} status=${status} ms=${ms}${extra ? ` ${extra}` : ''}`); } catch {}
}

function isCooling(site) {
    const st = siteState[site];
    return st ? Date.now() < st.coolingUntil : false;
}

// A4.2 P0-5/P1-9 — how much of the cooling is left (ms), for the
// failReplyFor wait line and the [XH] log. 0 when not cooling.
function coolingRemainingMs(site) {
    const st = siteState[site];
    return st ? Math.max(0, (st.coolingUntil || 0) - Date.now()) : 0;
}

function recordSiteSuccess(site) {
    const st = siteState[site];
    if (st) { st.fails = 0; st.coolingUntil = 0; }
}

function recordSiteFailure(site, kind) {
    const st = siteState[site];
    if (!st) return;
    st.fails += 1;
    if (kind === 'challenge' || kind === 'blocked' || kind === 'forbidden') {
        st.coolingUntil = Date.now() + COOLDOWN_CHALLENGE_MS;
    } else if (st.fails >= 3) {
        st.coolingUntil = Date.now() + COOLDOWN_REPEATED_FAIL_MS;
    }
}

function resetSiteStateForTests() {
    for (const k of Object.keys(siteState)) {
        siteState[k] = { lastAt: 0, coolingUntil: 0, fails: 0, parseFails: 0 };
    }
}

async function _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

function _isChallengeHtml(html) {
    const s = String(html || '').slice(0, 2000).toLowerCase();
    return s.includes('captcha') || s.includes('are you a robot') || s.includes('bot detection')
        || s.includes('attention required') || s.includes('cloudflare') && s.includes('checking your browser');
}

/**
 * A4.1 — shell-page fingerprint. Xhamster sometimes answers a search
 * with a ~34KB age/verification shell (HTTP 200, 0 forms, 0 parseable
 * cards) instead of the ~360KB results page — and the SAME URL may
 * shell once and serve full results on the next fetch (probe
 * 2026-12-04: single-word URL shelled once, full 3× after; underscore
 * query shelled in the audit, full 321KB an hour later). A small page
 * with no <form> is a shell, not a layout change — a real results
 * page always carries its search form. Never keyword-scan the whole
 * body for 'captcha' (healthy pages mention it in the footer).
 */
function _looksLikeShell(html) {
    const s = String(html || '');
    if (s.length >= 50000) return false;
    return !/<form[\s>]/i.test(s);
}

/**
 * GET a public page. Returns { ok, html, status } or
 * { ok:false, error: 'challenge'|'blocked'|'forbidden'|'network'|'empty'|'layout-changed' }.
 * Never retries a 403/404/challenge (named failures); network errors get
 * up to 2 retries. ≥1s gap between requests to the same site.
 */
async function fetchPage(url, { site, httpGet = null, timeoutMs = REQUEST_TIMEOUT_MS, minLength = 500 } = {}) {
    const st = siteState[site] || { lastAt: 0, coolingUntil: 0, fails: 0 };
    if (Date.now() < st.coolingUntil) return { ok: false, error: 'cooling' };
    const gap = MIN_REQUEST_GAP_MS - (Date.now() - st.lastAt);
    if (gap > 0) await _sleep(gap);
    let get = httpGet;
    if (!get) {
        try { get = require('axios').get; } catch { return { ok: false, error: 'http-missing' }; }
    }
    const headers = {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Referer: site === 'xnxx' ? XNXX_ORIGIN : XHAMSTER_ORIGIN,
    };
    const t0 = Date.now();
    let lastErr = null;
    for (let attempt = 0; attempt <= MAX_NETWORK_RETRIES; attempt++) {
        try {
            const res = await get(url, { headers, timeout: timeoutMs, maxRedirects: 5, validateStatus: () => true });
            st.lastAt = Date.now();
            const status = Number(res?.status) || 0;
            const html = typeof res?.data === 'string' ? res.data : '';
            const ms = Date.now() - t0;
            if (status === 403) { recordSiteFailure(site, 'forbidden'); _logAttempt(site, 'forbidden', ms); return { ok: false, error: 'forbidden', status }; }
            if (status === 429) { recordSiteFailure(site, 'challenge'); _logAttempt(site, 'challenge', ms); return { ok: false, error: 'challenge', status }; }
            if (status === 404) { _logAttempt(site, 'not-found', ms); return { ok: false, error: 'not-found', status }; }
            if (status < 200 || status >= 400) { recordSiteFailure(site, 'network'); _logAttempt(site, `http-${status}`, ms); return { ok: false, error: 'network', status }; }
            if (!html || html.length < minLength) { recordSiteFailure(site, 'network'); _logAttempt(site, 'empty', ms); return { ok: false, error: 'empty', status }; }
            if (_isChallengeHtml(html)) { recordSiteFailure(site, 'challenge'); _logAttempt(site, 'challenge', ms); return { ok: false, error: 'challenge', status }; }
            recordSiteSuccess(site);
            _logAttempt(site, 'ok', ms, `bytes=${html.length}`);
            return { ok: true, html, status };
        } catch (err) {
            lastErr = err;
            const status = Number(err?.response?.status) || 0;
            if (status === 403 || status === 429) {
                recordSiteFailure(site, status === 429 ? 'challenge' : 'forbidden');
                _logAttempt(site, status === 429 ? 'challenge' : 'forbidden', Date.now() - t0);
                return { ok: false, error: status === 429 ? 'challenge' : 'forbidden', status };
            }
            if (attempt < MAX_NETWORK_RETRIES) { await _sleep(500 * (attempt + 1)); continue; }
        }
    }
    recordSiteFailure(site, 'network');
    _logAttempt(site, 'network', Date.now() - t0);
    return { ok: false, error: 'network', message: String(lastErr?.message || lastErr || '').slice(0, 80) };
}

function searchUrlFor(site, query, page = 1) {
    // A4.1: xhamster keeps spaces (encoded as %20) — the old
    // underscore-join re-joined the retry query, so the "space-form
    // retry" fetched the SAME underscore URL and could never rescue
    // the shell. xnxx keeps '_' (its pinned URL form).
    const q = String(query || '').trim().replace(/\s+/g, site === 'xnxx' ? '_' : ' ');
    if (site === 'xnxx') {
        // Page 1 = no suffix; page 2+ = /search/<q>/<page-1> (site's own
        // "Next" link form, probe 2026-12-03).
        return page <= 1 ? `${XNXX_ORIGIN}/search/${encodeURIComponent(q)}` : `${XNXX_ORIGIN}/search/${encodeURIComponent(q)}/${page - 1}`;
    }
    // xhamster: ?page=N (probe 2026-12-03: ?page=2/3/… links on page 1).
    return page <= 1 ? `${XHAMSTER_ORIGIN}/search/${encodeURIComponent(q)}` : `${XHAMSTER_ORIGIN}/search/${encodeURIComponent(q)}?page=${page}`;
}

/**
 * A4.2 P0-4 — query forms for xhamster, in try order: the space form
 * (%20 — the healthy form per the 2026-12-04 probes), the underscore
 * form (the assembled slug), then the single last token (a one-word
 * query survives a two-word shell). Deduped — a single-token query
 * yields exactly one form, so it fetches once.
 */
function searchFormsFor(query) {
    const q = String(query || '').trim();
    const space = q.replace(/_/g, ' ');
    const under = q.replace(/\s+/g, '_');
    const tokens = q.split(/[_\s]+/).filter(Boolean);
    const single = tokens.length > 1 ? tokens[tokens.length - 1] : '';
    const forms = [];
    for (const f of [space, under, single]) if (f && !forms.includes(f)) forms.push(f);
    return forms.length ? forms : [q];
}

function categoryUrlFor(site, slug) {
    if (site === 'xnxx') return `${XNXX_ORIGIN}/search/${encodeURIComponent(slug)}`;
    return `${XHAMSTER_ORIGIN}/categories/${encodeURIComponent(slug)}`;
}

/**
 * Search one site. `query` is the ASSEMBLED slug query (translated).
 * Options: { page, httpGet, categorySlug } — when categorySlug is set,
 * the category page is fetched first (design §3.3 country resolution).
 * Returns { ok, results, source: 'search'|'category'|'category-fallback' }
 * or { ok:false, error } (named failure, never a throw for site errors).
 */
async function search(site, query, { page = 1, httpGet = null, categorySlug = null } = {}) {
    const s = site === 'xnxx' ? 'xnxx' : 'xhamster';
    if (isCooling(s)) return { ok: false, error: 'cooling', coolingMs: coolingRemainingMs(s) };
    const t0 = Date.now();
    if (categorySlug) {
        const catUrl = categoryUrlFor(s, categorySlug);
        const cat = await fetchPage(catUrl, { site: s, httpGet });
        if (cat.ok) {
            const results = s === 'xnxx' ? parseXnxxSearch(cat.html) : parseXhamsterSearch(cat.html);
            if (results.length) { siteState[s].parseFails = 0; return { ok: true, results, source: 'category' }; }
            // A4.1: log WHY the category path fell through — the live
            // .xh failure (17:39) had category AND search both at 0,
            // and without this line the Railway log cannot tell which.
            _logAttempt(s, 'category-empty', Date.now() - t0, `bytes=${cat.html.length} shell=${_looksLikeShell(cat.html)}`);
        } else if (cat.error === 'cooling') {
            // Cooling was already active before the category fetch —
            // the search URL would refuse too. Tell the caller how long.
            return { ok: false, error: 'cooling', coolingMs: coolingRemainingMs(s) };
        } else if (cat.error === 'challenge' || cat.error === 'forbidden') {
            // A4.2 P0-3 — a challenged/forbidden CATEGORY page must NOT
            // fail-fast: the search URL is a different URL with a
            // different fate. Log and fall through like category-empty.
            // NOTE: fetchPage already set the 5-min challenge cooling,
            // which would make the search fetch refuse without trying —
            // clear it so this ONE search attempt actually happens; the
            // search fetch re-sets cooling if IT challenges.
            _logAttempt(s, `category-${cat.error}`, Date.now() - t0, 'fall-through');
            siteState[s].coolingUntil = 0;
        } else {
            _logAttempt(s, `category-${cat.error}`, Date.now() - t0);
        }
        // Category page empty/unusable → fall through to full-query search.
    }
    // A4.2 P0-4 — form rotation (xhamster only; xnxx keeps its single
    // pinned '_' form). A shell is per-request AND per-form: the same
    // URL may shell once and serve full on the next fetch, and a
    // different form may serve while another shells — so rotate the
    // FORM as well as retrying (one retry assumed independent shells;
    // Railway-egress shells are correlated, so a bare retry is ~useless).
    // Every attempt is logged (form n/N, bytes, shell?) — the live
    // 22:19 failure showed 4 identical ~33KB fetches with no per-form
    // trace.
    const forms = s === 'xhamster' ? searchFormsFor(query) : [String(query)];
    let lastHtml = '';
    for (let i = 0; i < forms.length; i++) {
        const res = await fetchPage(searchUrlFor(s, forms[i], page), { site: s, httpGet });
        if (!res.ok) return { ok: false, error: res.error, status: res.status, coolingMs: res.error === 'cooling' ? coolingRemainingMs(s) : undefined };
        const results = s === 'xnxx' ? parseXnxxSearch(res.html) : parseXhamsterSearch(res.html);
        if (results.length) {
            siteState[s].parseFails = 0;
            return { ok: true, results, source: categorySlug ? 'category-fallback' : 'search' };
        }
        lastHtml = res.html;
        _logAttempt(s, 'search-empty', Date.now() - t0, `form=${i + 1}/${forms.length} bytes=${res.html.length} shell=${_looksLikeShell(res.html)}`);
    }
    // All forms parse-0: a shell is a challenge, never a layout change
    // (the LAST form's page decides — a full page served on a later
    // form means the site answered).
    if (_looksLikeShell(lastHtml)) { recordSiteFailure(s, 'challenge'); return { ok: false, error: 'challenge' }; }
    // Genuine parse-0 on a full page: record the failure too
    // (it never was — the same failure hammered forever).
    // A successful fetch resets the `fails` streak, so a
    // dedicated parse streak drives the cooling here.
    const pst = siteState[s];
    pst.parseFails = (pst.parseFails || 0) + 1;
    recordSiteFailure(s, 'layout-changed');
    if (pst.parseFails >= 3) pst.coolingUntil = Date.now() + COOLDOWN_REPEATED_FAIL_MS;
    return { ok: false, error: 'layout-changed' };
}

/**
 * Resolve a video page → playable streams.
 * Returns { ok, m3u8, variants: [{url,height,bandwidth}], mp4s: [urls],
 *           thumbUrl } or { ok:false, error: 'no-stream'|… }.
 * Variants are resolved absolute + sorted desc by height. The master
 * m3u8 itself is also returned (ffmpeg picks the best variant from it).
 */
async function resolveVideo(site, pageUrl, { httpGet = null } = {}) {
    const s = site === 'xnxx' ? 'xnxx' : 'xhamster';
    const res = await fetchPage(pageUrl, { site: s, httpGet });
    if (!res.ok) return { ok: false, error: res.error, status: res.status, coolingMs: res.error === 'cooling' ? coolingRemainingMs(s) : undefined };
    let m3u8 = '';
    let variants = [];
    let mp4s = [];
    let thumbUrl = '';
    if (s === 'xnxx') {
        const p = parseXnxxVideoPage(res.html);
        m3u8 = p.hls;
        thumbUrl = p.thumbUrl;
        if (p.mp4High) mp4s.push(p.mp4High);
        if (p.mp4Low) mp4s.push(p.mp4Low);
    } else {
        const p = parseXhamsterVideoPage(res.html);
        m3u8 = p.m3u8;
        mp4s = p.mp4s;
    }
    if (!m3u8 && !mp4s.length) return { ok: false, error: 'no-stream' };
    if (m3u8) {
        // Fetch the master playlist (small text) to list variants.
        // minLength is tiny on purpose: a master playlist is legitimately
        // short (~200 chars) — the 500-char HTML floor must not apply.
        const pl = await fetchPage(m3u8, { site: s, httpGet, minLength: 20 });
        if (pl.ok) {
            variants = parseM3u8Variants(pl.html, m3u8);
        } else {
            // Master fetch failed (token expired?) — the master URL itself
            // still works for ffmpeg (it picks the best variant), so keep
            // it as a single variant entry with unknown height.
            variants = [{ url: m3u8, height: 0, bandwidth: 0 }];
        }
    }
    return { ok: true, m3u8, variants, mp4s, thumbUrl };
}

// ── ranking (exact → close → related → never unrelated) ─────────────────

function _tokenOverlap(aTokens, bTokens) {
    const b = new Set(bTokens);
    let hit = 0;
    for (const t of aTokens) if (b.has(t)) hit += 1;
    return aTokens.length ? hit / aTokens.length : 0;
}

function _fuzzyClose(a, b) {
    if (!apkMatch?.damerauLevenshtein) return false;
    try { return apkMatch.damerauLevenshtein(String(a), String(b)) <= 2; } catch { return false; }
}

/**
 * Re-rank parsed results for a translated query.
 * `queryTokens`: the assembled slug tokens (from translateQuery).
 * `country`: country slug or null (results from the resolved category
 * get the country boost).
 * Tiers: 1 EXACT (all tokens in title/tags), 2 CLOSE (fuzzy ≤2 or ≥70%
 * overlap), 3 RELATED (shares a category/tag with the query, or the same
 * uploader as a tier-1/2 hit). Tier 4 (zero overlap, no shared
 * category/tag) is EXCLUDED — never padded with unrelated videos.
 * Within a tier: views desc → HD first → duration ≤30 min preferred.
 * Returns the ranked array (each result gains `tier`).
 */
function rankResults(results, queryTokens, { country = null, fromCategory = false } = {}) {
    const qTokens = (queryTokens || []).map((t) => String(t).toLowerCase()).filter(Boolean);
    const ranked = [];
    for (const r of results || []) {
        const tTokens = titleTokens(r.title);
        const tSet = new Set(tTokens);
        const allExact = qTokens.length > 0 && qTokens.every((t) => tSet.has(t));
        const overlap = _tokenOverlap(qTokens, tTokens);
        let tier = 0;
        if (allExact) tier = 1;
        else if (overlap >= 0.7) tier = 2;
        else if (qTokens.some((t) => tTokens.some((tt) => _fuzzyClose(t, tt)))) tier = 2;
        else if (fromCategory && country && overlap > 0) tier = 2;
        else if (overlap > 0) tier = 3;
        else tier = 0; // unrelated — excluded below
        // Country boost: a result from the resolved country category that
        // also matches a remaining token outranks a non-country close hit.
        const countryBoost = (fromCategory && country) ? 1 : 0;
        ranked.push({ ...r, tier, _overlap: overlap, _countryBoost: countryBoost });
    }
    // RELATED tier (3): shares a token with a tier-1/2 hit's title, or the
    // same uploader as a tier-1/2 hit. Zero-overlap + no shared tag stays 0.
    const topTitles = ranked.filter((r) => r.tier >= 1 && r.tier <= 2).map((r) => titleTokens(r.title));
    const topUploaders = new Set(ranked.filter((r) => r.tier >= 1 && r.tier <= 2).map((r) => (r.uploader || '').toLowerCase()).filter(Boolean));
    for (const r of ranked) {
        if (r.tier !== 0) continue;
        const sharesTitleToken = topTitles.some((tt) => tt.some((t) => titleTokens(r.title).includes(t) && qTokens.includes(t)));
        const sameUploader = r.uploader && topUploaders.has(String(r.uploader).toLowerCase());
        if (sharesTitleToken || sameUploader) r.tier = 3;
    }
    const kept = ranked.filter((r) => r.tier >= 1);
    kept.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (a._countryBoost !== b._countryBoost) return b._countryBoost - a._countryBoost;
        if ((b.views || 0) !== (a.views || 0)) return (b.views || 0) - (a.views || 0);
        if (!!b.isHd !== !!a.isHd) return b.isHd ? 1 : -1;
        const aShort = (a.durationSec || 0) > 0 && (a.durationSec || 0) <= 1800 ? 0 : 1;
        const bShort = (b.durationSec || 0) > 0 && (b.durationSec || 0) <= 1800 ? 0 : 1;
        if (aShort !== bShort) return aShort - bShort;
        return 0;
    });
    return kept.map(({ _overlap, _countryBoost, ...r }) => r);
}

/**
 * Quality ladder for delivery: ordered download candidates.
 * `variants`: [{url,height,bandwidth}] desc. `mp4s`: direct MP4 urls.
 * Order: best variant ≤720p first (720p default), then lower variants,
 * then direct MP4s as the last resort (they are low-quality only:
 * xnxx 240p/360p, xhamster 480p). Each entry: { url, height, label }.
 */
function qualityLadder(variants, mp4s) {
    const out = [];
    const vs = (variants || []).filter((v) => v?.url);
    const atOrBelow720 = vs.filter((v) => v.height > 0 && v.height <= 720);
    const best720 = atOrBelow720[0] || vs[0] || null;
    if (best720) out.push({ url: best720.url, height: best720.height, label: best720.height ? `${best720.height}p` : 'best' });
    for (const v of vs) {
        if (best720 && v.url === best720.url) continue;
        out.push({ url: v.url, height: v.height, label: v.height ? `${v.height}p` : 'variant' });
    }
    for (const u of mp4s || []) {
        if (u && !out.some((o) => o.url === u)) out.push({ url: u, height: 0, label: 'mp4' });
    }
    return out;
}

/** Filter a ranked set: { hdOnly, duration: 'short'|'medium'|'long'|null, sort: 'views'|'newest' }. */
function applyFilters(results, { hdOnly = false, duration = null, sort = 'views' } = {}) {
    let out = [...(results || [])];
    if (hdOnly) out = out.filter((r) => r.isHd);
    if (duration === 'short') out = out.filter((r) => (r.durationSec || 0) > 0 && r.durationSec < 600);
    else if (duration === 'medium') out = out.filter((r) => (r.durationSec || 0) >= 600 && r.durationSec <= 1800);
    else if (duration === 'long') out = out.filter((r) => (r.durationSec || 0) > 1800);
    if (sort === 'newest') out = [...out].reverse();
    return out;
}

module.exports = {
    BN_TERM_MAP,
    COUNTRY_SLUGS,
    XHAMSTER_CATEGORIES,
    XNXX_ORIGIN,
    XHAMSTER_ORIGIN,
    translateQuery,
    parseViews,
    parseDurationXnxx,
    parseDurationHMS,
    formatViews,
    formatDuration,
    parseXnxxSearch,
    parseXhamsterSearch,
    parseM3u8Variants,
    parseXnxxVideoPage,
    parseXhamsterVideoPage,
    searchUrlFor,
    categoryUrlFor,
    search,
    resolveVideo,
    rankResults,
    qualityLadder,
    applyFilters,
    isCooling,
    coolingRemainingMs,
    resetSiteStateForTests,
};
