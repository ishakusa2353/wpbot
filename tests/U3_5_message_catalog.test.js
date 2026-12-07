'use strict';
/**
 * Maya U3-5 — টগল/ফান/মিডিয়া ক্যাটালগ (F-02 / M-01 / M-07)।
 *   lib/messageConfig.js — TOGGLE/FUN/MEDIA সেকশন + জেনেরিক
 *   getCatalogMessage(section, path, ...args) রিজলভার; getModerationMessage
 *   এখন তার wrapper (backward-compat — U3-4-এর ১৬ কমান্ড ভাঙে না);
 *   মাইগ্রেট করা সাইটগুলো (anticall/autoread/autostatus/autotyping/
 *   pmblocker/welcome/goodbye/tictactoe/hangman/trivia/meme/remini/
 *   removebg/pair/img-blur/gif/lyrics) ক্যাটালগের একই বাক্য পাঠায়।
 *
 *   স্কোপ-নোট:
 *   - FUN.fail.* ও MEDIA.fail.*-এ U3-6-ব্যাচের ১-লাইন fail-কী আগেই
 *     রাখা হয়েছে (শুধু কল-সাইট বাকি) — এই টেস্ট সেগুলোও assert করে।
 *   - tictactoe-র বোর্ড-ফ্রেমের স্ট্যাটিক লেবেল (শিরোনাম/Room ID/
 *     Rules-লাইন) অডিট-স্কোপের বাইরে — ছোঁয়া হয়নি, grep-তালিকায় নেই।
 *   - welcome/goodbye-র F7-গেট: OFF-আউটপুট ক্যাটালগ-plain-এর সাথে
 *     byte-identical (F-গেটের আসল শর্ত); ON-এ formatter-ফ্রেম জোড়া
 *     হয় (welcome '❌ ', goodbye '⚠️ ') — অর্থাৎ আক্ষরিক ON==OFF
 *     নয়, যেমন U3-4-এর কোনো বিল্ডারেও নয় (kick ON = '⚠️ ' + OFF)।
 *     F7-টেস্টের welcome/goodbye golden U3-5-এ বাংলা করা হয়েছে
 *     (U3-4-এর F7-আপডেটের নজিরে); F6-টেস্টের remini/removebg/
 *     pair/img-blur golden-ও একইভাবে বাংলা করা হয়েছে।
 *   - remini/removebg-র 'উদাহরণ:'-সারি ও invalidUrl-শাখা ক্যাটালগে
 *     নেই — বিল্ডারে রাখা/গড়া হয়েছে (কমান্ড-নাম + উদাহরণ-URL —
 *     D-6 টেকনিক্যাল ব্যতিক্রম); invalidUrl-বাক্য invalidImage-কী
 *     দিয়ে গড়া। goodbye-র defaultLeave-এ মেনশন-বোল্ড (`*...*`)
 *     আগের মতো রাখা হয়েছে, আশপাশের ফাঁকা স্পেস বাদ।
 *   - handler-স্তর: শুধু no-network পথ (fake sock; anticall/
 *     pmblocker-এর state-লেখা পথ tmp-cwd-তে, work/data নোংরা হয় না)।
 *     meme/trivia-start/gif-fetch/lyrics-fetch নেটওয়ার্ক লাগে বলে
 *     handler-স্তরে নেই — ক্যাটালগ + grep-স্তরেই কভার।
 *
 *   U3-6-সংশোধন (M-04 আইকন-একীকরণ): reply-স্তরের সাফল্য/ব্যর্থতা-
 *   বাক্যে '✅ '/'❌ ' প্রিফিক্স এখন ক্যাটালগেই থাকে — OFF-আউটপুট
 *   ক্যাটালগ-আইকনসহ, ON-এ call-site strip + একক ফ্রেম; তাই §4-এর
 *   ON-assertion এখন ক্যাটালগ-মানই ('❌ ' + ক্যাটালগ নয়)। গেট/
 *   usage/লেবেল/ক্যাপশন-ফ্র্যাগমেন্ট plain থাকে (remini/removebg/
 *   imgBlur.success ক্যাপশনে '✨ '/'[ ✔ ]'-সহ plain)।
 *
 * Run: node tests/U3_5_message_catalog.test.js (exit 0 = all pass)
 */
// myfunc.js-এর fs.watchFile hot-reload (event loop ধরে রাখে) CI-সিগন্যালে
// বন্ধ হয় (lib/myfunc.js:387-398) — require-এর আগেই সেট করা।
process.env.CI = 'true';
delete process.env.MAYA_FMT_ENABLED; // settings-ব্লকই সত্যের উৎস হোক

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const settings = require('../settings');
const { channelInfo, MODERATION, TOGGLE, FUN, MEDIA, FALLBACK_MESSAGE, getModerationMessage, getCatalogMessage } = require('../lib/messageConfig');
const anticall = require('../commands/anticall');
const autoread = require('../commands/autoread');
const autotyping = require('../commands/autotyping');
const autostatus = require('../commands/autostatus');
const pmblocker = require('../commands/pmblocker');
// HF1-A — the toggle flags live in the per-tenant store now (not in
// CWD-relative data/*.json files), so handler tests point the store at
// their tmp dir; the repo data/ stays clean.
const toggleStore = require('../lib/mayaToggleStore');
const mayaSettingsCache = require('../lib/mayaSettingsCache');
const welcomeCmd = require('../commands/welcome');
const goodbyeCmd = require('../commands/goodbye');
const tictactoe = require('../commands/tictactoe');
const hangman = require('../commands/hangman');
const trivia = require('../commands/trivia');
const meme = require('../commands/meme');
const gif = require('../commands/gif');
const lyrics = require('../commands/lyrics');
const remini = require('../commands/remini');
const removebg = require('../commands/removebg');
const blur = require('../commands/img-blur');
const pair = require('../commands/pair');
const isAdmin = require('../lib/isAdmin');

