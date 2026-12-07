'use strict';
/**
 * Maya U3-6 — M-04 আইকন-একীকরণ (U3-4-এর OFF-mode prefix-বিচ্যুতির ফিক্স)।
 *   lib/messageConfig.js — reply-স্তরের সাফল্য/ব্যর্থতা-বাক্যে '✅ '/'❌ '
 *   প্রিফিক্স এখন ক্যাটালগেই থাকে; formatter ON হলে সংশ্লিষ্ট builder
 *   (fmt.success/error) ক্যাটালগের leading-আইকন call-site-এ strip করে
 *   নিজের একক ফ্রেম বসায় — ON-আউটপুটে ঠিক 1টি আইকন, সাফল্য/ব্যর্থতা-
 *   পথে ON == OFF (byte-identical)।
 *
 *   চুক্তি (U3-5-এর "OFF = plain ক্যাটালগ, ON = ফ্রেম + ক্যাটালগ"-এর
 *   সংশোধন): OFF = ক্যাটালগ-আইকনসহ বাক্য; ON = ফ্রেম + strip-করা
 *   ক্যাটালগ (ঠিক 1টি আইকন)। আক্ষরিক ON==OFF শুধু সাফল্য/ব্যর্থতা-
 *   পথে সত্যি — গেট/usage-পথে ON-এ ⚠️/ℹ️ ফ্রেম জোড়া হয়, OFF-এ
 *   plain (F7-প্যাটার্ন বহাল)।
 *
 *   সিদ্ধান্ত-নোট:
 *   - gate/usage/enforce/card/লেবেল/টাইটেল/ফ্র্যাগমেন্ট/প্রগ্রেস/
 *     গেম-ইভেন্ট plain থাকে (gate.owner-এ 🔒, selfKick-এ 🤖 অক্ষত)।
 *   - remini/removebg.success ও imgBlur.success ক্যাপশন-ফ্র্যাগমেন্ট
 *     বলে plain ('✨ '+bold+brand-লাইন / '[ ✔ ]' নিজস্ব চিহ্ন)।
 *   - MEDIA.fail.simageDone '✅ ' পায় — সাফল্য-বাক্য (fail.*-এ
 *     ভুল-বাক্সে থাকলেও অর্থ সাফল্য); '❌ ' হলে নিজের অর্থের বিরোধী হতো।
 *   - কেন্দ্রীয় formatter-বদল নেই: fmt.error/success নিজে strip করে
 *     না — strip ছাড়া দিলে double-আইকন হতো (নিচে §7-এ প্রমাণিত),
 *     তাই strip per-call-site (kick/promote/mute/unmute/resetlink;
 *     demote/groupmanage-এ F7-থেকেই ছিল; remini/removebg/pair/
 *     img-blur-এ stripEmojis সব emoji সরায়)।
 *   - MEDIA.fail.cropUsage '❌ ✂️ ...' — ✂️ অর্থের অংশ; কল-সাইট
 *     এখনো নেই (U3-6-ব্যাচে তারের সময় stripEmojis-ধরনের strip লাগবে)।
 *
 * Run: node tests/U3_6_icon_unification.test.js (exit 0 = all pass)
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
const fmt = require('../lib/mayaFormatter');
const { MODERATION, TOGGLE, FUN, MEDIA, FALLBACK_MESSAGE, getCatalogMessage } = require('../lib/messageConfig');
const kick = require('../commands/kick');
const promote = require('../commands/promote');
const demote = require('../commands/demote');
const groupmanage = require('../commands/groupmanage');
const mute = require('../commands/mute');
const unmute = require('../commands/unmute');
const resetlink = require('../commands/resetlink');
const remini = require('../commands/remini');
const removebg = require('../commands/removebg');
const pair = require('../commands/pair');
const blur = require('../commands/img-blur');

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}
/** '✅ '/'❌ ' গোনা (ফ্রেম-আইকন — অন্য emoji নয়)। */
function countFrameIcons(s) {
    return (String(s).match(/✅|❌/g) || []).length;
}
/** string-পাতা সংগ্রহ (walk — ফাংশন-মান বাদ, সেগুলো আলাদা assert)। */
function stringLeaves(node, prefix, out = []) {
    for (const [k, v] of Object.entries(node)) {
        if (typeof v === 'string') out.push([prefix + k, v]);
        else if (typeof v === 'object' && v !== null) stringLeaves(v, prefix + k + '.', out);
    }
    return out;
}

