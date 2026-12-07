'use strict';
/**
 * PRIME MONIR • Maya v8.0 movielinkbd — `.movie` resolver + downloader.
 *
 * PROVEN MECHANISM (deep trace 2026-12-03 19:44–19:50, re-verified live
 * 20:15–20:16 by the build — domain had ALREADY rotated to akrgcn):
 *
 *   1. Entry `https://fbhnxc.movielinkbd.de/` 302s to the CURRENT library
 *      subdomain (fbhnxc → 8werw2 → akrgcn in one day). NEVER hardcode
 *      the subdomain — resolve it per run from the entry redirect.
 *   2. Search = static JSON shards: `GET <base>/search-suggest/manifest?r=<30s bucket>`
 *      → `{v, count, shards}` → `GET <base>/search-suggest/<v>/<key>` where
 *      key = first 2 letters of the FIRST word (plus the last word's,
 *      unioned — live probe 20:20: shard `ru` HAS Rusty Blade, shard
 *      `bl` does NOT, so the "last word" derivation alone misses it).
 *      Rows are `[title, slug, poster, type, year, 0]`. `/search?q=` HTML
 *      has NO results (JS-loaded) — never scrape it.
 *   3. Movie page anchors carry the /file/ token OBFUSCATED:
 *      `<a data-dl="<base64>" data-ds="<hex seed>" data-dr="300">` —
 *      decoded by the page's own inline script with a trivial LCG-XOR
 *      (glibc LCG, seed = parseInt(data-ds, 16), `data-dr` warm-up rounds,
 *      then per byte advance + XOR bits 16–23). NO minting API, NO browser,
 *      NO ad clicks — the bot decodes the href directly. Tokens are fresh
 *      per render (never cache them) and 107 base64url chars starting "B".
 *   4. `/file/<T1>` has PLAIN hrefs: One Click / FSL / GP / Telegram
 *      (+ MP4 Download on some renders). One Click → `/file/<T2a>` →
 *      "Download [Fast Cloud] BEST" = presigned R2 URL (48h expiry) +
 *      TURBO = fnckcdn mirror. FSL → the SAME fnckcdn URL as TURBO.
 *      MP4 branch → `/file/<T2mp4>` → R2 `/stream.mp4` (same object,
 *      better extension). GP is a LAST-RESORT mirror only: the page's
 *      `data-g` anchor decodes (repeating-key XOR, key from the page)
 *      to `/go/<token>`, requested ONCE immediately with the mlbd_gk
 *      cookie + browser headers → googleusercontent. GP is flaky
 *      (1-in-3 live) — never the primary. Telegram is a t.me file-bot
 *      link, not a download.
 *      Mirror ladder: MP4 /stream.mp4 → TURBO (fnckcdn) → R2 /main → GP.
 *      Same-day R2 URLs may be reused (object + X-Amz-Date key) with a
 *      mandatory 1-byte Range check on every cache hit.
 *   5. HLS fallback: movie page → WATCH ONLINE iframe `/p/<token>` →
 *      `window.__PD2` master playlist → variant pick → ffmpeg remux.
 *      Used only when the whole /file/ chain fails.
 *   5. R2 liveness: Range GET bytes=0-0 → 206 (verified live, 1 byte).
 *
 * LOAD-BEARING DETAILS (found by live re-verification, 20:16):
 *   - Download labels contain NESTED tags (`<b><i/> Download [480p …]`),
 *     so the anchor regex must allow inner HTML and strip tags.
 *   - Extracted hrefs are HTML-escaped (`&amp;`) — unescape BEFORE use,
 *     or the R2 signature fails (400 InvalidArgument "Authorization").
 *   - The movie id in the URL rotates (slug 302s to a fresh id) — follow
 *     redirects, never hardcode an id.
 *
 * LOGGING: `[movie]` lines carry shapes only — query, slug, quality,
 * host names, sizes. NEVER a /file/ token, NEVER a presigned URL or
 * its query string.
 *
 * NO cookies, NO login, NO captcha, NO bot check anywhere in the chain.
 * No secrets in this file: no token, no key, no credential of any kind.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const netGuard = (() => {
    try { return require('../core/netGuard'); } catch { return null; }
})();

const governor = (() => {
    try { return require('./resourceGovernor'); } catch { return null; }
})();

const apkEngine = (() => {
    try { return require('./apkEngine'); } catch { return null; }
})();

const mlbdCrypto = (() => {
    try { return require('./mlbdCrypto'); } catch { return null; }
})();

const movieSuggest = (() => {
    try { return require('./movieSuggest'); } catch { return null; }
})();

const ffmpegMod = (() => {
    try { return require('./ffmpeg'); } catch { return null; }
})();

// The tier sizes are the bot's established media tiers (apkEngine):
// Tier 1 <= 450MB direct; Tier 2 450MB–1.8GB direct + watchdog;
// Tier 3 > 1.8GB — no download, link card only.
const tierFor = (apkEngine && typeof apkEngine.tierFor === 'function')
    ? apkEngine.tierFor
    : (n) => (Number(n) <= 0 ? 1 : Number(n) <= 450 * 1024 * 1024 ? 1 : Number(n) <= 1800 * 1024 * 1024 ? 2 : 3);
const preflightHead = (apkEngine && typeof apkEngine.preflightHead === 'function')
    ? apkEngine.preflightHead
    : null;
const fmtSizeDecimal = (apkEngine && typeof apkEngine.fmtSizeDecimal === 'function')
    ? apkEngine.fmtSizeDecimal
    : (n) => `${Number(n) || 0} B`;

const ENTRY_HOME = 'https://fbhnxc.movielinkbd.de';
const MOVIELINKBD_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// Prime's size rule — DECIDED 2026-12-05 21:33: <1 GB → video message
// (faststart remux + progressive play — the streaming path); bigger →
// document. Was <100 MB (Prime's 09:37 rule) — superseded by the 1GB
// decision. VIDEO_SEND_MAX_BYTES stays as the alias so existing
// callers/tests keep working.
const VIDEO_STREAM_MAX_MB = 1024;
const VIDEO_STREAM_MAX_BYTES = VIDEO_STREAM_MAX_MB * 1000 * 1000;
const VIDEO_SEND_MAX_BYTES = VIDEO_STREAM_MAX_BYTES;
const HTTP_TIMEOUT_MS = 15000;
const MOVIE_DOWNLOAD_TIMEOUT_MS = 540 * 1000; // 9 min — inside the 600s .movie budget
const MAX_RESUMES = 2;
const SEARCH_MAX_RESULTS = 5;

function log(...args) {
    try { console.log('[movie]', ...args); } catch {}
}

function defaultHttpGet() {
    return require('axios').get;
}

/** HTML-escaped href → usable URL (`&amp;` → `&`, …). REQUIRED for R2: an escaped presigned URL fails SigV4 with 400. */
function unescapeHref(s) {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 0));
}

