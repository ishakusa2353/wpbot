'use strict';
/**
 * v6.0 Unit 3 — youtubei.js Innertube Tail (tests/V6_unit3_innertube.test.js).
 *
 * পিন করে:
 *  - extractVideoId: watch/youtu.be/shorts/embed/বেয়ার ID → 11-char ID;
 *    আবর্জনা → null।
 *  - pickAudioFormat (pure, mocked streaming_data):
 *      · সরাসরি-URL audio-only থাকলে itag 140 → 251 → 249 → 139
 *        প্রাধান্য, needsRemux false।
 *      · SABR-only (audio-তে URL নেই) + itag 18 থাকলে itag 18,
 *        needsRemux true।
 *      · SABR-only + itag 18 নেই → null।
 *      · 16MB-র বেশি ফরম্যাট বাদ পড়ে; সাইজ-অজানা ফরম্যাট চলে;
 *        ভিডিও-সহ ফরম্যাট কখনো বাছা হয় না।
 *  - Tail wiring (mocked deps): আগের 5 প্রোভাইডার ব্যর্থ হলে
 *    Innertube সার্ভ করে; সব ব্যর্থ হলে বার্তায় '6টি' থাকে;
 *    TAIL তালিকায় Innertube শেষে, স্লট 20000ms।
 * লাইভ নেটওয়ার্ক নেই — Innertube ক্লায়েন্ট কখনো বানানো হয় না
 * (deps.innertube স্টাব); আসল getBasicInfo/itag-18 পথ VM-এ হাতে
 * যাচাই করা (2026-12-02: AAC-only m4a ফাইল পাওয়া গেছে)।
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

const innertube = require('../lib/innertube');

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const AUDIO_URL = 'https://cdn.example.com/audio.mp3';

const calls = {};
function failFast(name) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        throw new Error(`${name} down`);
    };
}
function succeed(name, urlField = 'url') {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        return { [urlField]: AUDIO_URL, title: `${name} track`, provider: name };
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
});

// ---------------------------------------------------------------------------
// ১. extractVideoId
// ---------------------------------------------------------------------------
test('V6/3.15: extractVideoId — সব URL-আকার + বেয়ার ID', () => {
    assert.equal(innertube.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(innertube.extractVideoId('Banjaara'), null);
    assert.equal(innertube.extractVideoId(''), null);
    assert.equal(innertube.extractVideoId(null), null);
    assert.equal(innertube.extractVideoId('https://www.youtube.com/watch?v=short'), null);
});

// ---------------------------------------------------------------------------
// ২. pickAudioFormat
// ---------------------------------------------------------------------------
const FMT = (over) => ({
    itag: 140, mime_type: 'audio/mp4; codecs="mp4a.40.2"',
    has_audio: true, has_video: false,
    url: 'https://rr1---sn.example.com/videoplayback?itag=140',
    content_length: 5000000, ...over,
});

test('V6/3.16: pickAudioFormat — সরাসরি-URL audio: 140 প্রাধান্য', () => {
    const picked = innertube.pickAudioFormat({
        adaptive_formats: [
            FMT({ itag: 251, mime_type: 'audio/webm; codecs="opus"', url: 'https://x/251.webm', content_length: 6000000 }),
            FMT({ itag: 140 }),
            FMT({ itag: 249, mime_type: 'audio/webm; codecs="opus"', url: 'https://x/249.webm', content_length: 2000000 }),
        ],
        formats: [{ itag: 18, url: 'https://x/18.mp4' }],
    });
    assert.equal(picked.itag, 140);
    assert.equal(picked.needsRemux, false);
    assert.equal(picked.mime, 'audio/mp4');
    assert.equal(picked.sizeBytes, 5000000);
});

test('V6/3.17: pickAudioFormat — SABR-only হলে itag 18 + remux', () => {
    const picked = innertube.pickAudioFormat({
        // SABR-only: audio ফরম্যাটে url নেই।
        adaptive_formats: [
            FMT({ itag: 140, url: undefined }),
            FMT({ itag: 251, mime_type: 'audio/webm; codecs="opus"', url: undefined }),
        ],
        formats: [{ itag: 18, url: 'https://x/18.mp4' }],
    });
    assert.equal(picked.itag, 18);
    assert.equal(picked.needsRemux, true);
    assert.equal(picked.url, 'https://x/18.mp4');
});

test('V6/3.18: pickAudioFormat — SABR-only + itag 18 নেই → null', () => {
    assert.equal(innertube.pickAudioFormat({
        adaptive_formats: [FMT({ itag: 140, url: undefined })],
        formats: [{ itag: 22, url: 'https://x/22.mp4' }],
    }), null);
    assert.equal(innertube.pickAudioFormat({ adaptive_formats: [], formats: [] }), null);
    assert.equal(innertube.pickAudioFormat(null), null);
});

test('V6/3.19: pickAudioFormat — 16MB+ বাদ, সাইজ-অজানা চলে, ভিডিও বাদ', () => {
    const picked = innertube.pickAudioFormat({
        adaptive_formats: [
            FMT({ itag: 140, content_length: 17 * 1024 * 1024 }), // 17MB — বাদ
            FMT({ itag: 251, mime_type: 'audio/webm; codecs="opus"', url: 'https://x/251.webm', content_length: undefined }), // সাইজ অজানা — চলে
            FMT({ itag: 136, mime_type: 'video/mp4', has_audio: false, has_video: true, url: 'https://x/136.mp4' }), // ভিডিও — বাদ
        ],
        formats: [],
    });
    assert.equal(picked.itag, 251);
    assert.equal(picked.sizeBytes, null);
});

// ---------------------------------------------------------------------------
// ৩. Tail wiring
// ---------------------------------------------------------------------------
test('V6/3.20: TAIL তালিকায় Innertube শেষে, স্লট 20000ms', () => {
    assert.deepEqual(mediaResolve.TAIL_PROVIDER_NAMES, ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube']);
    assert.deepEqual(mediaResolve.TAIL_TIMEOUT_MS, [12000, 20000, 40000, 20000]);
});

test('V6/3.21: Tail — আগের 5 ব্যর্থ হলে Innertube সার্ভ করে', async () => {
    const deps = buildDeps({ Innertube: succeed('Innertube') });
    const audio = await playCommand.resolveAudioDownload(VIDEO_URL, { deps });
    assert.equal(audio.provider, 'Innertube');
    assert.equal(audio.url, AUDIO_URL);
    assert.equal(calls.Innertube, 1);
    assert.equal(calls.Samplecut, 1);
});

test('V6/3.22: Tail — 6 প্রোভাইডারই ব্যর্থ হলে বার্তায় 6টি', async () => {
    const deps = buildDeps({});
    await assert.rejects(
        () => playCommand.resolveAudioDownload(VIDEO_URL, { deps }),
        /6টি/
    );
});
