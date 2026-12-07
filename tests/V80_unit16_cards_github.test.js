// v8.0 U16 A2 — tests/V80_unit16_cards_github.test.js
//
// A2.4/A2.8 — APK cache (engine): SHA-256 during download + the
// shared-flight 3rd onProgress arg.
// A2.8 — rich cards: buildSourceCard, apkCardButtons/sourceCardButtons,
// buildApkCard GitHub fields (a store card is byte-identical to before);
// githubUrl `owner/repo@tag` → kind release; githubApk release fields.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

// Isolate the governor media dir BEFORE requiring the engine.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u16-cards-'));
process.env.MEDIA_TMP_DIR = TMP;

const apkEngine = require('../lib/media/apkEngine');
const cards = require('../lib/ui/mediaCardBuilder');
const githubUrl = require('../lib/media/githubUrl');
const githubApk = require('../lib/media/githubApk');

test.after(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

// --- apkEngine: SHA-256 + shared flight -------------------------------------

test('A2.4 — downloadApk returns the SHA-256 of the downloaded bytes', async () => {
    const FAKE = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(5000, 0x61), Buffer.from('tail-bytes')]);
    const expected = crypto.createHash('sha256').update(FAKE).digest('hex');
    const httpGet = async () => ({ data: Readable.from([FAKE]), headers: { 'content-type': 'application/vnd.android.package-archive' } });
    const origLog = console.log;
    console.log = () => {};
    let r;
    try {
        r = await apkEngine.downloadApk({ url: 'https://cdn.example/sha.apk', fileName: 'sha.apk', sizeBytes: FAKE.length, httpGet });
        assert.equal(r.sha256, expected, 'the returned hash is the SHA-256 of the file');
        assert.equal(r.sha256, crypto.createHash('sha256').update(fs.readFileSync(r.diskPath)).digest('hex'), 'the hash matches the bytes on disk');
        assert.equal(r.sizeBytes, FAKE.length);
    } finally {
        console.log = origLog;
        if (r) r.cleanupFile();
    }
});

test('A2.6 — downloadApk: two callers share one flight; onProgress gets shared=true', async () => {
    // A slow stream (chunks over ~120ms) so the second caller joins
    // before the first finishes.
    const FAKE = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(8000, 0x62)]);
    function slowStream() {
        const chunks = [FAKE.subarray(0, 4000), FAKE.subarray(4000)];
        let i = 0;
        return new Readable({
            read() {
                if (i >= chunks.length) { this.push(null); return; }
                const chunk = chunks[i++];
                setTimeout(() => this.push(chunk), 60);
            },
        });
    }
    const httpGet = async () => ({ data: slowStream(), headers: { 'content-type': 'application/vnd.android.package-archive' } });
    const origLog = console.log;
    console.log = () => {};
    const seen1 = [];
    const seen2 = [];
    try {
        const p1 = apkEngine.downloadApk({
            url: 'https://cdn.example/shared.apk', fileName: 'shared.apk', sizeBytes: FAKE.length, httpGet,
            onProgress: (r, t, shared) => seen1.push(shared),
        });
        await new Promise((r) => setTimeout(r, 20));
        const p2 = apkEngine.downloadApk({
            url: 'https://cdn.example/shared.apk', fileName: 'shared.apk', sizeBytes: FAKE.length, httpGet,
            onProgress: (r, t, shared) => seen2.push(shared),
        });
        const [r1, r2] = await Promise.all([p1, p2]);
        assert.equal(r1.diskPath, r2.diskPath, 'one shared download, one disk file');
        assert.equal(r1.sha256, r2.sha256, 'both callers get the same hash');
        assert.ok(seen1.length >= 1 && seen2.length >= 1, 'both callers got progress callbacks');
        assert.ok(seen1.includes(true), 'the first caller sees shared=true once the second joins');
        assert.ok(seen2.includes(true), 'the second caller sees shared=true');
        r1.cleanupFile();
        r2.cleanupFile();
        assert.equal(fs.existsSync(r1.diskPath), false, 'the shared file is deleted after both clean up');
    } finally {
        console.log = origLog;
    }
});

// --- buildApkCard: store card unchanged, GitHub card rich -------------------

test('A2.8 — buildApkCard: a store APK (no GitHub fields) has no rich lines', () => {
    const card = cards.buildApkCard({
        name: 'Free Fire', version: '1.109.1', packageId: 'com.dts.freefireth',
        developer: 'Garena', sizeText: '1.48 GB', kindText: 'APK',
        rating: '4.3', downloads: '1B+', minSdk: '5.0',
        source: 'Aptoide', uploader: 'Garena',
    });
    assert.match(card, /✦ PRIME APP HUB/);
    assert.ok(!card.includes('VERIFIED APK'), 'G4: no VERIFIED label — an unverified store APK must not claim verified');
    assert.match(card, /▸ অ্যাপ: Free Fire \(v1\.109\.1\)/);
    assert.match(card, /▸ জনপ্রিয়তা: ⭐ 4\.3 • ⬇ 1B\+/);
    assert.ok(!card.includes('★'), 'no GitHub stars on a store card');
    assert.ok(!card.includes('⑂') && !card.includes('🏷') && !card.includes('⚖') && !card.includes('⌨'), 'no GitHub glyphs on a store card');
    assert.ok(!card.includes('বিবরণ') && !card.includes('রিলিজ') && !card.includes('আপডেট'), 'no GitHub lines on a store card');
});

