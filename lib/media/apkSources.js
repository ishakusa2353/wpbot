'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — .APK sources v8.0 U13 (§3).
 *
 * রেজলভার (`.apk <query>` — স্টোর-মাত্র; GitHub এখানে নেই, `.apk get`
 * আলাদা পথে lib/media/githubApk.js):
 *   (0) DOWNLOAD CENTER — সাইটের /downloads.json ম্যানিফেস্ট
 *       (lib/media/downloadCenter.js, বিকল্প A)। মিললে সেটাই জেতে;
 *       ম্যানিফেস্ট না থাকলে/ফেচ ব্যর্থ হলে নীরবে স্কিপ — কখনো throw নয়।
 *   (1) CURATED MAP — হাতে-যাচাই করা প্যাকেজ নাম (Free Fire-এর মতো অ্যাপ
 *       Aptoide-এর সার্চ ইনডেক্সে নেই — 2026-12-02 লাইভ প্রোব: `free fire`
 *       → total 1000 count 0, `Free Fire Max` → শুধু ক্লোন, `freefire` →
 *       টিপস-অ্যাপ; তাই ম্যাপ ছাড়া এগুলো কখনো পাওয়া যেত না)।
 *   (2) Aptoide v7 `apps/search` — একমাত্র যাচাই করা এনডপয়েন্ট।
 *       প্যাকেজ-লুকআপ এনডপয়েন্ট যাচাই করা হয়েছে, কাজ করে না:
 *       `apps/get?package=` প্যারামিটার উপেক্ষা করে (অসম্পর্কিত ২৫টি),
 *       `apps/getApp?package=` → 404, `listApps?package_name=` উপেক্ষা
 *       করে, `search?query=<package>` → count 0। তাই tier (2) সার্চ-মাত্র।
 *       v8.0 U13 — প্রথম ফলাফল আর জেতে না: সর্বোচ্চ 10টি প্রার্থী এনে
 *       lib/media/apkMatch দিয়ে স্কোর করা হয় (নাম-মিল + প্যাকেজ +
 *       ডাউনলোড/রেটিং); সেরাটির স্কোর থ্রেশহোল্ডের নিচে হলে ভুল অ্যাপ
 *       পাঠানো হয় না — top-3 দেখিয়ে জিজ্ঞেস করা হয় (ambiguous)।
 *       সুরক্ষা: curated কোয়েরিতে Aptoide-এর ফলাফলের package ম্যাপের
 *       package-এর সাথে না মিললে সেটা ক্লোন/ভুল অ্যাপ — বাতিল করা হয়।
 *   (3) APKPure — স্টোরের নিজের পেজ থেকে ডাউনলোড লিংক
 *       পার্স করা হয়; CDN URL কখনো আন্দাজে বানানো হয় না, শুধু স্টোরের
 *       পেজ/রিডাইরেক্ট থেকে নেওয়া হয়। লাইভ অবস্থা (প্রোব 2026-12-03,
 *       এই নেটওয়ার্ক থেকে): apkpure.com-এর সার্চ-পেজ ও অ্যাপ-পেজ
 *       দুটোই Cloudflare চ্যালেঞ্জ (403 "Just a moment"); version API
 *       (tapi.pureapk.com) 200 দেয় কিন্তু version_list সবসময় খালি
 *       (whatsapp-ও); direct এনডপয়েন্ট (d.apkpure.net) 404 দেয় বা
 *       হোমপেজে (https://apkpure.com/) 302 করে — হোমপেজ-রিডাইরেক্ট
 *       "ফাইল পাওয়া যায়নি"-র চিহ্ন, কখনো ডাউনলোড নয় (A3.1-এ বাতিল)।
 *       তাই সার্চ-স্ক্র্যাপ এখন শুধু fallback discovery — পরিচিত
 *       package-এর প্রাথমিক পথ direct এনডপয়েন্ট (A1.4 Tier 2), আর
 *       স্ক্র্যাপের ব্যর্থতায় লগে NAMED reason আসে (challenge/http/
 *       transport/empty — নীরব "error" নয়)। Railway-তে আচরণ আলাদা
 *       হতে পারে (datacenter IP-ভেদে) — প্রোবের দাবি শুধু এই VM-এর।
 *       v8.0 U16 A3.2 — Uptodown REMOVED: কোনো প্রোবে কখনো কাজ করেনি
 *       (সব পাথ 404/410/400; লাইভ উইন্ডোতে tryUptodown সবসময় 'none';
 *       কোনো direct URL-ও পাওয়া যায়নি) — মৃত tier ল্যাডারে রাখা হয় না।
 *   (4) no-file — কোনো সোর্স থেকে সরাসরি APK URL না মিললে
 *       { source:'no-file', tried:[...] } — কলার চেষ্টা-করা সোর্সের
 *       নাম-সহ সৎ বার্তা দেয়। v8.0 U16 A1.4-এ curated-link (Tier-4
 *       লিংক-কার্ড) বাতিল: Prime-এর নিয়ম — `.apk` ফাইলই দেয়, লিংক নয়।
 *
 * প্রতিটি tier ব্যর্থ হলে null/'none' ফেরত দেয়, কলার পরের tier-এ যায়;
 * শুধু সব tier ট্রান্সপোর্ট-ব্যর্থ হলে (কোনো নিশ্চিত উত্তর ছাড়া)
 * resolveApk throw করে — কলার "আনতে পারিনি" পথে যায়। httpGet
 * ইনজেক্ট করা যায় (পরীক্ষার জন্য); না দিলে lazy axios।
 */

const apkMatch = require('./apkMatch');
const downloadCenter = (() => {
    try { return require('./downloadCenter'); } catch { return null; }
})();

const APTOIDE_SEARCH_URL = 'https://ws75.aptoide.com/api/7/apps/search';
const APKPure_SEARCH_URL = 'https://apkpure.com/search';
const APKPure_VERSION_API = 'https://tapi.pureapk.com/v3/get_app_his_version';
const APKPure_DIRECT_BASE = 'https://d.apkpure.net/b/APK';
const FDROID_API = 'https://f-droid.org/api/v1/packages';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/** v5.0 — Railway-ডিবাগ লগ: কোন tier জিতল/হারল, এক লাইনে। */
function log(...args) {
    try { console.log('[apkSources]', ...args); } catch {}
}

/**
 * Curated map: normalized query → { package, name, apkpureSlug }.
 * Package নামগুলো সুপরিচিত অফিসিয়াল ID; যেখানে লাইভ প্রোবে ✅ মিলেছে
 * (pubg → com.tencent.ig, whatsapp → com.whatsapp) সেখানে Aptoide-এর
 * ফলাফলের সাথেও মিলিয়ে নেওয়া হয়েছে। Slug-গুলো স্টোরের ক্যানোনিকাল
 * পেজ-পাথ; শুধু পেজ-ফেচে ব্যবহৃত হয় — ডাউনলোড URL কখনো slug থেকে
 * বানানো হয় না।
 */
const CURATED_MAP = {
    'free fire': { package: 'com.dts.freefireth', name: 'Free Fire', apkpureSlug: 'garena-free-fire' },
    'freefire': { package: 'com.dts.freefireth', name: 'Free Fire', apkpureSlug: 'garena-free-fire' },
    'free fire max': { package: 'com.dts.freefiremax', name: 'Free Fire MAX', apkpureSlug: 'free-fire-max' },
    'freefire max': { package: 'com.dts.freefiremax', name: 'Free Fire MAX', apkpureSlug: 'free-fire-max' },
    'pubg mobile': { package: 'com.tencent.ig', name: 'PUBG MOBILE', apkpureSlug: 'pubg-mobile' },
    'pubg': { package: 'com.tencent.ig', name: 'PUBG MOBILE', apkpureSlug: 'pubg-mobile' },
    'whatsapp': { package: 'com.whatsapp', name: 'WhatsApp', apkpureSlug: 'whatsapp-android' },
    'telegram': { package: 'org.telegram.messenger', name: 'Telegram', apkpureSlug: 'telegram' },
    'tiktok': { package: 'com.zhiliaoapp.musically', name: 'TikTok', apkpureSlug: 'tiktok' },
    'facebook': { package: 'com.facebook.katana', name: 'Facebook', apkpureSlug: 'facebook' },
    'instagram': { package: 'com.instagram.android', name: 'Instagram', apkpureSlug: 'instagram' },
    'youtube': { package: 'com.google.android.youtube', name: 'YouTube', apkpureSlug: 'youtube' },
    'messenger': { package: 'com.facebook.orca', name: 'Messenger', apkpureSlug: 'messenger' },
    'mlbb': { package: 'com.mobile.legends', name: 'Mobile Legends: Bang Bang', apkpureSlug: 'mobile-legends-bang-bang' },
    'mobile legends': { package: 'com.mobile.legends', name: 'Mobile Legends: Bang Bang', apkpureSlug: 'mobile-legends-bang-bang' },
    'mobilelegends': { package: 'com.mobile.legends', name: 'Mobile Legends: Bang Bang', apkpureSlug: 'mobile-legends-bang-bang' },
};

/** lowercase → trim → hyphen/underscore-কে space → একাধিক space একটিতে। */
function normalizeQuery(q) {
    return String(q || '').toLowerCase().trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function curatedFor(query) {
    return CURATED_MAP[normalizeQuery(query)] || null;
}

function apkpurePageUrl(entry) {
    if (!entry || !entry.apkpureSlug || !entry.package) return '';
    return `https://apkpure.com/${entry.apkpureSlug}/${entry.package}`;
}

/** Pure: Aptoide ফলাফল → প্রথম অ্যাপের তথ্য (commands/apk.js-এর pickApk-এর মতো)। */
function pickAptoideResult(data) {
    const list = pickAptoideCandidates(data);
    return list[0] || null;
}

/** Pure: Aptoide ফলাফল → সব প্রার্থী (স্কোরিংয়ের জন্য, সর্বোচ্চ 10টি)। */
function pickAptoideCandidates(data) {
    const list = (data && data.datalist && data.datalist.list) || [];
    const out = [];
    for (const first of list.slice(0, 10)) {
        if (!first || !first.file || !first.file.path) continue;
        out.push({
            name: first.name || 'app',
            package: first.package || '',
            version: first.file.vername || '',
            size: first.file.filesize || 0,
            downloads: first.stats && first.stats.downloads,
            rating: (first.stats && first.stats.rating && first.stats.rating.avg) || '',
            developer: (first.developer && first.developer.name) || '',
            minSdk: first.file.minsdk || first.file.minSdk || '',
            url: first.file.path,
            obb: first.obb || null,
        });
    }
    return out;
}

function defaultHttpGet() {
    return require('axios').get;
}

function isChallengePage(html) {
    return /just a moment|challenges\.cloudflare\.com|cf-challenge|attention required/i.test(html);
}

/** APKPure পেজ থেকে প্রথম `/download`-যুক্ত href খোঁজা (relative হলে resolve)। */
function findDownloadHref(html, pageUrl) {
    if (typeof html !== 'string') return '';
    const re = /href="([^"]*?\/download[^"]*)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const href = (m[1] || '').trim();
        if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
        try { return new URL(href, pageUrl).toString(); } catch { continue; }
    }
    return '';
}

/**
 * ডাউনলোড-পেজ → আসল CDN URL। শুধু স্টোরের নিজের রিডাইরেক্ট (Location)
 * বা পেজের ভেতরের CDN href থেকে নেওয়া হয় — কখনো আন্দাজে বানানো হয় না।
 * accept(hostname, pathname): CDN হোস্ট যাচাই (স্টোরভেদে আলাদা)।
 */
async function followDownloadPage(httpGet, downloadPageUrl, accept) {
    try {
        const res = await httpGet(downloadPageUrl, {
            maxRedirects: 0,
            timeout: 15000,
            validateStatus: () => true,
            headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
        });
        const status = Number(res && res.status) || 0;
        const loc = res && res.headers && (res.headers.location || res.headers.Location);
        if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && loc) {
            let finalUrl = '';
            try { finalUrl = new URL(String(loc), downloadPageUrl).toString(); } catch { return ''; }
            let u = null;
            try { u = new URL(finalUrl); } catch { return ''; }
            if (u.protocol !== 'https:') return '';
            if (typeof accept === 'function' && !accept(u.hostname, u.pathname)) return '';
            return finalUrl;
        }
        if (status === 200 && typeof res.data === 'string' && !isChallengePage(res.data)) {
            const m = res.data.match(/href="(https:\/\/[a-z0-9.-]*?apkpure[a-z0-9.-]*\/[^"]+)"/i);
            if (m && m[1]) return m[1];
        }
        return '';
    } catch {
        return '';
    }
}

