'use strict';
/**
 * Maya PLAYFIX-1 — .play resolver: parallel wave + sequential tail +
 * honest tried-count error.
 *
 * .play স্থায়ী ফিক্স (2026-12-01): চেইন এখন lib/mediaResolve —
 * wave [Samplecut, YtDlp] 30s → tail [JioSaavn, FormatAPI,
 * SoundCloud], মোট 90s। মৃত wrapper (Knight/Hector/Prexzy/
 * EliteProTech/SaveDock/VidFetch) চেইন থেকে বাদ। Demoted tier খালি —
 * লুপ no-op হিসেবে থাকে।
 *
 * Verifies commands/play.js resolveAudioDownload (exported test hook) with
 * mocked provider deps + mocked probe fetchImpl. NO live network: every
 * provider is replaced via opts.deps, and the probe only ever sees the
 * stub fetchImpl.
 *
 * Runs WITH and WITHOUT node_modules: play.js requires yt-search and
 * lib/api requires axios at load time, so both are satisfied with inert
 * fakes through a temporary Module._load intercept (restored right after
 * the requires). The fakes are never called — every provider used by the
 * resolver is stubbed below.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const Module = require('node:module');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

// --- Load play.js without node_modules: inert fakes for yt-search/axios.
const fakeAxios = {
    create: () => fakeAxios,
    get: async () => { throw new Error('axios stubbed: no live network in tests'); },
    post: async () => { throw new Error('axios stubbed: no live network in tests'); }
};
const fakeYts = async () => { throw new Error('yt-search stubbed: no live network in tests'); };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'yt-search' || request === 'axios') {
        try { return origLoad.call(this, request, parent, isMain); } catch {}
    }
    if (request === 'yt-search') return fakeYts;
    if (request === 'axios') return fakeAxios;
    return origLoad.call(this, request, parent, isMain);
};
const playCommand = require('../commands/play');
Module._load = origLoad;

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const AUDIO_URL = 'https://cdn.example.com/audio.mp3';

const calls = {};
function failFast(name) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        throw new Error(`${name} down`);
    };
}
function succeed(name, urlField = 'url', delayMs = 0) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        return { [urlField]: AUDIO_URL, title: `${name} track`, provider: name };
    };
}
function failAfter(name, delayMs) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        await new Promise((r) => setTimeout(r, delayMs));
        throw new Error(`${name} slow fail`);
    };
}

// Probe stub: every HEAD/GET probe sees a valid 1MB audio/mpeg response.
function probeFetch() {
    return {
        ok: true,
        status: 200,
        headers: {
            get: (h) => {
                const k = String(h).toLowerCase();
                if (k === 'content-type') return 'audio/mpeg';
                if (k === 'content-length') return '1048576';
                return null;
            }
        },
        body: { cancel: async () => {} },
        json: async () => ({})
    };
}

function buildDeps(spec) {
    for (const name of Object.keys(calls)) delete calls[name];
    return {
        fetchImpl: probeFetch,
        samplecut: spec.Samplecut === 'ok'
            ? async () => {
                calls.Samplecut = (calls.Samplecut || 0) + 1;
                return { url: AUDIO_URL, title: 'Samplecut track', provider: 'Samplecut' };
            }
            : failFast('Samplecut'),
        ytdlp: spec.YtDlp || failFast('YtDlp'),
        formats: spec.FormatAPI || failFast('FormatAPI'),
        jiosaavn: spec.JioSaavn || failFast('JioSaavn'),
        soundcloud: spec.SoundCloud || failFast('SoundCloud'),
        innertube: spec.Innertube || failFast('Innertube')
    };
}

test.beforeEach(() => {
    playCommand.clearPlayCaches();
});

test('PLAYFIX-1 (a): wave success on Samplecut returns audio fast', async () => {
    const deps = buildDeps({ Samplecut: 'ok', YtDlp: failAfter('YtDlp', 2000) });
    const t0 = Date.now();
    const audio = await playCommand.resolveAudioDownload(VIDEO_URL, { deps });
    const elapsed = Date.now() - t0;
    assert.equal(audio.provider, 'Samplecut');
    assert.equal(audio.url, AUDIO_URL);
    assert.ok(elapsed < 3000, `wave win must be fast, took ${elapsed}ms`);
    assert.equal(calls.Samplecut, 1);
    assert.equal(calls.YtDlp, 1, 'wave-এ দুই প্রোভাইডারই একসাথে চেষ্টা হয়');
    // FormatAPI is tail now, not wave: a wave win must not reach the tail.
    assert.equal(calls.FormatAPI || 0, 0);
});

test('PLAYFIX-1 (b): all providers fail -> honest error naming the tried count', async () => {
    const deps = buildDeps({});
    const t0 = Date.now();
    await assert.rejects(
        () => playCommand.resolveAudioDownload(VIDEO_URL, { deps }),
        (err) => {
            const m = String(err?.message || '');
            assert.match(m, /6টি সার্ভার চেষ্টা করা হয়েছে/);
            assert.doesNotMatch(m, /সব অডিও সার্ভার/);
            assert.match(m, /আবার চেষ্টা করো/);
            return true;
        }
    );
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 5000, `all-fail must not burn the budget, took ${elapsed}ms`);
    // Every provider was actually tried (the old bug: tail/demoted never ran).
    for (const name of ['Samplecut', 'YtDlp', 'FormatAPI', 'JioSaavn', 'SoundCloud']) {
        assert.equal(calls[name], 1, `${name} must be tried exactly once`);
    }
});

test('PLAYFIX-1 (c): dead/slow wave providers do not starve the tail', async () => {
    const deps = buildDeps({
        Samplecut: failFast('Samplecut'),
        YtDlp: failAfter('YtDlp', 2000),
        FormatAPI: failFast('FormatAPI'),
        JioSaavn: succeed('JioSaavn', 'url')
    });
    const t0 = Date.now();
    const audio = await playCommand.resolveAudioDownload(VIDEO_URL, { deps });
    const elapsed = Date.now() - t0;
    assert.equal(audio.provider, 'JioSaavn');
    assert.ok(elapsed < 10000, `tail must be reached inside the budget, took ${elapsed}ms`);
    for (const name of ['Samplecut', 'YtDlp']) {
        assert.equal(calls[name], 1, `${name} must be tried`);
    }
    // v8.0 U12 — Tail-এ JioSaavn প্রথম: জিতে গেলে FormatAPI-তে যাওয়া হয় না।
    assert.equal(calls.JioSaavn, 1, 'JioSaavn must be tried first in the tail and win');
    assert.equal(calls.FormatAPI || 0, 0, 'JioSaavn wins first, so FormatAPI must not run');
    assert.equal(calls.SoundCloud || 0, 0, 'SoundCloud must not run once the tail wins');
});

test('PLAYFIX-1 (c2): tail fails -> last tail provider still wins', async () => {
    const deps = buildDeps({
        FormatAPI: failFast('FormatAPI'),
        JioSaavn: failFast('JioSaavn'),
        SoundCloud: succeed('SoundCloud', 'url')
    });
    const audio = await playCommand.resolveAudioDownload(VIDEO_URL, { deps });
    assert.equal(audio.provider, 'SoundCloud');
    assert.equal(audio.url, AUDIO_URL);
});

test('PLAYFIX-1 (d): dead wrappers are gone from the chain', async () => {
    const deps = buildDeps({});
    await assert.rejects(() => playCommand.resolveAudioDownload(VIDEO_URL, { deps }));
    for (const dead of ['Knight', 'Hector', 'Prexzy', 'EliteProTech', 'SaveDock', 'VidFetch']) {
        assert.equal(calls[dead] || 0, 0, `মৃত ${dead} চেইনে আর থাকবে না`);
    }
});

test('PLAYFIX-1: phase lists are wave/tail/demoted as designed', async () => {
    // _playfix lists are populated by resolveAudioDownload itself: prime
    // them with one all-fail resolve first (order-independent).
    const deps = buildDeps({});
    await assert.rejects(() => playCommand.resolveAudioDownload(VIDEO_URL, { deps }));
    assert.deepEqual(playCommand._playfix.WAVE_PROVIDER_NAMES, ['Samplecut', 'YtDlp']);
    assert.deepEqual(playCommand._playfix.TAIL_PROVIDER_NAMES, ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube']);
    assert.deepEqual(playCommand._playfix.DEMOTED_PROVIDER_NAMES, []);
});
