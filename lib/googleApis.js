'use strict';
/**
 * Maya Google APIs — lib/googleApis.js।
 * YouTube Data API v3 + Google Books API — চাবি দিয়ে (API key) চলে,
 * বিলিং লাগে না, OAuth লাগে না। চাবি শুধু env থেকে
 * (YOUTUBE_API_KEY, GOOGLE_CLOUD_API_KEY) — কখনো হার্ডকোড নয়, কখনো
 * লগে নয়। GOOGLE_API_KEY নামটি ব্যবহার করা যাবে না — সেটি settings.js-এ
 * Gemini-র চাবি-বেস (collectApiKeys), ওখানে হাত দিলে Gemini রোটেশন
 * ভাঙবে / চাবি অন্য সার্ভিসে লিক করবে।
 *
 * কোটা (ফ্রি, বিলিং ছাড়া): YouTube 10,000 ইউনিট/দিন (search.list আলাদা
 * 100/দিন বাকেট — এই ফাইলে search.list ব্যবহার করা হয় না, তাই ওই
 * বাকেট .play-এর জন্য সংরক্ষিত); Books ~1,000 রিকোয়েস্ট/দিন।
 * স্থানীয় গার্ড Google-র সীমার 80%-এ থামে (8,000 ইউনিট / 800
 * রিকোয়েস্ট) — Google-র hard 403 আগে থেকে ঠেকাতে। Google-ই চূড়ান্ত
 * কর্তৃপক্ষ; গার্ড শুধু নিরাপত্তা-জাল। তারিখ Asia/Dhaka অনুযায়ী।
 * নেটওয়ার্ক: lib/mayaFetch.fetchJson (10s টাইমআউট) — টেস্টে
 * globalThis.fetch স্টাব করে নেটওয়ার্ক ছাড়াই যাচাই করা যায়।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const path = require('path');
const { fetchJson } = require('./mayaFetch');

const YOUTUBE_BASE = 'https://www.googleapis.com/youtube/v3';
const BOOKS_BASE = 'https://www.googleapis.com/books/v1/volumes';
const FETCH_TIMEOUT_MS = 10000;

// স্থানীয় গার্ড — Google-র ফ্রি সীমার 80%।
const YOUTUBE_DAILY_CAP = 8000;
const BOOKS_DAILY_CAP = 800;

const MSG_NO_YT_KEY = 'YouTube চাবি সেট করা নেই — ওনারকে YOUTUBE_API_KEY সেট করতে বলো।';
const MSG_NO_BOOKS_KEY = 'Google Books চাবি সেট করা নেই — ওনারকে GOOGLE_CLOUD_API_KEY সেট করতে বলো।';
const MSG_YT_QUOTA = 'আজকের YouTube কোটা শেষ হয়েছে — কাল আবার চেষ্টা করো।';
const MSG_BOOKS_QUOTA = 'আজকের বই-খোঁজার কোটা শেষ হয়েছে — কাল আবার চেষ্টা করো।';
const MSG_YT_403 = 'YouTube চাবি বা কোটায় সমস্যা হয়েছে — ওনারকে চাবি/কোটা যাচাই করতে বলো।';
const MSG_BOOKS_403 = 'Google Books চাবি বা কোটায় সমস্যা হয়েছে — ওনারকে চাবি/কোটা যাচাই করতে বলো।';
const MSG_VIDEO_NOT_FOUND = 'এই ভিডিওটি পাওয়া যায়নি — লিংক বা ID ঠিক আছে কি না দেখো।';
const MSG_CHANNEL_NOT_FOUND = 'এই চ্যানেলটি পাওয়া যায়নি — হ্যান্ডেল বা ID ঠিক আছে কি না দেখো।';
const MSG_NO_BOOKS = 'এই নামে কোনো বই পাওয়া যায়নি — অন্য নামে চেষ্টা করো।';
const MSG_ERROR = 'তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।';

// ── চাবি (env-only, trimmed, কখনো লগ নয়) ──────────────────────────────

function getYoutubeKey() {
    const k = (process.env.YOUTUBE_API_KEY || '').trim();
    return k || '';
}

function getBooksKey() {
    const k = (process.env.GOOGLE_CLOUD_API_KEY || '').trim();
    return k || '';
}

// ── কোটা স্টোর (data/google_quota.json; টেস্টে override যায়) ──────────

let quotaPathOverride = null;
function setQuotaPathOverride(p) { quotaPathOverride = p || null; }
function resetQuotaPathOverride() { quotaPathOverride = null; }
function quotaFilePath() {
    return quotaPathOverride || path.join(__dirname, '..', 'data', 'google_quota.json');
}

/** YYYY-MM-DD, Asia/Dhaka। */
function dhakaDate(date) {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date || new Date());
    } catch { return (date || new Date()).toISOString().slice(0, 10); }
}

