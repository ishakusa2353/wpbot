'use strict';
/**
 * Maya — shared media resolver (lib/mediaResolve.js).
 *
 * .play স্থায়ী ফিক্স (2026-12-01): .play + .song-এর একটাই অডিও
 * রিজল্ভার — Wave (concurrent, 30s): [Samplecut, YtDlp] Promise.any
 * দিয়ে first success wins; হেরে যাওয়া রানারের AbortController
 * abort হয় (v8.0 U3) — yt-dlp চাইল্ড SIGKILL হয় runBinary-র
 * signal পথে; Tail (sequential): [JioSaavn, Formats, SoundCloud,
 * Innertube] (v8.0 U12 — JioSaavn আগে: লাইভ 2026-12-03 10:15
 * Banjaara 13.9 MB মাত্র 1261ms-এ দিয়েছে, FormatAPI 404 খেয়েছে);
 * মোট বাজেট 90s। মৃত wrapper (Knight/Hector/Prexzy/
 * EliteProTech/SaveDock) আর চেইনে নেই — Railway লগ + VM প্রোবে
 * সবাই timeout/404। YTDL (ytdl-core) v6.0 Unit 4-এ উঠে গেছে —
 * "Could not find the current player version" + llhttp 16KB
 * হেডার-সারফেস; তার জায়গায় Innertube (v6.0 Unit 3) শেষ —
 * ANDROID getBasicInfo দিয়ে সরাসরি-URL অডিও, না মিললে itag 18 +
 * ffmpeg।
 *
 * - প্রতিটি চেষ্টায় structured লগ: [MEDIA] attempt provider=X
 *   status=<ok|HTTP nnn|timeout|dns|error> ms=N
 * - কুলডাউন: SSL 2 মিনিট, hard-limit (429/403/404/402/quota/DNS)
 *   15 মিনিট, বাকি ব্যর্থতা 3 মিনিট (play.js-এর পুরনো নিয়ম)।
 * - URL ফলাফল: HEAD → Range GET প্রোব (অডিও content-type, >4KB,
 *   ≤16MB); self-hosted Innertube URL IP-lock ছাড় পায়
 *   (probeMediaUrl-এর allowIpLocked অপশন — googlevideo URL এই
 *   হোস্টের নিজের IP-তে লক করা, Baileys এখান থেকেই ডাউনলোড করে)।
 *   cleanupFile।
 * - সার্চ: backup search (12s, deep-scan) → yt-search (12s)।
 *
 * ব্র্যান্ড-গার্ড: এই ফাইলে backup-প্রোভাইডারের নাম মাত্র 3 লাইনে
 * (টেইল-তালিকার লিটারাল + formats কল + search কল) — BASELINE দেখো।
 */
const yts = require('yt-search');

const mediaProviders = require('./mediaProviders');
const { getFetch } = require('./mayaFetch');
// v5.5-A §2 — provider router: health scores + half-open probe +
// in-flight dedup (replaces the bare `cooldowns` Map below).
const { router: providerRouter } = require('./media/providerRouter');
// v7.5 U1 — unified [MEDIA] structured log (same tag as the video path).
const mediaLog = (() => { try { return require('./media/mediaLog'); } catch { return null; } })();

const backupAI = (() => { try { return require('./backupAI'); } catch { return null; } })();
const ytdlp = (() => { try { return require('./ytdlp'); } catch { return null; } })();
const jiosaavn = (() => { try { return require('./jiosaavn'); } catch { return null; } })();

// v6.0 Unit 3 — Innertube Tail (youtubei.js v18.3.0; ESM-only, তাই
// lib/innertube.js lazy dynamic import করে — require-টাইমে নিরাপদ)।
const innertube = (() => { try { return require('./innertube'); } catch { return null; } })();

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