function stripTags(s) {
    return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The page's own decoder, literal (script [14]): LCG-XOR.
 * Lives in lib/media/mlbdCrypto.js (both decoders in one module);
 * this export stays so existing callers/tests keep working.
 */
function decodeFileToken(dataDl, dataDs, dataDr) {
    if (mlbdCrypto && typeof mlbdCrypto.decodeFileToken === 'function') {
        return mlbdCrypto.decodeFileToken(dataDl, dataDs, dataDr);
    }
    return '';
}

/** "286 MB" / "1.8 GB" / "785 MB" → bytes (decimal SI, as the labels are). */
function parseSizeLabel(label) {
    const m = /([\d.]+)\s*(KB|MB|GB)/i.exec(String(label || ''));
    if (!m) return 0;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const unit = m[2].toUpperCase();
    return Math.round(n * (unit === 'GB' ? 1e9 : unit === 'MB' ? 1e6 : 1e3));
}

/** '480' / '480P' / '480p' / '2160' → '480p' / '2160p'; anything else → null. */
function normalizeQuality(q) {
    const m = /^(\d{3,4})\s*p?$/i.exec(String(q || '').trim());
    if (!m) return null;
    const v = m[1];
    return (v === '480' || v === '720' || v === '1080' || v === '2160') ? `${v}p` : null;
}

function isFilePath(u) {
    return /^\/file\/[A-Za-z0-9_-]{50,}$/.test(String(u || ''));
}

async function httpGetText(url, { httpGet, referer, timeoutMs = HTTP_TIMEOUT_MS } = {}) {
    const get = httpGet || defaultHttpGet();
    const res = await get(url, {
        ...(netGuard ? netGuard.axiosConfig({ timeoutMs }) : { timeout: timeoutMs }),
        maxRedirects: 5,
        validateStatus: (s) => s >= 200 && s < 400,
        headers: {
            'User-Agent': MOVIELINKBD_UA,
            Accept: 'text/html,application/json,*/*;q=0.8',
            ...(referer ? { Referer: referer } : {}),
        },
    });
    const finalUrl = String((res?.request?.res?.responseUrl) || res?.config?.url || url);
    return { status: Number(res?.status) || 0, data: res?.data, finalUrl };
}

/** Resolve the CURRENT library subdomain via the stable entry redirect. Never hardcode it. */
async function resolveDomain({ httpGet } = {}) {
    const { finalUrl } = await httpGetText(ENTRY_HOME, { httpGet });
    const origin = new URL(finalUrl).origin;
    log(`domain origin=${origin}`);
    return origin;
}

/** Shard keys for a query: FIRST word's first 2 letters AND (if different)
 * the LAST word's. VERIFIED LIVE 20:16–20:20: shard `ru` contains Rusty
 * Blade, shard `bl` does NOT — so for "rusty blade" the first-word key
 * is the one that finds it; the brief's "last word" claim was only ever
 * proven on the single-word query "rusty" (first == last). Fetching both
 * and unioning costs one extra small JSON fetch and covers either
 * derivation, plus queries typed in either word order. */
function shardKeysFor(query) {
    const words = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const keys = [];
    for (const w of [words[0], words[words.length - 1]]) {
        if (w && w.length >= 2 && /^[a-z]{2}/.test(w)) {
            const k = w.slice(0, 2);
            if (!keys.includes(k)) keys.push(k);
        }
    }
    return keys;
}

function shardKeyFor(query) {
    return shardKeysFor(query)[0] || '';
}

// ── Bengali queries (B2) ────────────────────────────────────────────────
// The site's `normalize()` strips everything that is not a-z0-9, so a
// Bengali query normalizes to '' and hits NO shard. The bot romanizes
// Bengali first (same approach as A4's BN_TERM_MAP, plus a general
// Bengali→Latin transliterator for titles). Foreign titles are
// best-effort — transliteration of a foreign name is lossy by nature
// (honest limit), the term map covers the common Bengali titles.
const BN_TERM_MAP = {
    'প্রিয়তমা': 'priyotoma',
    'তাণ্ডব': 'tandob',
    'বাংলা': 'bangla',
    'হিন্দি': 'hindi',
    'সিনেমা': 'movie',
    'মুভি': 'movie',
    'ছবি': 'movie',
};
const BN_VOWELS = { 'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou' };
const BN_SIGNS = { 'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou' };
const BN_MARKS = { 'ং': 'ng', 'ঃ': 'h', 'ঁ': 'n' };
const BN_CONSONANTS = {
    'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
    'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
    'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
    'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
    'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
    'য': 'y', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh',
    'স': 's', 'হ': 'h', 'য়': 'y', 'ড়': 'r', 'ঢ়': 'rh',
};

/** Bengali script → Latin letters ("প্রিয়তমা" → "priyotoma"). */
function transliterateBn(text) {
    const s = String(text || '').normalize('NFC');
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (BN_VOWELS[ch]) { out += BN_VOWELS[ch]; continue; }
        if (BN_SIGNS[ch]) { out += BN_SIGNS[ch]; continue; }
        if (BN_MARKS[ch]) { out += BN_MARKS[ch]; continue; }
        if (ch === '্' || ch === '়') continue; // virama + nukta — modifiers, no Latin letter of their own
        if (BN_CONSONANTS[ch]) {
            const next = s[i + 1];
            out += BN_CONSONANTS[ch];
            if (next !== '্' && !BN_SIGNS[next]) out += 'o'; // inherent vowel, unless killed
            continue;
        }
        out += ch; // non-Bengali: keep as-is (spaces, Latin, digits)
    }
    return out;
}

/** A query for the shards: Bengali → romanized Latin (no-op for Latin). */
function romanizeQuery(query) {
    let q = String(query || '').trim();
    if (!/[\u0980-\u09FF]/.test(q)) return q;
    for (const [bn, en] of Object.entries(BN_TERM_MAP)) {
        q = q.split(bn).join(` ${en} `);
    }
    return transliterateBn(q).replace(/\s+/g, ' ').trim();
}

/**
 * Live search fallback (B7): `/api/search-suggest-live.php?k=<2-letter key>`
 * when the shards are empty/capped. Same row shape, same scoring.
 * Never throws — [] on any failure.
 */
async function searchLiveFallback(key, { httpGet, base, words } = {}) {
    const k = String(key || '');
    const origin = String(base || '');
    if (!k || !origin) return [];
    try {
        const res = await httpGetText(`${origin}/api/search-suggest-live.php?k=${encodeURIComponent(k)}`, { httpGet });
        if (!Array.isArray(res.data)) return [];
        return scoreSearchRows(res.data, words || []);
    } catch {
        return [];
    }
}

/** Shared row scoring: type filter (movie only, never download18plus),
 * all words must match (substring), exact-first. Returns max 5. */
// MOVIE-LEO U-M3 — ডিসপ্লে-টাইটেল ক্লিনিং (ডিসপ্লে-স্তর শুধু):
// সার্চ-ম্যাচ (scoreSearchRows-এর শব্দ-মিল) আর slug কখনো ছোঁয়া হয় না।
// ডিনাইলিস্টে শুধু সাইটে দেখা-যাওয়া ফ্র্যাগমেন্ট (D-M3 অনুমোদিত) —
// "মনে হয়" দিয়ে কাটা হয় না। "হারবাল" কখনো আসল টাইটেলের অংশ নয়।
const DISPLAY_TITLE_DENYLIST = [
    /\s*Alert\s+হারবাল\s+এডস\s+যুক্ত\s*/gi,
    /\s*হারবাল\s+এডস\s*/gi,
];
function cleanDisplayTitle(title) {
    let t = String(title || '');
    // §13.6: whitespace-normalize আগে (ডিনাইলিস্ট-ম্যাচও নির্ভরযোগ্য হয়)।
    t = t.replace(/\s+/g, ' ').trim();
    for (const re of DISPLAY_TITLE_DENYLIST) {
        re.lastIndex = 0;
        t = t.replace(re, ' ');
    }
    t = t.replace(/\s+/g, ' ').trim();
    // ব্র্যাকেটের ভেতরের ট্রেলিং স্পেস: [Hindi Original ] → [Hindi Original]
    t = t.replace(/\[\s*([^\]]*?)\s*\]/g, '[$1]');
    // সালের আগে স্পেস: Grande(2022) → Grande (2022) — (\d{2}) আলাদা
    // গ্রুপ, নইলে $2 শুধু "20" রেখে "22" কেটে দিত (LEO টেস্টে ধরা)।
    t = t.replace(/([^\s(])\((19|20)(\d{2})\)/g, '$1 ($2$3)');
    return t.trim();
}
/** Pure: টাইটেলে (YYYY) আছে কিনা — কার্ডে সাল ডাবল-জোড়া ঠেকাতে। */
function displayTitleHasYear(title) {
    return /\(\s*(19|20)\d{2}\s*\)/.test(String(title || ''));
}

function scoreSearchRows(rows, words) {
    const scored = [];
    for (const r of rows) {
        if (!Array.isArray(r)) continue;
        const title = String(r[0] || '');
        const slug = String(r[1] || '');
        if (!title || !slug) continue;
        const type = String(r[3] || '');
        if (type !== 'movie') continue; // B1: series/drama/anime/download18plus never enter .movie
        const t = title.toLowerCase();
        if (!words.every((w) => t.includes(w))) continue;
        const exact = words.length && t === words.join(' ') ? 2 : (t.startsWith(words[0] || '') ? 1 : 0);
        scored.push({ title, slug, type, year: String(r[4] || ''), poster: String(r[2] || ''), _rank: exact });
    }
    scored.sort((a, b) => b._rank - a._rank);
    return scored.slice(0, SEARCH_MAX_RESULTS).map(({ _rank, ...r }) => r);
}

/**
 * Search via the suggest shards. Returns [{ title, slug, type, year, poster }]
 * (max 5, exact-first) or [] when nothing matches / search is down.
 * Throws only on transport failure (caller shows the honest message).
 */
