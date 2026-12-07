'use strict';
/**
 * AUDIT-FIX (2026-12-01) — Senior audit fix round, items 1–4.
 *
 * §1 — lib/chatAntiSpam: normalize/closer, repeat >2/60s → spam-warn-mute,
 *      closer once-then-silent, mute persistence.
 * §2 — lib/systemControl.evaluateMessageAbuse: kind split (toxic/repeat/flood).
 * §3 — gatePromptHistory: stale-topic leak regression (old delete-issue
 *      memory + new "Hi" → no trace of the old topic).
 * §4 — lib/media/ffmpeg.getFfmpegVersion: present + absent paths.
 * §5 — CI gate split: LIVE test skipped by default (MAYA_LIVE_SMOKE unset).
 * §6 — Item 4 chain: detailedReason (redacted detail), 404 → 3m cooldown
 *      (not 15m hard), [MEDIA] failure log carries reason=.
 *
 * কোনো লাইভ নেটওয়ার্ক নয় (LIVE গেট টেস্টটি pipeline ফাইলটি spawn করে
 * দেখে যে PIPE/LIVE skip হয় — ওই ফাইলের mocked টেস্টগুলোই চলে)।
 * মিউট-ফাইল টেস্টগুলো os.tmpdir()-এর temp ফাইল ব্যবহার করে — আসল
 * data/chat_antispam.json ছোঁয়া হয় না।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const antiSpam = require('../lib/chatAntiSpam');
const { evaluateMessageAbuse, resetUserStrikes } = require('../lib/systemControl');
const ffmpeg = require('../lib/media/ffmpeg');
const mediaProviders = require('../lib/mediaProviders');
const mr = require('../lib/mediaResolve');

const MUTE_TMP = path.join(os.tmpdir(), `maya-a7-antispam-${process.pid}.json`);

function freshMuteStore() {
    try { fs.unlinkSync(MUTE_TMP); } catch {}
    antiSpam._resetForTests();
    antiSpam._setMuteFilePath(MUTE_TMP);
}

// ===========================================================================
// §1 — normalize + closer
// ===========================================================================
test('A7/1: normalizeChatText — punctuation/emoji/case এক করে', () => {
    assert.equal(antiSpam.normalizeChatText('ধন্যবাদ!'), 'ধন্যবাদ');
    assert.equal(antiSpam.normalizeChatText('  Thanks!! '), 'thanks');
    assert.equal(antiSpam.normalizeChatText('ওকে 😊'), 'ওকে');
    assert.equal(antiSpam.normalizeChatText('ঠিক আছে।'), 'ঠিক আছে');
});

test('A7/2: matchCloser — thanks/ok/bye; বাক্যের ভেতরে ক্লোজার নয়', () => {
    const th = antiSpam.matchCloser('ধন্যবাদ');
    assert.equal(th?.kind, 'thanks');
    assert.equal(th?.reaction, '😊');
    assert.equal(th?.reply, 'স্বাগতম! 😊');
    assert.equal(antiSpam.matchCloser('ok')?.kind, 'ok');
    assert.equal(antiSpam.matchCloser('ok')?.reaction, '👍');
    assert.equal(antiSpam.matchCloser('বিদায়')?.kind, 'bye');
    assert.equal(antiSpam.matchCloser('ধন্যবাদ, আরেকটা কথা'), null);
    assert.equal(antiSpam.matchCloser('ok, বুঝেছি'), null);
    assert.equal(antiSpam.isCloserText('thanks'), true);
    assert.equal(antiSpam.isCloserText('ধন্যবাদ দিলাম'), false);
});

test('A7/3: isShortGreeting — শুধু bare greeting; follow-up প্রশ্ন নয়', () => {
    assert.equal(antiSpam.isShortGreeting('Hi'), true);
    assert.equal(antiSpam.isShortGreeting('আসসালামু আলাইকুম'), true);
    assert.equal(antiSpam.isShortGreeting('হাই'), true);
    assert.equal(antiSpam.isShortGreeting('Hi, কেমন আছো'), false);
    assert.equal(antiSpam.isShortGreeting('আমার নাম মনির'), false);
    assert.equal(antiSpam.isShortGreetingOrCloser('ধন্যবাদ'), true);
});

// ===========================================================================
// §2 — checkInbound: repeat / closer / mute
// ===========================================================================
test('A7/4: একই মেসেজ ৬০s-এ ৩ বার → gentle বার্তা + মিউট; ১s পরের মেসেজ সাইলেন্ট; মিউট শেষে আবার চালু', () => {
    freshMuteStore();
    const key = 'a7-repeat-1';
    const t0 = Date.now();
    assert.equal(antiSpam.checkInbound(key, 'একই মেসেজ', t0).action, 'allow');
    assert.equal(antiSpam.checkInbound(key, 'একই মেসেজ', t0 + 1000).action, 'allow');
    const third = antiSpam.checkInbound(key, 'একই মেসেজ!', t0 + 2000);
    assert.equal(third.action, 'spam-warn-mute');
    assert.equal(third.reply, antiSpam.RATE_LIMIT_MESSAGE);
    assert.ok(!third.reply.includes('ভদ্রভাবে'), 'স্প্যাম বার্তায় ভদ্রভাবে-লাইন থাকবে না');
    // সতর্কবার্তার ১ সেকেন্ড পরেও কোনো রিপ্লাই নয় (আগের বাগ)।
    assert.equal(antiSpam.checkInbound(key, 'একই মেসেজ', t0 + 3000).action, 'muted-silent');
    assert.equal(antiSpam.checkInbound(key, 'আলাদা কথা', t0 + 4000).action, 'muted-silent');
    // মিউট শেষ হলে রিপ্লাই আবার চালু হয়।
    assert.equal(antiSpam.checkInbound(key, 'আলাদা কথা', t0 + antiSpam.SPAM_MUTE_MS + 5000).action, 'allow');
});

test('A7/5: ক্লোজার once-then-silent — প্রথমবার একবারই, ২য়/৩য় বার সম্পূর্ণ সাইলেন্ট', () => {
    freshMuteStore();
    const key = 'a7-closer-1';
    const t0 = Date.now();
    const first = antiSpam.checkInbound(key, 'ধন্যবাদ', t0);
    assert.equal(first.action, 'closer-once');
    assert.equal(first.reaction, '😊');
    assert.equal(antiSpam.checkInbound(key, 'ধন্যবাদ', t0 + 5000).action, 'closer-silent');
    assert.equal(antiSpam.checkInbound(key, 'ধন্যবাদ!', t0 + 10000).action, 'closer-silent');
    // আলাদা ক্লোজার (ok) প্রথমবার আবার একবার উত্তর পায়।
    assert.equal(antiSpam.checkInbound(key, 'ok', t0 + 15000).action, 'closer-once');
    // ৩০ মিনিট পর একই ক্লোজার আবার নতুন ক্লোজার হিসেবে গোনা হয়।
    assert.equal(antiSpam.checkInbound(key, 'ধন্যবাদ', t0 + 31 * 60 * 1000).action, 'closer-once');
});

test('A7/6: মিউট JSON-এ পারসিস্ট হয় — মেমোরি মুছলেও ফাইল থেকে ফিরে আসে', () => {
    freshMuteStore();
    const key = 'a7-mute-persist';
    const t0 = Date.now();
    antiSpam.checkInbound(key, 'স্প্যাম স্প্যাম', t0);
    antiSpam.checkInbound(key, 'স্প্যাম স্প্যাম', t0 + 1000);
    antiSpam.checkInbound(key, 'স্প্যাম স্প্যাম', t0 + 2000);
    assert.equal(antiSpam.isMuted(key, t0 + 3000), true);
    assert.ok(fs.existsSync(MUTE_TMP), 'মিউট ফাইল লেখা হওয়া উচিত');
    // নতুন প্রসেসের অনুকরণ: ইন-মেমোরি স্টেট মুছে ফেলা।
    antiSpam._resetForTests();
    assert.equal(antiSpam.isMuted(key, t0 + 4000), true, 'ফাইল থেকে মিউট ফিরে আসা উচিত');
    assert.ok(antiSpam.getMuteRemainingMs(key, t0 + 4000) > 0);
    antiSpam.unmuteChat(key);
    assert.equal(antiSpam.isMuted(key, t0 + 5000), false);
    try { fs.unlinkSync(MUTE_TMP); } catch {}
});

test('A7/7: আলাদা মেসেজ এলে রিপিট কাউন্ট রিসেট হয়', () => {
    freshMuteStore();
    const key = 'a7-repeat-reset';
    const t0 = Date.now();
    assert.equal(antiSpam.checkInbound(key, 'হ্যালো', t0).action, 'allow');
    assert.equal(antiSpam.checkInbound(key, 'হ্যালো', t0 + 1000).action, 'allow');
    assert.equal(antiSpam.checkInbound(key, 'আলাদা মেসেজ', t0 + 2000).action, 'allow');
    // 'হ্যালো' আবার — কাউন্ট ১ থেকে শুরু, ৩ নয়।
    assert.equal(antiSpam.checkInbound(key, 'হ্যালো', t0 + 3000).action, 'allow');
    assert.equal(antiSpam.checkInbound(key, 'হ্যালো', t0 + 4000).action, 'allow');
});

// ===========================================================================
// §3 — abuse kind split (systemControl)
// ===========================================================================
test('A7/8: evaluateMessageAbuse kind — toxic/repeat/flood আলাদা', () => {
    const base = `a7-abuse-${Date.now()}`;
    const toxicKey = `${base}-toxic`;
    const r1 = evaluateMessageAbuse(toxicKey, 'you bastard');
    assert.equal(r1.triggered, true);
    assert.equal(r1.kind, 'toxic');
    assert.equal(r1.decision, 'warn');
    resetUserStrikes(toxicKey);

    const repKey = `${base}-repeat`;
    evaluateMessageAbuse(repKey, 'একই কথা');
    evaluateMessageAbuse(repKey, 'একই কথা');
    const r2 = evaluateMessageAbuse(repKey, 'একই কথা');
    assert.equal(r2.triggered, true);
    assert.equal(r2.kind, 'repeat');
    assert.equal(r2.decision, 'warn');
    resetUserStrikes(repKey);

    const floodKey = `${base}-flood`;
    let r3 = { triggered: false };
    for (let i = 0; i < 8; i++) r3 = evaluateMessageAbuse(floodKey, `আলাদা মেসেজ নম্বর ${i + 1}`);
    assert.equal(r3.triggered, true);
    assert.equal(r3.kind, 'flood');
    assert.equal(r3.decision, 'warn');
    resetUserStrikes(floodKey);
});

// ===========================================================================
// §4 — memory gate (stale-topic leak regression)
// ===========================================================================
test('A7/9: REGRESSION — ২ ঘণ্টা আগের ডিলিট-ইস্যু মেমোরি + নতুন "Hi" → পুরোনো টপিকের কোনো ছাপ নয়', () => {
    const now = Date.now();
    const turns = [
        { role: 'user', text: 'মেসেজ ডিলিটের সমস্যা হচ্ছে, ডিলিট হচ্ছে না', kind: 'text', ts: now - 2 * 60 * 60 * 1000, origin: 'user' },
        { role: 'assistant', text: 'ডিলিট সমস্যার সমাধান দিলাম', kind: 'text', ts: now - 2 * 60 * 60 * 1000 + 1000, origin: 'bot' },
        { role: 'user', text: 'হাই', kind: 'text', ts: now - 60 * 1000, origin: 'user' }
    ];
    const gated = antiSpam.gatePromptHistory(turns, 'Hi', now);
    assert.equal(gated.length, 1, 'শুধু সাম্প্রতিক "হাই" টার্ন থাকা উচিত');
    assert.equal(gated[0].text, 'হাই');
    assert.ok(!gated.some((t) => /ডিলিট|মেসেজ/.test(t.text || '')), 'পুরোনো ডিলিট-টপিকের ছাপ থাকবে না');
});

test('A7/10: সাধারণ ইনপুট — পুরোনো প্রাসঙ্গিক টার্ন বাঁচে, অপ্রাসঙ্গিক বাদ যায়', () => {
    const now = Date.now();
    const old = now - 7 * 60 * 60 * 1000; // ৬ ঘণ্টার stale-সীমার বাইরে
    const turns = [
        { role: 'user', text: 'মেসেজ ডিলিটের সমস্যা হচ্ছে', kind: 'text', ts: old, origin: 'user' },
        { role: 'user', text: 'আজ আবহাওয়া কেমন', kind: 'text', ts: old, origin: 'user' },
        { role: 'user', text: 'আজকের খবর কী', kind: 'text', ts: now - 10 * 60 * 1000, origin: 'user' }
    ];
    const gated = antiSpam.gatePromptHistory(turns, 'মেসেজ ডিলিটের সমস্যাটা আবার দেখো তো', now);
    assert.ok(gated.some((t) => t.text.includes('ডিলিটের সমস্যা')), 'প্রাসঙ্গিক পুরোনো টার্ন থাকা উচিত');
    assert.ok(gated.some((t) => t.text.includes('আজকের খবর')), 'সাম্প্রতিক টার্ন থাকা উচিত');
    assert.ok(!gated.some((t) => t.text.includes('আবহাওয়া')), 'অপ্রাসঙ্গিক পুরোনো টার্ন বাদ যাওয়া উচিত');
});

test('A7/11: greeting-এ সাম্প্রতিক টার্ন না থাকলে ইতিহাস খালি', () => {
    const now = Date.now();
    const turns = [
        { role: 'user', text: 'মেসেজ ডিলিটের সমস্যা', kind: 'text', ts: now - 2 * 60 * 60 * 1000, origin: 'user' }
    ];
    assert.deepEqual(antiSpam.gatePromptHistory(turns, 'হাই', now), []);
    // ts ছাড়া টার্ন: greeting-এ বাদ, প্রাসঙ্গিক সাধারণ ইনপুটে বাঁচে।
    const noTs = [{ role: 'user', text: 'ডিলিট নিয়ে কথা', kind: 'text', origin: 'user' }];
    assert.deepEqual(antiSpam.gatePromptHistory(noTs, 'Hi', now), []);
    assert.equal(antiSpam.gatePromptHistory(noTs, 'ডিলিট সমস্যা দেখো', now).length, 1);
});

// ===========================================================================
// §5 — ffmpeg version probe (present + absent)
// ===========================================================================
test('A7/12: getFfmpegVersion — আকৃতি + cache; উপস্থিত থাকলে version লাইন', async () => {
    ffmpeg._resetVersionCache();
    ffmpeg._resetProbeCache();
    try {
        const info = await ffmpeg.getFfmpegVersion();
        assert.equal(typeof info.available, 'boolean');
        assert.ok(info.version === null || typeof info.version === 'string');
        if (info.available) assert.match(info.version, /^ffmpeg version \S+/);
        else assert.equal(info.version, null);
        const again = await ffmpeg.getFfmpegVersion();
        assert.strictEqual(again, info, 'দ্বিতীয় কল cached অবজেক্ট ফেরত দেবে');
    } finally {
        ffmpeg._resetVersionCache();
        ffmpeg._resetProbeCache();
    }
});

test('A7/13: getFfmpegVersion — PATH-এ ffmpeg না থাকলে available:false (কখনো throw নয়)', async () => {
    const savedPath = process.env.PATH;
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-a7-nobin-'));
    try {
        process.env.PATH = emptyDir;
        ffmpeg._resetVersionCache();
        ffmpeg._resetProbeCache();
        const info = await ffmpeg.getFfmpegVersion();
        assert.equal(info.available, false, 'বাইনারি না থাকলে available false হতে হবে');
        assert.equal(info.version, null);
        assert.equal(await ffmpeg.probeFfmpeg(), false);
    } finally {
        process.env.PATH = savedPath;
        ffmpeg._resetVersionCache();
        ffmpeg._resetProbeCache();
        try { fs.rmdirSync(emptyDir); } catch {}
    }
});

// ===========================================================================
// §6 — CI gate split: LIVE test skipped by default
// ===========================================================================
test('A7/14: LIVE টেস্ট ডিফল্টে skip হয় (MAYA_LIVE_SMOKE ছাড়া)', () => {
    const env = { ...process.env };
    delete env.MAYA_LIVE_SMOKE;
    // v6.0 Unit 4 — node --test-এর ভেতরে চললে এই প্রসেসে
    // NODE_TEST_CONTEXT + NODE_TEST_WORKER_ID থাকে; সরাসরি চালানো
    // সাবপ্রসেসে সেগুলো গেলে ফাইলটি নিজেকে টেস্ট-ওয়ার্কার ভেবে
    // বাইনারি ইভেন্ট-স্ট্রিম ছাপে (মানুষ-পড়া রিপোর্ট নয়) — তখন
    // PIPE/LIVE লাইন আর মেলে না। সাবপ্রসেস একদম ফ্রেশ রান, তাই
    // রানার-অভ্যন্তরীণ ভ্যারিয়েবল দুটো ছাঁটা হয়।
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_WORKER_ID;
    const res = spawnSync(process.execPath, [path.join(__dirname, 'play-railway-pipeline.test.js')], {
        cwd: APP_ROOT, env, encoding: 'utf8', timeout: 120000
    });
    assert.equal(res.status, 0, `pipeline ফাইল exit 0 হওয়া উচিত (skipped LIVE সহ): ${res.stderr?.slice(0, 500)}`);
    const out = `${res.stdout || ''}\n${res.stderr || ''}`;
    assert.match(out, /PIPE\/LIVE/, 'আউটপুটে PIPE/LIVE লাইন থাকা উচিত');
    assert.match(out, /# SKIP|\(skipped\)/i, 'PIPE/LIVE skip হিসেবে রিপোর্ট হওয়া উচিত');
    assert.ok(!/not ok.*PIPE\/LIVE/i.test(out), 'PIPE/LIVE fail হওয়া চলবে না');
});

// ===========================================================================
// §7 — Item 4: detailedReason + 404 cooldown + [MEDIA] reason লগ
// ===========================================================================
test('A7/15: detailedReason — kind লেবেল + ছাঁটা আসল এরর; URL/sig লগে যায় না', () => {
    const r1 = mediaProviders.detailedReason({ kind: 'unknown', message: 'Something broke at https://example.com/x?sig=SECRET123&v=1' });
    assert.ok(r1.startsWith('অজানা ত্রুটি: '), `লেবেল + detail হওয়া উচিত, পাওয়া গেল: ${r1}`);
    assert.ok(r1.includes('example.com'), 'host থাকা উচিত');
    assert.ok(!r1.includes('SECRET123'), 'sig মান লগে যাবে না');
    assert.ok(!r1.includes('https://example.com/x'), 'পুরো URL লগে যাবে না');
    assert.equal(
        mediaProviders.detailedReason({ kind: 'gone', message: 'FormatAPI HTTP 404' }),
        'সার্ভার বন্ধ হয়ে গেছে: FormatAPI HTTP 404'
    );
    assert.equal(
        mediaProviders.detailedReason({ kind: 'timeout', message: '' }),
        'সাড়া দেয়নি (সময় শেষ)'
    );
});

test('A7/16: 404 → ৩ মিনিট fail cooldown (১৫ মিনিট hard নয়); 429 → ১৫ মিনিট hard', async () => {
    mr.clearMediaResolveCaches();
    const fail = (msg) => async () => { throw new Error(msg); };
    const deps = {
        samplecut: fail('Samplecut HTTP 429'),
        ytdlp: fail('YtDlp bot-check'),
        formats: fail('FormatAPI HTTP 404'),
        jiosaavn: fail('JioSaavn error'),
        soundcloud: fail('SoundCloud error'),
        innertube: fail('Innertube error')
    };
    const before = Date.now();
    await assert.rejects(
        () => mr.resolveAudio('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { title: 'Paisa', deps }),
        /6টি সার্ভার চেষ্টা করা হয়েছে/
    );
    const fmtWait = mr._cooldownUntil('FormatAPI') - before;
    assert.ok(fmtWait >= 120000 && fmtWait <= 210000, `404 cooldown ~3m হওয়া উচিত, পাওয়া গেল ${fmtWait}ms`);
    const scWait = mr._cooldownUntil('Samplecut') - before;
    assert.ok(scWait >= 840000 && scWait <= 960000, `429 cooldown ~15m হওয়া উচিত, পাওয়া গেল ${scWait}ms`);
    mr.clearMediaResolveCaches();
});

test('A7/17: ব্যর্থ attempt-এর [MEDIA] লগে reason= detail থাকে', async () => {
    mr.clearMediaResolveCaches();
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.join(' ')); };
    try {
        const fetchImpl = async () => ({
            ok: true, status: 200,
            headers: { get: (h) => (h === 'content-type' ? 'audio/mpeg' : h === 'content-length' ? '2097152' : null) },
            body: { cancel: async () => {} }
        });
        const deps = {
            samplecut: async () => { throw new Error('Samplecut HTTP 429'); },
            ytdlp: async () => { throw new Error('YtDlp bot-check'); },
            formats: async () => ({ url: 'https://formats.example.com/track.m4a', title: 'Paisa', provider: 'FormatAPI' }),
            fetchImpl
        };
        const audio = await mr.resolveAudio('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { title: 'Paisa', deps });
        assert.equal(audio.provider, 'FormatAPI', 'Samplecut/YtDlp ফেল করলেও Formats জেতা উচিত (isolation)');
    } finally {
        console.log = origLog;
    }
    const scLine = lines.find((l) => l.includes('provider=Samplecut') && l.includes('status=HTTP 429'));
    assert.ok(scLine, `Samplecut error লাইন থাকা উচিত: ${lines.join(' | ')}`);
    assert.match(scLine, /reason=.*সীমা শেষ/, `error লাইনে reason detail থাকা উচিত: ${scLine}`);
    assert.match(scLine, /429/, `reason-এ আসল HTTP কোড থাকা উচিত: ${scLine}`);
    mr.clearMediaResolveCaches();
});
