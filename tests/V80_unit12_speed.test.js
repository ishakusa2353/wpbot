'use strict';
/**
 * v8.0 U12 — Delivery SPEED (tests/V80_unit12_speed.test.js).
 *
 * পিন করে (লাইভ প্রমাণ 2026-12-03 10:15, `.play Banjaara`):
 *  - Samplecut গেট 20s → 8s: ওই রানে Samplecut পুরো 20s (ms=20043)
 *    পুড়িয়ে টাইমআউট হয়েছে, তারপর JioSaavn 1.3s-এ সার্ভ করেছে।
 *  - Tail-এ JioSaavn আগে: একই রানে JioSaavn 13.9 MB মাত্র 1261ms-এ
 *    দিয়েছে, FormatAPI 404 খেয়েছে — গানের পথে JioSaavn-ই প্রথম
 *    চেষ্টা হওয়া উচিত। প্রতিটি প্রোভাইডারের নিজের স্লট অপরিবর্তিত
 *    (JioSaavn 12000, FormatAPI 20000, SoundCloud 40000,
 *    Innertube 20000) — শুধু ক্রম বদলেছে।
 *  - ভিডিও-ক্যাপ পরিবর্তন (65s → 200s) এই ইউনিটে নেই — ব্রিফ
 *    অনুযায়ী ওটা আলাদা সিদ্ধান্ত; video.js ছোঁয়া হয়নি।
 * লাইভ নেটওয়ার্ক নেই — সব প্রোভাইডার স্টাব, Samplecut-এর আসল
 * রানার শুধু U12-3-এ ঝুলন্ত fetch দিয়ে 8s গেটটি আচরণগতভাবে মাপে।
 */
process.env.CI = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// yt-search স্টাব (PLAYFIX1 প্যাটার্ন) — লাইভ নেটওয়ার্ক নয়।
const fakeYts = async () => { throw new Error('yt-search stubbed: no live network in tests'); };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'yt-search') return fakeYts;
    return origLoad.call(this, request, parent, isMain);
};
const playCommand = require('../commands/play');
const mediaResolve = require('../lib/mediaResolve');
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
function succeed(name) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        return { url: AUDIO_URL, title: `${name} track`, provider: name };
    };
}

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
        samplecut: spec.Samplecut === 'ok' ? succeed('Samplecut') : failFast('Samplecut'),
        ytdlp: spec.YtDlp || failFast('YtDlp'),
        formats: spec.FormatAPI || failFast('FormatAPI'),
        jiosaavn: spec.JioSaavn || failFast('JioSaavn'),
        soundcloud: spec.SoundCloud || failFast('SoundCloud'),
        innertube: spec.Innertube || failFast('Innertube'),
    };
}

test.beforeEach(() => {
    playCommand.clearPlayCaches();
    mediaResolve.clearMediaResolveCaches();
});

// ---------------------------------------------------------------------------
// ১. পিন: ক্রম + স্লট + Samplecut গেট
// ---------------------------------------------------------------------------
test('U12-1: Tail ক্রম [JioSaavn, FormatAPI, SoundCloud, Innertube], স্লট নিজেরটাই, Samplecut গেট 8000ms', () => {
    assert.deepEqual(mediaResolve.TAIL_PROVIDER_NAMES, ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube']);
    assert.deepEqual(mediaResolve.TAIL_TIMEOUT_MS, [12000, 20000, 40000, 20000]);
    assert.equal(mediaResolve.SAMPLECUT_TIMEOUT_MS, 8000, 'Samplecut গেট 20s → 8s');
    assert.deepEqual(mediaResolve.WAVE_PROVIDER_NAMES, ['Samplecut', 'YtDlp']);
    assert.equal(mediaResolve.WAVE_TIMEOUT_MS, 30000, 'Wave বাজেট অপরিবর্তিত');
});

// ---------------------------------------------------------------------------
// ২. আচরণ: Tail-এ JioSaavn সবার আগে চেষ্টা হয়
// ---------------------------------------------------------------------------
test('U12-2: গানের Tail — JioSaavn জিতলে FormatAPI চলেই না', async () => {
    const deps = buildDeps({ JioSaavn: succeed('JioSaavn'), FormatAPI: succeed('FormatAPI') });
    const audio = await playCommand.resolveAudioDownload(VIDEO_URL, { title: 'Banjaara', deps });
    assert.equal(audio.provider, 'JioSaavn');
    assert.equal(audio.url, AUDIO_URL);
    assert.equal(calls.JioSaavn, 1);
    assert.equal(calls.FormatAPI || 0, 0, 'JioSaavn আগে জিতেছে, FormatAPI-তে যাওয়া হয়নি');
    assert.equal(calls.Samplecut, 1, 'Wave আগে চেষ্টা হয়েছে');
    assert.equal(calls.YtDlp, 1);
});

// ---------------------------------------------------------------------------
// ৩. আচরণ: Samplecut-এর আসল রানার 8s-এ abort হয় (20s নয়)
// ---------------------------------------------------------------------------
test('U12-3: Samplecut গেট — ঝুলন্ত fetch 8s-এ abort হয়, 20s পোড়ে না', async () => {
    // ঝুলন্ত fetch: abort signal মানলে reject করে, নইলে কখনো ফেরে না।
    // আসল samplecutAudio AbortSignal.timeout(8000) দিয়ে abort করে।
    const hangingFetch = (url, opts) => new Promise((resolve, reject) => {
        const signal = opts?.signal;
        if (signal) {
            if (signal.aborted) return reject(new Error('aborted'));
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }
    });
    const deps = {
        fetchImpl: hangingFetch,
        // deps.samplecut ইচ্ছা করে দেওয়া হয়নি — আসল রানার চলবে।
        ytdlp: failFast('YtDlp'),
        formats: failFast('FormatAPI'),
        jiosaavn: failFast('JioSaavn'),
        soundcloud: failFast('SoundCloud'),
        innertube: failFast('Innertube'),
    };
    const t0 = Date.now();
    await assert.rejects(
        () => playCommand.resolveAudioDownload(VIDEO_URL, { title: 'Banjaara', deps }),
        /6টি/
    );
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 6000, `Samplecut গেট ~8s হওয়া উচিত, মাত্র ${elapsed}ms-এ শেষ`);
    assert.ok(elapsed < 15000, `Samplecut গেট 20s পোড়ালে ${elapsed}ms লাগত — 8s-এ থামা উচিত`);
});