async function searchMovies(query, { httpGet, base } = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    const origin = base || (await resolveDomain({ httpGet }));
    const rq = romanizeQuery(q); // B2: Bengali → Latin before the shards
    const keys = shardKeysFor(rq);
    if (!keys.length) return [];
    const words = rq.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
    const bucket = Math.floor(Date.now() / 30000);
    const manRes = await httpGetText(`${origin}/search-suggest/manifest?r=${bucket}`, { httpGet });
    const man = (manRes.data && typeof manRes.data === 'object') ? manRes.data : null;
    const v = String(man?.v || '');
    const manifestOk = man && man.ready === 1 && man.schema === '77.90.62' && !!v; // B9
    const rows = [];
    if (manifestOk) {
        const fetched = await Promise.allSettled(keys.map(async (key) => {
            try {
                const shardRes = await httpGetText(`${origin}/search-suggest/${v}/${key}`, { httpGet });
                if (Array.isArray(shardRes.data)) return shardRes.data;
            } catch {}
            // Static transport fallback (same shards, other path).
            try {
                const alt = await httpGetText(`${origin}/assets/search-suggest/v${v}/${key}.json`, { httpGet });
                if (Array.isArray(alt.data)) return alt.data;
            } catch {}
            return null;
        }));
        for (const f of fetched) {
            if (f.status === 'fulfilled' && Array.isArray(f.value)) rows.push(...f.value);
        }
    } else {
        log(`search query="${q}" manifest invalid (ready=${man?.ready} schema=${man?.schema}) — live fallback`);
    }
    if (!rows.length) {
        log(`search query="${q}" shards unavailable — live fallback`);
        return searchLiveFallback(keys[0], { httpGet, base: origin, words });
    }
    const out = scoreSearchRows(rows, words);
    log(`search query="${q}" rows=${rows.length} hits=${out.length}`);
    return out;
}

/**
 * Movie page → title + qualities. Accepts a slug, a bare `mKs_…` id,
 * or a full movielinkbd movie URL. Follows the slug → id redirect.
 * Returns { title, pageUrl, qualities: [{ quality, sizeLabel, sizeBytes, filePath }] }.
 */
function parseMoviePage(html) {
    const text = String(html || '');
    let title = '';
    const og = /<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(text);
    const ti = /<title>([^<]*)<\/title>/i.exec(text);
    title = String((og && og[1]) || (ti && ti[1]) || '').trim()
        .replace(/\s*[-|]\s*MovieLinkBD.*$/i, '').trim();
    const qualities = [];
    const seen = new Set();
    for (const m of text.matchAll(/<a\b[^>]*data-dl="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        const tag = m[0];
        const ds = /data-ds="([0-9a-fA-F]+)"/.exec(tag)?.[1] || '';
        const dr = /data-dr="(\d+)"/.exec(tag)?.[1] || '0';
        const label = stripTags(m[2]);
        const qm = /\[(\d{3,4})\s*p\s*•\s*([\d.]+\s*(?:KB|MB|GB))\]/i.exec(label);
        if (!qm) continue;
        const quality = normalizeQuality(qm[1]);
        if (!quality || seen.has(quality)) continue;
        const filePath = decodeFileToken(m[1], ds, dr);
        if (!isFilePath(filePath)) continue;
        seen.add(quality);
        qualities.push({ quality, sizeLabel: qm[2].replace(/\s+/g, ' '), sizeBytes: parseSizeLabel(qm[2]), filePath });
    }
    return { title, qualities };
}

/**
 * Movie-page metadata, from the page's own info-line (deep audit §3).
 * Language is taken ONLY from the info-line (`🗣️ Language: …`) or
 * `window.__PD2` — NEVER from the title (a title saying "Hindi ORG"
 * can still be Dual [Hindi–Chinese]). The site's word is "Bangla"
 * (not "Bengali"). Unknown → null, never a guess.
 * Returns { title, year, language, languageBn, genre, imdb, poster,
 * subtitleUrl }.
 */
function languageToBn(language) {
    const s = String(language || '').trim();
    if (!s) return null;
    const lower = s.toLowerCase();
    if (/dual/i.test(s)) {
        // "Dual [Hindi–Chinese]" / "Dual Audio [Hindi-Tamil]"
        const inner = s.match(/\[([^\]]+)\]/);
        const langs = inner ? inner[1].split(/[-–—\s/]+/).filter(Boolean) : [];
        const mapped = langs.map((l) => {
            const t = l.trim().toLowerCase();
            if (t === 'hindi') return 'হিন্দি';
            if (t === 'chinese' || t === 'mandarin') return 'চাইনিজ';
            if (t === 'tamil') return 'তামিল';
            if (t === 'telugu') return 'তেলুগু';
            if (t === 'english') return 'ইংরেজি';
            if (t === 'bangla' || t === 'bengali') return 'বাংলা';
            return null;
        }).filter(Boolean);
        if (!mapped.length) return null;
        return mapped.join(' + ') + ' (ডুয়াল)';
    }
    if (/bangla|bengali/i.test(s)) return 'বাংলা';
    if (/hindidub|hindi dub/i.test(s)) return 'হিন্দি ডাব';
    if (/hindi/i.test(s)) return 'হিন্দি';
    if (/english/i.test(s)) return 'ইংরেজি';
    if (/chinese/i.test(s)) return 'চাইনিজ';
    if (/tamil/i.test(s)) return 'তামিল';
    if (/telugu/i.test(s)) return 'তেলুগু';
    if (/malayalam/i.test(s)) return 'মালয়ালম';
    if (/kannada/i.test(s)) return 'কন্নড়';
    if (/marathi/i.test(s)) return 'মারাঠি';
    if (/punjabi/i.test(s)) return 'পাঞ্জাবি';
    if (/korean/i.test(s)) return 'কোরিয়ান';
    if (/japanese/i.test(s)) return 'জাপানি';
    return null;
}

function parseMovieInfo(html) {
    const text = String(html || '');
    const info = { title: '', year: '', language: '', languageBn: null, genre: '', imdb: '', poster: '', subtitleUrl: '' };
    const ogTitle = /<meta[^>]*property="og:title"[^>]*content="([^"]*)"[^>]*>/i.exec(text)
        || /<meta[^>]*content="([^"]*)"[^>]*property="og:title"[^>]*>/i.exec(text);
    if (ogTitle) {
        info.title = unescapeHref(ogTitle[1]).replace(/\s*\((?:19|20)\d{2}\)\s*$/, '').trim();
    }
    const ogImage = /<meta[^>]*property="og:image"[^>]*content="([^"]*)"[^>]*>/i.exec(text)
        || /<meta[^>]*content="([^"]*)"[^>]*property="og:image"[^>]*>/i.exec(text);
    if (ogImage) info.poster = unescapeHref(ogImage[1]);
    const pd2 = parsePd2(text);
    if (pd2) {
        if (pd2.title && !info.title) info.title = String(pd2.title);
        if (pd2.poster && !info.poster) info.poster = String(pd2.poster);
        if (pd2.lang) info.language = String(pd2.lang);
    }
    // Info-line: "🗣️ Language: Bangla | 🎬 Genre: Action | ⭐ IMDb: 7.2"
    const langM = /Language:\s*([^|<\n]+)/i.exec(text);
    if (langM) info.language = langM[1].replace(/\s+/g, ' ').trim();
    const genreM = /Genre:\s*([^|<\n]+)/i.exec(text);
    if (genreM) info.genre = genreM[1].replace(/\s+/g, ' ').trim();
    const imdbM = /IMDb:\s*([\d.]+)/i.exec(text);
    if (imdbM) info.imdb = imdbM[1];
    const relM = /Released:\s*(\d{1,2}\s+\w+\s+(19|20)\d{2})/i.exec(text);
    if (relM) info.year = relM[1].slice(-4);
    if (!info.year) {
        const titleYear = /\((19|20)\d{2}\)/.exec(ogTitle ? ogTitle[1] : '');
        if (titleYear) info.year = titleYear[0].slice(1, 5);
    }
    info.languageBn = languageToBn(info.language);
    // Subtitle endpoint (L2): /media/sub/<token>?dl=1&fn=<name>.vtt
    const subM = /href="(\/media\/sub\/[A-Za-z0-9_-]+\?dl=1&(?:amp;)?fn=[^"]*\.vtt)"/i.exec(text);
    if (subM) info.subtitleUrl = unescapeHref(subM[1]);
    return info;
}

