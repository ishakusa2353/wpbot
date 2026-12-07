'use strict';
/**
 * movielinkbd suggestions — YouTube-style "more like this" inside the
 * .movie drawer (Prime's order, tricks audit design §"DESIGN").
 *
 * Data sources (proven, in order):
 *  1. Primary — the "Also Download" rail on the CURRENT movie page
 *     (30 `.movie-card` entries, static HTML, no extra fetch).
 *  2. Top-up — `/filter` when the rail yields <3 usable movies
 *     (`/filter?genre[]=<first genre>` then `&yr[]=<year>`).
 *  3. Last resort — popular-in-category (NOT built here: the popular
 *     shard / live-popular lists are series-heavy; a series must never
 *     be shown as a "movie suggestion" without its type marked).
 *
 * Ranking: same genre → same year → same language → popular.
 * Inside a tier: higher ⭐ rating first, then higher
 * `recommended_percent` (vote JSON), then rail order.
 * Exclude: the current movie, titles already shown, duplicates (slug).
 * Cap: 8 (mirrors the site's own MAX_VISIBLE = 8).
 *
 * Pure functions (fixture-tested) + one small HTTP client
 * (`filterTopUp`). No require of movieLink — no cycle.
 */

const MOVIELINKBD_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SUGGESTION_CAP = 8;
const RAIL_MIN_USABLE = 3;