// --- ১. ক্যাটালগ: reply-স্তরের সাফল্য → ✅, ব্যর্থতা → ❌ (সব সেকশন) ---
test('catalog: success.* — ✅; fail.* — ❌ (MODERATION/FUN/MEDIA সাব-অবজেক্ট)', () => {
    for (const [key, value] of stringLeaves(MODERATION.success, 'MODERATION.success.')) {
        assert.ok(value.startsWith('✅ '), key + ' ✅ দিয়ে শুরু: ' + value);
    }
    for (const [key, value] of stringLeaves(MODERATION.fail, 'MODERATION.fail.')) {
        assert.ok(value.startsWith('❌ '), key + ' ❌ দিয়ে শুরু: ' + value);
    }
    for (const [key, value] of stringLeaves(FUN.fail, 'FUN.fail.')) {
        assert.ok(value.startsWith('❌ '), key + ' ❌ দিয়ে শুরু: ' + value);
    }
    assert.ok(FUN.meme.fail.startsWith('❌ '), 'FUN.meme.fail ❌');
    assert.ok(FUN.ship.success.startsWith('✅ '), 'FUN.ship.success ✅');
    assert.ok(FUN.trivia.fetchFail.startsWith('❌ '), 'FUN.trivia.fetchFail ❌');
    assert.ok(FUN.tictactoe.startFail.startsWith('❌ '), 'FUN.tictactoe.startFail ❌');
    assert.ok(FUN.tictactoe.invalidMove.startsWith('❌ '), 'FUN.tictactoe.invalidMove ❌');
    for (const [key, value] of stringLeaves(MEDIA.fail, 'MEDIA.fail.')) {
        if (key === 'MEDIA.fail.simageDone') {
            assert.ok(value.startsWith('✅ '), key + ' ✅ (সাফল্য-বাক্য — ব্যতিক্রম, নিচে §4 দেখো)');
        } else {
            assert.ok(value.startsWith('❌ '), key + ' ❌ দিয়ে শুরু: ' + value);
        }
    }
    // ফাংশন-মান success/fail কী — নমুনা-arg দিয়ে ডেকে যাচাই
    assert.ok(MODERATION.success.kicked(['@8801733333333']).startsWith('✅ '), 'success.kicked ✅');
    assert.ok(MODERATION.success.banned('8801733333333@s.whatsapp.net').startsWith('✅ '), 'success.banned ✅');
    assert.ok(MODERATION.success.alreadyBanned('8801733333333').startsWith('✅ '), 'success.alreadyBanned ✅');
    assert.ok(MODERATION.success.unbanned('8801733333333').startsWith('✅ '), 'success.unbanned ✅');
    assert.ok(MODERATION.success.notBanned('8801733333333').startsWith('✅ '), 'success.notBanned ✅');
    assert.ok(MODERATION.success.mutedFor(10).startsWith('✅ '), 'success.mutedFor ✅');
    assert.ok(MODERATION.success.resetLink('AbCd').startsWith('✅ '), 'success.resetLink ✅');
    assert.ok(MODERATION.success.warningsCount(2).startsWith('✅ '), 'success.warningsCount ✅');
    for (const a of ['kick', 'ban', 'unban', 'promote', 'demote', 'warn', 'resetLink', 'groupDesc', 'groupName', 'groupPhoto', 'mute']) {
        assert.ok(MODERATION.fail.action(a).startsWith('❌ '), 'fail.action(' + a + ') ❌');
    }
    assert.ok(MEDIA.lyrics.notFound('Tum Hi Ho').startsWith('❌ '), 'MEDIA.lyrics.notFound ❌');
    assert.ok(MEDIA.lyrics.fail('Tum Hi Ho').startsWith('❌ '), 'MEDIA.lyrics.fail ❌');
    // TOGGLE: নামে success/fail নয়, কিন্তু reply-স্তরের সাফল্য/ব্যর্থতা
    assert.ok(TOGGLE.anticall.changed(true).startsWith('✅ '), 'TOGGLE.anticall.changed ✅');
    assert.ok(TOGGLE.anticall.changed(false).startsWith('✅ '), 'TOGGLE.anticall.changed(false) ✅');
    assert.ok(TOGGLE.autoread.changed(true).startsWith('✅ '), 'TOGGLE.autoread.changed ✅');
    assert.ok(TOGGLE.autoread.fail.startsWith('❌ '), 'TOGGLE.autoread.fail ❌');
    assert.ok(TOGGLE.autostatus.viewEnabled.startsWith('✅ '), 'TOGGLE.autostatus.viewEnabled ✅');
    assert.ok(TOGGLE.autostatus.viewDisabled.startsWith('✅ '), 'TOGGLE.autostatus.viewDisabled ✅ (অবস্থা "বন্ধ" শব্দেই আছে)');
    assert.ok(TOGGLE.autostatus.reactEnabled.startsWith('✅ '), 'TOGGLE.autostatus.reactEnabled ✅');
    assert.ok(TOGGLE.autostatus.reactDisabled.startsWith('✅ '), 'TOGGLE.autostatus.reactDisabled ✅');
    assert.ok(TOGGLE.autostatus.invalidReact.startsWith('❌ '), 'TOGGLE.autostatus.invalidReact ❌');
    assert.ok(TOGGLE.autotyping.changed(true).startsWith('✅ '), 'TOGGLE.autotyping.changed ✅');
    assert.ok(TOGGLE.autotyping.fail.startsWith('❌ '), 'TOGGLE.autotyping.fail ❌');
    assert.ok(TOGGLE.pmblocker.msgUpdated.startsWith('✅ '), 'TOGGLE.pmblocker.msgUpdated ✅');
    assert.ok(TOGGLE.pmblocker.changed(true).startsWith('✅ '), 'TOGGLE.pmblocker.changed ✅');
    // MEDIA fail-পরিবার (remini/removebg/pair/imgBlur/gif)
    for (const k of ['fail', 'rateLimit', 'invalidImage', 'serverError', 'timeout', 'networkError', 'processingFailed']) {
        assert.ok(MEDIA.remini[k].startsWith('❌ '), 'MEDIA.remini.' + k + ' ❌');
    }
    for (const k of ['fail', 'rateLimit', 'invalidImage', 'serverError', 'timeout', 'networkError']) {
        assert.ok(MEDIA.removebg[k].startsWith('❌ '), 'MEDIA.removebg.' + k + ' ❌');
    }
    for (const k of ['invalidNumber', 'notRegistered', 'serviceUnavailable', 'generateFailed', 'error']) {
        assert.ok(MEDIA.pair[k].startsWith('❌ '), 'MEDIA.pair.' + k + ' ❌');
    }
    assert.ok(MEDIA.imgBlur.failed.startsWith('❌ '), 'MEDIA.imgBlur.failed ❌');
    assert.ok(MEDIA.gif.fail.startsWith('❌ '), 'MEDIA.gif.fail ❌');
    assert.ok(MEDIA.gif.noResults.startsWith('❌ '), 'MEDIA.gif.noResults ❌');
    // FALLBACK আগেই ❌ ছিল — অপরিবর্তিত
    assert.equal(FALLBACK_MESSAGE, '❌ কিছু একটা ভুল হয়েছে — আবার চেষ্টা করো।');
});

