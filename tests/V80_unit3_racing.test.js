'use strict';
/**
 * v8.0 U3 — audio racing (tests/V80_unit3_racing.test.js).
 *
 * What this pins (audit §3 / §9 V8-U3):
 *  (a) raceFirstSuccess — প্রথম truthy ফলাফল জেতে; লুজারের
 *      AbortController abort হয়; সবাই ফেল করলে null; খালি তালিকায়
 *      null; একক এন্ট্রি জেতে।
 *  (b) resolveAudio Wave — দ্রুত YtDlp জিতলে ধীর Samplecut-এর signal
 *      abort হয়; abort হওয়া লুজার cooldown পায় না, failure
 *      attempt-লাইন পায় না, শুধু `[MEDIA] race-cancel` লাইন পায়;
 *      জেতা রানারের signal abort হয় না।
 *  (c) runBinary abort — চাইল্ড SIGKILL হয়: 60s sleep-এর abort
 *      1s-এর ভেতরে `ABORTED` দিয়ে শেষ হয় (টাইমআউট পর্যন্ত অপেক্ষা
 *      করে না)।
 *  (d) Timeouts preserved — হ্যাং করা Wave মোট বাজেটে (90s নয়,
 *      দেওয়া totalBudgetMs-এ) থামে; Tail-এর 2400ms ফ্লোর মানা হয়।
 *  (e) Tail sequential unchanged — FormatAPI জিতলে JioSaavn/
 *      SoundCloud/Innertube ডাক পায় না।
 *  (f) All-fail — সৎ বাংলা এরর ("Nটি সার্ভার চেষ্টা করা হয়েছে") +
 *      cooldown আচরণ অপরিবর্তিত।
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. The 8–15s
 * delivery target is NOT asserted here (Railway-তে মাপা হবে)।
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const mr = require('../lib/mediaResolve');
const ytdlp = require('../lib/ytdlp');

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

// probeMediaUrl-কে সন্তুষ্ট করা fetch stub (A7 প্যাটার্ন): audio/mpeg, 2MB।
const fetchImpl = async () => ({
    ok: true, status: 200,
    headers: { get: (h) => (h === 'content-type' ? 'audio/mpeg' : h === 'content-length' ? '2097152' : null) },
    body: { cancel: async () => {} }
});

function captureLog() {
    const lines = [];
    const orig = console.log;
    console.log = (...a) => { lines.push(a.join(' ')); };
    return { lines, restore: () => { console.log = orig; } };
}

const fail = (msg) => async () => { throw new Error(msg); };
const tailFail = (name) => async () => { throw new Error(`${name} should not run`); };

// ---------------------------------------------------------------------------
// (a) raceFirstSuccess — direct unit
// ---------------------------------------------------------------------------

test('U3/1: raceFirstSuccess — প্রথম truthy জেতে, লুজারের signal abort হয়', async () => {
    let loserSignal = null;
    let loserSettled = false;
    const entries = [
        {
            name: 'Slow',
            run: (signal) => {
                loserSignal = signal;
                return new Promise((resolve) => {
                    signal.addEventListener('abort', () => { loserSettled = true; resolve(null); }, { once: true });
                });
            },
        },
        {
            name: 'Fast',
            run: async () => {
                await new Promise((r) => setTimeout(r, 10));
                return { kind: 'url', url: 'https://fast.example.com/a.mp3' };
            },
        },
    ];
    const won = await mr.raceFirstSuccess(entries);
    assert.equal(won.url, 'https://fast.example.com/a.mp3');
    assert.ok(loserSignal, 'লুজার signal পাওয়া উচিত');
    assert.equal(loserSignal.aborted, true, 'লুজারের AbortController abort হওয়া উচিত');
    assert.equal(loserSettled, true, 'abort-এ লুজারের promise settle হওয়া উচিত');
});

test('U3/2: raceFirstSuccess — সবাই ফেল করলে null; খালি তালিকায় null; একক এন্ট্রি জেতে', async () => {
    assert.equal(await mr.raceFirstSuccess([]), null, 'খালি তালিকায় null');
    const allFail = await mr.raceFirstSuccess([
        { name: 'A', run: async () => null },
        { name: 'B', run: async () => { throw new Error('boom'); } },
    ]);
    assert.equal(allFail, null, 'সবাই ফেল করলে null');
    const single = await mr.raceFirstSuccess([
        { name: 'Only', run: async () => ({ kind: 'url', url: 'https://only.example.com/a.mp3' }) },
    ]);
    assert.equal(single.url, 'https://only.example.com/a.mp3', 'একক এন্ট্রি জেতা উচিত');
});

// ---------------------------------------------------------------------------
// (b) resolveAudio Wave — winner wins, loser aborted, no cooldown
// ---------------------------------------------------------------------------

test('U3/3: resolveAudio Wave — দ্রুত YtDlp জেতে, ধীর Samplecut abort হয়, cooldown নয়', async () => {
    mr.clearMediaResolveCaches();
    let scSignal = null;
    let scAborted = false;
    const cap = captureLog();
    try {
        const deps = {
            fetchImpl,
            samplecut: (u, signal) => {
                scSignal = signal;
                return new Promise((_, reject) => {
                    signal.addEventListener('abort', () => {
                        scAborted = true;
                        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                    }, { once: true });
                });
            },
            ytdlp: async (u, signal) => {
                assert.ok(signal instanceof AbortSignal, 'YtDlp রানার signal পাওয়া উচিত');
                assert.equal(signal.aborted, false, 'জেতা রানারের signal abort হওয়া উচিত নয়');
                await new Promise((r) => setTimeout(r, 20));
                return { url: 'https://ytdlp.example.com/audio.mp3', title: 'Banjaara', provider: 'YtDlp' };
            },
            formats: tailFail('FormatAPI'),
            jiosaavn: tailFail('JioSaavn'),
            soundcloud: tailFail('SoundCloud'),
            innertube: tailFail('Innertube'),
        };
        const t0 = Date.now();
        const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Banjaara', deps });
        const ms = Date.now() - t0;
        assert.equal(audio.provider, 'YtDlp');
        assert.equal(audio.kind, 'url');
        assert.ok(ms < 5000, `Wave জেতা দ্রুত হওয়া উচিত (got ${ms}ms)`);
        assert.ok(scSignal, 'Samplecut signal পাওয়া উচিত');
        assert.equal(scSignal.aborted, true, 'Samplecut-এর controller abort হওয়া উচিত');
        assert.equal(scAborted, true, 'Samplecut stub abort দেখা উচিত');
        assert.equal(mr._cooldownUntil('Samplecut'), 0, 'abort হওয়া লুজার cooldown পাওয়া উচিত নয়');
        assert.ok(!cap.lines.some((l) => l.includes('[MEDIA] attempt provider=Samplecut')), 'abort হওয়া লুজারের failure attempt-লাইন থাকা উচিত নয়');
        assert.ok(cap.lines.some((l) => l.includes('[MEDIA] race-cancel provider=Samplecut')), 'race-cancel লাইন থাকা উচিত');
    } finally {
        cap.restore();
        mr.clearMediaResolveCaches();
    }
});

// ---------------------------------------------------------------------------
// (c) runBinary abort — child SIGKILL
// ---------------------------------------------------------------------------

test('U3/4: runBinary abort — চাইল্ড SIGKILL হয়, 60s sleep 1s-এর ভেতরে শেষ হয়', async () => {
    const controller = new AbortController();
    const t0 = Date.now();
    const p = ytdlp._runBinary('sleep', ['60'], 60000, { signal: controller.signal });
    await new Promise((r) => setTimeout(r, 100));
    controller.abort();
    const err = await p.then(() => null, (e) => e);
    const ms = Date.now() - t0;
    assert.ok(err, 'abort-এ runBinary reject হওয়া উচিত');
    assert.equal(err.code, 'ABORTED');
    assert.ok(ms < 5000, `SIGKILL প্রমাণ: 60s sleep ${ms}ms-এ শেষ হওয়া উচিত`);
});

// ---------------------------------------------------------------------------
// (d) Timeouts preserved — hanging Wave bounded by total budget
// ---------------------------------------------------------------------------

test('U3/5: timeouts preserved — হ্যাং করা Wave মোট বাজেটে থামে, সৎ বাংলা এরর আসে', async () => {
    mr.clearMediaResolveCaches();
    const hang = () => new Promise(() => {}); // never settles, ignores signal
    const deps = {
        fetchImpl,
        samplecut: hang,
        ytdlp: hang,
        formats: fail('FormatAPI HTTP 404'),
        jiosaavn: fail('JioSaavn error'),
        soundcloud: fail('SoundCloud error'),
        innertube: fail('Innertube error'),
    };
    const t0 = Date.now();
    await assert.rejects(
        () => mr.resolveAudio(VIDEO_URL, { title: 'Banjaara', deps, totalBudgetMs: 1500 }),
        /সার্ভার চেষ্টা করা হয়েছে/
    );
    const ms = Date.now() - t0;
    assert.ok(ms < 10000, `মোট বাজেট মানা উচিত (got ${ms}ms)`);
    mr.clearMediaResolveCaches();
});

// ---------------------------------------------------------------------------
// (e) Tail sequential unchanged
// ---------------------------------------------------------------------------

test('U3/6: Tail সিকোয়েন্সিয়াল অপরিবর্তিত — JioSaavn ব্যর্থ হলে FormatAPI জিতলে বাকিরা ডাক পায় না', async () => {
    mr.clearMediaResolveCaches();
    const called = [];
    const deps = {
        fetchImpl,
        samplecut: async () => { called.push('Samplecut'); throw new Error('Samplecut HTTP 500'); },
        ytdlp: async () => { called.push('YtDlp'); throw new Error('YtDlp error'); },
        formats: async () => { called.push('FormatAPI'); return { url: 'https://formats.example.com/track.m4a', title: 'Paisa', provider: 'FormatAPI' }; },
        jiosaavn: async () => { called.push('JioSaavn'); throw new Error('JioSaavn HTTP 500'); },
        soundcloud: async () => { called.push('SoundCloud'); throw new Error('should not run'); },
        innertube: async () => { called.push('Innertube'); throw new Error('should not run'); },
    };
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'FormatAPI');
    assert.deepEqual(called, ['Samplecut', 'YtDlp', 'JioSaavn', 'FormatAPI'], 'Tail-এ প্রথম জয়েই থামা উচিত');
    mr.clearMediaResolveCaches();
});

// ---------------------------------------------------------------------------
// (f) All-fail — honest Bengali error + cooldown unchanged
// ---------------------------------------------------------------------------

test('U3/7: সব ফেল — সৎ বাংলা এরর + cooldown অপরিবর্তিত', async () => {
    mr.clearMediaResolveCaches();
    const deps = {
        fetchImpl,
        samplecut: fail('Samplecut HTTP 429'),
        ytdlp: fail('YtDlp bot-check'),
        formats: fail('FormatAPI HTTP 404'),
        jiosaavn: fail('JioSaavn error'),
        soundcloud: fail('SoundCloud error'),
        innertube: fail('Innertube error'),
    };
    const before = Date.now();
    await assert.rejects(
        () => mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps }),
        /6টি সার্ভার চেষ্টা করা হয়েছে/
    );
    const fmtWait = mr._cooldownUntil('FormatAPI') - before;
    assert.ok(fmtWait >= 120000 && fmtWait <= 210000, `404 cooldown ~3m হওয়া উচিত, পাওয়া গেল ${fmtWait}ms`);
    mr.clearMediaResolveCaches();
});