/** Tier (2): Aptoide search — { apk, error }: error=true শুধু ট্রান্সপোর্ট
 *  ব্যর্থতায় (throw); খালি লিস্ট (200, count 0) নিশ্চিত "নেই" উত্তর।
 *  v8.0 U13 — প্রথম ফলাফল নয়, সর্বোচ্চ 10 প্রার্থীর লিস্ট (স্কোরিংয়ের
 *  জন্য); searchAptoide প্রথমটি ফেরত দেয় (পেছন-সামঞ্জস্য)। */
async function searchAptoideList(httpGet, query) {
    try {
        const res = await httpGet(APTOIDE_SEARCH_URL, {
            params: { query, limit: 10 },
            timeout: 15000,
        });
        return { list: pickAptoideCandidates(res && res.data), error: false };
    } catch {
        return { list: [], error: true };
    }
}

async function searchAptoide(httpGet, query) {
    const r = await searchAptoideList(httpGet, query);
    return { apk: r.list[0] || null, error: r.error };
}

/**
 * APKPure অ্যাপ-পেজ → { ok:'download', url, version, pageUrl }
 * | { ok:'page', pageUrl } (পেজ খুলেছে কিন্তু ডাউনলোড লিংক মেলেনি)
 * | { ok:'none' } (ব্লক/চ্যালেঞ্জ/এরর — পরের tier-এ যাও)।
 */
