// v8.0 MOVIE-LEO UPGRADE — tests/V80_movie_leo_upgrade.test.js
//
// MOVIE-LEO-LIVE-UPGRADE-DESIGN-2026-12-06 §11 (§13.2 লাইভ-প্রমাণ):
// U-M1 কোডেক-লেবেল + GET-গেট + M1-e বাইট-যাচাই; U-M2 ওয়ান-ট্যাপ;
// U-M3 টাইটেল-ক্লিনিং; U-M4 লেজি লোডিং + "আবার ট্যাপ নয়";
// U-M5 হেডার + ক্যাপশন-মেটা; U-M6 R2 ডিরেক্ট-লিংক; U-M7 গার্ড।
// Live Leo সত্য: duration 9692s → ক্যাপশন "2ঘ 41মি" (§13.2 — §10-এর
// 9840s/2ঘ 44মি ভুল); 1080p 2.80 বনাম 2.7 — A6 একটাই ফরম্যাটার।
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const movieCommand = require('../commands/movie');
const movieLink = require('../lib/media/movieLink');
const mediaTimeout = require('../lib/mediaTimeout');
const ffmpeg = require('../lib/media/ffmpeg');
const { ChatQueueEngine } = require('../lib/chatQueue');

const OWNER_CHAT = 'movie-owner@s.whatsapp.net';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mockSock() {
    const calls = [];
    const sock = {
        sendMessage: async (jid, content, opts) => {
            calls.push({ jid, content, opts });
            return { key: { remoteJid: jid, id: `mock-${calls.length}`, fromMe: true } };
        },
    };
    return { sock, calls };
}
function mockMessage(text, id = 'leo-msg-1') {
    return { key: { remoteJid: OWNER_CHAT, id, fromMe: false, participant: 'movie-user@s.whatsapp.net' }, message: { conversation: text } };
}
// HMX1-সাইনড বাটন-টোকেন (টেস্ট-সাইড এনকোডার — decodeHmx1ButtonId-এর উল্টো)।
function hmx1Token(id) {
    const b64 = Buffer.from(JSON.stringify({ id }), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `HMX1.${b64}.sig`;
}
const fakeFfmpegH264 = {
    probeFfmpeg: async () => true,
    probeContainer: async () => ({ format: 'matroska,webm', durationSec: 9692, video: 'h264', audio: 'aac', width: 1280, height: 720 }),
    inspectMedia: async () => ({ video: 'h264', audio: 'aac', height: 720 }),
    remuxFaststart: async (input, output) => { fs.writeFileSync(output, Buffer.alloc(0)); fs.truncateSync(output, fs.statSync(input).size); },
    runFfmpeg: async () => {},
};
const fakeFfmpegHevc = {
    ...fakeFfmpegH264,
    probeContainer: async () => ({ format: 'matroska,webm', durationSec: 9692, video: 'hevc', audio: 'aac', width: 1280, height: 720 }),
};

// ── LEO/M1-a: কোডেক-লেবেল ────────────────────────────────────────────────

test('LEO/M1-a: codecLabelFor — h264 সবুজ, HEVC সতর্ক, অজানা "?"', () => {
    assert.equal(movieLink.codecLabelFor('h264'), '✅ H.264');
    assert.equal(movieLink.codecLabelFor('H264'), '✅ H.264');
    assert.equal(movieLink.codecLabelFor('hevc'), '⚠️ HEVC');
    assert.equal(movieLink.codecLabelFor('av1'), '⚠️ AV1');
    assert.equal(movieLink.codecLabelFor(''), '?');
    assert.equal(movieLink.codecLabelFor(null), '?');
});

test('LEO/M1-a: কোয়ালিটি-কার্ডে কোডেক-লেবেল (বাটন + বডি-সারি + ডেলিভারি)', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        VIDEO_STREAM_MAX_BYTES: 1000 * 1000 * 1000,
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [
                { quality: '1080p', sizeLabel: '2.80 GB', sizeBytes: 2800000000, filePath: '/file/x' },
                { quality: '720p', sizeLabel: '1.5 GB', sizeBytes: 1500000000, filePath: '/file/x' },
                { quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, filePath: '/file/x' },
            ],
            languageBn: 'হিন্দি', imdb: '7.2',
        }),
        probeQualities: async () => new Map([
            ['1080p', { codec: 'hevc', label: '⚠️ HEVC' }],
            ['720p', { codec: 'h264', label: '✅ H.264' }],
            ['480p', { codec: 'h264', label: '✅ H.264' }],
        ]),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie pick leo-2023'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1, 'একটি কোয়ালিটি কার্ড');
    const card = cardCalls[0];
    assert.equal(card.headerTitle, '🎬 MOVIELINKBD • কোয়ালিটি');
    assert.equal(card.headerSubtitle, '✦ কোয়ালিটি বেছে নাও');
    assert.ok(card.body.startsWith('🎬 *MOVIELINKBD • কোয়ালিটি*'), 'বডির শুরুতে বাংলা হেডার-লাইন (M5-a)');
    assert.ok(card.body.includes('1080p • ≈2.80 GB • ⚠️ HEVC • 🔗 লিংক only'), `1080p সারি: ${card.body}`);
    assert.ok(card.body.includes('720p • ≈1.50 GB • ✅ H.264 • 📄 ডকুমেন্ট'), `720p সারি: ${card.body}`);
    assert.ok(card.body.includes('480p • ≈349.0 MB • ✅ H.264 • 🎬 ভিডিও'), `480p সারি: ${card.body}`);
    assert.ok(card.body.includes('`.movie get leo-2023 1080p`'), 'হিন্ট প্রথম কোয়ালিটি (1080p) — 480p হার্ডকোড নয় (M5-c)');
    const btn1080 = card.buttons.find((b) => b.id === '.movie get leo-2023 1080p');
    assert.ok(btn1080 && btn1080.text.includes('⚠️ HEVC'), `1080p বাটনে HEVC লেবেল: ${btn1080?.text}`);
    const btn480 = card.buttons.find((b) => b.id === '.movie get leo-2023 480p');
    assert.ok(btn480 && btn480.text.includes('✅ H.264'), `480p বাটনে H.264 লেবেল: ${btn480?.text}`);
});

