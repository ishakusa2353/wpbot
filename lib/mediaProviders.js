'use strict';
/**
 * Shotfix O — Media & Downloader provider layer (lib/mediaProviders.js).
 *
 * কেন এই ফাইল: 2026-12-01 12:20-এ Self-Chat-এ `.video`/`.vd` তিনবার ব্যর্থ হয়
 *   `getaddrinfo ENOTFOUND api.yupra.my.id` নিয়ে — আর Prime জানায় "Media &
 *   downloader-এ কোনো কিছুই কাজ করে না"। তদন্তে (2026-12-01, স্যান্ডবক্স
 *   এগ্রেস-প্রক্সি দিয়ে সরাসরি প্রোব + Railway-এর লাইভ এরর) দেখা গেছে:
 *
 *   মৃত (DEAD — আর কখনো কল করা হবে না):
 *     - Yupra api.yupra.my.id — Railway-এ ENOTFOUND (লাইভ), প্রক্সিতেও
 *       empty-reply (exit 52, nonexistent-domain-এর মতোই সিগনেচার)।
 *     - EliteProTech eliteprotech-apis.zone.id — Vercel 404
 *       DEPLOYMENT_NOT_FOUND (পুরো ডেপ্লয়মেন্ট মুছে গেছে)।
 *     - Okatsu okatsu-rolezapiiz.vercel.app — Vercel 402
 *       DEPLOYMENT_DISABLED (Payment required)।
 *     - Prince api.princetechn.com — প্রক্সি empty-reply (exit 52)।
 *     - Izumi izumiiiiiiii.dpdns.org — প্রক্সি empty-reply (exit 52)।
 *     - Hanggts api.hanggts.xyz (FB ফলব্যাক) — প্রক্সি empty-reply (exit 52)।
 *   জীবিত + বাইট-প্রমাণিত (ALIVE):
 *     - backup-AI Vercel app — /api/status 200 online;
 *       /api/formats?url= ফরম্যাট + ডাউনলোড URL দেয়।
 *     - Knight knightbotapi.stream — ytaudio 200 success:true; MP3 HEAD
 *       200 audio/mpeg 3,859,197 B; ytmp4 200; MP4 HEAD 200 video/mp4
 *       9,094,159 B (Range GET 206 যাচাইকৃত)।
 *   হোস্ট জীবিত, এন্ডপয়েন্ট স্যান্ডবক্স থেকে যাচাই হয়নি (UNPROVEN):
 *     - Hector / Prexzy (রুট 200, ডাউনলোড এন্ডপয়েন্ট 20s-এ টাইমআউট —
 *       ধীর YT এক্সট্রাকশন হতে পারে, মৃত বলা যায় না), Samplecut /
 *       SaveDock / VidFetch (রুট 404 = API-অনলি হোস্ট, জীবিত)।
 *   VidFetch: চাবি ছাড়া কনফিগার করা যায় না (VIDFETCH_API_KEY খালি) —
 *     চাবি না থাকলে চেইনে রাখা হয় না।
 *   নতুন ফলব্যাক: Twitter/X — Elite+Prince দুটোই মৃত, তাই vxTwitter
 *     পাবলিক API (api.vxtwitter.com — হোস্ট জীবিত, 301) ব্যবহার করা হয়।
 *   Spotify — Okatsu মৃত, তাই YouTube-অডিও ফলব্যাক (একই গান YT থেকে)।
 *
 *   স্যান্ডবক্স-সীমা: এই VM-এর DNS স্টাব — nonexistent-domain-ও
 *   198.18.151.x-এ "রিজলভ" হয় — তাই DNS-প্রোব এখানে অর্থহীন; উপরের
 *   প্রমাণ curl/এগ্রেস-প্রক্সি + Railway-এর লাইভ এরর থেকে নেওয়া।
 *   Railway-এ চূড়ান্ত যাচাই এখনো বাকি (এই ফাইলের কোনো লাইভ দাবি
 *   Railway-প্রমাণিত নয় — শুধু স্যান্ডবক্স-পর্যবেক্ষিত)।
 *
 *   স্কোপ-গার্ড: lib/api.js ছোঁয়া হয়নি (ইস্যু A-র ওয়ার্কার ওটা বদলাচ্ছে)।
 *   মৃত প্রোভাইডার এখানে বাদ দেওয়া হয় — api.js-এর টেবিলে তারা থাকলেও
 *   এই লেয়ার তাদের কখনো কল করে না। yt-dlp-র উপর নির্ভর করা হয়নি
 *   (এই VM-এ ~/workspace/tools/bin/yt-dlp থাকলেও Railway-ইমেজে আছে
 *   কি না যাচাই করা যায় না)।
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

// ---------------------------------------------------------------------------
// ১. মৃত প্রোভাইডার তালিকা (এক জায়গায় — ফিরিয়ে আনতে লাইন মুছলেই হবে)
// ---------------------------------------------------------------------------
const DEAD_PROVIDERS = Object.freeze([
    { name: 'Yupra', host: 'api.yupra.my.id', evidence: 'Railway ENOTFOUND (লাইভ 2026-12-01 12:20); প্রক্সি empty-reply' },
    { name: 'EliteProTech', host: 'eliteprotech-apis.zone.id', evidence: 'Vercel 404 DEPLOYMENT_NOT_FOUND (ডেপ্লয়মেন্ট মুছে গেছে)' },
    { name: 'Okatsu', host: 'okatsu-rolezapiiz.vercel.app', evidence: 'Vercel 402 DEPLOYMENT_DISABLED (Payment required)' },
    { name: 'Prince', host: 'api.princetechn.com', evidence: 'প্রক্সি empty-reply exit 52 (nonexistent-domain-এর মতো সিগনেচার)' },
    { name: 'Izumi', host: 'izumiiiiiiii.dpdns.org', evidence: 'প্রক্সি empty-reply exit 52 (nonexistent-domain-এর মতো সিগনেচার)' },
    { name: 'Hanggts', host: 'api.hanggts.xyz', evidence: 'প্রক্সি empty-reply exit 52 (Facebook ফলব্যাক ছিল)' }
]);
const DEAD_HOSTS = new Set(DEAD_PROVIDERS.map((p) => p.host.toLowerCase()));
const DEAD_NAMES = new Set(DEAD_PROVIDERS.map((p) => p.name.toLowerCase()));

function isDeadHost(urlOrHost = '') {
    const h = String(urlOrHost || '').toLowerCase();
    for (const dead of DEAD_HOSTS) if (h.includes(dead)) return true;
    return false;
}
function isDeadProviderName(name = '') {
    return DEAD_NAMES.has(String(name || '').toLowerCase());
}

// ---------------------------------------------------------------------------
// ২. এরর শ্রেণিবিভাগ (ENOTFOUND কখনো raw ছুড়ে দেওয়া হবে না)
// ---------------------------------------------------------------------------
function classifyError(err) {
    const msg = String(err?.message || err || '').trim();
    const m = msg.toLowerCase();
    if (/enotfound|eai_again|getaddrinfo|dns|failed to resolve|name not resolved/.test(m)) {
        return { kind: 'dns', message: msg };
    }
    if (/402|payment required|deployment_disabled/.test(m)) return { kind: 'gone', message: msg };
    if (/404|deployment_not_found|not found|gone/.test(m)) return { kind: 'gone', message: msg };
    if (/429|402|rate ?limit|quota|too many requests/.test(m)) return { kind: 'limit', message: msg };
    if (/timeout|timed out|etimeout|abort/.test(m)) return { kind: 'timeout', message: msg };
    if (/econnrefused|econnreset|econnaborted|eai_|econn|network|socket hang up|empty reply|52\b/.test(m)) {
        return { kind: 'network', message: msg };
    }
    if (/no valid .*url|no download|returned no/.test(m)) return { kind: 'no-url', message: msg };
    return { kind: 'unknown', message: msg };
}

const KIND_BENGALI = {
    dns: 'ঠিকানা পাওয়া যায়নি (DNS)',
    gone: 'সার্ভার বন্ধ হয়ে গেছে',
    limit: 'সীমা শেষ (অতিরিক্ত চাপ)',
    timeout: 'সাড়া দেয়নি (সময় শেষ)',
    network: 'সংযোগ করা যায়নি',
    'no-url': 'ডাউনলোড লিংক দেয়নি',
    unknown: 'অজানা ত্রুটি'
};
function shortReason(failure) {
    const k = failure?.kind || classifyError(failure?.message || '').kind;
    return KIND_BENGALI[k] || KIND_BENGALI.unknown;
}

// AUDIT-FIX (2026-12-01, item 4) — লগে শুধু "অজানা ত্রুটি" নয়, আসল
// কারণও: kind লেবেল + এরর মেসেজের প্রথম ১২০ অক্ষর। URL শুধু host
// পর্যন্ত, sig/key/token/cookie মান ছাঁটা — লগে কোনো সিক্রেট যায় না।
// CI 22:34-এর ৬টি ফেইলই শুধু kind লেবেলে চাপা পড়েছিল ("অজানা ত্রুটি"),
// তাই Railway লগ থেকে আসল কারণ পড়া যায়নি — এই ফাংশন সেই ফাঁক বন্ধ করে।
function detailedReason(failure) {
    const k = failure?.kind || classifyError(failure?.message || '').kind;
    const label = KIND_BENGALI[k] || KIND_BENGALI.unknown;
    const raw = String(failure?.message || '').replace(/\s+/g, ' ').trim();
    if (!raw) return label;
    let clean = raw.replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
        try { return new URL(u).host; } catch { return '[url]'; }
    });
    clean = clean.replace(/(sig|signature|key|token|cookie|auth)=[^&\s"']+/gi, '$1=[redacted]');
    clean = clean.slice(0, 120).trim();
    if (!clean || clean.toLowerCase() === label.toLowerCase()) return label;
    return `${label}: ${clean}`;
}

// ---------------------------------------------------------------------------
// ৩. মিডিয়া বাইট-প্রোব (সফল দাবি করার আগে content-type + সাইজ যাচাই)
// ---------------------------------------------------------------------------
function getFetch(fetchImpl) {
    if (fetchImpl) return fetchImpl;
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    return null;
}

function isIpLockedCdn(url) {
    return /googlevideo\.com|youtube\.com\/videoplayback/i.test(String(url || ''));
}

/**
 * v8.0 U10 — লগের জন্য URL-এর নিরাপদ রূপ: host + path মাত্র।
 * প্রোভাইডারের ডাউনলোড-URL-এ সই করা query (টোকেন/মেয়াদ) থাকতে
 * পারে বলে query + fragment কখনো লগ হয় না — ফাইল/সার্ভার শনাক্ত
 * করতে host+path-ই যথেষ্ট। audioEngine-এ একই নিয়মের জমজ আছে।
 */