function freshQuota(dateStr) {
    return { date: dateStr, youtubeUnits: 0, booksRequests: 0 };
}

function loadQuota() {
    const today = dhakaDate();
    try {
        const raw = JSON.parse(fs.readFileSync(quotaFilePath(), 'utf8'));
        if (!raw || typeof raw !== 'object') return freshQuota(today);
        if (raw.date !== today) return freshQuota(today);
        return {
            date: today,
            youtubeUnits: Number(raw.youtubeUnits) > 0 ? Number(raw.youtubeUnits) : 0,
            booksRequests: Number(raw.booksRequests) > 0 ? Number(raw.booksRequests) : 0
        };
    } catch { return freshQuota(today); }
}

function saveQuota(state) {
    try {
        fs.mkdirSync(path.dirname(quotaFilePath()), { recursive: true });
        fs.writeFileSync(quotaFilePath(), JSON.stringify(state), 'utf8');
    } catch { /* কোটা ফাইল লেখা না গেলে বট থামবে না — Google-ই কর্তৃপক্ষ */ }
}

/** YouTube বাজেট: units খরচের আগে যাচাই + সংরক্ষণ। */
function checkYoutubeBudget(units) {
    const q = loadQuota();
    const used = q.youtubeUnits;
    if (used + units > YOUTUBE_DAILY_CAP) {
        return { ok: false, remaining: Math.max(0, YOUTUBE_DAILY_CAP - used) };
    }
    q.youtubeUnits = used + units;
    saveQuota(q);
    return { ok: true, remaining: YOUTUBE_DAILY_CAP - q.youtubeUnits };
}

/** Books বাজেট: ১ রিকোয়েস্ট। */
function checkBooksBudget() {
    const q = loadQuota();
    const used = q.booksRequests;
    if (used + 1 > BOOKS_DAILY_CAP) {
        return { ok: false, remaining: Math.max(0, BOOKS_DAILY_CAP - used) };
    }
    q.booksRequests = used + 1;
    saveQuota(q);
    return { ok: true, remaining: BOOKS_DAILY_CAP - q.booksRequests };
}

function markYoutubeExhausted() {
    const q = loadQuota();
    q.youtubeUnits = YOUTUBE_DAILY_CAP;
    saveQuota(q);
}

function markBooksExhausted() {
    const q = loadQuota();
    q.booksRequests = BOOKS_DAILY_CAP;
    saveQuota(q);
}

// ── পার্সার (pure — নেটওয়ার্ক ছাড়াই টেস্ট যায়) ───────────────────────

/** ভিডিও ID বের করো: watch?v=, youtu.be/, /shorts/, /embed/, /live/, খালি ID। */
function parseVideoId(input) {
    const t = String(input || '').trim();
    if (!t) return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
    let u = null;
    try { u = new URL(t.startsWith('http') ? t : 'https://' + t); } catch { return null; }
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const segs = u.pathname.split('/').filter(Boolean);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be' && segs[0] && /^[A-Za-z0-9_-]{11}$/.test(segs[0])) return segs[0];
    if ((segs[0] === 'shorts' || segs[0] === 'embed' || segs[0] === 'live' || segs[0] === 'v') &&
        segs[1] && /^[A-Za-z0-9_-]{11}$/.test(segs[1])) return segs[1];
    return null;
}

