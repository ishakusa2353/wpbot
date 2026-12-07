'use strict';
/**
 * Maya U2-F3 — canonical adReply একীভূতকরণ (plan §3.2/§3.3 F3 + plan-gap)
 *   (1) lib/mayaCore.js buildPremiumRichCard — দ্বিতীয় adReply বিল্ডার সরিয়ে
 *       formatter.adReply() thin wrapper (callers: chatbot.js:2227,
 *       index.js:1579, callBlocker.js:184 — ছোঁয়া হয়নি; রিটার্ন আগের মতোই
 *       contextInfo-আকৃতি + fallbackText)।
 *   (2) lib/buttonEngine.js buildRichAdReply — F2-তে হারানো fallbackText
 *       ফেরত ({ externalAdReply, fallbackText }, U2-Q5)।
 *   (3) commands/play.js — inline else-শাখা (thumbnailUrl-সহ hand-built
 *       externalAdReply) সরিয়ে canonical builder-এ; builder null দিলে plain।
 *   (4) forwardingScore: 999 (sticker.js 3 সাইট) ও :1 (pair.js 7 সাইট —
 *       প্ল্যানে 2 বলা ছিল, আসলে 7 — + img-blur.js 1 সাইট) সরানো।
 *   (5) settings.js-এর dead useVerifiedQuote ফ্ল্যাগ সরানো; play.js-এর 2টি
 *       no-op লাইনও সরানো (মোট 26 → 23 সাইট বাকি — বাকিগুলো F3-স্কোপের বাইরে)।
 *
 * আসল lib/buttonEngine.js + lib/mayaCore.js require করা হয় (F2-প্যাটার্ন —
 * require নিরাপদ; Baileys/sharp অনুপস্থিত থাকলে lazy-require নীরবে খালি হয়)।
 * সব fixture স্পষ্টভাবে ভুয়া (fake- উপসর্গযুক্ত টেক্সট/URL — কোনো আসল নম্বর/
 * চাবি নয়); thumbnail শুধু magic-byte হেডার + শূন্য-বাইট।
 * Run: node tests/F3_canonical_adreply.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const BE_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'buttonEngine.js'), 'utf8');
const CORE_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaCore.js'), 'utf8');
const PLAY_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'play.js'), 'utf8');
const SETTINGS_SRC = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');
const STICKER_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'sticker.js'), 'utf8');
const PAIR_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'pair.js'), 'utf8');
const BLUR_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'img-blur.js'), 'utf8');
const FMT_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaFormatter.js'), 'utf8');

const be = require(path.join(APP_ROOT, 'lib', 'buttonEngine'));
const core = require(path.join(APP_ROOT, 'lib', 'mayaCore'));
const formatter = require(path.join(APP_ROOT, 'lib', 'mayaFormatter'));

// কমেন্ট-লাইন বাদ দিয়ে কোড-লাইন: trimmed লাইন //, *, /* দিয়ে শুরু হলে কমেন্ট।
function codeLines(src) {
    return src.split('\n').filter((l) => {
        const t = l.trim();
        return t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    });
}
function codeHas(src, substr) { return codeLines(src).some((l) => l.includes(substr)); }
function codeCount(src, substr) { return codeLines(src).filter((l) => l.includes(substr)).length; }
/** এক ফাংশনের বডি-স্লাইস (পরের টপ-লেভেল function পর্যন্ত)। */
function fnSlice(src, fnStart) {
    const i = src.indexOf(fnStart);
    assert.ok(i >= 0, 'ফাংশন পাওয়া যায়নি: ' + fnStart);
    const j = src.indexOf('\nfunction ', i + fnStart.length);
    return j > 0 ? src.slice(i, j) : src.slice(i);
}

// ---------------------------------------------------------------------------
// A. সোর্স-স্তর — দ্বিতীয় বিল্ডার (mayaCore) এখন formatter-পথে
// ---------------------------------------------------------------------------

