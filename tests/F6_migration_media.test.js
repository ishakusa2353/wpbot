'use strict';
/**
 * Maya U2-F6 — P2 মিডিয়া migration regression (plan §3.3 F6 + §3.4 (4)).
 *   commands/sticker.js, commands/remini.js, commands/removebg.js,
 *   commands/img-blur.js, commands/pair.js — formatter-এ।
 *
 *   প্ল্যান-দাবি সংশোধন (আসল কোডে যাচাই করা, HEAD 8babfc1):
 *   - forwardingScore সরানোর কিছু নেই — 5 ফাইলের কোনোটিতেই
 *     forwardingScore নেই (F3-এ আগেই সরানো)।
 *   - Mahiru-টেক্সট ফিক্সের কিছু নেই — 5 ফাইলে 'Mahiru' 0টি (U3-1-এ
 *     আগেই ঠিক; remini/removebg-ক্যাপশনে 'মায়া')। এই ধাপ শুধু ফ্রেম।
 *   - 5 ফাইলে কোনো buildInfoFrame-কার্ড নেই — মিডিয়া-কার্ড মানে
 *     এখানে: 2টি usage-কার্ড (remini/removebg) + 3টি image-ক্যাপশন
 *     + ছোট plain-টেক্সট (fmt.error/info/code-ফ্রেম)।
 *
 *   ডিজাইন-সিদ্ধান্ত (আসল কোডে মাপা):
 *   - usage ON: fmt.card (5 সারি ≤ 12 — fold হয় না); উদাহরণ-URL
 *     raw-সারি (kvRow নয় — 38 raw-অক্ষরে কাটা পড়লে উদাহরণ-URL
 *     ভাঙত, F5b-শিক্ষা)। OFF: legacy-কার্ড byte-identical।
 *   - caption ON: '✨ ' + fmt.bold(...) + brand-লাইন (remini/removebg),
 *     fmt.bold(...) (img-blur) — সব ON == legacy byte-identical
 *     (fmt.success() নেওয়া হয়নি — ✨ → ✅ বদলাত ও brand-লাইন হারাত)।
 *   - error/info ON: fmt.error()/info() — কিন্তু সরাসরি error(legacy)
 *     দিলে '❌ ❌ ...' / '❌ ⏰ ...' double-emoji হতো (যাচাই করা):
 *     error() prepend-এর বাইরে enforce করে বলে legacy-র leading
 *     emoji কাটা পড়ে না। তাই বিল্ডারে stripEmojis() (formatter-এর
 *     EMOJI_CP_RE-রেঞ্জ) দিয়ে legacy-র ফ্রেম-emoji সরিয়ে formatter-এর
 *     একক '❌'-ফ্রেমে নেওয়া হয়; শব্দ অপরিবর্তিত। U3-5-এর আগে
 *     img-blur/remini-invalidUrl-এ ON == legacy থাকত (❌ সরিয়ে ❌ বসে);
 *     এখন legacy-তে emoji নেই বলে ON = '❌ ' + OFF।
 *   - pair code ON: 'তোমার পেয়ারিং-কোড: ' + fmt.code(code) — kvRow নয়:
 *     40-অক্ষরের লম্বা কোডও কাটা পড়ে না (টেস্টে প্রমাণিত); code()
 *     শুধু ভেতরের ব্যাকটিক সরায়।
 *   - img-blur ON == OFF সর্বত্র ছিল (ফ্রেম আগেই canonical) — U3-5-এ
 *     আর নেই: OFF এখন plain ক্যাটালগ-বাক্য, ON = '❌ ' + OFF। একইভাবে
 *     remini/removebg invalidUrl-এ U3-5-এর আগে ON == legacy ছিল,
 *     এখন ON = '❌ ' + OFF।
 *
 *   - Builder-স্তর: OFF-আউটপুট == legacy (byte-identical, golden
 *     strictEqual)। Handler-স্তর: fake sock দিয়ে no-network পথে
 *     (sticker no-media, pair no-q/invalid, blur no-image, remini/
 *     removebg usage) ON/OFF দুই মোডেই চালানো হয়।
 *   - Live WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 *
 *   U3-5-সংশোধন (টগল/ফান/মিডিয়া ক্যাটালগ, lib/messageConfig.js):
 *   remini/removebg/pair/img-blur-এর OFF-golden এখন আর F6-legacy
 *   ইংরেজি নয় — MEDIA-ক্যাটালগের বাংলা বাক্য। sticker-এর golden
 *   অপরিবর্তিত (U3-6-ব্যাচে যাবে)।
 *
 *   U3-6-সংশোধন (M-04 আইকন-একীকরণ): ব্যর্থতা-বাক্যে '❌ ' এখন
 *   ক্যাটালগেই থাকে — OFF-golden '❌ '+শব্দ (remini/removebg error-
 *   ম্যাপিং, invalidUrl, pair-ব্যর্থতা, blur-failed); ON-এ stripEmojis
 *   + fmt.error()-এর একক ফ্রেম, তাই ব্যর্থতা-পথে ON == OFF। remini/
 *   removebg.success ও imgBlur.success ক্যাপশন-ফ্র্যাগমেন্ট বলে plain
 *   থাকে (caption golden অপরিবর্তিত)।
 * Run: node tests/F6_migration_media.test.js (exit 0 = all pass)
 */
