'use strict';
/**
 * Maya v7.5 Unit 4 (§3) — universal progress state machine:
 *  (1) progressEngine — ৬ ধাপ (search/connect/download/merge/upload/done),
 *      মোট সাইজ অজানা থাকলে পালস অ্যানিমেশন, কখনো `⏳ 0 B` নয়;
 *  (2) ytdlp — --newline --progress --progress-template + লাইভ পার্স
 *      (VM-প্রোব করা আসল লাইন-ফরম্যাট) + fake-binary end-to-end টিক;
 *  (3) videoEngine/audioEngine/mediaResolve — yt-dlp টিক + merge-সংকেত;
 *  (4) tracker full flow — finally-তে auto-delete, কোনো টেক্সটে 0 B নেই;
 *  (5) wiring grep-guard — animator-ফলব্যাক বাদ, dl.js delegate-মাত্র।
 *
 * Mocked sock/streams + লোকাল HTTP নয় (fake yt-dlp binary + আসল
 * ffmpeg ক্লিপ, VM-এ)। WhatsApp-এ আসল চেহারা Prime-র লাইভ Self-Chat
 * টেস্টে প্রমাণ করতে হবে (VM টেস্ট শুধু টেক্সট/কল যাচাই করে)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v75u4-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;

const {
    STEPS,
    STEP_LABELS,
    pulseBar,
    shouldEdit,
    buildProgressText,
    createProgressTracker,
} = require('../lib/ui/progressEngine');
const ytdlp = require('../lib/ytdlp');
const ffmpeg = require('../lib/media/ffmpeg');
const videoEngine = require('../lib/media/videoEngine');
const mediaResolve = require('../lib/mediaResolve');

const CHAT = '8801711111111@s.whatsapp.net';
const VIDEO_URL = 'https://www.youtube.com/watch?v=0NFxcNheoLc';

let HAS_FFMPEG = false;

function makeClip(out, size) {
    const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=1`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', out], { stdio: 'ignore' });
    return r.status === 0;
}

/** Fake yt-dlp binary (Node script): --version জানে, -o ফাইলে 100KB
 *  লেখে, stdout-এ তিন প্রোগ্রেস লাইন ছাপে (VM-প্রোব ফরম্যাট)। */
function fakeYtDlpScript() {
    return [
        '#!/usr/bin/env node',
        "'use strict';",
        "const fs = require('node:fs');",
        "const args = process.argv.slice(2);",
        "if (args[0] === '--version') { console.log('2026.11.23'); process.exit(0); }",
        "const oi = args.indexOf('-o');",
        "const outTemplate = oi >= 0 ? args[oi + 1] : '';",
        "const out = outTemplate.replace('%(ext)s', 'mp4');",
        "process.stdout.write('  0.0%|1024|5242880|NA\\n');",
        "process.stdout.write(' 12.5%|655360|5242880|5469305.270511188\\n');",
        "process.stdout.write('100.0%|5242880|5242880|9122700.288870009\\n');",
        "fs.writeFileSync(out, Buffer.alloc(100000, 0x41));",
        'process.exit(0);',
        '',
    ].join('\n');
}

test.before(async () => {
    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
});