/** চ্যানেল ইনপুট: UC… ID নাকি @handle — /channel/ ও /@ লিংকও চলে। */
function parseChannelInput(input) {
    const t = String(input || '').trim();
    if (!t) return null;
    if (/^UC[A-Za-z0-9_-]{22}$/.test(t)) return { type: 'id', id: t };
    if (t.startsWith('@') && t.length > 1 && /^@[\w.-]{1,30}$/.test(t)) return { type: 'handle', handle: t };
    let u = null;
    try { u = new URL(t.startsWith('http') ? t : 'https://' + t); } catch { return null; }
    if (!/^(www\.)?youtube\.com$/.test(u.hostname)) return null;
    const segs = u.pathname.split('/').filter(Boolean);
    if (segs[0] === 'channel' && segs[1] && /^UC[A-Za-z0-9_-]{22}$/.test(segs[1])) {
        return { type: 'id', id: segs[1] };
    }
    if (segs[0] && segs[0].startsWith('@') && /^@[\w.-]{1,30}$/.test(segs[0])) {
        return { type: 'handle', handle: segs[0] };
    }
    return null;
}

/** ISO 8601 সময়কাল (PT1H2M3S) → 1:02:03 / 5:30 / 0:45। */
function formatDuration(iso) {
    const m = String(iso || '').match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    if (!m) return String(iso || '0:00');
    const days = Number(m[1] || 0);
    const h = Number(m[2] || 0) + days * 24;
    const min = Number(m[3] || 0);
    const sec = Number(m[4] || 0);
    const mm = String(min).padStart(2, '0');
    const ss = String(sec).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : min + ':' + ss;
}

/** সংখ্যা সংক্ষেপ: 999 → 999, 1500 → 1.5K, 1234567 → 1.2M। */
function formatCount(n) {
    const num = Number(n) || 0;
    if (num >= 1000000) return trim1(num / 1000000) + 'M';
    if (num >= 1000) return trim1(num / 1000) + 'K';
    return String(num);
}
function trim1(x) {
    const s = x.toFixed(1);
    return s.endsWith('.0') ? s.slice(0, -2) : s;
}

// ── API কল (fetchJson ইনজেক্টেবল — opts.fetchJson; ডিফল্ট mayaFetch) ──

function buildUrl(base, params, key) {
    const q = new URLSearchParams({ ...params, key });
    return base + '?' + q.toString();
}

async function youtubeGet(endpoint, params, opts) {
    const key = getYoutubeKey();
    const fj = (opts && opts.fetchJson) || fetchJson;
    return fj(buildUrl(YOUTUBE_BASE + '/' + endpoint, params, key), undefined, FETCH_TIMEOUT_MS);
}

async function booksGet(params, opts) {
    const key = getBooksKey();
    const fj = (opts && opts.fetchJson) || fetchJson;
    return fj(buildUrl(BOOKS_BASE, params, key), undefined, FETCH_TIMEOUT_MS);
}

function isHttp403(err) {
    return /HTTP 403/.test(String((err && err.message) || err || ''));
}

// ── YouTube: ভিডিও তথ্য (videos.list — ১ ইউনিট) ──────────────────────

function parseVideoResponse(json) {
    const item = json && Array.isArray(json.items) ? json.items[0] : null;
    if (!item) return null;
    const sn = item.snippet || {};
    const st = item.statistics || {};
    const cd = item.contentDetails || {};
    return {
        videoId: item.id || '',
        title: sn.title || 'অজানা ভিডিও',
        channelTitle: sn.channelTitle || 'অজানা চ্যানেল',
        channelId: sn.channelId || '',
        publishedAt: sn.publishedAt || '',
        duration: formatDuration(cd.duration || ''),
        durationRaw: cd.duration || '',
        viewCount: Number(st.viewCount) || 0,
        likeCount: Number(st.likeCount) || 0,
        commentCount: Number(st.commentCount) || 0,
        viewCountText: formatCount(st.viewCount),
        likeCountText: formatCount(st.likeCount)
    };
}