const WAVE_PROVIDER_NAMES = ['Samplecut', 'YtDlp'];
// v8.0 U12 (SPEED) — Tail-এ JioSaavn আগে: গানের পথে সবচেয়ে দ্রুত
// প্রোভাইডার (লাইভ 2026-12-03 10:15: 13.9 MB in 1261ms)। স্লট
// প্রতিটি প্রোভাইডারের নিজেরটাই থাকে — শুধু অবস্থান বদলেছে:
// JioSaavn 12000, FormatAPI 20000, SoundCloud 40000, Innertube 20000।
const TAIL_PROVIDER_NAMES = ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube'];
const TAIL_TIMEOUT_MS = [12000, 20000, 40000, 20000];
// v8.0 U12 (SPEED) — Samplecut গেট 20s → 8s: লাইভ 10:15 রানে
// Samplecut পুরো 20s (ms=20043) পুড়িয়ে টাইমআউট হয়েছে, তারপর
// JioSaavn 1.3s-এ সার্ভ করেছে — 20s গেটটাই সবচেয়ে বড় fixed cost।
const SAMPLECUT_TIMEOUT_MS = 8000;
const TOTAL_BUDGET_MS = 90000;
const WAVE_TIMEOUT_MS = 30000;
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
const MIN_AUDIO_BYTES = 4096;
const LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
const FAIL_COOLDOWN_MS = 3 * 60 * 1000;
const SSL_COOLDOWN_MS = 2 * 60 * 1000;
// Railway প্রমাণ (2026-12-01 23:36 → 00:03): একটা timeout-ভরা চেষ্টা
// সব প্রোভাইডারকে ৩ মিনিটের cooldown-এ ফেলে দিয়েছিল, আর ৩ মিনিটের
// ভেতরে retry-তে ৬টা প্রোভাইডারই skip হয়ে "6 servers tried" মিথ্যা
// বার্তা দিয়েছিল — আসলে একটাও চেষ্টা হয়নি। তাই cooldown এখন
// failure-kind অনুযায়ী: timeout সবচেয়ে ছোট (৬০ সেকেন্ড) — timeout
// মানে সার্ভার ব্যস্ত/ধীর, hard limit (429/403/quota) নয়।
const TIMEOUT_COOLDOWN_MS = 60 * 1000;

// v5.5-A §2 — cooldown state lives in lib/media/providerRouter.js
// (health scores + half-open probe + dedup); no local Map anymore.

function getSamplecutBase() {
    return String(settings.samplecutApiUrl || 'https://api.samplecut.app').replace(/\/+$/, '');
}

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

function extractYouTubeId(input) {
    if (typeof backupAI?.extractYouTubeId === 'function') {
        const id = backupAI.extractYouTubeId(input);
        if (id) return id;
    }
    const text = String(input || '').trim();
    const match =
        text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i) ||
        text.match(/^([a-zA-Z0-9_-]{11})$/);
    return match?.[1] || null;
}

function formatDurationSafe(raw) {
    if (!raw) return '';
    if (typeof raw === 'string') return raw.trim() || '';
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        const mins = Math.floor(raw / 60);
        const secs = Math.floor(raw % 60);
        return `${mins}:${String(secs).padStart(2, '0')}`;
    }
    if (typeof raw === 'object') {
        if (typeof raw.timestamp === 'string' && raw.timestamp) return raw.timestamp;
        if (typeof raw.text === 'string' && raw.text) return raw.text;
        if (Number.isFinite(raw.seconds)) return formatDurationSafe(raw.seconds);
    }
    return '';
}

function formatViewsSafe(v) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return n.toLocaleString('en-US');
}

function normalizeSearchItem(item, fallbackQuery = '') {
    if (!item || typeof item !== 'object') return null;
    const ytId = item.videoId || item.id || extractYouTubeId(item.url || '');
    const url = item.url || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : '');
    if (!url) return null;
    return {
        id: ytId || extractYouTubeId(url) || '',
        url,
        // v5.0 §2 — no 'YouTube Track' placeholder: an unknown title
        // stays empty (cards omit it) or falls back to the search term.
        title: String(item.title || fallbackQuery || '').slice(0, 90),
        timestamp: formatDurationSafe(item.timestamp || item.duration),
        views: formatViewsSafe(item.views),
        ago: String(item.ago || item.uploaded || ''),
        author: String(item.author?.name || item.author || item.channel || ''),
        thumbnail: item.thumbnail || item.image || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '')
    };
}

async function searchYouTube(query, limit = 5, opts = {}) {
    const q = String(query || '').trim();
    if (!q) throw new Error('Search query empty');
    const deps = opts.deps || {};
    // ১. backup search (12s, deep-scan parse)।
    try {
        const searchFn = deps.search || (typeof backupAI?.searchYoutubeMahiru === 'function' ? (qq, ms) => backupAI.searchYoutubeMahiru(qq, ms) : null);
        if (searchFn) {
            const sRes = await searchFn(q, 12000);
            const rawList = Array.isArray(sRes?.results)
                ? sRes.results
                : (Array.isArray(sRes?.videos) ? sRes.videos : (Array.isArray(sRes) ? sRes : []));
            const mapped = rawList.map((item) => normalizeSearchItem(item, q)).filter(Boolean).slice(0, limit);
            if (mapped.length) return mapped;
        }
    } catch {}
    // ২. yt-search (12s)।
    const ytsFn = deps.yts || yts;
    const res = await withTimeout(ytsFn(q), 12000, 'YouTube search timeout');
    return (res?.videos || [])
        .slice(0, limit)
        .map((v) => normalizeSearchItem(v, q))
        .filter(Boolean);
}

