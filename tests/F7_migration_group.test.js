'use strict';
/**
 * Maya U2-F7 — P3 গ্রুপ migration regression (plan §3.3 F7 + §3.4 (4)).
 *   commands/tagall.js, kick.js, promote.js, demote.js, antilink.js,
 *   antitag.js, groupinfo.js, groupmanage.js, hidetag.js, mute.js,
 *   unmute.js, resetlink.js, tag.js, tagnotadmin.js, staff.js,
 *   commands/welcome.js, commands/goodbye.js — formatter-এ।
 *
 *   প্ল্যান-দাবি সংশোধন (আসল কোডে যাচাই করা, HEAD 3947616):
 *   - lib/welcome.js:52 MAHIRU হেডার আগেই ঠিক (U3-1) — এখন
 *     "🎉 *মায়া ওয়েলকাম সিস্টেম*"। lib/welcome.js ছোঁয়া হয়নি।
 *   - F7-রো-তে নাম আছে শুধু tagall/kick/promote/demote/antilink
 *     "ইত্যাদি" + groupinfo-ফ্রেম। "ইত্যাদি" বলতে আসল কোডে গ্রুপ-
 *     স্কোপের বাকি কমান্ডগুলোও নেওয়া হয়েছে: groupmanage
 *     (setgdesc/setgname/setgpp), hidetag, mute, unmute, resetlink,
 *     tag, tagnotadmin, staff, antitag (antilink-এর mirror),
 *     commands/welcome.js + commands/goodbye.js (শুধু গ্রুপ-গেট লাইন)।
 *     বাদ (কারণসহ): setpp.js (ওনার-only বট-PP, গ্রুপ-স্কোপ নয়),
 *     ban/unban/warn (channelInfo/adReply-পেলোড + warn-কাউন্ট
 *     স্টেট-মেশিন — নিজস্ব সতর্ক পাস দরকার), antibot/antidelete
 *     (enforcement/vault-owner-DM পথ — P3 plain-টেক্সট স্কোপের বাইরে)।
 *   - 17 ফাইলের কোনোটিতেই 'Mahiru' নেই (0টি) — ফিক্সের কিছু ছিল না।
 *   - unmute.js-এ কোনো admin-চেক নেই (আগেও ছিল না) — F7 শুধু
 *     টেক্সট মাইগ্রেট করে, permission-আচরণ বদলায় না।
 *
 *   ডিজাইন-সিদ্ধান্ত (আসল কোডে মাপা) — একক স্কিম, 17 ফাইলে একই:
 *   - plain গেট → fmt.warn (⚠️); plain ব্যবহার-ইঙ্গিত → fmt.info (ℹ️);
 *     plain সাফল্য → fmt.success (✅); plain ব্যর্থতা → fmt.error (❌)।
 *   - legacy-তে '❌ '/'✅ ' থাকলে stripLeadingEmoji() করে fmt.error()/
 *     fmt.success() — ON == OFF (শব্দ ও ফ্রেম একই থাকে)।
 *   - আগেই ফ্রেম করা টেক্সট ('*_..._*', code-fence, 🤖/🚫 লাইন,
 *     ইউজার-কনটেন্ট, 'Tagged message' ফলব্যাক, join/leave কাস্টম
 *     মেসেজ) — ON == OFF, ছোঁয়া হয় না।
 *   - কার্ড (promote/demote/groupinfo/staff): fmt.header() + raw-সারি —
 *     kvRow/card() কখনো নয়: @mention-লাইন, গ্রুপ-ID, সাবজেক্ট, বর্ণনা,
 *     Date, লিংক-URL 38-অক্ষরে কাটা/fold হলে mention/তথ্য ভাঙত
 *     (F5b-শিক্ষা)। 15-সারির কার্ডেও সব সারি দৃশ্যমান থাকে।
 *   - antilink/antitag usage ON: fmt.codeBlock() — খোলা fence-এর পরে
 *     newline (formatter-এর canonical ফর্ম) — OFF-এর সাথে ১ অক্ষরের
 *     ফ্রেম-পার্থক্য; বাকি '*_..._*' ON == OFF।
 *
 *   - Builder-স্তর: OFF-আউটপুট == legacy (byte-identical, golden
 *     strictEqual)। Handler-স্তর: fake sock দিয়ে no-network পথে
 *     ON/OFF দুই মোডেই চালানো হয় (store-লেখা পথ — antilink/antitag
 *     on/off/set/get — handler-স্তরে নয়, builder-স্তরে কভার)।
 *   - Live WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 *
 *   U3-4-সংশোধন (moderation-গেট পরিবার, lib/messageConfig.js):
 *   kick/promote/demote/antilink/antitag/groupmanage/mute/unmute/
 *   resetlink-এর OFF-golden এখন আর pre-F7 legacy নয় — ক্যাটালগের
 *   বাংলা বাক্য (F-02/M-01/M-07)। hidetag/tag/groupinfo/staff/
 *   tagall/tagnotadmin-র golden অপরিবর্তিত।
 *   antilink/antitag/antibot/antidelete-র on/off/set/get/config
 *   টগল-বাক্য এই ধাপে ছোঁয়া হয়নি — টগল-পরিবারের কমিটে যাবে।
 *
 *   U3-5-সংশোধন (টগল/ফান/মিডিয়া ক্যাটালগ, lib/messageConfig.js):
 *   welcome/goodbye-র গ্রুপ-গেট golden এখন আর ইংরেজি legacy নয় —
 *   MODERATION.gate.groupOnly-ক্যাটালগের বাংলা বাক্য (OFF-এ plain;
 *   welcome ON-এ '❌ ' ফ্রেম, goodbye ON-এ '⚠️ ' ফ্রেম)।
 *
 *   U3-6-সংশোধন (M-04 আইকন-একীকরণ): সাফল্য/ব্যর্থতা-বাক্যে '✅ '/'❌ '
 *   প্রিফিক্স এখন ক্যাটালগেই থাকে — kick/promote/demote/mute/unmute/
 *   resetlink/groupmanage-র OFF-golden এখন ক্যাটালগ-আইকনসহ; ON-এ
 *   stripLeadingEmoji + fmt.success/error-এর একক ফ্রেম, তাই সাফল্য/
 *   ব্যর্থতা-পথে ON == OFF (byte-identical)। গেট/usage-পথ অপরিবর্তিত
 *   (ON-এ ⚠️/ℹ️ ফ্রেম, OFF-এ plain)।
 *
 * Run: node tests/F7_migration_group.test.js (exit 0 = all pass)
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
const isAdmin = require('../lib/isAdmin');
const tagall = require('../commands/tagall');
const kick = require('../commands/kick');
const promote = require('../commands/promote');
const demote = require('../commands/demote');
const antilink = require('../commands/antilink');
const antitag = require('../commands/antitag');
const groupinfo = require('../commands/groupinfo');
const groupmanage = require('../commands/groupmanage');
const hidetag = require('../commands/hidetag');
const mute = require('../commands/mute');
const unmute = require('../commands/unmute');
const resetlink = require('../commands/resetlink');
const tag = require('../commands/tag');
const tagnotadmin = require('../commands/tagnotadmin');
const staff = require('../commands/staff');
const welcomeCmd = require('../commands/welcome');
const goodbyeCmd = require('../commands/goodbye');

const DIVIDER = '━'.repeat(24);
const DATE = '11/29/2026, 5:53:57 PM';
const BOT_JID = '8801869332798@s.whatsapp.net';
const SENDER_JID = '8801911111111@s.whatsapp.net';
const TARGET_JID = '8801733333333@s.whatsapp.net';
const OTHER_JID = '8801744444444@s.whatsapp.net';

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}

const MODULES = { tagall, kick, groupinfo, groupmanage, hidetag, mute, unmute, resetlink, tag, tagnotadmin, staff };
const EXPORT_OBJS = { promote, demote, antilink, antitag, groupmanage, welcomeCmd, goodbyeCmd };

// --- legacy golden (HEAD 3947616-এর আসল টেক্সট, byte-identical) ---
const TAGALL_BODY_LEGACY = '🔊 *Hello Everyone:*\n\n@8801711111111\n@8801722222222\n';
const GROUPINFO_DATA = {
    id: '120363000001@g.us',
    subject: 'Test Group',
    memberCount: 4,
    owner: SENDER_JID,
    admins: [BOT_JID, SENDER_JID],
    description: 'A very long group description that is definitely longer than thirty-eight visible characters'
};
const GROUPINFO_OFF = [
    '┌──「 *INFO GROUP* 」',
    '▢ *♻️ID:*',
    '   • 120363000001@g.us',
    '▢ *🔖NAME* :' + ' ',
    '• Test Group',
    '▢ *👥Members* :',
    '• 4',
    '▢ *🤿Group Owner:*',
    '• @8801911111111',
    '▢ *🕵🏻‍♂️Admins:*',
    '1. @8801869332798\n2. @8801911111111',
    '',
    '▢ *📌Description* :',
    '   • A very long group description that is definitely longer than thirty-eight visible characters'
].join('\n');
const GROUPINFO_ON = [
    '*INFO GROUP*',
    DIVIDER,
    '*ID:* 120363000001@g.us',
    '*Name:* Test Group',
    '*Members:* 4',
    '*Group Owner:* @8801911111111',
    '*Admins:*',
    '1. @8801869332798',
    '2. @8801911111111',
    '*Description:*',
    '• A very long group description that is definitely longer than thirty-eight visible characters'
].join('\n');
const STAFF_OFF = '≡ *GROUP ADMINS* _Test Group_\n\n┌─⊷ *ADMINS*\n▢ 1. @8801869332798\n▢ 2. @8801911111111\n└───────────';
const STAFF_ON = [
    '*GROUP ADMINS*',
    DIVIDER,
    '_Test Group_',
    '',
    '*ADMINS*',
    '1. @8801869332798',
    '2. @8801911111111'
].join('\n');
const PROMOTE_OFF = '*『 গ্রুপ প্রমোশন 』*\n\n👥 *প্রমোট করা হয়েছে:*\n• @8801733333333\n\n👑 *প্রমোট করেছেন:* @8801869332798\n\n📅 *তারিখ:* ' + DATE;
const PROMOTE_ON = '*『 গ্রুপ প্রমোশন 』*\n' + DIVIDER + '\n\n👥 *প্রমোট করা হয়েছে:*\n• @8801733333333\n\n👑 *প্রমোট করেছেন:* @8801869332798\n\n📅 *তারিখ:* ' + DATE;
const DEMOTE_OFF = '*『 গ্রুপ ডিমোশন 』*\n\n👤 *ডিমোট করা হয়েছে:*\n• @8801733333333\n\n👑 *ডিমোট করেছেন:* @8801911111111\n\n📅 *তারিখ:* ' + DATE;
const DEMOTE_ON = '*『 গ্রুপ ডিমোশন 』*\n' + DIVIDER + '\n\n👤 *ডিমোট করা হয়েছে:*\n• @8801733333333\n\n👑 *ডিমোট করেছেন:* @8801911111111\n\n📅 *তারিখ:* ' + DATE;

// --- fake sock (no-network) ---
let gidN = 0;
function nextGroupJid() { return '12036300' + String(2000 + (++gidN)) + '@g.us'; }
function fakeSock(captured, opts = {}) {
    const participants = opts.participants || [
        { id: BOT_JID, admin: 'admin' },
        { id: SENDER_JID, admin: 'admin' },
        { id: '8801711111111@s.whatsapp.net', admin: null },
        { id: '8801722222222@s.whatsapp.net', admin: null }
    ];
    return {
        user: { id: opts.userId || BOT_JID },
        sendMessage: async (_chatId, payload, _opts) => {
            captured.push(payload);
            return { key: { id: 'fake-' + captured.length } };
        },
        groupMetadata: async (_chatId) => {
            if (opts.metadataThrows) throw new Error('meta boom');
            return {
                id: opts.groupId || '120363000001@g.us',
                subject: 'Test Group',
                desc: opts.desc !== undefined ? opts.desc : 'A test group description',
                owner: opts.owner !== undefined ? opts.owner : SENDER_JID,
                ...(opts.ownerPn ? { ownerPn: opts.ownerPn } : {}),
                participants,
                ...(opts.meta || {})
            };
        },
        // HF4 — invite code stub (bot-admin extra block); '' = none.
        groupInviteCode: async (_chatId) => opts.inviteCode || '',
        profilePictureUrl: async () => {
            if (opts.ppThrows !== false) throw new Error('no pp');
            return 'https://example.com/pp.jpg';
        },
        groupParticipantsUpdate: async () => {
            if (opts.participantsUpdateThrows) throw opts.participantsUpdateThrows;
            return [];
        },
        groupSettingUpdate: async () => {},
        groupUpdateDescription: async () => {},
        groupUpdateSubject: async () => {},
        groupRevokeInvite: async () => 'AbCdEfGhIjKlMnOpQrStUv'
    };
}
function fakeMsg(chatId, overrides = {}) {
    return {
        key: { remoteJid: chatId, participant: SENDER_JID, id: 'm1', fromMe: false, ...(overrides.key || {}) },
        message: overrides.message || {}
    };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('kill-switch: settings টগল করলে 17 ফাইলের formatterEnabled() বদলায়', () => {
    setFormatter(true);
    for (const [name, mod] of Object.entries(MODULES)) assert.equal(mod.formatterEnabled(), true, name);
    for (const [name, mod] of Object.entries(EXPORT_OBJS)) assert.equal(mod.formatterEnabled(), true, name);
    setFormatter(false);
    for (const [name, mod] of Object.entries(MODULES)) assert.equal(mod.formatterEnabled(), false, name);
    for (const [name, mod] of Object.entries(EXPORT_OBJS)) assert.equal(mod.formatterEnabled(), false, name);
    setFormatter(true);
});

test('tagall OFF: 4টি টেক্সট + বডি legacy-র byte-identical (golden)', () => {
    setFormatter(false);
    assert.equal(tagall.buildTagallText('botAdmin'), 'Please make the bot an admin first.');
    assert.equal(tagall.buildTagallText('senderAdmin'), 'Only group admins can use the .tagall command.');
    assert.equal(tagall.buildTagallText('noParticipants'), 'No participants found in the group.');
    assert.equal(tagall.buildTagallText('failed'), 'Failed to tag all members.');
    assert.equal(tagall.buildTagallText('bogus-kind'), 'Failed to tag all members.');
    assert.equal(tagall.buildTagallBody([{ id: '8801711111111@s.whatsapp.net' }, { id: '8801722222222@s.whatsapp.net' }]), TAGALL_BODY_LEGACY);
    setFormatter(true);
});

test('tagall ON: গেটে ⚠️, তথ্যে ℹ️, ব্যর্থতায় ❌ — শব্দ একই; বডি ON==OFF', () => {
    setFormatter(true);
    assert.equal(tagall.buildTagallText('botAdmin'), '⚠️ Please make the bot an admin first.');
    assert.equal(tagall.buildTagallText('senderAdmin'), '⚠️ Only group admins can use the .tagall command.');
    assert.equal(tagall.buildTagallText('noParticipants'), 'ℹ️ No participants found in the group.');
    assert.equal(tagall.buildTagallText('failed'), '❌ Failed to tag all members.');
    assert.equal(tagall.buildTagallBody([{ id: '8801711111111@s.whatsapp.net' }, { id: '8801722222222@s.whatsapp.net' }]), TAGALL_BODY_LEGACY);
});

test('tagnotadmin OFF/ON: গেট/তথ্য/ব্যর্থতা golden; বডি ON==OFF', () => {
    setFormatter(false);
    assert.equal(tagnotadmin.buildTagNotAdminText('botAdmin'), 'Please make the bot an admin first.');
    assert.equal(tagnotadmin.buildTagNotAdminText('senderAdmin'), 'Only admins can use the .tagnotadmin command.');
    assert.equal(tagnotadmin.buildTagNotAdminText('noNonAdmins'), 'No non-admin members to tag.');
    assert.equal(tagnotadmin.buildTagNotAdminText('failed'), 'Failed to tag non-admin members.');
    assert.equal(tagnotadmin.buildTagNotAdminBody(['8801711111111@s.whatsapp.net', '8801722222222@s.whatsapp.net']), TAGALL_BODY_LEGACY);
    setFormatter(true);
    assert.equal(tagnotadmin.buildTagNotAdminText('botAdmin'), '⚠️ Please make the bot an admin first.');
    assert.equal(tagnotadmin.buildTagNotAdminText('senderAdmin'), '⚠️ Only admins can use the .tagnotadmin command.');
    assert.equal(tagnotadmin.buildTagNotAdminText('noNonAdmins'), 'ℹ️ No non-admin members to tag.');
    assert.equal(tagnotadmin.buildTagNotAdminText('failed'), '❌ Failed to tag non-admin members.');
    assert.equal(tagnotadmin.buildTagNotAdminBody(['8801711111111@s.whatsapp.net', '8801722222222@s.whatsapp.net']), TAGALL_BODY_LEGACY);
});

test('kick OFF: সব টেক্সট ক্যাটালগ-বাংলা golden (U3-4)', () => {
    setFormatter(false);
    assert.equal(kick.buildKickText('botAdmin'), 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(kick.buildKickText('senderAdmin'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(kick.buildKickText('noTarget'), 'কাকে কিক করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(kick.buildKickText('selfKick'), '🤖 নিজেকে কিক করা যাবে না।');
    assert.equal(kick.buildKickText('failed'), '❌ কিক করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(kick.buildKickText('kicked', ['@8801733333333']), '✅ @8801733333333 কে কিক করা হয়েছে।');
    assert.equal(kick.buildKickText('bogus-kind'), '❌ কিক করা যায়নি — আবার চেষ্টা করো।');
    setFormatter(true);
});

test('kick ON: ফ্রেম জোড়া হয়, শব্দ ক্যাটালগের বাংলা; selfKick ON==OFF (আগেই 🤖-ফ্রেম)', () => {
    setFormatter(true);
    assert.equal(kick.buildKickText('botAdmin'), '⚠️ বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(kick.buildKickText('senderAdmin'), '⚠️ এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(kick.buildKickText('noTarget'), 'ℹ️ কাকে কিক করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(kick.buildKickText('selfKick'), '🤖 নিজেকে কিক করা যাবে না।');
    assert.equal(kick.buildKickText('failed'), '❌ কিক করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(kick.buildKickText('kicked', ['@8801733333333', '@8801744444444']), '✅ @8801733333333, @8801744444444 কে কিক করা হয়েছে।');
});

test('promote OFF: কার্ড + গেট ক্যাটালগ-বাংলা golden (U3-4)', () => {
    setFormatter(false);
    assert.equal(promote.buildPromoteText('noTarget'), 'কাকে প্রমোট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(promote.buildPromoteText('failed'), '❌ প্রমোট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(promote.buildPromotionMessage({ usernames: ['@8801733333333'], promotedBy: '@8801869332798', date: DATE, count: 1 }), PROMOTE_OFF);
    // event-আকার: username-এর trailing space অপরিবর্তিত থাকে
    assert.equal(
        promote.buildPromotionMessage({ usernames: ['@8801733333333 '], promotedBy: 'System', date: DATE, count: 1 }),
        '*『 গ্রুপ প্রমোশন 』*\n\n👥 *প্রমোট করা হয়েছে:*\n• @8801733333333 \n\n👑 *প্রমোট করেছেন:* System\n\n📅 *তারিখ:* ' + DATE
    );
    setFormatter(true);
});

test('promote ON: header+divider, সব সারি থাকে; 15 জনের কার্ডেও fold নয়', () => {
    setFormatter(true);
    assert.equal(promote.buildPromoteText('noTarget'), 'ℹ️ কাকে প্রমোট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(promote.buildPromoteText('failed'), '❌ প্রমোট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(promote.buildPromotionMessage({ usernames: ['@8801733333333'], promotedBy: '@8801869332798', date: DATE, count: 1 }), PROMOTE_ON);
    const many = Array.from({ length: 15 }, (_, i) => '@88017000000' + String(i).padStart(2, '0'));
    const out = promote.buildPromotionMessage({ usernames: many, promotedBy: '@8801869332798', date: DATE, count: 15 });
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(out.includes('*『 গ্রুপ প্রমোশন 』*'), 'শিরোনাম থাকে');
    assert.ok(out.includes('👥 *প্রমোট করা হয়েছে:*'), 'লেবেল থাকে (বাংলায় বহুবচন-ভেদ নেই)');
    for (const u of many) assert.ok(out.includes('• ' + u), 'সব mention-লাইন থাকে: ' + u);
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(out.includes('📅 *তারিখ:* ' + DATE), 'Date পুরো থাকে (kvRow-কাটা নয়)');
});

test('demote OFF: সব গেট + কার্ড ক্যাটালগ-বাংলা golden (U3-6; OFF-এ ক্যাটালগ-আইকন \'❌ \' ফিরেছে)', () => {
    setFormatter(false);
    assert.equal(demote.buildDemoteText('notGroup'), 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(demote.buildDemoteText('botAdmin'), 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(demote.buildDemoteText('senderAdmin'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(demote.buildDemoteText('adminCheckFailed'), 'বট গ্রুপের অ্যাডমিন কি না যাচাই করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(demote.buildDemoteText('noTarget'), 'কাকে ডিমোট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(demote.buildDemoteText('rateLimit'), '❌ রেট লিমিট পেরিয়ে গেছে — কয়েক সেকেন্ড পর আবার চেষ্টা করো।');
    assert.equal(demote.buildDemoteText('failed'), '❌ ডিমোট করা যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।');
    assert.equal(demote.buildDemotionMessage({ usernames: ['@8801733333333'], demotedBy: '@8801911111111', date: DATE, count: 1 }), DEMOTE_OFF);
    setFormatter(true);
});

test('demote ON: notGroup-এ ⚠️, বাকি ❌; কার্ডে divider', () => {
    setFormatter(true);
    assert.equal(demote.buildDemoteText('notGroup'), '⚠️ এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(demote.buildDemoteText('botAdmin'), '❌ বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(demote.buildDemoteText('senderAdmin'), '❌ এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(demote.buildDemoteText('noTarget'), '❌ কাকে ডিমোট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।');
    assert.equal(demote.buildDemoteText('rateLimit'), '❌ রেট লিমিট পেরিয়ে গেছে — কয়েক সেকেন্ড পর আবার চেষ্টা করো।');
    assert.equal(demote.buildDemoteText('failed'), '❌ ডিমোট করা যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।');
    assert.equal(demote.buildDemotionMessage({ usernames: ['@8801733333333'], demotedBy: '@8801911111111', date: DATE, count: 1 }), DEMOTE_ON);
});

test('antilink OFF: গেট + সতর্কতা ক্যাটালগ-বাংলা (U3-4); টগল-বাক্য অপরিবর্তিত', () => {
    setFormatter(false);
    assert.equal(antilink.buildAntilinkText('adminOnly'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(antilink.buildAntilinkText('usage'), '```ANTILINK SETUP\n\n.antilink on\n.antilink set delete | kick | warn\n.antilink off\n\n```');
    assert.equal(antilink.buildAntilinkText('alreadyOn'), '*_Antilink is already on_*');
    assert.equal(antilink.buildAntilinkText('turnedOn'), '*_Antilink has been turned ON_*');
    assert.equal(antilink.buildAntilinkText('turnOnFailed'), '*_Failed to turn on Antilink_*');
    assert.equal(antilink.buildAntilinkText('turnedOff'), '*_Antilink has been turned OFF_*');
    assert.equal(antilink.buildAntilinkText('setMissing'), '*_Please specify an action: .antilink set delete | kick | warn_*');
    assert.equal(antilink.buildAntilinkText('invalidAction'), '*_Invalid action. Choose delete, kick, or warn._*');
    assert.equal(antilink.buildAntilinkText('actionSet', 'kick'), '*_Antilink action set to kick_*');
    assert.equal(antilink.buildAntilinkText('setFailed'), '*_Failed to set Antilink action_*');
    assert.equal(antilink.buildAntilinkText('config', { on: true, action: 'kick' }), '*_Antilink Configuration:_*\nStatus: ON\nAction: kick');
    assert.equal(antilink.buildAntilinkText('config', { on: false, action: 'Not set' }), '*_Antilink Configuration:_*\nStatus: OFF\nAction: Not set');
    assert.equal(antilink.buildAntilinkText('useUsage'), '*_Use .antilink for usage._*');
    assert.equal(antilink.buildAntilinkText('error'), '*_Error processing antilink command_*');
    assert.equal(antilink.buildAntilinkWarning(TARGET_JID), 'সতর্কতা! @8801733333333, এই গ্রুপে লিংক পোস্ট করা যাবে না।');
    setFormatter(true);
});

test('antilink ON: *_..._* ON==OFF; usage-তে শুধু খোলা fence-এর পরে newline; সতর্কতায় ⚠️', () => {
    setFormatter(true);
    for (const kind of ['adminOnly', 'alreadyOn', 'turnedOn', 'turnOnFailed', 'turnedOff', 'setMissing', 'invalidAction', 'setFailed', 'useUsage', 'error']) {
        setFormatter(false);
        const off = antilink.buildAntilinkText(kind);
        setFormatter(true);
        assert.equal(antilink.buildAntilinkText(kind), off, kind + ': ON==OFF');
    }
    assert.equal(antilink.buildAntilinkText('actionSet', 'delete'), '*_Antilink action set to delete_*');
    assert.equal(antilink.buildAntilinkText('config', { on: true, action: 'warn' }), '*_Antilink Configuration:_*\nStatus: ON\nAction: warn');
    assert.equal(antilink.buildAntilinkText('usage'), '```\nANTILINK SETUP\n\n.antilink on\n.antilink set delete | kick | warn\n.antilink off\n\n```');
    assert.equal(antilink.buildAntilinkWarning(TARGET_JID), '⚠️ সতর্কতা! @8801733333333, এই গ্রুপে লিংক পোস্ট করা যাবে না।');
});

test('antitag OFF/ON: গেট + enforcement ক্যাটালগ-বাংলা (U3-4); টগল-বাক্য অপরিবর্তিত', () => {
    setFormatter(false);
    assert.equal(antitag.buildAntitagText('adminOnly'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(antitag.buildAntitagText('usage'), '```ANTITAG SETUP\n\n.antitag on\n.antitag set delete | kick\n.antitag off\n\n```');
    assert.equal(antitag.buildAntitagText('alreadyOn'), '*_Antitag is already on_*');
    assert.equal(antitag.buildAntitagText('turnedOn'), '*_Antitag has been turned ON_*');
    assert.equal(antitag.buildAntitagText('turnOnFailed'), '*_Failed to turn on Antitag_*');
    assert.equal(antitag.buildAntitagText('turnedOff'), '*_Antitag has been turned OFF_*');
    assert.equal(antitag.buildAntitagText('setMissing'), '*_Please specify an action: .antitag set delete | kick_*');
    assert.equal(antitag.buildAntitagText('invalidAction'), '*_Invalid action. Choose delete or kick._*');
    assert.equal(antitag.buildAntitagText('actionSet', 'kick'), '*_Antitag action set to kick_*');
    assert.equal(antitag.buildAntitagText('config', { on: false, action: 'Not set' }), '*_Antitag Configuration:_*\nStatus: OFF\nAction: Not set');
    assert.equal(antitag.buildAntitagText('useUsage'), '*_Use .antitag for usage._*');
    assert.equal(antitag.buildAntitagText('error'), '*_Error processing antitag command_*');
    assert.equal(antitag.buildAntitagText('tagallDetected'), 'ট্যাগঅল ধরা পড়েছে — সবাইকে একসাথে ট্যাগ করা যাবে না।');
    assert.equal(antitag.buildAntitagText('kickNotice', ['@8801733333333']), '🚫 *ট্যাগঅল ধরা পড়েছে!*\n\n@8801733333333 কে সবাইকে ট্যাগ করার জন্য কিক করা হয়েছে।');
    setFormatter(true);
    assert.equal(antitag.buildAntitagText('usage'), '```\nANTITAG SETUP\n\n.antitag on\n.antitag set delete | kick\n.antitag off\n\n```');
    assert.equal(antitag.buildAntitagText('tagallDetected'), '⚠️ ট্যাগঅল ধরা পড়েছে — সবাইকে একসাথে ট্যাগ করা যাবে না।');
    assert.equal(antitag.buildAntitagText('kickNotice', ['@8801733333333']), '🚫 *ট্যাগঅল ধরা পড়েছে!*\n\n@8801733333333 কে সবাইকে ট্যাগ করার জন্য কিক করা হয়েছে।');
    assert.equal(antitag.buildAntitagText('alreadyOn'), '*_Antitag is already on_*');
});

test('groupinfo OFF: legacy বাক্স-ফ্রেম byte-identical (golden)', () => {
    setFormatter(false);
    assert.equal(groupinfo.buildGroupInfoText(GROUPINFO_DATA), GROUPINFO_OFF);
    assert.equal(groupinfo.buildGroupInfoError(), 'Failed to get group info!');
    setFormatter(true);
});

test('groupinfo ON: একক-সোর্স ফ্রেম — সব তথ্য পুরো থাকে, কিছু কাটা/fold হয় না', () => {
    setFormatter(true);
    const out = groupinfo.buildGroupInfoText(GROUPINFO_DATA);
    assert.equal(out, GROUPINFO_ON);
    assert.ok(out.includes('120363000001@g.us'), 'গ্রুপ-ID পুরো থাকে (kvRow-কাটা নয়)');
    assert.ok(out.includes(GROUPINFO_DATA.description), 'বর্ণনা পুরো থাকে (38-অক্ষরে কাটা নয়)');
    assert.ok(out.includes('1. @8801869332798\n2. @8801911111111'), 'অ্যাডমিন-লাইন থাকে');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(!out.includes('┌──'), 'পুরোনো বাক্স-ফ্রেম নেই');
    assert.equal(groupinfo.buildGroupInfoError(), '❌ Failed to get group info!');
    // 15 অ্যাডমিনেও সবাই দৃশ্যমান (card 12-সীমা এখানে প্রযোজ্য নয়)
    const many = Array.from({ length: 15 }, (_, i) => '8801700000' + String(i).padStart(2, '0') + '@s.whatsapp.net');
    const big = groupinfo.buildGroupInfoText({ ...GROUPINFO_DATA, admins: many, memberCount: 15 });
    for (let i = 0; i < 15; i++) assert.ok(big.includes((i + 1) + '. @8801700000' + String(i).padStart(2, '0')), 'অ্যাডমিন ' + (i + 1) + ' থাকে');
    assert.ok(!big.includes('+আরও'), 'কোনো অ্যাডমিন fold হয়নি');
});

test('staff OFF/ON: legacy বাক্স byte-identical; ON-এ header+raw, 15 অ্যাডমিনেও fold নয়', () => {
    setFormatter(false);
    assert.equal(staff.buildStaffText({ subject: 'Test Group', admins: [BOT_JID, SENDER_JID] }), STAFF_OFF);
    assert.equal(staff.buildStaffError(), 'Failed to get admin list!');
    setFormatter(true);
    assert.equal(staff.buildStaffText({ subject: 'Test Group', admins: [BOT_JID, SENDER_JID] }), STAFF_ON);
    assert.equal(staff.buildStaffError(), '❌ Failed to get admin list!');
    const many = Array.from({ length: 15 }, (_, i) => '8801700000' + String(i).padStart(2, '0') + '@s.whatsapp.net');
    const big = staff.buildStaffText({ subject: 'Test Group', admins: many });
    for (let i = 0; i < 15; i++) assert.ok(big.includes((i + 1) + '. @8801700000' + String(i).padStart(2, '0')), 'অ্যাডমিন ' + (i + 1) + ' থাকে');
    assert.ok(!big.includes('+আরও'), 'কোনো অ্যাডমিন fold হয়নি');
    assert.ok(!big.includes('┌─⊷'), 'পুরোনো বাক্স-ফ্রেম নেই');
});

test('groupmanage OFF: 12টি টেক্সট ক্যাটালগ-বাংলা golden (U3-6; OFF-এ ক্যাটালগ-আইকন \'✅ \'/\'❌ \' ফিরেছে)', () => {
    setFormatter(false);
    assert.equal(groupmanage.buildGroupManageText('notGroup'), 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(groupmanage.buildGroupManageText('botAdmin'), 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(groupmanage.buildGroupManageText('senderAdmin'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(groupmanage.buildGroupManageText('usageDesc'), 'ব্যবহার: .setgdesc <বর্ণনা>');
    assert.equal(groupmanage.buildGroupManageText('usageName'), 'ব্যবহার: .setgname <নতুন নাম>');
    assert.equal(groupmanage.buildGroupManageText('usagePhoto'), '.setgpp-এর জন্য ছবি/স্টিকারে রিপ্লাই দাও।');
    assert.equal(groupmanage.buildGroupManageText('successDesc'), '✅ গ্রুপের বর্ণনা আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successName'), '✅ গ্রুপের নাম আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successPhoto'), '✅ গ্রুপের প্রোফাইল ছবি আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('failDesc'), '❌ গ্রুপের বর্ণনা আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failName'), '❌ গ্রুপের নাম আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failPhoto'), '❌ গ্রুপের প্রোফাইল ছবি আপডেট করা যায়নি — আবার চেষ্টা করো।');
    setFormatter(true);
});

test('groupmanage ON: গেটে ⚠️, ব্যবহারে ℹ️, সাফল্যে ✅, ব্যর্থতায় ❌', () => {
    setFormatter(true);
    assert.equal(groupmanage.buildGroupManageText('notGroup'), '⚠️ এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(groupmanage.buildGroupManageText('botAdmin'), '⚠️ বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(groupmanage.buildGroupManageText('senderAdmin'), '⚠️ এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(groupmanage.buildGroupManageText('usageDesc'), 'ℹ️ ব্যবহার: .setgdesc <বর্ণনা>');
    assert.equal(groupmanage.buildGroupManageText('usageName'), 'ℹ️ ব্যবহার: .setgname <নতুন নাম>');
    assert.equal(groupmanage.buildGroupManageText('usagePhoto'), 'ℹ️ .setgpp-এর জন্য ছবি/স্টিকারে রিপ্লাই দাও।');
    assert.equal(groupmanage.buildGroupManageText('successDesc'), '✅ গ্রুপের বর্ণনা আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successName'), '✅ গ্রুপের নাম আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('successPhoto'), '✅ গ্রুপের প্রোফাইল ছবি আপডেট করা হয়েছে।');
    assert.equal(groupmanage.buildGroupManageText('failDesc'), '❌ গ্রুপের বর্ণনা আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failName'), '❌ গ্রুপের নাম আপডেট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(groupmanage.buildGroupManageText('failPhoto'), '❌ গ্রুপের প্রোফাইল ছবি আপডেট করা যায়নি — আবার চেষ্টা করো।');
});

test('hidetag/tag/mute/unmute/resetlink OFF: hidetag/tag legacy golden; mute/unmute/resetlink ক্যাটালগ-বাংলা (U3-4)', () => {
    setFormatter(false);
    assert.equal(hidetag.buildHidetagText('botAdmin'), 'Please make the bot an admin first.');
    assert.equal(hidetag.buildHidetagText('senderAdmin'), 'Only admins can use the .hidetag command.');
    assert.equal(hidetag.buildHidetagText('defaultFallback'), 'Tagged members (excluding admins).');
    assert.equal(tag.buildTagText('botAdmin'), 'Please make the bot an admin first.');
    assert.equal(tag.buildTagText('defaultFallback'), 'Tagged message');
    assert.equal(mute.buildMuteText('botAdmin'), 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(mute.buildMuteText('senderAdmin'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(mute.buildMuteText('mutedFor', 5), '✅ গ্রুপ 5 মিনিটের জন্য মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('muted'), '✅ গ্রুপ মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('unmuted'), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('error'), '❌ গ্রুপ মিউট/আনমিউট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(unmute.buildUnmuteText(), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    assert.equal(resetlink.buildResetlinkText('notAdmin'), 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(resetlink.buildResetlinkText('botNotAdmin'), 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(resetlink.buildResetlinkText('success', 'AbCdEfGhIjKlMnOpQrStUv'), '✅ গ্রুপের লিংক রিসেট করা হয়েছে।\n\n📌 নতুন লিংক:\nhttps://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(resetlink.buildResetlinkText('failed'), '❌ গ্রুপের লিংক রিসেট করা যায়নি — আবার চেষ্টা করো।');
    setFormatter(true);
    assert.equal(hidetag.buildHidetagText('botAdmin'), '⚠️ Please make the bot an admin first.');
    assert.equal(hidetag.buildHidetagText('senderAdmin'), '⚠️ Only admins can use the .hidetag command.');
    assert.equal(hidetag.buildHidetagText('defaultFallback'), 'Tagged members (excluding admins).');
    assert.equal(tag.buildTagText('botAdmin'), '⚠️ Please make the bot an admin first.');
    assert.equal(tag.buildTagText('defaultFallback'), 'Tagged message');
    assert.equal(mute.buildMuteText('botAdmin'), '⚠️ বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(mute.buildMuteText('senderAdmin'), '⚠️ এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(mute.buildMuteText('mutedFor', 5), '✅ গ্রুপ 5 মিনিটের জন্য মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('muted'), '✅ গ্রুপ মিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('unmuted'), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    assert.equal(mute.buildMuteText('error'), '❌ গ্রুপ মিউট/আনমিউট করা যায়নি — আবার চেষ্টা করো।');
    assert.equal(unmute.buildUnmuteText(), '✅ গ্রুপ আনমিউট করা হয়েছে।');
    assert.equal(resetlink.buildResetlinkText('notAdmin'), '❌ এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।');
    assert.equal(resetlink.buildResetlinkText('botNotAdmin'), '❌ বটকে আগে গ্রুপের অ্যাডমিন বানাও।');
    assert.equal(resetlink.buildResetlinkText('success', 'AbCdEfGhIjKlMnOpQrStUv'), '✅ গ্রুপের লিংক রিসেট করা হয়েছে।\n\n📌 নতুন লিংক:\nhttps://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv');
    assert.equal(resetlink.buildResetlinkText('failed'), '❌ গ্রুপের লিংক রিসেট করা যায়নি — আবার চেষ্টা করো।');
});

test('welcome/goodbye গেট OFF/ON: OFF-এ plain ক্যাটালগ-বাক্য; welcome ON-এ ❌, goodbye-তে ⚠️ (U3-5)', () => {
    setFormatter(false);
    assert.equal(welcomeCmd.buildWelcomeText(), 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(goodbyeCmd.buildGoodbyeText(), 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    setFormatter(true);
    assert.equal(welcomeCmd.buildWelcomeText(), '❌ এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
    assert.equal(goodbyeCmd.buildGoodbyeText(), '⚠️ এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।');
});

// --- handler-স্তর: fake sock, no-network পথ ---
test('handler tagall ON+OFF: গেট, খালি গ্রুপ, সাফল্য-বডি — builder-টেক্সটই পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        isAdmin.clearAdminCache();
        const gid = nextGroupJid();
        // বট অ্যাডমিন নয় → botAdmin গেট
        let captured = [];
        await tagall(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null },
            { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, tagall.buildTagallText('botAdmin'));
        // বট অ্যাডমিন, প্রেরক নয় → senderAdmin গেট
        isAdmin.clearAdminCache();
        captured = [];
        await tagall(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' },
            { id: SENDER_JID, admin: null }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, tagall.buildTagallText('senderAdmin'));
        // দুজনেই অ্যাডমিন — সাফল্য: বডি + mentions অক্ষত (isAdmin-ক্যাশ
        // এই gid-এ গরম হয়; পরের খালি-মেটাডেটা কেস সেটাই ব্যবহার করে)
        isAdmin.clearAdminCache();
        captured = [];
        const sock = fakeSock(captured);
        await tagall(sock, gid, fakeMsg(gid), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, tagall.buildTagallBody([
            { id: BOT_JID }, { id: SENDER_JID },
            { id: '8801711111111@s.whatsapp.net' }, { id: '8801722222222@s.whatsapp.net' }
        ]));
        assert.deepEqual(captured[0].mentions, [BOT_JID, SENDER_JID, '8801711111111@s.whatsapp.net', '8801722222222@s.whatsapp.net']);
        // অংশগ্রহণকারী নেই — isAdmin-ক্যাশে (20s TTL) বট এখনো অ্যাডমিন
        // দেখায় বলে গেট নয়, noParticipants শাখায় পৌঁছায়
        captured = [];
        await tagall(fakeSock(captured, { participants: [] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, tagall.buildTagallText('noParticipants'));
    }
    setFormatter(true);
});

test('handler kick ON+OFF: fromMe সাফল্য, নিজেকে কিক, বট-গেট', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        let captured = [];
        await kick(fakeSock(captured), gid, fakeMsg(gid, { key: { fromMe: true }, message: { extendedTextMessage: { contextInfo: { mentionedJid: [TARGET_JID] } } } }), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, kick.buildKickText('kicked', ['@8801733333333']));
        assert.deepEqual(captured[0].mentions, [TARGET_JID]);
        captured = [];
        await kick(fakeSock(captured), gid, fakeMsg(gid, { key: { fromMe: true }, message: { extendedTextMessage: { contextInfo: { mentionedJid: [BOT_JID] } } } }), '');
        assert.equal(captured[0].text, kick.buildKickText('selfKick'));
        isAdmin.clearAdminCache();
        captured = [];
        await kick(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null },
            { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid, { message: { extendedTextMessage: { contextInfo: { mentionedJid: [TARGET_JID] } } } }), '');
        assert.equal(captured[0].text, kick.buildKickText('botAdmin'));
    }
    setFormatter(true);
});

test('handler promote ON+OFF: noTarget + সাফল্য-কার্ড', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        let captured = [];
        await promote.promoteCommand(fakeSock(captured), gid, fakeMsg(gid), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, promote.buildPromoteText('noTarget'));
        captured = [];
        await promote.promoteCommand(fakeSock(captured), gid, fakeMsg(gid, { message: { extendedTextMessage: { contextInfo: { mentionedJid: [TARGET_JID] } } } }), '');
        assert.equal(captured.length, 1);
        assert.ok(captured[0].text.includes('👥 *প্রমোট করা হয়েছে:*'), 'কার্ড-শিরোনাম থাকে');
        assert.ok(captured[0].text.includes('• @8801733333333'), 'mention-লাইন থাকে');
        assert.ok(captured[0].text.includes('👑 *প্রমোট করেছেন:* @8801869332798'), 'প্রমোটার থাকে');
        assert.deepEqual(captured[0].mentions, [TARGET_JID, BOT_JID]);
        // event-পথ: একই বিল্ডার
        captured = [];
        await promote.handlePromotionEvent(fakeSock(captured), gid, [TARGET_JID], SENDER_JID);
        assert.equal(captured.length, 1);
        assert.ok(captured[0].text.includes('👑 *প্রমোট করেছেন:* @8801911111111'), 'event-প্রমোটার থাকে');
    }
    setFormatter(true);
});

test('handler demote ON+OFF: গ্রুপ-গেট, noTarget, rate-limit (429)', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        let captured = [];
        await demote.demoteCommand(fakeSock(captured), '123@s.whatsapp.net', fakeMsg('123@s.whatsapp.net'), '');
        assert.equal(captured.length, 1);
        assert.equal(captured[0].text, demote.buildDemoteText('notGroup'));
        const gid = nextGroupJid();
        isAdmin.clearAdminCache();
        captured = [];
        await demote.demoteCommand(fakeSock(captured), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, demote.buildDemoteText('noTarget'));
        isAdmin.clearAdminCache();
        captured = [];
        await demote.demoteCommand(fakeSock(captured, { participantsUpdateThrows: { data: 429 } }), gid, fakeMsg(gid, { message: { extendedTextMessage: { contextInfo: { mentionedJid: [TARGET_JID] } } } }), '');
        assert.equal(captured[0].text, demote.buildDemoteText('rateLimit'));
    }
    setFormatter(true);
});

test('handler antilink/antitag ON+OFF: গেট, usage, set-অসম্পূর্ণ, default — store ছোঁয় না', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        let captured = [];
        await antilink.handleAntilinkCommand(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' }, { id: SENDER_JID, admin: null }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, antilink.buildAntilinkText('adminOnly'));
        isAdmin.clearAdminCache();
        captured = [];
        await antilink.handleAntilinkCommand(fakeSock(captured), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, antilink.buildAntilinkText('usage'));
        captured = [];
        await antilink.handleAntilinkCommand(fakeSock(captured), gid, fakeMsg(gid), 'set');
        assert.equal(captured[0].text, antilink.buildAntilinkText('setMissing'));
        captured = [];
        await antilink.handleAntilinkCommand(fakeSock(captured), gid, fakeMsg(gid), 'bogus');
        assert.equal(captured[0].text, antilink.buildAntilinkText('useUsage'));
        isAdmin.clearAdminCache();
        captured = [];
        await antitag.handleAntitagCommand(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' }, { id: SENDER_JID, admin: null }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, antitag.buildAntitagText('adminOnly'));
        isAdmin.clearAdminCache();
        captured = [];
        await antitag.handleAntitagCommand(fakeSock(captured), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, antitag.buildAntitagText('usage'));
        captured = [];
        await antitag.handleAntitagCommand(fakeSock(captured), gid, fakeMsg(gid), 'bogus');
        assert.equal(captured[0].text, antitag.buildAntitagText('useUsage'));
    }
    setFormatter(true);
});

test('handler groupinfo ON+OFF: ক্যাপশন builder-এর সমান; metadata-ব্যর্থতায় এরর', async () => {
    // HF4 — deterministic settings (repo data/userGroupData.json-এর উপর
    // নির্ভর নয়); owner (SENDER_JID) অ্যাডমিন লিস্ট থেকে বাদ।
    groupinfo.setGroupSettingsProviderForTests({
        getAntilink: async () => null,
        isWelcomeOn: async () => false
    });
    try {
        for (const on of [true, false]) {
            setFormatter(on);
            const gid = nextGroupJid();
            let captured = [];
            await groupinfo(fakeSock(captured, { groupId: '120363000001@g.us', desc: 'A test group description' }), gid, fakeMsg(gid));
            assert.equal(captured.length, 1);
            assert.equal(captured[0].image.url, 'https://i.imgur.com/2wzGhpF.jpeg', 'ডিফল্ট ছবি');
            assert.equal(captured[0].caption, groupinfo.buildGroupInfoText({
                id: '120363000001@g.us', subject: 'Test Group', memberCount: 4,
                owner: SENDER_JID, admins: ['8801869332798'], description: 'A test group description',
                botAdmin: true, settings: { antilink: false, welcome: false, mute: null }
            }));
            assert.deepEqual(captured[0].mentions, [BOT_JID, SENDER_JID]);
            captured = [];
            await groupinfo(fakeSock(captured, { metadataThrows: true }), gid, fakeMsg(gid));
            assert.equal(captured[0].text, groupinfo.buildGroupInfoError());
        }
    } finally {
        groupinfo.setGroupSettingsProviderForTests(null);
    }
    setFormatter(true);
});

test('handler staff ON+OFF: ক্যাপশন builder-এর সমান; metadata-ব্যর্থতায় এরর', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        let captured = [];
        await staff(fakeSock(captured), gid, fakeMsg(gid));
        assert.equal(captured.length, 1);
        assert.equal(captured[0].caption, staff.buildStaffText({ subject: 'Test Group', admins: [BOT_JID, SENDER_JID] }));
        captured = [];
        await staff(fakeSock(captured, { metadataThrows: true }), gid, fakeMsg(gid));
        assert.equal(captured[0].text, staff.buildStaffError());
    }
    setFormatter(true);
});

test('handler groupmanage ON+OFF: notGroup, usage, সাফল্য', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        let captured = [];
        await groupmanage.setGroupDescription(fakeSock(captured), '123@s.whatsapp.net', SENDER_JID, 'x', fakeMsg('123@s.whatsapp.net'));
        assert.equal(captured[0].text, groupmanage.buildGroupManageText('notGroup'));
        const gid = nextGroupJid();
        isAdmin.clearAdminCache();
        captured = [];
        await groupmanage.setGroupDescription(fakeSock(captured), gid, SENDER_JID, '', fakeMsg(gid));
        assert.equal(captured[0].text, groupmanage.buildGroupManageText('usageDesc'));
        isAdmin.clearAdminCache();
        captured = [];
        await groupmanage.setGroupDescription(fakeSock(captured), gid, SENDER_JID, 'New desc', fakeMsg(gid));
        assert.equal(captured[0].text, groupmanage.buildGroupManageText('successDesc'));
        isAdmin.clearAdminCache();
        captured = [];
        await groupmanage.setGroupName(fakeSock(captured), gid, SENDER_JID, 'New name', fakeMsg(gid));
        assert.equal(captured[0].text, groupmanage.buildGroupManageText('successName'));
    }
    setFormatter(true);
});

test('handler hidetag ON+OFF: গেট দুটি + ডিফল্ট ফলব্যাক (কনটেন্ট অপরিবর্তিত)', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        isAdmin.clearAdminCache();
        let captured = [];
        await hidetag(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null }, { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, hidetag.buildHidetagText('botAdmin'));
        isAdmin.clearAdminCache();
        captured = [];
        await hidetag(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' }, { id: SENDER_JID, admin: null }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, hidetag.buildHidetagText('senderAdmin'));
        isAdmin.clearAdminCache();
        captured = [];
        await hidetag(fakeSock(captured), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, 'Tagged members (excluding admins).');
        assert.deepEqual(captured[0].mentions, ['8801711111111@s.whatsapp.net', '8801722222222@s.whatsapp.net']);
    }
    setFormatter(true);
});

test('handler mute/unmute/resetlink/tag/tagnotadmin ON+OFF: no-network পথ', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const gid = nextGroupJid();
        isAdmin.clearAdminCache();
        let captured = [];
        await mute(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null }, { id: SENDER_JID, admin: 'admin' }
        ] }), gid, SENDER_JID, fakeMsg(gid));
        assert.equal(captured[0].text, mute.buildMuteText('botAdmin'));
        isAdmin.clearAdminCache();
        captured = [];
        await mute(fakeSock(captured), gid, SENDER_JID, fakeMsg(gid));
        assert.equal(captured[0].text, mute.buildMuteText('muted'));
        isAdmin.clearAdminCache();
        captured = [];
        await mute(fakeSock(captured), gid, SENDER_JID, fakeMsg(gid), 0.001);
        assert.equal(captured[0].text, mute.buildMuteText('mutedFor', 0.001));
        await sleep(250); // 60ms-টাইমার ফায়ার করে unmuted পাঠায়
        assert.equal(captured.length, 2, 'টাইমার-আনমিউট পৌঁছায়');
        assert.equal(captured[1].text, mute.buildMuteText('unmuted'));
        captured = [];
        await unmute(fakeSock(captured), gid);
        assert.equal(captured[0].text, unmute.buildUnmuteText());
        captured = [];
        await resetlink(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' }, { id: SENDER_JID, admin: null },
            { id: '8801711111111@s.whatsapp.net', admin: null }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, resetlink.buildResetlinkText('notAdmin'));
        captured = [];
        await resetlink(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null }, { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, resetlink.buildResetlinkText('botNotAdmin'));
        captured = [];
        // resetlink botId গণনা sock.user.id-এ ':' (device-অংশ) ধরে নেয় —
        // production-আকারের id ('...:4@s.whatsapp.net') দিলে isBotAdmin
        // সত্যি হয়; plain id-তে সবসময় false হতো (আগের থেকেই থাকা
        // quirk — F7 বদলায়নি, রিপোর্টে নোট করা)
        await resetlink(fakeSock(captured, { userId: '8801869332798:4@s.whatsapp.net' }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, resetlink.buildResetlinkText('success', 'AbCdEfGhIjKlMnOpQrStUv'));
        isAdmin.clearAdminCache();
        captured = [];
        await tag(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: null }, { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, tag.buildTagText('botAdmin'));
        isAdmin.clearAdminCache();
        captured = [];
        await tagnotadmin(fakeSock(captured, { participants: [
            { id: BOT_JID, admin: 'admin' }, { id: SENDER_JID, admin: 'admin' }
        ] }), gid, fakeMsg(gid), '');
        assert.equal(captured[0].text, tagnotadmin.buildTagNotAdminText('noNonAdmins'));
    }
    setFormatter(true);
});

test('handler welcome/goodbye ON+OFF: শুধু গ্রুপ-গেট; join/leave ইভেন্ট ছোঁয়া হয় না', async () => {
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

test('source-confinement: 17 ফাইলে formatter-ওয়্যারিং ঠিক 1 require + kill-switch; Mahiru নেই; কার্ডে kvRow/card() নেই', () => {
    const files = ['tagall.js', 'kick.js', 'promote.js', 'demote.js', 'antilink.js', 'antitag.js', 'groupinfo.js', 'groupmanage.js', 'hidetag.js', 'mute.js', 'unmute.js', 'resetlink.js', 'tag.js', 'tagnotadmin.js', 'staff.js', 'welcome.js', 'goodbye.js'];
    for (const f of files) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.equal(
            (src.match(/require\('\.\.\/lib\/mayaFormatter'\)/g) || []).length,
            1, f + ': formatter require ঠিক 1টি'
        );
        assert.ok(src.includes('function formatterEnabled()'), f + ': kill-switch আছে');
        assert.ok(!/Mahiru|MAHIRU|mahiru/.test(src), f + ': Mahiru-টেক্সট নেই');
    }
    // কার্ড-বিল্ডারগুলো header()+raw-সারি ব্যবহার করে — kvRow/card() নয়
    // (mention/দীর্ঘ মান কাটা/fold হতো — F5b-শিক্ষা)।
    for (const f of ['groupinfo.js', 'staff.js', 'promote.js', 'demote.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.ok(!src.includes('kvRow('), f + ': kvRow নেই');
        assert.ok(!src.includes('.card('), f + ': card() নেই');
        assert.ok(src.includes('.header('), f + ': header() আছে');
    }
    // lib/welcome.js:52 — U3-1-এর ফিক্স অক্ষত (এই ধাপ ছোঁয়নি)
    const welcomeSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'welcome.js'), 'utf8');
    assert.ok(welcomeSrc.includes('🎉 *মায়া ওয়েলকাম সিস্টেম*'), 'lib/welcome.js:52 মায়া-হেডার অক্ষত');
    assert.ok(!/MAHIRU/.test(welcomeSrc), 'lib/welcome.js-এ MAHIRU নেই');
});

// ============================================================
// HF4 (Step 1 §1.4) — `.ginfo` alias + DM guard + bot-admin/
// settings/extra card + owner dedupe + PN/@lid display
// ============================================================

test('HF4/1: `.ginfo` → `.groupinfo` alias (main.js SHORT_CMD_ALIASES)', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(mainSrc.includes("'.ginfo': '.groupinfo'"), 'SHORT_CMD_ALIASES-এ .ginfo আছে');
});

test('HF4/2: DM-এ `.ginfo` → groupMetadata না ডেকে পরিষ্কার নির্দেশনা', async () => {
    let metaCalled = false;
    const captured = [];
    const sock = {
        sendMessage: async (_c, p) => { captured.push(p); return { key: { id: 'x' } }; },
        groupMetadata: async () => { metaCalled = true; throw new Error('must not be called'); }
    };
    await groupinfo(sock, '8801869332798@s.whatsapp.net', fakeMsg('8801869332798@s.whatsapp.net'));
    assert.equal(metaCalled, false, 'DM-এ groupMetadata ডাকা যাবে না');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, groupinfo.buildGroupInfoDmText());
    assert.ok(captured[0].text.includes('শুধু গ্রুপে কাজ করে'), 'DM-নির্দেশনা বাংলায়');
});

test('HF4/3: @lid অ্যাডমিন PN-এ দেখায়; বট অ্যাডমিন না হলে extra ব্লক নেই', async () => {
    groupinfo.setGroupSettingsProviderForTests({
        getAntilink: async () => ({ enabled: true, action: 'delete', type: 'on' }),
        isWelcomeOn: async () => true
    });
    try {
        const gid = nextGroupJid();
        const captured = [];
        const sock = fakeSock(captured, {
            groupId: '120363000001@g.us',
            participants: [
                { id: '123456789@lid', phoneNumber: '8801711111111', admin: 'admin' },
                { id: SENDER_JID, admin: 'admin' },
                { id: BOT_JID, admin: null },
                { id: '8801722222222@s.whatsapp.net', admin: null }
            ],
            meta: {
                announce: true, restrict: true, creation: 1700000000,
                ephemeralDuration: 604800, memberAddMode: 'admin_add', joinApprovalMode: 'on'
            },
            inviteCode: 'AbCdEfGhIjKlMnOpQrStUv'
        });
        await groupinfo(sock, gid, fakeMsg(gid));
        assert.equal(captured.length, 1);
        const cap = captured[0].caption;
        // owner (SENDER_JID) deduped — অ্যাডমিন লিস্টে শুধু @lid অ্যাডমিন
        assert.ok(cap.includes('1. @8801711111111'), 'LID অ্যাডমিনের PN দেখায়: ' + cap);
        assert.ok(!cap.includes('2. @'), 'অ্যাডমিন লিস্টে owner-এর ডুপ্লিকেট নেই');
        assert.ok(cap.includes('❌ না'), 'বট অ্যাডমিন নয়');
        assert.ok(cap.includes('Antilink: ✅ ON'), 'antilink ON');
        assert.ok(cap.includes('Welcome: ✅ ON'), 'welcome ON');
        assert.ok(cap.includes('Mute: 🔇 মিউট'), 'mute ON (announce)');
        assert.ok(!cap.includes('chat.whatsapp.com'), 'বট অ্যাডমিন না হলে invite/extra ব্লক নেই');
        assert.deepEqual(captured[0].mentions, ['123456789@lid', SENDER_JID]);
    } finally {
        groupinfo.setGroupSettingsProviderForTests(null);
    }
});

test('HF4/4: বট অ্যাডমিন হলে extra ব্লক (invite + তৈরি + অদৃশ্য বার্তা)', async () => {
    groupinfo.setGroupSettingsProviderForTests({
        getAntilink: async () => null,
        isWelcomeOn: async () => false
    });
    try {
        const gid = nextGroupJid();
        const captured = [];
        const sock = fakeSock(captured, {
            groupId: '120363000001@g.us',
            participants: [
                { id: BOT_JID, admin: 'admin' },
                { id: SENDER_JID, admin: 'superadmin' },
                { id: '8801711111111@s.whatsapp.net', admin: null }
            ],
            meta: {
                announce: false, restrict: false, creation: 1700000000,
                ephemeralDuration: 3600, memberAddMode: 'all_member_add', joinApprovalMode: 'off'
            },
            inviteCode: 'XyZ123AbCdEfGhIjKlMnOp'
        });
        await groupinfo(sock, gid, fakeMsg(gid));
        const cap = captured[0].caption;
        assert.ok(cap.includes('✅ হ্যাঁ'), 'বট অ্যাডমিন হ্যাঁ');
        assert.ok(cap.includes('https://chat.whatsapp.com/XyZ123AbCdEfGhIjKlMnOp'), 'invite link');
        assert.ok(cap.includes('15/11/2023'), 'তৈরির তারিখ (Asia/Dhaka): ' + cap);
        assert.ok(cap.includes('1 ঘণ্টা'), 'ephemeral 3600s → 1 ঘণ্টা');
        assert.ok(cap.includes('সবাই পরিবর্তন করতে পারে'), 'restrict false');
        assert.ok(cap.includes('মেম্বার যোগ: সবাই'), 'memberAddMode all');
        assert.ok(cap.includes('অনুমোদন লাগবে না'), 'joinApprovalMode off');
        assert.ok(cap.includes('Mute: 🔊 খোলা'), 'announce false → খোলা');
        assert.deepEqual(captured[0].mentions, [BOT_JID, SENDER_JID]);
    } finally {
        groupinfo.setGroupSettingsProviderForTests(null);
    }
});

test('HF4/5: builder — botAdmin/settings/extra সারি দুই ফ্রেমেই; না দিলে আসে না', () => {
    const data = {
        ...GROUPINFO_DATA,
        botAdmin: true,
        settings: { antilink: true, welcome: false, mute: true },
        extra: { restrict: true, ephemeralDuration: 604800, creation: 1700000000, memberAddMode: 'admin_add', joinApprovalMode: 'on', inviteCode: 'AbCdEf' }
    };
    for (const on of [true, false]) {
        setFormatter(on);
        const out = groupinfo.buildGroupInfoText(data);
        assert.ok(out.includes('✅ হ্যাঁ'), 'bot admin row');
        assert.ok(out.includes('Antilink: ✅ ON'));
        assert.ok(out.includes('Welcome: ⚪ OFF'));
        assert.ok(out.includes('Mute: 🔇 মিউট'));
        assert.ok(out.includes('শুধু অ্যাডমিন পরিবর্তন করতে পারে'));
        assert.ok(out.includes('1 দিন'), 'ephemeral 604800s → 1 দিন');
        assert.ok(out.includes('15/11/2023'));
        assert.ok(out.includes('https://chat.whatsapp.com/AbCdEf'));
    }
    // optional field না দিলে পুরনো আউটপুট byte-identical (golden-সুরক্ষা)
    setFormatter(false);
    assert.equal(groupinfo.buildGroupInfoText(GROUPINFO_DATA), GROUPINFO_OFF);
    setFormatter(true);
});

test('HF4/6: owner না থাকলে ভুয়া PN নয় — "অজানা"; ownerPn থাকলে সেটাই', async () => {
    groupinfo.setGroupSettingsProviderForTests({
        getAntilink: async () => null,
        isWelcomeOn: async () => false
    });
    try {
        // (a) কোনো owner/superadmin/ownerPn নেই — chatId থেকে ভুয়া PN নয়
        const gid = nextGroupJid();
        let captured = [];
        await groupinfo(fakeSock(captured, {
            groupId: '120363000001@g.us',
            owner: null,
            participants: [
                { id: BOT_JID, admin: 'admin' },
                { id: '8801711111111@s.whatsapp.net', admin: null }
            ]
        }), gid, fakeMsg(gid));
        assert.ok(captured[0].caption.includes('অজানা'), 'owner অজানা: ' + captured[0].caption);
        assert.ok(!captured[0].caption.includes('120363000001@s.whatsapp.net'), 'ভুয়া owner PN নেই');
        // (b) ownerPn থাকলে সেটাই owner
        captured = [];
        await groupinfo(fakeSock(captured, {
            groupId: '120363000001@g.us',
            owner: null,
            ownerPn: '8801911111111',
            participants: [
                { id: BOT_JID, admin: 'admin' },
                { id: '8801911111111@s.whatsapp.net', admin: null }
            ]
        }), gid, fakeMsg(gid));
        assert.ok(captured[0].caption.includes('@8801911111111'), 'ownerPn থেকে owner');
    } finally {
        groupinfo.setGroupSettingsProviderForTests(null);
    }
});