// --- ২. ক্যাটালগ: gate/usage/enforce/card/লেবেল/ফ্র্যাগমেন্ট/গেম-ইভেন্ট plain ---
test('catalog: gate/usage/enforce/card/লেবেল/প্রগ্রেস/গেম-ইভেন্ট — ✅/❌ নেই; gate.owner-এ 🔒', () => {
    for (const [key, value] of stringLeaves(MODERATION.gate, 'MODERATION.gate.')) {
        assert.ok(!value.startsWith('✅ ') && !value.startsWith('❌ '), key + ' plain: ' + value);
    }
    assert.equal(MODERATION.gate.owner, '🔒 এই কমান্ড শুধু ওনার ব্যবহার করতে পারবেন।');
    assert.ok(MODERATION.gate.selfKick.startsWith('🤖 '), 'gate.selfKick 🤖 অক্ষত');
    for (const [key, value] of stringLeaves(MODERATION.usage, 'MODERATION.usage.')) {
        assert.ok(!value.startsWith('✅ ') && !value.startsWith('❌ '), key + ' plain: ' + value);
    }
    for (const [key, value] of stringLeaves(MODERATION.enforce, 'MODERATION.enforce.')) {
        assert.ok(!value.startsWith('✅ ') && !value.startsWith('❌ '), key + ' plain: ' + value);
    }
    for (const [key, value] of stringLeaves(MODERATION.card, 'MODERATION.card.')) {
        assert.ok(!value.startsWith('✅ ') && !value.startsWith('❌ '), key + ' plain: ' + value);
    }
    // TOGGLE: help/status/usage/লেবেল plain
    assert.ok(!TOGGLE.anticall.help.startsWith('✅ ') && !TOGGLE.anticall.help.startsWith('❌ '), 'anticall.help plain');
    assert.ok(!TOGGLE.anticall.status(true).startsWith('✅ ') && !TOGGLE.anticall.status(true).startsWith('❌ '), 'anticall.status plain (স্ট্যাটাস-জবাব)');
    assert.ok(!TOGGLE.autoread.usage.startsWith('❌ '), 'autoread.usage plain');
    for (const k of ['settingsTitle', 'viewLabel', 'reactLabel', 'usage', 'reactUsage']) {
        assert.ok(!TOGGLE.autostatus[k].startsWith('✅ ') && !TOGGLE.autostatus[k].startsWith('❌ '), 'autostatus.' + k + ' plain');
    }
    assert.ok(!TOGGLE.autotyping.usage.startsWith('❌ '), 'autotyping.usage plain');
    assert.ok(!TOGGLE.pmblocker.blockedDefault.startsWith('✅ ') && !TOGGLE.pmblocker.blockedDefault.startsWith('❌ '), 'pmblocker.blockedDefault plain (নোটিশ)');
    assert.ok(!TOGGLE.pmblocker.help.startsWith('❌ '), 'pmblocker.help plain');
    assert.ok(!TOGGLE.pmblocker.status(true, 'x').startsWith('✅ '), 'pmblocker.status plain (স্ট্যাটাস-জবাব)');
    assert.ok(!TOGGLE.pmblocker.setmsgUsage.startsWith('❌ '), 'pmblocker.setmsgUsage plain');
    assert.equal(TOGGLE.welcome.defaultGroupName, 'আমাদের গ্রুপ');
    assert.equal(TOGGLE.welcome.defaultGroupDesc, 'কোনো বর্ণনা নেই');
    assert.ok(!TOGGLE.goodbye.fallbackLeave('8801911111111').startsWith('✅ '), 'goodbye.fallbackLeave plain (কনটেন্ট)');
    // FUN: usage/লেবেল/গেম-ইভেন্ট plain (নিজস্ব ইভেন্ট-emoji বা নোটিশ)
    for (const [key, value] of stringLeaves(FUN.usage, 'FUN.usage.')) {
        assert.ok(!value.startsWith('✅ ') && !value.startsWith('❌ '), key + ' plain');
    }
    assert.ok(!FUN.retrySoon.startsWith('❌ '), 'FUN.retrySoon plain (নোটিশ)');
    assert.equal(FUN.meme.caption, 'তোমার চিমস মিম! 🐕');
    assert.equal(FUN.meme.anotherButton, '🎭 আরেকটি মিম');
    assert.equal(FUN.meme.jokeButton, '😄 জোক');
    assert.ok(!FUN.trivia.alreadyInProgress.startsWith('❌ '), 'trivia.alreadyInProgress plain (গেট)');
    assert.ok(!FUN.trivia.noGame.startsWith('❌ '), 'trivia.noGame plain (গেট)');
    assert.ok(!FUN.trivia.correct('X').startsWith('✅ '), 'trivia.correct plain (গেম-উত্তর ফ্রেম)');
    assert.ok(!FUN.trivia.wrong('X').startsWith('❌ '), 'trivia.wrong plain (গেম-উত্তর ফ্রেম)');
    assert.ok(!FUN.tictactoe.stillInGame.startsWith('❌ '), 'tictactoe.stillInGame plain (গেট)');
    assert.ok(!FUN.tictactoe.notYourTurn.startsWith('❌ '), 'tictactoe.notYourTurn plain (গেট)');
    assert.ok(FUN.tictactoe.wins('8801').startsWith('🎉 '), 'tictactoe.wins নিজস্ব 🎉 (plain — ✅ নয়)');
    assert.ok(FUN.tictactoe.surrendered('8801', '8802').startsWith('🏳️ '), 'tictactoe.surrendered নিজস্ব 🏳️');
    assert.ok(FUN.tictactoe.draw.startsWith('🤝 '), 'tictactoe.draw নিজস্ব 🤝');
    assert.ok(FUN.tictactoe.waiting('.ttt ').startsWith('⏳ '), 'tictactoe.waiting নিজস্ব ⏳');
    assert.ok(!FUN.hangman.started('_ _').startsWith('✅ '), 'hangman.started plain (গেম-ইভেন্ট)');
    assert.ok(!FUN.hangman.won('bot').startsWith('✅ '), 'hangman.won plain (গেম-ইভেন্ট)');
    assert.ok(!FUN.hangman.gameOver('bot').startsWith('❌ '), 'hangman.gameOver plain (গেম-ইভেন্ট)');
    assert.ok(!FUN.hangman.wrongGuess(5).startsWith('❌ '), 'hangman.wrongGuess plain (গেম-ইভেন্ট)');
    assert.ok(!FUN.hangman.goodGuess('b _ t').startsWith('✅ '), 'hangman.goodGuess plain (গেম-ইভেন্ট)');
    // MEDIA: টাইটেল/usage/লেবেল/প্রগ্রেস/কোড-লেবেল plain
    assert.equal(MEDIA.remini.title, '📸 Remini AI ছবি-উন্নতকরণ');
    assert.ok(!MEDIA.remini.usage.startsWith('❌ '), 'remini.usage plain');
    assert.equal(MEDIA.removebg.title, '📸 ব্যাকগ্রাউন্ড-সরানো');
    assert.ok(!MEDIA.removebg.usage.startsWith('❌ '), 'removebg.usage plain');
    assert.ok(!MEDIA.pair.noNumber.startsWith('❌ '), 'pair.noNumber plain (usage)');
    assert.ok(!MEDIA.pair.waiting.startsWith('❌ '), 'pair.waiting plain (প্রগ্রেস)');
    assert.equal(MEDIA.pair.codeLabel, 'তোমার পেয়ারিং-কোড: ');
    assert.ok(!MEDIA.imgBlur.noQuotedImage.startsWith('❌ '), 'imgBlur.noQuotedImage plain (usage)');
    assert.ok(!MEDIA.imgBlur.noImage.startsWith('❌ '), 'imgBlur.noImage plain (usage)');
    assert.ok(!MEDIA.gif.usage.startsWith('❌ '), 'gif.usage plain');
    assert.ok(!MEDIA.gif.caption('cat').startsWith('❌ '), 'gif.caption plain (কনটেন্ট)');
    assert.ok(!MEDIA.lyrics.usage.startsWith('❌ '), 'lyrics.usage plain');
});