test('LEO/M1-a: deliveryLabelFor — থ্রেশহোল্ড (1 GB ভিডিও / 1.8 GB ডকুমেন্ট)', () => {
    assert.equal(movieCommand.deliveryLabelFor(349000000, 1000000000), '🎬 ভিডিও');
    assert.equal(movieCommand.deliveryLabelFor(999999999, 1000000000), '🎬 ভিডিও');
    assert.equal(movieCommand.deliveryLabelFor(1000000000, 1000000000), '📄 ডকুমেন্ট');
    assert.equal(movieCommand.deliveryLabelFor(1800000000, 1000000000), '📄 ডকুমেন্ট');
    assert.equal(movieCommand.deliveryLabelFor(1800000001, 1000000000), '🔗 লিংক only');
    assert.equal(movieCommand.deliveryLabelFor(0, 1000000000), '', 'সাইজ অজানা হলে লেবেল নয় (অনুমান নয়)');
});

// ── LEO/M1-b + M2: GET-গেট + ওয়ান-ট্যাপ ──────────────────────────────────

function m1bStubs({ gateCodec, downloadCalled, qualitiesCalls }) {
    return {
        VIDEO_STREAM_MAX_BYTES: 1000 * 1000 * 1000,
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: (n) => (n > 1800000000 ? 'link-only' : 'ok'),
        fmtSizeDecimal: (n) => `${n} B`,
        resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
            if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
            return {
                title: 'Leo (2023)', quality: '720p', sizeLabel: '1.5 GB', sizeBytes: 1500000000,
                fileName: 'Leo.2023.720p.mkv', mirror: 'r2',
                directUrl: 'https://example.com/r2/leo720.mp4', r2Url: 'https://example.com/r2/leo720.mp4',
            };
        },
        probeCodecForUrl: async () => ({ codec: gateCodec, cached: false }),
        getMovieQualities: async () => {
            qualitiesCalls.count++;
            return {
                title: 'Leo (2023)',
                qualities: [
                    { quality: '1080p', sizeLabel: '2.80 GB', sizeBytes: 2800000000, filePath: '/file/x' },
                    { quality: '720p', sizeLabel: '1.5 GB', sizeBytes: 1500000000, filePath: '/file/x' },
                    { quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, filePath: '/file/x' },
                ],
            };
        },
        probeQualities: async () => new Map([
            ['1080p', { codec: 'hevc', label: '⚠️ HEVC' }],
            ['720p', { codec: 'hevc', label: '⚠️ HEVC' }],
            ['480p', { codec: 'h264', label: '✅ H.264' }],
        ]),
        downloadMovieFile: async () => { downloadCalled.count++; throw new Error('M1-b: গেটের পর ডাউনলোড হওয়ার কথা নয়'); },
        verifyCachedUrl: async () => true,
    };
}

test('LEO/M1-b+M2-a: HEVC ট্যাপে ডাউনলোডের আগেই রিফিউজ + ▶️ 480p (H.264) নাও', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const downloadCalled = { count: 0 };
    const qualitiesCalls = { count: 0 };
    const stubLink = m1bStubs({ gateCodec: 'hevc', downloadCalled, qualitiesCalls });
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(downloadCalled.count, 0, 'M1-b: HEVC-তে ডাউনলোড শুরুই হয়নি (1.57 GB খরচ নয়)');
    assert.equal(cardCalls.length, 1, 'একটি রিফিউজ-কার্ড');
    const card = cardCalls[0];
    assert.ok(card.body.includes('⚠️ HEVC'), `রিফিউজ-কার্ডে HEVC লেবেল: ${card.body}`);
    assert.ok(card.body.includes('সরাসরি চালানো যাবে না'), `রিফিউজ-কারণ: ${card.body}`);
    assert.equal(card.buttons.length, 1, 'একটাই ওয়ান-ট্যাপ বাটন');
    assert.equal(card.buttons[0].text, '▶️ 480p (H.264) নাও');
    assert.equal(card.buttons[0].id, '.movie get leo-2023 480p fb');
    assert.equal(card.buttons[0].type, 'quick_reply');
    assert.equal(qualitiesCalls.count, 1, 'ফলব্যাক খুঁজতে কোয়ালিটি-তালিকা একবার আনা হয়েছে');
});