const BOT_JID = '8801869332798@s.whatsapp.net';
const SENDER_JID = '8801911111111@s.whatsapp.net';
const STRANGER_JID = '8801700000001@s.whatsapp.net';

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}
function fakeSock(captured, opts = {}) {
    const participants = opts.participants || [
        { id: BOT_JID, admin: 'admin' },
        { id: SENDER_JID, admin: 'admin' },
        { id: STRANGER_JID, admin: null }
    ];
    return {
        user: { id: BOT_JID },
        sendMessage: async (_chatId, payload, _opts) => {
            captured.push(payload);
            return { key: { id: 'fake-' + captured.length } };
        },
        groupMetadata: async (_chatId) => ({
            id: '120363000001@g.us',
            subject: 'Test Group',
            participants
        }),
        groupParticipantsUpdate: async () => []
    };
}
function fakeMsg(chatId, overrides = {}) {
    return {
        key: { remoteJid: chatId, participant: SENDER_JID, id: 'm1', fromMe: false, ...(overrides.key || {}) },
        message: overrides.message || {}
    };
}
function strangerMsg(chatId) {
    return {
        key: { remoteJid: chatId, participant: STRANGER_JID, id: 'm1', fromMe: false },
        message: {}
    };
}

// --- ১. ক্যাটালগ: সব স্ট্রিং-পাতা বাংলা, পুরোনো ইংরেজি বাক্য ০টি ---
test('catalog: TOGGLE/FUN/MEDIA সব স্ট্রিং-পাতা non-empty বাংলা', () => {
    const flat = [];
    (function walk(node, prefix) {
        for (const [k, v] of Object.entries(node)) {
            if (typeof v === 'string') flat.push([prefix + k, v]);
            else if (typeof v === 'object' && v !== null) walk(v, prefix + k + '.');
        }
    })(TOGGLE, 'TOGGLE.');
    (function walk(node, prefix) {
        for (const [k, v] of Object.entries(node)) {
            if (typeof v === 'string') flat.push([prefix + k, v]);
            else if (typeof v === 'object' && v !== null) walk(v, prefix + k + '.');
        }
    })(FUN, 'FUN.');
    (function walk(node, prefix) {
        for (const [k, v] of Object.entries(node)) {
            if (typeof v === 'string') flat.push([prefix + k, v]);
            else if (typeof v === 'object' && v !== null) walk(v, prefix + k + '.');
        }
    })(MEDIA, 'MEDIA.');
    assert.ok(flat.length >= 90, 'তিন সেকশনে অন্তত ৯০টি স্ট্রিং-কী থাকে, পাওয়া গেছে ' + flat.length);
    for (const [key, value] of flat) {
        assert.equal(typeof value, 'string', key + ' স্ট্রিং');
        assert.ok(value.length > 0, key + ' খালি নয়');
        assert.match(value, /[\u0980-\u09FF]/, key + ' বাংলা বাক্য: ' + value);
        assert.ok(!/Failed to |has been (enabled|disabled)|Please provide|Invalid (option|number|URL)|Error (starting|processing)|is currently|is now|Game (started|over)|No (trivia )?game is|Correct! The answer|Wrong! The correct answer|Congratulations! You guessed|Good guess!|Waiting for opponent|Not your turn!|Invalid move!|wins the game!|Game ended in a draw!|Trivia Time!|Here's your cheems meme|Your pairing code:|Image enhanced successfully|Background removed successfully|Image Blurred Successfully/.test(value), key + ' ইংরেজি-মুক্ত: ' + value);
    }
});

// --- ২. ক্যাটালগ: প্রতিটি কী হুবহু প্রত্যাশিত বাংলা বাক্য ---
test('catalog: সব স্ট্রিং-কী হুবহু প্রত্যাশিত মান', () => {
    const CASES = [
        ['TOGGLE', 'anticall.help', 'ব্যবহার: .anticall on / off / status'],
        ['TOGGLE', 'autoread.usage', 'ব্যবহার: .autoread on/off'],
        ['TOGGLE', 'autoread.fail', '❌ অটো-রিড চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।'],
        ['TOGGLE', 'autostatus.settingsTitle', 'অটো স্ট্যাটাস সেটিংস'],
        ['TOGGLE', 'autostatus.viewLabel', 'অটো স্ট্যাটাস দেখা'],
        ['TOGGLE', 'autostatus.reactLabel', 'স্ট্যাটাস রিঅ্যাকশন'],
        ['TOGGLE', 'autostatus.usage', 'ব্যবহার:\n.autostatus on/off — অটো স্ট্যাটাস দেখা চালু/বন্ধ\n.autostatus react on/off — স্ট্যাটাস রিঅ্যাকশন চালু/বন্ধ'],
        ['TOGGLE', 'autostatus.viewEnabled', '✅ অটো স্ট্যাটাস দেখা চালু করা হয়েছে।\nবট এখন সব কনট্যাক্টের স্ট্যাটাস নিজে দেখবে।'],
        ['TOGGLE', 'autostatus.viewDisabled', '✅ অটো স্ট্যাটাস দেখা বন্ধ করা হয়েছে।\nবট আর নিজে স্ট্যাটাস দেখবে না।'],
        ['TOGGLE', 'autostatus.reactUsage', 'রিঅ্যাকশনের জন্য on/off দাও।\nব্যবহার: .autostatus react on/off'],
        ['TOGGLE', 'autostatus.reactEnabled', '✅ স্ট্যাটাস রিঅ্যাকশন চালু করা হয়েছে।\nবট এখন স্ট্যাটাস আপডেটে রিঅ্যাক্ট দেবে।'],
        ['TOGGLE', 'autostatus.reactDisabled', '✅ স্ট্যাটাস রিঅ্যাকশন বন্ধ করা হয়েছে।\nবট আর স্ট্যাটাসে রিঅ্যাক্ট দেবে না।'],
        ['TOGGLE', 'autostatus.invalidReact', '❌ ভুল রিঅ্যাকশন কমান্ড! ব্যবহার: .autostatus react on/off'],
        ['TOGGLE', 'autotyping.usage', 'ব্যবহার: .autotyping on/off'],
        ['TOGGLE', 'autotyping.fail', '❌ অটো-টাইপিং চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।'],
        ['TOGGLE', 'pmblocker.blockedDefault', 'সরাসরি মেসেজ বন্ধ আছে!\nএই বটকে DM করা যাবে না। গ্রুপ চ্যাটে ওনারের সাথে যোগাযোগ করো।'],
        ['TOGGLE', 'pmblocker.help', 'PMBLOCKER (শুধু ওনার)\n\n.pmblocker on — PM অটো-ব্লক চালু\n.pmblocker off — PM ব্লকার বন্ধ\n.pmblocker status — বর্তমান অবস্থা\n.pmblocker setmsg <টেক্সট> — সতর্ক-বার্তা বদলানো'],
        ['TOGGLE', 'pmblocker.setmsgUsage', 'ব্যবহার: .pmblocker setmsg <বার্তা>'],
        ['TOGGLE', 'pmblocker.msgUpdated', '✅ PM ব্লকারের বার্তা আপডেট করা হয়েছে।'],
        ['TOGGLE', 'welcome.defaultGroupName', 'আমাদের গ্রুপ'],
        ['TOGGLE', 'welcome.defaultGroupDesc', 'কোনো বর্ণনা নেই'],
        ['FUN', 'fail.joke', '❌ দুঃখিত, এখন জোক আনা যাচ্ছে না।'],
        ['FUN', 'fail.truth', '❌ সত্য আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.dare', '❌ ডেয়ার আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.flirt', '❌ ফ্লার্ট-বার্তা আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.roseday', '❌ রোজডে-উক্তি আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.goodnight', '❌ গুডনাইট-বার্তা আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.shayari', '❌ শায়েরি আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.ship', '❌ শিপ করা যায়নি! গ্রুপে ব্যবহার করো।'],
        ['FUN', 'fail.compliment', '❌ কমপ্লিমেন্ট পাঠাতে সমস্যা হয়েছে।'],
        ['FUN', 'fail.insult', '❌ ইনসাল্ট পাঠাতে সমস্যা হয়েছে।'],
        ['FUN', 'fail.stupid', '❌ দুঃখিত, স্টুপিড-কার্ড বানানো যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.simp', '❌ দুঃখিত, সিম্প-কার্ড বানানো যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'fail.wasted', '❌ ওয়াস্টেড-ছবি বানানো যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'usage.eightball', 'একটা প্রশ্ন করো!'],
        ['FUN', 'usage.compliment', 'কাকে কমপ্লিমেন্ট দেবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।'],
        ['FUN', 'usage.insult', 'কাকে ইনসাল্ট দেবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।'],
        ['FUN', 'usage.character', 'কার চরিত্র বিশ্লেষণ করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।'],
        ['FUN', 'usage.wasted', 'কাকে ওয়াস্ট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।'],
        ['FUN', 'retrySoon', 'কয়েক সেকেন্ড পর আবার চেষ্টা করো।'],
        ['FUN', 'meme.caption', 'তোমার চিমস মিম! 🐕'],
        ['FUN', 'meme.fail', '❌ মিম আনা যায়নি। আবার চেষ্টা করো!'],
        ['FUN', 'meme.anotherButton', '🎭 আরেকটি মিম'],
        ['FUN', 'meme.jokeButton', '😄 জোক'],
        ['FUN', 'ship.success', '✅ অভিনন্দন 💖🍻'],
        ['FUN', 'trivia.alreadyInProgress', 'একটি ট্রিভিয়া গেম ইতিমধ্যে চলছে!'],
        ['FUN', 'trivia.title', 'ট্রিভিয়া সময়!'],
        ['FUN', 'trivia.questionLabel', 'প্রশ্ন'],
        ['FUN', 'trivia.optionsLabel', 'অপশন'],
        ['FUN', 'trivia.fetchFail', '❌ ট্রিভিয়া প্রশ্ন আনা যায়নি। আবার চেষ্টা করো।'],
        ['FUN', 'trivia.noGame', 'কোনো ট্রিভিয়া গেম চলছে না।'],
        ['FUN', 'tictactoe.stillInGame', 'তুমি এখনো একটি গেমে আছো। বের হতে *surrender* লেখো।'],
        ['FUN', 'tictactoe.startFail', '❌ গেম শুরু করা যায়নি। আবার চেষ্টা করো।'],
        ['FUN', 'tictactoe.notYourTurn', 'এখন তোমার চাল নয়!'],
        ['FUN', 'tictactoe.invalidMove', '❌ ভুল চাল! ওই ঘর ইতিমধ্যে নেওয়া হয়েছে।'],
        ['FUN', 'tictactoe.draw', '🤝 গেম ড্র হয়েছে!'],
        ['FUN', 'tictactoe.instructions', '• চাল দিতে ১-৯ নম্বর লেখো\n• হার মানতে *surrender* লেখো'],
        ['FUN', 'hangman.noGame', 'কোনো গেম চলছে না। নতুন গেম শুরু করতে .hangman লেখো।'],
        ['MEDIA', 'fail.stickerNoMedia', '❌ ছবি/ভিডিওতে রিপ্লাই দিয়ে .sticker লেখো, অথবা .sticker ক্যাপশনসহ ছবি/ভিডিও পাঠাও।'],
        ['MEDIA', 'fail.stickerDownload', '❌ মিডিয়া ডাউনলোড করা যায়নি। আবার চেষ্টা করো।'],
        ['MEDIA', 'fail.stickerCreate', '❌ স্টিকার বানানো যায়নি! আবার চেষ্টা করো।'],
        ['MEDIA', 'fail.cropUsage', '❌ ✂️ যে *স্টিকার*, *ছবি* বা *ভিডিও* ক্রপ করতে চাও, সেটিতে রিপ্লাই দাও।'],
        ['MEDIA', 'fail.cropFail', '❌ স্টিকার ক্রপ করা যায়নি! ছবি বা ভিডিও দিয়ে চেষ্টা করো।'],
        ['MEDIA', 'fail.simageUsage', '❌ স্টিকারে রিপ্লাই দিয়ে .simage লেখো।'],
        ['MEDIA', 'fail.simageDone', '✅ ছবিতে কনভার্ট করা হয়েছে!'],
        ['MEDIA', 'fail.simageFail', '❌ স্টিকার ছবিতে কনভার্ট করতে সমস্যা হয়েছে।'],
        ['MEDIA', 'fail.ssFail', '❌ স্ক্রিনশট নেওয়া যায়নি। কয়েক মিনিট পর আবার চেষ্টা করো।\n\nসম্ভাব্য কারণ:\n• ভুল URL\n• ওয়েবসাইট স্ক্রিনশট আটকাচ্ছে\n• ওয়েবসাইট ডাউন\n• API সার্ভিস সাময়িক বন্ধ'],
        ['MEDIA', 'fail.ttsUsage', '❌ TTS-এর জন্য টেক্সট দাও।'],
        ['MEDIA', 'fail.ttsFail', '❌ TTS অডিও বানাতে সমস্যা হয়েছে।'],
        ['MEDIA', 'fail.soraFail', '❌ ভিডিও বানানো যায়নি। অন্য প্রম্পট দিয়ে আবার চেষ্টা করো।'],
        ['MEDIA', 'remini.title', '📸 Remini AI ছবি-উন্নতকরণ'],
        ['MEDIA', 'remini.usage', '• `.remini <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.remini`\n• `.remini` লিখে ছবি পাঠাও'],
        ['MEDIA', 'remini.success', 'ছবি উন্নত করা হয়েছে!'],
        ['MEDIA', 'remini.fail', '❌ ছবি উন্নত করা যায়নি।'],
        ['MEDIA', 'remini.rateLimit', '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।'],
        ['MEDIA', 'remini.invalidImage', '❌ ভুল ছবির লিংক বা ফরম্যাট।'],
        ['MEDIA', 'remini.serverError', '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।'],
        ['MEDIA', 'remini.timeout', '❌ সময় শেষ। আবার চেষ্টা করো।'],
        ['MEDIA', 'remini.networkError', '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।'],
        ['MEDIA', 'remini.processingFailed', '❌ ছবি প্রসেস করা যায়নি। অন্য ছবি দিয়ে চেষ্টা করো।'],
        ['MEDIA', 'removebg.title', '📸 ব্যাকগ্রাউন্ড-সরানো'],
        ['MEDIA', 'removebg.usage', '• `.removebg <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.removebg`\n• `.removebg` লিখে ছবি পাঠাও'],
        ['MEDIA', 'removebg.success', 'ব্যাকগ্রাউন্ড সরানো হয়েছে!'],
        ['MEDIA', 'removebg.fail', '❌ ব্যাকগ্রাউন্ড সরানো যায়নি।'],
        ['MEDIA', 'removebg.rateLimit', '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।'],
        ['MEDIA', 'removebg.invalidImage', '❌ ভুল ছবির লিংক বা ফরম্যাট।'],
        ['MEDIA', 'removebg.serverError', '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।'],
        ['MEDIA', 'removebg.timeout', '❌ সময় শেষ। আবার চেষ্টা করো।'],
        ['MEDIA', 'removebg.networkError', '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।'],
        ['MEDIA', 'pair.noNumber', 'সঠিক WhatsApp নম্বর দাও\nউদাহরণ: .pair 91702395XXXX'],
        ['MEDIA', 'pair.invalidNumber', '❌ ভুল নম্বর! সঠিক ফরম্যাটে দাও।'],
        ['MEDIA', 'pair.notRegistered', '❌ ওই নম্বর WhatsApp-এ নেই।'],
        ['MEDIA', 'pair.waiting', 'কোডের জন্য একটু অপেক্ষা করো'],
        ['MEDIA', 'pair.serviceUnavailable', '❌ সার্ভিস এখন বন্ধ আছে। আবার চেষ্টা করো।'],
        ['MEDIA', 'pair.generateFailed', '❌ পেয়ারিং-কোড বানানো যায়নি। আবার চেষ্টা করো।'],
        ['MEDIA', 'pair.error', '❌ একটা সমস্যা হয়েছে। আবার চেষ্টা করো।'],
        ['MEDIA', 'pair.codeLabel', 'তোমার পেয়ারিং-কোড: '],
        ['MEDIA', 'imgBlur.noQuotedImage', 'ছবির মেসেজে রিপ্লাই দাও'],
        ['MEDIA', 'imgBlur.noImage', 'ছবিতে রিপ্লাই দাও বা .blur ক্যাপশনসহ ছবি পাঠাও'],
        ['MEDIA', 'imgBlur.failed', '❌ ছবি ব্লার করা যায়নি। আবার চেষ্টা করো।'],
        ['MEDIA', 'imgBlur.success', '[ ✔ ] ছবি ব্লার করা হয়েছে'],
        ['MEDIA', 'gif.usage', 'GIF-এর জন্য সার্চ-শব্দ দাও।'],
        ['MEDIA', 'gif.noResults', '❌ এই সার্চ-শব্দে কোনো GIF পাওয়া যায়নি।'],
        ['MEDIA', 'gif.fail', '❌ GIF আনা যায়নি। আবার চেষ্টা করো।'],
        ['MEDIA', 'lyrics.usage', '🔍 গানের নাম দাও! ব্যবহার: *lyrics <গানের নাম>*']
    ];
    for (const [section, p, expected] of CASES) {
        assert.equal(getCatalogMessage(section, p), expected, section + '.' + p);
    }
    // ফাংশন-মান কী — arg দিয়ে ডাকলে হুবহু প্রত্যাশিত বাক্য
    const FN_CASES = [
        ['TOGGLE', 'anticall.status', [true], 'অ্যান্টিকল বর্তমানে চালু আছে।'],
        ['TOGGLE', 'anticall.status', [false], 'অ্যান্টিকল বর্তমানে বন্ধ আছে।'],
        ['TOGGLE', 'anticall.changed', [true], '✅ অ্যান্টিকল এখন চালু করা হয়েছে।'],
        ['TOGGLE', 'anticall.changed', [false], '✅ অ্যান্টিকল এখন বন্ধ করা হয়েছে।'],
        ['TOGGLE', 'autoread.changed', [true], '✅ অটো-রিড চালু করা হয়েছে।'],
        ['TOGGLE', 'autoread.changed', [false], '✅ অটো-রিড বন্ধ করা হয়েছে।'],
        ['TOGGLE', 'autotyping.changed', [true], '✅ অটো-টাইপিং চালু করা হয়েছে।'],
        ['TOGGLE', 'autotyping.changed', [false], '✅ অটো-টাইপিং বন্ধ করা হয়েছে।'],
        ['TOGGLE', 'pmblocker.status', [true, 'কাস্টম বার্তা'], 'PM ব্লকার বর্তমানে চালু আছে।\nবার্তা: কাস্টম বার্তা'],
        ['TOGGLE', 'pmblocker.status', [false, null], 'PM ব্লকার বর্তমানে বন্ধ আছে।\nবার্তা: '],
        ['TOGGLE', 'pmblocker.changed', [true], '✅ PM ব্লকার এখন চালু করা হয়েছে।'],
        ['TOGGLE', 'pmblocker.changed', [false], '✅ PM ব্লকার এখন বন্ধ করা হয়েছে।'],
        ['TOGGLE', 'goodbye.defaultLeave', ['@8801911111111'], '@8801911111111 আমরা তোমাকে কখনো মিস করব না!'],
        ['TOGGLE', 'goodbye.fallbackLeave', ['8801911111111'], 'বিদায় @8801911111111! 👋'],
        ['FUN', 'usage.pies', ['bd, in'], 'ব্যবহার: .pies <দেশ>\nদেশ: bd, in'],
        ['FUN', 'trivia.correct', ['Paris'], 'সঠিক! উত্তর: Paris'],
        ['FUN', 'trivia.wrong', ['Paris'], 'ভুল! সঠিক উত্তর ছিল: Paris'],
        ['FUN', 'tictactoe.waiting', ['.ttt foo'], '⏳ *প্রতিপক্ষের অপেক্ষায়*\nযোগ দিতে *.ttt foo* লেখো!'],
        ['FUN', 'tictactoe.surrendered', ['8801911111111', '8801733333333'], '🏳️ @8801911111111 হার মেনেছে! @8801733333333 গেম জিতেছে!'],
        ['FUN', 'tictactoe.wins', ['8801733333333'], '🎉 @8801733333333 গেম জিতেছে!'],
        ['FUN', 'tictactoe.turn', ['8801911111111', '❎'], '🎲 চাল: @8801911111111 (❎)'],
        ['FUN', 'hangman.started', ['_ _ _'], 'গেম শুরু! শব্দটি: _ _ _'],
        ['FUN', 'hangman.alreadyGuessed', ['z'], '"z" আগেই বলা হয়েছে। অন্য অক্ষর বলো।'],
        ['FUN', 'hangman.goodGuess', ['b _ t'], 'সঠিক! b _ t'],
        ['FUN', 'hangman.won', ['bot'], 'অভিনন্দন! শব্দটি ধরেছো: bot'],
        ['FUN', 'hangman.wrongGuess', [5], 'ভুল! আর 5 বার চেষ্টা বাকি আছে।'],
        ['FUN', 'hangman.gameOver', ['bot'], 'গেম শেষ! শব্দটি ছিল: bot'],
        ['MEDIA', 'gif.caption', ['cat'], 'তোমার GIF: "cat"'],
        ['MEDIA', 'lyrics.notFound', ['Tum Hi Ho'], '❌ "Tum Hi Ho" গানের লিরিক্স পাওয়া যায়নি।'],
        ['MEDIA', 'lyrics.fail', ['Tum Hi Ho'], '❌ "Tum Hi Ho" গানের লিরিক্স আনতে সমস্যা হয়েছে।']
    ];
    for (const [section, p, args, expected] of FN_CASES) {
        assert.equal(getCatalogMessage(section, p, ...args), expected, section + '.' + p);
    }
});

// --- ৩. resolver + fallback + wrapper ---
test('resolver: getCatalogMessage অজানা কী/ভুল arg-এ fallback, never-throw; getModerationMessage wrapper অপরিবর্তিত', () => {
    assert.equal(getCatalogMessage('TOGGLE', 'anticall.status', true), TOGGLE.anticall.status(true));
    assert.equal(getCatalogMessage('FUN', 'trivia.correct', 'X'), 'সঠিক! উত্তর: X');
    assert.equal(getCatalogMessage('MEDIA', 'pair.codeLabel'), MEDIA.pair.codeLabel);
    assert.equal(getCatalogMessage('MODERATION', 'gate.owner'), MODERATION.gate.owner);
    for (const bad of [
        ['NOPE', 'x'], ['TOGGLE', 'nope'], ['FUN', 'trivia.nope'], ['MEDIA', 'gif.nope'],
        ['TOGGLE', 'anticall.status.extra'], ['FUN', ''], ['MEDIA', null], [null, 'x'],
        [undefined, undefined], [42, 'x'], ['TOGGLE', 42], ['FUN', 'hangman.started.extra']
    ]) {
        assert.equal(getCatalogMessage(bad[0], bad[1]), FALLBACK_MESSAGE, 'fallback: ' + JSON.stringify(bad));
    }
    // getModerationMessage wrapper — U3-4-আচরণ হুবহু
    assert.equal(getModerationMessage('gate.botAdmin'), MODERATION.gate.botAdmin);
    assert.equal(getModerationMessage('gate.owner'), MODERATION.gate.owner);
    assert.equal(getModerationMessage('usage.noTarget', 'kick'), MODERATION.usage.noTarget('kick'));
    assert.equal(getModerationMessage('usage.noTarget', 'ban'), 'কাকে ব্যান করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(getModerationMessage('fail.action', 'demote'), '❌ ডিমোট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(getModerationMessage('success.muted'), '✅ গ্রুপ মিউট করা হয়েছে।');
    for (const bad of ['nope', 'gate.nope', 'gate.botAdmin.extra', '', null, undefined, 42, 'usage.noTarget.bogus']) {
        assert.equal(getModerationMessage(bad), FALLBACK_MESSAGE, 'wrapper fallback: ' + String(bad));
    }
    assert.equal(getModerationMessage('usage.noTarget', 'bogus-action'), 'ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(getModerationMessage('fail.action', 'bogus-action'), FALLBACK_MESSAGE);
    assert.equal(FALLBACK_MESSAGE, '❌ কিছু একটা ভুল হয়েছে — আবার চেষ্টা করো।');
    assert.deepEqual(channelInfo, {});
});

// --- ৪. বিল্ডার OFF/ON: OFF-এ plain ক্যাটালগ byte-identical, ON-এ ফ্রেম ---
test('builders OFF/ON: welcome/goodbye গেট + remini/removebg/pair/blur — OFF ক্যাটালগ-আইকন, ON একক ফ্রেম (U3-6)', () => {
    setFormatter(false);
    assert.equal(welcomeCmd.buildWelcomeText(), MODERATION.gate.groupOnly);
    assert.equal(goodbyeCmd.buildGoodbyeText(), MODERATION.gate.groupOnly);
    assert.equal(remini.buildReminiCaption(), '✨ *ছবি উন্নত করা হয়েছে!*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(removebg.buildRemovebgCaption(), '✨ *ব্যাকগ্রাউন্ড সরানো হয়েছে!*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(remini.mapReminiError({ message: 'boom' }), MEDIA.remini.fail);
    assert.equal(removebg.mapRemovebgError({ message: 'boom' }), MEDIA.removebg.fail);
    assert.equal(blur.buildBlurText('failed'), MEDIA.imgBlur.failed);
    assert.equal(blur.buildBlurCaption(), '*[ ✔ ] ছবি ব্লার করা হয়েছে*');
    assert.equal(pair.buildPairText('code', '1234-5678'), 'তোমার পেয়ারিং-কোড: 1234-5678');
    assert.equal(pair.buildPairText('bogus-kind'), MEDIA.pair.error);
    setFormatter(true);
    assert.equal(welcomeCmd.buildWelcomeText(), '❌ ' + MODERATION.gate.groupOnly);
    assert.equal(goodbyeCmd.buildGoodbyeText(), '⚠️ ' + MODERATION.gate.groupOnly);
    assert.equal(remini.buildReminiCaption(), '✨ *ছবি উন্নত করা হয়েছে!*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(removebg.buildRemovebgCaption(), '✨ *ব্যাকগ্রাউন্ড সরানো হয়েছে!*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *মায়া*');
    assert.equal(remini.buildReminiError({ message: 'boom' }), MEDIA.remini.fail);
    assert.equal(removebg.buildRemovebgError({ message: 'boom' }), MEDIA.removebg.fail);
    assert.equal(blur.buildBlurText('failed'), MEDIA.imgBlur.failed);
    assert.equal(blur.buildBlurCaption(), '*[ ✔ ] ছবি ব্লার করা হয়েছে*');
    assert.equal(pair.buildPairText('code', '1234-5678'), 'তোমার পেয়ারিং-কোড: `1234-5678`');
    assert.equal(pair.buildPairText('noNumber'), 'ℹ️ ' + MEDIA.pair.noNumber);
    setFormatter(true);
});

// --- ৫. handler-স্তর: fake sock — গেট-লজিক অপরিবর্তিত, বাক্য ক্যাটালগের ---
test('handler anticall: help/status/on — ক্যাটালগ-বাক্যই পৌঁছায় (tmp-cwd, work/data অপরিবর্তিত)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u35-anticall-'));
    const prevCwd = process.cwd();
    process.chdir(tmp);
    // HF1-A — the flag lives in the toggle store now; point it at the
    // tmp dir (the old CWD-relative ./data/anticall.json is gone).
    toggleStore.setDataDirForTests(tmp);
    mayaSettingsCache.resetForTests();
    try {
        let captured = [];
        await anticall.anticallCommand(fakeSock(captured), '120363000001@g.us', fakeMsg('120363000001@g.us'), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, TOGGLE.anticall.help);
        captured = [];
        await anticall.anticallCommand(fakeSock(captured), '120363000001@g.us', fakeMsg('120363000001@g.us'), 'status');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, TOGGLE.anticall.status(false));
        captured = [];
        await anticall.anticallCommand(fakeSock(captured), '120363000001@g.us', fakeMsg('120363000001@g.us'), 'on');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, TOGGLE.anticall.changed(true));
        captured = [];
        await anticall.anticallCommand(fakeSock(captured), '120363000001@g.us', fakeMsg('120363000001@g.us'), 'status');
        assert.equal(captured[0].text, TOGGLE.anticall.status(true));
        assert.equal(anticall.readState().enabled, true);
    } finally {
        process.chdir(prevCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('handler pmblocker: গেট + help + status + কাস্টম setmsg passthrough', async () => {
    const dm = '8801700000001@s.whatsapp.net';
    // নন-ওনার → ওনার-গেট (M-01: MODERATION-বাক্য)
    let captured = [];
    await pmblocker.pmblockerCommand(fakeSock(captured), dm, strangerMsg(dm), '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.owner);
    // ওনার-পথ tmp-cwd-তে (data/pmblocker.json work-ট্রিতে লেখা হয় না)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u35-pmblocker-'));
    const prevCwd = process.cwd();
    process.chdir(tmp);
    // HF1-A — the flag lives in the toggle store and the custom message
    // in data/pmblocker.json (both __dirname-based now); point both at
    // the tmp dir so the repo data/ stays clean.
    toggleStore.setDataDirForTests(tmp);
    pmblocker.setDataDirForTests(tmp);
    mayaSettingsCache.resetForTests();
    try {
        const ownerMsg = { key: { remoteJid: dm, participant: SENDER_JID, id: 'm1', fromMe: true }, message: {} };
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, TOGGLE.pmblocker.help);
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, 'status');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, TOGGLE.pmblocker.status(false, TOGGLE.pmblocker.blockedDefault));
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, 'setmsg');
        assert.equal(captured[0].text, TOGGLE.pmblocker.setmsgUsage);
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, 'setmsg আমার নিজের বার্তা');
        assert.equal(captured[0].text, TOGGLE.pmblocker.msgUpdated);
        // কাস্টম বার্তা যেমন আছে তেমন — ওভাররাইট হয় না, status-এ ফেরে
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, 'status');
        assert.equal(captured[0].text, TOGGLE.pmblocker.status(false, 'আমার নিজের বার্তা'));
        captured = [];
        await pmblocker.pmblockerCommand(fakeSock(captured), dm, ownerMsg, 'on');
        assert.equal(captured[0].text, TOGGLE.pmblocker.changed(true));
    } finally {
        process.chdir(prevCwd);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('handler autoread/autotyping/autostatus: নন-ওনার → ওনার-গেট (state লেখা হয় না)', async () => {
    const gid = '120363000001@g.us';
    isAdmin.clearAdminCache?.();
    let captured = [];
    await autoread.autoreadCommand(fakeSock(captured), gid, strangerMsg(gid));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.owner);
    isAdmin.clearAdminCache?.();
    captured = [];
    await autotyping.autotypingCommand(fakeSock(captured), gid, strangerMsg(gid));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.owner);
    isAdmin.clearAdminCache?.();
    captured = [];
    await autostatus.autoStatusCommand(fakeSock(captured), gid, strangerMsg(gid), []);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.owner);
});