test('A1: buildPremiumRichCard formatter.adReply() দিয়ে যায় — হাতে গঠন নেই', () => {
    const slice = fnSlice(CORE_SRC, 'function buildPremiumRichCard');
    // lazy getter ফাংশনের বাইরে থাকে (getMayaFormatterLazy — getButtonEngineLazy-এর পাশে)।
    assert.equal(codeCount(CORE_SRC, "require('./mayaFormatter')"), 1, 'lazy formatter-require একটাই');
    assert.ok(codeHas(slice, 'getMayaFormatterLazy()'), 'lazy formatter-handle ব্যবহৃত');
    assert.ok(codeHas(slice, 'adReplyFn({'), 'canonical adReply() কল আছে');
    assert.ok(codeHas(slice, 'if (!out) return null'), 'formatter null → null');
    assert.ok(codeHas(slice, 'fallbackText: out.fallbackText'), 'fallbackText ফেরত দেওয়া হয়');
    // হাতে বানানো ad-অবজেক্টের চিহ্ন এই ফাংশনে নেই।
    assert.equal(codeHas(slice, 'thumbnailUrl'), false, 'thumbnailUrl কোডে নেই');
    assert.equal(codeHas(slice, 'showAdAttribution'), false, 'showAdAttribution আর হাতে সেট হয় না');
    assert.equal(codeHas(slice, 'mediaType: 1'), false, 'mediaType আর হাতে সেট হয় না');
    assert.equal(codeHas(slice, 'renderLargerThumbnail: Boolean'), false, 'renderLargerThumbnail আর হাতে সেট হয় না');
    assert.equal(codeHas(slice, 'const ad = {'), false, 'hand-built ad-অবজেক্ট নেই');
    assert.equal(codeHas(slice, 'externalAdReply: ad'), false, 'পুরোনো return-আকৃতি নেই');
    // never-throw: পুরো বডি try/catch-এ।
    assert.ok(codeHas(slice, 'catch (_)'), 'never-throw catch আছে');
});

test('A2: buttonEngine wrapper fallbackText ফেরত দেয় (F2-ঘাটতি পূরণ)', () => {
    assert.equal(codeCount(BE_SRC, 'externalAdReply'), 1, 'externalAdReply একটাই return-লাইন');
    assert.equal(codeCount(BE_SRC, 'adReply'), 1, 'adReply রেফারেন্স একটাই (wrapper-এর ভেতরে)');
    assert.ok(codeHas(BE_SRC, 'fallbackText: out.fallbackText'), 'fallbackText ফেরত দেওয়া হয়');
    assert.equal(codeCount(BE_SRC, 'thumbnailUrl'), 0, 'thumbnailUrl কোডে নিষিদ্ধ');
});

test('A3: play.js-এ inline else-শাখা নেই — শুধু canonical builder', () => {
    assert.equal(codeCount(PLAY_SRC, 'thumbnailUrl'), 0, 'thumbnailUrl কোডে নেই');
    assert.equal(codeHas(PLAY_SRC, 'showAdAttribution'), false, 'hand-built ad-ফিল্ড নেই');
    assert.equal(codeHas(PLAY_SRC, 'mediaType: 1'), false, 'hand-built ad-ফিল্ড নেই');
    assert.equal(codeCount(PLAY_SRC, 'externalAdReply'), 1, 'externalAdReply একটাই লাইন (pass-through)');
    assert.ok(codeHas(PLAY_SRC, 'adBuilt?.externalAdReply'), 'builder-আউটপুট থেকে নেওয়া হয়');
    // v8.0 U10 — একই canonical builder, শুধু getButtonEngine() টেস্ট-
    // seam দিয়ে ডাকা হয় (handler-আচরণ অপরিবর্তিত) — দুই বানানই চলে।
    assert.ok(codeHas(PLAY_SRC, 'buttonEngine?.buildRichAdReply') || codeHas(PLAY_SRC, 'getButtonEngine()?.buildRichAdReply'), 'canonical builder-কল আছে');
    assert.ok(codeHas(PLAY_SRC, 'adBuilt?.externalAdReply ? { externalAdReply: adBuilt.externalAdReply } : null'), 'builder null হলে adContext null → plain send');
});