test('LEO/M2-c: fb ফলব্যাকে আবার HEVC — লুপ-গার্ড (বাটন নয়, আর ফলব্যাক নয়)', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const downloadCalled = { count: 0 };
    const qualitiesCalls = { count: 0 };
    const stubLink = m1bStubs({ gateCodec: 'hevc', downloadCalled, qualitiesCalls });
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 349000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 480p fb'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(downloadCalled.count, 0, 'fb ফ্লোতেও ডাউনলোড নয়');
    assert.equal(cardCalls.length, 1);
    assert.equal(cardCalls[0].buttons.length, 0, 'লুপ-গার্ড: দ্বিতীয় ফলব্যাক-বাটন নেই (একবারই)');
    assert.ok(cardCalls[0].body.includes('আর ফলব্যাক নয়'), `লুপ-গার্ড লাইন: ${cardCalls[0].body}`);
    assert.equal(qualitiesCalls.count, 0, 'fb ফ্লোতে ফলব্যাক-খোঁজ আবার চলে না');
});

test('LEO/M1-b: গেট fail-open — প্রোব অজানা (codec "") হলে ডাউনলোড চলবে', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const downloadCalled = { count: 0 };
    const qualitiesCalls = { count: 0 };
    const stubLink = m1bStubs({ gateCodec: '', downloadCalled, qualitiesCalls });
    stubLink.downloadMovieFile = async (_url, { fileName, onProgress } = {}) => {
        downloadCalled.count++;
        const p = path.join(os.tmpdir(), `leo-m1b-${Date.now()}.mkv`);
        fs.writeFileSync(p, Buffer.alloc(1024, 0x11));
        if (typeof onProgress === 'function') onProgress(1024, 1024);
        return { diskPath: p, sizeBytes: 1024, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
    }
    assert.equal(downloadCalled.count, 1, 'প্রোব অজানা হলে গেট খোলা — F1 ডিস্ক-গেটই শেষ রক্ষা');
    assert.equal(cardCalls.length, 0, 'রিফিউজ-কার্ড নেই');
});

// ── LEO/M1-c: F1-গেটেও একই রিফিউজ ─────────────────────────────────────────

test('LEO/M1-c: গেট পেরিয়ে F1-এ HEVC ধরা পড়লেও ডকুমেন্ট নয় — একই ওয়ান-ট্যাপ', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leo-m1c-'));
    const stubLink = m1bStubs({ gateCodec: 'h264', downloadCalled: { count: 0 }, qualitiesCalls: { count: 0 } });
    stubLink.downloadMovieFile = async (_url, { fileName, onProgress } = {}) => {
        const p = path.join(dir, fileName);
        fs.writeFileSync(p, Buffer.alloc(1024, 0x11));
        if (typeof onProgress === 'function') onProgress(1024, 1024);
        return { diskPath: p, sizeBytes: 1024, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegHevc, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(cardCalls.length, 1, 'F1-রিফিউজ কার্ড');
    assert.ok(cardCalls[0].body.includes('⚠️ HEVC'), `F1-রিফিউজে HEVC লেবেল: ${cardCalls[0].body}`);
    assert.equal(cardCalls[0].buttons.length, 1);
    assert.equal(cardCalls[0].buttons[0].text, '▶️ 480p (H.264) নাও');
    assert.equal(cardCalls[0].buttons[0].id, '.movie get leo-2023 480p fb');
});

// ── LEO/M3: টাইটেল-ক্লিনিং (ডিসপ্লে-স্তর শুধু) ─────────────────────────────

test('LEO/M3-a: cleanDisplayTitle — ডিনাইলিস্ট-ফ্র্যাগমেন্ট + সাল-ডিডুপের ভিত্তি', () => {
    assert.equal(
        movieLink.cleanDisplayTitle('Good Luck to You Leo Grande(2022)  Alert হারবাল এডস যুক্ত '),
        'Good Luck to You Leo Grande (2022)'
    );
    assert.equal(movieLink.cleanDisplayTitle('Leo (2023) হারবাল এডস'), 'Leo (2023)');
    assert.equal(movieLink.cleanDisplayTitle('Leo (2023)'), 'Leo (2023)', 'সাল থাকলে আর জোড়া হয় না');
});

test('LEO/M3-b: cleanDisplayTitle — whitespace-normalize + ব্র্যাকেট-স্পেস', () => {
    assert.equal(movieLink.cleanDisplayTitle('  Leo    (2023)  '), 'Leo (2023)');
    assert.equal(movieLink.cleanDisplayTitle('Leo [Hindi Original ] (2023)'), 'Leo [Hindi Original] (2023)');
    assert.equal(movieLink.cleanDisplayTitle('Grande(2022)'), 'Grande (2022)');
    assert.equal(movieLink.cleanDisplayTitle(''), '');
});

test('LEO/M3-c: displayTitleHasYear — সাল-ডিডুপের গার্ড', () => {
    assert.equal(movieLink.displayTitleHasYear('Leo (2023)'), true);
    assert.equal(movieLink.displayTitleHasYear('Leo ( 2023 )'), true);
    assert.equal(movieLink.displayTitleHasYear('Leo'), false);
    assert.equal(movieLink.displayTitleHasYear('Leo 2023'), false);
});

test('LEO/M3-d: ডিসপ্লে-শুধু — কার্ডে পরিষ্কার টাইটেল, slug/id অপরিবর্তিত', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [{ title: 'Leo (2023)  Alert হারবাল এডস যুক্ত ', slug: 'leo-2023', type: 'movie', year: 2023 }],
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [{ quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, filePath: '/file/x' }],
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie leo'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    const card = cardCalls[0];
    assert.ok(!card.body.includes('হারবাল'), `বডিতে ফ্র্যাগমেন্ট থাকবে না: ${card.body}`);
    assert.ok(!card.body.includes('(2023) (2023)'), `সাল-ডিডুপ: ${card.body}`);
    assert.ok(card.body.includes('Leo (2023)'), `পরিষ্কার টাইটেল: ${card.body}`);
    const select = card.buttons.find((b) => b.type === 'single_select');
    assert.ok(select, 'single_select ড্রয়ার আছে');
    assert.equal(select.sections[0].rows[0].id, '.movie pick leo-2023', 'slug অপরিবর্তিত');
    assert.ok(!select.sections[0].rows[0].title.includes('হারবাল'), 'ড্রয়ার-রোতেও পরিষ্কার টাইটেল');
});