function urlHostPathForLog(rawUrl) {
    try {
        const u = new URL(String(rawUrl || ''));
        return `${u.host}${u.pathname || '/'}`;
    } catch {
        return String(rawUrl || '').split(/[?#]/)[0].slice(0, 120) || '(no-url)';
    }
}

/**
 * probeMediaUrl(url, { kind: 'audio'|'video'|'image', fetchImpl, timeoutMs })
 * - HEAD চেষ্টা করে; 405/403 হলে Range GET (bytes=0-1023) দিয়ে যাচাই করে।
 * - text/html / application/json / text/plain পেলোড রিজেক্ট করে।
 * - 10KB-এর ছোট ফাইল "corrupt" ধরে।
 * - কখনো throw করে না — সবসময় { ok, ... } ফেরত দেয় (ENOTFOUND-ও)।
 */
async function probeMediaUrl(url, { kind = 'video', fetchImpl = null, timeoutMs = 4500, headers = null, allowIpLocked = false } = {}) {
    const f = getFetch(fetchImpl);
    const want = kind === 'audio' ? 'audio/' : kind === 'image' ? 'image/' : 'video/';
    const fallbackMime = kind === 'audio' ? 'audio/mpeg' : kind === 'image' ? 'image/jpeg' : 'video/mp4';
    if (!f) return { ok: false, sizeMb: 0, mime: '', reason: 'fetch উপলব্ধ নয়' };
    if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, sizeMb: 0, mime: '', reason: 'অবৈধ লিংক' };
    // allowIpLocked: self-hosted Innertube URL (এই হোস্টের নিজের IP-তে লক করা)
    // ছাড় পায় — third-party প্রোভাইডারের googlevideo URL-এ ছাড় নেই।
    if (!allowIpLocked && isIpLockedCdn(url)) return { ok: false, sizeMb: 0, mime: '', reason: 'IP-locked CDN লিংক' };

    const evaluate = (res) => {
        if (!res) return { ok: false, sizeMb: 0, mime: '', reason: 'সাড়া মেলেনি' };
        if (!res.ok && res.status !== 206) {
            // v8.0 U10 — HTTP-ব্যর্থতায় (যেমন FormatAPI ফাইলে 403)
            // আসল URL ছাড়া লগে শুধু 'HTTP 403' থাকে — কোন ফাইল/
            // সার্ভার 403 দিল তা ধরা যায় না। host+path লগ হয়
            // (query-তে টোকেন থাকতে পারে বলে বাদ)।
            const safeUrl = urlHostPathForLog(url);
            try { console.log(`[MEDIA] probe HTTP ${res.status} url=${safeUrl}`); } catch {}
            return { ok: false, sizeMb: 0, mime: '', reason: `HTTP ${res.status}`, status: res.status, url: safeUrl };
        }
        const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
            return { ok: false, sizeMb: 0, mime: ct.split(';')[0], reason: `ভিডিও/অডিও নয় (${ct.split(';')[0] || 'unknown'})` };
        }
        if (ct && !ct.includes(want) && !ct.includes('application/octet-stream')) {
            return { ok: false, sizeMb: 0, mime: ct.split(';')[0], reason: `ভুল ধরন (${ct.split(';')[0]})` };
        }
        const lenHeader = res.headers?.get?.('content-range')?.split('/')?.[1]
            || res.headers?.get?.('content-length') || '0';
        const bytes = Number(lenHeader) || 0;
        if (bytes > 0 && bytes < 10240) return { ok: false, sizeMb: 0, mime: ct.split(';')[0], reason: 'নষ্ট ছোট ফাইল' };
        const sizeMb = bytes > 0 ? Number((bytes / 1000000).toFixed(2)) : 0; // v8.0 U16 A5 (G0) — decimal SI (was ÷1,048,576)
        return { ok: true, sizeMb, sizeBytes: bytes, mime: ct.split(';')[0] || fallbackMime };
    };

    try {
        const res = await f(url, {
            method: 'HEAD', redirect: 'follow',
            ...(headers ? { headers } : {}),
            signal: AbortSignal.timeout(timeoutMs)
        });
        try { res?.body?.cancel?.().catch?.(() => {}); } catch {}
        if (res.status === 405 || res.status === 403) {
            const rGet = await f(url, {
                method: 'GET', headers: { Range: 'bytes=0-1023', ...(headers || {}) }, redirect: 'follow',
                signal: AbortSignal.timeout(timeoutMs)
            });
            try { rGet?.body?.cancel?.().catch?.(() => {}); } catch {}
            return evaluate(rGet);
        }
        return evaluate(res);
    } catch (err) {
        const c = classifyError(err);
        return { ok: false, sizeMb: 0, mime: '', reason: `${KIND_BENGALI[c.kind]}: ${String(c.message).slice(0, 80)}` };
    }
}