test('A4: repo-জুড়ে adReply নির্মাণ একটাই জায়গায় — formatter ছাড়া কোথাও externalAdReply: { নেই', () => {
    // formatter-এর canonical নির্মাণ: contextInfo: { externalAdReply: ad }।
    assert.equal(codeCount(FMT_SRC, 'externalAdReply: ad'), 1, 'canonical নির্মাণ একটাই');
    const sweep = [];
    for (const dir of ['lib', 'commands']) {
        for (const f of fs.readdirSync(path.join(APP_ROOT, dir)).filter((x) => x.endsWith('.js'))) {
            const src = fs.readFileSync(path.join(APP_ROOT, dir, f), 'utf8');
            const n = codeCount(src, 'externalAdReply: {');
            if (n > 0) sweep.push(`${dir}/${f}:${n}`);
        }
    }
    assert.deepEqual(sweep, [], 'lib/ + commands/-এ আর কোথাও hand-built externalAdReply: { নেই — ' + sweep.join(', '));
    // v6.0 Unit 4: lib/ytdl2.js মুছে গেছে (ytdl-core অপসারণ) — এই
    // ব্লকের thumbnailUrl-পিন ওই ফাইলের সাথে সাথেই উঠে গেছে।
});

// ---------------------------------------------------------------------------
// B. লাইভ — buildPremiumRichCard (4 preset + unknown + extra)
// ---------------------------------------------------------------------------

function assertCanonicalCard(out, label) {
    assert.ok(out, label + ': কার্ড হবে');
    assert.ok(out.externalAdReply, label + ': externalAdReply আছে');
    assert.equal(typeof out.fallbackText, 'string', label + ': fallbackText আছে');
    assert.equal(out.fallbackText, out.externalAdReply.title + ' — ' + out.externalAdReply.body, label + ': fallbackText = title + body');
    assert.equal('thumbnailUrl' in out.externalAdReply, false, label + ': thumbnailUrl কখনো নয়');
    assert.equal(out.externalAdReply.renderLargerThumbnail, false, label + ': canonical renderLargerThumbnail false');
    assert.equal(out.externalAdReply.mediaType, 1);
    assert.ok(out.externalAdReply.sourceUrl.startsWith('https://prime-web.netlify.app'), label + ': allowlist-URL');
    assert.ok(formatter.visibleLength(out.externalAdReply.title) <= 65, label + ': title ≤65');
    assert.ok(formatter.visibleLength(out.externalAdReply.body) <= 85, label + ': body ≤85');
}

test('B1: 4 preset + অজানা mode — সব canonical, fallbackText-সহ', () => {
    for (const mode of ['service', 'welcome', 'root', 'callblock']) {
        const extra = mode === 'callblock' ? { badge: 'FAKE-BADGE', subtitle: 'fake-subtitle' } : {};
        assertCanonicalCard(core.buildPremiumRichCard(mode, extra), mode);
    }
    assertCanonicalCard(core.buildPremiumRichCard('nope'), 'unknown-mode → service preset');
    const cb = core.buildPremiumRichCard('callblock', { badge: 'FAKE-BADGE', subtitle: 'fake-subtitle' });
    assert.ok(cb.externalAdReply.title.includes('FAKE-BADGE'), 'callblock badge extra থেকে আসে');
    assert.equal(cb.externalAdReply.body, 'fake-subtitle', 'callblock subtitle extra থেকে আসে');
});

test('B2: extra.url allowlist-বাইরে / http হলে null — কখনো synthesize নয়', () => {
    assert.equal(core.buildPremiumRichCard('service', { url: 'https://example.com/x' }), null);
    assert.equal(core.buildPremiumRichCard('service', { url: 'http://prime-web.netlify.app/' }), null);
    // Media v5.0 §2 — YouTube watch-URL এখন allowlist-এ: কার্ড হয়।
    assert.ok(core.buildPremiumRichCard('service', { url: 'https://www.youtube.com/watch?v=fake0000000' }), 'watch-URL accept (v5.0)');
    // allowlist-ভেতরের extra.url চলে।
    assert.ok(core.buildPremiumRichCard('service', { url: 'https://prime-monir.netlify.app/' }), 'নিজের দ্বিতীয় ডোমেইন চলে');
});