// ── LEO/M4-a: লেজি লোডিং ─────────────────────────────────────────────────

test('LEO/M4-a: LOADING_DELAY_MS=2500 — দ্রুত কাজে লোডিং মেসেজই আসে না', async () => {
    assert.equal(movieCommand.LOADING_DELAY_MS, 2500);
    const { sock, calls } = mockSock();
    movieCommand.__setTestDeps({ loadingDelayMs: 2500 });
    try {
        const handle = movieCommand.showLoading(sock, OWNER_CHAT, mockMessage('.movie leo'), '🔍 খুঁজছি…');
        await sleep(50);
        assert.equal(calls.length, 0, '2.5s-এর মধ্যে কিছু পাঠানো হয়নি');
        await movieCommand.hideLoading(sock, OWNER_CHAT, handle);
        await sleep(50);
        assert.equal(calls.length, 0, 'hide-এর পরেও কিছু পাঠানো হয়নি — টাইমার বাতিল');
    } finally {
        movieCommand.__setTestDeps({});
    }
});

test('LEO/M4-a: ডিলে পেরোলে লোডিং আসে, hide-এ ডিলিট হয়', async () => {
    const { sock, calls } = mockSock();
    movieCommand.__setTestDeps({ loadingDelayMs: 10 });
    try {
        const handle = movieCommand.showLoading(sock, OWNER_CHAT, mockMessage('.movie leo'), '🔍 খুঁজছি…');
        await sleep(40);
        assert.equal(calls.length, 1, 'ডিলে পেরোলে একটাই লোডিং মেসেজ');
        assert.ok(calls[0].content.text.includes('খুঁজছি'));
        await movieCommand.hideLoading(sock, OWNER_CHAT, handle);
        assert.equal(calls.length, 2, 'hide-এ ডিলিট-মেসেজ');
        assert.ok(calls[1].content.delete, 'দ্বিতীয় কল ডিলিট');
        assert.equal(calls[1].content.delete.id, 'mock-1');
    } finally {
        movieCommand.__setTestDeps({});
    }
});

// ── LEO/M4-d + M7-c: প্রগ্রেস-টেক্সট (pure) ───────────────────────────────

test('LEO/M4-d: ডাউনলোড-লাইনে সাইজ + মোটামুটি সময় + "আবার ট্যাপ নয়"', () => {
    const text = movieCommand.buildMovieProgressText({ title: 'Leo', quality: '720p', stage: 'download', total: 1500000000 });
    assert.ok(text.includes('আবার ট্যাপ করতে হবে না'), `M4-d লাইন: ${text}`);
    // ~10 MB/s-এ 1.5 GB = 150s ≈ ৩ মিনিট (বাংলা সংখ্যা) — মিনিট, সেকেন্ড নয়।
    assert.ok(text.includes('৩ মিনিট'), `1.5 GB ≈ ৩ মিনিট: ${text}`);
    assert.ok(text.includes('1.50 GB'), `সাইজ: ${text}`);
    const noTotal = movieCommand.buildMovieProgressText({ title: 'Leo', quality: '720p', stage: 'download', total: 0 });
    assert.ok(!noTotal.includes('আবার ট্যাপ করতে হবে না'), 'total অজানা হলে লাইন নেই (অনুমান নয়)');
    const otherStage = movieCommand.buildMovieProgressText({ title: 'Leo', quality: '720p', stage: 'page', total: 1500000000 });
    assert.ok(!otherStage.includes('আবার ট্যাপ করতে হবে না'), 'ডাউনলোড-ধাপ ছাড়া লাইন নেই');
});