// myfunc.js-এর fs.watchFile hot-reload (event loop ধরে রাখে) CI-সিগন্যালে
// বন্ধ হয় (lib/myfunc.js:387-398) — require-এর আগেই সেট করা।
process.env.CI = 'true';
delete process.env.MAYA_FMT_ENABLED; // settings-ব্লকই সত্যের উৎস হোক

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const settings = require('../settings');
const sticker = require('../commands/sticker');
const remini = require('../commands/remini');
const removebg = require('../commands/removebg');
const blur = require('../commands/img-blur');
const pair = require('../commands/pair');

const DIVIDER = '━'.repeat(24);

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}

// --- legacy golden (U3-5-ক্যাটালগের বাংলা টেক্সট, byte-identical) ---
const STICKER_LEGACY = {
    noMedia: 'Please reply to an image/video with .sticker, or send an image/video with .sticker as the caption.',
    downloadFailed: 'Failed to download media. Please try again.',
    createFailed: 'Failed to create sticker! Try again later.'
};
const REMINI_USAGE_LEGACY = '📸 *Remini AI ছবি-উন্নতকরণ*\n\nব্যবহার:\n• `.remini <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.remini`\n• `.remini` লিখে ছবি পাঠাও\n\nউদাহরণ: `.remini https://example.com/image.jpg`';
const REMINI_INVALID_URL_LEGACY = 'ভুল ছবির লিংক বা ফরম্যাট।\n\nব্যবহার: `.remini https://example.com/image.jpg`';
const REMINI_CAPTION_LEGACY = '✨ *ছবি উন্নত করা হয়েছে!*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *মায়া*';
const REMOVEBG_USAGE_LEGACY = '📸 *ব্যাকগ্রাউন্ড-সরানো*\n\nব্যবহার:\n• `.removebg <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.removebg`\n• `.removebg` লিখে ছবি পাঠাও\n\nউদাহরণ: `.removebg https://example.com/image.jpg`';
const REMOVEBG_INVALID_URL_LEGACY = 'ভুল ছবির লিংক বা ফরম্যাট।\n\nব্যবহার: `.removebg https://example.com/image.jpg`';
const REMOVEBG_CAPTION_LEGACY = '✨ *ব্যাকগ্রাউন্ড সরানো হয়েছে!*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *মায়া*';
const BLUR_LEGACY = {
    noQuotedImage: 'ছবির মেসেজে রিপ্লাই দাও',
    noImage: 'ছবিতে রিপ্লাই দাও বা .blur ক্যাপশনসহ ছবি পাঠাও',
    failed: '❌ ছবি ব্লার করা যায়নি। আবার চেষ্টা করো।'
};
const BLUR_CAPTION_LEGACY = '*[ ✔ ] ছবি ব্লার করা হয়েছে*';
const PAIR_LEGACY = {
    noNumber: 'সঠিক WhatsApp নম্বর দাও\nউদাহরণ: .pair 91702395XXXX',
    invalidNumber: '❌ ভুল নম্বর! সঠিক ফরম্যাটে দাও।',
    notRegistered: '❌ ওই নম্বর WhatsApp-এ নেই।',
    waiting: 'কোডের জন্য একটু অপেক্ষা করো',
    serviceUnavailable: '❌ সার্ভিস এখন বন্ধ আছে। আবার চেষ্টা করো।',
    generateFailed: '❌ পেয়ারিং-কোড বানানো যায়নি। আবার চেষ্টা করো।',
    error: '❌ একটা সমস্যা হয়েছে। আবার চেষ্টা করো।'
};