test.after(async () => {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

/** sock.sendMessage-এর কল রেকর্ড করে; edit/delete আলাদা করে চেনা যায়। */
function fakeSock() {
    const calls = [];
    return {
        calls,
        sendMessage: async (_chatId, msg, _opts) => {
            calls.push({ msg });
            if (msg.delete) return {};
            if (msg.edit) return { key: msg.edit };
            return { key: { id: 'new1', remoteJid: _chatId } };
        },
    };
}

// ---------------------------------------------------------------------------
// U4/1 — ৬ ধাপ + পালস (pure engine)
// ---------------------------------------------------------------------------

test('U4/1.1: STEPS — ডিরেক্টিভ §3-এর ৬ ধাপ, merge-লেবেল ঠিক', () => {
    assert.deepEqual([...STEPS], ['search', 'connect', 'download', 'merge', 'upload', 'done']);
    assert.equal(STEP_LABELS.search, '🔎 খোঁজা হচ্ছে');
    assert.equal(STEP_LABELS.connect, '⚡ স্ট্রিম কানেক্ট');
    assert.equal(STEP_LABELS.download, '⬇ ডাউনলোড চলছে');
    assert.equal(STEP_LABELS.merge, '🎬 HD মার্জ (FFmpeg)');
    assert.equal(STEP_LABELS.upload, '📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে');
    assert.equal(STEP_LABELS.done, 'সম্পন্ন');
});

test('U4/1.2: pulseBar — ১০ ঘরে ৪-ঘরের জানালা সরে, ৭ ফ্রেমের চক্র', () => {
    assert.equal(pulseBar(0), '▰▰▰▰▱▱▱▱▱▱');
    assert.equal(pulseBar(2), '▱▱▰▰▰▰▱▱▱▱');
    assert.equal(pulseBar(6), '▱▱▱▱▱▱▰▰▰▰');
    assert.equal(pulseBar(7), '▰▰▰▰▱▱▱▱▱▱', '৭ ফ্রেম পর চক্র ঘোরে');
    const frames = new Set([0, 1, 2, 3, 4, 5, 6].map((i) => pulseBar(i)));
    assert.equal(frames.size, 7, '৭টি আলাদা ফ্রেম');
    for (const f of frames) {
        assert.equal(f.length, 10);
        assert.equal([...f].filter((c) => c === '▰').length, 4, 'প্রতি ফ্রেমে ৪টি ভরা ঘর');
    }
});

test('U4/1.3: buildProgressText — মোট অজানা + ০ বাইটেও কখনো `0 B` নয়', () => {
    const zero = buildProgressText({ title: 'গান', step: 'download', received: 0, total: 0, elapsedSec: 3 });
    assert.ok(!zero.includes('0 B'), 'received=0-তেও 0 B নেই');
    assert.ok(!zero.includes('⏳'), '⏳ নেই');
    assert.ok(zero.includes('▰'), 'পালস ফ্রেম আছে');
    assert.match(zero, /ধাপ: ⬇ ডাউনলোড চলছে \(3\/6\)/);
    const some = buildProgressText({ title: 'গান', step: 'download', received: 12345678, total: 0, speedBps: 8600000, elapsedSec: 12 });
    assert.ok(!some.includes('0 B'), 'বাইট থাকলেও 0 B নেই');
    assert.match(some, /\*12\.3 MB\*/);
    assert.match(some, /⚡ 8\.6 MB\/s/);
    // পালস সময়ের সাথে এগোয় — দুই সময়ে দুই ফ্রেম।
    const f1 = buildProgressText({ step: 'download', received: 0, total: 0, elapsedSec: 0 });
    const f2 = buildProgressText({ step: 'download', received: 0, total: 0, elapsedSec: 3 });
    assert.notEqual(f1, f2, 'সময় বদলালে ফ্রেম বদলায়');
});

test('U4/1.4: shouldEdit — মোট অজানা থাকলে ২.৮s পেরোলেই এডিট, % গেট ছাড়া', () => {
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 3000, pct: 0, unknownTotal: true }), true, 'পালস: ২.৮s + pct ০ হলেও হ্যাঁ');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 1000, pct: 0, unknownTotal: true }), false, 'পালস: ২.৮s-এর ভেতরে নয়');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 3000, pct: 4 }), false, 'মোট জানা থাকলে পুরনো ৫% গেটই থাকে');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 3000, pct: 5 }), true, 'মোট জানা + ৫% হলে হ্যাঁ');
});

// ---------------------------------------------------------------------------
// U4/2 — yt-dlp প্রোগ্রেস টেমপ্লেট + পার্স + fake-binary end-to-end
// ---------------------------------------------------------------------------

