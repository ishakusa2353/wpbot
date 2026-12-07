'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — Premium media + APK card builder
 * (Media v4.0 §5).
 *
 * ONE builder for all media/APK cards. Replaces the old broken ASCII
 * boxes (┌─◇) and plain text. Mobile-safe: short lines, an 18-char
 * divider, no field ever wraps mid-word on a phone screen.
 *
 * Honesty rules (Media v4.0 §4.1):
 *  - Unknown views / upload date / author are OMITTED — never printed as
 *    '—' and never as the placeholder word 'YouTube'.
 *  - The engine field shows the REAL source (YouTube HD / JioSaavn 320k /
 *    YtDlp / FormatAPI) — never a hardcoded provider brand.
 *  - Every card ends with the same footer.
 */

const { BRAND_FOOTER_TEXT } = require('./brandFooter');

const FOOTER = BRAND_FOOTER_TEXT;
const DIVIDER = '━'.repeat(18);

function cleanLine(v) {
    return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** Drop empty / placeholder values ('' / '—' / 'YouTube'). */
function realValue(v) {
    const s = cleanLine(v);
    if (!s || s === '—' || s === '–' || s.toLowerCase() === 'youtube') return '';
    return s;
}

function field(label, value) {
    const v = realValue(value);
    if (!v) return '';
    return `▸ ${label}: ${v}`;
}

/** Thousands separator (12,345) — stars/forks/downloads, never rounded. */
function fmtCount(n) {
    const v = Number(n) || 0;
    if (!Number.isFinite(v) || v <= 0) return '';
    return v.toLocaleString('en-US');
}

/** ISO date → 'YYYY-MM-DD' (the date part only, no timezone shift). */
function shortDate(v) {
    const s = cleanLine(v);
    if (!s) return '';
    const d = s.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    return s;
}

function joinLines(lines) {
    return lines.filter((l) => l !== '').join('\n');
}

/**
 * .apk premium card.
 * { name, version, packageId, developer, sizeText ('155.8 MB'),
 *   kindText ('APK' | 'XAPK' | 'APK+OBB'), rating, downloads,
 *   minSdk, trusted ('Verified' | '<source> • যাচাই হয়নি'), statusText,
 *   source ('APKPure' | 'GitHub • owner/repo' | ...),
 *   uploader (store uploader / GitHub repo owner),
 *   fileName (the file's own name, when known — G3 identity) }.
 * v8.0 U13 — সোর্স + আপলোডার লাইন (প্রাইমের 2026-12-03 দাবি);
 * খালি থাকলে লাইন আসে না (আগের কার্ড অপরিবর্তিত)।
 * v8.0 U16 A2.8 — GitHub rich block (optional fields, all omitted
 * when absent — a store APK's card is byte-identical to before):
 * description, stars (★), forks (⑂), assetDownloads (⤓), license
 * (⚖), language (⌨), releaseTag + release date (🏷 + 📅), updatedAt
 * (🕒), openIssues (❗). The popularity line prefers the GitHub
 * values when present (a repo has no store rating/downloads).
 * v8.0 U16 A5 (G3/G4) — ভার্সন না থাকলে '(ভার্সন অজানা)' ছাপা হয়
 * (ভার্সন mandatory); trusted-এর ডিফল্ট আর 'Verified' নয় — কলারকে
 * আসল লেবেল দিতে হয়; হেডারে 'VERIFIED APK' আর নেই।
 */
function buildApkCard({
    name = '',
    version = '',
    packageId = '',
    developer = '',
    sizeText = '',
    kindText = 'APK',
    rating = '',
    downloads = '',
    minSdk = '',
    trusted = '',
    statusText = '🟢 Direct Stream Ready',
    obbText = '',
    source = '',
    uploader = '',
    description = '',
    stars = 0,
    forks = 0,
    assetDownloads = 0,
    license = '',
    language = '',
    releaseTag = '',
    releasePublishedAt = '',
    updatedAt = '',
    openIssues = 0,
    // v8.0 U16 A2.4 — cache hit: the APK came from the on-disk cache
    // (no new download) — the card says so plainly. cacheProbeFailed
    // = the version probe (preflight HEAD) failed, so the cached copy
    // was served unverified (design §3.4).
    cacheHit = false,
    cacheProbeFailed = false,
    fileName = '',
    // v8.0 U16 .apk git LAW (§3.4/§3.8) — prerelease রিলিজ হলে
    // কার্ডে `প্রি-রিলিজ` লেবেল বাধ্যতামূলক (stable-ডিফল্ট, D3)।
    prerelease = false,
} = {}) {
    const title = cleanLine(name) + (cleanLine(version) ? ` (v${cleanLine(version)})` : ' (ভার্সন অজানা)');
    // Popularity: GitHub stars/forks/downloads when present, else the
    // store rating/downloads (never both — a repo has no store rating).
    // The stars keep the word "স্টার" (U13 pins '120 স্টার' on the card).
    const ghPop = [
        fmtCount(stars) ? `★ ${fmtCount(stars)} স্টার` : '',
        fmtCount(forks) ? `⑂ ${fmtCount(forks)} ফোর্ক` : '',
        fmtCount(assetDownloads) ? `⤓ ${fmtCount(assetDownloads)} ডাউনলোড` : '',
    ].filter(Boolean).join(' • ');
    const storePop = [
        rating ? `⭐ ${cleanLine(rating)}` : '',
        downloads ? `⬇ ${cleanLine(downloads)}` : '',
    ].filter(Boolean).join(' • ');

    const lines = [
        '✦ PRIME APP HUB',
        DIVIDER,
        field('অ্যাপ', title),
        field('প্যাকেজ', packageId),
        field('ডেভেলপার', developer),
        field('বিবরণ', description),
        field('সোর্স', source),
        field('আপলোডার', uploader),
        field('সাইজ ও ধরন', [sizeText ? `▣ ${cleanLine(sizeText)}` : '', realValue(kindText)].filter(Boolean).join(' • ')),
        field('জনপ্রিয়তা', ghPop || storePop),
        field('লাইসেন্স', license ? `⚖ ${cleanLine(license)}` : ''),
        field('ভাষা', language ? `⌨ ${cleanLine(language)}` : ''),
        field('রিলিজ', [
            releaseTag ? `🏷 ${cleanLine(releaseTag)}` : '',
            releasePublishedAt ? `📅 ${shortDate(releasePublishedAt)}` : '',
            prerelease ? '⚠ প্রি-রিলিজ' : '',
        ].filter(Boolean).join(' • ')),
        field('আপডেট', updatedAt ? `🕒 ${shortDate(updatedAt)}` : ''),
        field('খোলা ইস্যু', openIssues ? `❗ ${fmtCount(openIssues)}` : ''),
        field('সাপোর্ট', [
            minSdk ? `🤖 Android ${cleanLine(minSdk)}+` : '',
            trusted ? `🛡 ${cleanLine(trusted)}` : '',
        ].filter(Boolean).join(' • ')),
        obbText ? `▸ OBB: ${cleanLine(obbText)}` : '',
        fileName ? `▸ ফাইল: ${cleanLine(fileName)}` : '',
        field('স্ট্যাটাস', statusText),
        cacheHit ? (cacheProbeFailed ? '▸ ⚡ ক্যাশ থেকে (নতুন ভার্সন যাচাই হয়নি)' : '▸ ⚡ ক্যাশ থেকে — নতুন ডাউনলোড হয়নি') : '',
        DIVIDER,
        FOOTER,
    ];
    return joinLines(lines);
}

/**
 * v8.0 U16 A2.8 — GitHub SOURCE card (.sg): the rich block for a
 * repo. Header is the repo (⌘ = source); the description is the ⓘ
 * line; size is ▣; every field is omitted when absent (a repo with
 * no release has no রিলিজ line, a repo with no license has no
 * লাইসেন্স line). Never invents a value — only what the API returned.
 */
function buildSourceCard({
    owner = '',
    repo = '',
    fullName = '',
    description = '',
    stars = 0,
    forks = 0,
    license = '',
    language = '',
    releaseTag = '',
    releasePublishedAt = '',
    updatedAt = '',
    openIssues = 0,
    sizeText = '',
    defaultBranch = '',
    pageUrl = '',
    // v8.0 U16 .apk git LAW (§11.8/§11.9) — clone-ডেলিভারি ফিল্ড:
    // deliveryLabel `🔀 git clone` (clone হলে) বা
    // `direct zip (git clone নয়)` (codeload-fallback হলে);
    // cloneUrl + commitSha (৭ অক্ষর) শুধু clone-এ; sizeEstimated
    // হলে সাইজের আগে "আনুমানিক" (repo.size অনুমান, §11.6)।
    deliveryLabel = '',
    cloneUrl = '',
    commitSha = '',
    sizeEstimated = false,
} = {}) {
    const name = cleanLine(fullName) || ([cleanLine(owner), cleanLine(repo)].filter(Boolean).join('/') || 'সোর্স');
    const lines = [
        `⌘ ${name}`,
        DIVIDER,
        description ? `ⓘ ${cleanLine(description).slice(0, 200)}` : '',
        deliveryLabel ? `▸ ${cleanLine(deliveryLabel)}` : '',
        cloneUrl ? field('Clone URL', cloneUrl) : '',
        commitSha ? field('কমিট', cleanLine(commitSha)) : '',
        field('জনপ্রিয়তা', [
            fmtCount(stars) ? `★ ${fmtCount(stars)} স্টার` : '',
            fmtCount(forks) ? `⑂ ${fmtCount(forks)} ফোর্ক` : '',
        ].filter(Boolean).join(' • ')),
        field('লাইসেন্স', license ? `⚖ ${cleanLine(license)}` : ''),
        field('ভাষা', language ? `⌨ ${cleanLine(language)}` : ''),
        field('রিলিজ', [
            releaseTag ? `🏷 ${cleanLine(releaseTag)}` : '',
            releasePublishedAt ? `📅 ${shortDate(releasePublishedAt)}` : '',
        ].filter(Boolean).join(' • ')),
        field('আপডেট', updatedAt ? `🕒 ${shortDate(updatedAt)}` : ''),
        field('খোলা ইস্যু', openIssues ? `❗ ${fmtCount(openIssues)}` : ''),
        field('সাইজ', sizeText ? `▣ ${sizeEstimated ? 'আনুমানিক ' : ''}${cleanLine(sizeText)}` : ''),
        field('ব্রাঞ্চ', defaultBranch),
        field('লিংক', pageUrl),
        DIVIDER,
        FOOTER,
    ];
    return joinLines(lines);
}

/**
 * v8.0 U16 A2.8 — card buttons (quick_reply, max 3 — WhatsApp's
 * cap). The id is the COMMAND the click runs (the same text the
 * user would type), so no new handler is needed. A button renders
 * ONLY when its target exists:
 *   ⌘ সোর্স কোড — the repo exists (fullName).
 *   🏷 রিলিজ নাও — a release tag exists (the tagged release's APK).
 *   📱 লেটেস্ট APK — a release APK exists (the latest release).
 * A store APK (no repo) gets no buttons.
 */
function repoCardButtons({ fullName = '', owner = '', repo = '', releaseTag = '', hasReleaseApk = false } = {}) {
    const name = cleanLine(fullName) || ([cleanLine(owner), cleanLine(repo)].filter(Boolean).join('/') || '');
    if (!name) return [];
    const buttons = [{ text: '⌘ সোর্স কোড', id: `.sgit ${name}`, type: 'quick_reply' }];
    const tag = cleanLine(releaseTag);
    if (tag) buttons.push({ text: '🏷 রিলিজ নাও', id: `.apk get ${name}@${tag}`, type: 'quick_reply' });
    if (hasReleaseApk) buttons.push({ text: '📱 লেটেস্ট APK', id: `.apk get ${name}`, type: 'quick_reply' });
    return buttons.slice(0, 3);
}

/** Buttons for an APK card (GitHub-shaped apk object). */
function apkCardButtons(apk = {}) {
    return repoCardButtons(apk);
}

/** Buttons for a source card (GitHub-shaped repo/source object). */
function sourceCardButtons(source = {}) {
    return repoCardButtons(source);
}

/**
 * .play / .video premium card.
 * { header ('✦ PRIME MUSIC STUDIO' | '✦ PRIME VIDEO HUB'), title,
 *   author, duration ('mm:ss'), views ('45.2M Views'), uploadDate
 *   (a REAL date like '14 Sep 2024' — a relative 'ago' string such as
 *   '2 years ago' is NEVER a date and is omitted), qualityText
 *   ('🎚️ 720P HD • ▣ 20.9 MB'), engine ('YouTube HD' | 'JioSaavn 320k' | ...) }.
 * Media v5.0 §2 — quality has its OWN line (▸ কোয়ালিটি: …). v4.0
 * rendered it UNDER ▸ আপলোড, next to a relative 'ago' string.
 */
function buildMediaCard({
    header = '✦ PRIME MUSIC STUDIO',
    title = '',
    author = '',
    duration = '',
    views = '',
    uploadDate = '',
    qualityText = '',
    engine = '',
} = {}) {
    const lines = [
        cleanLine(header),
        DIVIDER,
        field('শিরোনাম', title),
        field('চ্যানেল', author ? `👤 ${cleanLine(author)}` : ''),
        field('ডিউরেশন', [
            duration ? `⏱️ ${cleanLine(duration)}` : '',
            views ? `👁️ ${cleanLine(views)}${/view/i.test(String(views)) ? '' : ' Views'}` : '',
        ].filter(Boolean).join(' • ')),
        field('আপলোড', realUploadDate(uploadDate) ? `📅 ${cleanLine(realUploadDate(uploadDate))}` : ''),
        // v5.0 §2 — quality is its own field, never hidden under আপলোড.
        field('কোয়ালিটি', qualityText),
        field('ইঞ্জিন', engine ? `⚡ ${cleanLine(engine)}` : ''),
        DIVIDER,
        FOOTER,
    ];
    return joinLines(lines);
}

/**
 * Media v5.0 §2 — a relative 'ago' string ('2 years ago', '3 months
 * ago', '5 days ago') is NOT an upload date. Only a real date passes
 * ('14 Sep 2024', '01 Dec 2026'); anything relative/empty → ''.
 */
function realUploadDate(v) {
    const s = cleanLine(v);
    if (!s) return '';
    if (/ago$/i.test(s)) return '';
    if (/\b(second|minute|hour|day|week|month|year)s?\s+ago\b/i.test(s)) return '';
    if (/\b\d+\s*(s|m|h|d|w|mo|y)\s+ago\b/i.test(s)) return '';
    return s;
}

/** Decimal MB text from ACTUAL downloaded bytes, one decimal. v8.0 U16 A5 (G0) — decimal SI (÷1,000,000): the old MiB divisor (÷1,048,576) printed a smaller number for the same file. */
function sizeMbText(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    return `${(n / 1000000).toFixed(1)} MB`;
}

/**
 * Build the canonical quality line for a card:
 * `🎚️ 720P HD • ▣ 20.9 MB` from (quality, actual sizeBytes).
 * HD suffix for 720p and above; size is decimal MB from ACTUAL
 * downloaded bytes (toFixed(1) — 19.90 prints as 19.9).
 * v7.5 U3 (§2) — `quality` is now the PROBED height (never the
 * requested one — fetchVideo returns the probed bucket). When the
 * caller sets `honestFallback` (an HD request that could only be
 * served as 360p), the line says so plainly instead of lying HD:
 * `🎚️ 360P • আসল কোয়ালিটি • ▣ 20.9 MB`. Default path is unchanged
 * (V5/6.1 pin).
 */
function qualityLine(quality, sizeBytes, { honestFallback = false } = {}) {
    const q = String(quality || '').trim().toUpperCase();
    const size = sizeMbText(sizeBytes);
    const parts = [];
    if (q) {
        const h = parseInt(q, 10) || 0;
        parts.push(`🎚️ ${q}${h >= 720 ? ' HD' : ''}`);
        // 360p-only fallback for an HD request: name the real quality.
        if (honestFallback && h > 0 && h <= 360) parts.push('আসল কোয়ালিটি');
    }
    if (size) parts.push(`▣ ${size}`);
    return parts.join(' • ');
}

/** Premium direct-download link card (Tier 2 fallback / Tier 3 / watchdog). */
function buildDirectLinkCard({
    header = '✦ PRIME DOWNLOAD HUB',
    title = '',
    detailLines = [],
    downloadUrl = '',
    mirrorUrl = '',
    note = '',
} = {}) {
    const lines = [
        cleanLine(header),
        DIVIDER,
        field('ফাইল', title),
        ...detailLines.map((l) => (cleanLine(l) ? `▸ ${cleanLine(l)}` : '')),
        downloadUrl ? `🔗 ডাউনলোড: ${cleanLine(downloadUrl)}` : '',
        mirrorUrl ? `🪞 মিরর: ${cleanLine(mirrorUrl)}` : '',
        note ? `💡 ${cleanLine(note)}` : '',
        DIVIDER,
        FOOTER,
    ];
    return joinLines(lines);
}

/**
 * v8.0 U4 (§2) — থাম্বনেইল-ফার্স্ট ক্যাপশন লেআউট (ডিরেক্টিভ §2.1,
 * D4: লাইক/কমেন্ট নেই — শুধু ভিউস + ডিউরেশন + চ্যানেল)। ক্যানোনিকাল
 * বিল্ডার progressEngine-এ (বার/ETA ফরম্যাটার ওখানেই); এখানে lazy
 * re-export — কার্ড বানানো কলাররা এক জায়গা থেকে পায়।
 */
function buildThumbCaption(opts) {
    try {
        const pe = require('./progressEngine');
        if (typeof pe?.buildThumbCaption === 'function') return pe.buildThumbCaption(opts);
    } catch {}
    return '';
}

/**
 * প্রোভাইডারের আসল নাম → কার্ডে দেখানোর সোর্স নাম।
 * 'FormatAPI' = YouTube ফরম্যাট API (ইন্টারনাল লেবেল, কার্ডে কখনো নয়)।
 */
function engineDisplayName(provider) {
    const p = String(provider || '').trim();
    if (p === 'JioSaavn') return 'JioSaavn 320k';
    if (p === 'SoundCloud') return 'SoundCloud';
    if (p === 'Samplecut') return 'Samplecut';
    if (p === 'Cache') return 'YouTube HD (ক্যাশ)';
    return 'YouTube HD'; // YtDlp / Innertube / FormatAPI / MahiruAPI / অজানা
}

/**
 * v8.0 U16 A4 — adult-video drawer card (interactive list).
 * Returns a sendInteractiveCard options object (body + buttons), NOT
 * text: one single_select button (sections VIDEOS / CATEGORIES /
 * FILTERS) + two quick_reply buttons (➕ আরও দেখাও / ✕ বন্ধ করো).
 * Row ids are plain command strings (`.xh drawer <id> video 3`) —
 * buttonEngine passes non-token ids through verbatim and main.js
 * dispatches them as commands; the handler re-checks the gate +
 * drawer ownership, so a forged rowId cannot act for someone else.
 * Serial numbers are ABSOLUTE across pages (page 2 shows 6–10, never
 * 1 again). Titles are truncated; no URL, no raw thumb in the card.
 */
function buildAdultVideoCard({
    drawerId = '',
    cmd = '.xh',
    results = [],
    page = 1,
    pageSize = 5,
    filters = {},
    categories = [],
    // A4.1 — card context (the body says WHAT the card is) + an
    // optional one-line note (e.g. the unmapped-words warning).
    query = '',
    total = 0,
    site = '',
    note = '',
} = {}) {
    const adult = (() => {
        // A4.1: was './media/adultVideo' — lib/ui/media/ does not
        // exist, so require failed, adult was null, and every row
        // fell back to raw views + empty duration (live 2026-12-04).
        try { return require('../media/adultVideo'); } catch { return null; }
    })();
    const fmtViews = (n) => (adult?.formatViews ? adult.formatViews(n) : String(Number(n) || 0));
    const fmtDur = (s) => (adult?.formatDuration ? adult.formatDuration(s) : '');
    const list = Array.isArray(results) ? results : [];
    const size = Math.max(1, Number(pageSize) || 5);
    const maxPage = Math.max(1, Math.ceil(list.length / size));
    const cur = Math.min(Math.max(1, Number(page) || 1), maxPage);
    const start = (cur - 1) * size;
    const slice = list.slice(start, start + size);

    const videoRows = slice.map((r, i) => {
        const abs = start + i + 1;
        const title = cleanLine(r?.title).slice(0, 48) || 'ভিডিও';
        const dur = r?.durationSec ? ` • ${fmtDur(r.durationSec)}` : '';
        // A4.1: HD badge + uploader on the row — both were in the
        // data and never shown. Uploader truncated: row descriptions
        // are short. (xhamster carries no HD signal — isHd false
        // there means unknown, so no badge is ever invented.)
        const hd = r?.isHd ? ' • HD' : '';
        const up = cleanLine(r?.uploader) ? ` • ${cleanLine(r.uploader).slice(0, 15)}` : '';
        return {
            title: `${abs}. ${title}`,
            description: `${fmtViews(r?.views)} ভিউ${dur}${hd}${up}`,
            id: `${cmd} drawer ${drawerId} video ${abs}`,
        };
    });
    if (!videoRows.length) {
        videoRows.push({
            title: 'কিছু মেলেনি — ফিল্টার বদলান',
            description: 'ফিল্টার সাফ করে আবার দেখেন',
            id: `${cmd} drawer ${drawerId} filter clear`,
        });
    }

    const catRows = (Array.isArray(categories) ? categories : []).slice(0, 10).map((c) => ({
        title: cleanLine(c?.bn || c?.slug),
        description: cleanLine(c?.slug),
        id: `${cmd} drawer ${drawerId} cat ${cleanLine(c?.slug)}`,
    }));

    const hdOn = filters?.hdOnly === true;
    const dur = filters?.duration || null;
    const sort = filters?.sort === 'newest' ? 'newest' : 'views';
    const filterRows = [
        {
            title: `🔀 সাজান: ${sort === 'views' ? 'ভিউ বেশি ✓' : 'নতুন ✓'}`,
            description: 'ট্যাপ করলে উল্টোটা হবে',
            id: `${cmd} drawer ${drawerId} filter sort:${sort === 'views' ? 'newest' : 'views'}`,
        },
        {
            title: `🎬 শুধু HD: ${hdOn ? 'চালু ✓' : 'বন্ধ'}`,
            description: 'ট্যাপ করলে বদলাবে',
            id: `${cmd} drawer ${drawerId} filter hd:${hdOn ? 'off' : 'on'}`,
        },
        {
            title: `⏱️ ছোট (<১০ মিনিট)${dur === 'short' ? ' ✓' : ''}`,
            description: 'ট্যাপ করলে বদলাবে',
            id: `${cmd} drawer ${drawerId} filter dur:${dur === 'short' ? 'all' : 'short'}`,
        },
        {
            title: `⏱️ মাঝারি (১০–৩০ মিনিট)${dur === 'medium' ? ' ✓' : ''}`,
            description: 'ট্যাপ করলে বদলাবে',
            id: `${cmd} drawer ${drawerId} filter dur:${dur === 'medium' ? 'all' : 'medium'}`,
        },
        {
            title: `⏱️ লম্বা (>৩০ মিনিট)${dur === 'long' ? ' ✓' : ''}`,
            description: 'ট্যাপ করলে বদলাবে',
            id: `${cmd} drawer ${drawerId} filter dur:${dur === 'long' ? 'all' : 'long'}`,
        },
    ];

    const filterBits = [];
    if (hdOn) filterBits.push('HD ✓');
    if (dur) filterBits.push(dur === 'short' ? 'ছোট' : dur === 'medium' ? 'মাঝারি' : 'লম্বা');
    if (sort === 'newest') filterBits.push('নতুন');
    // A4.1: the card says what it is — query + site + total count.
    // (Before: 3 lines with no query, no total, no site — the card
    // never said whether it was .xh or .xn.)
    const totalN = Number(total) > 0 ? Number(total) : list.length;
    const headBits = [];
    if (cleanLine(query)) headBits.push(`🔍 “${cleanLine(query).slice(0, 40)}”`);
    if (cleanLine(site)) headBits.push(cleanLine(site));
    headBits.push(`মোট ${totalN}টি`);
    const bodyLines = [headBits.join(' • '), `ভিডিও — পাতা ${cur}/${maxPage}`];
    if (filterBits.length) bodyLines.push(`ফিল্টার: ${filterBits.join(' • ')}`);
    // Banner18 (Prime 2026-12-05 21:15): no adult pic on the card at
    // all — the 18+ banner sits in the header. The old P0-6 line about
    // "ছবিতে ট্যাপ করলে ভিডিও চলবে না" is gone with the photo; the
    // number reply stays.
    bodyLines.push('নিচের তালিকা থেকে বেছে নেন, বা নম্বর লিখেন (১–১০)।');
    if (cleanLine(note)) bodyLines.push(cleanLine(note));

    // A4.1: ACTIONS section — "নতুন খোঁজ" lives inside the drawer
    // (the 3-chip cap leaves no room for a 4th quick_reply).
    const actionRows = [{
        title: '🔍 নতুন খোঁজ',
        description: 'আরেকটা নামে খুঁজেন',
        id: `${cmd} drawer ${drawerId} newsearch`,
    }];

    return {
        body: bodyLines.join('\n'),
        headerTitle: 'ভিডিও তালিকা',
        headerSubtitle: 'ট্যাপ করে বেছে নেন',
        buttons: [
            {
                text: '🎬 ভিডিও বেছে নাও',
                type: 'single_select',
                sections: [
                    { title: 'VIDEOS', rows: videoRows },
                    ...(catRows.length ? [{ title: 'CATEGORIES', rows: catRows }] : []),
                    { title: 'FILTERS', rows: filterRows },
                    { title: 'ACTIONS', rows: actionRows },
                ],
            },
            // A4.1: "আরও দেখাও" only when another page exists — on
            // the last page it used to sit there and answer "আর নেই".
            ...(cur < maxPage ? [{ text: '➕ আরও দেখাও', id: `${cmd} drawer ${drawerId} more`, type: 'quick_reply' }] : []),
            { text: '✕ বন্ধ করো', id: `${cmd} drawer ${drawerId} close`, type: 'quick_reply' },
        ],
    };
}

module.exports = {
    FOOTER,
    DIVIDER,
    cleanLine,
    realValue,
    realUploadDate,
    fmtCount,
    shortDate,
    sizeMbText,
    qualityLine,
    engineDisplayName,
    buildApkCard,
    buildSourceCard,
    apkCardButtons,
    sourceCardButtons,
    buildMediaCard,
    buildDirectLinkCard,
    buildThumbCaption,
    buildAdultVideoCard,
};