/**
 * Poster thumbnail: 320px JPEG q80 (deep audit §3, B4). NO blur here
 * (this is a public movie poster, not adult content — the blur module
 * belongs to A4's adult flow). Fetch fails / non-img.movielinkapp.com
 * host / bad bytes → null (the command sends WITHOUT a thumbnail).
 * Uses the shared `sharp` (already a dependency) directly.
 */
async function fetchPosterThumb(posterUrl, { fetchFn } = {}) {
    const url = String(posterUrl || '').trim();
    if (!url) return null;
    let host = '';
    try { host = new URL(url).hostname; } catch { return null; }
    if (host !== 'img.movielinkapp.com') return null; // only the site's own poster host
    try {
        const get = fetchFn || defaultHttpGet();
        const res = await get(url, {
            timeout: 8000,
            responseType: 'arraybuffer',
            validateStatus: (s) => s === 200,
            headers: { 'User-Agent': MOVIELINKBD_UA, Accept: 'image/*' },
        });
        const buf = Buffer.isBuffer(res?.data) ? res.data : Buffer.from(res?.data || []);
        if (buf.length < 100) return null;
        const sharpMod = (() => { try { return require('sharp'); } catch { return null; } })();
        if (!sharpMod) return null;
        return await sharpMod(buf).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    } catch {
        return null;
    }
}