// ---------------------------------------------------------------------------
// ৪. সৎ বাংলা ব্যর্থতা-বার্তা (শুধু শেষ এরর নয় — পুরো চেইনের হিসাব)
// ---------------------------------------------------------------------------
function formatBengaliFailure({ kindLabel = 'মিডিয়া', failures = [], skippedDead = [], tip = '' } = {}) {
    const parts = [`❌ *${kindLabel} ডাউনলোড ব্যর্থ হয়েছে*`];
    const lines = [];
    if (skippedDead.length) {
        lines.push(`বন্ধ সার্ভার (${[...new Set(skippedDead)].join(', ')}) — ঠিকানা পাওয়া যায় না বা বন্ধ হয়ে গেছে, তাই চেষ্টা করা হয়নি।`);
    }
    if (failures.length) {
        const detail = failures.map((f) => `${f.provider}: ${shortReason(f)}`).join('; ');
        lines.push(`চেষ্টা করা সার্ভারগুলোও ব্যর্থ: ${detail}`);
    }
    if (!lines.length) lines.push('সব সার্ভার এই মুহূর্তে ব্যস্ত বা অফলাইন আছে।');
    parts.push(`• কারণ: ${lines.join(' ')}`.slice(0, 400));
    if (tip) parts.push(`• টিপস: ${tip}`);
    return parts.join('\n');
}

