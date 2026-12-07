'use strict';
/**
 * PRIME MONIR • Maya v8.0 U13 — GitHub APK + source path.
 *
 * `.apk get <name>` / `.apk git <name>` / `.apkgit <name>` = GitHub ONLY; `.sgit <name>` = GitHub source zip.
 * বটের নিজের টোকেন `GITHUB_APK_TOKEN` (Railway env, fine-grained
 * public-read-only) — শুধু env থেকে পড়া হয়, কোথাও হার্ডকোড নয়,
 * কোনো লগ/এররে টোকেনের মান আসে না।
 *
 * টোকেন না থাকলে GitHub-এ unauthenticated যাওয়া হয় না — কলারকে
 * `{ missingToken: true }` ফেরত যায়, কলার স্পষ্ট বার্তা দেখায়।
 *
 * সার্চ: api.github.com/search/repositories (stars-অর্ডারে আসে);
 * নাম-স্কোর (lib/media/apkMatch) দিয়ে সেরা রেপো বেছে নেওয়া হয় —
 * তারকা-সংখ্যা নাম-মিলকে হারাতে পারে না। স্কোর থ্রেশহোল্ডের নিচে
 * হলে ambiguous (top-3) — ভুল রেপো পাঠানো হয় না।
 * রিলিজ: /releases/latest → প্রথম .apk অ্যাসেট (না থাকলে .xapk);
 * অ্যাসেট না থাকলে রেপো-কার্ড (url null, pageUrl = repo পেজ)।
 */

const apkMatch = require('./apkMatch');

const GITHUB_API = 'https://api.github.com';
const SEARCH_PER_PAGE = 10;

function log(...args) {
    try { console.log('[githubApk]', ...args); } catch {}
}

/** env থেকে টোকেন — কল-সময়ে পড়া হয় (টেস্টে env বদলানো যায়)। */
function getGithubToken() {
    return String(process.env.GITHUB_APK_TOKEN || '').trim();
}

function defaultHttpGet() {
    return require('axios').get;
}

function githubHeaders(token) {
    return {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Maya-Bot',
        Authorization: `Bearer ${token}`,
    };
}

function toRepo(item) {
    if (!item || typeof item !== 'object') return null;
    const fullName = String(item.full_name || '');
    const parts = fullName.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    return {
        owner: parts[0],
        repo: parts[1],
        fullName,
        name: parts[1],
        description: String(item.description || ''),
        stars: Number(item.stargazers_count) || 0,
        forks: Number(item.forks_count) || 0,
        language: String(item.language || ''),
        license: String((item.license && (item.license.spdx_id || item.license.name)) || ''),
        // v8.0 U16 A2.8 — open-issue count (the rich card's ❗/health line).
        openIssues: Number(item.open_issues_count) || 0,
        size: Number(item.size) || 0,
        defaultBranch: String(item.default_branch || 'main'),
        htmlUrl: String(item.html_url || `https://github.com/${fullName}`),
        updatedAt: String(item.updated_at || ''),
    };
}

/**
 * GitHub রেপো সার্চ — এক পাতা (pure HTTP অংশ): q কোয়েরি + qualifier
 * (in:name,description / in:name) + page। ফেরত: toRepo-করা তালিকা।
 */
async function fetchSearchPage(query, qualifier, page, { httpGet } = {}) {
    const get = httpGet || defaultHttpGet();
    const token = getGithubToken();
    const q = `${String(query || '').trim()} ${qualifier}`;
    const url = `${GITHUB_API}/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${SEARCH_PER_PAGE}&page=${page}`;
    const res = await get(url, { timeout: 15000, headers: githubHeaders(token) });
    const items = (res && res.data && Array.isArray(res.data.items)) ? res.data.items : [];
    return items.map(toRepo).filter(Boolean);
}

/**
 * সার্চ-ফল র‍্যাংকিং (pure): নাম-স্কোর + বর্ণনা-বোনাস + stars-বোনাস
 * + squashed-exact অগ্রাধিকার। ফেরত: { repos, best, alternatives,
 * confident } — searchGithubRepos ও searchGithubReposMulti দুজনেই
 * একই র‍্যাংকিং ব্যবহার করে (দ্বিতীয় সার্চের ফলও একই নিয়মে মাপা হয়)।
 */