test('LEO/M7-c: guardNote লাইনে কিউ-গার্ডের সৎ জানানো', () => {
    const withNote = movieCommand.buildMovieProgressText({ title: 'Leo', quality: '720p', stage: 'download', total: 1500000000, guardNote: true });
    assert.ok(withNote.includes('কিউ-গার্ড ছেড়ে দিয়েছে, ফাইল আসছে'), `গার্ড-নোট: ${withNote}`);
    const withoutNote = movieCommand.buildMovieProgressText({ title: 'Leo', quality: '720p', stage: 'download', total: 1500000000 });
    assert.ok(!withoutNote.includes('কিউ-গার্ড'), 'guardNote না থাকলে লাইন নেই');
});

// ── LEO/M5: হেডার + ক্যাপশন-মেটা ──────────────────────────────────────────

test('LEO/M5-a: সার্চ-কার্ডের হেডার বাংলায় একরকম', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [{ title: 'Leo (2023)', slug: 'leo-2023', type: 'movie', year: 2023 }],
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [{ quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, filePath: '/file/x' }],
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie leo'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls[0].headerTitle, '🎬 MOVIELINKBD • সার্চ');
    assert.equal(cardCalls[0].headerSubtitle, '✦ মুভি বেছে নাও');
    assert.ok(cardCalls[0].body.startsWith('🎬 *MOVIELINKBD • সার্চ*'), 'বডি-হেডারও একই');
});

test('LEO/M5-b: formatProbeMeta + formatDurationBn — Leo 9692s → 2ঘ 41মি', () => {
    assert.equal(movieCommand.formatDurationBn(9692), '2ঘ 41মি');
    assert.equal(movieCommand.formatDurationBn(9840), '2ঘ 44মি', '§10-এর 9840s প্লেসহোল্ডার ভুল ছিল — আসল Leo 9692s');
    assert.equal(movieCommand.formatDurationBn(125), '2মি 5সে');
    assert.equal(movieCommand.formatDurationBn(45), '45সে');
    assert.equal(movieCommand.formatProbeMeta({ durationSec: 9692, width: 1280, height: 720 }), '▸ সময়: 2ঘ 41মি • রেজোলিউশন: 1280×720');
    assert.equal(movieCommand.formatProbeMeta({ durationSec: 9692, width: 0, height: 0 }), '▸ সময়: 2ঘ 41মি');
    assert.equal(movieCommand.formatProbeMeta({}), '', 'অজানা হলে লাইন নেই (অনুমান নয়)');
    assert.equal(movieCommand.formatProbeMeta(null), '');
});

// ── LEO/M6: R2 ডিরেক্ট-লিংক ───────────────────────────────────────────────

function m6Stubs({ verifyLive, mirror }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leo-m6-'));
    return {
        dir,
        stubLink: {
            VIDEO_STREAM_MAX_BYTES: 1000 * 1000 * 1000,
            VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
            tierFor: (n) => (n > 1800000000 ? 'link-only' : 'ok'),
            fmtSizeDecimal: (n) => `${n} B`,
            resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
                if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
                return {
                    title: 'Leo (2023) Alert হারবাল এডস যুক্ত', quality: '720p', sizeLabel: '1.5 GB',
                    sizeBytes: 1500000000, fileName: 'Leo.2023.720p.mkv', mirror,
                    directUrl: 'https://example.com/r2/leo720.mp4', r2Url: 'https://example.com/r2/leo720.mp4',
                };
            },
            probeCodecForUrl: async () => ({ codec: 'h264', cached: false }),
            downloadMovieFile: async (_url, { fileName, onProgress } = {}) => {
                const p = path.join(dir, fileName);
                fs.writeFileSync(p, Buffer.alloc(0));
                fs.truncateSync(p, 1500000000); // sparse — ডিস্কে প্রায় জায়গা নেয় না
                if (typeof onProgress === 'function') onProgress(1024, 1500000000);
                return { diskPath: p, sizeBytes: 1500000000, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
            },
            verifyCachedUrl: async () => verifyLive,
        },
    };
}

test('LEO/M6-a+M5-c: ডকুমেন্ট-ডেলিভারির পর R2 সরাসরি-দেখার কার্ড + ক্যাপশনে প্রোব-মেটা', async () => {
    const { sock, calls } = mockSock();
    const cardCalls = [];
    const { dir, stubLink } = m6Stubs({ verifyLive: true, mirror: 'r2' });
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    // ক্যাপশন (ডকুমেন্ট-মেসেজ): পরিষ্কার টাইটেল + প্রোব-মেটা।
    const docCall = calls.find((c) => c.content && c.content.document);
    assert.ok(docCall, 'ডকুমেন্ট পাঠানো হয়েছে (1.5 GB ≥ 1 GB)');
    const caption = String(docCall.content.caption || '');
    assert.ok(caption.includes('🎬 *Leo (2023)*'), `ক্যাপশনে পরিষ্কার টাইটেল: ${caption}`);
    assert.ok(!caption.includes('হারবাল'), 'ক্যাপশনে ফ্র্যাগমেন্ট নেই');
    assert.ok(caption.includes('▸ সময়: 2ঘ 41মি • রেজোলিউশন: 1280×720'), `ক্যাপশনে প্রোব-মেটা (M5-b): ${caption}`);
    // M6 কার্ড: cta_url বাটন।
    assert.equal(cardCalls.length, 1, 'একটাই M6 কার্ড');
    const card = cardCalls[0];
    assert.equal(card.headerTitle, '🎬 MOVIELINKBD • ডেলিভারি');
    const cta = card.buttons.find((b) => b.type === 'cta_url');
    assert.ok(cta, 'cta_url বাটন আছে');
    assert.equal(cta.text, '🔗 ব্রাউজারে সরাসরি দেখো');
    assert.equal(cta.url, 'https://example.com/r2/leo720.mp4');
});

