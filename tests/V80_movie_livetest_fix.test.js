'use strict';
/**
 * v8.0 `.movie` লাইভ-টেস্ট ফিক্স (2026-12-05) — টার্গেটেড টেস্ট।
 *
 * অডিট: MOVIE-LIVE-TEST-AUDIT-2026-12-05.md (ডোরামি)। Prime-র লাইভ-টেস্ট
 * 13:02–13:04 (Leo 480p, 439 MB): প্রগ্রেস-এডিট নতুন মেসেজ হয়ে যেত (P0),
 * একই ফাইল দুই বার নামানো হতো (P1), সাইজ মিথ্যা বলতো (F3), সার্চ-কার্ডে
 * ড্রয়ার+চিপ মেশানো ছিল (F4), লোডিং ছিল না (F5)।
 *
 * সব ফিক্সচার হাতে-লেখা — লাইভ ফেচ নেই। ফাইল পাঠানো টেস্টগুলো শেষে
 * `__clearResendStore()` ডাকে (D1 রিসেন্ড-স্টোর পরের টেস্টে লিক করবে না)।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const movieCommand = require('../commands/movie');
const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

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

function mockMessage(text, id = 'movie-msg-1') {
    return {
        key: { remoteJid: 'movie-user@s.whatsapp.net', id, fromMe: false },
        message: { conversation: text },
    };
}

const flush = () => new Promise((r) => setImmediate(r));

// MOVIEXN F1 — fake ffmpeg: probe বলে h264+AAC, remux = sparse-truncate
// (আউটপুটের stat-সাইজ ইনপুটের সমান — কপির খরচ ছাড়া)।
const fakeFfmpeg = {
    probeFfmpeg: async () => true,
    probeContainer: async () => ({ format: 'mov,mp4,m4a,3gp,3g2,mj2', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
    inspectMedia: async () => ({ video: 'h264', audio: 'aac', height: 480 }),
    remuxFaststart: async (input, output) => { fs.writeFileSync(output, Buffer.alloc(0)); fs.truncateSync(output, fs.statSync(input).size); },
    runFfmpeg: async () => {},
};
// H2-স্টাইলের get-ফ্লো স্টাব (কাউন্টার-সহ)।
function makeGetStub({ dir, preflightSize = 299703763, progressReports = [[1024, 1024]] } = {}) {
    let resolveCalls = 0;
    let downloadCalls = 0;
    const stubLink = {
        VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
        tierFor: (n) => (n <= 450 * 1024 * 1024 ? 1 : 2),
        fmtSizeDecimal: (n) => `${n} B`,
        resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
            resolveCalls++;
            if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
            return {
                title: 'Rusty Blade (2022) Hindi ORG', quality: '480p', sizeLabel: '286 MB',
                sizeBytes: 299703763, fileName: 'Rusty.Blade.2022.480p.mkv',
                r2Url: 'https://abc123.r2.cloudflarestorage.com/x/main', turboUrl: '',
            };
        },
        downloadMovieFile: async (_url, { fileName, onProgress } = {}) => {
            downloadCalls++;
            const p = path.join(dir, fileName);
            // MOVIEXN F1 — মাপা সত্যই নিয়ম: ফাইলটা আসলেই 299,703,763 B
            // (sparse — ডিস্কে প্রায় জায়গা নেয় না)।
            fs.writeFileSync(p, Buffer.alloc(0));
            fs.truncateSync(p, 299703763);
            if (typeof onProgress === 'function') {
                for (const [r, t] of progressReports) onProgress(r, t);
            }
            return { diskPath: p, sizeBytes: 299703763, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
        },
    };
    const stubApk = {
        preflightHead: async () => (preflightSize == null ? null : { sizeBytes: preflightSize, acceptRanges: true, contentType: 'video/x-matroska' }),
    };
    return { stubLink, stubApk, counts: () => ({ resolveCalls, downloadCalls }) };
}

async function runGet({ dir, preflightSize, progressReports, messageId, progressEngine = { shouldEdit: () => true } } = {}) {
    const { sock, calls } = mockSock();
    const stub = makeGetStub({ dir, preflightSize, progressReports });
    // Permissive shouldEdit-স্টাব: আসল ইঞ্জিনের ২.৮s গেটে tick-এডিট
    // টেস্ট-সময়ে (মিলিসেকেন্ডে) ফায়ার হতো না — গেটিং progressEngine-র
    // নিজের টেস্টে কভার করা; এখানে রেন্ডার/শেপ যাচাই হয়।
    movieCommand.__setTestDeps({ movieLink: stub.stubLink, apkEngine: stub.stubApk, progressEngine, buttonEngine: null, ffmpeg: fakeFfmpeg });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 480p', messageId));
    } finally {
        movieCommand.__setTestDeps({});
    }
    await flush();
    return { sock, calls, counts: stub.counts };
}

// ── P0-1: edit কনটেন্টে (MESSAGE_EDIT শেপ) ─────────────────────────────────

test('FIX/P0-1: প্রগ্রেস এডিট কনটেন্টে যায় (content.edit = প্রগ্রেস-কার্ডের key), অপশনে নয়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p01-'));
    try {
        const { calls } = await runGet({ dir });
        const editCalls = calls.filter((c) => c.content && 'edit' in c.content);
        assert.ok(editCalls.length >= 3, `এডিট-কল পাওয়া উচিত (এখন ${editCalls.length})`);
        // প্রথম send = প্রগ্রেস-কার্ড (mock-1); সব এডিট সেই key-তেই।
        for (const c of editCalls) {
            assert.equal(c.content.edit.id, 'mock-1', 'এডিট ভুল মেসেজে যাচ্ছে');
            assert.ok(typeof c.content.text === 'string' && c.content.text.length > 0, 'এডিটে টেক্সট নেই');
        }
        assert.ok(calls.every((c) => !(c.opts && 'edit' in c.opts)), 'কোনো কলে অপশনে edit থাকবে না (P0 রুট-কজ)');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ── P0-2: এডিট ব্যর্থতা লগে আসে, ফ্লো থামে না ─────────────────────────────

test('FIX/P0-2: এডিট ব্যর্থ হলে "[movie] progress edit failed" লগ হয়, ফাইল তবু যায়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p02-'));
    const errors = [];
    const origError = console.error;
    console.error = (...a) => { errors.push(a.join(' ')); };
    try {
        const calls = [];
        const sock = {
            sendMessage: async (jid, content, opts) => {
                calls.push({ jid, content, opts });
                if (content && content.edit) throw new Error('simulated edit failure');
                return { key: { remoteJid: jid, id: `mock-${calls.length}`, fromMe: true } };
            },
        };
        const stub = makeGetStub({ dir });
        movieCommand.__setTestDeps({ movieLink: stub.stubLink, apkEngine: stub.stubApk, progressEngine: null, buttonEngine: null, ffmpeg: fakeFfmpeg });
        try {
            await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie get rusty-blade-2022 480p'));
        } finally {
            movieCommand.__setTestDeps({});
        }
        await flush();
        assert.ok(errors.some((e) => e.includes('[movie] progress edit failed')), 'এডিট-ব্যর্থতার লগ আসেনি: ' + JSON.stringify(errors));
        assert.ok(calls.some((c) => c.content && c.content.document), 'এডিট ভাঙলেও ফাইল যাওয়া উচিত');
    } finally {
        console.error = origError;
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ── P1-1 (D1): নীরব রিসেন্ড ───────────────────────────────────────────────

test('FIX/P1-1a: একই মুভি+কোয়ালিটি ১০ মিনিটের মধ্যে আবার চাইলে ডাউনলোড নয় — স্টোর করা ফাইল নীরবে আবার যায়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p11a-'));
    try {
        const first = await runGet({ dir, messageId: 'movie-msg-1' });
        assert.equal(first.counts().resolveCalls, 1, 'প্রথম রানে resolve ১ বার');
        assert.equal(first.counts().downloadCalls, 1, 'প্রথম রানে download ১ বার');
        assert.ok(first.calls.some((c) => c.content && c.content.document), 'প্রথম রানে document যায়নি');
        const beforeSecond = first.calls.length;
        const second = await runGet({ dir, messageId: 'movie-msg-2' });
        // runGet নতুন mockSock বানায় — তাই দ্বিতীয় রানের calls আলাদা করে দেখো।
        assert.equal(second.counts().resolveCalls, 0, 'দ্বিতীয় রানে resolve চলবে না');
        assert.equal(second.counts().downloadCalls, 0, 'দ্বিতীয় রানে download চলবে না');
        assert.ok(second.calls.some((c) => c.content && c.content.document), 'দ্বিতীয় রানে document যায়নি');
        assert.equal(second.calls.length, 1, 'দ্বিতীয় রানে শুধু document — কোনো প্রগ্রেস কার্ড/নোট নয়');
        assert.ok(!second.calls.some((c) => c.content && typeof c.content.text === 'string'), 'দ্বিতীয় রানে কোনো টেক্সট মেসেজ নয়');
        // MOVIEXN F1 — উইন্ডোতে থাকে রিমাক্স করা .mp4 (নাম জেনারেটেড),
        // কাঁচা .mkv নয়।
        const keptA = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4'));
        assert.equal(keptA.length, 1, 'রিসেন্ড-উইন্ডোতে একটা .mp4 থাকা উচিত');
        assert.ok(beforeSecond > 0, 'প্রথম রানের কল-গণনা');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FIX/P1-1b: উইন্ডো শেষ হলে আবার ডাউনলোড হয়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p11b-'));
    try {
        const first = await runGet({ dir, messageId: 'movie-msg-1' });
        assert.equal(first.counts().resolveCalls, 1);
        const entry = [...movieCommand.__resendStore.values()][0];
        assert.ok(entry, 'রিসেন্ড-এন্ট্রি নেই');
        entry.sentAt = Date.now() - movieCommand.MOVIE_RESEND_WINDOW_MS - 1000;
        const second = await runGet({ dir, messageId: 'movie-msg-2' });
        assert.equal(second.counts().resolveCalls, 1, 'মেয়াদোত্তীর্ণ হলে আবার resolve হওয়া উচিত');
        assert.equal(second.counts().downloadCalls, 1, 'মেয়াদোত্তীর্ণ হলে আবার download হওয়া উচিত');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FIX/P1-1c: স্টোর করা ফাইল ডিস্কে না থাকলে আবার ডাউনলোড হয়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p11c-'));
    try {
        const first = await runGet({ dir, messageId: 'movie-msg-1' });
        assert.equal(first.counts().resolveCalls, 1);
        // MOVIEXN F1 — উইন্ডোতে থাকে রিমাক্স করা .mp4 (নাম জেনারেটেড)।
        const keptC = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4'));
        assert.equal(keptC.length, 1, 'উইন্ডোতে একটা .mp4 থাকা উচিত');
        fs.unlinkSync(path.join(dir, keptC[0]));
        const second = await runGet({ dir, messageId: 'movie-msg-2' });
        assert.equal(second.counts().resolveCalls, 1, 'ফাইল না থাকলে আবার resolve হওয়া উচিত');
        assert.equal(second.counts().downloadCalls, 1, 'ফাইল না থাকলে আবার download হওয়া উচিত');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FIX/P1-1d: রিসেন্ড-উইন্ডো নাম-দেওয়া কনস্ট্যান্টে ১০ মিনিট', () => {
    assert.equal(movieCommand.MOVIE_RESEND_WINDOW_MS, 10 * 60 * 1000, 'উইন্ডো ১০ মিনিট হওয়া উচিত');
});

// ── P1-2 / P2-3: সাইজ-সত্য + "0 B / 0 B" বন্ধ ────────────────────────────

test('FIX/P1-2a: buildMovieProgressText — total অজানা হলে "0 B" নয়, পালস + লাইভ বাইট', () => {
    const { buildMovieProgressText } = movieCommand;
    const empty = buildMovieProgressText({ title: 'Leo', quality: '480p', stage: 'download', pct: 0, received: 0, total: 0, elapsedSec: 3 });
    assert.ok(!empty.includes('0 B'), 'খালি ডাউনলোডে "0 B" থাকবে না: ' + JSON.stringify(empty));
    assert.ok(empty.includes('▰') && empty.includes('▱'), 'পালস বার থাকা উচিত');
    const live = buildMovieProgressText({ title: 'Leo', quality: '480p', stage: 'download', pct: 0, received: 1234567, total: 0, speedBps: 2000000, elapsedSec: 5 });
    assert.ok(live.includes('1.2 MB'), 'লাইভ বাইট দেখা উচিত');
    assert.ok(live.includes('মোট আকার অজানা'), 'অজানা total সৎভাবে লেখা উচিত');
    assert.ok(!live.includes('0 B'), '"0 B" থাকবে না');
    assert.ok(!live.includes('/ 0 B'), '"/ 0 B" থাকবে না');
});

test('FIX/P1-2b: প্রিফ্লাইট ব্যর্থ হলে সাইট-লেবেল total হয় না — পালস + লাইভ বাইট, "0 B" নয়', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p12b-'));
    try {
        // লাইভ-কেস: ঘোষিত 415 MB, আসল 439,187,761 B; প্রিফ্লাইট null।
        const { calls } = await runGet({ dir, preflightSize: null, progressReports: [[439187761, 415000000]] });
        const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
        assert.ok(!texts.some((t) => t.includes('439.2 MB / 415.0 MB')), 'received > total কখনো দেখানো যাবে না');
        assert.ok(!texts.some((t) => t.includes('0 B / 0 B')), '"0 B / 0 B" থাকবে না');
        assert.ok(!texts.some((t) => t.includes('0 B')), 'কোনো "0 B" থাকবে না');
        assert.ok(texts.some((t) => t.includes('439.2 MB') && t.includes('মোট আকার অজানা')), 'লাইভ বাইট + অজানা total দেখা উচিত');
        assert.ok(calls.some((c) => c.content && c.content.document), 'ফাইল তবু যাওয়া উচিত');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FIX/P1-2c: প্রিফ্লাইট-সাইজ ভুল প্রমাণিত হলে (আসল বেশি) বার 100%-এ আটকায় না', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-fix-p12c-'));
    try {
        const { calls } = await runGet({ dir, preflightSize: 415000000, progressReports: [[439187761, 415000000]] });
        const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
        assert.ok(!texts.some((t) => t.includes('439.2 MB / 415.0 MB')), 'received > total কখনো দেখানো যাবে না');
        assert.ok(!texts.some((t) => t.includes('100%')), 'ভুল total-এ বার 100% হওয়া যাবে না');
        assert.ok(texts.some((t) => t.includes('439.2 MB') && t.includes('মোট আকার অজানা')), 'total অজানা হয়ে যাওয়া উচিত');
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ── P1-3: লোডিং স্টেট ─────────────────────────────────────────────────────

test('FIX/P1-3a: সার্চ শুরু হওয়ার আগেই "🔍 খুঁজছি…" আসে, কার্ডের আগে ডিলিট হয়', async () => {
    const { sock, calls } = mockSock();
    const cardCalls = [];
    let resolveSearch;
    const searchDeferred = new Promise((r) => { resolveSearch = r; });
    const stubLink = {
        searchMovies: () => searchDeferred,
        getMovieQualities: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [{ quality: '480p', sizeLabel: '286 MB', sizeBytes: 286000000, filePath: '/file/x' }],
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    // MOVIE-LEO M4-a — লেজি লোডিং: ডিলে 10ms-এ নামিয়ে, তারপর ডিলে
    // পেরিয়ে যাওয়ার অপেক্ষা — নইলে লোডিং মেসেজ আসেই না।
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 10 });
    try {
        const run = movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie rusty blade'));
        await flush();
        await new Promise((r) => setTimeout(r, 25));
        const loadingIdx = calls.findIndex((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('খুঁজছি'));
        assert.ok(loadingIdx >= 0, 'সার্চ রেজলভ হওয়ার আগেই লোডিং মেসেজ আসা উচিত');
        resolveSearch([
            { title: 'Rusty Blade (2022) Hindi ORG', slug: 'rusty-blade-2022', type: 'movie', year: 2022 },
        ]);
        await run;
        const loadingKeyId = `mock-${loadingIdx + 1}`;
        const loadingDelIdx = calls.findIndex((c) => c.content && c.content.delete && c.content.delete.id === loadingKeyId);
        assert.ok(loadingDelIdx > loadingIdx, 'কার্ডের আগে লোডিং মেসেজ ডিলিট হওয়া উচিত');
        assert.equal(cardCalls.length, 1, 'কার্ড যাওয়া উচিত');
    } finally {
        movieCommand.__setTestDeps({});
    }
});

test('FIX/P1-3b: pick-পথে "🔍 কোয়ালিটি খুঁজছি…" আসে, কার্ডের আগে ডিলিট হয়', async () => {
    const { sock, calls } = mockSock();
    const cardCalls = [];
    let resolveQualities;
    const qualitiesDeferred = new Promise((r) => { resolveQualities = r; });
    const stubLink = {
        getMovieQualities: () => qualitiesDeferred,
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    // MOVIE-LEO M4-a — লেজি লোডিং: ডিলে 10ms-এ নামিয়ে, তারপর ডিলে
    // পেরিয়ে যাওয়ার অপেক্ষা — নইলে লোডিং মেসেজ আসেই না।
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null, loadingDelayMs: 10 });
    try {
        const run = movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie pick rusty-blade-2022'));
        await flush();
        await new Promise((r) => setTimeout(r, 25));
        // 'খুঁজছি' দিয়ে মেলানো — এই অংশ বাইট-অভিন্ন; পুরো লোডিং-বাক্য নয়।
        const loadingIdx = calls.findIndex((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('খুঁজছি'));
        assert.ok(loadingIdx >= 0, 'কোয়ালিটি রেজলভ হওয়ার আগেই লোডিং মেসেজ আসা উচিত');
        resolveQualities({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [{ quality: '480p', sizeLabel: '286 MB', sizeBytes: 286000000, filePath: '/file/x' }],
        });
        await run;
        const loadingKeyId = `mock-${loadingIdx + 1}`;
        const loadingDelIdx = calls.findIndex((c) => c.content && c.content.delete && c.content.delete.id === loadingKeyId);
        assert.ok(loadingDelIdx > loadingIdx, 'কার্ডের আগে লোডিং মেসেজ ডিলিট হওয়া উচিত');
        assert.equal(cardCalls.length, 1, 'কোয়ালিটি কার্ড যাওয়া উচিত');
    } finally {
        movieCommand.__setTestDeps({});
    }
});

// ── P1-5: ডিডুপ শক্ত ──────────────────────────────────────────────────────

test('FIX/P1-5: ডিডুপ-উইন্ডো 150 → 1000 (ডাউনলোডের কয়েক মিনিটে উছলে যেত)', () => {
    assert.ok(INDEX_SRC.includes('const MAX_PROCESSED_IDS = 1000;'), 'MAX_PROCESSED_IDS 1000 হওয়া উচিত');
});

// ── P2-1: মেটাডাটা ────────────────────────────────────────────────────────

test('FIX/P2-1a: সার্চ-কার্ডে টপ মুভির ভাষা/ধরন/IMDb + সাইজ + সোর্স', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [
            { title: 'Leo (2023)', slug: 'leo-2023', type: 'movie', year: 2023 },
        ],
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [{ quality: '480p', sizeLabel: '415 MB', sizeBytes: 415000000, filePath: '/file/x' }],
            languageBn: 'হিন্দি',
            genre: 'Action, Thriller',
            imdb: '7.2',
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie leo'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    const body = cardCalls[0].body;
    assert.ok(body.includes('ভাষা: হিন্দি'), 'ভাষা লাইন নেই');
    assert.ok(body.includes('ধরন: Action, Thriller'), 'ধরন লাইন নেই');
    assert.ok(body.includes('IMDb: 7.2/10'), 'IMDb লাইন নেই');
    assert.ok(body.includes('480p • ≈415.0 MB'), 'সেরা কোয়ালিটির সাইজ নেই (MOVIEXN F2 — সাইট-লেবেলে ≈; MOVIE-LEO A6 — sizeBytes থেকে fmtSizeDecimal: 415.0 MB)');
    assert.ok(body.includes('সোর্স: MovieLinkBD'), 'সোর্স লাইন নেই');
});

test('FIX/P2-1b: মেটাডাটা না থাকলে সৎভাবে বাদ — আন্দাজে ভরা হয় না', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [
            { title: 'Leo (2023)', slug: 'leo-2023', type: 'movie', year: 2023 },
        ],
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [{ quality: '480p', sizeLabel: '415 MB', sizeBytes: 415000000, filePath: '/file/x' }],
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie leo'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    const body = cardCalls[0].body;
    assert.ok(!body.includes('ভাষা:'), 'ভাষা না জানলে লাইন থাকবে না');
    assert.ok(!body.includes('IMDb:'), 'IMDb না জানলে লাইন থাকবে না');
    assert.ok(!body.includes('ধরন:'), 'ধরন না জানলে লাইন থাকবে না');
});

// ── P2-2: small-caps বাদ ──────────────────────────────────────────────────

test('FIX/P2-2: কোয়ালিটি-কার্ডের বোতামে plain লেবেল (480p, 480ᴘ নয়)', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        getMovieQualities: async () => ({
            title: 'Rusty Blade (2022) Hindi ORG',
            qualities: [
                { quality: '480p', sizeLabel: '286 MB', sizeBytes: 286000000, filePath: '/file/x' },
                { quality: '720p', sizeLabel: '785 MB', sizeBytes: 785000000, filePath: '/file/x' },
            ],
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, 'movie-user@s.whatsapp.net', mockMessage('.movie pick rusty-blade-2022'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    const buttons = cardCalls[0].buttons;
    assert.ok(buttons.length > 0, 'কোয়ালিটি বোতাম নেই');
    for (const b of buttons) {
        assert.ok(!b.text.includes('ᴘ'), `small-caps থাকবে না: ${b.text}`);
    }
    assert.ok(buttons.some((b) => b.text.startsWith('480p')), 'plain 480p লেবেল নেই');
});

// ── P2-4: TikTok ক্যাপশন ──────────────────────────────────────────────────

test('FIX/P2-4: TikTok ক্যাপশনে KNIGHT নয় — বটের নিজের ব্র্যান্ডিং', () => {
    const { captionFor } = require('../commands/tiktok');
    const withTitle = captionFor('Funny Cat Video');
    assert.ok(withTitle.includes('Funny Cat Video'), 'টাইটেল থাকা উচিত');
    assert.ok(!/knight/i.test(withTitle), 'KNIGHT থাকবে না');
    assert.ok(!/DOWNLOADED BY/i.test(withTitle), 'DOWNLOADED BY থাকবে না');
    assert.ok(withTitle.includes('ᴘʀɪᴍᴇ ᴍᴏɴɪʀ'), 'canonical ব্র্যান্ড-ফুটার থাকা উচিত');
    const bare = captionFor('');
    assert.ok(!/knight/i.test(bare), 'খালি ক্যাপশনেও KNIGHT নয়');
    assert.ok(bare.includes('ᴘʀɪᴍᴇ ᴍᴏɴɪʀ'), 'খালি ক্যাপশনে ব্র্যান্ড-ফুটার');
});