class MediaDownloadError extends Error {
    constructor({ kindLabel = 'মিডিয়া', failures = [], skippedDead = [], tip = '' } = {}) {
        const bengaliMessage = formatBengaliFailure({ kindLabel, failures, skippedDead, tip });
        super(bengaliMessage);
        this.name = 'MediaDownloadError';
        this.kindLabel = kindLabel;
        this.failures = failures;
        this.skippedDead = skippedDead;
        this.bengaliMessage = bengaliMessage;
    }
}

// ---------------------------------------------------------------------------
// ৫. অভ্যন্তরীণ সহায়ক: টাইমআউট, লেজি-ডিপ, চেইন-রানার
// ---------------------------------------------------------------------------
function withTimeout(promise, ms, label = 'timeout') {
    let timer = null;
    const t = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), t]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function loadApi(deps) {
    if (deps?.api) return deps.api;
    try { return require('./api'); } catch { return {}; }
}
function loadBackupAI(deps) {
    if (deps?.backupAI) return deps.backupAI;
    try { return require('./backupAI'); } catch { return null; }
}
function pickDownloadUrl(result) {
    const url = result?.download || result?.download_url || result?.dl_url || result?.dl || result?.url;
    return (typeof url === 'string' && /^https?:\/\//i.test(url)) ? url : '';
}

// ---------------------------------------------------------------------------
// v7.5 U3 (§2) — FormatAPI capability flag (HARD RULE): the /formats
// endpoint is 360p-only, so FormatAPI can NEVER serve a ≥720p video
// request or an HD FILE (DOC) request. A 360p/480p request MAY be
// served — the pool returns the 360p file honestly labelled 360p
// (the §2 gate accepts it: req < 720, caption = probed truth).
// `formatApiCanServe` is the one place that decides it; the formats
// branch below enforces it by skipping (throwing) instead of
// downgrading, so runChain moves on to Knight/Hector. The videoEngine
// ffprobe gate is the backstop — even if a 360p file ever slipped
// through here, the gate rejects it.
// ---------------------------------------------------------------------------
const FORMATAPI_MAX_HEIGHT_P = 360;
function formatApiCanServe({ mode = 'video', quality = '360p' } = {}) {
    if (mode === 'audio' || mode === 'mp3') return true; // audio has no height
    const h = Number(String(quality || '').replace(/\D/g, '')) || 0;
    return h === 0 || h < 720;
}

function formatItemHeight(item = {}) {
    const h = Number(item?.height);
    if (Number.isFinite(h) && h > 0) return Math.floor(h);
    const m = String(item?.quality || item?.resolution || item?.label || '').match(/(\d{3,4})\s*p/i);
    return m ? Number(m[1]) : 0;
}
function formatItemQuality(item = {}) {
    const m = String(item?.quality || item?.resolution || item?.label || '').match(/(\d{3,4})\s*p/i);
    return m ? `${m[1]}p` : null;
}
function formatItemUrl(item = {}) {
    const u = item?.url || item?.download || item?.download_url || item?.dl_url || '';
    return (typeof u === 'string' && /^https?:\/\//i.test(u.trim())) ? u.trim() : '';
}

async function mahiruResolve(deps, videoUrl, mode, quality) {
    const backupAI = loadBackupAI(deps);
    if (!backupAI) throw new Error('backupAI উপলব্ধ নয়');
    if (typeof backupAI.resolveMahiruMediaUrl === 'function') {
        const r = await backupAI.resolveMahiruMediaUrl(videoUrl, {
            mode, quality, timeoutMs: deps?.perProviderTimeoutMs || 20000
        });
        const url = pickDownloadUrl(r);
        if (url) return { url, title: r?.title || null, provider: r?.provider || 'MahiruAPI', quality: r?.quality || null };
    }
    // পুরনো পথ: backupAI-এর ভিডিও/ফরম্যাট API
    if (mode === 'audio' && typeof backupAI.getYoutubeVideoMahiru === 'function') {
        const res = await backupAI.getYoutubeVideoMahiru(videoUrl, 'mp3', deps?.perProviderTimeoutMs || 20000);
        const url = res?.url || res?.download_url || res?.download || res?.audioUrl || res?.result?.url || '';
        if (url && /^https?:\/\//i.test(url)) {
            return { url, title: res?.title || res?.result?.title || null, provider: 'MahiruAPI' };
        }
    }
    if (typeof backupAI.getYoutubeFormatsMahiru === 'function') {
        const fmtRes = await backupAI.getYoutubeFormatsMahiru(videoUrl, deps?.perProviderTimeoutMs || 20000);
        const formats = Array.isArray(fmtRes?.formats) ? fmtRes.formats : (Array.isArray(fmtRes?.audio) ? fmtRes.audio : []);
        const wantRe = mode === 'audio' ? /audio|mp3|m4a/i : /mp4|video/i;
        // v7.5 U3 (§2) — (a) formats entries carry `download`, not
        // `url` (Shotfix O3) — the old `f?.url`-only check missed
        // every real entry; (b) the returned quality is kept, never
        // discarded (the old code returned {url,title,provider} only);
        // (c) FormatAPI hard rule: a ≥720p video request never takes
        // a <650-height format — skip it so the chain moves on.
        const wantHeight = Number(String(quality || '').replace(/\D/g, '')) || 0;
        const item = formats.find((f) => {
            if (!formatItemUrl(f) || !wantRe.test(String(f.mimeType || f.ext || f.quality || ''))) return false;
            if (mode !== 'audio' && wantHeight >= 720 && formatItemHeight(f) < 650) return false;
            return true;
        });
        const itemUrl = item ? formatItemUrl(item) : '';
        if (itemUrl) {
            return { url: itemUrl, title: fmtRes?.title || null, provider: 'FormatAPI', quality: formatItemQuality(item) };
        }
    }
    throw new Error('backup media unavailable');
}

/**
 * চেইন-রানার: প্রতিটি প্রোভাইডারকে (নাম, run) হিসেবে নেয়; মৃত প্রোভাইডার
 * কখনো কল করে না (skippedDead-এ জমা হয়); প্রতিটি প্রার্থী URL প্রোব করে
 * (বাইট-যাচাই) তবেই গ্রহণ করে; সব ব্যর্থ হলে MediaDownloadError ছোড়ে —
 * কখনো raw ENOTFOUND / unhandled throw নয়।
 */
async function runChain({ kindLabel, kind, steps, skippedDead = [], tip = '', deps = {} }) {
    // Shotfix O3 — formats এন্ডপয়েন্ট লাইভে ~11–13s নেয় (Banjaara-প্রোব);
    // 10s ক্যাপ দিলে কাজের প্রোভাইডারই টাইমআউটে মরে। Knight/Hector লাইভে
    // ~24s-এ 500 দেয় — 20s ক্যাপে তাদের ফল একই, শুধু তাড়াতাড়ি ব্যর্থ হয়।
    const perProviderMs = deps.perProviderTimeoutMs || 20000;
    const totalBudgetMs = deps.totalBudgetMs || 45000;
    const deadline = Date.now() + totalBudgetMs;
    const failures = [];
    const api = loadApi(deps);

    for (const [name, run] of steps) {
        if (isDeadProviderName(name)) {
            if (!skippedDead.includes(name)) skippedDead.push(name);
            continue;
        }
        const rem = deadline - Date.now();
        if (rem < 2500) {
            failures.push({ provider: name, kind: 'timeout', message: 'সময়-বাজেট শেষ' });
            break;
        }
        try {
            const result = await withTimeout(run(), Math.min(perProviderMs, rem), `${name} timeout`);
            const url = pickDownloadUrl(result);
            if (!url) throw new Error('No valid download URL');
            if (api.isIpLockedCdn?.(url) || isIpLockedCdn(url)) throw new Error('IP-locked CDN');
            const probe = await probeMediaUrl(url, { kind, fetchImpl: deps.fetchImpl, timeoutMs: deps.probeTimeoutMs || 4500 });
            if (!probe.ok) throw new Error(probe.reason || 'Media validation failed');
            console.log(`[mediaProviders:${kindLabel}] Selected provider: ${result.provider || name} (${probe.sizeMb ? `${probe.sizeMb}MB` : 'size unknown'})`);
            return { url, title: result.title || null, provider: result.provider || name, sizeMb: probe.sizeMb || 0, mime: probe.mime || '', quality: result.quality || null };
        } catch (err) {
            const c = classifyError(err);
            failures.push({ provider: name, kind: c.kind, message: c.message });
            console.log(`[mediaProviders:${kindLabel}] ${name} failed: ${c.kind} — ${String(c.message).slice(0, 100)}`);
        }
    }

    throw new MediaDownloadError({ kindLabel, failures, skippedDead, tip });
}

// ---------------------------------------------------------------------------
// ৭. YouTube ভিডিও চেইন (.video/.vd — মৃত ৪টি বাদ; শুধু জীবিত/অনিশ্চিত ৩টি)
// ---------------------------------------------------------------------------
async function resolveYouTubeVideo(videoUrl, quality = '360p', deps = {}) {
    const api = loadApi(deps);
    const skippedDead = ['Yupra', 'Prince', 'EliteProTech', 'Okatsu'];
    const steps = [
        ['MahiruAPI', () => mahiruResolve(deps, videoUrl, 'video', quality)],
        ['Knight', () => api.knightVideoDownload(videoUrl, quality)],
        ['Hector', () => api.hectorVideoDownload(videoUrl, quality)]
    ];
    return runChain({
        kindLabel: 'ভিডিও', kind: 'video', steps, skippedDead,
        tip: '`.vd 360p <নাম>` অথবা `.vd search <নাম>` চেষ্টা করো।',
        deps
    });
}

// ---------------------------------------------------------------------------
// ৮. Facebook ভিডিও — Knight একমাত্র জীবিত উৎস; Hanggts মৃত, তাই বাদ।
// ---------------------------------------------------------------------------
async function resolveFacebookVideo(url, deps = {}) {
    const api = loadApi(deps);
    const skippedDead = ['Hanggts'];
    const steps = [
        ['Knight', () => api.knightFacebookDownload(url)]
    ];
    return runChain({
        kindLabel: 'Facebook ভিডিও', kind: 'video', steps, skippedDead,
        tip: 'Facebook লিংকটি পাবলিক কি না দেখে আবার চেষ্টা করো।',
        deps
    });
}

// ---------------------------------------------------------------------------
// ৯. Twitter/X — Elite+Prince দুটোই মৃত; vxTwitter পাবলিক API-ই একমাত্র উৎস।
//    api.vxtwitter.com: হোস্ট জীবিত (স্যান্ডবক্স-প্রোব 2026-12-01)।
//    ফরম্যাট: GET https://api.vxtwitter.com/<user>/status/<id> → JSON
//    { text, media_extended: [{ type: 'video'|'image'|'gif', url, ... }] }
//    স্যান্ডবক্সে আসল টুইট-ID দিয়ে মিডিয়া-বাইট যাচাই করা যায়নি —
//    Railway-এ প্রথম লাইভ টুইট দিয়ে যাচাই বাকি (রিপোর্টে নোট করা আছে)।
// ---------------------------------------------------------------------------
function parseTwitterStatus(url = '') {
    const m = String(url).match(/(?:twitter\.com|x\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    if (!m) return null;
    return { user: m[1], id: m[2] };
}

async function resolveTwitterMedia(url, deps = {}) {
    const f = getFetch(deps.fetchImpl);
    const skippedDead = ['EliteProTech', 'Prince'];
    const failures = [];
    const parsed = parseTwitterStatus(url);
    if (!parsed) {
        throw new MediaDownloadError({
            kindLabel: 'Twitter ভিডিও', failures: [], skippedDead,
            tip: 'সঠিক x.com/twitter.com পোস্ট লিংক দাও।'
        });
    }
    if (!f) {
        throw new MediaDownloadError({
            kindLabel: 'Twitter ভিডিও',
            failures: [{ provider: 'vxTwitter', kind: 'unknown', message: 'fetch উপলব্ধ নয়' }],
            skippedDead
        });
    }
    try {
        const apiUrl = `https://api.vxtwitter.com/${encodeURIComponent(parsed.user)}/status/${encodeURIComponent(parsed.id)}`;
        const res = await f(apiUrl, {
            headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 MayaBot' },
            signal: AbortSignal.timeout(deps.perProviderTimeoutMs || 10000)
        });
        if (!res.ok) throw new Error(`vxTwitter HTTP ${res.status}`);
        const data = await res.json().catch(() => ({}));
        const media = Array.isArray(data?.media_extended) ? data.media_extended : [];
        const videos = media
            .filter((m) => (m?.type === 'video' || m?.type === 'gif') && /^https?:\/\//i.test(m?.url || ''))
            .map((m) => ({ url: m.url, quality: m?.type === 'gif' ? 'gif' : 'video' }));
        const images = media
            .filter((m) => m?.type === 'image' && /^https?:\/\//i.test(m?.url || ''))
            .map((m) => ({ url: m.url }));
        const thumbnail = media.find((m) => m?.thumbnail_url)?.thumbnail_url || null;
        if (!videos.length && !images.length) {
            throw new Error('vxTwitter returned no media (পোস্টে মিডিয়া নেই বা প্রাইভেট/মুছে ফেলা)');
        }
        // ভিডিও URL প্রোব করে তবেই গ্রহণ (বাইট-যাচাই)
        const probedVideos = [];
        for (const v of videos) {
            const probe = await probeMediaUrl(v.url, { kind: 'video', fetchImpl: deps.fetchImpl, timeoutMs: deps.probeTimeoutMs || 4500 });
            if (probe.ok) probedVideos.push({ ...v, sizeMb: probe.sizeMb || 0 });
            else failures.push({ provider: 'vxTwitter', kind: classifyError(probe.reason).kind, message: probe.reason });
        }
        if (probedVideos.length) {
            return { videos: probedVideos, images, thumbnail, title: data?.text || null, provider: 'vxTwitter' };
        }
        if (images.length) {
            return { videos: [], images, thumbnail, title: data?.text || null, provider: 'vxTwitter' };
        }
        throw new Error(failures[0]?.message || 'vxTwitter media validation failed');
    } catch (err) {
        if (err instanceof MediaDownloadError) throw err;
        const c = classifyError(err);
        failures.push({ provider: 'vxTwitter', kind: c.kind, message: c.message });
        throw new MediaDownloadError({
            kindLabel: 'Twitter ভিডিও', failures, skippedDead,
            tip: 'পোস্টটি পাবলিক কি না দেখে আবার চেষ্টা করো।'
        });
    }
}

module.exports = {
    DEAD_PROVIDERS,
    DEAD_HOSTS,
    FORMATAPI_MAX_HEIGHT_P,
    formatApiCanServe,
    isDeadHost,
    isDeadProviderName,
    classifyError,
    KIND_BENGALI,
    shortReason,
    detailedReason,
    probeMediaUrl,
    isIpLockedCdn,
    urlHostPathForLog,
    formatBengaliFailure,
    MediaDownloadError,
    resolveYouTubeVideo,
    resolveFacebookVideo,
    resolveTwitterMedia,
    parseTwitterStatus,
    withTimeout
};