test('LEO/M6-b: verifyCachedUrl লাইভ না হলে R2-কার্ড নেই (নীরব)', async () => {
    const { sock, calls } = mockSock();
    const cardCalls = [];
    const { dir, stubLink } = m6Stubs({ verifyLive: false, mirror: 'r2' });
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(cardCalls.length, 0, 'লিংক লাইভ না হলে কার্ড নেই');
    // ডকুমেন্ট তবু গেছে — শুধু R2-কার্ড নেই।
    const docCall = calls.find((c) => c.content && c.content.document);
    assert.ok(docCall, 'ডকুমেন্ট পাঠানো হয়েছে (শুধু কার্ড নেই)');
});

test('LEO/M6-c: r2 ছাড়া মিররে (mp4) R2-কার্ড নেই', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const { dir, stubLink } = m6Stubs({ verifyLive: true, mirror: 'mp4' });
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 1500000000, acceptRanges: true, contentType: 'video/mp4' }) };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 720p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(cardCalls.length, 0, 'mp4 মিররে R2-কার্ড নেই');
});

// ── LEO/M7-a: 600s টায়ার — সব পথ ─────────────────────────────────────────

test('LEO/M7-a: mediaTimeoutForCommand — movie 600s, video 300s, play 200s', () => {
    assert.equal(mediaTimeout.mediaTimeoutForCommand('movie'), 600000);
    assert.equal(mediaTimeout.mediaTimeoutForCommand('video'), 300000);
    assert.equal(mediaTimeout.mediaTimeoutForCommand('play'), 200000);
    assert.equal(mediaTimeout.mediaTimeoutForCommand('help'), undefined);
});

test('LEO/M7-a: টেক্সট-কমান্ড `.movie leo` → 600s', () => {
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.movie leo' } }), 600000);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.movie get leo-2023 720p' } }), 600000);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.help' } }), undefined);
});

test('LEO/M7-a: drawer/quick-reply-এর plain dot-command id → 600s (live 65s-এর কারণ)', () => {
    // buttonsResponseMessage (drawer `.movie pick …`)
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { buttonsResponseMessage: { selectedButtonId: '.movie pick leo-2023' } } }), 600000);
    // listResponseMessage (single_select row `.movie get …`)
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: '.movie get leo-2023 720p' } } } }), 600000);
    // templateButtonReplyMessage (`.movie get … fb`)
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { templateButtonReplyMessage: { selectedId: '.movie get leo-2023 480p fb' } } }), 600000);
    // মিডিয়া নয় এমন dot-command id → undefined (over-broad নয়)
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { buttonsResponseMessage: { selectedButtonId: '.help' } } }), undefined);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { buttonsResponseMessage: { selectedButtonId: 'menu_1' } } }), undefined);
});

test('LEO/M7-a: HMX1-সাইনড ট্যাপ (ডিকোড) → 600s', () => {
    const token = hmx1Token('.movie pick leo-2023');
    assert.equal(mediaTimeout.decodeHmx1ButtonId(token), '.movie pick leo-2023');
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { buttonsResponseMessage: { selectedButtonId: token } } }), 600000);
    const paramsJson = JSON.stringify({ id: token });
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson } } } }), 600000);
    assert.equal(mediaTimeout.decodeHmx1ButtonId('not-a-token'), null);
});