async function youtubeVideoInfo(videoId, opts) {
    const id = parseVideoId(videoId);
    if (!id) return { ok: false, reason: 'invalid', message: 'ভিডিও লিংক বা ID ঠিক নয় — YouTube লিংক দাও।' };
    if (!getYoutubeKey()) return { ok: false, reason: 'no-key', message: MSG_NO_YT_KEY };
    const budget = checkYoutubeBudget(1);
    if (!budget.ok) return { ok: false, reason: 'quota', message: MSG_YT_QUOTA };
    try {
        const json = await youtubeGet('videos', { part: 'snippet,contentDetails,statistics', id }, opts);
        const data = parseVideoResponse(json);
        if (!data) return { ok: false, reason: 'not-found', message: MSG_VIDEO_NOT_FOUND };
        return { ok: true, data };
    } catch (err) {
        if (isHttp403(err)) { markYoutubeExhausted(); return { ok: false, reason: 'quota', message: MSG_YT_403 }; }
        return { ok: false, reason: 'error', message: MSG_ERROR };
    }
}

// ── YouTube: চ্যানেল তথ্য + সর্বশেষ ৫ আপলোড (২ ইউনিট) ────────────────

function parseChannelResponse(json) {
    const item = json && Array.isArray(json.items) ? json.items[0] : null;
    if (!item) return null;
    const sn = item.snippet || {};
    const st = item.statistics || {};
    const cd = item.contentDetails || {};
    return {
        channelId: item.id || '',
        title: sn.title || 'অজানা চ্যানেল',
        handle: sn.customUrl || '',
        description: sn.description || '',
        subscriberCount: Number(st.subscriberCount) || 0,
        viewCount: Number(st.viewCount) || 0,
        videoCount: Number(st.videoCount) || 0,
        subscriberCountText: formatCount(st.subscriberCount),
        viewCountText: formatCount(st.viewCount),
        uploadsPlaylistId: (cd.relatedPlaylists && cd.relatedPlaylists.uploads) || ''
    };
}

function parsePlaylistItemsResponse(json) {
    const items = (json && Array.isArray(json.items) ? json.items : []).map((it) => {
        const sn = it.snippet || {};
        const rid = (sn.resourceId && sn.resourceId.videoId) || '';
        return { title: sn.title || 'অজানা ভিডিও', videoId: rid, publishedAt: sn.publishedAt || '' };
    });
    return {
        items,
        totalResults: (json && json.pageInfo && Number(json.pageInfo.totalResults)) || items.length
    };
}

async function youtubeChannelInfo(input, opts) {
    const parsed = parseChannelInput(input);
    if (!parsed) return { ok: false, reason: 'invalid', message: 'চ্যানেল হ্যান্ডেল (@নাম) বা ID ঠিক নয় — @handle বা চ্যানেল লিংক দাও।' };
    if (!getYoutubeKey()) return { ok: false, reason: 'no-key', message: MSG_NO_YT_KEY };
    const budget = checkYoutubeBudget(2);
    if (!budget.ok) return { ok: false, reason: 'quota', message: MSG_YT_QUOTA };
    try {
        const params = { part: 'snippet,contentDetails,statistics' };
        if (parsed.type === 'id') params.id = parsed.id;
        else params.forHandle = parsed.handle;
        const json = await youtubeGet('channels', params, opts);
        const ch = parseChannelResponse(json);
        if (!ch) return { ok: false, reason: 'not-found', message: MSG_CHANNEL_NOT_FOUND };
        let latest = [];
        if (ch.uploadsPlaylistId) {
            try {
                const pl = await youtubeGet('playlistItems', { part: 'snippet', playlistId: ch.uploadsPlaylistId, maxResults: 5 }, opts);
                latest = parsePlaylistItemsResponse(pl).items;
            } catch { latest = []; }
        }
        return { ok: true, data: { ...ch, latest } };
    } catch (err) {
        if (isHttp403(err)) { markYoutubeExhausted(); return { ok: false, reason: 'quota', message: MSG_YT_403 }; }
        return { ok: false, reason: 'error', message: MSG_ERROR };
    }
}

// ── YouTube: প্লেলিস্ট আইটেম (শিরোনাম + আইটেম — ২ ইউনিট) ────────────

function parsePlaylistResponse(json) {
    const item = json && Array.isArray(json.items) ? json.items[0] : null;
    if (!item) return null;
    return { title: (item.snippet && item.snippet.title) || '' };
}