test('kill-switch: settings টগল করলে 5 ফাইলের formatterEnabled() বদলায়', () => {
    setFormatter(true);
    assert.equal(sticker.formatterEnabled(), true);
    assert.equal(remini.formatterEnabled(), true);
    assert.equal(removebg.formatterEnabled(), true);
    assert.equal(blur.formatterEnabled(), true);
    assert.equal(pair.formatterEnabled(), true);
    setFormatter(false);
    assert.equal(sticker.formatterEnabled(), false);
    assert.equal(remini.formatterEnabled(), false);
    assert.equal(removebg.formatterEnabled(), false);
    assert.equal(blur.formatterEnabled(), false);
    assert.equal(pair.formatterEnabled(), false);
    setFormatter(true);
});

test('sticker OFF: 3টি এরর-টেক্সট legacy-র byte-identical (golden)', () => {
    setFormatter(false);
    assert.equal(sticker.buildStickerText('noMedia'), STICKER_LEGACY.noMedia);
    assert.equal(sticker.buildStickerText('downloadFailed'), STICKER_LEGACY.downloadFailed);
    assert.equal(sticker.buildStickerText('createFailed'), STICKER_LEGACY.createFailed);
    assert.equal(sticker.buildStickerText('bogus-kind'), STICKER_LEGACY.createFailed);
    setFormatter(true);
});

test('sticker ON: শুধু ❌ ফ্রেম জোড়া হয়, শব্দ একই', () => {
    setFormatter(true);
    for (const kind of ['noMedia', 'downloadFailed', 'createFailed']) {
        const out = sticker.buildStickerText(kind);
        assert.ok(out.startsWith('❌ '), kind + ': ❌ ফ্রেম থাকবে');
        assert.ok(out.includes(STICKER_LEGACY[kind]), kind + ': শব্দ অপরিবর্তিত');
        assert.equal(out, '❌ ' + STICKER_LEGACY[kind]);
    }
});

test('remini OFF: usage/invalidUrl/caption ক্যাটালগ-বাংলা golden (U3-5)', () => {
    setFormatter(false);
    assert.equal(remini.buildReminiUsage(), REMINI_USAGE_LEGACY);
    assert.equal(remini.buildReminiInvalidUrl(), '❌ ' + REMINI_INVALID_URL_LEGACY);
    assert.equal(remini.buildReminiCaption(), REMINI_CAPTION_LEGACY);
    setFormatter(true);
});

test('remini usage ON: formatter-কার্ড — 5 সারির সবকটাই থাকে, fold নয়', () => {
    setFormatter(true);
    const out = remini.buildReminiUsage();
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(out.includes('*📸 Remini AI ছবি-উন্নতকরণ*'), 'শিরোনাম bold থাকে');
    assert.ok(out.includes('ব্যবহার:'), 'ব্যবহার-সারি থাকে');
    assert.ok(out.includes('• `.remini <ছবির লিংক>`'), 'বুলেট 1 থাকে');
    assert.ok(out.includes('• ছবিতে রিপ্লাই দিয়ে `.remini`'), 'বুলেট 2 থাকে');
    assert.ok(out.includes('• `.remini` লিখে ছবি পাঠাও'), 'বুলেট 3 থাকে');
    assert.ok(out.includes('উদাহরণ: `.remini https://example.com/image.jpg`'), 'উদাহরণ-URL পুরো থাকে (kvRow-কাটা নয়)');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(!out.includes('Mahiru'), 'Mahiru নেই');
});

test('remini invalidUrl + caption ON: invalidUrl-এ ❌ ফ্রেম, caption legacy-র byte-identical', () => {
    setFormatter(true);
    assert.equal(remini.buildReminiInvalidUrl(), '❌ ' + REMINI_INVALID_URL_LEGACY);
    assert.equal(remini.buildReminiCaption(), REMINI_CAPTION_LEGACY);
    assert.ok(remini.buildReminiCaption().includes('মায়া'), 'ক্যাপশনে মায়া-ব্র্যান্ড থাকে');
});

