'use strict';
/**
 * MOVIEXN — স্ক্রিনশট-ফিক্স (2026-12-05) — F1–F6 টার্গেটেড টেস্ট।
 *
 * অডিট: MOVIE-XN-LIVE-ISSUES-AUDIT-2026-12-05.md (ডোরামি)।
 * লাইভ-কেস: Leo 480p — 336 MB MP4 WhatsApp-এ "unusual format" বলে
 * খুলছিল না (F1); ড্রয়ারে 349 MB লেখা, ফাইল 335.8 MB (F2); .xn
 * Russian-এ 11 মিনিটে ট্যাপ মরে গিয়েছিল (F3); close-এর পরও নম্বরে
 * ভিডিও আসতো (F4); প্রথম কার্ডের থাম্ব কেন ব্লার লাগছিল তার লগ ছিল
 * না (F5); পুরো ফাইল নামিয়ে তারপর দেখা — স্ট্রিমিং নেই (F6)।
 *
 * আসল-ffmpeg টেস্টগুলো ffmpeg না থাকলে skip হয় (CI-তে ffmpeg নেই —
 * M4_media_v4.test.js-র HAS_FFMPEG প্যাটার্ন); বাকিগুলো fake ffmpeg
 * স্টাবে চলে। কোনো লাইভ ফেচ নেই।
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const movieCommand = require('../commands/movie');
const movieLink = require('../lib/media/movieLink');
const xh = require('../commands/xh');
const askStore = require('../lib/apkAskStore');
const adultBanner = require('../lib/media/adultBanner');
const buttonEngine = require('../lib/buttonEngine');

const HAS_FFMPEG = (() => {
    try { return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0; } catch { return false; }
})();

// MOVIEXN F1 — fake ffmpeg: probe বলে h264+AAC, remux = copy।
const fakeFfmpeg = {
    probeFfmpeg: async () => true,
    probeContainer: async () => ({ format: 'mov,mp4,m4a,3gp,3g2,mj2', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
    inspectMedia: async () => ({ video: 'h264', audio: 'aac', height: 480 }),
    remuxFaststart: async (input, output) => { fs.copyFileSync(input, output); },
    runFfmpeg: async () => {},
};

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

function mockMessage(text, id = 'moviexn-msg-1') {
    return {
        key: { remoteJid: '8801869332798@s.whatsapp.net', id, fromMe: false },
        message: { conversation: text },
    };
}

function sampleResults(n) {
    return Array.from({ length: n }, (_, i) => ({
        title: `Video title number ${i + 1} here`,
        pageUrl: `https://example.com/v${i + 1}`,
        thumbUrl: '',
        durationSec: 300 + i * 60,
        views: 1000 * (i + 1),
        isHd: i % 2 === 0,
        quality: '',
        uploader: '',
        site: 'xnxx',
    }));
}

const OWNER_CHAT = '8801869332798@s.whatsapp.net';
const OWNER_KEY = '8801869332798';

// ── F1: integrity গেট ────────────────────────────────────────────────────

const FIXDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-fixtures-'));
before(() => {
    if (!HAS_FFMPEG) return;
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(FIXDIR, 'sample.mp4')], { stdio: 'ignore' });
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(FIXDIR, 'sample.mkv')], { stdio: 'ignore' });
    fs.writeFileSync(path.join(FIXDIR, 'notvideo.bin'), Buffer.from('this is not a video file at all, just text'));
});
after(() => {
    try { fs.rmSync(FIXDIR, { recursive: true, force: true }); } catch {}
});

test('MOVIEXN/F1-a: probeContainer — আসল MP4 ফিক্সচার mov,mp4 + h264 চেনে', { skip: !HAS_FFMPEG }, async () => {
    const ffmpeg = require('../lib/media/ffmpeg');
    const r = await ffmpeg.probeContainer(path.join(FIXDIR, 'sample.mp4'));
    assert.ok(/^mov,mp4/.test(r.format), `format ভুল: ${r.format}`);
    assert.equal(r.video, 'h264');
    assert.equal(r.audio, '', 'অডিও-ট্র্যাক নেই — খালি স্ট্রিং (probeContainer ডিফল্ট)');
    assert.ok(r.durationSec >= 1 && r.durationSec <= 3, `duration ভুল: ${r.durationSec}`);
});

test('MOVIEXN/F1-b: probeContainer — আসল MKV ফিক্সচার matroska + h264 চেনে', { skip: !HAS_FFMPEG }, async () => {
    const ffmpeg = require('../lib/media/ffmpeg');
    const r = await ffmpeg.probeContainer(path.join(FIXDIR, 'sample.mkv'));
    assert.ok(/matroska/.test(r.format), `format ভুল: ${r.format}`);
    assert.equal(r.video, 'h264');
});

test('MOVIEXN/F1-c: আসল .mkv ফাইল prepare-এ রিমাক্স হয়ে .mp4 হয়', { skip: !HAS_FFMPEG }, async () => {
    const work = path.join(FIXDIR, 'work-mkv.mkv');
    fs.copyFileSync(path.join(FIXDIR, 'sample.mkv'), work);
    const out = await movieCommand.prepareMovieForSend({ diskPath: work, sizeBytes: fs.statSync(work).size, contentType: 'video/x-matroska' });
    try {
        assert.ok(out.diskPath.endsWith('.mp4'), `আউটপুট .mp4 হওয়া উচিত: ${out.diskPath}`);
        assert.equal(out.contentType, 'video/mp4');
        assert.ok(fs.existsSync(out.diskPath), 'রিমাক্স-ফাইল ডিস্কে থাকা উচিত');
        assert.ok(out.sizeBytes > 0, 'সাইজ 0 হওয়া যাবে না');
    } finally {
        if (out && typeof out.cleanupFile === 'function') out.cleanupFile();
        try { fs.unlinkSync(work); } catch {}
    }
});

test('MOVIEXN/F1-d: ভিডিও নয় এমন ফাইল → NOT_A_VIDEO (কিছু পাঠানো হয় না)', { skip: !HAS_FFMPEG }, async () => {
    const bad = path.join(FIXDIR, 'notvideo.bin');
    await assert.rejects(
        movieCommand.prepareMovieForSend({ diskPath: bad, sizeBytes: fs.statSync(bad).size, contentType: 'application/octet-stream' }),
        (e) => { assert.equal(e.code, 'NOT_A_VIDEO'); return true; }
    );
});

test('MOVIEXN/F1-e: সাইট .mp4 বললেও কনটেইনার matroska হলে রিমাক্স হয় (Leo-কেস)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-f1e-'));
    try {
        const p = path.join(dir, 'Leo.2023.480p.mp4');
        fs.writeFileSync(p, Buffer.alloc(1024, 0x55));
        const stubFfmpeg = {
            ...fakeFfmpeg,
            probeContainer: async () => ({ format: 'matroska,webm', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
        };
        movieCommand.__setTestDeps({ ffmpeg: stubFfmpeg });
        let out;
        try {
            out = await movieCommand.prepareMovieForSend({ diskPath: p, sizeBytes: 1024, contentType: 'video/mp4' });
        } finally {
            movieCommand.__setTestDeps({});
        }
        assert.ok(out.diskPath.endsWith('.mp4'), `আউটপুট .mp4 হওয়া উচিত: ${out.diskPath}`);
        assert.equal(out.contentType, 'video/mp4');
        if (typeof out.cleanupFile === 'function') out.cleanupFile();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('MOVIEXN/F1-f: HEVC কোডেক → UNSUPPORTED_VIDEO (রিএনকোড নয়, সৎ মেসেজ)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-f1f-'));
    try {
        const p = path.join(dir, 'hevc.mp4');
        fs.writeFileSync(p, Buffer.alloc(1024, 0x44));
        const stubFfmpeg = {
            ...fakeFfmpeg,
            probeContainer: async () => ({ format: 'mov,mp4,m4a,3gp,3g2,mj2', durationSec: 60, video: 'hevc', audio: 'aac', width: 1280, height: 720 }),
        };
        movieCommand.__setTestDeps({ ffmpeg: stubFfmpeg });
        try {
            await assert.rejects(
                movieCommand.prepareMovieForSend({ diskPath: p, sizeBytes: 1024, contentType: 'video/mp4' }),
                (e) => { assert.equal(e.code, 'UNSUPPORTED_VIDEO'); assert.equal(e.videoCodec, 'hevc'); return true; }
            );
        } finally {
            movieCommand.__setTestDeps({});
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('MOVIEXN/F1-g: ffmpeg নেই → FFMPEG_UNAVAILABLE (যাচাই ছাড়া পাঠানো নয়)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-f1g-'));
    try {
        const p = path.join(dir, 'x.mp4');
        fs.writeFileSync(p, Buffer.alloc(1024, 0x33));
        const stubFfmpeg = { ...fakeFfmpeg, probeFfmpeg: async () => false };
        movieCommand.__setTestDeps({ ffmpeg: stubFfmpeg });
        try {
            await assert.rejects(
                movieCommand.prepareMovieForSend({ diskPath: p, sizeBytes: 1024, contentType: 'video/mp4' }),
                (e) => { assert.equal(e.code, 'FFMPEG_UNAVAILABLE'); return true; }
            );
        } finally {
            movieCommand.__setTestDeps({});
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ── F2: সাইজ-সত্য ────────────────────────────────────────────────────────

test('MOVIEXN/F2-a: displaySizeLabel — সাইট-লেবেলে ≈ চিহ্ন', () => {
    assert.equal(movieCommand.displaySizeLabel({ sizeLabel: '349 MB' }), '≈349 MB');
    assert.equal(movieCommand.displaySizeLabel({ sizeLabel: '1.8 GB' }), '≈1.8 GB');
    assert.equal(movieCommand.displaySizeLabel({ sizeLabel: '' }), '');
    assert.equal(movieCommand.displaySizeLabel({}), '');
    // MOVIE-LEO A6 — sizeBytes থাকলে একটাই ফরম্যাটার (fmtSizeDecimal):
    // MB 1dp, GB 2dp — "349 MB" লেবেল আর 349000000 বাইট একই লেখা নয়।
    assert.equal(movieCommand.displaySizeLabel({ sizeBytes: 349000000 }), '≈349.0 MB');
    assert.equal(movieCommand.displaySizeLabel({ sizeBytes: 1800000000 }), '≈1.80 GB');
    assert.equal(movieCommand.displaySizeLabel({ sizeBytes: 286000000 }), '≈286.0 MB');
});

test('MOVIEXN/F2-b: sizeMismatchNote — 349 MB ঘোষিত বনাম 335.8 MB আসল', () => {
    const note = movieCommand.sizeMismatchNote(349000000, 335800000);
    assert.ok(note.includes('349.0 MB'), `ঘোষিত সাইজ নেই: ${note}`);
    assert.ok(note.includes('335.8 MB'), `আসল সাইজ নেই: ${note}`);
    assert.equal(movieCommand.sizeMismatchNote(100000000, 100500000), '', '≤1% পার্থক্যে নোট নয়');
    assert.equal(movieCommand.sizeMismatchNote(0, 335800000), '', 'ঘোষণা না থাকলে নোট নয়');
    assert.equal(movieCommand.sizeMismatchNote(335800000, 335800000), '', 'সমান হলে নোট নয়');
});

test('MOVIEXN/F2-c: সার্চ-কার্ডের টপ-মেটায় ≈ লেবেল (সাইট-ঘোষিত সাইজ)', async () => {
    const { sock } = mockSock();
    const cardCalls = [];
    const stubLink = {
        searchMovies: async () => [{ title: 'Leo (2023)', slug: 'leo-2023', type: 'movie', year: 2023 }],
        getMovieQualities: async () => ({
            title: 'Leo (2023)',
            qualities: [{ quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, filePath: '/file/x' }],
            languageBn: 'হিন্দি', imdb: '7.2',
        }),
    };
    const stubButton = { sendInteractiveCard: async (_s, _c, payload) => { cardCalls.push(payload); } };
    movieCommand.__setTestDeps({ movieLink: stubLink, buttonEngine: stubButton, progressEngine: null });
    try {
        await movieCommand(sock, OWNER_CHAT, mockMessage('.movie leo'));
    } finally {
        movieCommand.__setTestDeps({});
    }
    assert.equal(cardCalls.length, 1);
    assert.ok(cardCalls[0].body.includes('480p • ≈349.0 MB'), `টপ-মেটায় ≈ লেবেল নেই: ${cardCalls[0].body}`);
});

test('MOVIEXN/F2-d: get-এর পর "[movie] size preflight=… disk=… declared=… sent=…" লগ', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-f2d-'));
    const logs = [];
    const origLog = console.log;
    console.log = (...a) => { logs.push(a.join(' ')); };
    try {
        const { sock } = mockSock();
        const stubLink = {
            VIDEO_SEND_MAX_BYTES: 100 * 1000 * 1000,
            tierFor: (n) => (n <= 450 * 1024 * 1024 ? 1 : 2),
            fmtSizeDecimal: (n) => `${n} B`,
            resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
                if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
                return { title: 'Leo (2023)', quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, fileName: 'Leo.2023.480p.mkv', r2Url: 'https://example.com/x', turboUrl: '' };
            },
            downloadMovieFile: async (_url, { fileName, onProgress } = {}) => {
                const p = path.join(dir, fileName);
                fs.writeFileSync(p, Buffer.alloc(1024, 0x11));
                if (typeof onProgress === 'function') onProgress(1024, 1024);
                return { diskPath: p, sizeBytes: 1024, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
            },
        };
        const stubApk = { preflightHead: async () => ({ sizeBytes: 349000000, acceptRanges: true, contentType: 'video/x-matroska' }) };
        movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: stubApk, progressEngine: null, buttonEngine: null, ffmpeg: fakeFfmpeg });
        try {
            await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023 480p'));
        } finally {
            movieCommand.__setTestDeps({});
        }
    } finally {
        console.log = origLog;
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const line = logs.find((l) => l.includes('[movie] size '));
    assert.ok(line, 'সাইজ লগ লাইন আসেনি: ' + JSON.stringify(logs.slice(-5)));
    assert.ok(/preflight=349000000 disk=1024 declared=349000000 sent=1024/.test(line), `লগ ফরম্যাট ভুল: ${line}`);
});

// ── F3: TTL 30 মিনিট ─────────────────────────────────────────────────────

test('MOVIEXN/F3-a: DRAWER_TTL_MS = 30 মিনিট (একটাই নামকরা কনস্ট্যান্ট)', () => {
    assert.equal(xh.__testables.DRAWER_TTL_MS, 30 * 60 * 1000);
});

test('MOVIEXN/F3-b: .xh/.xn ask TTL 30 মিনিট, .apk আগের মতো 5 মিনিট', () => {
    assert.equal(askStore.ASK_TTL_BY_KIND.xh, 30 * 60 * 1000);
    assert.equal(askStore.ASK_TTL_BY_KIND.xn, 30 * 60 * 1000);
    assert.equal(askStore.ASK_TTL_MS, 5 * 60 * 1000);
    askStore.resetForTests();
    const before = Date.now();
    askStore.registerAsk({ chatJid: OWNER_CHAT, senderJid: OWNER_KEY, kind: 'xh', query: 'test', candidates: [{ title: 't' }] });
    const ask = askStore.peekAsk({ chatJid: OWNER_CHAT, senderJid: OWNER_KEY });
    assert.ok(ask, 'ask থাকা উচিত');
    const ttl = ask.expiresAt - before;
    assert.ok(ttl >= 29 * 60 * 1000 && ttl <= 31 * 60 * 1000, `ask TTL 30 মিনিট হওয়া উচিত, পেলাম ${ttl}ms`);
    askStore.resetForTests();
});

test('MOVIEXN/F3-c: ট্যাপে TTL রিফ্রেশ হয় (স্লাইডিং) — 25 মিনিটে টাচ, আরও 29 মিনিট বাঁচে', () => {
    const { createDrawer, getDrawer, drawers } = xh.__testables;
    const id = createDrawer({ cmd: '.xn', site: 'xnxx', query: 'Russian', queryText: 'Russian', results: sampleResults(3), senderKey: OWNER_KEY, chatJid: OWNER_CHAT });
    try {
        drawers.get(id).createdAt = Date.now() - 25 * 60 * 1000;
        assert.ok(getDrawer(id), '25 মিনিটে ট্যাপে ড্রয়ার বাঁচা উচিত');
        // টাচ createdAt রিফ্রেশ করেছে — এখন 29 মিনিট পরও বাঁচা উচিত।
        drawers.get(id).createdAt = Date.now() - 29 * 60 * 1000;
        assert.ok(getDrawer(id), 'টাচের 29 মিনিট পরও বাঁচা উচিত (স্লাইডিং)');
        // আর 31 মিনিট পর মরা উচিত।
        drawers.get(id).createdAt = Date.now() - 31 * 60 * 1000;
        assert.equal(getDrawer(id), null, 'টাচের 31 মিনিট পর মরা উচিত');
    } finally {
        drawers.clear();
    }
});

test('MOVIEXN/F3-d: মেয়াদোত্তীর্ণ ড্রয়ারে ট্যাপ → "আবার খুঁজো" বাটন (এক ট্যাপে re-search)', async () => {
    const { createDrawer, handleDrawer, drawers } = xh.__testables;
    const id = createDrawer({ cmd: '.xn', site: 'xnxx', query: 'Russian', queryText: 'Russian', results: sampleResults(3), senderKey: OWNER_KEY, chatJid: OWNER_CHAT });
    drawers.get(id).createdAt = Date.now() - 31 * 60 * 1000; // মেয়াদ শেষ
    const captured = [];
    const origSendCard = buttonEngine.sendInteractiveCard;
    buttonEngine.sendInteractiveCard = async (_s, _c, payload) => { captured.push(payload); return { key: { id: 'mock-card' } }; };
    try {
        const { sock } = mockSock();
        await handleDrawer(sock, OWNER_CHAT, mockMessage('drawer'), ['drawer', id, 'video', '1'], { cmd: '.xn' });
    } finally {
        buttonEngine.sendInteractiveCard = origSendCard;
        drawers.clear();
    }
    assert.equal(captured.length, 1, 're-search কার্ড যাওয়া উচিত');
    assert.ok(captured[0].body.includes('পুরনো হয়ে গেছে'), `stale লাইন নেই: ${captured[0].body}`);
    assert.equal(captured[0].buttons.length, 1);
    assert.equal(captured[0].buttons[0].text, '🔍 আবার খুঁজো');
    assert.equal(captured[0].buttons[0].id, '.xn Russian');
});

// ── F4: close-এ ask মোছা ─────────────────────────────────────────────────

test('MOVIEXN/F4: ড্রয়ার close করলে ask-ও মোছে — পরে "1" লিখলে ভিডিও আসে না', async () => {
    const { createDrawer, handleDrawer, drawers } = xh.__testables;
    askStore.resetForTests();
    const id = createDrawer({ cmd: '.xn', site: 'xnxx', query: 'Russian', queryText: 'Russian', results: sampleResults(3), senderKey: OWNER_KEY, chatJid: OWNER_CHAT });
    askStore.registerAsk({ chatJid: OWNER_CHAT, senderJid: OWNER_KEY, kind: 'xn', query: 'Russian', candidates: sampleResults(3) });
    assert.ok(askStore.peekAsk({ chatJid: OWNER_CHAT, senderJid: OWNER_KEY }), 'close-এর আগে ask থাকা উচিত');
    const { sock, calls } = mockSock();
    try {
        await handleDrawer(sock, OWNER_CHAT, mockMessage('drawer'), ['drawer', id, 'close'], { cmd: '.xn' });
    } finally {
        drawers.clear();
        askStore.resetForTests();
    }
    assert.equal(askStore.peekAsk({ chatJid: OWNER_CHAT, senderJid: OWNER_KEY }), null, 'close-এর পর ask থাকবে না');
    assert.ok(!drawers.has(id), 'close-এর পর ড্রয়ার থাকবে না');
    assert.ok(calls.some((c) => c.content && typeof c.content.text === 'string' && c.content.text.includes('বন্ধ করা হয়েছে')), 'close-নোট আসা উচিত');
});

// ── F5: থাম্ব-লগিং (rebase-merged) ───────────────────────────────────────
// banner18-র পর সার্চ-কার্ডের হেডার আর raw থাম্ব নয় — 18+ ব্যানার
// (Prime 2026-12-05 21:15)। F5-র লগ-ইনটেন্ট বেঁচে আছে: প্রতিটা
// হেডার-সিদ্ধান্তে এক লাইন — header thumb=banner18 bytes=N।
// কোনো থাম্ব-ফেচ নেই, URL কখনো লগে আসে না।

test('MOVIEXN/F5: সার্চ-কার্ডের হেডার-থাম্বে "[XH] header thumb=banner18 bytes=…" লগ', async () => {
    const { presentResults, drawers } = xh.__testables;
    const banner = adultBanner.getAdultBanner();
    assert.ok(Buffer.isBuffer(banner) && banner.length > 200, 'ব্যানার লোড হওয়া উচিত');
    const captured = [];
    const origSendCard = buttonEngine.sendInteractiveCard;
    buttonEngine.sendInteractiveCard = async (_s, _c, payload) => { captured.push(payload); return { key: { id: 'mock-card' } }; };
    const logs = [];
    const origLog = console.log;
    console.log = (...a) => { logs.push(a.join(' ')); };
    let drawerThumb = null;
    try {
        const { sock } = mockSock();
        await presentResults(sock, OWNER_CHAT, mockMessage('.xn Russian'), OWNER_KEY, {
            cmd: '.xn', site: 'xnxx', query: 'Russian', ranked: sampleResults(3), unmapped: [], queryText: 'Russian',
        });
        for (const d of drawers.values()) { drawerThumb = d.headerThumb; break; }
    } finally {
        console.log = origLog;
        buttonEngine.sendInteractiveCard = origSendCard;
        drawers.clear();
        askStore.resetForTests();
    }
    const line = logs.find((l) => l.includes('header thumb='));
    assert.ok(line, 'হেডার-থাম্ব লগ লাইন আসেনি: ' + JSON.stringify(logs));
    assert.ok(line.includes('thumb=banner18'), `thumb=banner18 হওয়া উচিত: ${line}`);
    assert.ok(line.includes(`bytes=${banner.length}`), `ব্যানার-বাইট থাকা উচিত: ${line}`);
    assert.ok(!line.includes('example.com'), 'লগে URL থাকবে না (প্রাইভেসি)');
    assert.ok(Buffer.isBuffer(drawerThumb) && drawerThumb.equals(banner), 'ড্রয়ারের হেডার-থাম্ব ব্যানার হওয়া উচিত');
    assert.ok(captured.length >= 1, 'ড্রয়ার কার্ড যাওয়া উচিত');
    assert.ok(captured[0].body.includes('৩০ মিনিটের মধ্যে'), 'কার্ডে মেয়াদের নোট থাকা উচিত');
});

// ── F6: স্ট্রিমিং — 1 GB থ্রেশহোল্ড ───────────────────────────────────────

test('MOVIEXN/F6-a: VIDEO_STREAM_MAX_MB = 1024 (Prime 2026-12-05 21:33)', () => {
    assert.equal(movieLink.VIDEO_STREAM_MAX_MB, 1024);
    assert.equal(movieLink.VIDEO_STREAM_MAX_BYTES, 1024 * 1000 * 1000);
    assert.equal(movieLink.VIDEO_SEND_MAX_BYTES, movieLink.VIDEO_STREAM_MAX_BYTES);
});

test('MOVIEXN/F6-b: 336 MB Leo-ফাইল 1 GB থ্রেশহোল্ডে ভিডিও হিসেবে যায় (faststart রিমাক্স + video/mp4)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moviexn-f6b-'));
    try {
        const fileName = 'Leo.2023.480p.mkv';
        const p = path.join(dir, fileName);
        // sparse ফাইল — stat-এ 335.8 MB, ডিস্কে প্রায় জায়গা নেয় না।
        fs.writeFileSync(p, Buffer.alloc(0));
        fs.truncateSync(p, 335800000);
        const { sock, calls } = mockSock();
        const stubLink = {
            VIDEO_STREAM_MAX_BYTES: 1024 * 1000 * 1000,
            VIDEO_SEND_MAX_BYTES: 1024 * 1000 * 1000,
            tierFor: (n) => (n <= 450 * 1024 * 1024 ? 1 : 2),
            fmtSizeDecimal: (n) => `${n} B`,
            resolveMovieFile: async (_slug, _q, { onStage } = {}) => {
                if (typeof onStage === 'function') { onStage('page'); onStage('link'); }
                return { title: 'Leo (2023) Hindi ORG', quality: '480p', sizeLabel: '349 MB', sizeBytes: 349000000, fileName, r2Url: 'https://example.com/x', turboUrl: '' };
            },
            downloadMovieFile: async (_url, { fileName: fn, onProgress } = {}) => {
                if (typeof onProgress === 'function') onProgress(335800000, 335800000);
                return { diskPath: p, sizeBytes: 335800000, contentType: 'video/x-matroska', cleanupFile: () => { try { fs.unlinkSync(p); } catch {} } };
            },
        };
        const stubApk = { preflightHead: async () => ({ sizeBytes: 349000000, acceptRanges: true, contentType: 'video/x-matroska' }) };
        // fake remux — আউটপুটও sparse (একই stat-সাইজ), কপির খরচ নেই।
        const stubFfmpeg = {
            ...fakeFfmpeg,
            probeContainer: async () => ({ format: 'matroska,webm', durationSec: 120, video: 'h264', audio: 'aac', width: 854, height: 480 }),
            remuxFaststart: async (input, output) => { fs.writeFileSync(output, Buffer.alloc(0)); fs.truncateSync(output, fs.statSync(input).size); },
        };
        movieCommand.__setTestDeps({ movieLink: stubLink, apkEngine: stubApk, progressEngine: null, buttonEngine: null, ffmpeg: stubFfmpeg });
        try {
            await movieCommand(sock, OWNER_CHAT, mockMessage('.movie get leo-2023-org-hindi 480p'));
        } finally {
            movieCommand.__setTestDeps({});
        }
        const vidCall = calls.find((c) => c.content && c.content.video);
        assert.ok(vidCall, '336 MB ফাইল 1 GB থ্রেশহোল্ডে ভিডিও হিসেবে যাওয়া উচিত');
        assert.ok(!calls.some((c) => c.content && c.content.document), 'document হিসেবে যাবে না');
        assert.equal(vidCall.content.mimetype, 'video/mp4', 'mime প্রোব-প্রমাণিত video/mp4 হওয়া উচিত');
        assert.ok(String(vidCall.content.fileName).endsWith('.mp4'), `ফাইলনাম .mp4 হওয়া উচিত: ${vidCall.content.fileName}`);
        assert.ok(vidCall.content.caption.includes('335.8 MB'), `ক্যাপশনে আসল সাইজ থাকা উচিত: ${vidCall.content.caption}`);
    } finally {
        movieCommand.__clearResendStore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