// --- কুলডাউন (play.js-এর পুরনো নিয়ম) — v5.5-A §2: state lives in
// lib/media/providerRouter.js now (health scores + half-open probe +
// dedup); these are thin delegates so every existing caller keeps
// working. Durations are unchanged (timeout 60s, SSL 2m, hard 15m,
// 404 → 3m fail, other failures 3m).
function isCooling(name) {
    return providerRouter.isCooling(name);
}

function markFailed(name, err) {
    // Railway প্রমাণ: YtDlp-র "--version check" ব্যর্থতা (হোস্টে বাইনারি
    // চলে না) প্রোভাইডারের দোষ নয় — এটাকে cooldown-এ ফেলা মানে পরের
    // চেষ্টায় YtDlp-কে না চেষ্টা করেই skip করা। বাইনারি-ভাঙা এরর
    // কখনো cooldown পায় না (কারণ আলাদা — দেখো ytdlp.js-এর
    // YTDLP_BINARY_BROKEN + নেগেটিভ ক্যাশ)।
    if (isBinaryBrokenError(err)) return;
    providerRouter.recordFailure(name, err);
}

/**
 * v5.0 §2 — yt-dlp বাইনারি-ভাঙা এরর (হোস্ট-পরিবেশের দোষ, প্রোভাইডারের
 * নয়): YTDLP_BINARY_BROKEN কোড, বা '--version check' / 'binary
 * unavailable' বার্তা। এগুলো cooldown পায় না (markFailed দেখো)।
 */
function isBinaryBrokenError(err) {
    if (!err) return false;
    if (err.code === 'YTDLP_BINARY_BROKEN') return true;
    const m = String(err?.message || '').toLowerCase();
    return m.includes('yt-dlp binary unavailable') || m.includes('failed --version check');
}

function markHealthy(name, ms) {
    providerRouter.recordSuccess(name, ms);
}

function clearMediaResolveCaches() {
    providerRouter.reset();
    resolveCache.clear();
}

// --- Media v5.0 §2 — in-memory resolve-result cache -----------------------
// A repeat `.pl <name>` re-resolves the SAME videoId within minutes:
// the provider chain (up to 90s) is skipped and the cached URL result
// returns in <1s. Key: normalized query + videoId. TTL ~10 min,
// RAM-capped at 100 entries (URL results only — file results point at
// temp files that get cleaned up, so they are NEVER cached here).
// Opt-in per call (`opts.resultCache === true`): stubbed-provider tests
// reuse one URL across variants and must NOT see each other's results,
// so the cache stays OFF unless the caller asks for it. Production
// enables it in audioEngine.fetchAudio (the .play/.song path).
const RESULT_CACHE_TTL_MS = 10 * 60 * 1000;
const RESULT_CACHE_MAX = 100;
const resolveCache = new Map();

function resolveCacheKey(videoUrl, opts = {}) {
    const id = extractYouTubeId(videoUrl) || '';
    const q = String(opts.title || opts.query || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (id) return `v:${id}|q:${q}`;
    return `u:${String(videoUrl || '').trim().toLowerCase()}|q:${q}`;
}

function resolveCacheGet(key) {
    const entry = resolveCache.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.at) > RESULT_CACHE_TTL_MS) {
        resolveCache.delete(key);
        return null;
    }
    return entry.result;
}

function resolveCachePut(key, result) {
    if (!result || result.kind !== 'url' || !result.url) return;
    if (resolveCache.has(key)) resolveCache.delete(key);
    resolveCache.set(key, { result, at: Date.now() });
    while (resolveCache.size > RESULT_CACHE_MAX) {
        resolveCache.delete(resolveCache.keys().next().value);
    }
}

/** Test hook: how many resolve results are cached right now. */
function _resolveCacheSize() {
    return resolveCache.size;
}

/** Test hook: drop all cached resolve results. */
function _resolveCacheClear() {
    resolveCache.clear();
}