test('U4/2.1: parseYtDlpProgressLine — VM-প্রোব করা আসল লাইন-ফরম্যাট', () => {
    // লোকাল HTTP সার্ভারে 5MB ফাইলে yt-dlp-র আসল আউটপুট (2026-12-02)।
    assert.deepEqual(ytdlp.parseYtDlpProgressLine('  0.0%|1024|5242880|NA'), {
        percent: 0, downloadedBytes: 1024, totalBytes: 5242880, speedBps: null,
    });
    assert.deepEqual(ytdlp.parseYtDlpProgressLine('  0.1%|7168|5242880|5469305.270511188'), {
        percent: 0.1, downloadedBytes: 7168, totalBytes: 5242880, speedBps: 5469305.270511188,
    });
    assert.deepEqual(ytdlp.parseYtDlpProgressLine('100.0%|5242880|5242880|9122700.288870009'), {
        percent: 100, downloadedBytes: 5242880, totalBytes: 5242880, speedBps: 9122700.288870009,
    });
    // মোট অজানা থাকলে total NA।
    assert.deepEqual(ytdlp.parseYtDlpProgressLine('  5.0%|1024|NA|NA'), {
        percent: 5, downloadedBytes: 1024, totalBytes: null, speedBps: null,
    });
    // প্রোগ্রেস লাইন নয় — null।
    assert.equal(ytdlp.parseYtDlpProgressLine('[download] Destination: /tmp/x.mp4'), null);
    assert.equal(ytdlp.parseYtDlpProgressLine('[Merger] Merging formats into "/tmp/x.mp4"'), null);
    assert.equal(ytdlp.parseYtDlpProgressLine(''), null);
    assert.equal(ytdlp.parseYtDlpProgressLine('Unknown|1024|5242880|NA'), null);
});

test('U4/2.2: builders — তিন ডাউনলোড-পথেই --newline --progress --progress-template', () => {
    const tpl = ytdlp.YTDLP_PROGRESS_TEMPLATE;
    assert.match(tpl, /^download:%\(progress\._percent_str\)s\|/);
    const audioArgs = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/x-%(ext)s', {});
    const videoArgs = ytdlp.buildYoutubeVideoArgs(VIDEO_URL, '/tmp/x.%(ext)s', { quality: '720p' });
    const scArgs = ytdlp.buildSoundCloudArgs('paisa', '/tmp/x-%(ext)s', {});
    for (const args of [audioArgs, videoArgs, scArgs]) {
        assert.ok(args.includes('--newline'), 'newline আছে');
        assert.ok(args.includes('--progress'), 'progress আছে');
        assert.ok(args.includes('--progress-template') && args.includes(tpl), 'template আছে');
    }
    assert.equal(audioArgs[audioArgs.length - 1], VIDEO_URL, 'audio: URL শেষে');
    assert.equal(videoArgs[videoArgs.length - 1], VIDEO_URL, 'video: URL শেষে');
    assert.equal(scArgs[scArgs.length - 1], 'scsearch1:paisa', 'soundcloud: কোয়েরি শেষে');
});