function rankGithubRepos(repos, query) {
    const ranked = repos.map((r) => {
        // নাম-স্কোর + বর্ণনায় android/apk উল্লেখ থাকলে ছোট বোনাস।
        const base = apkMatch.scoreCandidate(query, { name: r.name }).score;
        const desc = r.description.toLowerCase();
        const descBonus = (desc.includes('android') || desc.includes('apk')) ? 5 : 0;
        // v8.0 U16 A1.10 — stars-aware scoring: log-scale stars bonus
        // (+min(10, floor(log10(stars+1))) — meta/flow 22,325 → +4,
        // a 3-star fork → +0). Stars NEVER beat a name match: the bonus
        // is small and the exact-name preference below outranks it.
        const starsBonus = Math.min(10, Math.floor(Math.log10((r.stars || 0) + 1)));
        // v8.0 U16 A1.10 — deterministic exact-name preference: a
        // squashed-exact repo name match outranks everything regardless
        // of stars (live: `.sg flow` picked 0x7c13/Flow-Windows-Agent,
        // 3 stars, over meta/flow, 22,325 stars — same size, wrong repo).
        const exactName = apkMatch.squashText(r.name) === apkMatch.squashText(query)
            || apkMatch.squashText(r.fullName) === apkMatch.squashText(query);
        return { ...r, score: Math.min(100, base + descBonus + starsBonus), exactName };
    });
    // স্কোর-সর্বোচ্চ আগে; exact-name আগে (stars নির্বিশেষে); টাই হলে
    // stars-অর্ডার (API-র অর্ডার) বহাল।
    ranked.sort((a, b) => ((b.exactName ? 1 : 0) - (a.exactName ? 1 : 0)) || (b.score - a.score) || (b.stars - a.stars));
    const best = ranked[0] || null;
    const second = ranked[1] || null;
    // v8.0 U16 A3.5 — same near-tie margin as pickBest: a viable
    // second (score >= AUTO_SEND_MIN_SCORE) within NEAR_TIE_MARGIN
    // of the best → NOT confident → ask. EXCEPT an exact-name best
    // (A1.10): the name evidence is decisive, so it never asks
    // because a higher-scored different name exists.
    const nearTie = !!best && !!second
        && second.score >= apkMatch.AUTO_SEND_MIN_SCORE
        && (best.score - second.score) < apkMatch.NEAR_TIE_MARGIN;
    // v8.0 U16 A1.10 — the FULL ranked top-5 (name, score, stars) on
    // EVERY search, so a wrong-repo card is always explainable from
    // the log (the `.sg flow` mismatch had no such line).
    log(`search query="${query}" repos=${repos.length} top5=[${ranked.slice(0, 5).map((r) => `${r.fullName}(${r.score}/${r.stars}${r.exactName ? '/exact' : ''})`).join(', ')}] best=${best ? best.fullName : '(none)'} score=${best ? best.score : 0}`);
    return {
        repos: ranked,
        best,
        alternatives: ranked.slice(1, apkMatch.MAX_CANDIDATES_SHOWN),
        confident: !!best && best.score >= apkMatch.AUTO_SEND_MIN_SCORE
            && (best.exactName || !nearTie),
    };
}

/**
 * GitHub রেপো সার্চ — নাম-স্কোরে সেরাটি + top-3।
 * ফেরত: { missingToken:true } | { repos:[...], best, alternatives, confident }।
 * ট্রান্সপোর্ট-ব্যর্থতায় throw (কলার "আনতে পারিনি" পথে যায়)।
 */
async function searchGithubRepos(query, { httpGet } = {}) {
    const token = getGithubToken();
    if (!token) return { missingToken: true };
    const repos = await fetchSearchPage(query, 'in:name,description', 1, { httpGet });
    return rankGithubRepos(repos, query);
}

/**
 * v8.0 U16 .apk git LAW (§3.2) — সার্চ-১ + সার্চ-২: exact-নাম না
 * মিললে দ্বিতীয় চেষ্টা — `in:name`-মাত্র কোয়েরি + হাইফেন-যুক্ত রূপ
 * (`kernelsu next` → `kernelsu-next`) + প্রয়োজনে পেজ ২। উদ্দেশ্য:
 * কম-স্টারের সঠিক রেপো stars-সর্টের পেজ ১ থেকে ছিটকে না যায়।
 * ফল একত্র করে (fullName-এ dedupe) একই র‍্যাংকিংয়ে মাপা হয়।
 * সর্বোচ্চ ৩টি API কল (সার্চ-১ + সার্চ-২ পেজ ১/২)।
 */