// --- Cut-bracket-safe error text (Media v5.0 §2) --------------------------
// v4.0 built `…(${reasons})` and callers sliced the message at 140/160
// chars — landing mid-first-reason at exactly `"(Samplecut: cooldown-এ"`.
// Errors now carry structured `failures` (see resolveAudio's throw) and
// this formatter renders one short line per provider, each truncated
// with balanced parens — never sliced mid-paren, never mid-word.
/** Truncate to maxChars without ever ending inside an open paren. */
function truncateBalanced(text, maxChars) {
    let s = String(text || '');
    const max = Math.max(10, Math.floor(Number(maxChars) || 140));
    if (s.length <= max) return s;
    let cut = s.slice(0, max);
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > Math.floor(max * 0.5)) cut = cut.slice(0, lastSpace);
    let open = 0;
    for (const ch of cut) {
        if (ch === '(') open++;
        else if (ch === ')') open--;
    }
    while (open > 0) {
        const idx = cut.lastIndexOf('(');
        if (idx < 0) break;
        cut = cut.slice(0, idx).trimEnd();
        open--;
    }
    return cut;
}

/**
 * formatResolveError(error, { prefix, tip, maxLines }) — structured
 * Bengali failure text: one line per provider (`• Samplecut:
 * cooldown-এ আছে (3 মিনিট বাকি)`), never a sliced bracket. Falls
 * back to a balanced truncation of error.message when the error
 * carries no structured failures.
 */
function formatResolveError(error, { prefix = '❌ *গান ডাউনলোড করা যায়নি*', tip = '', maxLines = 6 } = {}) {
    // v5.0 §2 — allCooling: একটাও সার্ভার চেষ্টা হয়নি (সব cooldown-skip) —
    // বার্তাটা সেটাই বলে, "চেষ্টা করা হয়েছে" নয়।
    const head = error?.allCooling
        ? '⏳ *সব সার্ভার এখন cooldown-এ আছে — একটাও চেষ্টা করা হয়নি*'
        : prefix;
    const lines = [head];
    const failures = Array.isArray(error?.failures) ? error.failures : null;
    if (failures && failures.length) {
        for (const f of failures.slice(0, maxLines)) {
            const reason = truncateBalanced(String(f.reason || 'ব্যর্থ'), 100);
            lines.push(`• ${f.provider}: ${reason}`);
        }
        if (failures.length > maxLines) lines.push(`• …আরও ${failures.length - maxLines}টি সার্ভার চেষ্টা করা হয়েছে`);
    } else {
        lines.push(`• কারণ: ${truncateBalanced(String(error?.message || error || 'সার্ভার ব্যস্ত'), 140)}`);
    }
    if (tip) lines.push(`• টিপস: ${tip}`);
    return lines.join('\n');
}

// AUDIT-FIX (2026-12-01, item 4) — টেস্ট হুক: প্রোভাইডারের কুলডাউন
// শেষ হওয়ার সময় (ms epoch) বা 0 (কুলডাউনে নেই)।
function _cooldownUntil(name) {
    return providerRouter._cooldownUntil(name);
}

// --- per-attempt structured লগ ---
function statusOf(err) {
    const m = String(err?.message || '');
    const hm = m.match(/HTTP (\d{3})/);
    if (hm) return `HTTP ${hm[1]}`;
    const kind = mediaProviders.classifyError(err).kind;
    if (kind === 'timeout') return 'timeout';
    if (kind === 'dns') return 'dns';
    return 'error';
}

function logAttempt(provider, status, ms, reason = '', extra = {}) {
    // AUDIT-FIX (2026-12-01, item 4) — ব্যর্থ attempt-এ reason= যুক্ত হয়
    // (detailedReason: kind লেবেল + ছাঁটা আসল এরর)। সফল লাইনের আকৃতি
    // অপরিবর্তিত — PIPE/7-এর regex নতুন আকৃতিও স্বীকার করে।
    console.log(`[MEDIA] attempt provider=${provider} status=${status} ms=${ms}${reason ? ` reason=${reason}` : ''}`);
    // v7.5 U1 — unified structured tag (video পথের সাথে একই ফরম্যাট):
    // audio-তে req/ffprobe/edits '-' (কোয়ালিটি নেই, ভিডিও স্ট্রিম নেই,
    // ট্র্যাকার এখানে নেই); size সফলে প্রোব/ফাইল MB, ব্যর্থতায় '-'।
    try {
        mediaLog?.logMediaLine({
            cmd: '.play', provider, req: '-', ffprobe: null,
            sizeBytes: extra.sizeBytes || null, edits: null, ms,
        });
    } catch {}
}

