'use strict';
/**
 * Maya — .play Railway pipeline tests (lib/mediaResolve + lib/ytdlp +
 * lib/jiosaavn + backupAI formats-first).
 *
 * .play স্থায়ী ফিক্স (2026-12-01): Wave [Samplecut, YtDlp] 30s →
 * Tail [Formats, JioSaavn, SoundCloud, Innertube], মোট 90s; মৃত wrapper
 * বাদ; প্রতিটি চেষ্টায় [MEDIA] লগ; 16MB গার্ড; formats-first।
 * v6.0 Unit 4: YTDL (ytdl-core) উঠে গেছে — চেইন এখন ৬ প্রোভাইডার।
 *
 * Unit টেস্টগুলো mocked (কোনো লাইভ নেটওয়ার্ক নয়) — প্রোভাইডার
 * deps দিয়ে স্টাব করা হয়, প্রোব fetchImpl দিয়ে স্টাব করা হয়।
 * শেষ টেস্টটি LIVE: আসল সার্চ + আসল রিজল্ভ (.play paisa) —
 * আসল অডিও পেলোড >100KB হতে হবে।
 *
 * AUDIT-FIX (2026-12-01, item 3 — CI gate split): LIVE টেস্টটি মূল
 * CI গেটে চলে না — GitHub Actions-এর IP থেকে third-party সার্ভারগুলো
 * ফ্লেকি হয় বলে deploy আটকে যেত। LIVE টেস্ট শুধু তখনই চলে যখন
 * `MAYA_LIVE_SMOKE=1` env var সেট করা থাকে (আলাদা scheduled smoke-test
 * জব — দেখো CI-GATE-SPLIT-FRAGMENT.md)। ডিফল্টে test skip হয়, গেট
 * দুর্বল হয় না — PIPE/17 + PIPE/18 flake-guard ইউনিট টেস্ট মূল
 * সুইটেই থাকে।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Module = require('node:module');

// AUDIT-FIX (2026-12-01, item 3): LIVE smoke টেস্টের গেট — শুধু
// MAYA_LIVE_SMOKE=1 সেট থাকলে চলে (scheduled smoke-test জব থেকে)।
const LIVE_SMOKE = process.env.MAYA_LIVE_SMOKE === '1';

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

// --- Load without node_modules: inert fakes for yt-search/axios.
const fakeAxios = {
    create: () => fakeAxios,
    get: async () => { throw new Error('axios stubbed: no live network in tests'); },
    post: async () => { throw new Error('axios stubbed: no live network in tests'); }
};
const fakeYts = async () => { throw new Error('yt-search stubbed: no live network in tests'); };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'yt-search' || request === 'axios') {
        // node_modules থাকলে আসল মডিউল (LIVE টেস্টে fallback কাজ করবে);
        // না থাকলে inert fake (unit টেস্ট লোড হবে)।
        try { return origLoad.call(this, request, parent, isMain); } catch {}
    }
    if (request === 'yt-search') return fakeYts;
    if (request === 'axios') return fakeAxios;
    return origLoad.call(this, request, parent, isMain);
};
const mr = require('../lib/mediaResolve');
const backupAI = require('../lib/backupAI');
const ytdlp = require('../lib/ytdlp');
const jiosaavn = require('../lib/jiosaavn');
const playCommand = require('../commands/play');
Module._load = origLoad;

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const AUDIO_URL = 'https://cdn.example.com/audio.mp3';
const GOOGLEVIDEO_URL = 'https://rr1---sn-abc.googlevideo.com/videoplayback?expire=1&sig=XYZ';

// --- স্টাব helpers ---
const calls = {};
function failFast(name) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        throw new Error(`${name} down`);
    };
}
function succeedUrl(name, url = AUDIO_URL, delayMs = 0) {
    return async () => {
        calls[name] = (calls[name] || 0) + 1;
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        return { url, title: `${name} track`, provider: name };
    };
}

let samplecutMode = 'fail'; // 'fail' | 'ok'
let probeSizeMb = 1; // প্রোব-স্টাবের রিপোর্ট করা সাইজ (MB)
function installFetchStub() {
    return async (url, opts) => {
        const u = String(url);
        if (u.includes('/v1/downloads')) {
            calls.Samplecut = (calls.Samplecut || 0) + 1;
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                body: { cancel: async () => {} },
                json: async () => (samplecutMode === 'ok'
                    ? { download_url: AUDIO_URL, title: 'Samplecut track' }
                    : {})
            };
        }
        return {
            ok: true,
            status: 200,
            headers: {
                get: (h) => {
                    const k = String(h).toLowerCase();
                    if (k === 'content-type') return 'audio/mpeg';
                    // সাইজ শুধু Samplecut-এর URL-এর জন্য বড় দেখায়; অন্য URL 1MB।
                    if (k === 'content-length') return String(Math.round((u.includes('cdn.example.com') ? probeSizeMb : 1) * 1024 * 1024));
                    return null;
                }
            },
            body: { cancel: async () => {} },
            json: async () => ({})
        };
    };
}

function baseDeps(overrides = {}) {
    const fetchImpl = installFetchStub();
    return {
        fetchImpl,
        samplecut: samplecutMode === 'ok'
            ? async () => {
                calls.Samplecut = (calls.Samplecut || 0) + 1;
                return { url: AUDIO_URL, title: 'Samplecut track', provider: 'Samplecut' };
            }
            : failFast('Samplecut'),
        ytdlp: failFast('YtDlp'),
        formats: failFast('FormatAPI'),
        jiosaavn: failFast('JioSaavn'),
        soundcloud: failFast('SoundCloud'),
        innertube: failFast('Innertube'),
        ...overrides
    };
}

function resetCalls() {
    for (const k of Object.keys(calls)) delete calls[k];
    samplecutMode = 'fail';
    probeSizeMb = 1;
    mr.clearMediaResolveCaches();
    playCommand.clearPlayCaches();
}

test.beforeEach(() => { resetCalls(); });

// ===========================================================================
// §1 — চেইন গঠন: wave/tail তালিকা + _playfix হুক
// ===========================================================================
test('PIPE/1: _playfix তালিকা — wave [Samplecut, YtDlp], tail [JioSaavn, FormatAPI, SoundCloud, Innertube], demoted খালি', () => {
    assert.deepEqual(playCommand._playfix.WAVE_PROVIDER_NAMES, ['Samplecut', 'YtDlp']);
    assert.deepEqual(playCommand._playfix.TAIL_PROVIDER_NAMES, ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube']);
    assert.deepEqual(playCommand._playfix.DEMOTED_PROVIDER_NAMES, []);
    assert.equal(playCommand._playfix.WAVE_TIMEOUT_MS, 30000);
    assert.equal(mr.TOTAL_BUDGET_MS, 90000);
});

// ===========================================================================
// §2 — Wave জয় + Tail ফলব্যাক + সব-ব্যর্থ সৎ এরর
// ===========================================================================
test('PIPE/2: wave জয় — Samplecut দ্রুত জেতে, YtDlp-ও চেষ্টা হয়', async () => {
    samplecutMode = 'ok';
    const deps = baseDeps({});
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.kind, 'url');
    assert.equal(audio.provider, 'Samplecut');
    assert.equal(audio.url, AUDIO_URL);
    assert.equal(calls.Samplecut, 1);
    assert.equal(calls.YtDlp, 1);
    assert.equal(calls.FormatAPI || 0, 0, 'wave জয়ে tail চলবে না');
});

test('PIPE/3: wave ব্যর্থ → tail-এর Formats জেতে', async () => {
    const deps = baseDeps({ formats: succeedUrl('FormatAPI') });
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'FormatAPI');
    assert.equal(audio.url, AUDIO_URL);
    assert.equal(calls.Samplecut, 1);
    assert.equal(calls.YtDlp, 1);
    assert.equal(calls.FormatAPI, 1);
    assert.equal(calls.JioSaavn, 1, 'Tail-এ JioSaavn আগে চেষ্টা হয়, ব্যর্থ হলে Formats জেতে');
});

test('PIPE/4: tail ক্রম — JioSaavn ব্যর্থ হলে Formats, তারপর SoundCloud', async () => {
    const order = [];
    const track = (name, fn) => async (...a) => { order.push(name); return fn(...a); };
    const deps = baseDeps({
        formats: track('FormatAPI', failFast('FormatAPI')),
        jiosaavn: track('JioSaavn', failFast('JioSaavn')),
        soundcloud: track('SoundCloud', succeedUrl('SoundCloud'))
    });
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'SoundCloud');
    assert.deepEqual(order, ['JioSaavn', 'FormatAPI', 'SoundCloud']);
});

test('PIPE/5: সব ব্যর্থ → সৎ এরর, 6টি সার্ভার + প্রতিটির কারণ', async () => {
    const deps = baseDeps({});
    await assert.rejects(
        () => mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps }),
        (err) => {
            const m = String(err?.message || '');
            assert.match(m, /6টি সার্ভার চেষ্টা করা হয়েছে/);
            assert.match(m, /আবার চেষ্টা করো/);
            for (const name of ['Samplecut', 'YtDlp', 'FormatAPI', 'JioSaavn', 'SoundCloud', 'Innertube']) {
                assert.match(m, new RegExp(name), `এররে ${name}-এর কারণ থাকা উচিত`);
            }
            return true;
        }
    );
    for (const name of ['Samplecut', 'YtDlp', 'FormatAPI', 'JioSaavn', 'SoundCloud']) {
        assert.equal(calls[name], 1, `${name} ঠিক একবার চেষ্টা হওয়া উচিত`);
    }
});

test('PIPE/6: file ফলাফল — YtDlp ফাইল দিলে kind file + cleanup হুক', async () => {
    let cleaned = false;
    const deps = baseDeps({
        ytdlp: async () => {
            calls.YtDlp = (calls.YtDlp || 0) + 1;
            return {
                kind: 'file', filePath: '/tmp/maya-test-audio.m4a', mime: 'audio/mp4',
                sizeBytes: 200000, provider: 'YtDlp', title: 'Test track',
                cleanupFile: async () => { cleaned = true; }
            };
        }
    });
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.kind, 'file');
    assert.equal(audio.filePath, '/tmp/maya-test-audio.m4a');
    assert.equal(audio.sizeBytes, 200000);
    assert.equal(typeof audio.cleanupFile, 'function');
    await audio.cleanupFile();
    assert.equal(cleaned, true);
});

// ===========================================================================
// §3 — per-attempt [MEDIA] লগের আকৃতি
// ===========================================================================
test('PIPE/7: প্রতিটি চেষ্টায় [MEDIA] attempt লগ — provider/status/ms আকৃতি', async () => {
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.join(' ')); };
    try {
        const deps = baseDeps({ formats: succeedUrl('FormatAPI') });
        await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    } finally {
        console.log = origLog;
    }
    const attempts = lines.filter((l) => l.startsWith('[MEDIA] attempt '));
    assert.ok(attempts.length >= 3, `কমপক্ষে 3টি attempt লগ থাকা উচিত, পাওয়া গেল ${attempts.length}: ${attempts.join(' | ')}`);
    for (const l of attempts) {
        // AUDIT-FIX (2026-12-01, item 4): ব্যর্থ লাইনে ` reason=<detail>` যুক্ত
        // হয় (সফল লাইন আগের মতোই) — regex ঐচ্ছিক reason স্বীকার করে।
        assert.match(l, /^\[MEDIA\] attempt provider=\S+ status=(ok|HTTP \d{3}|timeout|dns|error) ms=\d+( reason=.+)?$/, `লগ আকৃতি ভুল: ${l}`);
    }
    assert.ok(attempts.some((l) => l.includes('provider=Samplecut status=error')), 'Samplecut-এর error লগ থাকা উচিত');
    assert.ok(attempts.some((l) => l.includes('provider=FormatAPI status=ok')), 'Formats-এর ok লগ থাকা উচিত');
});

// ===========================================================================
// §4 — 16MB সাইজ গার্ড
// ===========================================================================
test('PIPE/8: 16MB-এর বড় URL প্রোব-ব্যর্থ → পরের প্রোভাইডার চেষ্টা হয়', async () => {
    samplecutMode = 'ok';
    probeSizeMb = 17;
    const deps = baseDeps({ formats: succeedUrl('FormatAPI', 'https://formats.example.com/track.m4a') });
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'FormatAPI', '17MB Samplecut বাতিল হয়ে Formats জেতা উচিত');
    assert.equal(calls.Samplecut, 1);
});

test('PIPE/9: 16MB-এর বড় ফাইল ফলাফল বাতিল + cleanup হয়', async () => {
    let cleaned = false;
    const deps = baseDeps({
        ytdlp: async () => ({
            kind: 'file', filePath: '/tmp/maya-big.m4a', mime: 'audio/mp4',
            sizeBytes: 17 * 1024 * 1024, provider: 'YtDlp', title: 'Big',
            cleanupFile: async () => { cleaned = true; }
        }),
        formats: succeedUrl('FormatAPI')
    });
    const audio = await mr.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'FormatAPI');
    assert.equal(cleaned, true, 'বড় ফাইল মুছে ফেলা উচিত');
});

// ===========================================================================
// §5 — JioSaavn পার্স (fixture)
// ===========================================================================
test('PIPE/10: JioSaavn — 320kbps পছন্দ (v5.5-A §2), 160/96 ফলব্যাক, শিরোনামসহ', async () => {
    const payload = {
        success: true,
        data: {
            results: [{
                id: 'x1', name: 'Paisa',
                downloadUrl: [
                    { quality: '96kbps', url: 'https://cdn.saavn.example/96.mp3' },
                    { quality: '320kbps', url: 'https://cdn.saavn.example/320.mp3' },
                    { quality: '160kbps', url: 'https://cdn.saavn.example/160.mp3' }
                ]
            }]
        }
    };
    const fetchStub = async () => ({
        ok: true, status: 200,
        json: async () => payload
    });
    const r = await jiosaavn.searchAudio('Paisa', { fetchImpl: fetchStub });
    assert.equal(r.url, 'https://cdn.saavn.example/320.mp3', 'v5.5-A §2: 320kbps first');
    assert.equal(r.title, 'Paisa');
    assert.equal(r.provider, 'JioSaavn');
    // Fallback order: 320 missing → 160, then 96.
    const no320 = JSON.parse(JSON.stringify(payload));
    no320.data.results[0].downloadUrl = no320.data.results[0].downloadUrl.filter((d) => d.quality !== '320kbps');
    const fetchNo320 = async () => ({ ok: true, status: 200, json: async () => no320 });
    const r2 = await jiosaavn.searchAudio('Paisa', { fetchImpl: fetchNo320 });
    assert.equal(r2.url, 'https://cdn.saavn.example/160.mp3', '320 missing → 160');
    const only96 = JSON.parse(JSON.stringify(payload));
    only96.data.results[0].downloadUrl = only96.data.results[0].downloadUrl.filter((d) => d.quality === '96kbps');
    const fetch96 = async () => ({ ok: true, status: 200, json: async () => only96 });
    const r3 = await jiosaavn.searchAudio('Paisa', { fetchImpl: fetch96 });
    assert.equal(r3.url, 'https://cdn.saavn.example/96.mp3', 'only 96 → 96');
});

test('PIPE/11: JioSaavn — ফলাফল না থাকলে / HTTP এররে throw', async () => {
    const emptyFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { results: [] } }) });
    await assert.rejects(() => jiosaavn.searchAudio('zzzqqq', { fetchImpl: emptyFetch }), /no songs/);
    const errFetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    await assert.rejects(() => jiosaavn.searchAudio('Paisa', { fetchImpl: errFetch }), /HTTP 503/);
});

// ===========================================================================
// §6 — yt-dlp আর্গুমেন্ট + কুকি + এরর ম্যাপিং
// ===========================================================================
test('PIPE/12: yt-dlp YouTube args — web/mweb/android_vr ক্লায়েন্ট (v7.5 U2), -f 18, 16M cap, কুকি শুধু থাকলে', () => {
    const args = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/x-%(ext)s', {});
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'তিন ক্লায়েন্ট থাকতে হবে (v7.5 U2)');
    assert.ok(args.includes('-f') && args.includes('18'), 'format 18 থাকতে হবে');
    assert.ok(args.includes('--max-filesize') && args.includes('16M'), '16M cap থাকতে হবে');
    assert.ok(!args.includes('--cookies'), 'কুকি না থাকলে --cookies থাকবে না');
    // v7.5 U2 — পুরনো "android_vr বট-চেক খায়" দাবি উল্টে গেল: ওই প্রোব
    // কুকি/PO-token ছাড়া ছিল; ডিরেক্টিভ §1.1 android_vr-কে তালিকায়
    // রাখতে বলে (কুকি+PO-token-সহ)। লাইভ-প্রমাণ Railway-তেই হবে।
    assert.ok(!args.includes('youtube:player_client=android'), 'android-only আর নেই (v7.5 U2)');
    const withCookies = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/x-%(ext)s', { cookiesFile: '/tmp/c.txt' });
    assert.ok(withCookies.includes('--cookies') && withCookies.includes('/tmp/c.txt'));
    assert.equal(withCookies[withCookies.length - 1], VIDEO_URL);
});

test('PIPE/13: yt-dlp SoundCloud args — scsearch1: + bestaudio', () => {
    const args = ytdlp.buildSoundCloudArgs('Paisa', '/tmp/s-%(ext)s', {});
    assert.ok(args.includes('scsearch1:Paisa'));
    assert.ok(args.includes('bestaudio'));
    assert.ok(args.includes('16M'));
});

test('PIPE/14: কুকি temp ফাইল — mode 600, ডিকোড হয়, মান লগে আসে না', () => {
    const b64 = Buffer.from('# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tSECRET_VALUE_123\n', 'utf8').toString('base64');
    const file = ytdlp.writeCookiesTemp(b64);
    try {
        const st = fs.statSync(file);
        assert.equal(st.mode & 0o777, 0o600, 'cookies ফাইল mode 600 হতে হবে');
        assert.ok(fs.readFileSync(file, 'utf8').includes('SAPISID'));
        const logged = ytdlp.redactForLog(`cookies at ${file} for https://rr1---sn-abc.googlevideo.com/videoplayback?sig=SECRET_VALUE_123`);
        assert.ok(!logged.includes('SECRET_VALUE_123'), 'লগে কুকি/সিগ মান থাকবে না');
        assert.ok(logged.includes('googlevideo.com'), 'লগে শুধু host থাকবে');
    } finally {
        try { fs.unlinkSync(file); } catch {}
    }
    assert.equal(ytdlp.writeCookiesTemp(''), null, 'খালি কুকি = null (কুকি নেই)');
    assert.throws(() => ytdlp.writeCookiesTemp('!!!'), /decoded empty/);
});

test('PIPE/15: yt-dlp এরর ম্যাপিং — bot-check / timeout / filesize', () => {
    assert.equal(ytdlp.mapYtDlpError('ERROR: Sign in to confirm you’re not a bot', false), 'YTDLP bot-check (cookies needed?)');
    assert.equal(ytdlp.mapYtDlpError('', true), 'YtDlp timeout');
    assert.equal(ytdlp.mapYtDlpError('ERROR: File is larger than max-filesize', false), 'audio exceeds 16MB');
});

// ===========================================================================
// §7 — backupAI formats-first (audioEndpointList)
// ===========================================================================
test('PIPE/16: audioEndpointList — অডিও শুধু formats, ভিডিওতে /api/video আগে', () => {
    const audio = backupAI.audioEndpointList({ isAudio: true, ytId: 'dQw4w9WgXcQ', watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    assert.deepEqual(audio, ['/api/formats?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ']);
    assert.ok(!audio.some((u) => u.includes('/api/video')), 'অডিও তালিকায় /api/video থাকবে না');
    const video = backupAI.audioEndpointList({ isAudio: false, ytId: 'dQw4w9WgXcQ', qNum: '360', watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    assert.equal(video.length, 3);
    assert.ok(video[0].includes('/api/video?id='), 'ভিডিওতে /api/video আগে');
    assert.ok(video[2].includes('/api/formats?url='), 'ভিডিওতে formats ফলব্যাক');
});

// ===========================================================================
// §8 — LIVE: .play paisa end-to-end (আসল সার্চ + আসল রিজল্ভ, >100KB)
// ===========================================================================
// LIVE ফ্লেক-গার্ড (2026-12-01, CI 46692804126): ওই রানে ৬ প্রোভাইডার
// একসাথে ক্ষণিকের বিভ্রাটে ফেল করেছিল (YtDlp এরর, Samplecut টাইমআউট,
// FormatAPI 404, YTDL/JioSaavn/SoundCloud এরর) — কোডে কোনো রিকোয়েস্ট
// পথ বদলায়নি (4ea78f5d→d7f258fa ডিফ: শুধু লেবেল + ডিসপ্লে ডিফল্ট)।
// তাই একবার নতুন করে চেষ্টা: কুলডাউন মুছে দ্বিতীয় অ্যাটেম্পট। গেট
// দুর্বল হয় না — পাস করতে হলে আসল >100KB অডিও নামাতেই হবে।
async function resolveAudioWithRetry(resolveFn, videoUrl, opts) {
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            return await resolveFn(videoUrl, opts);
        } catch (err) {
            lastErr = err;
            if (attempt === 2) throw err;
            mr.clearMediaResolveCaches();
            backupAI.resetBackupCooldown();
            backupAI.clearBackupCaches();
        }
    }
    throw lastErr;
}

test('PIPE/17: ফ্লেক-গার্ড — প্রথমবার ফেল করলে একবার নতুন করে চেষ্টা হয়', async () => {
    let calls = 0;
    const flaky = async () => {
        calls++;
        if (calls === 1) throw new Error('এই মুহূর্তে গান পাওয়া যায়নি — 6টি সার্ভার চেষ্টা করা হয়েছে');
        return { kind: 'url', url: AUDIO_URL, provider: 'FormatAPI', title: 'Paisa' };
    };
    const audio = await resolveAudioWithRetry(flaky, VIDEO_URL, { title: 'Paisa' });
    assert.equal(audio.provider, 'FormatAPI');
    assert.equal(calls, 2, 'দ্বিতীয় চেষ্টায় জেতা উচিত');
});

test('PIPE/18: ফ্লেক-গার্ড — দুবারই ফেল করলে এরর ছোড়ে, তৃতীয় চেষ্টা নয়', async () => {
    let calls = 0;
    const alwaysFail = async () => {
        calls++;
        throw new Error('এই মুহূর্তে গান পাওয়া যায়নি — 6টি সার্ভার চেষ্টা করা হয়েছে');
    };
    await assert.rejects(
        () => resolveAudioWithRetry(alwaysFail, VIDEO_URL, { title: 'Paisa' }),
        /6টি সার্ভার চেষ্টা করা হয়েছে/
    );
    assert.equal(calls, 2, 'ঠিক দুবার চেষ্টা হওয়া উচিত');
});

test('PIPE/LIVE: .play paisa — আসল অডিও পেলোড >100KB', { timeout: 300000, skip: !LIVE_SMOKE }, async () => {
    mr.clearMediaResolveCaches();
    backupAI.resetBackupCooldown();
    backupAI.clearBackupCaches();
    const list = await mr.searchYouTube('paisa', 1);
    assert.ok(Array.isArray(list) && list.length > 0, 'paisa সার্চে ফলাফল আসতে হবে');
    const video = list[0];
    assert.ok(/^https?:\/\//.test(video.url), 'ভিডিও URL থাকতে হবে');
    const audio = await resolveAudioWithRetry((u, o) => mr.resolveAudio(u, o), video.url, { title: video.title, query: 'paisa' });
    if (audio.kind === 'file') {
        const st = fs.statSync(audio.filePath);
        assert.ok(st.size > 100 * 1024, `ফাইল অডিও >100KB হতে হবে, পাওয়া গেল ${st.size} B (${audio.provider})`);
        try { await audio.cleanupFile(); } catch {}
        assert.ok(!fs.existsSync(audio.filePath), 'লাইভ টেস্টের temp ফাইল মুছতে হবে');
    } else {
        assert.equal(audio.kind, 'url');
        assert.ok(/^https?:\/\//.test(audio.url), 'অডিও URL থাকতে হবে');
        const res = await fetch(audio.url, {
            method: 'GET',
            headers: { Range: 'bytes=0-131071' },
            redirect: 'follow',
            signal: AbortSignal.timeout(30000)
        });
        assert.ok(res.ok || res.status === 206, `Range GET সফল হতে হবে (status ${res.status})`);
        const buf = Buffer.from(await res.arrayBuffer());
        const total = res.headers.get('content-range')?.split('/')?.[1];
        const totalBytes = Number(total) || buf.length;
        assert.ok(totalBytes > 100 * 1024, `URL অডিও >100KB হতে হবে, মোট ${totalBytes} B (${audio.provider})`);
        assert.ok(buf.length > 0, 'Range GET-এ বাইট আসতে হবে');
    }
});