test('handler welcome/goodbye গেট ON+OFF: শুধু গ্রুপ-গেট; join/leave ইভেন্ট ছোঁয়া হয় না', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        let captured = [];
        await welcomeCmd.welcomeCommand(fakeSock(captured), '123@s.whatsapp.net', fakeMsg('123@s.whatsapp.net'), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, welcomeCmd.buildWelcomeText());
        captured = [];
        await goodbyeCmd.goodbyeCommand(fakeSock(captured), '123@s.whatsapp.net', fakeMsg('123@s.whatsapp.net'), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, goodbyeCmd.buildGoodbyeText());
    }
    setFormatter(true);
});

test('handler tictactoe: waiting + stillInGame — ক্যাটালগ-বাক্য', async () => {
    const gid = '120363000099@g.us';
    const player = '8801900000001@s.whatsapp.net';
    let captured = [];
    await tictactoe.tictactoeCommand(fakeSock(captured), gid, player, '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, FUN.tictactoe.waiting('.ttt '));
    captured = [];
    await tictactoe.tictactoeCommand(fakeSock(captured), gid, player, '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, FUN.tictactoe.stillInGame);
});

test('handler hangman: started + ভুল-অক্ষর + আগেই-বলা — ক্যাটালগ-ফ্রেম', async () => {
    const chatId = '120363000098@g.us';
    const captured = [];
    const sock = { sendMessage: (c, p) => { captured.push(p); } };
    hangman.startHangman(sock, chatId);
    assert.equal(captured.length, 1);
    assert.match(captured[0].text, /^গেম শুরু! শব্দটি: (_ )+_$/);
    hangman.guessLetter(sock, chatId, 'z');
    assert.equal(captured.length, 2);
    assert.equal(captured[1].text, FUN.hangman.wrongGuess(5));
    hangman.guessLetter(sock, chatId, 'z');
    assert.equal(captured.length, 3);
    assert.equal(captured[2].text, FUN.hangman.alreadyGuessed('z'));
});

test('handler trivia: গেম না থাকলে noGame; gif/lyrics: খালি query-তে usage (no-network)', async () => {
    let captured = [];
    const sock = { sendMessage: async (_c, p) => { captured.push(p); } };
    trivia.answerTrivia(sock, '120363000097@g.us', 'Paris');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, FUN.trivia.noGame);
    captured = [];
    await gif(fakeSock(captured), '120363000097@g.us', fakeMsg('120363000097@g.us'), '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MEDIA.gif.usage);
    captured = [];
    await lyrics.lyricsCommand(fakeSock(captured), '120363000097@g.us', fakeMsg('120363000097@g.us'), '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MEDIA.lyrics.usage);
});

// --- ৬. grep: ১৭ ফাইলে মাইগ্রেট করা ইংরেজি বাক্য ০টি ---
test('source: ১৭ মাইগ্রেট করা ফাইলে পুরোনো ইংরেজি গেট/usage/ব্যর্থতা-বাক্য ০টি', () => {
    const FILES = ['anticall.js', 'autoread.js', 'autostatus.js', 'autotyping.js', 'pmblocker.js', 'welcome.js', 'goodbye.js', 'tictactoe.js', 'hangman.js', 'trivia.js', 'meme.js', 'remini.js', 'removebg.js', 'pair.js', 'img-blur.js', 'gif.js', 'lyrics.js'];
    const GONE = [
        'Enable auto-block on incoming calls', 'Anticall is currently', 'Anticall is now',
        'This command is only available for the owner!', 'Invalid option! Use: .autoread',
        'Auto-read has been', 'Error processing command!',
        'This command can only be used by the owner!', 'Auto Status Settings',
        'Auto status view has been', 'Please specify on/off for reactions',
        'Status reactions have been', 'Invalid reaction command', 'Invalid command! Use:',
        'Invalid option! Use: .autotyping', 'Auto-typing has been',
        'Direct messages are blocked', 'Only bot owner can use this command',
        'PMBLOCKER (Owner only)', 'PM Blocker is currently', 'Usage: .pmblocker setmsg',
        'PM Blocker message updated', 'PM Blocker is now',
        'This command can only be used in groups', "'Our Group'", "'No description available'",
        'we will never miss you', 'Goodbye @',
        'You are still in a game', 'Waiting for opponent', 'Error starting game',
        'Not your turn!', 'Invalid move! That position is already taken',
        'has surrendered!', 'wins the game!', 'Game ended in a draw!',
        'Game started! The word is', 'No game in progress', 'You already guessed',
        'Good guess!', 'Congratulations! You guessed', 'Wrong guess! You have',
        'Game over! The word was',
        'A trivia game is already in progress', 'Trivia Time!', 'Error fetching trivia question',
        'No trivia game is in progress', 'Correct! The answer is', 'Wrong! The correct answer was',
        'Another Meme', '😄 Joke', "Here's your cheems meme", 'Failed to fetch meme',
        'Remini AI Enhancement Command', 'Reply to an image with `.remini`',
        'Send image with `.remini`', 'Image enhanced successfully!',
        '❌ Failed to enhance image.', 'Rate limit exceeded', 'Invalid image URL or format',
        'Server error. Please try again later.', 'Request timeout. Please try again.',
        'Network error. Please check your connection.', 'Image processing failed',
        'Remove Background Command', 'Reply to an image with `.removebg`',
        'Send image with `.removebg`', 'Background removed successfully!',
        '❌ Failed to remove background.',
        'Please provide valid WhatsApp number', 'Invalid number',
        'not registered on WhatsApp', 'Wait a moment for the code',
        'Service is currently unavailable. Please try again later.',
        'Failed to generate pairing code', 'An error occurred. Please try again later.',
        'Your pairing code:',
        'Please reply to an image message', 'Please reply to an image or send an image with caption .blur',
        'Failed to blur image', 'Image Blurred Successfully',
        'Please provide a search term for the GIF', 'Here is your GIF for',
        'No GIFs found for your search term', 'Failed to fetch GIF',
        'Please enter the song name to get the lyrics', "couldn't find any lyrics for",
        'An error occurred while fetching the lyrics for'
    ];
    for (const f of FILES) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        for (const s of GONE) {
            assert.ok(!src.includes(s), f + ': পুরোনো ইংরেজি বাক্য এখনো আছে: ' + s);
        }
        assert.ok(src.includes("require('../lib/messageConfig')"), f + ': messageConfig require আছে');
    }
    // lib/messageConfig.js-এ নতুন export আছে
    const cfgSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'messageConfig.js'), 'utf8');
    assert.ok(cfgSrc.includes('getCatalogMessage'), 'messageConfig-এ getCatalogMessage আছে');
    assert.ok(cfgSrc.includes('const TOGGLE'), 'messageConfig-এ TOGGLE আছে');
    assert.ok(cfgSrc.includes('const FUN'), 'messageConfig-এ FUN আছে');
    assert.ok(cfgSrc.includes('const MEDIA'), 'messageConfig-এ MEDIA আছে');
});

// --- ৭. কমান্ড-সংখ্যা অপরিবর্তিত ---
test('commands: 323 ফাইল (v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323) — D2-4: .myname ১০৯তম; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession = 277; শটফিক্স: J 21 + M 6 = 304; Google APIs: +3 = 307 − 1 = 306; v8.0 U13: .sgit +1 = 307', () => {
    const files = fs.readdirSync(path.join(__dirname, '..', 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, 'commands/*.js = 323');
});