async function searchGithubReposMulti(query, { httpGet } = {}) {
    const token = getGithubToken();
    if (!token) return { missingToken: true };
    const first = await searchGithubRepos(query, { httpGet });
    if (first.missingToken || !first.best || first.best.exactName) return first;
    const hyphenated = String(query || '').trim().replace(/\s+/g, '-');
    const seen = new Set(first.repos.map((r) => r.fullName));
    const merged = [...first.repos];
    for (const page of [1, 2]) {
        const extra = await fetchSearchPage(hyphenated, 'in:name', page, { httpGet });
        for (const r of extra) {
            if (!seen.has(r.fullName)) { seen.add(r.fullName); merged.push(r); }
        }
        const ranked = rankGithubRepos(merged, query);
        if (ranked.best && ranked.best.exactName) return ranked;
    }
    return rankGithubRepos(merged, query);
}

/** clone URL (§11.11) — public রেপোতে auth লাগে না; প্রাইভেটে
 * টোকেন http.extraHeader-এ যায় (gitClone.js), কখনো URL-এ নয়। */
function gitCloneUrl(owner, repo) {
    const o = encodeURIComponent(String(owner || ''));
    const r = encodeURIComponent(String(repo || ''));
    return `https://github.com/${o}/${r}.git`;
}

/** codeload সোর্স-zip URL — public রেপোতে auth লাগে না। */
function sourceZipUrl(owner, repo, branch) {
    const o = encodeURIComponent(String(owner || ''));
    const r = encodeURIComponent(String(repo || ''));
    const b = encodeURIComponent(String(branch || 'main'));
    return `https://codeload.github.com/${o}/${r}/zip/refs/heads/${b}`;
}

/** v8.0 U16 A1.1 — যেকোনো ref-এর codeload zip: /releases/tag/<tag>
 * URL-এ tag-এর zip (refs/tags/<tag>), /tree/<branch> বা /blob-এ
 * branch-এর zip (refs/heads/<branch>)। */
function sourceZipUrlForRef(owner, repo, refKind, ref) {
    const o = encodeURIComponent(String(owner || ''));
    const r = encodeURIComponent(String(repo || ''));
    const k = refKind === 'tags' ? 'tags' : 'heads';
    const f = encodeURIComponent(String(ref || 'main'));
    return `https://codeload.github.com/${o}/${r}/zip/refs/${k}/${f}`;
}

/**
 * v8.0 U16 .apk git LAW (§3.5) — নির্ধারণযোগ্য অ্যাসেট-অগ্রাধিকার
 * (আগের "প্রথম .apk" নয়)। ক্রম (প্রথম মিলই জেতে):
 *   1. `.apk` এক্সটেনশন-মাত্র (`.xapk` শুধু .apk না থাকলে)।
 *   2. নামে squashed রেপো-নাম আছে (যেমন `KernelSU_Next_…apk`)।
 *   3. বাদ: `-spoofed`/`-debug`/`-unsigned`/`-test` ভ্যারিয়েন্ট
 *      (ভারী পেনাল্টি — কোনো পরিষ্কার অ্যাসেট থাকলে কখনো জেতে না)।
 *   4. universal (ABI-সাফিক্স নেই / নামে universal) আগে; তারপর
 *      arm64-v8a; তারপর অন্য ABI।
 *   5. টাই হলে সর্বোচ্চ download_count।
 * স্প্লিট-APK (≥2টি split-পার্ট — split_config.* বা base.apk) → { split: true }
 * — একা পাঠানো নয়, কলার সৎ বার্তা দেখায় (§3.5 শেষ লাইন)।
 * ফেরত: { asset, kind, split }।
 */