async function tryApkpure(httpGet, entry) {
    const pageUrl = apkpurePageUrl(entry);
    if (!pageUrl) return { ok: 'none' };
    let html = '';
    try {
        const res = await httpGet(pageUrl, {
            timeout: 15000,
            maxRedirects: 5,
            validateStatus: (s) => s >= 200 && s < 400,
            headers: {
                'User-Agent': BROWSER_UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
        });
        if (!res || (res.status && Number(res.status) !== 200)) return { ok: 'none' };
        if (typeof res.data !== 'string') return { ok: 'none' };
        html = res.data;
    } catch {
        return { ok: 'none' };
    }
    if (isChallengePage(html)) return { ok: 'none' };
    const verMatch = html.match(/(\d+\.\d+(?:\.\d+){1,2})\s+APK download/i);
    const version = verMatch ? verMatch[1] : '';
    const downloadPageUrl = findDownloadHref(html, pageUrl);
    if (!downloadPageUrl) return { ok: 'page', pageUrl };
    const cdnUrl = await followDownloadPage(httpGet, downloadPageUrl, (host, path) =>
        /apkpure/i.test(host) || path.toLowerCase().endsWith('.apk'));
    if (!cdnUrl) return { ok: 'page', pageUrl };
    return { ok: 'download', url: cdnUrl, version, pageUrl };
}

/**
 * v8.0 U16 A1.4 — APKPure DIRECT (Tier 2, best-effort): the version
 * API + the direct download endpoint. Both are UNPROVEN in production
 * code (only test mocks today; from this VM the endpoints 403/000 via
 * the egress proxy — NOT a verdict on Railway). Any failure → 'none'
 * (the ladder moves on; Tier 2 stays page-scrape when they challenge).
 * A download URL is NEVER guessed — it comes from the API response or
 * the endpoint's own redirect/CDN answer.
 * v8.0 U16 A3.1 — probe 2026-12-03: the version API answers 200 but
 * version_list is ALWAYS empty from this VM (whatsapp too); the
 * direct endpoint 404s or 302s to the APKPure homepage (rejected
 * below — a "not found" redirect, never a file).
 */
function findApkUrlInJson(data, depth = 0) {
    if (!data || depth > 5) return '';
    if (typeof data === 'string') {
        const m = /^(https?:\/\/[^\s"'\\]+?\.apk(?:\?[^\s"'\\]*)?)$/i.exec(data.trim());
        return m ? m[1] : '';
    }
    if (Array.isArray(data)) {
        for (const item of data) {
            const hit = findApkUrlInJson(item, depth + 1);
            if (hit) return hit;
        }
        return '';
    }
    if (typeof data === 'object') {
        // Prefer an explicit download field, then scan every value.
        for (const key of ['download_url', 'downloadUrl', 'url', 'apk_url']) {
            const v = data[key];
            if (typeof v === 'string') {
                const hit = findApkUrlInJson(v, depth + 1);
                if (hit) return hit;
            }
        }
        for (const v of Object.values(data)) {
            const hit = findApkUrlInJson(v, depth + 1);
            if (hit) return hit;
        }
    }
    return '';
}

async function tryApkpureDirect(httpGet, packageId) {
    const pkg = String(packageId || '').trim();
    if (!pkg) return { ok: 'none' };
    // (i) Version API — device-emulation headers (Obtainium/apkeep
    // document these as the values the official clients send; the
    // response shape is undocumented, so the .apk URL is searched
    // defensively — any shape failure is 'none', never a guess).
    // v8.0 U16 A5 (G3) — version-history-র FIRST .apk URL আর অন্ধভাবে
    // নেওয়া হয় না: যে version-এন্ট্রি থেকে URL মিলেছে, তার version +
    // filesize-ও ফেরত যায় (কার্ডে ভার্সন ছাপা হয়, preflight-এর আগে
    // API-সাইজ fallback থাকে)। Shape undocumented — ফিল্ড না থাকলে
    // ''/0 (কখনো আন্দাজ নয়)। A3 (2026-12-03, এই VM): version_list
    // সবসময় খালি আসে — তখন এই ধাপ 'none' (fall through)।
    try {
        const res = await httpGet(`${APKPure_VERSION_API}?package_name=${encodeURIComponent(pkg)}&hl=en`, {
            timeout: 15000,
            maxRedirects: 5,
            validateStatus: (s) => s >= 200 && s < 500,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
                'Ual-Access-Businessid': 'projecta',
                'Ual-Access-ProjectA': 'apkpure',
                Accept: 'application/json',
            },
        });
        const data = res && res.data;
        const list = Array.isArray(data && data.version_list) ? data.version_list : [];
        for (const v of list) {
            if (!v || typeof v !== 'object') continue;
            const url = findApkUrlInJson(v);
            if (!url) continue;
            const version = String(v.version || v.version_name || v.versionName || v.ver || '').trim();
            const size = Number(v.filesize || v.file_size || v.size || 0) || 0;
            return { ok: 'download', url, version, size, filename: filenameFromApkUrl(url) };
        }
        // Fallback: whole-response scan (old behaviour) — URL only,
        // version/size unknown (কার্ডে 'ভার্সন অজানা' দেখাবে)।
        const url = findApkUrlInJson(data);
        if (url) return { ok: 'download', url, version: '', size: 0, filename: filenameFromApkUrl(url) };
    } catch {}
    // (ii) Direct endpoint — 302s to the file (or 200 + apk content-type).
    const directUrl = `${APKPure_DIRECT_BASE}/${encodeURIComponent(pkg)}?version=latest`;
    try {
        const res = await httpGet(directUrl, {
            timeout: 15000,
            maxRedirects: 0,
            validateStatus: () => true,
            headers: { 'User-Agent': BROWSER_UA },
        });
        const status = Number(res && res.status) || 0;
        const loc = res && res.headers && (res.headers.location || res.headers.Location);
        if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && loc) {
            let u = null;
            try { u = new URL(String(loc), directUrl); } catch { return { ok: 'none' }; }
            if (u.protocol !== 'https:') return { ok: 'none' };
            // v8.0 U16 A3.1 — probe 2026-12-03: d.apkpure.net 302s an
            // unknown package to the APKPure HOMEPAGE
            // (https://apkpure.com/, pathname "/") — a "not found"
            // redirect, NOT a file. Accepting it would hand the caller
            // a homepage URL as the "APK".
            if (u.hostname.toLowerCase() === 'apkpure.com' && (u.pathname === '/' || u.pathname === '')) {
                return { ok: 'none' };
            }
            // v8.0 U16 A5 — A3-র পর্যবেক্ষণ: শুধু ফাইলের মতো লোকেশন
            // (path-এ .apk বা /b/) মেনে নেওয়া হয় — নইলে ম্যাজিক-বাইটে
            // মরত (দেরিতে, সৎ হলেও)। filename-সহ ফেরে (G3 identity)।
            if (u.pathname.includes('.apk') || u.pathname.startsWith('/b/')) {
                return { ok: 'download', url: u.toString(), version: '', size: 0, filename: filenameFromApkUrl(u.toString()) };
            }
            return { ok: 'none' };
        }
        const ct = String(res && res.headers && (res.headers['content-type'] || '')).toLowerCase();
        if (status === 200 && /android\.package-archive|octet-stream/i.test(ct)) {
            return { ok: 'download', url: directUrl, version: '', size: 0, filename: filenameFromApkUrl(directUrl) };
        }
    } catch {}
    return { ok: 'none' };
}

/** APKPure-direct URL-এর `filename` query প্যারামিটার (থাকলে) — ফাইলের নিজের নাম (G3 identity)। */
function filenameFromApkUrl(url) {
    try {
        const u = new URL(String(url || ''));
        const f = u.searchParams.get('filename') || '';
        return f ? decodeURIComponent(f) : '';
    } catch { return ''; }
}

/**
 * v8.0 U16 A1.4 — F-Droid direct (Tier 4, FOSS apps only): the public
 * API returns suggestedVersionCode + packages[]; the APK URL pattern
 * is `https://f-droid.org/repo/<package>_<versionCode>.apk` — VERIFIED
 * live 2026-12-03 (org.fdroid.fdroid_2000053.apk → 200,
 * application/vnd.android.package-archive, 12,774,751 B). A package
 * F-Droid does not carry returns {"error":"NOT_FOUND"} → 'none'.
 * The command's preflight HEAD + magic-byte gate verify the URL
 * before any download, so a wrong pattern can never ship a bad file.
 */
async function tryFdroid(httpGet, packageId) {
    const pkg = String(packageId || '').trim();
    if (!pkg) return { ok: 'none' };
    let data = null;
    try {
        const res = await httpGet(`${FDROID_API}/${encodeURIComponent(pkg)}`, {
            timeout: 15000,
            validateStatus: (s) => s >= 200 && s < 500,
            headers: { 'User-Agent': 'Maya-Bot', Accept: 'application/json' },
        });
        if (Number(res && res.status) !== 200) return { ok: 'none' };
        data = res && res.data;
    } catch {
        return { ok: 'none' };
    }
    if (!data || typeof data !== 'object' || data.error) return { ok: 'none' };
    const code = Number(data.suggestedVersionCode) || 0;
    if (!code) return { ok: 'none' };
    let versionName = '';
    const pkgs = Array.isArray(data.packages) ? data.packages : [];
    const hit = pkgs.find((p) => Number(p && p.versionCode) === code);
    if (hit) versionName = String(hit.versionName || '');
    return {
        ok: 'download',
        url: `https://f-droid.org/repo/${encodeURIComponent(pkg)}_${code}.apk`,
        version: versionName,
    };
}

/**
 * v8.0 U16 A1.4 — exact-package resolve (the ask-selection funnel):
 * a package the user already CHOSE (from an ask card) is resolved
 * directly — NO re-scoring, NO search. Aptoide's package-lookup
 * endpoints are verified NOT to work (apps/get ignores package), so
 * the exact path goes straight to the direct tiers: APKPure DIRECT
 * then F-Droid.
 * ফেরত: the apk-shaped object (url set) | { source:'no-file',
 *   package, tried:[...] } — the caller shows the tried-sources
 *   message, never a link card.
 */
async function resolveApkExact(packageId, { httpGet } = {}) {
    const get = httpGet || defaultHttpGet();
    const pkg = String(packageId || '').trim();
    if (!pkg) return null;
    const tried = [];
    const direct = await tryApkpureDirect(get, pkg);
    tried.push('APKPure');
    if (direct.ok === 'download') {
        return {
            source: 'apkpure', name: pkg, package: pkg, version: direct.version || '',
            size: direct.size || 0, downloads: 0, rating: '', developer: '', minSdk: '',
            url: direct.url, obb: null, pageUrl: '', filename: direct.filename || '',
        };
    }
    const fd = await tryFdroid(get, pkg);
    tried.push('F-Droid');
    if (fd.ok === 'download') {
        return {
            source: 'fdroid', name: pkg, package: pkg, version: fd.version || '',
            size: 0, downloads: 0, rating: '', developer: '', minSdk: '',
            url: fd.url, obb: null, pageUrl: '',
        };
    }
    log(`exact no-file package=${pkg} tried=${tried.join(',')}`);
    return { source: 'no-file', name: pkg, package: pkg, tried };
}

/**
 * APKPure সার্চ (non-curated কোয়েরির tier-3) — সার্চ-পেজের
 * `/<slug>/<package>` লিংক থেকে সর্বোচ্চ ৫টি প্রার্থী।
 * { found, candidates, error, reason }: error=true শুধু ট্রান্সপোর্ট/ব্লকে;
 * 200 HTML-এ ফলাফল না মেলা নিশ্চিত "নেই" উত্তর। found = প্রথম
 * প্রার্থী (পেছন-সামঞ্জস্য)। reason: 'ok' | 'empty' | 'challenge' |
 * 'http' | 'transport' — v8.0 U16 A3.1: ব্যর্থতার কারণ NAMED (নীরব
 * "error" নয়); Cloudflare চ্যালেঞ্জ (403 "Just a moment") ধরা পড়ে
 * error-রেসপন্সের বডি থেকেও (axios 403-এ throw করে — catch-এ
 * e.response.data দেখা হয়)। লাইভ-অযাচাইকৃত নয় (এই নেটওয়ার্ক থেকে
 * সার্চ পেজ 403)। v8.0 U13 — কলার প্রার্থীদের স্কোর করে সেরাটি নেয়।
 * স্ক্র্যাপ এখন fallback discovery — পরিচিত package-এর প্রাথমিক পথ
 * direct এনডপয়েন্ট (A1.4)।
 */
async function tryApkpureSearch(httpGet, query) {
    try {
        const res = await httpGet(APKPure_SEARCH_URL, {
            params: { q: query },
            timeout: 15000,
            maxRedirects: 5,
            validateStatus: (s) => s >= 200 && s < 400,
            headers: {
                'User-Agent': BROWSER_UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
        });
        if (!res || (res.status && Number(res.status) !== 200)) {
            const challenge = typeof res?.data === 'string' && isChallengePage(res.data);
            return { found: null, candidates: [], error: true, reason: challenge ? 'challenge' : 'http' };
        }
        if (typeof res.data !== 'string' || isChallengePage(res.data)) return { found: null, candidates: [], error: true, reason: 'challenge' };
        const re = /href="(\/[a-z0-9-]+\/([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+))\/?"/gi;
        const candidates = [];
        let m;
        while ((m = re.exec(res.data)) !== null && candidates.length < 5) {
            const pkg = m[2];
            const slug = m[1].split('/')[1];
            if (pkg && slug && pkg.includes('.')) candidates.push({ package: pkg, apkpureSlug: slug });
        }
        if (!candidates.length) return { found: null, candidates: [], error: false, reason: 'empty' };
        return { found: candidates[0], candidates, error: false, reason: 'ok' };
    } catch (e) {
        const body = e && e.response && e.response.data;
        const challenge = typeof body === 'string' && isChallengePage(body);
        return { found: null, candidates: [], error: true, reason: challenge ? 'challenge' : 'transport' };
    }
}

/**
 * v8.0 U13 রেজলভার (স্টোর-মাত্র — GitHub এখানে নেই)।
 * ফেরত: { source, name, package, version, size, downloads, rating,
 *   developer, minSdk, url, obb, pageUrl } | null, অথবা
 *   { source:'ambiguous', ambiguous:true, candidates:[top3], query }
 *   — Aptoide-এ প্রার্থী আছে কিন্তু সেরাটির স্কোর থ্রেশহোল্ডের নিচে
 *   (ভুল অ্যাপ পাঠানো হয় না; কলার top-3 দেখিয়ে জিজ্ঞেস করে)।
 * - source 'aptoide' | 'apkpure' | 'fdroid': url = সরাসরি
 *   APK ডাউনলোড URL (স্টোরের নিজের CDN/পেজ থেকে পাওয়া)।
 * - source 'download-center': ম্যানিফেস্ট-আইটেম; kind 'apk' হলে url =
 *   ডাউনলোড লিংক, অন্য kind হলে url null + pageUrl (শুধু লিংক-কার্ড)।
 * - source 'no-file': কোনো সোর্স থেকে ফাইল মেলেনি — url null,
 *   tried:[চেষ্টা-করা সোর্স] (কলার সৎ বার্তা দেয়, লিংক-কার্ড নয়)।
 * - null: কোথাও কিছু মেলেনি (কলার আগের মতো not-found দেখায়)।
 * - throw: সব চেষ্টা করা tier-ই ট্রান্সপোর্ট-ব্যর্থ (নেটওয়ার্ক/স্টোর
 *   ডাউন) আর কোনো tier নিশ্চিত উত্তর দেয়নি — কলার "আনতে পারিনি"
 *   পথে যায় (আগের axios-throw আচরণের মতো)। কোনো tier নিশ্চিত খালি
 *   উত্তর দিলে throw নয়, null/curated-link ফেরত যায়।
 */
async function resolveApk(query, { httpGet, downloadCenter: dcOpt } = {}) {
    const get = httpGet || defaultHttpGet();
    const normalized = normalizeQuery(query);
    if (!normalized) return null;
    const curated = CURATED_MAP[normalized] || null;
    let definitive = false; // কোনো tier নিশ্চিত উত্তর দিয়েছে কি না
    // v8.0 U16 A1.4 — no-file বার্তার জন্য চেষ্টা-করা সোর্সের তালিকা।
    const tried = [];

    // Tier (0): Download Center ম্যানিফেস্ট — মিললে সেটাই জেতে;
    // না থাকলে/ব্যর্থ হলে নীরবে স্কিপ (কখনো throw নয়)।
    const dc = dcOpt !== undefined ? dcOpt : downloadCenter;
    if (dc && typeof dc.matchDownloadCenter === 'function') {
        try {
            const hit = await dc.matchDownloadCenter(query, { httpGet: get });
            if (hit) {
                log(`download-center id=${hit.manifestId || ''} kind=${hit.kind} name=${hit.name}`);
                return hit;
            }
        } catch {
            // tier-0 স্কিপ — পরের tier চলে।
        }
    }

    // Tier (2): Aptoide সার্চ — প্রথমে আসল কোয়েরি, না মিললে curated নামে।
    // v8.0 U13 — প্রথম ফলাফল নয়: সর্বোচ্চ 10 প্রার্থী স্কোর করে সেরাটি।
    let aptoidePick = null; // { best, alternatives, confident } (non-curated-মাত্র)
    // v8.0 U16 A5 (G5) — curated প্যাকেজের Aptoide-সাইজ (cross-check
    // datum): picked.best ভুল প্যাকেজ হলেও একই-প্যাকেজ প্রার্থীর সাইজ
    // রাখা হয় (Free Fire-এ best ছিল ক্লোন, কিন্তু একই-প্যাকেজ
    // প্রার্থীর 163.4MB-ই APKPure-র 14.4MB-কে ধরিয়ে দিত)।
    let aptoideSamePackageSize = 0;
    {
        const r = await searchAptoideList(get, query);
        if (!r.error) definitive = true;
        tried.push('Aptoide');
        let candidates = r.list;
        if (!candidates.length && curated && normalizeQuery(curated.name) !== normalized) {
            const r2 = await searchAptoideList(get, curated.name);
            if (!r2.error) definitive = true;
            candidates = r2.list;
            log(`aptoide query="${curated.name}" ${r2.error ? 'error' : (candidates.length ? `${candidates.length} candidates` : 'empty')}`);
        } else {
            log(`aptoide query="${query}" ${r.error ? 'error' : (candidates.length ? `${candidates.length} candidates` : 'empty')}`);
        }
        if (candidates.length) {
            const picked = apkMatch.pickBest(query, candidates);
            if (curated) {
                const samePkg = candidates.find((c) => c && c.package === curated.package);
                if (samePkg) aptoideSamePackageSize = Number(samePkg.size || samePkg.filesize || 0) || 0;
                // Curated কোয়েরিতে ভুল package = ক্লোন/ভুল অ্যাপ — বাতিল।
                if (picked.best && picked.best.package === curated.package) {
                    return { source: 'aptoide', ...picked.best, pageUrl: '' };
                }
                log(`clone rejected package=${picked.best ? picked.best.package : '(none)'} expected=${curated.package} score=${picked.best ? picked.best.score : 0}`);
            } else {
                aptoidePick = picked;
                if (picked.confident) {
                    return { source: 'aptoide', ...picked.best, pageUrl: '' };
                }
                log(`aptoide weak best score=${picked.best ? picked.best.score : 0} name=${picked.best ? picked.best.name : '(none)'} — trying APKPure before asking`);
            }
        }
    }

    // Tier (3): curated থাকলে APKPure DIRECT → APKPure পেজ → F-Droid
    // → no-file। v8.0 U16 A1.4 — curated-link (Tier-4 লিংক-কার্ড) বাতিল:
    // Prime-এর নিয়ম — `.apk` ফাইলই দেয়, লিংক নয়। v8.0 U16 A3.2 —
    // Uptodown REMOVED (কোনো প্রোবে কখনো কাজ করেনি) — ল্যাডারে আর নেই।
    // কোনো সোর্স থেকে ফাইল না মিললে { source:'no-file', tried } —
    // কলার চেষ্টা-করা সোর্সগুলোর নাম-সহ সৎ বার্তা দেয়, লিংক-কার্ড নয়।
    if (curated) {
        const direct = await tryApkpureDirect(get, curated.package);
        tried.push('APKPure');
        log(`apkpure-direct package=${curated.package} ${direct.ok}${direct.ok === 'download' ? ` url=${direct.url}` : ''}`);
        if (direct.ok === 'download') {
            return {
                source: 'apkpure', name: curated.name, package: curated.package,
                version: direct.version || '', size: direct.size || 0, downloads: 0, rating: '',
                developer: '', minSdk: '', url: direct.url, obb: null, pageUrl: '',
                filename: direct.filename || '', aptoideSize: aptoideSamePackageSize,
            };
        }
        const pure = await tryApkpure(get, curated);
        if (pure.ok !== 'none') definitive = true;
        log(`apkpure package=${curated.package} ${pure.ok}${pure.ok === 'download' ? ` url=${pure.url}` : ''}`);
        if (pure.ok === 'download') {
            return {
                source: 'apkpure', name: curated.name, package: curated.package,
                version: pure.version || '', size: 0, downloads: 0, rating: '',
                developer: '', minSdk: '', url: pure.url, obb: null, pageUrl: pure.pageUrl,
                filename: '', aptoideSize: aptoideSamePackageSize,
            };
        }

        const fd = await tryFdroid(get, curated.package);
        tried.push('F-Droid');
        log(`fdroid package=${curated.package} ${fd.ok}${fd.ok === 'download' ? ` url=${fd.url}` : ''}`);
        if (fd.ok === 'download') {
            return {
                source: 'fdroid', name: curated.name, package: curated.package,
                version: fd.version || '', size: 0, downloads: 0, rating: '',
                developer: '', minSdk: '', url: fd.url, obb: null, pageUrl: '',
                filename: '', aptoideSize: aptoideSamePackageSize,
            };
        }
        if (!definitive) throw new Error('APK উৎসগুলোতে পৌঁছানো যায়নি — নেটওয়ার্ক/স্টোর ডাউন হতে পারে');
        log(`no-file package=${curated.package} tried=${tried.join(',')}`);
        return {
            source: 'no-file', name: curated.name, package: curated.package,
            version: '', size: 0, downloads: 0, rating: '',
            developer: '', minSdk: '', url: null, obb: null, pageUrl: '', tried: [...tried],
        };
    }

    // Tier (3b): non-curated → APKPure সার্চ (best-effort, স্কোর-সহ)।
    const { candidates: pureCandidates, error: searchError, reason: searchReason } = await tryApkpureSearch(get, query);
    if (!searchError) definitive = true;
    log(`apkpure-search query="${query}" ${searchError ? `error=${searchReason || 'transport'}` : `${pureCandidates.length} candidates`}`);
    if (pureCandidates.length) {
        const scored = pureCandidates.map((c) => ({
            ...c,
            name: String(c.apkpureSlug || '').replace(/-/g, ' '),
        }));
        const picked = apkMatch.pickBest(query, scored);
        if (picked.confident) {
            const found = picked.best;
            const entry = { package: found.package, apkpureSlug: found.apkpureSlug, name: query };
            // v8.0 U16 A1.4 — the page-scrape is only the FIRST try for
            // the confident candidate: APKPure DIRECT, then F-Droid.
            // A 'page' result (page exists, no download link) is NOT a
            // link card anymore — it falls through to the direct tiers
            // and then to no-file (tried-sources message).
            const direct = await tryApkpureDirect(get, found.package);
            tried.push('APKPure');
            if (direct.ok === 'download') {
                return {
                    source: 'apkpure', name: query, package: found.package,
                    version: '', size: 0, downloads: 0, rating: '',
                    developer: '', minSdk: '', url: direct.url, obb: null, pageUrl: '',
                };
            }
            const pure = await tryApkpure(get, entry);
            if (pure.ok !== 'none') definitive = true;
            if (pure.ok === 'download') {
                return {
                    source: 'apkpure', name: query, package: found.package,
                    version: pure.version || '', size: 0, downloads: 0, rating: '',
                    developer: '', minSdk: '', url: pure.url, obb: null, pageUrl: pure.pageUrl,
                };
            }
            const fd = await tryFdroid(get, found.package);
            tried.push('F-Droid');
            if (fd.ok === 'download') {
                return {
                    source: 'fdroid', name: query, package: found.package,
                    version: fd.version || '', size: 0, downloads: 0, rating: '',
                    developer: '', minSdk: '', url: fd.url, obb: null, pageUrl: '',
                };
            }
            // A confident candidate exists but NO source yielded a file —
            // the honest answer is "tried, no file", not "not found"
            // (the app exists; the stores would not hand over a file).
            log(`no-file query="${query}" package=${found.package} tried=${tried.join(',')}`);
            return {
                source: 'no-file', name: query, package: found.package,
                version: '', size: 0, downloads: 0, rating: '',
                developer: '', minSdk: '', url: null, obb: null, pageUrl: '', tried: [...tried],
            };
        } else {
            log(`apkpure-search weak best score=${picked.best ? picked.best.score : 0} — no confident match`);
        }
    }
    // Aptoide-এ দুর্বল প্রার্থী ছিল কিন্তু APKPure-ও নিশ্চিত কিছু দেয়নি —
    // ভুল অ্যাপ পাঠানো নয়, top-3 দেখিয়ে জিজ্ঞেস করা (কলারের দায়িত্ব)।
    if (aptoidePick && aptoidePick.best) {
        const top = [aptoidePick.best, ...aptoidePick.alternatives].slice(0, apkMatch.MAX_CANDIDATES_SHOWN);
        log(`ambiguous query="${query}" top=${top.map((c) => `${c.name}(${c.score})`).join(', ')}`);
        return {
            source: 'ambiguous',
            ambiguous: true,
            query,
            candidates: top.map((c) => ({
                name: c.name, package: c.package, version: c.version || '',
                size: c.size || 0, downloads: c.downloads || 0, rating: c.rating || '',
                developer: c.developer || '', score: c.score,
            })),
        };
    }
    if (!definitive) throw new Error('APK উৎসগুলোতে পৌঁছানো যায়নি — নেটওয়ার্ক/স্টোর ডাউন হতে পারে');
    return null;
}

module.exports = {
    CURATED_MAP,
    normalizeQuery,
    curatedFor,
    apkpurePageUrl,
    pickAptoideResult,
    pickAptoideCandidates,
    pickApk: pickAptoideResult,
    resolveApk,
    resolveApkExact,
    _internals: { searchAptoide, searchAptoideList, tryApkpure, tryApkpureDirect, tryFdroid, tryApkpureSearch, isChallengePage, findDownloadHref, followDownloadPage, findApkUrlInJson },
};