async function getMovieQualities(slugOrUrl, { httpGet, base } = {}) {
    const origin = base || (await resolveDomain({ httpGet }));
    const input = String(slugOrUrl || '').trim();
    let url;
    if (/^https?:\/\//i.test(input)) url = input;
    else if (input.startsWith('/movie/')) url = `${origin}${input}`;
    else if (input.startsWith('movie/')) url = `${origin}/${input}`; // search-result slug (no leading slash)
    else url = `${origin}/movie/${encodeURIComponent(input)}`;
    const { data, finalUrl } = await httpGetText(url, { httpGet, referer: origin + '/' });
    const parsed = parseMoviePage(data);
    const info = parseMovieInfo(data);
    const rail = movieSuggest ? movieSuggest.parseAlsoDownloadRail(data) : [];
    log(`movie page slug="${input}" title="${parsed.title}" qualities=${parsed.qualities.map((q) => q.quality).join(',')}`);
    return {
        ...parsed,
        pageUrl: finalUrl,
        info,
        rail,
        language: info.language,
        languageBn: info.languageBn,
        genre: info.genre,
        imdb: info.imdb,
        poster: info.poster,
        subtitleUrl: info.subtitleUrl,
        html: data, // raw page, for the HLS fallback (iframe + __PD2) — not logged
    };
}

/** `/file/` page → server links (plain hrefs). GP is parsed but NEVER returned as a download path. */
function parseFilePage(html) {
    const text = String(html || '');
    let title = '';
    const ti = /<title>([^<]*)<\/title>/i.exec(text);
    title = String((ti && ti[1]) || '').trim().replace(/^MovieLinkBD\.com\s*-\s*/i, '').trim();
    const servers = { oneClick: null, fsl: null, mp4: null, gp: [], gpData: [], telegram: null };
    for (const m of text.matchAll(/<a[^>]*href="(\/file\/[A-Za-z0-9_-]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const href = m[1];
        const label = stripTags(m[2]);
        if (/ONE CLICK/i.test(label)) servers.oneClick = servers.oneClick || href;
        else if (/MP4/i.test(label)) servers.mp4 = servers.mp4 || href;
        else if (/^\s*FSL/i.test(label)) servers.fsl = servers.fsl || href;
        else if (/\bGP\b/i.test(label)) servers.gp.push(href);
        else if (/TELEGRAM/i.test(label)) servers.telegram = servers.telegram || href;
    }
    // GP /go/ anchors carry data-g (repeating-key XOR), not a plain href.
    for (const m of text.matchAll(/<a[^>]*data-g="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        servers.gpData.push({ dataG: m[1], label: stripTags(m[2]) });
    }
    return { title, servers };
}

/** Download page → the real file URLs. hrefs are HTML-escaped — unescape first (else R2 SigV4 fails 400). */
function parseDownloadPage(html) {
    const text = String(html || '');
    const r2All = [...text.matchAll(/href="(https:\/\/[A-Za-z0-9.-]*r2\.cloudflarestorage\.com[^"]*)"/g)]
        .map((m) => unescapeHref(m[1]));
    // MP4 branch (L1): the R2 URL whose path is /stream.mp4 (same object, better extension).
    const mp4Url = r2All.find((u) => /\/stream\.mp4/i.test(u)) || '';
    const r2Url = r2All.find((u) => !/\/stream\.mp4/i.test(u)) || r2All[0] || '';
    const tbm = /href="(https:\/\/cdn\.fnckcdn\.com[^"]*)"/.exec(text);
    return {
        r2Url,
        mp4Url,
        turboUrl: tbm ? unescapeHref(tbm[1]) : '',
    };
}

function cleanFileName(title, fallback) {
    const base = String(title || fallback || 'movie').trim() || 'movie';
    const safe = base.replace(/[^A-Za-z0-9._\-()\[\] ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100) || 'movie';
    return /\.(mkv|mp4|avi|mov|webm)$/i.test(safe) ? safe : `${safe}.mkv`;
}

/**
 * Full chain: movie page → quality → /file/ → MP4 / One Click / FSL →
 * mirror ladder (mp4 → turbo → r2 → gp → hls). The ladder, cache, GP
 * and HLS helpers live in the section below; resolveMovieFile itself
 * is at the end of it.
 */
// ── mirror ladder / R2 cache / GP / HLS (tricks + deep audit) ───────────
// Order: MP4 /stream.mp4 (best extension) → TURBO fnckcdn (most stable)
// → R2 /main → GP (last resort, flaky) → HLS (whole-chain fallback).

/** Pick the best mirror. Returns { url, mirror } ('' when none). */
function pickMirror({ mp4Url, turboUrl, r2Url, gpUrl } = {}) {
    if (mp4Url) return { url: mp4Url, mirror: 'mp4' };
    if (turboUrl) return { url: turboUrl, mirror: 'turbo' };
    if (r2Url) return { url: r2Url, mirror: 'r2' };
    if (gpUrl) return { url: gpUrl, mirror: 'gp' };
    return { url: '', mirror: '' };
}

// Same-day R2 reuse (in-memory only, never persisted, never across days).
// Key: slug + quality. A cache hit is NEVER trusted blindly: the caller
// must Range-verify it (1 byte) first — a failed proof drops the entry
// and the full chain runs. This is what keeps MOVIE/C2 honest (a GP-only
// page must still resolve to NO_FILE_URL even when an older R2 URL is cached).
const r2Cache = new Map();

function r2CacheKey(slug, quality) { return `${String(slug || '')}::${String(quality || '')}`; }

function parseR2Signature(url) {
    try {
        const u = new URL(url);
        const amzDate = u.searchParams.get('X-Amz-Date') || '';
        const expires = Number(u.searchParams.get('X-Amz-Expires') || 172800);
        const parts = u.pathname.split('/').filter(Boolean);
        const object = parts.length >= 2 ? parts[parts.length - 2] : '';
        return { amzDate, expires, object };
    } catch { return { amzDate: '', expires: 0, object: '' }; }
}

function cacheR2Url(slug, quality, url, { sizeBytes = 0, fileName = '' } = {}) {
    if (!url) return;
    const { amzDate, expires } = parseR2Signature(url);
    if (!amzDate || !/^\d{8}T\d{6}Z$/.test(amzDate)) return; // no date → no cache (never guess validity)
    const start = Date.parse(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`);
    if (!Number.isFinite(start)) return;
    r2Cache.set(r2CacheKey(slug, quality), { url, amzDate, expiresAt: start + (expires || 172800) * 1000, sizeBytes, fileName });
}

function getCachedR2(slug, quality) {
    const e = r2Cache.get(r2CacheKey(slug, quality));
    if (!e) return null;
    if (Date.now() >= e.expiresAt) { r2Cache.delete(r2CacheKey(slug, quality)); return null; }
    return e;
}

function dropCachedR2(slug, quality) { r2Cache.delete(r2CacheKey(slug, quality)); }

/** 1-byte Range proof that a cached URL still serves (206 + 1 byte). Never throws. */
async function verifyCachedUrl(url, { httpGet } = {}) {
    try {
        const get = httpGet || defaultHttpGet();
        const res = await get(url, {
            ...(netGuard ? netGuard.axiosConfig({ timeoutMs: 8000 }) : { timeout: 8000 }),
            maxRedirects: 3,
            responseType: 'arraybuffer',
            validateStatus: (s) => s === 206,
            headers: { 'User-Agent': MOVIELINKBD_UA, Range: 'bytes=0-0' },
        });
        return Number(res?.status) === 206;
    } catch { return false; }
}

// ── MOVIE-LEO U-M1 — কোডেক প্রি-প্রোব (কার্ড-লেবেল M1-a + GET-গেট M1-b) ──
// ffprobe URL-এ HTTP Range-রিকোয়েস্ট করে moov খোঁজে — পুরো ফাইল নামে না
// (M1-e যাচাই: মাপা ~5 MB faststart / ~4 MB non-faststart — probesize
// 5 MB + analyzeduration 5s-এর সীমায়; 1.5 GB ফাইলে ~0.3% — "কয়েক KB"
// দাবি ভুল ছিল, মাপা সত্যে সংশোধিত)। ফল ক্যাশ হয় directUrl কী-তে
// (r2Cache-এর ধাঁচ — R2 URL-এর নিজের মেয়াদ মানা হয়)।
// প্রোব ব্যর্থ/টাইমআউট → codec '' (অজানা) — কখনো অনুমান নয়; M1-b-র
// গেট তখন fail-open (F1 ডিস্ক-গেট fail-closed থাকে)। GP single-use আর
// HLS প্লেলিস্ট প্রোব করা হয় না (M1-a-তে R2-শুধু প্রথমে)।
const codecProbeCache = new Map();
const CODEC_CACHE_MAX = 200;
const CODEC_CACHE_FALLBACK_TTL_MS = 60 * 60 * 1000;

function getCachedCodec(url) {
    const e = codecProbeCache.get(String(url || ''));
    if (!e) return '';
    if (Date.now() >= e.expiresAt) { codecProbeCache.delete(String(url || '')); return ''; }
    return e.codec || '';
}

function cacheCodec(url, codec) {
    const u = String(url || '');
    if (!u || !codec) return;
    const { amzDate, expires } = parseR2Signature(u);
    let expiresAt = Date.now() + CODEC_CACHE_FALLBACK_TTL_MS;
    if (amzDate && /^\d{8}T\d{6}Z$/.test(amzDate)) {
        const start = Date.parse(`${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`);
        if (Number.isFinite(start)) expiresAt = start + (expires || 172800) * 1000;
    }
    if (codecProbeCache.size >= CODEC_CACHE_MAX) codecProbeCache.delete(codecProbeCache.keys().next().value);
    codecProbeCache.set(u, { codec, expiresAt });
}

/** Pure: কোডেক → কার্ড-লেবেল (h264 সবুজ, বাকি সতর্ক, অজানা "?")। */
function codecLabelFor(codec) {
    const c = String(codec || '').toLowerCase();
    if (c === 'h264') return '✅ H.264';
    if (!c) return '?';
    return `⚠️ ${c.toUpperCase()}`;
}

/**
 * একটা directUrl-এর ভিডিও-কোডেক (h264/hevc/…/'' অজানা)। ক্যাশ-হিটে
 * ffprobe চলে না। লগে শুধু host (presigned URL/টোকেন কখনো নয়)।
 * Never throws.
 */
async function probeCodecForUrl(url, { timeoutMs = 15000 } = {}) {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return { codec: '', cached: false };
    const hit = getCachedCodec(u);
    if (hit) return { codec: hit, cached: true };
    if (!ffmpegMod || typeof ffmpegMod.probeContainerUrl !== 'function') return { codec: '', cached: false };
    const hasFfmpeg = await ffmpegMod.probeFfmpeg().catch(() => false);
    if (!hasFfmpeg) return { codec: '', cached: false };
    const probe = await ffmpegMod.probeContainerUrl(u, { timeoutMs }).catch(() => null);
    const codec = String(probe?.video || '').toLowerCase();
    if (codec) cacheCodec(u, codec);
    try {
        const host = new URL(u).hostname;
        log(`codec-probe host=${host} codec=${codec || '?'} cached=false`);
    } catch {}
    return { codec, cached: false };
}

const PROBE_QUALITIES_TOTAL_CAP_MS = 20000;
const PROBE_QUALITIES_MIRRORS = new Set(['mp4', 'turbo', 'r2']);

/**
 * M1-a — কোয়ালিটি-কার্ডের লেবেল: প্রতি কোয়ালিটির directUrl রেজোলভ
 * (সমান্তরাল; R2 ক্যাশের সুবাদে পরের GET ক্যাশ-হিট) + ffprobe।
 * মোট ক্যাপ 20s (D-M1) — সময় ফুরালে বাকি লেবেল "?" (অনুমান নয়)।
 * Returns Map<quality, { codec, label }>. Never throws.
 */
async function probeQualities(slug, qualities, { httpGet, base, timeoutMs = PROBE_QUALITIES_TOTAL_CAP_MS } = {}) {
    const out = new Map();
    const list = (qualities || []).filter((q) => q && q.quality);
    if (!list.length) return out;
    const run = (async () => {
        const resolved = await Promise.allSettled(
            list.map((q) => resolveMovieFile(slug, q.quality, { httpGet, base }).catch(() => null))
        );
        const probes = [];
        resolved.forEach((r, i) => {
            const q = list[i];
            const v = r.status === 'fulfilled' ? r.value : null;
            const url = v?.directUrl || '';
            const mirror = v?.mirror || '';
            if (!v || !url || !PROBE_QUALITIES_MIRRORS.has(mirror)) {
                out.set(q.quality, { codec: '', label: '?' });
                return;
            }
            probes.push(
                probeCodecForUrl(url, {})
                    .then(({ codec }) => out.set(q.quality, { codec, label: codecLabelFor(codec) }))
                    .catch(() => out.set(q.quality, { codec: '', label: '?' }))
            );
        });
        await Promise.allSettled(probes);
    })();
    const cap = new Promise((resolve) => {
        const t = setTimeout(resolve, timeoutMs);
        if (t.unref) t.unref();
    });
    await Promise.race([run, cap]);
    for (const q of list) {
        if (!out.has(q.quality)) out.set(q.quality, { codec: '', label: '?' });
    }
    return out;
}

/**
 * GP last-resort (L3): decode the page's `data-g` anchor with the key
 * extracted from THE SAME page, then request `/go/<token>` ONCE,
 * immediately, with the mlbd_gk cookie + browser headers. Single-use,
 * never retried, never the primary. Returns the googleusercontent URL
 * or ''. Never throws. GP is flaky live (1-in-3) — a failure here is
 * silent by design; the caller falls through to HLS.
 */
async function resolveGpMirror(filePageHtml, { httpGet, origin, referer } = {}) {
    try {
        if (!mlbdCrypto) return '';
        const k = mlbdCrypto.extractGoKey(filePageHtml);
        if (!k) return '';
        const m = /<a[^>]*data-g="([^"]+)"[^>]*>/i.exec(String(filePageHtml || ''));
        if (!m) return '';
        const goUrl = mlbdCrypto.decodeGoToken(m[1], k);
        if (!/^\/go\/\S+$/.test(goUrl)) return '';
        const get = httpGet || defaultHttpGet();
        const res = await get(`${origin}${goUrl}`, {
            ...(netGuard ? netGuard.axiosConfig({ timeoutMs: HTTP_TIMEOUT_MS }) : { timeout: HTTP_TIMEOUT_MS }),
            maxRedirects: 5,
            validateStatus: (s) => s >= 200 && s < 400,
            headers: {
                'User-Agent': MOVIELINKBD_UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Cookie: `mlbd_gk=${k}`,
                ...(referer ? { Referer: referer } : {}),
                'Sec-Fetch-Site': 'same-origin',
                'Sec-Fetch-Mode': 'navigate',
                'Sec-Fetch-Dest': 'document',
                'Sec-Fetch-User': '?1',
                'Upgrade-Insecure-Requests': '1',
            },
        });
        const finalUrl = String((res?.request?.res?.responseUrl) || res?.config?.url || '');
        if (/video-downloads\.googleusercontent\.com/.test(finalUrl)) {
            log('gp resolved host=video-downloads.googleusercontent.com');
            return finalUrl;
        }
        return '';
    } catch { return ''; }
}

/** HLS master playlist → variants [{ quality, bandwidth, height, url }]. */
function parseHlsMaster(text, masterUrl) {
    const lines = String(text || '').split(/\r?\n/);
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
        const inf = lines[i].trim();
        if (!inf.startsWith('#EXT-X-STREAM-INF:')) continue;
        const bw = /BANDWIDTH=(\d+)/.exec(inf);
        const res = /RESOLUTION=(\d+)x(\d+)/.exec(inf);
        const urlLine = (lines[i + 1] || '').trim();
        if (!urlLine || urlLine.startsWith('#')) continue;
        let url = urlLine;
        try { url = new URL(urlLine, masterUrl).toString(); } catch {}
        const height = res ? Number(res[2]) : 0;
        const quality = height === 1080 ? '1080p' : height === 720 ? '720p' : height === 480 ? '480p' : (height > 0 ? `${height}p` : '');
        variants.push({ quality, bandwidth: bw ? Number(bw[1]) : 0, height, url });
    }
    return variants;
}

/** `window.__PD2 = {...};` on the player page → object or null. */
function parsePd2(html) {
    const m = /window\.__PD2\s*=\s*(\{[\s\S]*?\})\s*;/.exec(String(html || ''));
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch { return null; }
}

/** Pick the variant: exact height, else highest below, else lowest. */
function pickHlsVariant(variants, quality) {
    if (!variants || !variants.length) return null;
    const want = normalizeQuality(quality);
    const wantH = want ? Number(want.replace('p', '')) : 1080;
    const sorted = [...variants].sort((a, b) => (b.height || 0) - (a.height || 0));
    const exact = sorted.find((v) => v.height === wantH);
    if (exact) return exact;
    const below = sorted.filter((v) => (v.height || 0) < wantH);
    if (below.length) return below[0];
    return sorted[sorted.length - 1];
}

/**
 * HLS fallback: movie page → WATCH ONLINE iframe `/p/<token>` →
 * `window.__PD2.master` → variant pick. Returns
 * { title, langs, poster, master, variants, picked } or { code }.
 * `pageHtml` avoids a second fetch of the movie page (resolveMovieFile
 * already has it). Never throws on a missing iframe/player — { code }.
 */
async function resolveHls(slugOrUrl, quality, { httpGet, base, pageHtml } = {}) {
    const origin = base || (await resolveDomain({ httpGet }));
    let html = pageHtml;
    let movie = null;
    if (!html) {
        movie = await getMovieQualities(slugOrUrl, { httpGet, base: origin });
        html = movie.html;
    }
    const iframe = /<iframe[^>]*src="(\/p\/[A-Za-z0-9_-]+)"[^>]*>/i.exec(String(html || ''));
    if (!iframe) return { code: 'NO_HLS' };
    const playerRes = await httpGetText(`${origin}${iframe[1]}`, { httpGet, referer: origin + '/' });
    const pd2 = parsePd2(playerRes.data);
    if (!pd2 || !pd2.master) return { code: 'NO_HLS' };
    const masterRes = await httpGetText(String(pd2.master), { httpGet, referer: `${origin}${iframe[1]}` });
    const variants = parseHlsMaster(masterRes.data, String(pd2.master));
    if (!variants.length) return { code: 'NO_HLS' };
    const picked = pickHlsVariant(variants, quality);
    return {
        title: (movie && movie.title) || (pd2.title ? String(pd2.title) : ''),
        langs: Array.isArray(pd2.langs) ? pd2.langs.map(String) : [],
        poster: (movie && movie.poster) || (pd2.poster ? String(pd2.poster) : ''),
        master: String(pd2.master),
        variants,
        picked,
    };
}

/**
 * Remux an HLS stream to a local MP4 (ffmpeg `-c copy`, no re-encode).
 * 540s timeout, 1.8GB size guard (same hard limit as the direct path).
 * Returns { diskPath, sizeBytes, contentType, cleanupFile }.
 * Throws FFMPEG_UNAVAILABLE / FFMPEG_FAILED / DOWNLOAD_TIMEOUT /
 * TIER3_OVERFLOW / DOWNLOAD_FAILED (command maps them to honest lines).
 */
async function downloadHlsToMp4(hlsUrl, { fileName, onProgress, dir } = {}) {
    const outDir = dir || (governor ? governor.resolveMediaDir() : os.tmpdir());
    const safeName = String(fileName || 'movie.mp4').replace(/[^A-Za-z0-9._ -]/g, '_').slice(-120) || 'movie.mp4';
    const diskPath = path.join(outDir, `movie-hls-${Date.now()}-${Math.floor(Math.random() * 1e6)}-${safeName}`);
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn('ffmpeg', ['-hide_banner', '-y', '-i', String(hlsUrl), '-c', 'copy', '-movflags', '+faststart', diskPath], { windowsHide: true });
        } catch (e) {
            const err = new Error('ffmpeg binary not available');
            err.code = 'FFMPEG_UNAVAILABLE';
            return reject(err);
        }
        let done = false;
        const finish = (err, result) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            clearInterval(poll);
            if (err) { try { fs.unlinkSync(diskPath); } catch {} reject(err); }
            else resolve(result);
        };
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            finish(Object.assign(new Error('HLS রিমাক্স সময়সীমা শেষ'), { code: 'DOWNLOAD_TIMEOUT' }));
        }, MOVIE_DOWNLOAD_TIMEOUT_MS);
        if (timer.unref) timer.unref();
        let lastProgressAt = 0;
        const poll = setInterval(() => {
            let size = 0;
            try { size = fs.statSync(diskPath).size; } catch {}
            if (size > 1800 * 1024 * 1024) {
                try { child.kill('SIGKILL'); } catch {}
                finish(Object.assign(new Error('ফাইলটি 1.8GB-এর বেশি'), { code: 'TIER3_OVERFLOW' }));
                return;
            }
            const now = Date.now();
            if (typeof onProgress === 'function' && now - lastProgressAt >= 2500) {
                lastProgressAt = now;
                try { onProgress(size, 0); } catch {}
            }
        }, 2000);
        if (poll.unref) poll.unref();
        let errText = '';
        if (child.stderr) {
            child.stderr.on('data', (c) => { errText += c.toString(); if (errText.length > 4096) errText = errText.slice(-4096); });
        }
        child.on('error', (e) => finish(Object.assign(
            new Error(e && e.code === 'ENOENT' ? 'ffmpeg binary not available' : `ffmpeg spawn failed: ${e.message}`),
            { code: e && e.code === 'ENOENT' ? 'FFMPEG_UNAVAILABLE' : 'FFMPEG_FAILED' })));
        child.on('close', (code) => {
            if (code === 0) {
                let size = 0;
                try { size = fs.statSync(diskPath).size; } catch {}
                if (size <= 0) return finish(Object.assign(new Error('HLS রিমাক্স খালি ফাইল দিয়েছে'), { code: 'DOWNLOAD_FAILED' }));
                return finish(null, { diskPath, sizeBytes: size, contentType: 'video/mp4', cleanupFile: () => { try { if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath); } catch {} } });
            }
            const tail = errText.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`;
            finish(Object.assign(new Error(`HLS রিমাক্স ব্যর্থ: ${tail.slice(0, 120)}`), { code: 'FFMPEG_FAILED' }));
        });
    });
}