function pickApkAsset(assets, repoName) {
    const list = Array.isArray(assets) ? assets : [];
    const apks = list.filter((a) => /\.apk$/i.test(String(a && a.name || '')));
    const splitParts = apks.filter((a) => {
        const n = String(a && a.name || '');
        return /(^|[^A-Za-z0-9])split_config/i.test(n) || /^base\.apk$/i.test(n);
    });
    if (splitParts.length >= 2) return { asset: null, kind: '', split: true };
    if (apks.length) {
        const sqRepo = apkMatch.squashText(repoName || '');
        const scored = apks.map((a) => {
            const name = String(a.name || '');
            const sq = apkMatch.squashText(name);
            let score = 0;
            if (/-spoofed|-debug|-unsigned|-test/i.test(name)) score -= 10000;
            if (sqRepo && sq.includes(sqRepo)) score += 100;
            const hasAbi = /[-_](arm64-v8a|armeabi-v7a|armeabi|x86_64|x86|armv7|armv8)\b/i.test(name);
            if (/universal/i.test(name) || !hasAbi) score += 50;
            else if (/arm64-v8a/i.test(name)) score += 25;
            score += Math.min(Number(a.download_count) || 0, 9999) / 10000;
            return { asset: a, score };
        });
        scored.sort((x, y) => y.score - x.score);
        return { asset: scored[0].asset, kind: 'APK', split: false };
    }
    const xapk = list.find((a) => /\.xapk$/i.test(String(a && a.name || '')));
    if (xapk) return { asset: xapk, kind: 'XAPK', split: false };
    return { asset: null, kind: '', split: false };
}

/**
 * Latest (or one tagged) release: { asset, kind, tag, releasePublishedAt,
 * assetDownloads, hasReleaseApk, prerelease, split }.
 * Best-effort — any failure → empty assets (the caller shows the
 * repo card, never a crash). The token never appears in a log line.
 * tag: when given, that exact tag is fetched (`/releases/tags/<tag>`)
 * instead of `/releases/latest` (a /releases/tag/<tag> URL means the
 * tag, not "latest").
 * v8.0 U16 A2.8 — the release fields the rich card needs: the tag's
 * publish date, the APK asset's download count, and whether a release
 * APK exists at all (the 🏷/📱 buttons only render when it does).
 * v8.0 U16 .apk git LAW (§3.4) — `/releases/latest` 404 / অ্যাসেট
 * নেই → `/releases?per_page=10` তালিকা-ফলব্যাক: newest non-draft
 * রিলিজ যার `.apk` অ্যাসেট আছে; stable আগে, না থাকলে prerelease
 * (কার্ডে `প্রি-রিলিজ` লেবেল — prerelease ফিল্ড)। ট্যাগ-মাত্র
 * রেপোতে APK থাকে না — ট্যাগ দেখে কখনো "পাওয়া গেছে" নয়।
 */