test('LEO/M7-a: bare-number রিপ্লাই (quoted) → 600s; quote ছাড়া → undefined', () => {
    const quoted = { message: { extendedTextMessage: { text: '2', contextInfo: { quotedMessage: { conversation: 'x' } } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(quoted), 600000);
    const noQuote = { message: { extendedTextMessage: { text: '2' } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(noQuote), undefined);
    const notNumber = { message: { extendedTextMessage: { text: 'hi', contextInfo: { quotedMessage: { conversation: 'x' } } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(notNumber), undefined);
});

// ── LEO/M7-b: lease-identity ───────────────────────────────────────────────

test('LEO/M7-b: installJobLease — live lease থাকলে overwrite নয়, adopted-টাই ফেরে', () => {
    const chatId = 'm7b-test@s.whatsapp.net';
    const l1 = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    const l2 = mediaTimeout.createHeartbeatLease({ budgetMs: 60000 });
    try {
        assert.equal(mediaTimeout.installJobLease(chatId, l1), l1);
        assert.equal(mediaTimeout.installJobLease(chatId, l2), l1, 'দ্বিতীয় install-এ পুরনো live lease-ই ফেরে');
        assert.equal(mediaTimeout.jobLease(chatId), l1, 'রেজিস্ট্রিতে এখনো l1');
        l1.abort('test-done');
        assert.equal(mediaTimeout.installJobLease(chatId, l2), l2, 'aborted lease আর বাধা নয় — নতুনটা বসে');
        assert.equal(mediaTimeout.jobLease(chatId), l2);
    } finally {
        try { l1.cancel('cleanup'); } catch {}
        try { l2.cancel('cleanup'); } catch {}
    }
    assert.equal(mediaTimeout.installJobLease('', l1), null, 'chatId ছাড়া null');
    assert.equal(mediaTimeout.installJobLease(chatId, null), null, 'lease ছাড়া null');
});

// ── LEO/M7-c: guard-fire observation ───────────────────────────────────────

test('LEO/M7-c: noteGuardFire/takeGuardFire — একবারই (one-shot)', () => {
    const chatId = 'm7c-test@s.whatsapp.net';
    assert.equal(mediaTimeout.takeGuardFire(chatId), false, 'নোট ছাড়া false');
    assert.equal(mediaTimeout.noteGuardFire(chatId), true);
    assert.equal(mediaTimeout.takeGuardFire(chatId), true, 'প্রথম take-এ true');
    assert.equal(mediaTimeout.takeGuardFire(chatId), false, 'দ্বিতীয় take-এ false — নোট মুছে গেছে');
    assert.equal(mediaTimeout.noteGuardFire(''), false);
    assert.equal(mediaTimeout.takeGuardFire(''), false);
});

test('LEO/M7-c: get-ফ্লোতে গার্ড ফায়ার করলে প্রগ্রেস-এডিটে গার্ড-লাইন', async () => {
    const { sock, calls } = mockSock();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leo-m7c-'));
    const stubLink = {
        VIDEO_STREAM_MAX_BYTES: 1000 * 1000 * 1000,
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: (n) => (n > 1800000000 ? 'link-only' : 'ok'),
        fmtSizeDecimal: (n) => `${n} B`,
        resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
            if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
            return {
                title: 'Leo (2023)', quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000,
                fileName: 'Leo.2023.480p.mkv', mirror: 'r2',
                directUrl: 'https://example.com/r2/leo480.mp4', r2Url: 'https://example.com/r2/leo480.mp4',
            };
        },
        probeCodecForUrl: async () => ({ codec: 'h264', cached: false }),
        downloadMovieFile: async (_url, { fileName, onProgress } = {}) => {
            const p = path.join(dir, fileName);
            fs.writeFileSync(p, Buffer.alloc(1024, 0x11));
            if (typeof onProgress === 'function') { onProgress(512, 1024); onProgress(1024, 1024); }
            return { diskPath: p, sizeBytes: 1024, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
        },
    };
    const stubApk = { preflightHead: async () => ({ sizeBytes: 349000000, acceptRanges: true, contentType: 'video/mp4' }) };
    // গার্ড ফায়ার করেছে — takeGuardFire একবার true দেয়।
    let taken = 0;
    const stubMediaTimeout = { takeGuardFire: () => { taken++; return taken === 1; }, jobLeaseSignal: () => null };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: null, progressEngine: null, apkEngine: stubApk, ffmpeg: fakeFfmpegH264, mediaTimeout: stubMediaTimeout, loadingDelayMs: 0 });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 480p'));
    } finally {
        movieCommand.__setTestDeps({});
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.ok(taken >= 1, 'প্রগ্রেস গার্ড-ফায়ার পোল করেছে');
    const guardEdits = calls.filter((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('কিউ-গার্ড ছেড়ে দিয়েছে'));
    assert.ok(guardEdits.length >= 1, 'কোনো প্রগ্রেস-এডিটে গার্ড-লাইন নেই');
    assert.ok(guardEdits[0].content.text.includes('ফাইল আসছে'), 'গার্ড-লাইনে "ফাইল আসছে"');
});

// ── LEO/M1-e: ffprobe-র আসল বাইট-পড়া (Range-সার্ভার, local) ───────────────
// CI-তে ffprobe নেই — তখন skip (HAS_FFMPEG গার্ড)। লাইভ R2 presigned URL
// এই সেশনে নেই, তাই লাইভ-R2 মাপা হয়নি — বিল্ড-ডকে সৎভাবে লেখা আছে।

let HAS_FFMPEG = false;
let FIXTURE_FAST = '';
let FIXTURE_SLOW = '';
let FIXTURE_SIZE = 0;
let rangeServer = null;
let rangePort = 0;
let rangeBytesServed = 0;

async function runFfmpeg(args) {
    return new Promise((resolve) => {
        const c = spawn('ffmpeg', ['-y', ...args], { stdio: 'ignore' });
        c.on('error', () => resolve(false));
        c.on('close', (code) => resolve(code === 0));
    });
}

test.before(async () => {
    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
    if (!HAS_FFMPEG) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leo-m1e-'));
    FIXTURE_FAST = path.join(dir, 'fast.mp4');
    FIXTURE_SLOW = path.join(dir, 'slow.mp4');
    // নয়েজ-সোর্স + 12 Mbps — ফিক্সচার ~19 MB (ছোট testsrc ফাইলে
    // ffprobe পুরোটা পড়ে ফেলত — "পুরো ফাইল নয়" প্রমাণ করা যেত না)।
    const src = ['-f', 'lavfi', '-i', 'testsrc=duration=12:size=1280x720:rate=15,noise=alls=25:allf=t', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-b:v', '12M', '-maxrate', '12M', '-bufsize', '24M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'];
    await runFfmpeg([...src, '-movflags', '+faststart', FIXTURE_FAST]);
    // non-faststart: রি-এনকোড নয় — শুধু কপি (moov শেষে যায়)।
    await runFfmpeg(['-i', FIXTURE_FAST, '-c', 'copy', FIXTURE_SLOW]);
    FIXTURE_SIZE = fs.existsSync(FIXTURE_FAST) ? fs.statSync(FIXTURE_FAST).size : 0;
    rangeServer = http.createServer((req, res) => {
        const file = req.url.includes('slow') ? FIXTURE_SLOW : FIXTURE_FAST;
        const size = fs.statSync(file).size;
        const range = req.headers.range;
        let stream;
        if (range) {
            const m = /bytes=(\d+)-(\d*)/.exec(range);
            const start = m ? Number(m[1]) : 0;
            const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
            res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': 'video/mp4' });
            stream = fs.createReadStream(file, { start, end });
        } else {
            res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4' });
            stream = fs.createReadStream(file);
        }
        // সৎ গোনা: stream-থেকে আসলে যত বাইট বেরোল (Content-Length নয় —
        // ক্লায়েন্ট আগেভাগে ছাড়লে সার্ভার-বাফার আর্টিফ্যাক্ট আসত)।
        stream.on('data', (ch) => { rangeBytesServed += ch.length; });
        res.on('close', () => stream.destroy());
        stream.pipe(res);
    });
    await new Promise((r) => rangeServer.listen(0, '127.0.0.1', r));
    rangePort = rangeServer.address().port;
});

test.after(async () => {
    if (rangeServer) await new Promise((r) => rangeServer.close(r));
    // ফিক্সচার-ডিরেক্টরি মুছে দাও — নইলে প্রতি সুইট-রানে ~37 MB /tmp-এ
    // জমে DISK_FULL ফেল করায় (run1-এ V6/cards_github-এর কারণ ছিল)।
    try { if (FIXTURE_FAST) fs.rmSync(path.dirname(FIXTURE_FAST), { recursive: true, force: true }); } catch {}
});

test('LEO/M1-e: faststart MP4 — ffprobe Range-প্রোবে ~5 MB (পুরো ফাইল নয়)', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffprobe নেই — CI-তে skip'); return; }
    assert.ok(FIXTURE_SIZE > 15000000, `ফিক্সচার ফাইল যথেষ্ট বড় হওয়া উচিত (পেলাম ${FIXTURE_SIZE})`);
    rangeBytesServed = 0;
    const probe = await ffmpeg.probeContainerUrl(`http://127.0.0.1:${rangePort}/fast.mp4`, { timeoutMs: 15000 });
    assert.equal(probe.video, 'h264', 'কোডেক ধরা পড়েছে');
    assert.ok(probe.durationSec > 0, 'duration ধরা পড়েছে');
    // মাপা সত্য (2026-12-06): ffprobe probesize 5 MB + analyzeduration 5s-
    // এর সীমায় ~5.1 MB পড়ে — "কয়েক KB" নয়, তবে পুরো ফাইলও নয়।
    assert.ok(rangeBytesServed > 0, 'সার্ভার থেকে বাইট গেছে');
    assert.ok(rangeBytesServed < 10 * 1024 * 1024, `faststart প্রোবে ${rangeBytesServed} B — একক-অঙ্কের MB হওয়া উচিত (ফাইল ${FIXTURE_SIZE} B)`);
    assert.ok(rangeBytesServed < FIXTURE_SIZE / 2, 'অর্ধেক ফাইলও নামেনি');
});

test('LEO/M1-e: non-faststart MP4 — টেইল-সিকেও ~4 MB (পুরো ফাইল নয়)', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffprobe নেই — CI-তে skip'); return; }
    const slowSize = fs.statSync(FIXTURE_SLOW).size;
    assert.ok(slowSize > 15000000, `non-faststart ফিক্সচার যথেষ্ট বড় হওয়া উচিত (পেলাম ${slowSize})`);
    rangeBytesServed = 0;
    const probe = await ffmpeg.probeContainerUrl(`http://127.0.0.1:${rangePort}/slow.mp4`, { timeoutMs: 15000 });
    assert.equal(probe.video, 'h264', 'কোডেক ধরা পড়েছে');
    // মাপা সত্য: ~3.9 MB — হেড + টেইল-সিক (moov শেষে) + হেড-আবার।
    assert.ok(rangeBytesServed < 10 * 1024 * 1024, `non-faststart প্রোবে ${rangeBytesServed} B — একক-অঙ্কের MB হওয়া উচিত (ফাইল ${slowSize} B)`);
    assert.ok(rangeBytesServed < slowSize / 2, 'অর্ধেক ফাইলও নামেনি');
});
