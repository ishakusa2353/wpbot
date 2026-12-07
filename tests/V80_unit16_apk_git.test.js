'use strict';
/**
 * Maya v8.0 U16 .apk git LAW — tests/V80_unit16_apk_git.test.js
 *
 * Acceptance T1–T14 (APK-GIT-GITHUB-LAW-DESIGN-2026-12-04.md §4) —
 * সব কেস fixture-ভিত্তিক (GitHub API-তে 2026-12-04 যাচাইকৃত আসল
 * ডেটা); কোনো লাইভ নেটওয়ার্ক নয়। টোকেনের জায়গায় শুধু
 * 'TEST_TOKEN_123' (ভুয়া) — আসল টোকেন কখনো টেস্টে আসে না।
 *
 * T1 KernelSU · T2 KernelSU Next (spoofed-ফাঁদ) · T3 exact-নাম ·
 * T4 .apkgit alias · T5 .apk get সমতা · T6 Ghost Lock (সৎ-না) ·
 * T7 Free Fire (সৎ-না, স্টোর-ফলব্যাক নয়) · T8 সরাসরি রূপ ·
 * T9 prerelease-মাত্র রেপো · T10 ক্যাশ-বিচ্ছিন্নতা · T11 ask-পথ ·
 * T12 NewPipe · T13 Seal (universal + confirm-টিয়ার) · T14 Obtainium.
 * সঙ্গে: search-2 (in:name + hyphenated + page 2), pickApkAsset
 * অগ্রাধিকার, split-APK, কার্ড-লেবেল, gitCloneUrl।
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

let axios;
try {
    axios = require('axios');
} catch {
    console.log('[v80-u16-apkgit] skip: axios not installed');
    process.exit(0);
}

// Governor-এর media dir এই ফাইলের জন্য বিচ্ছিন্ন (require-এর আগেই
// সেট — run-all প্রতি ফাইলে আলাদা node প্রসেস চালায়)। /tmp tmpfs,
// তাই real-disk বেস খোঁজা হয় (apk_cache টেস্টের একই প্যাটার্ন)।
const TMPFS_MAGIC = 0x1021994;
function isTmpfsDir(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return false;
        const st = fs.statfsSync(dir);
        return st && typeof st.type === 'number' && st.type === TMPFS_MAGIC;
    } catch { return false; }
}
function makeIsolatedTmp() {
    for (const base of [os.homedir(), path.join(__dirname, '..', '..'), os.tmpdir()]) {
        try {
            if (isTmpfsDir(base)) continue;
            return fs.mkdtempSync(path.join(base, '.maya-u16-apkgit-'));
        } catch {}
    }
    return fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u16-apkgit-'));
}
const TMP = makeIsolatedTmp();
process.env.MEDIA_TMP_DIR = TMP;

const FAKE_TOKEN = 'TEST_TOKEN_123';
const _origToken = process.env.GITHUB_APK_TOKEN;
process.env.GITHUB_APK_TOKEN = FAKE_TOKEN;

const githubApk = require('../lib/media/githubApk');
const githubUrl = require('../lib/media/githubUrl');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const sizeGate = require('../lib/media/sizeGate');
const governor = require('../lib/media/resourceGovernor');
const main = require('../main');

const APK_PATH = require.resolve('../commands/apk');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');

test.after(() => {
    if (_origToken === undefined) delete process.env.GITHUB_APK_TOKEN;
    else process.env.GITHUB_APK_TOKEN = _origToken;
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

// --- fixtures ---------------------------------------------------------------

function ghRepo(fullName, stars, description, extra = {}) {
    const [owner, repo] = fullName.split('/');
    return {
        full_name: fullName,
        stargazers_count: stars,
        forks_count: extra.forks || 0,
        description,
        language: extra.language || 'Java',
        license: extra.license ? { spdx_id: extra.license } : null,
        open_issues_count: extra.openIssues || 0,
        size: extra.sizeKb || 1000,
        default_branch: extra.defaultBranch || 'main',
        html_url: `https://github.com/${fullName}`,
        updated_at: extra.updatedAt || '2026-11-01T00:00:00Z',
        _owner: owner, _repo: repo,
    };
}
function searchPayload(items) {
    return { status: 200, data: { total_count: items.length, items } };
}
function releasePayload(tag, assets, opts = {}) {
    return {
        status: 200,
        data: {
            tag_name: tag,
            published_at: opts.publishedAt || '2026-10-13T00:00:00Z',
            prerelease: !!opts.prerelease,
            draft: !!opts.draft,
            assets,
        },
    };
}
function apkAsset(name, size, downloads) {
    return {
        name, size, download_count: downloads,
        browser_download_url: `https://github.com/x/y/releases/download/v/${name}`,
    };
}
// URL-রাউটেড mock httpGet: search / releases/latest / releases-list।
function routedGithubHttpGet({ searchItems, release, releasesList, onUrl = null }) {
    return async (url) => {
        if (onUrl) onUrl(String(url));
        const u = String(url);
        if (u.includes('/search/repositories')) return searchPayload(searchItems);
        if (u.includes('/releases?per_page=10')) {
            if (releasesList === undefined) throw new Error('unexpected releases-list call: ' + u);
            return { status: 200, data: releasesList };
        }
        if (u.includes('/releases/latest') || u.includes('/releases/tags/')) {
            if (release === undefined) return { status: 404, data: { message: 'Not Found' } };
            return release;
        }
        if (u.includes('/repos/') && !u.includes('/releases')) {
            // resolveDirectRepoApk-র মেটাডেটা কল: প্রথম search-আইটেম।
            const item = searchItems[0];
            return { status: 200, data: item };
        }
        throw new Error('unexpected url in mock: ' + u);
    };
}

// --- T1 / T2 / T12–T14: API-যাচাইকৃত আসল ডেটা -------------------------------

test('T1 — `.apk git kernelsu` → tiann/KernelSU v3.3.1, আসল অ্যাসেট', async () => {
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('tiann/KernelSU', 13000, 'KernelSU — Android root solution', { sizeKb: 50000 }),
            ghRepo('torvalds/linux', 200000, 'Linux kernel source tree'),
        ],
        release: releasePayload('v3.3.1', [
            apkAsset('KernelSU_v3.3.1_32680-release.apk', 13637206, 1334047),
        ], { publishedAt: '2026-10-12T00:00:00Z' }),
    });
    const r = await githubApk.resolveGithubApk('kernelsu', { httpGet: get });
    assert.ok(r, 'ফলাফল আসে');
    assert.equal(r.source, 'github');
    assert.equal(r.fullName, 'tiann/KernelSU');
    assert.equal(r.version, '3.3.1', 'ট্যাগ v3.3.1 → ভার্সন 3.3.1 (v ছাড়া; কার্ডে v ফিরে আসে)');
    assert.equal(r.size, 13637206);
    assert.equal(r.kind, 'APK');
    assert.ok(r.url && r.url.includes('KernelSU_v3.3.1_32680-release.apk'), 'আসল অ্যাসেটের URL');
    assert.equal(r.releaseTag, 'v3.3.1');
});

test('T2 — `.apk git kernelsu next` → KernelSU-Next/KernelSU-Next v3.4.2, spoofed নয়', async () => {
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('KernelSU-Next/KernelSU-Next', 5072, 'KernelSU Next — Android root solution', { sizeKb: 60000 }),
            ghRepo('rifsxd/KernelSU-Next', 5, 'KernelSU Next fork'),
        ],
        // API অ্যারেতে spoofed-টাই আগে (§3.5-র ফাঁদ) — আসলটাই জিততে হবে।
        release: releasePayload('v3.4.2', [
            apkAsset('KernelSU_Next_v3.4.2-spoofed_33355-release.apk', 16684355, 147460),
            apkAsset('KernelSU_Next_v3.4.2_33355-release.apk', 16682167, 186205),
        ], { publishedAt: '2026-10-13T00:00:00Z' }),
    });
    const r = await githubApk.resolveGithubApk('kernelsu next', { httpGet: get });
    assert.equal(r.fullName, 'KernelSU-Next/KernelSU-Next', 'org-রেপো, ফর্ক নয়');
    assert.equal(r.version, '3.4.2');
    assert.equal(r.size, 16682167, 'প্রাইমের স্ক্রিনশটের 15.9 MiB-র হুবহু মিল');
    assert.ok(r.url.includes('KernelSU_Next_v3.4.2_33355-release.apk'), 'আসল অ্যাসেট');
    assert.ok(!r.url.includes('spoofed'), 'spoofed ভ্যারিয়েন্ট কখনো নয়');
    assert.equal(r.assetDownloads, 186205);
});

test('T3 — exact-নাম: `.apk git KernelSU-Next` → T2-র একই ফল', async () => {
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('KernelSU-Next/KernelSU-Next', 5072, 'KernelSU Next'),
            ghRepo('rifsxd/KernelSU-Next', 5, 'fork'),
        ],
        release: releasePayload('v3.4.2', [
            apkAsset('KernelSU_Next_v3.4.2_33355-release.apk', 16682167, 186205),
        ]),
    });
    const r = await githubApk.resolveGithubApk('KernelSU-Next', { httpGet: get });
    assert.equal(r.fullName, 'KernelSU-Next/KernelSU-Next');
    assert.equal(r.version, '3.4.2');
});

test('T4 — `.apkgit kernelsu next` → `.apk git kernelsu next` (alias পুনঃনির্দেশ)', () => {
    const parsed = main.normalizeIncomingCommand('.apkgit kernelsu next');
    assert.equal(parsed.base, '.apk');
    assert.equal(parsed.args, 'git kernelsu next');
    assert.equal(parsed.normalized, '.apk git kernelsu next');
});

test('T8 — সরাসরি রূপ: owner/repo ও GitHub URL → T2-র ফল (সার্চ ছাড়া)', async () => {
    assert.deepEqual(githubUrl.parseGithubRef('KernelSU-Next/KernelSU-Next'), { owner: 'KernelSU-Next', repo: 'KernelSU-Next', kind: 'repo' });
    assert.deepEqual(githubUrl.parseGithubRef('https://github.com/KernelSU-Next/KernelSU-Next'), { owner: 'KernelSU-Next', repo: 'KernelSU-Next', kind: 'repo' });
    const get = routedGithubHttpGet({
        searchItems: [ghRepo('KernelSU-Next/KernelSU-Next', 5072, 'KernelSU Next')],
        release: releasePayload('v3.4.2', [
            apkAsset('KernelSU_Next_v3.4.2_33355-release.apk', 16682167, 186205),
        ]),
    });
    const r = await githubApk.resolveDirectRepoApk('KernelSU-Next', 'KernelSU-Next', { httpGet: get });
    assert.equal(r.fullName, 'KernelSU-Next/KernelSU-Next');
    assert.equal(r.version, '3.4.2');
    assert.equal(r.size, 16682167);
});

test('T12 — NewPipe (unseen): TeamNewPipe/NewPipe v0.29.3, টাই হলে বেশি ডাউনলোড জেতে', async () => {
    const get = routedGithubHttpGet({
        searchItems: [ghRepo('TeamNewPipe/NewPipe', 41122, 'A libre lightweight streaming front-end for Android')],
        release: releasePayload('v0.29.3', [
            apkAsset('NewPipe_v0.29.3.apk', 16980865, 91729),
            apkAsset('NewPipe_v0.29.3_apksigner31.apk', 16980865, 3514),
        ], { publishedAt: '2026-11-10T00:00:00Z' }),
    });
    const r = await githubApk.resolveGithubApk('newpipe', { httpGet: get });
    assert.equal(r.fullName, 'TeamNewPipe/NewPipe');
    assert.equal(r.version, '0.29.3');
    assert.equal(r.size, 16980865);
    assert.ok(r.url.includes('NewPipe_v0.29.3.apk') && !r.url.includes('apksigner'), 'একই সাইজে বেশি ডাউনলোডেরটা');
});

test('T13 — Seal (unseen): JunkFood02/Seal v1.13.1, universal আগে (ডাউনলোড বেশি হলেও arm64 নয়)', async () => {
    const get = routedGithubHttpGet({
        searchItems: [ghRepo('JunkFood02/Seal', 31288, 'Video/Audio downloader for Android')],
        release: releasePayload('v1.13.1', [
            apkAsset('Seal-1.13.1-arm64-v8a-release.apk', 43069442, 2596231),
            apkAsset('Seal-1.13.1-universal-release.apk', 144991600, 352672),
        ], { publishedAt: '2024-10-16T00:00:00Z' }),
    });
    const r = await githubApk.resolveGithubApk('seal', { httpGet: get });
    assert.equal(r.fullName, 'JunkFood02/Seal');
    assert.equal(r.version, '1.13.1');
    assert.equal(r.size, 144991600, 'universal-ই প্রত্যাশিত ফল');
    assert.ok(r.url.includes('universal-release.apk'));
    // 144.9 MB > 100 MB — A5 টিয়ার: ডাউনলোডের আগে confirm-কার্ড।
    assert.equal(sizeGate.decideDownload({ sizeBytes: 144991600 }).action, 'confirm');
});

test('T14 — Obtainium (unseen): ImranR98/Obtainium v1.7.5, app-release আগে', async () => {
    const get = routedGithubHttpGet({
        searchItems: [ghRepo('ImranR98/Obtainium', 22242, 'Get Android app updates straight from the source')],
        release: releasePayload('v1.7.5', [
            apkAsset('app-fdroid-release.apk', 92933557, 3261),
            apkAsset('app-release.apk', 92933557, 30563),
        ], { publishedAt: '2026-11-23T00:00:00Z' }),
    });
    const r = await githubApk.resolveGithubApk('obtainium', { httpGet: get });
    assert.equal(r.fullName, 'ImranR98/Obtainium');
    assert.equal(r.version, '1.7.5');
    assert.equal(r.size, 92933557);
    assert.ok(r.url.endsWith('app-release.apk'), 'fdroid-ভ্যারিয়েন্ট নয়');
});

// --- search-2 (§3.2) ----------------------------------------------------------

test('search-2 — stars-পেজ ১-এ সঠিক রেপো না থাকলে in:name + hyphenated রূপে মেলে', async () => {
    const seen = [];
    const get = async (url) => {
        seen.push(String(url));
        const u = String(url);
        if (u.includes('/search/repositories')) {
            // সার্চ-১ (in:name,description): শুধু নয়েজ — সঠিক রেপো নেই।
            if (u.includes('%2Cdescription')) {
                return searchPayload([
                    ghRepo('somerandom/kernel-tools', 900, 'kernel tools'),
                    ghRepo('next-shop/app', 800, 'NEXT Shop'),
                ]);
            }
            // সার্চ-২ (in:name, hyphenated): সঠিক রেপো আসে।
            return searchPayload([
                ghRepo('KernelSU-Next/KernelSU-Next', 5072, 'KernelSU Next'),
            ]);
        }
        throw new Error('unexpected url: ' + u);
    };
    const r = await githubApk.searchGithubReposMulti('kernelsu next', { httpGet: get });
    assert.equal(r.best.fullName, 'KernelSU-Next/KernelSU-Next');
    assert.ok(r.best.exactName, 'exact-নাম মিলেছে');
    assert.ok(seen.some((u) => u.includes('kernelsu-next') && u.includes('in%3Aname')), 'hyphenated in:name কোয়েরি গেছে: ' + seen.join(' | '));
    assert.equal(seen.filter((u) => u.includes('/search/repositories')).length, 2, 'সার্চ-১ + সার্চ-২ পেজ ১ = ২ কল (পেজ ২ লাগেনি)');
});

// --- pickApkAsset অগ্রাধিকার (§3.5) --------------------------------------------

test('pickApkAsset — spoofed/debug বাদ, universal আগে, টাই হলে ডাউনলোড', () => {
    const pick = githubApk.pickApkAsset;
    // spoofed-ফাঁদ (T2): আসলটা জেতে।
    let r = pick([
        apkAsset('KernelSU_Next_v3.4.2-spoofed_33355-release.apk', 16684355, 147460),
        apkAsset('KernelSU_Next_v3.4.2_33355-release.apk', 16682167, 186205),
    ], 'KernelSU-Next');
    assert.equal(r.asset.name, 'KernelSU_Next_v3.4.2_33355-release.apk');
    assert.equal(r.kind, 'APK');
    assert.equal(r.split, false);
    // universal আগে (T13): arm64-র ডাউনলোড ৭ গুণ বেশি হলেও নয়।
    r = pick([
        apkAsset('Seal-1.13.1-arm64-v8a-release.apk', 43069442, 2596231),
        apkAsset('Seal-1.13.1-universal-release.apk', 144991600, 352672),
    ], 'Seal');
    assert.equal(r.asset.name, 'Seal-1.13.1-universal-release.apk');
    // debug বাদ: একমাত্র পরিষ্কার অ্যাসেট জেতে।
    r = pick([
        apkAsset('app-debug.apk', 1000, 999999),
        apkAsset('app-release.apk', 2000, 10),
    ], 'app');
    assert.equal(r.asset.name, 'app-release.apk');
    // .xapk শুধু .apk না থাকলে; .apk না থাকলে asset null।
    r = pick([{ name: 'app.xapk', size: 100, download_count: 5 }], 'app');
    assert.equal(r.kind, 'XAPK');
    r = pick([{ name: 'app.zip', size: 100, download_count: 5 }], 'app');
    assert.equal(r.asset, null);
    assert.equal(r.kind, '');
    // স্প্লিট-APK: ≥2 পার্ট → split (একা পাঠানো নয়)।
    r = pick([
        apkAsset('base.apk', 5000000, 100),
        apkAsset('split_config.arm64_v8a.apk', 1000000, 100),
        apkAsset('split_config.en.apk', 500000, 100),
    ], 'app');
    assert.equal(r.split, true);
    assert.equal(r.asset, null);
});

// --- fetchLatestRelease ফলব্যাক (§3.4) + T9 -------------------------------------

test('T9 — prerelease-মাত্র রেপো: /releases/latest 404 → তালিকা থেকে prerelease + লেবেল', async () => {
    const get = routedGithubHttpGet({
        searchItems: [ghRepo('LSPosed/LSPrivilege', 3443, 'LSPrivilege manager')],
        release: undefined, // latest 404
        releasesList: [
            { tag_name: 'v1.0.0-beta', published_at: '2026-01-01T00:00:00Z', prerelease: true, draft: false, assets: [apkAsset('LSPrivilege-v1.0.0.apk', 2700000, 1234)] },
            { tag_name: 'v0.9.0', published_at: '2025-01-01T00:00:00Z', prerelease: false, draft: false, assets: [] },
        ],
    });
    const rel = await githubApk.fetchLatestRelease('LSPosed', 'LSPrivilege', { httpGet: get });
    assert.equal(rel.tag, 'v1.0.0-beta');
    assert.equal(rel.prerelease, true);
    assert.equal(rel.hasReleaseApk, true);
    assert.equal(rel.asset.name, 'LSPrivilege-v1.0.0.apk');
    const card = mediaCardBuilder.buildApkCard({
        name: 'LSPrivilege', version: '1.0.0-beta', releaseTag: 'v1.0.0-beta', prerelease: true,
    });
    assert.ok(card.includes('প্রি-রিলিজ'), 'কার্ডে প্রি-রিলিজ লেবেল: ' + card);
});

test('fetchLatestRelease — latest-এ অ্যাসেট থাকলে তালিকা ডাকা হয় না; না থাকলে stable আগে', async () => {
    const seen = [];
    // (a) latest-এ অ্যাসেট আছে → এক কলই।
    let get = routedGithubHttpGet({
        searchItems: [ghRepo('a/b', 10, 'x')],
        release: releasePayload('v1.0', [apkAsset('a.apk', 1000, 5)]),
        releasesList: [],
        onUrl: (u) => seen.push(u),
    });
    let rel = await githubApk.fetchLatestRelease('a', 'b', { httpGet: get });
    assert.equal(rel.tag, 'v1.0');
    assert.ok(!seen.some((u) => u.includes('/releases?per_page=10')), 'তালিকা ডাকা হয়নি');
    // (b) latest-এ অ্যাসেট নেই → তালিকায় নতুন prerelease + পুরনো stable:
    // stable-ই জেতে (D3 stable-ডিফল্ট)।
    get = routedGithubHttpGet({
        searchItems: [ghRepo('a/b', 10, 'x')],
        release: releasePayload('v2.0', []),
        releasesList: [
            { tag_name: 'v2.0', published_at: '2026-01-02T00:00:00Z', prerelease: true, draft: false, assets: [apkAsset('a-beta.apk', 1000, 5)] },
            { tag_name: 'v1.0', published_at: '2026-01-01T00:00:00Z', prerelease: false, draft: false, assets: [apkAsset('a.apk', 2000, 9)] },
        ],
    });
    rel = await githubApk.fetchLatestRelease('a', 'b', { httpGet: get });
    assert.equal(rel.tag, 'v1.0', 'stable আগে');
    assert.equal(rel.prerelease, false);
});

// --- T6 / T7: সৎ-না ------------------------------------------------------------

test('T6 — Ghost Lock (রেপো TBD, D4): ভুল APK নয় — রেপো-কার্ড বা ask, কখনো ফাইল নয়', async () => {
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
            ghRepo('JoinChang/ghostlock-oneplus', 511, 'CVE-2026-43499 PoC'),
        ],
        release: releasePayload('v2.1.0', []), // রিলিজে APK নেই
    });
    const r = await githubApk.resolveGithubApk('ghostlock', { httpGet: get });
    assert.ok(r, 'ফলাফল আসে (কার্ড/ask)');
    assert.equal(r.url, null, 'কোনো APK URL নেই — ভুল ফাইল পাঠানো নয়');
    assert.equal(r.kind, 'REPO');
});

test('T10 — ক্যাশ-বিচ্ছিন্নতা (§3.7): GitHub-পথে শুধু github-scope, স্টোর-পথে শুধু store-scope', async () => {
    const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
    const storeSrc = path.join(TMP, 'store.apk');
    const ghSrc = path.join(TMP, 'gh.apk');
    fs.writeFileSync(storeSrc, Buffer.from('store-apk-bytes'));
    fs.writeFileSync(ghSrc, Buffer.from('github-apk-bytes'));
    // শুধু স্টোর-এন্ট্রি থাকলে GitHub-scope খোঁজে কিছু পাবে না।
    await governor.apkCachePut('apk:me.weishu.kernelsu@3.3.1', storeSrc, {
        sha256: sha(Buffer.from('store-apk-bytes')), query: 'kernelsu', packageName: 'me.weishu.kernelsu', version: '3.3.1',
    });
    assert.equal(governor.apkCacheLatestForQuery('kernelsu', { source: 'github' }), null, 'স্টোর-ফাইল GitHub-পথে আসে না');
    assert.ok(governor.apkCacheLatestForQuery('kernelsu', { source: 'store' }), 'স্টোর-পথে স্টোর-ফাইল আসে');
    // GitHub-এন্ট্রি যোগ করার পর দুই scope আলাদা থাকে।
    await governor.apkCachePut('apk:github:tiann/KernelSU@3.3.1', ghSrc, {
        sha256: sha(Buffer.from('github-apk-bytes')), query: 'kernelsu', packageName: '', version: '3.3.1',
    });
    const ghHit = governor.apkCacheLatestForQuery('kernelsu', { source: 'github' });
    assert.equal(ghHit && ghHit.scope, 'apk:github:tiann/KernelSU@3.3.1');
    const storeHit = governor.apkCacheLatestForQuery('kernelsu', { source: 'store' });
    assert.equal(storeHit && storeHit.scope, 'apk:me.weishu.kernelsu@3.3.1');
    // কি-ও সোর্স-নেমস্পেসড (আগের আচরণ — পিন)।
    assert.equal(governor.apkCacheKeyFor({ package: '', fullName: 'tiann/KernelSU', version: '3.3.1' }), 'apk:github:tiann/KernelSU@3.3.1');
    assert.equal(governor.apkCacheKeyFor({ package: 'me.weishu.kernelsu', version: '3.3.1' }), 'apk:me.weishu.kernelsu@3.3.1');
});

// --- কার্ড + URL হেল্পার -------------------------------------------------------

test('কার্ড — buildApkCard: ভার্সন (v ফিরে আসে) + প্রি-রিলিজ; buildSourceCard: clone-ফিল্ড', () => {
    const card = mediaCardBuilder.buildApkCard({
        name: 'KernelSU Next', version: '3.4.2', source: 'GitHub • KernelSU-Next/KernelSU-Next',
        sizeText: '16.7 MB', releaseTag: 'v3.4.2', stars: 5072, prerelease: false,
    });
    assert.ok(card.includes('(v3.4.2)'), 'ট্যাগ v3.4.2 কার্ডে v-সহ: ' + card);
    assert.ok(card.includes('5,072'), 'স্টার আছে (fmtCount: 5,072)');
    assert.ok(!card.includes('প্রি-রিলিজ'), 'stable-এ প্রি-রিলিজ লেবেল নেই');
    const src = mediaCardBuilder.buildSourceCard({
        owner: 'meta', repo: 'flow', fullName: 'meta/flow', sizeText: '21.0 MB',
        defaultBranch: 'main', pageUrl: 'https://github.com/meta/flow',
        deliveryLabel: '🔀 git clone', cloneUrl: 'https://github.com/meta/flow.git',
        commitSha: 'abc1234', sizeEstimated: false,
    });
    assert.ok(src.includes('🔀 git clone'), 'clone লেবেল');
    assert.ok(src.includes('https://github.com/meta/flow.git'), 'clone URL');
    assert.ok(src.includes('abc1234'), 'কমিট SHA');
    assert.ok(!src.includes('আনুমানিক'), 'আসল সাইজে আনুমানিক নয়');
    const srcEst = mediaCardBuilder.buildSourceCard({
        fullName: 'meta/flow', sizeText: '21.0 MB', sizeEstimated: true,
        deliveryLabel: 'direct zip (git clone নয়)',
    });
    assert.ok(srcEst.includes('আনুমানিক'), 'অনুমানে আনুমানিক লেখা');
    assert.ok(srcEst.includes('direct zip (git clone নয়)'), 'fallback লেবেল');
    assert.ok(!srcEst.includes('🔀 git clone'), 'fallback-এ clone লেবেল কখনো নয়');
});

test('gitCloneUrl — clone URL নির্মাতা (§11.11)', () => {
    assert.equal(githubApk.gitCloneUrl('KernelSU-Next', 'KernelSU-Next'), 'https://github.com/KernelSU-Next/KernelSU-Next.git');
    assert.equal(githubApk.gitCloneUrl('meta', 'flow'), 'https://github.com/meta/flow.git');
});

// --- কমান্ড-লেভেল: T5 / T7 / T11 (stubbed axios/sock/apkEngine) --------------

const CHAT = '8801999999999@s.whatsapp.net';
const sent = [];
const engineState = { preflightSize: 52428800 };
function stubApkEngine() {
    return {
        TIER1_MAX_BYTES: 100000000,
        TIER2_MAX_BYTES: 1800000000,
        tierFor(n) {
            const s = Number(n) || 0;
            if (s <= 0) return 'unknown';
            if (s <= 100000000) return 'auto';
            if (s <= 500000000) return 'confirm';
            if (s <= 1800000000) return 'confirm-strong';
            return 'link-only';
        },
        preflightHead: async () => ({
            sizeBytes: engineState.preflightSize,
            contentType: 'application/vnd.android.package-archive',
            finalUrl: 'https://cdn.example/wa.apk',
            acceptRanges: '',
        }),
        downloadApk: async ({ onProgress } = {}) => {
            if (typeof onProgress === 'function') {
                const total = engineState.preflightSize || 52428800;
                onProgress(total, total);
            }
            return {
                diskPath: '/tmp/fake-wa.apk',
                sizeBytes: engineState.preflightSize || 52428800,
                tier: 1,
                contentType: 'application/vnd.android.package-archive',
                cleanupFile: () => {},
            };
        },
        fmtSizeDecimal(n) {
            n = Number(n) || 0;
            if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
            if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
            if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
            return `${n} B`;
        },
        detectObb: () => null,
    };
}
function loadCmd(cmdPath) {
    delete require.cache[cmdPath];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: {} };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngine() };
    return require(cmdPath);
}
function makeSock() {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
    };
}
function fakeMsg(text) {
    return { key: { remoteJid: CHAT, fromMe: false, id: 'm1' }, message: { conversation: text } };
}
const origAxiosGet = axios.get;
function mockAxiosGet(impl) { axios.get = impl; }
function restoreAxios() { axios.get = origAxiosGet; }
function sentDocs() {
    return sent.filter((s) => s.content.document);
}
function sentTexts() {
    return sent.filter((s) => typeof s.content.text === 'string').map((s) => s.content.text);
}

test('T5 — `.apk get kernelsu next` ≡ `.apk git kernelsu next`: একই রেজলভার, একই ফল', async () => {
    const urls = [];
    const apkCmd = loadCmd(APK_PATH);
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('KernelSU-Next/KernelSU-Next', 5072, 'KernelSU Next'),
            ghRepo('rifsxd/KernelSU-Next', 5, 'fork'),
        ],
        release: releasePayload('v3.4.2', [
            apkAsset('KernelSU_Next_v3.4.2-spoofed_33355-release.apk', 16684355, 147460),
            apkAsset('KernelSU_Next_v3.4.2_33355-release.apk', 16682167, 186205),
        ]),
        onUrl: (u) => urls.push(u),
    });
    mockAxiosGet(get);
    const captions = [];
    try {
        for (const cmd of ['.apk get kernelsu next', '.apk git kernelsu next']) {
            sent.length = 0;
            urls.length = 0;
            const args = cmd.slice('.apk '.length);
            await apkCmd(makeSock(), CHAT, fakeMsg(cmd), args);
            assert.ok(!urls.some((u) => u.includes('aptoide') || u.includes('apkpure')), `${cmd} স্টোরে যায় না`);
            assert.ok(urls.some((u) => u.includes('api.github.com')), `${cmd} GitHub-এ কল গেছে`);
            assert.equal(sentDocs().length, 1, `${cmd} document পাঠায়`);
            captions.push(sentDocs()[0].content.caption || '');
        }
    } finally { restoreAxios(); }
    assert.equal(captions[0], captions[1], 'get আর git-এর ক্যাপশন হুবহু এক');
    assert.ok(captions[0].includes('(v3.4.2)'), 'ভার্সন কার্ডে: ' + captions[0]);
    assert.ok(captions[0].includes('KernelSU-Next/KernelSU-Next'), 'রেপো কার্ডে');
    assert.ok(captions[0].includes('GitHub'), 'সোর্স GitHub');
});

test('T7 — `.apk git free fire`: GitHub-এ নেই → সৎ "পাওয়া যায়নি", স্টোরে যায় না', async () => {
    const urls = [];
    const apkCmd = loadCmd(APK_PATH);
    mockAxiosGet(async (url) => {
        urls.push(String(url));
        if (String(url).includes('/search/repositories')) return searchPayload([]);
        throw new Error('unexpected url in mock: ' + url);
    });
    try {
        sent.length = 0;
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk git free fire'), 'git free fire');
    } finally { restoreAxios(); }
    assert.ok(!urls.some((u) => u.includes('aptoide') || u.includes('apkpure') || u.includes('apkpure.com')), 'স্টোরে কল যায় না: ' + urls.join(', '));
    assert.equal(sentDocs().length, 0, 'document যায় না');
    const texts = sentTexts().join('\n');
    assert.ok(texts.includes('GitHub-এ') && texts.includes('পাওয়া যায়নি'), 'সৎ GitHub not-found বার্তা: ' + texts);
    const notFoundLine = sentTexts().find((t) => t.includes('পাওয়া যায়নি')) || '';
    assert.ok(!notFoundLine.includes('git free fire'), 'not-found বার্তায় সাবকমান্ড নেই — শুধু নাম: ' + notFoundLine);
});

test('T11 — ask-পথ: অস্পষ্ট GitHub-কোয়েরিতে top-3; `1` লিখলে GitHub-রেজলভেই ফাইল আসে', async () => {
    // (a) ক্যান্ডিডেটে owner/repo আছে (নইলে সিলেকশন স্টোরে যেত)।
    const get = routedGithubHttpGet({
        searchItems: [
            ghRepo('VideoCutter/video-cutter', 1200, 'Video cutter for Android'),
            ghRepo('VideoCutPro/video-cut-pro', 1100, 'Video cut pro'),
        ],
        release: releasePayload('v1.0', [apkAsset('video-cutter.apk', 5000000, 100)]),
    });
    const resolved = await githubApk.resolveGithubApk('video cut', { httpGet: get });
    assert.ok(resolved && resolved.ambiguous, 'near-tie → ambiguous');
    assert.equal(resolved.candidates.length, 2);
    assert.equal(resolved.candidates[0].owner, 'VideoCutter');
    assert.equal(resolved.candidates[0].repo, 'video-cutter');
    assert.equal(resolved.candidates[0].fullName, 'VideoCutter/video-cutter');
    // (b) নম্বর-উত্তর (deliverApkSelection) → GitHub direct-resolve → document।
    const urls = [];
    const apkCmd = loadCmd(APK_PATH);
    const get2 = routedGithubHttpGet({
        searchItems: [ghRepo('VideoCutter/video-cutter', 1200, 'Video cutter for Android')],
        release: releasePayload('v1.0', [apkAsset('video-cutter.apk', 5000000, 100)]),
        onUrl: (u) => urls.push(u),
    });
    mockAxiosGet(get2);
    try {
        sent.length = 0;
        const ok = await apkCmd.deliverApkSelection(makeSock(), CHAT, fakeMsg('1'), resolved.candidates[0]);
        assert.equal(ok, true, 'সিলেকশনে ফাইল পাঠানো হয়');
    } finally { restoreAxios(); }
    assert.ok(!urls.some((u) => u.includes('aptoide') || u.includes('apkpure')), 'সিলেকশন স্টোরে যায় না: ' + urls.join(', '));
    assert.ok(urls.some((u) => u.includes('api.github.com/repos/VideoCutter/video-cutter')), 'GitHub direct-resolve: ' + urls.join(', '));
    assert.equal(sentDocs().length, 1, 'document পাঠানো হয়েছে');
    assert.ok((sentDocs()[0].content.caption || '').includes('VideoCutter/video-cutter'), 'কার্ডে রেপো');
});