test('A2.8 — buildApkCard: a GitHub APK gets the rich block', () => {
    const card = cards.buildApkCard({
        name: 'KernelSU', version: '1.0.1', developer: 'KernelsuOrg',
        sizeText: '15.2 MB', kindText: 'APK', source: 'GitHub • KernelsuOrg/KernelSU',
        description: 'A kernel-based root solution for Android.',
        stars: 12345, forks: 1234, assetDownloads: 56789,
        license: 'GPL-3.0', language: 'Kotlin',
        releaseTag: 'v1.0.1', releasePublishedAt: '2026-11-20T10:00:00Z',
        updatedAt: '2026-12-01T08:30:00Z', openIssues: 42,
    });
    assert.match(card, /▸ বিবরণ: A kernel-based root solution for Android\./);
    assert.match(card, /▸ জনপ্রিয়তা: ★ 12,345 স্টার • ⑂ 1,234 ফোর্ক • ⤓ 56,789 ডাউনলোড/);
    assert.match(card, /▸ লাইসেন্স: ⚖ GPL-3\.0/);
    assert.match(card, /▸ ভাষা: ⌨ Kotlin/);
    assert.match(card, /▸ রিলিজ: 🏷 v1\.0\.1 • 📅 2026-11-20/);
    assert.match(card, /▸ আপডেট: 🕒 2026-12-01/);
    assert.match(card, /▸ খোলা ইস্যু: ❗ 42/);
});

// --- buildSourceCard ---------------------------------------------------------

test('A2.8 — buildSourceCard: the rich block, every field omitted when absent', () => {
    const card = cards.buildSourceCard({
        fullName: 'KernelsuOrg/KernelSU',
        description: 'A kernel-based root solution for Android.',
        stars: 12345, forks: 1234, license: 'GPL-3.0', language: 'Kotlin',
        releaseTag: 'v1.0.1', releasePublishedAt: '2026-11-20T10:00:00Z',
        updatedAt: '2026-12-01T08:30:00Z', openIssues: 42,
        sizeText: '45.2 MB', defaultBranch: 'main',
        pageUrl: 'https://github.com/KernelsuOrg/KernelSU',
    });
    assert.match(card, /^⌘ KernelsuOrg\/KernelSU/m);
    assert.match(card, /ⓘ A kernel-based root solution for Android\./);
    assert.match(card, /▸ জনপ্রিয়তা: ★ 12,345 স্টার • ⑂ 1,234 ফোর্ক/);
    assert.match(card, /▸ লাইসেন্স: ⚖ GPL-3\.0/);
    assert.match(card, /▸ ভাষা: ⌨ Kotlin/);
    assert.match(card, /▸ রিলিজ: 🏷 v1\.0\.1 • 📅 2026-11-20/);
    assert.match(card, /▸ আপডেট: 🕒 2026-12-01/);
    assert.match(card, /▸ খোলা ইস্যু: ❗ 42/);
    assert.match(card, /▸ সাইজ: ▣ 45\.2 MB/);
    assert.match(card, /▸ ব্রাঞ্চ: main/);
    assert.match(card, /▸ লিংক: https:\/\/github\.com\/KernelsuOrg\/KernelSU/);

    const bare = cards.buildSourceCard({ fullName: 'owner/repo' });
    assert.match(bare, /^⌘ owner\/repo/m);
    assert.ok(!bare.includes('জনপ্রিয়তা') && !bare.includes('রিলিজ') && !bare.includes('লাইসেন্স'), 'absent fields are omitted, never printed empty');
});

// --- card buttons ------------------------------------------------------------

test('A2.8 — apkCardButtons/sourceCardButtons: only when the target exists', () => {
    const full = cards.apkCardButtons({ fullName: 'KernelsuOrg/KernelSU', releaseTag: 'v1.0.1', hasReleaseApk: true });
    assert.equal(full.length, 3, 'all three buttons when everything exists');
    assert.deepEqual(full[0], { text: '⌘ সোর্স কোড', id: '.sgit KernelsuOrg/KernelSU', type: 'quick_reply' });
    assert.deepEqual(full[1], { text: '🏷 রিলিজ নাও', id: '.apk get KernelsuOrg/KernelSU@v1.0.1', type: 'quick_reply' });
    assert.deepEqual(full[2], { text: '📱 লেটেস্ট APK', id: '.apk get KernelsuOrg/KernelSU', type: 'quick_reply' });

    const noApk = cards.apkCardButtons({ fullName: 'a/b', releaseTag: 'v2.0', hasReleaseApk: false });
    assert.equal(noApk.length, 2, 'no latest-APK button when there is no release APK');
    assert.equal(noApk[1].text, '🏷 রিলিজ নাও');

    const noTag = cards.sourceCardButtons({ fullName: 'a/b', hasReleaseApk: true });
    assert.equal(noTag.length, 2, 'no release button when there is no tag');
    assert.equal(noTag[1].text, '📱 লেটেস্ট APK');

    assert.deepEqual(cards.apkCardButtons({ name: 'Free Fire', package: 'com.dts.freefireth' }), [], 'a store APK (no repo) gets no buttons');
    assert.deepEqual(cards.sourceCardButtons({}), [], 'no repo → no buttons');
});

