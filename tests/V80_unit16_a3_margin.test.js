'use strict';
/**
 * v8.0 U16 A3.5 — GitHub repo picks: the same near-tie margin as
 * pickBest (lib/media/githubApk.js + lib/media/apkMatch.js).
 *
 * A viable second repo (score >= 40) within NEAR_TIE_MARGIN (10) of
 * the best → NOT confident → the caller asks instead of silently
 * downloading the wrong repo. EXCEPT a squashed-exact repo name
 * (A1.10): the name evidence is decisive, so it never asks.
 * Fake token only; mocked httpGet; no network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const githubApk = require('../lib/media/githubApk');

const FAKE_TOKEN = 'ghp_fake_token_for_tests_only';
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

// Score guide (query 'flow'): name 'FlowApp' → startsWith 85;
// desc with 'android'/'apk' → +5; stars bonus = floor(log10(stars+1)).
// 'Slow Flow' → all-tokens rung 75 (no startsWith, no fuzzy).

test('V80/U16-A3.5: github near-tie (94 vs 85, margin 9) → NOT confident', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('alice/FlowApp', 10000, 'android app'),
            ghRepo('bob/FlowTool', 0, 'a tool'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    assert.equal(r.best.fullName, 'alice/FlowApp');
    assert.equal(r.best.score, 94);
    assert.equal(r.alternatives[0].score, 85);
    assert.equal(r.confident, false, 'margin 9 + viable second → ask');
});

test('V80/U16-A3.5: github clear winner (95 vs 85, margin 10) → confident', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('alice/FlowApp', 100000, 'android app'),
            ghRepo('bob/FlowTool', 0, 'a tool'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    assert.equal(r.best.score, 95);
    assert.equal(r.alternatives[0].score, 85);
    assert.equal(r.confident, true, 'margin 10 → confident');
});

test('V80/U16-A3.5: github clear winner vs weak second (94 vs 75, margin 19) → confident', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('alice/FlowApp', 10000, 'android app'),
            ghRepo('carol/Slow Flow', 0, 'a slow thing'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    assert.equal(r.best.score, 94);
    assert.equal(r.alternatives[0].score, 75);
    assert.equal(r.confident, true, 'margin 19 → confident');
});

test('V80/U16-A3.5: github exact-name best stays confident despite a near-tie', async () => {
    setToken(FAKE_TOKEN);
    const get = routedHttpGet([
        ['api.github.com/search/repositories', async () => githubSearchPayload([
            ghRepo('meta/flow', 22325, 'Flow type checker'),
            ghRepo('alice/FlowApp', 10000, 'android app'),
        ])],
    ]);
    const r = await githubApk.searchGithubRepos('flow', { httpGet: get });
    assert.equal(r.best.fullName, 'meta/flow');
    assert.equal(r.best.exactName, true);
    assert.equal(r.best.score, 100);
    assert.equal(r.alternatives[0].score, 94);
    assert.equal(r.confident, true, 'exact name is decisive — never asks over a near-tie');
});