/**
 * Suggestions for a movie: the page's "Also Download" rail first,
 * /filter top-up when the rail yields <3 usable movies, ranked
 * genre → year → language → popular, cap 8. `shownSlugs` are the
 * search-result slugs (never suggested again). Returns [] when the
 * suggest module is unavailable.
 */
async function suggestForMovie({ slug, genre, year, language, rail = [], shownSlugs = [] } = {}, { httpGet, base } = {}) {
    if (!movieSuggest) return [];
    const current = { slug: String(slug || ''), genre: String(genre || ''), year: String(year || ''), language: String(language || '') };
    let ranked = movieSuggest.rankSuggestions({ current, rail, filterResults: [], shownSlugs });
    if (ranked.length < movieSuggest.RAIL_MIN_USABLE) {
        const topUp = await movieSuggest.filterTopUp({ httpGet, base, genre: current.genre, year: current.year }).catch(() => []);
        ranked = movieSuggest.rankSuggestions({ current, rail, filterResults: topUp, shownSlugs });
    }
    return ranked;
}

// ─────────────────────────────────────────────────────────────────────

/**
 * Resolve one quality to a real download URL. (Same base contract as
 * before, extended.) On success:
 *   { title, quality, sizeLabel, sizeBytes, fileName, directUrl, mirror,
 *     r2Url, mp4Url, turboUrl, gpUrl, hlsUrl, language, languageBn,
 *     poster, subtitleUrl, genre, imdb }
 * mirror is 'mp4' | 'turbo' | 'r2' | 'gp' | 'hls'. `directUrl` is the
 * URL to download (the caller sends the file, never the link).
 * On failure:
 *   { code: 'NEED_QUALITY' } — no such quality on this movie
 *   { code: 'NO_SERVER' } — /file/ page has no server branch at all
 *   { code: 'NO_FILE_URL' } — download page has no R2/TURBO link (GP-only)
 *   { code: 'HLS_READY', hlsUrl, hlsVariants } — whole /file/ chain
 *   failed but the HLS player path is live (caller remuxes with ffmpeg)
 * `onStage` (optional) is called with 'page' / 'link' as the chain
 * advances, so the caller can move its progress display honestly.
 */
