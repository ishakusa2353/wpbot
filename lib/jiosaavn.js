'use strict';
/**
 * Maya — JioSaavn audio provider (lib/jiosaavn.js).
 *
 * v6.0 Unit 3 — DIRECT official endpoint FIRST, saavn.dev wrapper as
 * fallback only (audit: keep the wrapper until the direct path proves
 * live on Railway).
 *
 * Direct path (VM-প্রমাণিত 2026-12-02 — আসল API থেকে):
 *   GET https://www.jiosaavn.com/api.php?__call=search.getResults
 *       &q=<query>&p=0&n=10&ctx=web6dot0&api_version=4
 *       &_format=json&_marker=0
 *   (লক্ষ্য: প্যারামিটার `q`, `query` নয় — `query=` দিলে API
 *   `INPUT_MISSING` দেয়।) Response: `{ results: [...] }`; প্রতিটি
 *   গানের `more_info.encrypted_media_url` DES-ECB (key `38346591`)
 *   দিয়ে এনক্রিপ্ট করা base64 — ডিক্রিপ্ট করলে 96kbps URL
 *   (`..._96.mp4`) মেলে; `more_info['320kbps']` সত্যি হলে `_96.mp4`
 *   → `_320.mp4` (160-ও একইভাবে) — এই suffix-বদলই saavn.js-এর
 *   পরিচিত নিয়ম, আর VM-এ Range-GET দিয়ে যাচাই করা: `_320.mp4`
 *   আসলেই 206 দেয়। DES pure-JS (lib/media/desEcb.js) — Node 22/24 +
 *   OpenSSL 3-এ `des-ecb` নেই, legacy-provider ফ্ল্যাগ নেওয়া হয়নি।
 *
 * Fallback: আগের saavn.dev wrapper (`/api/search/songs`) — direct
 * ব্যর্থ হলে (নেটওয়ার্ক/খালি ফল/ডিক্রিপ্ট-ব্যর্থতা) তবেই চলে।
 * দুই পথেই 320kbps FIRST (v5.5-A §2)।
 *
 * Railway লাইভ প্রমাণ এখনো বাকি: VM-এ direct পথ end-to-end প্রমাণিত
 * (সার্চ → ডিক্রিপ্ট → HEAD 200 → 320 Range-GET 206), কিন্তু
 * Railway-র egress থেকে jiosaavn.com কেমন আচরণ করে তা লাইভ টেস্টেই
 * জানা যাবে।
 */
const { getFetch } = require('./mayaFetch');
const { decrypt: desEcbDecrypt } = require('./media/desEcb');

const JIOSAAVN_DES_KEY = '38346591';
const DIRECT_API_URL = 'https://www.jiosaavn.com/api.php';

function getBase() {
    return String(process.env.JIOSAAVN_API_URL || 'https://saavn.dev').replace(/\/+$/, '');
}

/** base64 DES-ECB ciphertext → plaintext URL (ব্যর্থ হলে throw)। */
function decryptMediaUrl(encrypted) {
    const raw = String(encrypted || '').trim();
    if (!raw) throw new Error('empty encrypted media URL');
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) throw new Error('invalid base64 media URL');
    const plain = desEcbDecrypt(buf, JIOSAAVN_DES_KEY).toString('utf8').trim();
    if (!/^https?:\/\//i.test(plain)) throw new Error('decrypted media URL is not a URL');
    return plain;
}

/**
 * ডিক্রিপ্ট করা 96kbps URL থেকে কোয়ালিটি-ভেদ URL বানাও:
 * `..._96.mp4` → `..._320.mp4` / `..._160.mp4`। suffix না মিললে
 * মূল URL-ই ফেরত (কোয়ালিটি-বদল অসম্ভব হলে 96-ই চলে)।
 */
function withQuality(url, kbps) {
    const u = String(url || '');
    if (kbps === 320) return u.replace(/_96\.mp4$/i, '_320.mp4');
    if (kbps === 160) return u.replace(/_96\.mp4$/i, '_160.mp4');
    return u;
}

