'use strict';
/**
 * Maya U3-4 — moderation-গেট ক্যাটালগ (F-02 / M-01 / M-07)।
 *   lib/messageConfig.js — কেন্দ্রীয় বাংলা ক্যাটালগ + resolver/fallback;
 *   মাইগ্রেট করা সাইটগুলো (ban/unban/kick/promote/demote/antilink/
 *   antitag/antibot/antidelete/antibadword/warn/warnings/mute/unmute/
 *   groupmanage/resetlink + lib/antibadword) ক্যাটালগের একই বাক্য পাঠায়।
 *
 *   স্কোপ-নোট: antilink/antitag/antibot/antidelete-র on/off/set/get/
 *   config টগল-বাক্য এই ধাপে ছোঁয়া হয়নি (টগল-পরিবারের কমিটে যাবে);
 *   warnings.js-এর handler-স্তর এখানে নেই — loadWarnings() data/
 *   warnings.json (HEAD-ট্রিতে নেই) তৈরি করে বলে work-ট্রি নোংরা
 *   হতো; ক্যাটালগ-স্তরেই কভার করা হয়েছে।
 *
 *   U3-6-সংশোধন (M-04 আইকন-একীকরণ): সাফল্য/ব্যর্থতা-বাক্যে '✅ '/'❌ '
 *   প্রিফিক্স এখন ক্যাটালগেই থাকে — OFF-আউটপুট ক্যাটালগ-আইকনসহ;
 *   ON-এ call-site strip + fmt.success/error-এর একক ফ্রেম, তাই
 *   ON-assertion এখন ক্যাটালগ-মানই ('❌ ' + ক্যাটালগ নয়)।
 *
 * Run: node tests/U3_4_message_catalog.test.js (exit 0 = all pass)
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
const { channelInfo, MODERATION, FALLBACK_MESSAGE, getModerationMessage } = require('../lib/messageConfig');
const kick = require('../commands/kick');
const promote = require('../commands/promote');
const demote = require('../commands/demote');
const antilink = require('../commands/antilink');
const antitag = require('../commands/antitag');
const groupmanage = require('../commands/groupmanage');
const mute = require('../commands/mute');
const unmute = require('../commands/unmute');
const resetlink = require('../commands/resetlink');
const ban = require('../commands/ban');
const unban = require('../commands/unban');
const antibot = require('../commands/antibot');
const antidelete = require('../commands/antidelete');
const antibadwordCmd = require('../commands/antibadword');
const isAdmin = require('../lib/isAdmin');

const BOT_JID = '8801869332798@s.whatsapp.net';
const SENDER_JID = '8801911111111@s.whatsapp.net';
const TARGET_JID = '8801733333333@s.whatsapp.net';
const STRANGER_JID = '8801700000001@s.whatsapp.net';

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}
function fakeSock(captured, opts = {}) {
    const participants = opts.participants || [
        { id: BOT_JID, admin: 'admin' },
        { id: SENDER_JID, admin: 'admin' },
        { id: TARGET_JID, admin: null }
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

// --- ১. ক্যাটালগ: কী রিজলভ হয়, সব বাক্য বাংলা ---
test('catalog: গেট/usage/সাফল্য/ব্যর্থতা/enforcement কী — সব non-empty বাংলা স্ট্রিং', () => {
    const flat = [];
    (function walk(node, prefix) {
        for (const [k, v] of Object.entries(node)) {
            if (typeof v === 'string') flat.push([prefix + k, v]);
            else if (typeof v === 'object' && v !== null) walk(v, prefix + k + '.');
        }
    })(MODERATION, '');
    assert.ok(flat.length >= 30, 'ক্যাটালগে অন্তত ৩০টি স্ট্রিং-কী থাকে, পাওয়া গেছে ' + flat.length);
    for (const [key, value] of flat) {
        assert.equal(typeof value, 'string', key + ' স্ট্রিং');
        assert.ok(value.length > 0, key + ' খালি নয়');
        // বাংলা-অক্ষর থাকতে হবে (কমান্ড-নাম/URL/সংখ্যা-সহ বাক্যেও)
        assert.match(value, /[\u0980-\u09FF]/, key + ' বাংলা বাক্য: ' + value);
        // পুরোনো ইংরেজি গেট-বাক্য ক্যাটালগে নেই
        assert.ok(!/Only group admins|Please make the bot an admin|Only owner\/sudo|For Group Admins Only|Failed to |has been kicked|has been banned|is already banned/.test(value), key + ' ইংরেজি-মুক্ত: ' + value);
    }
});

test('catalog: অনুমোদিত বাক্য — F-05 🔒 ও L-06 selfKick হুবহু', () => {
    assert.equal(MODERATION.gate.owner, '🔒 এই কমান্ড শুধু ওনার ব্যবহার করতে পারবেন।');
    assert.equal(MODERATION.gate.selfKick, '🤖 নিজেকে কিক করা যাবে না।');
    // M-07: গ্রুপ-গেট ও DM-গেট আলাদা বাক্য
    assert.notEqual(MODERATION.gate.senderAdmin, MODERATION.gate.dmOwner);
    assert.match(MODERATION.gate.dmOwner, /প্রাইভেট চ্যাটে/);
});

// --- ২. resolver + fallback ---
test('resolver: ডট-পাথ রিজলভ, ফাংশন-মানে arg যায়, অজানা কীতে fallback (never-throw)', () => {
    assert.equal(getModerationMessage('gate.botAdmin'), MODERATION.gate.botAdmin);
    assert.equal(getModerationMessage('gate.owner'), MODERATION.gate.owner);
    assert.equal(getModerationMessage('usage.noTarget', 'kick'), MODERATION.usage.noTarget('kick'));
    assert.equal(getModerationMessage('usage.noTarget', 'ban'), 'কাকে ব্যান করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(getModerationMessage('fail.action', 'demote'), '❌ ডিমোট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(getModerationMessage('success.muted'), '✅ গ্রুপ মিউট করা হয়েছে।');
    // fallback — কখনো undefined/throw নয়
    for (const bad of ['nope', 'gate.nope', 'gate.botAdmin.extra', '', null, undefined, 42, 'usage.noTarget.bogus']) {
        assert.equal(getModerationMessage(bad), FALLBACK_MESSAGE, 'fallback: ' + String(bad));
    }
    assert.equal(getModerationMessage('usage.noTarget', 'bogus-action'), 'ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(getModerationMessage('fail.action', 'bogus-action'), FALLBACK_MESSAGE);
    assert.equal(FALLBACK_MESSAGE, '❌ কিছু একটা ভুল হয়েছে — আবার চেষ্টা করো।');
});

test('catalog: mention-নরমালাইজ — JID ও bare-নম্বর দুটোতেই @mention', () => {
    assert.equal(MODERATION.success.banned('8801733333333@s.whatsapp.net'), '✅ @8801733333333 কে ব্যান করা হয়েছে।');
    assert.equal(MODERATION.success.banned('8801733333333'), '✅ @8801733333333 কে ব্যান করা হয়েছে।');
    assert.equal(MODERATION.success.alreadyBanned('8801733333333@s.whatsapp.net'), '✅ @8801733333333 ইতিমধ্যে ব্যান করা আছে।');
    assert.equal(MODERATION.enforce.antibotWarning('8801733333333', 2), '🤖 @8801733333333 সতর্কতা 2/3 — এই গ্রুপে অন্য বট চালানো যাবে না।');
    assert.equal(MODERATION.success.resetLink('AbCdEfGhIjKlMnOpQrStUv'), '✅ গ্রুপের লিংক রিসেট করা হয়েছে।\n\n📌 নতুন লিংক:\nhttps://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(
        MODERATION.card.warnAlert({ user: TARGET_JID, count: 2, by: SENDER_JID, date: '11/30/2026, 1:00:00 AM' }),
        '*『 সতর্কতা 』*\n\n👤 *সতর্ক করা হয়েছে:* @8801733333333\n⚠️ *সতর্কতার সংখ্যা:* 2/3\n👑 *সতর্ক করেছেন:* @8801911111111\n\n📅 *তারিখ:* 11/30/2026, 1:00:00 AM'
    );
    assert.equal(
        MODERATION.card.autoKick({ user: TARGET_JID }),
        '*『 অটো-কিক 』*\n\n@8801733333333 কে 3টি সতর্কতার পর গ্রুপ থেকে সরানো হয়েছে।'
    );
});

test('catalog: channelInfo export অপরিবর্তিত (unban/character/wasted-এর require ভাঙে না)', () => {
    assert.deepEqual(channelInfo, {});
});

// --- ৩. M-01: একই গেট-বাক্য সব builder-এ একটাই ---
test('M-01: সব moderation-builder-এর botAdmin/senderAdmin বাক্য ক্যাটালগের সাথে হুবহু এক', () => {
    setFormatter(false);
    const botAdmins = [
        kick.buildKickText('botAdmin'),
        demote.buildDemoteText('botAdmin'),
        mute.buildMuteText('botAdmin'),
        groupmanage.buildGroupManageText('botAdmin'),
        resetlink.buildResetlinkText('botNotAdmin')
    ];
    const senderAdmins = [
        kick.buildKickText('senderAdmin'),
        demote.buildDemoteText('senderAdmin'),
        mute.buildMuteText('senderAdmin'),
        groupmanage.buildGroupManageText('senderAdmin'),
        resetlink.buildResetlinkText('notAdmin'),
        antilink.buildAntilinkText('adminOnly'),
        antitag.buildAntitagText('adminOnly')
    ];
    for (const t of botAdmins) assert.equal(t, MODERATION.gate.botAdmin, 'botAdmin একটাই: ' + t);
    for (const t of senderAdmins) assert.equal(t, MODERATION.gate.senderAdmin, 'senderAdmin একটাই: ' + t);
    setFormatter(true);
});

// --- ৪. মাইগ্রেট করা builder — OFF-এ plain ক্যাটালগ, ON-এ ফ্রেম ---
test('builders OFF/ON: promote/demote কার্ড-লেবেল বাংলা; mute/unmute/resetlink/groupmanage ক্যাটালগ-বাক্য', () => {
    setFormatter(false);
    assert.equal(promote.buildPromoteText('noTarget'), MODERATION.usage.noTarget('promote'));
    assert.equal(promote.buildPromoteText('failed'), MODERATION.fail.action('promote'));
    assert.equal(demote.buildDemoteText('notGroup'), MODERATION.gate.groupOnly);
    assert.equal(demote.buildDemoteText('adminCheckFailed'), MODERATION.gate.adminCheckFailed);
    assert.equal(demote.buildDemoteText('rateLimit'), MODERATION.fail.rateLimit);
    assert.equal(demote.buildDemoteText('failed'), MODERATION.fail.demoteAdmin);
    assert.equal(mute.buildMuteText('mutedFor', 10), MODERATION.success.mutedFor(10));
    assert.equal(mute.buildMuteText('muted'), MODERATION.success.muted);
    assert.equal(mute.buildMuteText('error'), MODERATION.fail.action('mute'));
    assert.equal(unmute.buildUnmuteText(), MODERATION.success.unmuted);
    assert.equal(resetlink.buildResetlinkText('success', 'XyZ123'), MODERATION.success.resetLink('XyZ123'));
    assert.equal(resetlink.buildResetlinkText('failed'), MODERATION.fail.action('resetLink'));
    assert.equal(groupmanage.buildGroupManageText('usageDesc'), MODERATION.usage.setDesc);
    assert.equal(groupmanage.buildGroupManageText('successPhoto'), MODERATION.success.groupPhoto);
    assert.equal(groupmanage.buildGroupManageText('failName'), MODERATION.fail.action('groupName'));
    assert.equal(antilink.buildAntilinkWarning(TARGET_JID), MODERATION.enforce.linkWarning(TARGET_JID));
    assert.equal(antitag.buildAntitagText('tagallDetected'), MODERATION.enforce.tagallDetected);
    assert.equal(antitag.buildAntitagText('kickNotice', ['@8801733333333']), MODERATION.enforce.antitagKick(['@8801733333333']));
    setFormatter(true);
    assert.equal(kick.buildKickText('botAdmin'), '⚠️ ' + MODERATION.gate.botAdmin);
    assert.equal(kick.buildKickText('failed'), MODERATION.fail.action('kick'));
    assert.equal(demote.buildDemoteText('botAdmin'), '❌ ' + MODERATION.gate.botAdmin);
    assert.equal(mute.buildMuteText('muted'), MODERATION.success.muted);
    assert.equal(resetlink.buildResetlinkText('success', 'XyZ123'), MODERATION.success.resetLink('XyZ123'));
    assert.equal(antilink.buildAntilinkWarning(TARGET_JID), '⚠️ ' + MODERATION.enforce.linkWarning(TARGET_JID));
    assert.equal(antitag.buildAntitagText('tagallDetected'), '⚠️ ' + MODERATION.enforce.tagallDetected);
    // kickNotice আগেই 🚫-ফ্রেমে — ON == OFF
    assert.equal(antitag.buildAntitagText('kickNotice', ['@8801733333333']), MODERATION.enforce.antitagKick(['@8801733333333']));
    setFormatter(true);
});

test('builders: migrated-আউটপুটে পুরোনো ইংরেজি গেট-বাক্য 0টি', () => {
    setFormatter(false);
    const outs = [
        kick.buildKickText('botAdmin'), kick.buildKickText('senderAdmin'),
        kick.buildKickText('noTarget'), kick.buildKickText('failed'),
        kick.buildKickText('kicked', ['@8801733333333']),
        promote.buildPromoteText('noTarget'), promote.buildPromoteText('failed'),
        demote.buildDemoteText('notGroup'), demote.buildDemoteText('botAdmin'),
        demote.buildDemoteText('senderAdmin'), demote.buildDemoteText('noTarget'),
        demote.buildDemoteText('failed'),
        mute.buildMuteText('botAdmin'), mute.buildMuteText('muted'),
        mute.buildMuteText('error'), unmute.buildUnmuteText(),
        resetlink.buildResetlinkText('notAdmin'), resetlink.buildResetlinkText('failed'),
        resetlink.buildResetlinkText('success', 'AbCd'),
        groupmanage.buildGroupManageText('notGroup'), groupmanage.buildGroupManageText('successDesc'),
        groupmanage.buildGroupManageText('failDesc'),
        antilink.buildAntilinkText('adminOnly'), antilink.buildAntilinkWarning(TARGET_JID),
        antitag.buildAntitagText('adminOnly'), antitag.buildAntitagText('tagallDetected')
    ];
    const EN_GATE = /Only group admins|Please make the bot an admin|Only owner\/sudo|For Group Admins Only|Failed to |has been kicked|has been banned|is already banned|is not banned|Successfully |posting links is not allowed|Tagall Detected|Antitag Detected|The group has been (muted|unmuted)|Group link has been|Group (description|name|profile photo) updated/;
    for (const out of outs) assert.ok(!EN_GATE.test(out), 'ইংরেজি-মুক্ত: ' + out);
    setFormatter(true);
});

// --- ৫. handler-স্তর: fake sock — গেট-লজিক অপরিবর্তিত, বাক্য ক্যাটালগের ---
test('handler ban/unban: গ্রুপ botAdmin/senderAdmin + DM ওনার-গেট — ক্যাটালগ-বাক্যই পৌঁছায়', async () => {
    const gid = '120363000001@g.us';
    const dm = '8801700000001@s.whatsapp.net';
    for (const cmd of [ban, unban]) {
        // বট অ্যাডমিন নয় → botAdmin গেট
        isAdmin.clearAdminCache?.();
        let captured = [];
        await cmd(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null },
            { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid));
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, MODERATION.gate.botAdmin);
        // বট অ্যাডমিন, প্রেরক নয় → senderAdmin গেট
        isAdmin.clearAdminCache?.();
        captured = [];
        await cmd(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' },
            { id: SENDER_JID, admin: null }
        ] }), gid, fakeMsg(gid));
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, MODERATION.gate.senderAdmin);
        // DM, নন-ওনার/নন-sudo → dmOwner গেট (M-07: গ্রুপ-বাক্য থেকে আলাদা)
        captured = [];
        await cmd(fakeSock(captured), dm, { key: { remoteJid: dm, participant: STRANGER_JID, id: 'm1', fromMe: false }, message: {} });
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, MODERATION.gate.dmOwner);
        assert.notEqual(captured[0].text, MODERATION.gate.senderAdmin);
    }
});

test('handler warn/antibot/antidelete/antibadword: গেট-বাক্য ক্যাটালগের; লজিক অপরিবর্তিত', async () => {
    // warn.js — data/warnings.json লেখে বলে tmp-cwd-তে require (work/data নোংরা হয় না)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u34-warn-'));
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'data', 'warnings.json'), '{}', 'utf8');
    const prevCwd = process.cwd();
    process.chdir(tmp);
    let warn;
    try {
        warn = require('../commands/warn');
    } finally {
        process.chdir(prevCwd);
    }
    const gid = '120363000002@g.us';
    // গ্রুপ নয় → groupOnly গেট
    let captured = [];
    await warn(fakeSock(captured), '8801700000001@s.whatsapp.net', SENDER_JID, [], fakeMsg(gid));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.groupOnly);
    // বট অ্যাডমিন নয় → botAdmin গেট
    isAdmin.clearAdminCache?.();
    captured = [];
    await warn(fakeSock(captured, { participants: [
        { id: BOT_JID, admin: null },
        { id: SENDER_JID, admin: 'admin' }
    ] }), gid, SENDER_JID, [], fakeMsg(gid));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.botAdmin);
    // প্রেরক অ্যাডমিন নয় → senderAdmin গেট
    isAdmin.clearAdminCache?.();
    captured = [];
    await warn(fakeSock(captured, { participants: [
        { id: BOT_JID, admin: 'admin' },
        { id: SENDER_JID, admin: null }
    ] }), gid, SENDER_JID, [], fakeMsg(gid));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.senderAdmin);
    // antibot: গ্রুপ নয় → groupOnly গেট (isAdmin-এর আগেই ফেরে)
    captured = [];
    await antibot(fakeSock(captured), '8801700000001@s.whatsapp.net', fakeMsg(gid), STRANGER_JID);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.groupOnly);
    // antidelete: নন-ওনার → F-05 🔒 গেট-বাক্য
    captured = [];
    await antidelete.handleAntideleteCommand(fakeSock(captured), gid, fakeMsg(gid, { key: { participant: STRANGER_JID } }), '');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.owner);
    // antibadword: নন-অ্যাডমিন → senderAdmin গেট (lib-হ্যান্ডলারে যায় না)
    captured = [];
    await antibadwordCmd(fakeSock(captured), gid, fakeMsg(gid), STRANGER_JID, false);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, MODERATION.gate.senderAdmin);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('lib/antibadword enforcement: ক্যাটালগ-ফাংশন সরাসরি (handler-পথে delete/kick/warn নোটিশ)', () => {
    assert.equal(
        MODERATION.enforce.badwordDelete(TARGET_JID),
        '*@8801733333333, এই গ্রুপে খারাপ শব্দ ব্যবহার করা যাবে না।*'
    );
    assert.equal(
        MODERATION.enforce.badwordKick(TARGET_JID),
        '*@8801733333333 কে খারাপ শব্দ ব্যবহারের জন্য কিক করা হয়েছে।*'
    );
    assert.equal(
        MODERATION.enforce.badwordWarning(TARGET_JID, 2),
        '*@8801733333333 সতর্কতা 2/3 — খারাপ শব্দ ব্যবহার করো না।*'
    );
    assert.equal(
        MODERATION.enforce.badwordKickedAfterWarnings(TARGET_JID),
        '*@8801733333333 কে 3টি সতর্কতার পর কিক করা হয়েছে।*'
    );
});