test('remini error-mapping OFF: ক্যাটালগ-ম্যাপিং (সব শাখা)', () => {
    setFormatter(false);
    assert.equal(remini.mapReminiError({ response: { status: 429 }, message: 'x' }), '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।');
    assert.equal(remini.mapReminiError({ response: { status: 400 }, message: 'x' }), '❌ ভুল ছবির লিংক বা ফরম্যাট।');
    assert.equal(remini.mapReminiError({ response: { status: 500 }, message: 'x' }), '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।');
    assert.equal(remini.mapReminiError({ code: 'ECONNABORTED', message: 'x' }), '❌ সময় শেষ। আবার চেষ্টা করো।');
    assert.equal(remini.mapReminiError({ message: 'ENOTFOUND foo' }), '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।');
    assert.equal(remini.mapReminiError({ message: 'ECONNREFUSED foo' }), '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।');
    assert.equal(remini.mapReminiError({ message: 'Error processing image foo' }), '❌ ছবি প্রসেস করা যায়নি। অন্য ছবি দিয়ে চেষ্টা করো।');
    assert.equal(remini.mapReminiError({ message: 'boom' }), '❌ ছবি উন্নত করা যায়নি।');
    setFormatter(true);
});

test('remini error ON: একক ❌ ফ্রেম, শব্দ ক্যাটালগের বাংলা (double-emoji নয়)', () => {
    setFormatter(true);
    const cases = [
        [{ response: { status: 429 }, message: 'x' }, 'রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।'],
        [{ response: { status: 500 }, message: 'x' }, 'সার্ভার-সমস্যা। আবার চেষ্টা করো।'],
        [{ message: 'ENOTFOUND foo' }, 'নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।'],
        [{ message: 'Error processing image foo' }, 'ছবি প্রসেস করা যায়নি। অন্য ছবি দিয়ে চেষ্টা করো।'],
        [{ message: 'boom' }, 'ছবি উন্নত করা যায়নি।']
    ];
    for (const [err, words] of cases) {
        const out = remini.buildReminiError(err);
        assert.ok(out.startsWith('❌ '), '❌ ফ্রেম থাকবে: ' + words);
        assert.ok(out.includes(words), 'শব্দ অপরিবর্তিত: ' + words);
        assert.ok(!out.includes('⏰') && !out.includes('🔧') && !out.includes('🌐'), 'legacy-emoji বাদ (একক ❌): ' + words);
        assert.equal(out, '❌ ' + words);
    }
});

test('removebg OFF: usage/invalidUrl/caption ক্যাটালগ-বাংলা golden (U3-5)', () => {
    setFormatter(false);
    assert.equal(removebg.buildRemovebgUsage(), REMOVEBG_USAGE_LEGACY);
    assert.equal(removebg.buildRemovebgInvalidUrl(), '❌ ' + REMOVEBG_INVALID_URL_LEGACY);
    assert.equal(removebg.buildRemovebgCaption(), REMOVEBG_CAPTION_LEGACY);
    setFormatter(true);
});

test('removebg usage ON: formatter-কার্ড — 5 সারির সবকটাই থাকে, fold নয়', () => {
    setFormatter(true);
    const out = removebg.buildRemovebgUsage();
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(out.includes('*📸 ব্যাকগ্রাউন্ড-সরানো*'), 'শিরোনাম bold থাকে');
    assert.ok(out.includes('ব্যবহার:'), 'ব্যবহার-সারি থাকে');
    assert.ok(out.includes('• `.removebg <ছবির লিংক>`'), 'বুলেট 1 থাকে');
    assert.ok(out.includes('• ছবিতে রিপ্লাই দিয়ে `.removebg`'), 'বুলেট 2 থাকে');
    assert.ok(out.includes('• `.removebg` লিখে ছবি পাঠাও'), 'বুলেট 3 থাকে');
    assert.ok(out.includes('উদাহরণ: `.removebg https://example.com/image.jpg`'), 'উদাহরণ-URL পুরো থাকে (kvRow-কাটা নয়)');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
});