test('B3: never-throw — ভুল extra/mode-তে null বা preset, throw নয়', () => {
    assert.ok(core.buildPremiumRichCard('service', null), 'null extra → preset');
    assert.ok(core.buildPremiumRichCard(null), 'null mode → service preset');
    assert.ok(core.buildPremiumRichCard(undefined, undefined), 'undefined → service preset');
    assert.ok(core.buildPremiumRichCard('service', 'fake-string-extra'), 'string extra → preset');
    assert.ok(core.buildPremiumRichCard('service', { title: '', body: '' }), 'খালি extra title/body → preset-এ fallback');
    const long = core.buildPremiumRichCard('service', { title: 'অ'.repeat(100), body: 'আ'.repeat(100) });
    assert.ok(long, 'লম্বা extra title/body কাটা হয়ে কার্ড হবে');
    assert.equal(formatter.visibleLength(long.externalAdReply.title), 65);
    assert.equal(formatter.visibleLength(long.externalAdReply.body), 85);
});

test('B4: buttonEngine wrapper — fallbackText ফেরত, allowlist-বাইরে null', () => {
    const out = be.buildRichAdReply({
        title: 'fake-title', body: 'fake-body',
        sourceUrl: 'https://prime-web.netlify.app/'
    });
    assert.ok(out, 'allowlist-এ কার্ড হবে');
    assert.equal(out.fallbackText, 'fake-title — fake-body', 'fallbackText = title + body');
    assert.equal('thumbnailUrl' in out.externalAdReply, false);
    // Media v5.0 §2 — YouTube watch-URL এখন allowlist-এ (play.js-এর
    // বাস্তব ইনপুট): adReply হয়।
    assert.ok(be.buildRichAdReply({
        title: 'fake-title', body: 'fake-body',
        sourceUrl: 'https://www.youtube.com/watch?v=fake0000000'
    }), 'YouTube watch-URL → adReply (v5.0)');
});

// ---------------------------------------------------------------------------
// C. formatter-স্তর — unified builder-নিয়ম (F0-এর উপর পিন)
// ---------------------------------------------------------------------------

function pngThumb(size) {
    const buf = Buffer.alloc(size);
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
    return buf;
}

test('C1: formatter.adReply — allowlist/https/cap/thumbnail/forbidden/fallbackText', () => {
    const base = { title: 'fake-title', body: 'fake-body', sourceUrl: 'https://prime-web.netlify.app/' };
    const ok = formatter.adReply({ ...base, thumbnail: pngThumb(1024) });
    assert.ok(ok, 'বৈধ ইনপুটে কার্ড');
    assert.equal(ok.fallbackText, 'fake-title — fake-body', 'fallbackText present');
    assert.equal('thumbnailUrl' in ok.contextInfo.externalAdReply, false);
    // allowlist-এর প্রতিটি নিজের ডোমেইন/চ্যানেল accept।
    for (const url of ['https://prime-monir.netlify.app/', 'https://prime-bro.netlify.app/',
        'https://prime-tube-bd.firebaseapp.com/', 'https://youtube.com/@pm-tech01',
        'https://www.youtube.com/@pm-tech01', 'https://t.me/Primemonir', 'https://t.me/primemonir22',
        // Media v5.0 §2 — YouTube watch-URL accept।
        'https://www.youtube.com/watch?v=fake0000000', 'https://youtube.com/watch?v=fake0000000',
        'https://youtu.be/fake0000000']) {
        assert.ok(formatter.adReply({ ...base, sourceUrl: url }), 'allowlist accept: ' + url);
    }
    // reject-পরিবার।
    assert.equal(formatter.adReply({ ...base, sourceUrl: 'https://example.com/x' }), null, 'বাইরের লিংক');
    assert.equal(formatter.adReply({ ...base, sourceUrl: 'http://prime-web.netlify.app/' }), null, 'http');
    assert.equal(formatter.adReply({ ...base, sourceUrl: 'https://youtube.com/@someone-else' }), null, 'অন্যের চ্যানেল');
    assert.equal(formatter.adReply({ ...base, thumbnailUrl: 'https://fake-thumb-host.invalid/fake.jpg' }), null, 'thumbnailUrl থাকলেই null');
    assert.equal(formatter.adReply({ ...base, thumbnail: Buffer.alloc(1024) }), null, 'ভুল magic thumbnail');
    assert.equal(formatter.adReply({ ...base, thumbnail: pngThumb(75 * 1024 + 1) }), null, '>75KB thumbnail');
    assert.ok(formatter.adReply({ ...base, thumbnail: pngThumb(75 * 1024) }), 'ঠিক 75KB চলে');
    const capped = formatter.adReply({ ...base, title: 'অ'.repeat(100), body: 'আ'.repeat(100) });
    assert.equal(formatter.visibleLength(capped.contextInfo.externalAdReply.title), 65);
    assert.equal(formatter.visibleLength(capped.contextInfo.externalAdReply.body), 85);
    assert.equal(formatter.adReply({ title: '', body: 'fake-body', sourceUrl: base.sourceUrl }), null, 'খালি title');
    assert.equal(formatter.adReply(null), null, 'null ইনপুটে throw নয়');
});