async function youtubePlaylistItems(playlistId, opts) {
    const id = String(playlistId || '').trim();
    if (!id) return { ok: false, reason: 'invalid', message: 'প্লেলিস্ট ID ঠিক নয়।' };
    if (!getYoutubeKey()) return { ok: false, reason: 'no-key', message: MSG_NO_YT_KEY };
    const budget = checkYoutubeBudget(2);
    if (!budget.ok) return { ok: false, reason: 'quota', message: MSG_YT_QUOTA };
    let title = '';
    try {
        const pj = await youtubeGet('playlists', { part: 'snippet', id }, opts);
        const pt = parsePlaylistResponse(pj);
        if (pt) title = pt.title;
    } catch { /* শিরোনাম না পেলেও আইটেম দেওয়া যাবে */ }
    try {
        const json = await youtubeGet('playlistItems', { part: 'snippet', playlistId: id, maxResults: 50 }, opts);
        const parsed = parsePlaylistItemsResponse(json);
        return { ok: true, data: { title, totalResults: parsed.totalResults, items: parsed.items } };
    } catch (err) {
        if (isHttp403(err)) { markYoutubeExhausted(); return { ok: false, reason: 'quota', message: MSG_YT_403 }; }
        return { ok: false, reason: 'error', message: MSG_ERROR };
    }
}

// ── Google Books: খোঁজা (১ রিকোয়েস্ট/ব্যবহার) ───────────────────────

function parseBooksResponse(json) {
    const items = (json && Array.isArray(json.items) ? json.items : []).slice(0, 5).map((it) => {
        const v = it.volumeInfo || {};
        return {
            title: v.title || 'অজানা বই',
            authors: Array.isArray(v.authors) ? v.authors : [],
            publisher: v.publisher || '',
            publishedDate: v.publishedDate || '',
            year: String(v.publishedDate || '').slice(0, 4),
            pageCount: Number(v.pageCount) || 0,
            averageRating: typeof v.averageRating === 'number' ? v.averageRating : null,
            description: v.description || '',
            previewLink: v.previewLink || '',
            infoLink: v.infoLink || ''
        };
    });
    return { totalItems: Number((json && json.totalItems) || 0), items };
}

async function booksSearchVolumes(query, opts) {
    const q = String(query || '').trim();
    if (!q) return { ok: false, reason: 'invalid', message: 'বইয়ের নাম, লেখক বা ISBN দাও।' };
    if (!getBooksKey()) return { ok: false, reason: 'no-key', message: MSG_NO_BOOKS_KEY };
    const budget = checkBooksBudget();
    if (!budget.ok) return { ok: false, reason: 'quota', message: MSG_BOOKS_QUOTA };
    try {
        const json = await booksGet({ q, maxResults: 5 }, opts);
        const data = parseBooksResponse(json);
        if (!data.items.length) return { ok: false, reason: 'not-found', message: MSG_NO_BOOKS };
        return { ok: true, data };
    } catch (err) {
        if (isHttp403(err)) { markBooksExhausted(); return { ok: false, reason: 'quota', message: MSG_BOOKS_403 }; }
        return { ok: false, reason: 'error', message: MSG_ERROR };
    }
}

module.exports = {
    YOUTUBE_DAILY_CAP,
    BOOKS_DAILY_CAP,
    MSG_NO_YT_KEY,
    MSG_NO_BOOKS_KEY,
    MSG_YT_QUOTA,
    MSG_BOOKS_QUOTA,
    MSG_YT_403,
    MSG_BOOKS_403,
    MSG_VIDEO_NOT_FOUND,
    MSG_CHANNEL_NOT_FOUND,
    MSG_NO_BOOKS,
    MSG_ERROR,
    getYoutubeKey,
    getBooksKey,
    dhakaDate,
    loadQuota,
    saveQuota,
    checkYoutubeBudget,
    checkBooksBudget,
    markYoutubeExhausted,
    markBooksExhausted,
    setQuotaPathOverride,
    resetQuotaPathOverride,
    parseVideoId,
    parseChannelInput,
    formatDuration,
    formatCount,
    parseVideoResponse,
    parseChannelResponse,
    parsePlaylistItemsResponse,
    parsePlaylistResponse,
    parseBooksResponse,
    youtubeGet,
    booksGet,
    youtubeVideoInfo,
    youtubeChannelInfo,
    youtubePlaylistItems,
    booksSearchVolumes
};