test('removebg invalidUrl + caption ON: invalidUrl-এ ❌ ফ্রেম, caption legacy-র byte-identical', () => {
    setFormatter(true);
    assert.equal(removebg.buildRemovebgInvalidUrl(), '❌ ' + REMOVEBG_INVALID_URL_LEGACY);
    assert.equal(removebg.buildRemovebgCaption(), REMOVEBG_CAPTION_LEGACY);
    assert.ok(removebg.buildRemovebgCaption().includes('মায়া'), 'ক্যাপশনে মায়া-ব্র্যান্ড থাকে');
});

test('removebg error-mapping OFF: ক্যাটালগ-ম্যাপিং (সব শাখা)', () => {
    setFormatter(false);
    assert.equal(removebg.mapRemovebgError({ response: { status: 429 }, message: 'x' }), '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।');
    assert.equal(removebg.mapRemovebgError({ response: { status: 400 }, message: 'x' }), '❌ ভুল ছবির লিংক বা ফরম্যাট।');
    assert.equal(removebg.mapRemovebgError({ response: { status: 500 }, message: 'x' }), '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।');
    assert.equal(removebg.mapRemovebgError({ code: 'ECONNABORTED', message: 'x' }), '❌ সময় শেষ। আবার চেষ্টা করো।');
    assert.equal(removebg.mapRemovebgError({ message: 'ECONNREFUSED foo' }), '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।');
    assert.equal(removebg.mapRemovebgError({ message: 'boom' }), '❌ ব্যাকগ্রাউন্ড সরানো যায়নি।');
    setFormatter(true);
});

test('removebg error ON: একক ❌ ফ্রেম, শব্দ ক্যাটালগের বাংলা', () => {
    setFormatter(true);
    const out = removebg.buildRemovebgError({ response: { status: 429 }, message: 'x' });
    assert.equal(out, '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।');
    assert.equal(removebg.buildRemovebgError({ message: 'boom' }), '❌ ব্যাকগ্রাউন্ড সরানো যায়নি।');
});

test('blur OFF: 3টি টেক্সট + ক্যাপশন ক্যাটালগ-বাংলা golden (U3-5)', () => {
    setFormatter(false);
    assert.equal(blur.buildBlurText('noQuotedImage'), BLUR_LEGACY.noQuotedImage);
    assert.equal(blur.buildBlurText('noImage'), BLUR_LEGACY.noImage);
    assert.equal(blur.buildBlurText('failed'), BLUR_LEGACY.failed);
    assert.equal(blur.buildBlurCaption(), BLUR_CAPTION_LEGACY);
    setFormatter(true);
});

test('blur ON: ❌ ফ্রেম জোড়া হয়, শব্দ ক্যাটালগের বাংলা (U3-5-এর আগে ON==OFF ছিল)', () => {
    setFormatter(true);
    assert.equal(blur.buildBlurText('noQuotedImage'), '❌ ' + BLUR_LEGACY.noQuotedImage);
    assert.equal(blur.buildBlurText('noImage'), '❌ ' + BLUR_LEGACY.noImage);
    assert.equal(blur.buildBlurText('failed'), BLUR_LEGACY.failed);
    assert.equal(blur.buildBlurCaption(), BLUR_CAPTION_LEGACY);
});

test('pair OFF: সব টেক্সট ক্যাটালগ-বাংলা golden (U3-5)', () => {
    setFormatter(false);
    for (const kind of ['noNumber', 'invalidNumber', 'notRegistered', 'waiting', 'serviceUnavailable', 'generateFailed', 'error']) {
        assert.equal(pair.buildPairText(kind), PAIR_LEGACY[kind], kind);
    }
    assert.equal(pair.buildPairText('code', '1234-5678'), 'তোমার পেয়ারিং-কোড: 1234-5678');
    assert.equal(pair.buildPairText('bogus-kind'), PAIR_LEGACY.error);
    setFormatter(true);
});

test('pair ON: info-ফ্রেম + একক ❌ ফ্রেম, শব্দ ক্যাটালগের বাংলা', () => {
    setFormatter(true);
    assert.equal(pair.buildPairText('noNumber'), 'ℹ️ ' + PAIR_LEGACY.noNumber);
    assert.equal(pair.buildPairText('waiting'), 'ℹ️ কোডের জন্য একটু অপেক্ষা করো');
    assert.equal(pair.buildPairText('invalidNumber'), '❌ ভুল নম্বর! সঠিক ফরম্যাটে দাও।');
    assert.equal(pair.buildPairText('notRegistered'), '❌ ওই নম্বর WhatsApp-এ নেই।');
    assert.equal(pair.buildPairText('serviceUnavailable'), '❌ সার্ভিস এখন বন্ধ আছে। আবার চেষ্টা করো।');
    assert.equal(pair.buildPairText('generateFailed'), '❌ পেয়ারিং-কোড বানানো যায়নি। আবার চেষ্টা করো।');
    assert.equal(pair.buildPairText('error'), '❌ একটা সমস্যা হয়েছে। আবার চেষ্টা করো।');
});