async function fetchLatestRelease(owner, repo, { httpGet, tag } = {}) {
    const token = getGithubToken();
    const get = httpGet || defaultHttpGet();
    const headers = githubHeaders(token);
    const path = tag
        ? `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tag)}`
        : `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
    const empty = { asset: null, kind: '', split: false, tag: '', releasePublishedAt: '', assetDownloads: 0, hasReleaseApk: false, prerelease: false };
    // latest-রিলিজের পরিচয় (tag/date) — অ্যাসেট না থাকলে তালিকা-
    // ফলব্যাকেও ধরে রাখা হয় (A2.8 পিন: রিলিজ আছে, APK নেই)।
    let latestInfo = null;
    try {
        const res = await get(path, {
            timeout: 15000,
            headers,
            validateStatus: (s) => s >= 200 && s < 500,
        });
        if (res && Number(res.status) === 200 && res.data) {
            const assets = Array.isArray(res.data.assets) ? res.data.assets : [];
            const tagName = String(res.data.tag_name || '');
            latestInfo = { tag: tagName, releasePublishedAt: String(res.data.published_at || ''), prerelease: Boolean(res.data.prerelease) };
            const { asset, kind, split } = pickApkAsset(assets, repo);
            if (split) return { ...empty, split: true, tag: tagName, prerelease: Boolean(res.data.prerelease) };
            if (asset) {
                return {
                    asset, kind, split: false, tag: tagName,
                    releasePublishedAt: String(res.data.published_at || ''),
                    assetDownloads: Number(asset.download_count) || 0,
                    hasReleaseApk: true,
                    prerelease: Boolean(res.data.prerelease),
                };
            }
            // 200 কিন্তু অ্যাসেট নেই → তালিকা-ফলব্যাকে পড়ে (নিচে)।
            if (tag) return { ...empty, tag: tagName, releasePublishedAt: String(res.data.published_at || ''), prerelease: Boolean(res.data.prerelease) };
        }
    } catch {}
    if (tag) return empty;
    // তালিকা-ফলব্যাক (latest 404 বা অ্যাসেট-শূন্য): stable আগে,
    // না থাকলে prerelease — দুটোই .apk-সহ newest non-draft।
    try {
        const listRes = await get(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=10`, {
            timeout: 15000,
            headers,
            validateStatus: (s) => s >= 200 && s < 500,
        });
        if (listRes && Number(listRes.status) === 200 && Array.isArray(listRes.data)) {
            let prePick = null;
            for (const rel of listRes.data) {
                if (!rel || rel.draft) continue;
                const assets = Array.isArray(rel.assets) ? rel.assets : [];
                const { asset, kind, split } = pickApkAsset(assets, repo);
                if (split) return { ...empty, split: true, tag: String(rel.tag_name || ''), prerelease: Boolean(rel.prerelease) };
                if (!asset) continue;
                const pick = {
                    asset, kind, split: false, tag: String(rel.tag_name || ''),
                    releasePublishedAt: String(rel.published_at || ''),
                    assetDownloads: Number(asset.download_count) || 0,
                    hasReleaseApk: true,
                    prerelease: Boolean(rel.prerelease),
                };
                if (!pick.prerelease) return pick;
                if (!prePick) prePick = pick;
            }
            if (prePick) return prePick;
        }
    } catch {}
    return latestInfo ? { ...empty, ...latestInfo } : empty;
}

/** Repo metadata → the apk-shaped object resolveGithubApk returns. */
function repoToApkObject(best, { asset, kind, tag, releasePublishedAt = '', assetDownloads = 0, hasReleaseApk = false, prerelease = false, split = false }) {
    const base = {
        source: 'github',
        name: best.name,
        package: '',
        version: tag ? String(tag).replace(/^v/i, '') : '',
        size: asset ? (Number(asset.size) || 0) : 0,
        downloads: 0,
        stars: best.stars,
        forks: best.forks || 0,
        language: best.language || '',
        license: best.license || '',
        rating: '',
        developer: best.owner,
        owner: best.owner,
        repo: best.repo,
        fullName: best.fullName,
        defaultBranch: best.defaultBranch,
        updatedAt: best.updatedAt,
        minSdk: '',
        obb: null,
        pageUrl: best.htmlUrl,
        // v8.0 U16 A2.8 — rich-card fields (the card only renders the
        // ones that are present; a store APK has none of these).
        description: best.description || '',
        openIssues: best.openIssues || 0,
        releaseTag: tag ? String(tag) : '',
        releasePublishedAt: String(releasePublishedAt || ''),
        assetDownloads: Number(assetDownloads) || 0,
        hasReleaseApk: Boolean(hasReleaseApk),
        // v8.0 U16 .apk git LAW (§3.4/§3.5) — prerelease লেবেল +
        // split-APK চিহ্ন (কলার সৎ বার্তা দেখায়, পাঠায় না)।
        prerelease: Boolean(prerelease),
        split: Boolean(split),
    };
    if (split) {
        log(`repo split-apk owner=${best.owner} repo=${best.repo} (not sent alone)`);
        return { ...base, kind: 'SPLIT', url: null };
    }
    if (asset && asset.browser_download_url) {
        log(`release asset owner=${best.owner} repo=${best.repo} kind=${kind} size=${base.size}`);
        return { ...base, kind, url: String(asset.browser_download_url) };
    }
    log(`repo card owner=${best.owner} repo=${best.repo} (no release apk)`);
    return { ...base, kind: 'REPO', url: null };
}

