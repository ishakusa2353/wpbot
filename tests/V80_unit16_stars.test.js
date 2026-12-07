'use strict';
/**
 * v8.0 U16 A1.10 + A1.1 — GitHub card truthfulness + direct repo resolve
 * (lib/media/githubApk.js).
 *
 * Live 2026-12-03 18:21: `.sg flow` — the LOG said best=
 * `0x7c13/Flow-Windows-Agent` (3 stars) while Prime's card said
 * meta/flow (22,325 stars): same size, different repo, and NO log line
 * explained why. Fixes pinned here:
 *  (a) the full ranked top-5 (name, score, stars) is logged on EVERY
 *      search;
 *  (b) a log-scale stars bonus (+min(10, floor(log10(stars+1))));
 *  (c) a squashed-exact repo name match outranks everything, stars
 *      or not — `.sg flow` MUST resolve to meta/flow;
 *  (d) resolveGithubRepoDirect / resolveDirectRepoApk — a parsed URL
 *      never goes through search (A1.1).
 * Fake token only; mocked httpGet; no network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const githubApk = require('../lib/media/githubApk');

const FAKE_TOKEN = 'TEST_TOKEN_123';
const _origToken = process.env.GITHUB_APK_TOKEN;
function setToken(v) {
    if (v === undefined) delete process.env.GITHUB_APK_TOKEN;
    else process.env.GITHUB_APK_TOKEN = v;
}
test.after(() => { setToken(_origToken); });

function ghRepo(fullName, stars, description, branch = 'main') {
    return {
        full_name: fullName,
        stargazers_count: stars,
        description,
        default_branch: branch,
        html_url: `https://github.com/${fullName}`,
        updated_at: '2026-11-01T00:00:00Z',
    };
}
function githubSearchPayload(items) {
    return { status: 200, data: { total_count: items.length, items } };
}
function routedHttpGet(routes) {
    return async (url, opts) => {
        for (const [match, fn] of routes) {
            if (String(url).includes(match)) return fn(url, opts);
        }
        throw new Error('unexpected url in mock: ' + url);
    };
}
function captureConsole() {
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; } };
}

test('V80/U16-A1.10: `.sg flow` → meta/flow (exact name beats 3-star fork AND stars)', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('0x7c13/Flow-Windows-Agent', 3, 'Flow agent for Windows'),
            ghRepo('meta/flow', 22325, 'Flow: A Static Type Checker for JavaScript'),
            ghRepo('some/flow-utils', 900, 'flow utils'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    assert.equal(r.best.fullName, 'meta/flow', `best ${r.best && r.best.fullName} — meta/flow হওয়া উচিত`);
    assert.equal(r.confident, true);
});

test('V80/U16-A1.10: stars bonus — log-scale, capped at 10', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('a/flowx', 22325, 'some tool'),
            ghRepo('b/flowy', 3, 'some tool'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    const byName = {};
    for (const repo of r.repos) byName[repo.fullName] = repo;
    // Both score the same on name ('flowx'/'flowy' vs 'flow': startsWith
    // 85, no desc bonus) — the stars bonus separates them by exactly 4.
    assert.equal(byName['a/flowx'].score - byName['b/flowy'].score, 4, '22,325 stars → +4, 3 stars → +0');
    assert.equal(r.best.fullName, 'a/flowx');
});

test('V80/U16-A1.10: top-5 log line exists on every search (name, score, stars)', async () => {
    setToken(FAKE_TOKEN);
    const cap = captureConsole();
    try {
        const get = routedHttpGet([
            ['api.github.com/search/repositories', async () => githubSearchPayload([
                ghRepo('meta/flow', 22325, 'Flow: A Static Type Checker for JavaScript'),
                ghRepo('0x7c13/Flow-Windows-Agent', 3, 'Flow agent for Windows'),
            ])],
        ]);
        await githubApk.searchGithubRepos('flow', { httpGet: get });
    } finally { cap.restore(); }
    const top5 = cap.lines.find((l) => l.includes('top5='));
    assert.ok(top5, 'top-5 লগ-লাইন নেই: ' + cap.lines.join(' | '));
    assert.ok(top5.includes('meta/flow(100/22325/exact)'), 'top-5-তে meta/flow + score + stars: ' + top5);
    assert.ok(top5.includes('0x7c13/Flow-Windows-Agent'), 'top-5-তে দ্বিতীয় রেপো: ' + top5);
});

test('V80/U16-A1.10: exact-name preference does not rescue a weak name', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('someguy/ghost-runner-game', 5000, 'A ghost game'),
            ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('ghostlock', { httpGet: get });
    assert.equal(r.best.fullName, 'ghostlock/ghost-lock', 'নাম-মিল জেতে, তারকা নয়');
    assert.equal(r.confident, true);
});

test('V80/U16-A1.1: resolveGithubRepoDirect — metadata, no search call', async () => {
    setToken(FAKE_TOKEN);
    const urls = [];
    const get = routedHttpGet([
        ['api.github.com/repos/google/material-design-icons', async (url) => {
            urls.push(String(url));
            return {
                status: 200,
                data: {
                    full_name: 'google/material-design-icons',
                    stargazers_count: 54400,
                    forks_count: 9800,
                    language: 'JavaScript',
                    license: { spdx_id: 'Apache-2.0' },
                    size: 123456,
                    description: 'Material Design icons',
                    default_branch: 'master',
                    html_url: 'https://github.com/google/material-design-icons',
                    updated_at: '2026-12-01T00:00:00Z',
                },
            };
        }],
    ]);
    const r = await githubApk.resolveGithubRepoDirect('google', 'material-design-icons', { httpGet: get });
    assert.ok(!r.error, 'error থাকা যাবে না: ' + JSON.stringify(r));
    assert.equal(r.repo.fullName, 'google/material-design-icons');
    assert.equal(r.repo.defaultBranch, 'master', 'মেটাডেটার default_branch — "main" আন্দাজে নয়');
    assert.equal(r.repo.stars, 54400);
    assert.equal(r.repo.forks, 9800);
    assert.equal(r.repo.license, 'Apache-2.0');
    assert.ok(!urls.some((u) => u.includes('/search/repositories')), 'সার্চে কল যায় না');
});

test('V80/U16-A1.1: resolveGithubRepoDirect — 404 → not-found, 403 → forbidden', async () => {
    setToken(FAKE_TOKEN);
    const get404 = routedHttpGet([
        ['api.github.com/repos/nope/nope', async () => ({ status: 404, data: { message: 'Not Found' } })],
    ]);
    assert.equal((await githubApk.resolveGithubRepoDirect('nope', 'nope', { httpGet: get404 })).error, 'not-found');
    const get403 = routedHttpGet([
        ['api.github.com/repos/nope/nope', async () => ({ status: 403, data: { message: 'Forbidden' } })],
    ]);
    assert.equal((await githubApk.resolveGithubRepoDirect('nope', 'nope', { httpGet: get403 })).error, 'forbidden');
    const getNoToken = async () => { throw new Error('must not be called without token'); };
    setToken(undefined);
    assert.equal((await githubApk.resolveGithubRepoDirect('a', 'b', { httpGet: getNoToken })).missingToken, true);
});

test('V80/U16-A1.1: resolveDirectRepoApk — release asset, else REPO card', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        // NOTE: the specific releases/latest route MUST come first — the
        // bare repo route would also match the releases URL by substring.
        ['api.github.com/repos/ghostlock/ghost-lock/releases/latest', async () => ({
            status: 200,
            data: {
                tag_name: 'v2.1.0',
                assets: [{ name: 'ghost-lock-2.1.0.apk', size: 1234567, browser_download_url: 'https://github.com/ghostlock/ghost-lock/releases/download/v2.1.0/ghost-lock-2.1.0.apk' }],
            },
        })],
        ['api.github.com/repos/ghostlock/ghost-lock', async () => ({
            status: 200,
            data: ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
        })],
    ]);
    const r = await githubApk.resolveDirectRepoApk('ghostlock', 'ghost-lock', { httpGet: get });
    assert.equal(r.source, 'github');
    assert.equal(r.url, 'https://github.com/ghostlock/ghost-lock/releases/download/v2.1.0/ghost-lock-2.1.0.apk');
    assert.equal(r.version, '2.1.0');

    const getNoRelease = routedHttpGet([
        ['api.github.com/repos/ghostlock/ghost-lock/releases/latest', async () => ({ status: 404, data: { message: 'Not Found' } })],
        ['api.github.com/repos/ghostlock/ghost-lock', async () => ({
            status: 200,
            data: ghRepo('ghostlock/ghost-lock', 120, 'Ghost Lock - temp root tool for Android'),
        })],
    ]);
    const card = await githubApk.resolveDirectRepoApk('ghostlock', 'ghost-lock', { httpGet: getNoRelease });
    assert.equal(card.source, 'github');
    assert.equal(card.url, null);
    assert.equal(card.kind, 'REPO');
});

test('V80/U16-A1.1: resolveDirectRepoApk — tagged release, not latest', async () => {
    setToken(FAKE_TOKEN);
    const urls = [];
    const get = routedHttpGet([
        // NOTE: the specific releases/tags route MUST come first — the
        // bare repo route would also match the releases URL by substring.
        ['api.github.com/repos/owner/repo/releases/tags/v1.2.3', async (url) => {
            urls.push(String(url));
            return {
                status: 200,
                data: {
                    tag_name: 'v1.2.3',
                    assets: [{ name: 'app-1.2.3.apk', size: 100, browser_download_url: 'https://example.com/app-1.2.3.apk' }],
                },
            };
        }],
        ['api.github.com/repos/owner/repo', async () => ({
            status: 200, data: ghRepo('owner/repo', 10, 'x'),
        })],
    ]);
    const r = await githubApk.resolveDirectRepoApk('owner', 'repo', { httpGet: get, tag: 'v1.2.3' });
    assert.equal(r.version, '1.2.3');
    assert.equal(r.url, 'https://example.com/app-1.2.3.apk');
    assert.ok(urls.some((u) => u.includes('/releases/tags/v1.2.3')), 'ট্যাগ-রিলিজে কল গেছে');
    assert.ok(!urls.some((u) => u.includes('/releases/latest')), 'latest-এ কল যায়নি');
});