async function resolveMovieFile(slugOrUrl, quality, { httpGet, base, onStage } = {}) {
    const origin = base || (await resolveDomain({ httpGet }));
    if (typeof onStage === 'function') { try { onStage('page'); } catch {} }
    const movie = await getMovieQualities(slugOrUrl, { httpGet, base: origin });
    const want = normalizeQuality(quality);
    const picked = want ? movie.qualities.find((q) => q.quality === want) : null;
    if (!picked) return { code: 'NEED_QUALITY', title: movie.title, qualities: movie.qualities, pageUrl: movie.pageUrl };
    const info = {
        language: movie.language || '',
        languageBn: movie.languageBn || null,
        poster: movie.poster || '',
        subtitleUrl: movie.subtitleUrl || '',
        genre: movie.genre || '',
        imdb: movie.imdb || '',
    };
    const fileName = (fileTitle) => cleanFileName(fileTitle, `${movie.title} ${picked.quality}`);
    // Same-day R2 reuse: a cached URL is used ONLY after a 1-byte Range
    // proof (206). A failed proof drops the entry and the full chain runs.
    const cached = getCachedR2(slugOrUrl, picked.quality);
    if (cached) {
        const ok = await verifyCachedUrl(cached.url, { httpGet });
        if (ok) {
            log(`resolve title="${movie.title}" quality=${picked.quality} cache-hit mirror=r2`);
            return {
                title: movie.title, quality: picked.quality, sizeLabel: picked.sizeLabel,
                sizeBytes: cached.sizeBytes || picked.sizeBytes,
                fileName: cached.fileName || fileName(movie.title),
                r2Url: cached.url, turboUrl: '',
                mp4Url: /\/stream\.mp4/i.test(cached.url) ? cached.url : '',
                gpUrl: '', directUrl: cached.url, mirror: 'r2', ...info,
            };
        }
        dropCachedR2(slugOrUrl, picked.quality);
    }
    const f1 = await httpGetText(`${origin}${picked.filePath}`, { httpGet, referer: origin + '/' });
    const parsed = parseFilePage(f1.data);
    const branches = [parsed.servers.mp4, parsed.servers.oneClick, parsed.servers.fsl].filter(Boolean);
    if (typeof onStage === 'function') { try { onStage('link'); } catch {} }
    for (const next of branches) {
        let f2;
        try { f2 = await httpGetText(`${origin}${next}`, { httpGet, referer: origin + '/' }); } catch { continue; }
        const { r2Url, mp4Url, turboUrl } = parseDownloadPage(f2.data);
        if (!r2Url && !turboUrl) continue;
        const pickedMirror = pickMirror({ mp4Url, turboUrl, r2Url });
        // Cache R2 URLs for same-day reuse (object + X-Amz-Date key).
        if (r2Url) cacheR2Url(slugOrUrl, picked.quality, r2Url, { sizeBytes: picked.sizeBytes, fileName: fileName(parsed.title) });
        if (mp4Url && mp4Url !== r2Url) cacheR2Url(slugOrUrl, picked.quality, mp4Url, { sizeBytes: picked.sizeBytes, fileName: fileName(parsed.title) });
        log(`resolve title="${movie.title}" quality=${picked.quality} mirror=${pickedMirror.mirror} r2=${!!r2Url} turbo=${!!turboUrl} mp4=${!!mp4Url}`);
        return {
            title: movie.title, quality: picked.quality, sizeLabel: picked.sizeLabel, sizeBytes: picked.sizeBytes,
            fileName: fileName(parsed.title), r2Url, mp4Url, turboUrl, gpUrl: '',
            directUrl: pickedMirror.url, mirror: pickedMirror.mirror, ...info,
        };
    }
    // No file URL on any branch — GP last resort (atomic, once, no retry).
    const gpUrl = await resolveGpMirror(f1.data, { httpGet, origin, referer: `${origin}${picked.filePath}` });
    if (gpUrl) {
        log(`resolve title="${movie.title}" quality=${picked.quality} mirror=gp`);
        return {
            title: movie.title, quality: picked.quality, sizeLabel: picked.sizeLabel, sizeBytes: picked.sizeBytes,
            fileName: fileName(parsed.title), r2Url: '', mp4Url: '', turboUrl: '', gpUrl,
            directUrl: gpUrl, mirror: 'gp', ...info,
        };
    }
    // Whole /file/ chain failed — HLS fallback (no token chain needed).
    const hls = await resolveHls(slugOrUrl, picked.quality, { httpGet, base: origin, pageHtml: movie.html }).catch(() => null);
    if (hls && !hls.code && hls.picked) {
        log(`resolve title="${movie.title}" quality=${picked.quality} mirror=hls variant=${hls.picked.quality}`);
        return {
            code: 'HLS_READY', title: movie.title, quality: picked.quality, sizeLabel: picked.sizeLabel,
            sizeBytes: picked.sizeBytes, fileName: fileName(movie.title).replace(/\.mkv$/i, '.mp4'),
            hlsUrl: hls.picked.url, hlsVariants: hls.variants, directUrl: hls.picked.url, mirror: 'hls', ...info,
        };
    }
    if (!branches.length) {
        log(`resolve title="${movie.title}" quality=${picked.quality} NO_SERVER (gp=${parsed.servers.gp.length})`);
        return { code: 'NO_SERVER', title: movie.title, quality: picked.quality, ...info };
    }
    log(`resolve title="${movie.title}" quality=${picked.quality} NO_FILE_URL`);
    return { code: 'NO_FILE_URL', title: movie.title, quality: picked.quality, ...info };
}

// ─────────────────────────────────────────────────────────────────────
// Streaming file download (movie-shaped, NOT apk-shaped: no PK magic).
// axios stream → disk, never a whole Buffer. Range-resume (max 2) when
// the preflight saw Accept-Ranges. Rejects HTML error pages, enforces
// the 1.8GB tier cutoff, disk gate + RSS watchdog + lease heartbeat.
// ─────────────────────────────────────────────────────────────────────