function pickDownloadUrl(entry) {
    const dls = Array.isArray(entry?.downloadUrl)
        ? entry.downloadUrl
        : (typeof entry?.downloadUrl === 'string' ? [{ quality: '160kbps', url: entry.downloadUrl }] : []);
    const byQuality = (q) => dls.find((d) => String(d?.quality || '').toLowerCase() === q && /^https?:\/\//i.test(String(d?.url || '')));
    // v5.5-A §2 — 320kbps FIRST: 320 → 160 → 96 → any।
    const chosen = byQuality('320kbps') || byQuality('160kbps') || byQuality('96kbps')
        || dls.find((d) => /^https?:\/\//i.test(String(d?.url || '')));
    return chosen?.url || '';
}

/**
 * Direct পথের একটা গান থেকে সেরা URL বের করো:
 * 1) `downloadUrl` অ্যারে থাকলে (কোয়ালিটি+এনক্রিপ্টেড লিংক) —
 *    প্রতিটি লিংক ডিক্রিপ্ট করে 320 → 160 → 96 বাছো।
 * 2) নইলে `more_info.encrypted_media_url` ডিক্রিপ্ট করো (96kbps);
 *    `more_info['320kbps']` সত্যি হলে 320-ভেদ নাও।
 */
function pickDirectUrl(song) {
    const dls = Array.isArray(song?.downloadUrl) ? song.downloadUrl : [];
    if (dls.length) {
        const decrypted = dls.map((d) => {
            try {
                return { quality: String(d?.quality || '').toLowerCase(), url: decryptMediaUrl(d?.link || d?.url || '') };
            } catch { return null; }
        }).filter(Boolean);
        const byQuality = (q) => decrypted.find((d) => d.quality === q && /^https?:\/\//i.test(d.url));
        const chosen = byQuality('320kbps') || byQuality('160kbps') || byQuality('96kbps')
            || decrypted.find((d) => /^https?:\/\//i.test(d.url));
        if (chosen?.url) return chosen.url;
    }
    const mi = song?.more_info || {};
    const base = decryptMediaUrl(mi.encrypted_media_url || '');
    const has320 = mi['320kbps'] === true || mi['320kbps'] === 'true' || mi['320kbps'] === '1' || mi['320kbps'] === 1;
    if (has320) {
        const u320 = withQuality(base, 320);
        if (u320 !== base) return u320;
    }
    return base;
}

async function searchDirect(query, { timeoutMs = 12000, fetchImpl = null } = {}) {
    const q = String(query || '').trim().slice(0, 150);
    if (!q) throw new Error('JioSaavn query empty');
    const f = fetchImpl || getFetch();
    if (!f) throw new Error('fetch unavailable');
    const url = `${DIRECT_API_URL}?__call=search.getResults&q=${encodeURIComponent(q)}&p=0&n=10&ctx=web6dot0&api_version=4&_format=json&_marker=0`;
    const res = await f(url, {
        headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
            Referer: 'https://www.jiosaavn.com/',
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`JioSaavn direct HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    if (data?.error) throw new Error(`JioSaavn direct error: ${data.error?.msg || data.error?.code || 'unknown'}`);
    const results = Array.isArray(data?.results) ? data.results : [];
    const first = results[0];
    if (!first) throw new Error('JioSaavn returned no songs');
    const dlUrl = pickDirectUrl(first);
    if (!dlUrl) throw new Error('JioSaavn returned no download URL');
    return {
        url: dlUrl,
        title: String(first?.title || first?.name || '').trim() || null,
        provider: 'JioSaavn',
    };
}

async function searchViaWrapper(query, { timeoutMs = 12000, fetchImpl = null } = {}) {
    const q = String(query || '').trim().slice(0, 150);
    if (!q) throw new Error('JioSaavn query empty');
    const f = fetchImpl || getFetch();
    if (!f) throw new Error('fetch unavailable');
    const res = await f(`${getBase()}/api/search/songs?query=${encodeURIComponent(q)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'MayaBot/1.0' },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`JioSaavn HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    const results = Array.isArray(data?.data?.results)
        ? data.data.results
        : (Array.isArray(data?.results) ? data.results : []);
    const first = results[0];
    if (!first) throw new Error('JioSaavn returned no songs');
    const url = pickDownloadUrl(first);
    if (!url) throw new Error('JioSaavn returned no download URL');
    return {
        url,
        title: String(first?.name || first?.title || '').trim() || null,
        provider: 'JioSaavn',
    };
}

/**
 * Direct FIRST, wrapper fallback। Direct ব্যর্থ হলে এক লাইন লগ —
 * Railway লগে কোন পথ সার্ভ করল তা যেন দেখা যায়।
 */
async function searchAudio(query, { timeoutMs = 12000, fetchImpl = null } = {}) {
    try {
        return await searchDirect(query, { timeoutMs, fetchImpl });
    } catch (directErr) {
        try { console.log(`[jiosaavn] direct failed (${String(directErr?.message || directErr).slice(0, 80)}), wrapper fallback`); } catch {}
        return await searchViaWrapper(query, { timeoutMs, fetchImpl });
    }
}

module.exports = { searchAudio, searchDirect, searchViaWrapper, getBase, pickDownloadUrl, pickDirectUrl, decryptMediaUrl, withQuality };