// --- প্রোভাইডার রানার (ডিফল্ট; deps দিয়ে টেস্টে বদলানো যায়) ---
// v8.0 U3 — signal: Wave-রেসে হেরে গেলে এই fetch-ও abort হয়
// (AbortSignal.any দিয়ে নিজের timeout-এর সাথে জোড়া)।
async function samplecutAudio(videoUrl, timeoutMs, fetchImpl, signal = null) {
    const f = fetchImpl || getFetch();
    if (!f) throw new Error('fetch unavailable');
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const fetchSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const res = await f(`${getSamplecutBase()}/v1/downloads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Name': 'Maya-Bot' },
        body: JSON.stringify({ url: videoUrl }),
        signal: fetchSignal
    });
    if (!res.ok) throw new Error(`Samplecut HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    const url = data?.download_url;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('Samplecut returned no valid URL');
    return { url, title: data?.title || null, provider: 'Samplecut' };
}

async function formatsAudio(videoUrl, timeoutMs) {
    const r = await backupAI?.resolveMahiruMediaUrl?.(videoUrl, { mode: 'audio', timeoutMs });
    if (!r) throw new Error('backup media unavailable');
    const url = r?.download || r?.download_url || r?.dl_url || r?.url || '';
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('formats provider returned no URL');
    return { url, title: r?.title || null, provider: r?.provider || null };
}

/**
 * v8.0 U3 — Wave racing: Promise.any + loser cancellation.
 *
 * `entries` — [{ name, run(signal) }]; প্রতিটি এন্ট্রির নিজের
 * AbortController। প্রথম truthy ফলাফল জিতলেই বাকি সব controller
 * abort হয় — yt-dlp রানারের ক্ষেত্রে সেটা runBinary-র signal পথে
 * চাইল্ডকে SIGKILL করে (R4), Samplecut fetch-ও abort হয়।
 * সবাই ফেল করলে (বা null দিলে) Promise.any-র AggregateError ধরে
 * null ফেরে — আগের firstSuccess-এর আকৃতি অপরিবর্তিত।
 * Tail সিকোয়েন্সিয়ালই থাকে — এখানে রেস হয় না, তাই cancel-ও নেই।
 */
async function raceFirstSuccess(entries) {
    if (!entries.length) return null;
    const controllers = entries.map(() => new AbortController());
    const raced = entries.map((entry, i) => {
        const signal = controllers[i].signal;
        return Promise.resolve()
            .then(() => entry.run(signal))
            .then((v) => (v ? { index: i, value: v } : Promise.reject(new Error(`no result: ${entry.name}`))));
    });
    let won;
    try {
        won = await Promise.any(raced);
    } catch {
        return null;
    }
    for (let i = 0; i < entries.length; i++) {
        if (i !== won.index) {
            try { controllers[i].abort(); } catch {}
        }
    }
    return won.value;
}

/**
 * resolveAudio(videoUrl, { title, query, deps, totalBudgetMs }) →
 *   { kind:'url', url, title, provider, sizeMb, mime, selfHosted } অথবা
 *   { kind:'file', filePath, mime, sizeBytes, provider, title, cleanupFile }
 * সব ব্যর্থ হলে সৎ বাংলা এরর: "Nটি সার্ভার চেষ্টা করা হয়েছে" + কারণ।
 * v5.5-A §2 — in-flight dedup: identical concurrent resolves share ONE
 * provider run (key = videoId + query). The entry is deleted on settle,
 * so sequential calls always re-run; the result cache (opt-in, 10 min)
 * is separate and untouched.
 */
async function resolveAudio(videoUrl, opts = {}) {
    const dedupKey = resolveCacheKey(videoUrl, opts);
    return providerRouter.dedup(dedupKey, () => resolveAudioInner(videoUrl, opts));
}

async function resolveAudioInner(videoUrl, opts = {}) {
    const deps = opts.deps || {};
    const fetchImpl = deps.fetchImpl || null;
    // v8.0 U16 A1.7d — রেজলভ-শুরুতে heartbeat: ধীর রেজলভ (প্রোভাইডার-
    // সারি, প্রতিটি 8–40s) stall-টাইমার রি-আর্ম করে — ডাউনলোড-বাইট
    // আসার আগেই, নইলে 45s stall-এ lease abort হয়ে যায়।
    try { opts.lease?.heartbeat?.(); } catch {}
    // v7.5 U4 (§3) — লাইভ প্রোগ্রেস কলব্যাক (YtDlp/SoundCloud-এ যায়)।
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const title = String(opts.title || opts.query || '').trim();
    // v8.0 U14 (§6) — bitrate gate retry: these providers are skipped in
    // BOTH phases (a retry must never re-serve the excluded provider).
    // resolveCacheKey does NOT include exclusions, so callers that pass
    // them must also pass resultCache:false (audioEngine does).
    const excludedProviders = new Set(
        (Array.isArray(opts.excludeProviders) ? opts.excludeProviders : []).map((n) => String(n || '').trim()).filter(Boolean)
    );
    const started = Date.now();
    const deadline = started + (opts.totalBudgetMs || TOTAL_BUDGET_MS);
    const tried = new Set();
    const attempted = new Set(); // v5.0 §2 — আসলে চালানো প্রোভাইডার (cooldown-skip গোনা হয় না)
    const failures = [];

    // v5.0 §2 — in-memory result cache (opt-in via opts.resultCache):
    // a repeat resolve of the same videoId+query returns in <1s with
    // ZERO provider calls. File results are never cached (temp files).
    const useResultCache = opts.resultCache === true;
    const cacheKey = useResultCache ? resolveCacheKey(videoUrl, opts) : '';
    if (useResultCache) {
        const cached = resolveCacheGet(cacheKey);
        if (cached) return cached;
    }

    const runners = {
        // v8.0 U3 — Wave রানাররা (u, signal) নেয়: রেসে হারলে signal
        // abort হয়; yt-dlp-তে সেটা runBinary → SIGKILL, Samplecut-এ
        // fetch abort। Tail রানাররা signal উপেক্ষা করে (সিকোয়েন্সিয়াল)।
        Samplecut: deps.samplecut || ((u, signal) => samplecutAudio(u, SAMPLECUT_TIMEOUT_MS, fetchImpl, signal)),
        YtDlp: deps.ytdlp || ((u, signal) => {
            if (!ytdlp) throw new Error('yt-dlp provider unavailable');
            return ytdlp.downloadYouTubeAudio(u, { timeoutMs: 30000, fetchImpl, onProgress, signal });
        }),
        JioSaavn: deps.jiosaavn || ((u) => {
            if (!jiosaavn) throw new Error('JioSaavn provider unavailable');
            if (!title) throw new Error('JioSaavn needs a song title');
            return jiosaavn.searchAudio(title, { timeoutMs: 12000, fetchImpl });
        }),
        SoundCloud: deps.soundcloud || ((u) => {
            if (!ytdlp) throw new Error('yt-dlp provider unavailable');
            if (!title) throw new Error('SoundCloud needs a song title');
            return ytdlp.downloadSoundCloud(title, { timeoutMs: 40000, fetchImpl, onProgress });
        }),
        // v6.0 Unit 3 — Innertube (Tail-এর শেষ): ANDROID getBasicInfo।
        // শুধু watch URL/videoId নেয় — টাইটেল-সার্চ সমর্থিত নয়
        // (ANDROID search পার্সার ভাঙা); Tail-এ সবসময় watch URL আসে।
        Innertube: deps.innertube || ((u) => {
            if (!innertube) throw new Error('Innertube provider unavailable');
            return innertube.getAudioUrl(u, { timeoutMs: 20000, fetchImpl });
        })
    };
    // v8.0 U12 — 'FormatAPI' লিটারাল কী: TAIL_PROVIDER_NAMES[0] এখন
    // JioSaavn (আগে FormatAPI ছিল) — [0] ব্যবহার করলে formats রানার
    // JioSaavn-এর কী overwrite করে ফেলত।
    runners.FormatAPI = deps.formats || ((u) => formatsAudio(u, 20000));

    // v5.5-A §2 — half-open probe: when EVERY provider is cooling AND
    // the soonest-expiring cooldown is in its last 60s (never before
    // half of it has passed), that provider gets ONE probe attempt
    // instead of zero attempts. Fresh cooldowns still fail fast with
    // zero attempts (V5/8.1). Null unless all are cooling.
    const probeName = providerRouter.halfOpenCandidate(
        [...WAVE_PROVIDER_NAMES, ...TAIL_PROVIDER_NAMES].filter((n) => !excludedProviders.has(n))
    );

    async function attempt(name, run, slotMs, { probe = false, signal = null } = {}) {
        if (isCooling(name) && !probe) {
            // v5.0 §2 — the reason carries the REMAINING cooldown so the
            // user knows how long to wait (was: bare 'cooldown-এ আছে').
            const until = _cooldownUntil(name);
            const remainMin = until ? Math.max(1, Math.ceil((until - Date.now()) / 60000)) : 0;
            failures.push({ provider: name, reason: remainMin ? `cooldown-এ আছে (${remainMin} মিনিট বাকি)` : 'cooldown-এ আছে' });
            return null;
        }
        if (probe) {
            // Half-open probe — one honest attempt on a cooling provider;
            // the log line marks it so a later cooldown is explainable.
            try { console.log(`[MEDIA] half-open probe provider=${name}`); } catch {}
        }
        attempted.add(name);
        const t0 = Date.now();
        try {
            const res = await withTimeout(run(signal), Math.min(slotMs, Math.max(0, deadline - Date.now())), `${name} timeout`);
            if (res && res.kind === 'file') {
                if (!res.filePath || !res.sizeBytes || res.sizeBytes < MIN_AUDIO_BYTES) throw new Error('audio file too small');
                if (res.sizeBytes > MAX_AUDIO_BYTES) {
                    try { await res.cleanupFile?.(); } catch {}
                    throw new Error('audio exceeds 16MB');
                }
                markHealthy(name, Date.now() - t0);
                logAttempt(name, 'ok', Date.now() - t0, '', { sizeBytes: res.sizeBytes });
                return { kind: 'file', filePath: res.filePath, mime: res.mime || 'audio/mpeg', sizeBytes: res.sizeBytes, provider: res.provider || name, title: res.title || null, cleanupFile: res.cleanupFile || (async () => {}) };
            }
            const url = String(res?.download || res?.download_url || res?.dl_url || res?.url || '').trim();
            if (!url || !/^https?:\/\//i.test(url)) throw new Error('Invalid audio URL');
            const allowIpLocked = res?.selfHosted === true;
            if (!allowIpLocked && mediaProviders.isIpLockedCdn(url)) throw new Error('IP-locked CDN');
            const probe = await mediaProviders.probeMediaUrl(url, { kind: 'audio', fetchImpl, timeoutMs: 4500, allowIpLocked });
            if (!probe.ok) throw new Error(probe.reason || 'Audio validation failed');
            if (probe.sizeMb > 16) throw new Error('audio exceeds 16MB');
            markHealthy(name, Date.now() - t0);
            // v7.5 U1 — প্রোবের সাইজ decimal SI বাইটে (sizeBytes — raw
            // header value; v8.0 U16 A5: sizeMb * 1024 * 1024 পুনর্গঠন
            // আর নয়, সেটা MiB-ধরে ভুল বাইট দিত)।
            logAttempt(name, 'ok', Date.now() - t0, '', { sizeBytes: probe.sizeBytes || null });
            return {
                kind: 'url', url, title: res.title || null, provider: res.provider || name,
                sizeMb: probe.sizeMb || 0, mime: probe.mime || 'audio/mpeg', selfHosted: allowIpLocked
            };
        } catch (err) {
            // v8.0 U3 — Wave-রেসে হেরে abort হওয়া ব্যর্থতা নয়: cooldown
            // নয়, failure-লাইন নয়, failures-তালিকায়ও নয় — শুধু একটা
            // race-cancel লাইন, যাতে Railway লগে প্রমাণ থাকে লুজার
            // থেমেছে। (signal.aborted দেখলেই cancel — এরর আকৃতি যাই হোক।)
            if (signal && signal.aborted) {
                try { console.log(`[MEDIA] race-cancel provider=${name}`); } catch {}
                return null;
            }
            const ms = Date.now() - t0;
            markFailed(name, err);
            // AUDIT-FIX (2026-12-01, item 4) — ব্যর্থতার আসল কারণ (ছাঁটা,
            // redacted) লগ লাইন + ইউজার-এরর — দুই জায়গাতেই যায়; শুধু
            // "অজানা ত্রুটি" লেবেল আর নয়।
            // v5.0 §2 — বাইনারি-ভাঙা (হোস্ট-এরর): detailedReason-এর বদলে
            // সরাসরি কারণ — markFailed-ও এটাকে cooldown দেয়নি।
            const reason = isBinaryBrokenError(err)
                ? 'yt-dlp binary এই হোস্টে চলে না'
                : mediaProviders.detailedReason({ provider: name, kind: mediaProviders.classifyError(err).kind, message: err?.message || '' });
            logAttempt(name, statusOf(err), ms, reason);
            failures.push({ provider: name, reason });
            return null;
        } finally {
            // v8.0 U16 A1.7d — প্রতিটি প্রোভাইডার settle-এর পর heartbeat:
            // ধীর রেজলভ-সারিতে stall-টাইমার রি-আর্ম হয় (ডাউনলোড-বাইট
            // ছাড়াই), নইলে 45s stall-এ lease abort হয়ে যায়।
            try { opts.lease?.heartbeat?.(); } catch {}
        }
    }

    // Wave: Samplecut + YtDlp concurrent, Promise.any first success
    // wins (30s); হেরে যাওয়া রানার abort হয় (v8.0 U3 — R4)।
    const waveDeadline = Math.min(deadline, Date.now() + WAVE_TIMEOUT_MS);
    const waveHit = await raceFirstSuccess(WAVE_PROVIDER_NAMES.filter((n) => !excludedProviders.has(n)).map((name) => ({
        name,
        run: (signal) => {
            tried.add(name);
            return attempt(name, (s) => runners[name](videoUrl, s), waveDeadline - Date.now(), { probe: name === probeName, signal });
        },
    })));
    if (waveHit) {
        if (useResultCache) resolveCachePut(cacheKey, waveHit);
        return waveHit;
    }

    // Tail: sequential, প্রতিটির নিজের স্লট।
    for (let i = 0; i < TAIL_PROVIDER_NAMES.length; i++) {
        const name = TAIL_PROVIDER_NAMES[i];
        if (excludedProviders.has(name)) continue; // v8.0 U14 (§6)
        const rem = deadline - Date.now();
        if (rem < 2400) break;
        tried.add(name);
        const hit = await attempt(name, () => runners[name](videoUrl), Math.min(TAIL_TIMEOUT_MS[i], rem), { probe: name === probeName });
        if (hit) {
            if (useResultCache) resolveCachePut(cacheKey, hit);
            return hit;
        }
    }

    const reasons = failures.map((f) => `${f.provider}: ${f.reason}`).join('; ');
    // v5.0 §2 — structured failures ride on the error so callers can
    // render one line per provider instead of slicing this bracket.
    // Railway প্রমাণ (00:03:49): সব প্রোভাইডার cooldown-skip হলে "Nটি
    // সার্ভার চেষ্টা করা হয়েছে" মিথ্যা — একটাও চেষ্টা হয়নি। attempted
    // খালি থাকলে বার্তাটা সেটাই বলে, বাকি cooldown-সময়সহ।
    const allSkipped = attempted.size === 0 && failures.length > 0;
    const err = allSkipped
        ? new Error(`এই মুহূর্তে গান পাওয়া যাচ্ছে না — সব সার্ভার cooldown-এ আছে, একটাও চেষ্টা করা হয়নি। নিচের সময় পরে আবার চেষ্টা করো।${reasons ? ` (${reasons})` : ''}`)
        : new Error(`এই মুহূর্তে গান পাওয়া যায়নি — ${tried.size}টি সার্ভার চেষ্টা করা হয়েছে, কোনোটিই অডিও দেয়নি। কয়েক সেকেন্ড পর আবার চেষ্টা করো।${reasons ? ` (${reasons})` : ''}`);
    err.failures = failures;
    err.triedCount = tried.size;
    err.attemptedCount = attempted.size;
    err.allCooling = allSkipped;
    throw err;
}

module.exports = {
    WAVE_PROVIDER_NAMES,
    TAIL_PROVIDER_NAMES,
    TAIL_TIMEOUT_MS,
    SAMPLECUT_TIMEOUT_MS,
    TOTAL_BUDGET_MS,
    WAVE_TIMEOUT_MS,
    TIMEOUT_COOLDOWN_MS,
    LIMIT_COOLDOWN_MS,
    FAIL_COOLDOWN_MS,
    SSL_COOLDOWN_MS,
    RESULT_CACHE_TTL_MS,
    RESULT_CACHE_MAX,
    searchYouTube,
    resolveAudio,
    raceFirstSuccess,
    extractYouTubeId,
    normalizeSearchItem,
    clearMediaResolveCaches,
    truncateBalanced,
    formatResolveError,
    isBinaryBrokenError,
    _cooldownUntil,
    _resolveCacheSize,
    _resolveCacheClear
};