async function downloadMovieFile(url, { fileName, sizeBytes = 0, onProgress, signal, lease, httpGet, acceptRanges = false, dir } = {}) {
    const gov = governor;
    const outDir = dir || (gov ? gov.resolveMediaDir() : require('node:os').tmpdir());
    const safeName = String(fileName || 'movie.mkv').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'movie.mkv';
    const diskPath = path.join(outDir, `movie-${Date.now()}-${Math.random().toString(16).slice(2)}-${safeName}`);
    const total = Number(sizeBytes) || 0;
    const tier = tierFor(total);
    try { console.log(`[movie] download start tier=${tier} size=${total}`); } catch {}

    if (gov && total > 0) {
        const gate = gov.checkDiskFor(total, outDir);
        if (!gate.ok) {
            const err = new Error(`ডিস্কে জায়গা কম — দরকার ${fmtSizeDecimal(gate.requiredBytes)}, খালি ${fmtSizeDecimal(Math.max(0, gate.freeBytes))}`);
            err.code = 'DISK_FULL';
            err.freeBytes = gate.freeBytes;
            err.requiredBytes = gate.requiredBytes;
            throw err;
        }
    }

    const release = gov ? await gov.acquireSlot('media') : null;
    const controller = new AbortController();
    let watchdogBreached = false;
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const leaseSignal = lease?.signal || null;
    if (leaseSignal) {
        if (leaseSignal.aborted) controller.abort();
        else leaseSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const stopWatchdog = gov ? gov.startRssWatchdog(() => { watchdogBreached = true; controller.abort(); }, {}) : null;
    const overallTimer = setTimeout(() => controller.abort(), MOVIE_DOWNLOAD_TIMEOUT_MS);
    if (overallTimer.unref) overallTimer.unref();

    const cleanup = () => {
        clearTimeout(overallTimer);
        if (stopWatchdog) { try { stopWatchdog(); } catch {} }
        if (release) { try { release(); } catch {} }
    };
    const deletePartial = () => { try { if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath); } catch {} };

    let received = 0;
    let lastContentType = '';
    let htmlChecked = false;
    let headBuf = Buffer.alloc(0);
    let lastProgressAt = 0;
    let resumes = 0;

    const makeGate = () => new Transform({
        transform(chunk, _enc, cb) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            received += buf.length;
            try { lease?.heartbeat?.(received); } catch {}
            if (received > 1800 * 1024 * 1024) {
                return cb(Object.assign(new Error('ফাইলটি 1.8GB-এর বেশি — ডাউনলোড বন্ধ করা হয়েছে'), { code: 'TIER3_OVERFLOW' }));
            }
            if (!htmlChecked) {
                headBuf = Buffer.concat([headBuf, buf]);
                if (headBuf.length >= 16 || received >= 16) {
                    htmlChecked = true;
                    const head = headBuf.subarray(0, 64).toString('utf8').trimStart();
                    if (/^</.test(head) || /<!doctype html/i.test(head)) {
                        return cb(Object.assign(new Error('ফাইল নয় — HTML পেজ এসেছে'), { code: 'NOT_A_FILE' }));
                    }
                }
                this.push(buf);
                headBuf = Buffer.alloc(0);
            } else {
                this.push(buf);
            }
            const now = Date.now();
            if (typeof onProgress === 'function' && now - lastProgressAt >= 2500) {
                lastProgressAt = now;
                try { onProgress(received, total); } catch {}
            }
            cb();
        },
        flush(cb) {
            if (!htmlChecked && headBuf.length > 0) {
                const head = headBuf.toString('utf8').trimStart();
                if (/^</.test(head)) {
                    return cb(Object.assign(new Error('ফাইল নয় — HTML পেজ এসেছে'), { code: 'NOT_A_FILE' }));
                }
            }
            cb();
        },
    });

    try {
        const get = httpGet || defaultHttpGet();
        for (let attempt = 0; ; attempt++) {
            const isResume = attempt > 0;
            const res = await get(url, {
                ...(netGuard ? netGuard.axiosConfig() : {}),
                responseType: 'stream',
                signal: controller.signal,
                maxRedirects: 5,
                timeout: 0,
                validateStatus: (s) => (isResume ? s === 206 : (s >= 200 && s < 400)),
                headers: {
                    'User-Agent': MOVIELINKBD_UA,
                    Accept: 'video/*,application/octet-stream,*/*;q=0.8',
                    ...(isResume ? { Range: `bytes=${received}-` } : {}),
                },
            });
            if (isResume && res?.status != null && res.status !== 206) {
                throw Object.assign(new Error('সার্ভার Range-রিজিউম মানেনি (206 আসেনি)'), { code: 'DOWNLOAD_FAILED' });
            }
            lastContentType = String(res?.headers?.['content-type'] || '');
            if (/text\/html/i.test(lastContentType)) {
                throw Object.assign(new Error('ফাইল নয় — HTML পেজ এসেছে'), { code: 'NOT_A_FILE' });
            }
            const stream = res?.data;
            if (!stream || typeof stream.on !== 'function') {
                throw Object.assign(new Error('মুভি ডাউনলোড স্ট্রিম পাওয়া যায়নি'), { code: 'DOWNLOAD_FAILED' });
            }
            const writeStream = fs.createWriteStream(diskPath, { flags: isResume ? 'a' : 'w' });
            try {
                await pipeline(stream, makeGate(), writeStream, { signal: controller.signal });
                break;
            } catch (e) {
                const canResume = acceptRanges === true
                    && received > 0
                    && resumes < MAX_RESUMES
                    && !controller.signal.aborted
                    && !(e && (e.code === 'NOT_A_FILE' || e.code === 'TIER3_OVERFLOW'
                        || e.code === 'WATCHDOG_ABORT' || e.code === 'DISK_FULL'));
                if (canResume) {
                    resumes++;
                    try { console.log(`[movie] resume ${resumes}/${MAX_RESUMES} from=${received}`); } catch {}
                    continue;
                }
                throw e;
            }
        }

        if (typeof onProgress === 'function') {
            try { onProgress(received, total || received); } catch {}
        }
        let diskSize = received;
        try { diskSize = fs.statSync(diskPath).size; } catch {}
        return {
            diskPath,
            sizeBytes: diskSize,
            contentType: lastContentType,
            cleanupFile: () => { try { if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath); } catch {} },
        };
    } catch (e) {
        deletePartial();
        const effectiveCode = (watchdogBreached && controller.signal.aborted
            && (!e || !e.code || e.code === 'ABORT_ERR'))
            ? 'WATCHDOG_ABORT'
            : ((e && e.code) || 'DOWNLOAD_FAILED');
        try {
            const stall = leaseSignal?.aborted ? ` stall=${String(leaseSignal.reason || 'aborted')}` : '';
            console.log(`[movie] download fail code=${effectiveCode}${stall}`);
        } catch {}
        if (effectiveCode === 'WATCHDOG_ABORT') {
            const err = new Error('RAM ওয়াচডগ (75%) — ডাউনলোড বাতিল, সরাসরি লিংক দেওয়া হচ্ছে');
            err.code = 'WATCHDOG_ABORT';
            throw err;
        }
        if (e && e.code === 'ABORT_ERR' && controller.signal.aborted) {
            const err = new Error('ডাউনলোড সময়সীমা/ওয়াচডগে বাতিল হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (controller.signal.aborted && !(e && e.code)) {
            const err = new Error('ডাউনলোড সময়সীমা/ওয়াচডগে বাতিল হয়েছে');
            err.code = 'DOWNLOAD_TIMEOUT';
            throw err;
        }
        if (e && (e.code === 'NOT_A_FILE' || e.code === 'TIER3_OVERFLOW' || e.code === 'DISK_FULL')) throw e;
        const err = new Error(`মুভি ডাউনলোড ব্যর্থ: ${String((e && e.message) || e || 'অজানা').slice(0, 140)}`);
        err.code = 'DOWNLOAD_FAILED';
        err.cause = e;
        throw err;
    } finally {
        cleanup();
    }
}

module.exports = {
    ENTRY_HOME,
    MOVIELINKBD_UA,
    VIDEO_STREAM_MAX_MB,
    VIDEO_STREAM_MAX_BYTES,
    VIDEO_SEND_MAX_BYTES,
    MOVIE_DOWNLOAD_TIMEOUT_MS,
    SEARCH_MAX_RESULTS,
    tierFor,
    preflightHead,
    fmtSizeDecimal,
    decodeFileToken,
    parseSizeLabel,
    normalizeQuality,
    unescapeHref,
    stripTags,
    resolveDomain,
    shardKeyFor,
    shardKeysFor,
    searchMovies,
    parseMoviePage,
    getMovieQualities,
    parseFilePage,
    parseDownloadPage,
    cleanFileName,
    resolveMovieFile,
    downloadMovieFile,
    // ── tricks follow-up ──
    transliterateBn,
    romanizeQuery,
    BN_TERM_MAP,
    parseMovieInfo,
    languageToBn,
    fetchPosterThumb,
    scoreSearchRows,
    searchLiveFallback,
    pickMirror,
    cacheR2Url,
    getCachedR2,
    dropCachedR2,
    verifyCachedUrl,
    resolveGpMirror,
    parseHlsMaster,
    parsePd2,
    pickHlsVariant,
    resolveHls,
    downloadHlsToMp4,
    suggestForMovie,
    cleanDisplayTitle,
    displayTitleHasYear,
    codecLabelFor,
    probeCodecForUrl,
    probeQualities,
    PROBE_QUALITIES_TOTAL_CAP_MS,
    _resetR2Cache: () => r2Cache.clear(),
    _resetCodecProbeCache: () => codecProbeCache.clear(),
};