// --- githubUrl: owner/repo@tag ----------------------------------------------

test('A2.8 — parseGithubRef: owner/repo@tag → kind release', () => {
    assert.deepEqual(githubUrl.parseGithubRef('KernelsuOrg/KernelSU@v1.0.1'), { owner: 'KernelsuOrg', repo: 'KernelSU', tag: 'v1.0.1', kind: 'release' });
    assert.deepEqual(githubUrl.parseGithubRef('https://github.com/KernelsuOrg/KernelSU@v1.0.1'), { owner: 'KernelsuOrg', repo: 'KernelSU', tag: 'v1.0.1', kind: 'release' });
    assert.deepEqual(githubUrl.parseGithubRef('owner/repo'), { owner: 'owner', repo: 'repo', kind: 'repo' }, 'a bare repo is unchanged');
    assert.equal(githubUrl.parseGithubRef('owner/repo@'), null, 'an empty tag is not a release');
    assert.equal(githubUrl.parseGithubRef('owner/repo@tag/tree/main'), null, '@tag + sub-path is not a real shape');
    assert.deepEqual(githubUrl.parseGithubRef('owner/repo/tree/main'), { owner: 'owner', repo: 'repo', branch: 'main', kind: 'tree' }, 'tree is unchanged');
});

// --- githubApk: release fields -----------------------------------------------

test('A2.8 — fetchLatestRelease exposes tag date, asset downloads, hasReleaseApk', async () => {
    process.env.GITHUB_APK_TOKEN = 'test-token';
    const httpGet = async () => ({
        status: 200,
        data: {
            tag_name: 'v1.0.1',
            published_at: '2026-11-20T10:00:00Z',
            assets: [{ name: 'app-release.apk', size: 12345, download_count: 56789, browser_download_url: 'https://github.com/x/y/releases/download/v1.0.1/app-release.apk' }],
        },
    });
    const rel = await githubApk.fetchLatestRelease('KernelsuOrg', 'KernelSU', { httpGet });
    assert.equal(rel.tag, 'v1.0.1');
    assert.equal(rel.releasePublishedAt, '2026-11-20T10:00:00Z');
    assert.equal(rel.assetDownloads, 56789);
    assert.equal(rel.hasReleaseApk, true);
    assert.equal(rel.kind, 'APK');

    const noAsset = await githubApk.fetchLatestRelease('a', 'b', {
        httpGet: async () => ({ status: 200, data: { tag_name: 'v2.0', published_at: '2026-01-01T00:00:00Z', assets: [] } }),
    });
    assert.equal(noAsset.hasReleaseApk, false);
    assert.equal(noAsset.assetDownloads, 0);
    assert.equal(noAsset.releasePublishedAt, '2026-01-01T00:00:00Z');
});

test('A2.8 — resolveDirectRepoApk carries description/openIssues/release fields', async () => {
    process.env.GITHUB_APK_TOKEN = 'test-token';
    const httpGet = async (url) => {
        // The release URL contains '/repos/<owner>/<repo>' too — check
        // '/releases/' FIRST, or the repo payload answers both calls.
        if (String(url).includes('/releases/')) {
            return {
                status: 200,
                data: {
                    tag_name: 'v1.0.1', published_at: '2026-11-20T10:00:00Z',
                    assets: [{ name: 'app.apk', size: 15200000, download_count: 56789, browser_download_url: 'https://github.com/KernelsuOrg/KernelSU/releases/download/v1.0.1/app.apk' }],
                },
            };
        }
        return {
            status: 200,
            data: {
                full_name: 'KernelsuOrg/KernelSU', description: 'A kernel-based root solution.',
                stargazers_count: 12345, forks_count: 1234, open_issues_count: 42,
                language: 'Kotlin', license: { spdx_id: 'GPL-3.0' }, size: 45200,
                default_branch: 'main', html_url: 'https://github.com/KernelsuOrg/KernelSU',
                updated_at: '2026-12-01T08:30:00Z',
            },
        };
    };
    const apk = await githubApk.resolveDirectRepoApk('KernelsuOrg', 'KernelSU', { httpGet });
    assert.equal(apk.source, 'github');
    assert.equal(apk.description, 'A kernel-based root solution.');
    assert.equal(apk.openIssues, 42);
    assert.equal(apk.releaseTag, 'v1.0.1');
    assert.equal(apk.releasePublishedAt, '2026-11-20T10:00:00Z');
    assert.equal(apk.assetDownloads, 56789);
    assert.equal(apk.hasReleaseApk, true);
    assert.equal(apk.kind, 'APK');
    assert.ok(apk.url && apk.url.endsWith('app.apk'));
});