// ---------------------------------------------------------------------------
// D. forwardingScore সরানো + settings dead-flag + কমান্ড-সংখ্যা
// ---------------------------------------------------------------------------

test('D1: forwardingScore 999/:1 তিন ফাইলে আর নেই — isForwarded অপরিবর্তিত', () => {
    for (const [name, src] of [['sticker.js', STICKER_SRC], ['pair.js', PAIR_SRC], ['img-blur.js', BLUR_SRC]]) {
        assert.equal(src.includes('forwardingScore'), false, name + ': forwardingScore নেই');
    }
    // শুধু forwardingScore-লাইন সরানো হয়েছে — isForwarded: true অক্ষত।
    assert.equal((STICKER_SRC.match(/isForwarded: true/g) || []).length, 3, 'sticker.js: 3টি isForwarded অক্ষত');
    assert.equal((PAIR_SRC.match(/isForwarded: true/g) || []).length, 7, 'pair.js: 7টি isForwarded অক্ষত');
    assert.equal((BLUR_SRC.match(/isForwarded: true/g) || []).length, 1, 'img-blur.js: 1টি isForwarded অক্ষত');
});

test('D2: settings.js-এ useVerifiedQuote ফ্ল্যাগ নেই; বাকি caller-সাইট 26টি (no-op, F3-স্কোপের বাইরে)', () => {
    assert.equal(SETTINGS_SRC.includes('useVerifiedQuote'), false, 'settings.js-এ flag নেই');
    assert.equal(PLAY_SRC.includes('useVerifiedQuote'), false, 'play.js-এ flag-লাইন নেই');
    let remaining = 0;
    const sites = [];
    for (const dir of ['lib', 'commands']) {
        for (const f of fs.readdirSync(path.join(APP_ROOT, dir)).filter((x) => x.endsWith('.js'))) {
            const src = fs.readFileSync(path.join(APP_ROOT, dir, f), 'utf8');
            const n = (src.match(/useVerifiedQuote: true/g) || []).length;
            if (n > 0) { remaining += n; sites.push(`${dir}/${f}:${n}`); }
        }
    }
    for (const f of ['index.js', 'main.js']) {
        const src = fs.readFileSync(path.join(APP_ROOT, f), 'utf8');
        const n = (src.match(/useVerifiedQuote: true/g) || []).length;
        if (n > 0) { remaining += n; sites.push(`${f}:${n}`); }
    }
    // 26 (F2-বেসলাইন) − settings.js 1 − play.js 2 = 23। বাকিগুলো F2-নিয়মে
    // উপেক্ষিত no-op (buttonEngine আর পড়ে না) — F6/পরে ধাপে সরানো যাবে।
    // Media v4.0 (2026-12-01): video.js-এর sendDirectDownloadCard সরানোয়
    // 23→22 (ওই ফাংশনের useVerifiedQuote: true সাইটটিও গেছে)।
    // v8.0 .movie (2026-12-03): commands/movie.js-এর ২টি নতুন কার্ড-কল
    // (sendResultsCard + sendQualityCard, video.js-এর মতোই প্যাটার্ন) —
    // 22→24।
    // MOVIE-LEO (2026-12-06): commands/movie.js-এর আরও ২টি কার্ড-কল
    // (handleUnsupportedVideo রিফিউজ-কার্ড + M6 R2 ডিরেক্ট-লিংক কার্ড) —
    // 24→26।
    assert.equal(remaining, 26, 'বাকি no-op সাইট 26টি — ' + sites.join(', '));
});