// --- ৩. ক্যাটালগ: ক্যাপশন-ফ্র্যাগমেন্ট plain (সাফল্য-নাম হলেও) ---
test('catalog: remini/removebg/imgBlur.success plain — ক্যাপশন-ফ্র্যাগমেন্ট (✨/[ ✔ ])', () => {
    assert.equal(MEDIA.remini.success, 'ছবি উন্নত করা হয়েছে!');
    assert.equal(MEDIA.removebg.success, 'ব্যাকগ্রাউন্ড সরানো হয়েছে!');
    assert.equal(MEDIA.imgBlur.success, '[ ✔ ] ছবি ব্লার করা হয়েছে');
    // ক্যাপশনে ✅ জোড়া হয় না — '✨ ' + bold + brand-লাইন অক্ষত
    setFormatter(false);
    assert.equal(remini.buildReminiCaption(), '✨ *ছবি উন্নত করা হয়েছে!*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(removebg.buildRemovebgCaption(), '✨ *ব্যাকগ্রাউন্ড সরানো হয়েছে!*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(blur.buildBlurCaption(), '*[ ✔ ] ছবি ব্লার করা হয়েছে*');
    setFormatter(true);
    assert.equal(remini.buildReminiCaption(), '✨ *ছবি উন্নত করা হয়েছে!*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(removebg.buildRemovebgCaption(), '✨ *ব্যাকগ্রাউন্ড সরানো হয়েছে!*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(blur.buildBlurCaption(), '*[ ✔ ] ছবি ব্লার করা হয়েছে*');
    setFormatter(true);
});

// --- ৪. ক্যাটালগ: simageDone ব্যতিক্রম + cropUsage নোট ---
test('catalog: simageDone ✅ (সাফল্য-বাক্য); cropUsage ❌+✂️', () => {
    assert.equal(MEDIA.fail.simageDone, '✅ ছবিতে কনভার্ট করা হয়েছে!');
    assert.ok(!MEDIA.fail.simageDone.startsWith('❌ '), 'simageDone-এ ❌ নয় — সাফল্য-বাক্যে ❌ নিজের অর্থের বিরোধী হতো');
    assert.equal(MEDIA.fail.cropUsage, '❌ ✂️ যে *স্টিকার*, *ছবি* বা *ভিডিও* ক্রপ করতে চাও, সেটিতে রিপ্লাই দাও।');
    assert.equal(getCatalogMessage('MEDIA', 'fail.simageDone'), MEDIA.fail.simageDone);
    assert.equal(getCatalogMessage('MEDIA', 'fail.cropUsage'), MEDIA.fail.cropUsage);
});

// --- ৫. builder OFF: demote/warn/resetlink/groupmanage + siblings — pre-U3-4 prefixed UX ---
test('builders OFF: demote/resetlink/groupmanage/kick/promote/mute/unmute — সাফল্যে ✅, ব্যর্থতায় ❌', () => {
    setFormatter(false);
    assert.equal(demote.buildDemoteText('failed'), '❌ ডিমোট করা যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।');
    assert.equal(demote.buildDemoteText('rateLimit'), '❌ রেট লিমিট পেরিয়ে গেছে — কয়েক সেকেন্ড পর আবার চেষ্টা করো।');
    assert.equal(resetlink.buildResetlinkText('success', 'AbCd'), '✅ গ্রুপের লিংক রিসেট করা হয়েছে।\n\n📌 নতুন লিংক:\nhttps://chat.whatsapp.com/AbCd');
    assert.equal(resetlink.buildResetlinkText('failed'), '❌ গ্রুপের লিংক রিসেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('successDesc'), '✅ গ্রুপের বর্ণনা আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successName'), '✅ গ্রুপের নাম আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successPhoto'), '✅ গ্রুপের প্রোফাইল ছবি আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('failDesc'), '❌ গ্রুপের বর্ণনা আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failName'), '❌ গ্রুপের নাম আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failPhoto'), '❌ গ্রুপের প্রোফাইল ছবি আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(kick.buildKickText('kicked', ['@8801733333333']), '✅ @8801733333333 কে কিক করা হয়েছে।');
    assert.equal(kick.buildKickText('failed'), '❌ কিক করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(promote.buildPromoteText('failed'), '❌ প্রমোট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(mute.buildMuteText('muted'), '✅ গ্রুপ মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('mutedFor', 5), '✅ গ্রুপ 5 মিনিটের জন্য মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('unmuted'), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('error'), '❌ গ্রুপ মিউট/আনমিউট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(unmute.buildUnmuteText(), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    // siblings — formatter নেই, ক্যাটালগ-পরিবর্তনেই ঠিক হয়
    assert.ok(MODERATION.success.banned('8801733333333').startsWith('✅ '), 'ban সাফল্য ✅');
    assert.ok(MODERATION.success.alreadyBanned('8801733333333').startsWith('✅ '), 'ban already ✅');
    assert.ok(MODERATION.success.unbanned('8801733333333').startsWith('✅ '), 'unban সাফল্য ✅');
    assert.ok(MODERATION.success.notBanned('8801733333333').startsWith('✅ '), 'unban notBanned ✅');
    assert.ok(MODERATION.fail.action('ban').startsWith('❌ '), 'ban ব্যর্থতা ❌');
    assert.ok(MODERATION.fail.action('unban').startsWith('❌ '), 'unban ব্যর্থতা ❌');
    assert.ok(MODERATION.fail.cannotBanBot.startsWith('❌ '), 'cannotBanBot ❌');
    assert.ok(MODERATION.fail.warnAdmin.startsWith('❌ '), 'warn ব্যর্থতা ❌');
    assert.ok(MODERATION.fail.action('warn').startsWith('❌ '), 'warn action-ব্যর্থতা ❌');
    assert.ok(MODERATION.success.warningsCount(3).startsWith('✅ '), 'warnings সংখ্যা ✅');
    // গেট/usage OFF-এ plain থাকে (M-04-এর বাইরে)
    assert.equal(kick.buildKickText('botAdmin'), MODERATION.gate.botAdmin);
    assert.equal(kick.buildKickText('noTarget'), MODERATION.usage.noTarget('kick'));
    assert.equal(groupmanage.buildGroupManageText('usageDesc'), MODERATION.usage.setDesc);
    setFormatter(true);
});

// --- ৬. builder ON: ঠিক 1টি ফ্রেম-আইকন — double নয়; সাফল্য/ব্যর্থতা-পথে ON == OFF ---
test('builders ON: সাফল্য/ব্যর্থতা-পথে ঠিক 1টি আইকন, ON == OFF; গেটে ⚠️/ℹ️ ফ্রেম', () => {
    setFormatter(true);
    const cases = [
        ['kick.kicked', kick.buildKickText('kicked', ['@8801733333333'])],
        ['kick.failed', kick.buildKickText('failed')],
        ['promote.failed', promote.buildPromoteText('failed')],
        ['demote.failed', demote.buildDemoteText('failed')],
        ['demote.rateLimit', demote.buildDemoteText('rateLimit')],
        ['mute.muted', mute.buildMuteText('muted')],
        ['mute.mutedFor', mute.buildMuteText('mutedFor', 5)],
        ['mute.error', mute.buildMuteText('error')],
        ['unmute', unmute.buildUnmuteText()],
        ['resetlink.success', resetlink.buildResetlinkText('success', 'AbCd')],
        ['resetlink.failed', resetlink.buildResetlinkText('failed')],
        ['groupmanage.successDesc', groupmanage.buildGroupManageText('successDesc')],
        ['groupmanage.failDesc', groupmanage.buildGroupManageText('failDesc')],
        ['remini.error', remini.buildReminiError({ message: 'boom' })],
        ['removebg.error', removebg.buildRemovebgError({ message: 'boom' })],
        ['pair.invalidNumber', pair.buildPairText('invalidNumber')],
        ['blur.failed', blur.buildBlurText('failed')]
    ];
    for (const [name, on] of cases) {
        assert.equal(countFrameIcons(on), 1, name + ': ON-এ ঠিক 1টি ✅/❌: ' + on);
        assert.ok(!on.includes('✅ ✅') && !on.includes('❌ ❌') && !on.includes('✅ ❌') && !on.includes('❌ ✅'), name + ': double-আইকন নেই');
    }
    // ON == OFF (সাফল্য/ব্যর্থতা-পথে) — OFF-মান ক্যাটালগ-আইকনসহই
    setFormatter(false);
    const off = {
        kickFailed: kick.buildKickText('failed'),
        kickKicked: kick.buildKickText('kicked', ['@8801733333333']),
        resetlinkSuccess: resetlink.buildResetlinkText('success', 'AbCd'),
        muteMuted: mute.buildMuteText('muted'),
        demoteFailed: demote.buildDemoteText('failed'),
        gmSuccess: groupmanage.buildGroupManageText('successDesc'),
        reminiErr: remini.buildReminiError({ message: 'boom' }),
        pairInv: pair.buildPairText('invalidNumber'),
        blurFailed: blur.buildBlurText('failed')
    };
    setFormatter(true);
    assert.equal(kick.buildKickText('failed'), off.kickFailed, 'kick failed ON == OFF');
    assert.equal(kick.buildKickText('kicked', ['@8801733333333']), off.kickKicked, 'kick kicked ON == OFF');
    assert.equal(resetlink.buildResetlinkText('success', 'AbCd'), off.resetlinkSuccess, 'resetlink success ON == OFF');
    assert.equal(mute.buildMuteText('muted'), off.muteMuted, 'mute ON == OFF');
    assert.equal(demote.buildDemoteText('failed'), off.demoteFailed, 'demote ON == OFF');
    assert.equal(groupmanage.buildGroupManageText('successDesc'), off.gmSuccess, 'groupmanage ON == OFF');
    assert.equal(remini.buildReminiError({ message: 'boom' }), off.reminiErr, 'remini error ON == OFF');
    assert.equal(pair.buildPairText('invalidNumber'), off.pairInv, 'pair ON == OFF');
    assert.equal(blur.buildBlurText('failed'), off.blurFailed, 'blur ON == OFF');
    // resetLink-এর 📌 ON-এ অক্ষত থাকে (comfort-enforce দ্বিতীয় emoji কাটত — strip-ই রক্ষা করে)
    assert.ok(resetlink.buildResetlinkText('success', 'AbCd').includes('📌 নতুন লিংক:'), 'resetlink ON-এ 📌 থাকে');
    // গেট/usage-পথ: ON-এ ফ্রেম, OFF-এ plain (F7-প্যাটার্ন বহাল — M-04-এর বাইরে)
    assert.equal(kick.buildKickText('botAdmin'), '⚠️ ' + MODERATION.gate.botAdmin);
    assert.equal(kick.buildKickText('noTarget'), 'ℹ️ ' + MODERATION.usage.noTarget('kick'));
    assert.equal(groupmanage.buildGroupManageText('usageDesc'), 'ℹ️ ' + MODERATION.usage.setDesc);
    assert.equal(pair.buildPairText('noNumber'), 'ℹ️ ' + MEDIA.pair.noNumber);
    setFormatter(true);
});

// --- ৭. formatter: কেন্দ্রীয় strip নেই — strip ছাড়া double হতো (call-site strip-এর কারণ) ---
test('formatter: central strip নেই — fmt.error/success নিজে ক্যাটালগ-আইকন সরায় না', () => {
    // strip ছাড়া সরাসরি দিলে double-আইকন হয় — তাই strip per-call-site
    assert.equal(fmt.error(MODERATION.fail.action('kick')), '❌ ❌ কিক করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(fmt.success(MODERATION.success.muted), '✅ ✅ গ্রুপ মিউট করা হয়েছে।');
    // resetLink: strip ছাড়া double-✅ + 📌 হারায় (comfort-enforce ১ emoji/লাইন)
    const noStrip = fmt.success(MODERATION.success.resetLink('AbCd'));
    assert.ok(noStrip.startsWith('✅ ✅ '), 'strip ছাড়া double-✅: ' + noStrip.slice(0, 20));
    assert.ok(!noStrip.includes('📌'), 'strip ছাড়া 📌 হারায় — strip-ই রক্ষা করে');
    // builder-গুলো strip করে বলেই ON-আউটপুট একক-আইকন + 📌 অক্ষত (§6)
    setFormatter(true);
    assert.equal(resetlink.buildResetlinkText('success', 'AbCd'), MODERATION.success.resetLink('AbCd'));
    setFormatter(true);
});

// --- ৮. source: warn.js ক্যাটালগ-ব্যর্থতা সরাসরি পাঠায়; strip-সাইটগুলো আছে ---
test('source: warn.js ক্যাটালগ-ব্যর্থতা পাঠায়; 5 ফাইলে stripLeadingEmoji + remini/pair/blur-এ stripEmojis', () => {
    const warnSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'warn.js'), 'utf8');
    assert.ok(warnSrc.includes("MODERATION.fail.action('warn')"), 'warn.js fail.action পাঠায়');
    assert.ok(warnSrc.includes('MODERATION.fail.warnAdmin'), 'warn.js fail.warnAdmin পাঠায়');
    assert.ok(warnSrc.includes('MODERATION.fail.rateLimit'), 'warn.js fail.rateLimit পাঠায়');
    assert.ok(!warnSrc.includes('mayaFormatter'), 'warn.js-এ formatter পথ নেই — ক্যাটালগ-পরিবর্তনেই ঠিক হয়');
    for (const f of ['kick.js', 'promote.js', 'mute.js', 'unmute.js', 'resetlink.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.ok(src.includes('function stripLeadingEmoji'), f + ': stripLeadingEmoji আছে');
        assert.ok(src.includes('stripLeadingEmoji(legacy)'), f + ': ON-সাইটে strip ব্যবহার হয়');
    }
    for (const f of ['remini.js', 'removebg.js', 'pair.js', 'img-blur.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.ok(src.includes('function stripEmojis'), f + ': stripEmojis আছে (সব emoji সরায় — ❌-প্রিফিক্স ON-এ কাটা যায়)');
    }
    // demote/groupmanage-এ F7-থেকেই strip ছিল — U3-6-এ কোড-বদল লাগেনি
    for (const f of ['demote.js', 'groupmanage.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.ok(src.includes('stripLeadingEmoji(legacy)'), f + ': F7-strip বহাল');
    }
    // lib/mayaFormatter.js ছোঁয়া হয়নি — central strip নেই
    const fmtSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaFormatter.js'), 'utf8');
    assert.ok(!/stripLeadingEmoji|stripEmojis/.test(fmtSrc), 'mayaFormatter-এ কোনো strip নেই (per-call-site নীতি)');
});

// --- ৯. কমান্ড-সংখ্যা অপরিবর্তিত ---
test('commands: 323 ফাইল (v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323) / মোট 318 (U3 total 318 অটুট — APEX/A4/.rewards-এর U3-ক্যাটালগ এন্ট্রি নেই) — D2-4: .myname ১০৯তম; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession + 21 Nobita + 6 M unlocker (Shotfix 13) = 304; Google APIs: +3 = 307 − 1 = 306; v8.0 U13: .sgit +1 = 307', () => {
    const files = fs.readdirSync(path.join(__dirname, '..', 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, 'commands/*.js = 323');
});