/**
 * v8.0 U16 A1.1 — direct repo resolve (a parsed GitHub URL, never
 * search/scoring): GET /repos/<owner>/<repo> → metadata (default
 * branch, description, stars, forks, license, language, updated_at,
 * size). "main" appears NOWHERE as a branch decision — only the
 * metadata default_branch (toRepo's 'main' fallback is for a missing
 * field, never a choice).
 * ফেরত: { repo } | { missingToken:true } | { error:'not-found' |
 *   'forbidden' | 'failed' } — 404/403 → the caller shows an honest
 *   "রেপো পাওয়া যায়নি / প্রাইভেট" message, never the ambiguous card.
 */
async function resolveGithubRepoDirect(owner, repo, { httpGet } = {}) {
    const token = getGithubToken();
    if (!token) return { missingToken: true };
    const get = httpGet || defaultHttpGet();
    let res;
    try {
        res = await get(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
            timeout: 15000,
            headers: githubHeaders(token),
            validateStatus: (s) => s >= 200 && s < 500,
        });
    } catch {
        return { error: 'failed' };
    }
    const status = Number(res && res.status) || 0;
    if (status === 404) return { error: 'not-found' };
    if (status === 403) return { error: 'forbidden' };
    if (status !== 200 || !res || !res.data) return { error: 'failed' };
    const r = toRepo(res.data);
    if (!r) return { error: 'not-found' };
    log(`direct repo=${r.fullName} branch=${r.defaultBranch} stars=${r.stars}`);
    return { repo: r };
}

/**
 * v8.0 U16 A1.1 — `.apk get <url>` direct path: metadata + latest
 * (or tagged) release → the same shape resolveGithubApk returns.
 * ফেরত: { missingToken:true } | { error:'not-found'|'forbidden'|
 *   'failed' } | the apk-shaped object (url or REPO card).
 */
async function resolveDirectRepoApk(owner, repo, { httpGet, tag } = {}) {
    const direct = await resolveGithubRepoDirect(owner, repo, { httpGet });
    if (direct.missingToken) return { missingToken: true };
    if (direct.error) return { error: direct.error };
    const rel = await fetchLatestRelease(owner, repo, { httpGet, tag });
    return repoToApkObject(direct.repo, rel);
}
/**
 * `.apk get <name>` — GitHub-মাত্র পথ (search-based; a parsed URL
 * goes through resolveDirectRepoApk instead, never here).
 * ফেরত:
 *   { missingToken:true } — টোকেন নেই (কলার বার্তা দেখায়)।
 *   { source:'github-ambiguous', candidates:[top3] } — নাম-মিল দুর্বল।
 *   { source:'github', url, kind:'APK'|'XAPK', ... } — রিলিজ অ্যাসেট আছে।
 *   { source:'github', url:null, pageUrl, kind:'REPO', ... } — রেপো-কার্ড।
 *   null — সার্চে কিছু মেলেনি (not-found পথ)।
 */
async function resolveGithubApk(query, { httpGet } = {}) {
    const searched = await searchGithubReposMulti(query, { httpGet });
    if (searched.missingToken) return { missingToken: true };
    if (!searched.best) return null;
    if (!searched.confident) {
        return {
            source: 'github-ambiguous',
            ambiguous: true,
            // v8.0 U16 .apk git LAW (§3.6) — ক্যান্ডিডেটে owner/repo/
            // defaultBranch বহন করা হয়, যাতে নম্বর-উত্তর GitHub-
            // রেজলভেই যায় (resolveDirectRepoApk), স্টোরে নয়।
            candidates: [searched.best, ...searched.alternatives].slice(0, apkMatch.MAX_CANDIDATES_SHOWN).map((r) => ({
                name: r.name, fullName: r.fullName, stars: r.stars, pageUrl: r.htmlUrl, score: r.score,
                owner: r.owner, repo: r.repo, defaultBranch: r.defaultBranch,
            })),
        };
    }
    const rel = await fetchLatestRelease(searched.best.owner, searched.best.repo, { httpGet });
    return repoToApkObject(searched.best, rel);
}

module.exports = {
    GITHUB_API,
    SEARCH_PER_PAGE,
    getGithubToken,
    githubHeaders,
    toRepo,
    searchGithubRepos,
    searchGithubReposMulti,
    gitCloneUrl,
    sourceZipUrl,
    sourceZipUrlForRef,
    pickApkAsset,
    fetchLatestRelease,
    resolveGithubRepoDirect,
    resolveDirectRepoApk,
    resolveGithubApk,
};