test('U4/2.3: downloadYouTubeVideo — fake yt-dlp binary স্ট্রিম করে onProgress-এ টিক দেয়', async () => {
    const prevPath = process.env.YTDLP_PATH;
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u4-fakebin-'));
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u4-out-'));
    const fakeBin = path.join(binDir, 'yt-dlp');
    fs.writeFileSync(fakeBin, fakeYtDlpScript(), { mode: 0o755 });
    process.env.YTDLP_PATH = fakeBin;
    try {
        const ticks = [];
        const r = await ytdlp.downloadYouTubeVideo(VIDEO_URL, {
            outDir, maxMb: 450, quality: '720p',
            onProgress: (a, b) => { ticks.push([a, b]); },
        });
        assert.equal(r.kind, 'file');
        assert.equal(r.provider, 'YtDlp');
        assert.equal(r.sizeBytes, 100000);
        assert.deepEqual(ticks, [
            [1024, 5242880],
            [655360, 5242880],
            [5242880, 5242880],
        ], 'তিন প্রোগ্রেস লাইন → তিন টিক, শেষ টিক ১০০%');
        try { await r.cleanupFile?.(); } catch {}
    } finally {
        if (prevPath === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prevPath;
        fs.rmSync(binDir, { recursive: true, force: true });
        fs.rmSync(outDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// U4/3 — engine: yt-dlp টিক + merge-সংকেত
// ---------------------------------------------------------------------------

test('U4/3.1: fetchVideo — yt-dlp primary onProgress পায়; ffmpeg ধাপে onStep("merge")', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const clip = path.join(TMP_ROOT, 'u4-clip720.mp4');
    assert.ok(makeClip(clip, '1280x720'), 'fixture clip বানানো গেল');
    const ytdlpCalls = [];
    const seenSteps = [];
    const deps = {
        ytdlpVideo: async (url, opts) => {
            ytdlpCalls.push(opts);
            return { kind: 'file', filePath: clip, sizeBytes: fs.statSync(clip).size, provider: 'YtDlp', title: 'u4' };
        },
        probeVideo: async () => ({ width: 1280, height: 720 }),
    };
    const r = await videoEngine.fetchVideo({
        url: VIDEO_URL, quality: '720p', title: 'u4',
        deps,
        onProgress: () => {},
        onStep: (s) => { seenSteps.push(s); },
    });
    try {
        assert.equal(typeof ytdlpCalls[0]?.onProgress, 'function', 'ytdlp primary onProgress পায়');
        assert.ok(seenSteps.includes('merge'), 'ffmpeg ধাপে merge-সংকেত আসে');
        assert.equal(r.quality, '720p');
    } finally {
        try { await r.cleanupFile?.(); } catch {}
    }
});

test('U4/3.2: mediaResolve — আসল YtDlp পথের টিক onProgress-এ ফরওয়ার্ড হয়', async () => {
    // deps.ytdlp স্টাব কোনো আর্গ পায় না (runner কল-চুক্তি) — তাই
    // আসল পথটাই চালানো হয়: YTDLP_PATH-এ fake binary, Samplecut
    // স্টাব দ্রুত ব্যর্থ হয়, Wave-এ YtDlp জেতে।
    const prevPath = process.env.YTDLP_PATH;
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u4-fakebin-'));
    const fakeBin = path.join(binDir, 'yt-dlp');
    fs.writeFileSync(fakeBin, fakeYtDlpScript(), { mode: 0o755 });
    process.env.YTDLP_PATH = fakeBin;
    try {
        const ticks = [];
        const r = await mediaResolve.resolveAudio(VIDEO_URL, {
            title: 't',
            deps: { samplecut: async () => { throw new Error('skip'); } },
            totalBudgetMs: 30000,
            onProgress: (a, b) => { ticks.push([a, b]); },
        });
        assert.equal(r.provider, 'YtDlp');
        assert.deepEqual(ticks, [
            [1024, 5242880],
            [655360, 5242880],
            [5242880, 5242880],
        ], 'আসল yt-dlp পথের টিক resolveAudio-র onProgress-এ আসে');
        try { await r.cleanupFile?.(); } catch {}
    } finally {
        if (prevPath === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prevPath;
        fs.rmSync(binDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// U4/4 — tracker full flow: ৬ ধাপ → finally auto-delete, কোথাও 0 B নেই
// ---------------------------------------------------------------------------

test('U4/4.1: tracker — search → connect → pulse → merge → upload → finish (delete)', async () => {
    const sock = fakeSock();
    let now = 1000000;
    const tracker = createProgressTracker(sock, CHAT, { title: 'Banjaara', now: () => now });
    assert.equal(tracker.step, 'search');
    await tracker.start('search');
    assert.equal(sock.calls.length, 1);
    assert.match(sock.calls[0].msg.text, /🔎 খোঁজা হচ্ছে \(1\/6\)/);

    await tracker.setStep('connect');
    assert.equal(tracker.step, 'connect');
    assert.match(sock.calls[1].msg.text, /⚡ স্ট্রিম কানেক্ট \(2\/6\)/);

    // মোট অজানা + ০ বাইট: ২.৮s পর টিক → পালস এডিট, 0 B নয়।
    now += 3000;
    await tracker.tick(0, 0);
    assert.equal(sock.calls.length, 3, 'পালস: ২.৮s পেরোলে এডিট হয়');
    assert.ok(!sock.calls[2].msg.text.includes('0 B'), 'পালস-টেক্সটে 0 B নেই');
    assert.ok(sock.calls[2].msg.text.includes('▰'), 'পালস ফ্রেম আছে');
    const pulse1 = sock.calls[2].msg.text;

    // বাইট আসতে শুরু করল: *12.3 MB* + গতি, তবু বার নয় (মোট অজানা)।
    now += 3000;
    await tracker.tick(12345678, 0);
    assert.equal(sock.calls.length, 4);
    assert.match(sock.calls[3].msg.text, /\*12\.3 MB\*/);
    assert.ok(!sock.calls[3].msg.text.includes('0 B'));
    assert.notEqual(sock.calls[3].msg.text, pulse1, 'পালস এগিয়েছে');

    // merge-ধাপ: ffmpeg মার্জ।
    await tracker.setStep('merge');
    assert.equal(tracker.step, 'merge');
    assert.match(sock.calls[4].msg.text, /🎬 HD মার্জ \(FFmpeg\) \(4\/6\)/);

    // upload → finish() = delete; দ্বিতীয়বার no-op।
    await tracker.uploading();
    assert.match(sock.calls[5].msg.text, /📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে \(5\/6\)/);
    assert.equal(await tracker.finish(), true);
    assert.deepEqual(sock.calls[6].msg.delete, { id: 'new1', remoteJid: CHAT });
    assert.equal(await tracker.finish(), false);
    assert.equal(sock.calls.length, 7);
    for (const c of sock.calls) {
        if (c.msg.text) {
            assert.ok(!c.msg.text.includes('0 B'), 'কোনো স্ট্যাটাস-টেক্সটে 0 B নেই');
            assert.ok(!c.msg.text.includes('✅'), 'কোনো স্ট্যাটাস-টেক্সটে আগেভাগের ✅ নেই');
        }
    }
});

// ---------------------------------------------------------------------------
// U4/5 — wiring grep-guard: animator-ফলব্যাক বাদ, dl.js delegate-মাত্র
// ---------------------------------------------------------------------------

test('U4/5.1: animator-ফলব্যাক বাদ — play/video/apk-তে animator-কল/statusMsg নেই', () => {
    const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    for (const rel of ['commands/play.js', 'commands/video.js', 'commands/apk.js']) {
        const src = read(rel);
        assert.ok(!src.includes('createLiveAnimator('), `${rel}: animator তৈরি নেই`);
        assert.ok(!src.includes('anim.finish'), `${rel}: early-✅ finish নেই`);
        assert.ok(!src.includes('anim.fail'), `${rel}: animator fail-ফলব্যাক নেই`);
        assert.ok(!src.includes('anim?.stop'), `${rel}: animator stop নেই`);
        assert.ok(!src.includes('statusMsg?.'), `${rel}: statusMsg-এডিট নেই`);
        assert.ok(!src.includes('let statusMsg'), `${rel}: statusMsg ঘোষণা নেই`);
        assert.ok(!src.includes('✅ অ্যাপ পাওয়া গেছে'), `${rel}: early-✅ টেক্সট নেই`);
        assert.match(src, /createProgressTracker/, `${rel}: tracker আছে`);
        assert.match(src, /tracker\.finish\(\)/, `${rel}: finally-তে tracker.finish`);
    }
    assert.match(read('commands/video.js'), /tracker\.start\('connect'\)/, 'video: connect-ধাপ থেকে শুরু');
    assert.match(read('commands/video.js'), /onStep: tracker \?/, 'video: onStep থ্রেড করে');
    assert.match(read('commands/apk.js'), /tracker\.start\('search'\)/, 'apk: search-ধাপ থেকে শুরু');
    assert.match(read('commands/apk.js'), /tracker\.setStep\('download'\)/, 'apk: download-ধাপে যায়');
    assert.match(read('lib/media/videoEngine.js'), /onStep = null/, 'videoEngine: fetchVideo onStep নেয়');
    assert.match(read('lib/media/videoEngine.js'), /step\('merge'\)/, 'videoEngine: ffmpeg ধাপে merge-সংকেত');
    assert.match(read('lib/mediaResolve.js'), /downloadYouTubeAudio\(u, \{ timeoutMs: 30000, fetchImpl, onProgress, signal \}\)/, 'mediaResolve: YtDlp-তে onProgress যায়');
    assert.match(read('lib/mediaResolve.js'), /downloadSoundCloud\(title, \{ timeoutMs: 40000, fetchImpl, onProgress \}\)/, 'mediaResolve: SoundCloud-এ onProgress যায়');
});

test('U4/5.2: dl.js — নিজের প্রোগ্রেস কোড নেই, delegate-র ট্র্যাকারই চলে', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'dl.js'), 'utf8');
    assert.ok(!src.includes('progressEngine'), 'dl.js-এ নিজের ট্র্যাকার নেই');
    assert.ok(!src.includes('createProgressTracker'), 'dl.js-এ নিজের ট্র্যাকার নেই');
    assert.ok(!src.includes('createLiveAnimator'), 'dl.js-এ animator নেই');
    assert.match(src, /resolveModFn\('play'/, 'YouTube mp3 → play (ট্র্যাকার play-র)');
    assert.match(src, /resolveModFn\('video'/, 'YouTube video → video (ট্র্যাকার video-র)');
});