test('D3: কমান্ড-সংখ্যা — commands/ 322 ফাইল (v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ, 307−1; main.js 9 শাখা S6-টেস্টে পিন করা; D2-4: .myname ১০৯তম; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession + 21 Nobita (Shotfix J) + 6 M unlocker (Shotfix 13) = 304; Google APIs: +3 (.ytinfo/.ytchannel/.book) = 307 − 1 = 306; v8.0 U13: .sgit +1 = 307; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 (.topinvite/.myrank/.squad/.intro/.aincradlink/.aincradvideo/.aincradhelp/.aincradnews/.rules/.grules) = 323)', () => {
    const files = fs.readdirSync(path.join(APP_ROOT, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ ফাইল 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
});

test('D4: এই ধাপের ফাইলে নতুন ব্র্যান্ড-নাম নেই (getVerifiedQuote শুধু অনুপস্থিতি-assert-এ)', () => {
    // buttonEngine.js-এ নামটি শুধু F2-অপসারণ-কমেন্টে ১ বার (কোডে নয়) — F2 A1-প্যাটার্ন।
    assert.equal((BE_SRC.match(/getVerifiedQuote/g) || []).length, 1, 'buttonEngine: নাম শুধু অপসারণ-কমেন্টে');
    assert.equal(codeCount(BE_SRC, 'getVerifiedQuote'), 0, 'buttonEngine: কোড-লাইনে নাম নেই');
    for (const [name, src] of [['mayaCore.js', CORE_SRC],
        ['play.js', PLAY_SRC], ['settings.js', SETTINGS_SRC]]) {
        assert.equal(src.includes('getVerifiedQuote'), false, name + ': getVerifiedQuote কোডে নেই');
    }
    assert.equal(BE_SRC.includes('Mahiru'), false, 'buttonEngine.js-এ Mahiru নেই');
    // play.js-এ Mahiru আগে 15টি ছিল (backupAI প্রোভাইডার-নাম/ফাংশন —
    // ইউজার-দৃশ্যমান ব্র্যান্ড নয়); Shotfix A (2026-12-01) Mahiru-অডিও
    // পথ (.play-চেইন থেকে MahiruAPI বাদ) সরানোয় 10টি হয়েছিল।
    // .play স্থায়ী ফিক্স (2026-12-01): play.js-এর বাকি Mahiru
    // রেফারেন্সও শেয়ার্ড lib/mediaResolve.js-এ চলে গেছে (brand-guard
    // cap 3) — play.js-এ এখন 0টি।
    assert.equal((PLAY_SRC.match(/Mahiru/g) || []).length, 0, 'play.js-এ Mahiru 0টিই আছে (.play স্থায়ী ফিক্সে সব mediaResolve-এ গেছে)');
    assert.equal(SETTINGS_SRC.includes('Mahiru'), false, 'settings.js-এ Mahiru নেই');
    // mayaCore.js-এ Mahiru আগে থেকেই আছে (10টি পুরোনো উল্লেখ — AI-failover
    // লেবেল/রিপ্লেস-নিয়ম) — F3-তে নতুন করে যোগ হয়নি।
    assert.equal((CORE_SRC.match(/Mahiru/g) || []).length, 10, 'mayaCore.js-এ Mahiru 10টিই আছে (পুরোনো, F3-যোগ নয়)');
});