test('pair code ON: code-স্প্যান — লম্বা কোডও কাটা পড়ে না (kvRow নয়)', () => {
    setFormatter(true);
    assert.equal(pair.buildPairText('code', '1234-5678'), 'তোমার পেয়ারিং-কোড: `1234-5678`');
    const longCode = 'ABCDEFGH12345678ABCDEFGH12345678ABCDEFGH'; // 40 অক্ষর — kvRow 38-এ কাটত
    assert.equal(pair.buildPairText('code', longCode), 'তোমার পেয়ারিং-কোড: `' + longCode + '`');
    assert.ok(pair.buildPairText('code', longCode).includes(longCode), 'পুরো কোড থাকে');
});

// --- handler-স্তর: fake sock, no-network পথ ---
function fakeSock(captured) {
    return {
        sendMessage: async (_chatId, payload, _opts) => {
            captured.push(payload);
            return { key: { id: 'fake-' + captured.length } };
        }
    };
}
const FAKE_MSG = { key: { remoteJid: '123@s.whatsapp.net', id: 'm1' }, message: {} };

test('handler sticker no-media ON+OFF: throw নয়, builder-টেক্সটই পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        await sticker(fakeSock(captured), '123@s.whatsapp.net', FAKE_MSG);
        assert.equal(captured.length, 1, 'একটিই মেসেজ');
        assert.equal(captured[0].text, sticker.buildStickerText('noMedia'));
        assert.equal(captured[0].contextInfo.isForwarded, true, 'isForwarded অক্ষত');
    }
    setFormatter(true);
});

test('handler pair no-q + invalid ON+OFF: throw নয়, builder-টেক্সটই পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        await pair(fakeSock(captured), '123@s.whatsapp.net', FAKE_MSG, '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, pair.buildPairText('noNumber'));
        assert.equal(captured[0].contextInfo.isForwarded, true);
        const captured2 = [];
        await pair(fakeSock(captured2), '123@s.whatsapp.net', FAKE_MSG, 'abc');
        assert.equal(captured2.length, 1);
        assert.equal(captured2[0].text, pair.buildPairText('invalidNumber'));
    }
    setFormatter(true);
});

test('handler blur no-image ON+OFF: throw নয়, builder-টেক্সটই পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        await blur(fakeSock(captured), '123@s.whatsapp.net', FAKE_MSG, null);
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, blur.buildBlurText('noImage'));
    }
    setFormatter(true);
});

test('handler remini + removebg usage ON+OFF: throw নয়, builder-কার্ডই পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        await remini.reminiCommand(fakeSock(captured), '123@s.whatsapp.net', FAKE_MSG, []);
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, remini.buildReminiUsage());
        const captured2 = [];
        await removebg.exec(fakeSock(captured2), { key: { remoteJid: '123@s.whatsapp.net', id: 'm1' }, message: {} }, []);
        assert.equal(captured2.length, 1);
        assert.equal(captured2[0].text, removebg.buildRemovebgUsage());
    }
    setFormatter(true);
});

test('source-confinement: formatter-ওয়্যারিং শুধু 5 ফাইলে, প্রতিটিতে 1 require', () => {
    for (const f of ['sticker.js', 'remini.js', 'removebg.js', 'img-blur.js', 'pair.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.equal(
            (src.match(/require\('\.\.\/lib\/mayaFormatter'\)/g) || []).length,
            1, f + ': formatter require ঠিক 1টি'
        );
        assert.ok(src.includes('function formatterEnabled()'), f + ': kill-switch আছে');
        assert.ok(!/forwardingScore/.test(src), f + ': forwardingScore নেই');
        assert.ok(!/Mahiru|MAHIRU|mahiru/.test(src), f + ': Mahiru-টেক্সট নেই');
    }
});