function stripTags(s) {
    return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function unescapeHref(s) {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'");
}

/**
 * One `.movie-card` block → { title, slug, poster, rating, quality,
 * language, type }. Missing fields are omitted, never filler.
 * Card shape (audit, Trick 7): title link `/movie/…` (or /series/,
 * /drama/), poster in `data-src` (img.movielinkapp.com), rating badge
 * `⭐7`, quality (WEB-DL / 4K WEB-DL / Blu-Ray), language, type.
 */
function parseMovieCard(block) {
    const text = String(block || '');
    const links = [...text.matchAll(/<a[^>]*href="(\/(movie|series|drama|download18plus)\/[a-z0-9][a-z0-9-]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
    if (!links.length) return null;
    // Prefer the link whose text IS the title (the poster link wraps only an <img>).
    const link = links.find((l) => stripTags(l[3]).replace(/\s*\(\d{4}\)\s*$/, '').trim()) || links[0];
    const title = stripTags(link[3]).replace(/\s*\(\d{4}\)\s*$/, '').trim();
    if (!title) return null;
    const slug = link[1].replace(/^\//, '');
    const type = link[2] === 'download18plus' ? 'download18plus' : link[2];
    const img = /<img[^>]*(?:data-src|src)="([^"]+)"[^>]*>/i.exec(text);
    const poster = img ? unescapeHref(img[1]) : '';
    const ratingM = /⭐\s*([\d.]+)/.exec(text);
    const rating = ratingM ? Number(ratingM[1]) : null;
    const qualityM = /\b(4K WEB-DL|WEB-DL|Blu-Ray|BluRay|HDTC|HD|CAM)\b/i.exec(text);
    const quality = qualityM ? qualityM[1] : '';
    const langM = /\b(Dual\s*\[[^\]]+\]|Bangla|Hindi Dubbed|Hindi|English|Chinese|Tamil|Telugu|Malayalam|Kannada|Marathi|Punjabi|Korean|Japanese)\b/i.exec(text);
    const language = langM ? langM[1].replace(/\s+/g, ' ').trim() : '';
    return { title, slug, poster, rating, quality, language, type };
}

/**
 * The "Also Download" rail: every `.movie-card` on the movie page.
 * Splits on the card container so nested markup inside a card does
 * not swallow the next one. Returns [] when there is no rail.
 */
function parseAlsoDownloadRail(html) {
    const text = String(html || '');
    const parts = text.split(/<div[^>]*class="[^"]*movie-card[^"]*"[^>]*>/i);
    if (parts.length < 2) return [];
    const out = [];
    for (let i = 1; i < parts.length; i++) {
        const card = parseMovieCard(parts[i]);
        if (card) out.push(card);
    }
    return out;
}

/**
 * The embedded community verdict JSON on the movie page:
 * {"recommended_percent":67,"total":3,...} → { recommendedPercent, total }
 * or null when absent. (L6: the JSON is server-rendered, still present.)
 */
function parseVoteJson(html) {
    const text = String(html || '');
    const rp = /"recommended_percent"\s*:\s*(\d+)/.exec(text);
    if (!rp) return null;
    const total = /"total"\s*:\s*(\d+)/.exec(text);
    return { recommendedPercent: Number(rp[1]), total: total ? Number(total[1]) : 0 };
}

/** `/filter` page → movie cards (same parser as the rail). */
function parseFilterPage(html) {
    return parseAlsoDownloadRail(html);
}

function defaultHttpGet() {
    return require('axios').get;
}

async function httpGetText(url, { httpGet, referer, timeoutMs = 15000 } = {}) {
    const get = httpGet || defaultHttpGet();
    const res = await get(url, {
        timeout: timeoutMs,
        maxRedirects: 5,
        validateStatus: (s) => s >= 200 && s < 400,
        headers: {
            'User-Agent': MOVIELINKBD_UA,
            Accept: 'text/html,application/json,*/*;q=0.8',
            ...(referer ? { Referer: referer } : {}),
        },
    });
    return { status: Number(res?.status) || 0, data: res?.data };
}

/**
 * `/filter` top-up: first genre of the current movie, then year as a
 * second pass. Returns movie-type cards only (never download18plus).
 * Never throws — [] on any failure (top-up is optional by design).
 */
async function filterTopUp({ httpGet, base, genre, year } = {}) {
    const origin = String(base || '').replace(/\/$/, '');
    if (!origin) return [];
    const g = String(genre || '').trim().toLowerCase().replace(/[^a-z]/g, '');
    if (!g) return [];
    const out = [];
    const seen = new Set();
    const tries = [`${origin}/filter?genre[]=${encodeURIComponent(g)}`];
    if (year) tries.push(`${origin}/filter?genre[]=${encodeURIComponent(g)}&yr[]=${encodeURIComponent(String(year))}`);
    for (const url of tries) {
        try {
            const { data } = await httpGetText(url, { httpGet, referer: `${origin}/` });
            for (const card of parseFilterPage(data)) {
                if (card.type !== 'movie' || seen.has(card.slug)) continue;
                seen.add(card.slug);
                out.push(card);
            }
        } catch {}
        if (out.length >= SUGGESTION_CAP) break;
    }
    return out;
}

/**
 * Rank suggestions. `current`: { slug, genre, year, language }.
 * `rail`: cards from the current page. `filterResults`: /filter top-up
 * cards. `shownSlugs`: slugs already in the search results.
 * `vote`: { recommendedPercent, total } of the CURRENT movie (unused
 * for ranking others — kept for future per-card vote data).
 * Returns at most 8 cards, each with `_tier` (1 genre / 2 year /
 * 3 language / 4 popular). Never the current movie, never a dupe,
 * never a shown title, never a non-movie type.
 */
function rankSuggestions({ current, rail = [], filterResults = [], shownSlugs = [] } = {}) {
    const cur = current || {};
    const curSlug = String(cur.slug || '').replace(/^\//, '');
    const curGenre = String(cur.genre || '').split(',')[0].trim().toLowerCase();
    const curYear = String(cur.year || '').trim();
    const curLang = String(cur.language || '').trim().toLowerCase();
    const shown = new Set((shownSlugs || []).map((s) => String(s).replace(/^\//, '')));
    const seen = new Set();
    if (curSlug) seen.add(curSlug);
    const pool = [];
    const pushCard = (card, source) => {
        if (!card || !card.slug) return;
        const slug = String(card.slug).replace(/^\//, '');
        if (seen.has(slug) || shown.has(slug)) return;
        if (card.type && card.type !== 'movie') return;
        seen.add(slug);
        pool.push({ ...card, slug, _source: source });
    };
    for (const c of rail) pushCard(c, 'rail');
    for (const c of filterResults) pushCard(c, 'filter');
    const genreOf = (c) => String(c.genre || '').split(',')[0].trim().toLowerCase();
    const tierOf = (c) => {
        if (curGenre && genreOf(c) && genreOf(c) === curGenre) return 1;
        if (curYear && String(c.year || '') === curYear) return 2;
        if (curLang && String(c.language || '').trim().toLowerCase() === curLang) return 3;
        return 4;
    };
    const ratingOf = (c) => (typeof c.rating === 'number' && Number.isFinite(c.rating) ? c.rating : -1);
    pool.forEach((c) => { c._tier = tierOf(c); });
    pool.sort((a, b) => {
        if (a._tier !== b._tier) return a._tier - b._tier;
        if (ratingOf(a) !== ratingOf(b)) return ratingOf(b) - ratingOf(a);
        return 0; // stable sort keeps rail order inside a tier
    });
    return pool.slice(0, SUGGESTION_CAP);
}

module.exports = {
    SUGGESTION_CAP,
    RAIL_MIN_USABLE,
    stripTags,
    parseMovieCard,
    parseAlsoDownloadRail,
    parseVoteJson,
    parseFilterPage,
    filterTopUp,
    rankSuggestions,
};
