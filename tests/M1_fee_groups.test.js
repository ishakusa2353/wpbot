'use strict';
/**
 * Maya M1 — FEE Groups + Settings batch (plan §3.3 M1) behavioral tests.
 *   ২৫টি নতুন কমান্ড: add, afk, approve-all, close, open, demoteall,
 *   promoteall, disappearing, foreigners, gctools, gpp, groupmeta, gstatus,
 *   listonline, pin, pinm, reject-all, remove, requests, resetwarn,
 *   setwarncount, warncount, retrieve, tagadmins, antistatusmention.
 *   স্কিপ (ডিডাপ/নিরাপত্তা): revoke (লাইভ .resetlink-র ডুপ্লিকেট),
 *   xkill (ম্যাস-কিক + অপমানজনক রিনেম — ধ্বংসাত্মক), gctools→ginfo
 *   (লাইভ .groupinfo-র ডুপ্লিকেট)।
 *
 *   ডিজাইন: fake sock + mock groupMetadata; কোনো নেটওয়ার্ক নেই।
 *   data-লেখা (warnings.json / userGroupData.json) temp-ডিরে যায় —
 *   এই ফাইল শুরুতেই process.chdir(tmp) করে, তারপর কমান্ড require করে
 *   (lib/index ও warn-স্টোরের DATA পাথ process.cwd()-ভিত্তিক)।
 *   লাইভ WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m1-'));
fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
process.chdir(TMP);

const CMD = path.join(__dirname, '..', 'commands');
function req(name) { return require(path.join(CMD, name + '.js')); }
const addCmd = req('add');
const afkCmd = req('afk');
const approveAllCmd = req('approve-all');
const rejectAllCmd = req('reject-all');
const requestsCmd = req('requests');
const closeCmd = req('close');
const openCmd = req('open');
const demoteallCmd = req('demoteall');
const promoteallCmd = req('promoteall');
const disappearingCmd = req('disappearing');
const foreignersCmd = req('foreigners');
const gctoolsCmd = req('gctools');
const gppCmd = req('gpp');
const groupmetaCmd = req('groupmeta');
const gstatusCmd = req('gstatus');
const listonlineCmd = req('listonline');
const pinCmd = req('pin');
const pinmCmd = req('pinm');
const removeCmd = req('remove');
const resetwarnCmd = req('resetwarn');
const setwarncountCmd = req('setwarncount');
const warncountCmd = req('warncount');
const retrieveCmd = req('retrieve');
const tagadminsCmd = req('tagadmins');
const antistatusmentionCmd = req('antistatusmention');

listonlineCmd.waitMs = 10;

const BOT_JID = '8801869332798@s.whatsapp.net';
const ADMIN_JID = '8801111111111@s.whatsapp.net';
const ADMIN2_JID = '8801333333333@s.whatsapp.net';
const MEMBER_JID = '8801222222222@s.whatsapp.net';
const FOREIGN_JID = '919999999999@s.whatsapp.net';

let gidCounter = 0;
function gid() { gidCounter += 1; return '120363200000' + String(gidCounter).padStart(3, '0') + '@g.us'; }

function defaultParticipants() {
    return [
        { id: ADMIN_JID, admin: 'admin' },
        { id: ADMIN2_JID, admin: 'admin' },
        { id: BOT_JID, admin: 'admin' },
        { id: MEMBER_JID },
        { id: FOREIGN_JID }
    ];
}
function noBotAdminParticipants() {
    return [
        { id: ADMIN_JID, admin: 'admin' },
        { id: BOT_JID },
        { id: MEMBER_JID }
    ];
}
function memberSenderParticipants() {
    return [
        { id: ADMIN_JID, admin: 'admin' },
        { id: BOT_JID, admin: 'admin' },
        { id: MEMBER_JID }
    ];
}

function makeSock(opts = {}) {
    const calls = [];
    const participants = opts.participants || defaultParticipants();
    const sock = {
        user: { id: '8801869332798:1@s.whatsapp.net', lid: '214401160331317@lid' },
        calls,
        sendMessage: async (jid, content) => { calls.push({ kind: 'send', jid, content }); return { key: { id: 'M1' } }; },
        groupMetadata: async (j) => { calls.push({ kind: 'meta', jid: j }); return { id: j, subject: 'Test Group', participants, owner: ADMIN_JID }; },
        groupParticipantsUpdate: async (j, users, action) => { calls.push({ kind: 'participantsUpdate', jid: j, users, action }); return []; },
        groupSettingUpdate: async (j, setting) => { calls.push({ kind: 'settingUpdate', jid: j, setting }); },
        groupUpdateSubject: async (j, subject) => { calls.push({ kind: 'updateSubject', jid: j, subject }); },
        groupUpdateDescription: async (j, desc) => { calls.push({ kind: 'updateDescription', jid: j, desc }); },
        groupToggleEphemeral: async (j, seconds) => { calls.push({ kind: 'toggleEphemeral', jid: j, seconds }); },
        groupRequestParticipantsList: async () => opts.requests || [],
        groupRequestParticipantsUpdate: async (j, users, action) => { calls.push({ kind: 'requestUpdate', jid: j, users, action }); },
        groupInviteCode: async () => 'INVITE123',
        groupCreate: async (name, users) => { calls.push({ kind: 'groupCreate', name, users }); return { id: '120363999999999@g.us' }; },
        groupGetInviteInfo: async () => { if (opts.inviteInfo === false) throw new Error('bad link'); return { id: '120363888888888@g.us' }; },
        onWhatsApp: async (j) => (opts.onWhatsApp ? opts.onWhatsApp(j) : [{ jid: j, exists: true }]),
        presenceSubscribe: async (j) => { calls.push({ kind: 'presenceSubscribe', jid: j }); },
        updateProfilePicture: async (j, buf) => { calls.push({ kind: 'updateProfilePicture', jid: j, bytes: buf && buf.length }); },
        downloadMediaMessage: async () => (opts.downloadBuffer || Buffer.from('fake-media-bytes'))
    };
    if (opts.aiGroupAddBot) sock.aiGroupAddBot = opts.aiGroupAddBot;
    return sock;
}
function makeMessage({ chatId, sender, text, fromMe = false, mentions = [], quoted = null }) {
    const isGroup = String(chatId).endsWith('@g.us');
    const msg = {
        key: { remoteJid: chatId, id: 'MSG1', fromMe },
        message: {}
    };
    if (isGroup) msg.key.participant = sender;
    if (quoted) {
        msg.message.extendedTextMessage = {
            text,
            contextInfo: {
                mentionedJid: mentions,
                quotedMessage: quoted.quotedMessage,
                participant: quoted.participant,
                stanzaId: quoted.stanzaId || 'QID1'
            }
        };
    } else if (mentions.length > 0) {
        msg.message.extendedTextMessage = { text, contextInfo: { mentionedJid: mentions } };
    } else {
        msg.message.conversation = text;
    }
    return msg;
}
function allText(sock) {
    return sock.calls.filter((c) => c.kind === 'send').map((c) => String((c.content && c.content.text) || '')).join('\n');
}
function lastText(sock) {
    const sends = sock.calls.filter((c) => c.kind === 'send');
    const last = sends[sends.length - 1];
    return last ? String((last.content && last.content.text) || '') : '';
}
function seedWarnings(obj) {
    fs.writeFileSync(path.join(TMP, 'data', 'warnings.json'), JSON.stringify(obj), 'utf8');
}

// ---------------------------------------------------------------- add
test('M1 add: গ্রুপ-ছাড়া → groupOnly; নন-অ্যাডমিন → senderAdmin; নম্বর ছাড়া → usage', async () => {
    const dmSock = makeSock();
    const dmId = '8801222222222@s.whatsapp.net';
    await addCmd(dmSock, dmId, makeMessage({ chatId: dmId, sender: MEMBER_JID, text: '.add 01812345678' }));
    assert.match(lastText(dmSock), /শুধু গ্রুপে/);

    const g1 = gid();
    const s1 = makeSock({ participants: memberSenderParticipants() });
    await addCmd(s1, g1, makeMessage({ chatId: g1, sender: MEMBER_JID, text: '.add 01812345678' }));
    assert.match(lastText(s1), /অ্যাডমিন/);

    const g2 = gid();
    const s2 = makeSock();
    await addCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.add' }));
    assert.match(lastText(s2), /ব্যবহার: \.add/);
});

test('M1 add: WhatsApp-এ নেই এমন নম্বর জানায়; বৈধ নম্বর add করে', async () => {
    const g = gid();
    const s = makeSock({ onWhatsApp: async (j) => [{ jid: j, exists: !j.startsWith('8801000000000') }] });
    await addCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.add 8801000000000, 8801555555555' }), '8801000000000, 8801555555555');
    assert.match(allText(s), /পাওয়া যায়নি/);
    const upd = s.calls.find((c) => c.kind === 'participantsUpdate');
    assert.ok(upd, 'groupParticipantsUpdate ডাকা হয়নি');
    assert.equal(upd.action, 'add');
    assert.deepEqual(upd.users, ['8801555555555@s.whatsapp.net']);
});

// ---------------------------------------------------------------- afk
test('M1 afk: সেট → isAfk true; আবার .afk → সরানো', async () => {
    afkCmd.resetAfkForTests();
    const g = gid();
    const s = makeSock();
    const sender = '8801444444444@s.whatsapp.net';
    await afkCmd(s, g, makeMessage({ chatId: g, sender, text: '.afk ঘুমাচ্ছি' }), 'ঘুমাচ্ছি');
    assert.equal(afkCmd.isAfk('8801444444444'), true);
    assert.match(lastText(s), /AFK/);
    await afkCmd(s, g, makeMessage({ chatId: g, sender, text: '.afk' }), '');
    assert.equal(afkCmd.isAfk('8801444444444'), false);
    assert.match(lastText(s), /সরানো হয়েছে/);
});

// ------------------------------------------------- approve-all / reject-all / requests
test('M1 approve-all: খালি → কোনো পেন্ডিং নেই; ২টি → ২ approve', async () => {
    const g = gid();
    const s0 = makeSock({ requests: [] });
    await approveAllCmd(s0, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.approve-all' }));
    assert.match(lastText(s0), /কোনো পেন্ডিং/);

    const g2 = gid();
    const s = makeSock({ requests: [{ jid: '8801555555555@s.whatsapp.net' }, { jid: '8801666666666@s.whatsapp.net' }] });
    await approveAllCmd(s, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.approve-all' }));
    assert.equal(s.calls.filter((c) => c.kind === 'requestUpdate' && c.action === 'approve').length, 2);
    assert.match(lastText(s), /অনুমোদন করা হয়েছে/);
});

test('M1 reject-all + requests: reject ১টি; তালিকায় ২ জন', async () => {
    const g = gid();
    const s = makeSock({ requests: [{ jid: '8801555555555@s.whatsapp.net' }] });
    await rejectAllCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.reject-all' }));
    assert.equal(s.calls.filter((c) => c.kind === 'requestUpdate' && c.action === 'reject').length, 1);

    const g2 = gid();
    const s2 = makeSock({ requests: [{ jid: '8801555555555@s.whatsapp.net' }, { jid: '8801666666666@s.whatsapp.net' }] });
    await requestsCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.requests' }));
    assert.match(lastText(s2), /8801555555555/);
    assert.match(lastText(s2), /8801666666666/);
    assert.match(lastText(s2), /approve-all/);
});

// ---------------------------------------------------------------- close / open
test('M1 close/open: তাৎক্ষণিক announcement/not_announcement; delay-পার্সার', async () => {
    assert.equal(closeCmd.parseDelayMs('10m'), 600000);
    assert.equal(closeCmd.parseDelayMs('1h'), 3600000);
    assert.equal(closeCmd.parseDelayMs('30s'), 30000);
    assert.equal(closeCmd.parseDelayMs('bogus'), null);
    assert.equal(closeCmd.parseDelayMs('25h'), null);

    const g = gid();
    const s = makeSock();
    await closeCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.close' }), '');
    assert.ok(s.calls.some((c) => c.kind === 'settingUpdate' && c.setting === 'announcement'));
    assert.match(lastText(s), /বন্ধ করা হয়েছে/);

    const g2 = gid();
    const s2 = makeSock();
    await openCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.open' }), '');
    assert.ok(s2.calls.some((c) => c.kind === 'settingUpdate' && c.setting === 'not_announcement'));
    assert.match(lastText(s2), /খোলা হয়েছে/);

    const g3 = gid();
    const s3 = makeSock();
    await closeCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.close 2h' }), '2h');
    assert.match(lastText(s3), /পর বন্ধ হবে/);
    assert.equal(closeCmd.clearScheduledClose(g3), true);
});

// ------------------------------------------------------- demoteall / promoteall
test('M1 demoteall: শুধু admin (বট বাদে) ডিমোট; promoteall: শুধু নন-অ্যাডমিন প্রমোট', async () => {
    const g = gid();
    const s = makeSock();
    await demoteallCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.demoteall' }));
    const d = s.calls.find((c) => c.kind === 'participantsUpdate');
    assert.ok(d && d.action === 'demote');
    assert.deepEqual(d.users.sort(), [ADMIN_JID, ADMIN2_JID].sort());

    const g2 = gid();
    const s2 = makeSock();
    await promoteallCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.promoteall' }));
    const p = s2.calls.find((c) => c.kind === 'participantsUpdate');
    assert.ok(p && p.action === 'promote');
    assert.deepEqual(p.users.sort(), [MEMBER_JID, FOREIGN_JID].sort());
});

// ------------------------------------------------------------- disappearing
test('M1 disappearing: আর্গ ছাড়া usage; 7d → 604800; ভুল আর্গ → usage', async () => {
    const g = gid();
    const s = makeSock();
    await disappearingCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.disappearing' }), '');
    assert.match(lastText(s), /24h/);

    const g2 = gid();
    const s2 = makeSock();
    await disappearingCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.disappearing 7d' }), '7d');
    const t = s2.calls.find((c) => c.kind === 'toggleEphemeral');
    assert.ok(t && t.seconds === 604800);
    assert.match(lastText(s2), /৭ দিন/);

    const g3 = gid();
    const s3 = makeSock();
    await disappearingCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.disappearing bogus' }), 'bogus');
    assert.match(lastText(s3), /24h/);
});

// --------------------------------------------------------------- foreigners
test('M1 foreigners: বিদেশি তালিকা; -x সরায় (অ্যাডমিন বাদ)', async () => {
    const g = gid();
    const s = makeSock();
    await foreignersCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.foreigners' }), '');
    assert.match(lastText(s), /919999999999/);
    assert.doesNotMatch(lastText(s), /8801222222222/);

    const g2 = gid();
    const s2 = makeSock();
    await foreignersCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.foreigners -x' }), '-x');
    const upd = s2.calls.find((c) => c.kind === 'participantsUpdate' && c.action === 'remove');
    assert.ok(upd);
    assert.deepEqual(upd.users, [FOREIGN_JID]);
});

// ----------------------------------------------------------------- gctools
test('M1 gctools: আর্গ ছাড়া হেল্প; ngc নন-ওনার → owner গেট; ngc ওনার → groupCreate', async () => {
    const g = gid();
    const s = makeSock();
    await gctoolsCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.gctools' }), '');
    assert.match(lastText(s), /ngc/);

    const g2 = gid();
    const s2 = makeSock();
    await gctoolsCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.gctools ngc Test' }), 'ngc Test');
    assert.match(lastText(s2), /ওনার/);

    const g3 = gid();
    const s3 = makeSock();
    await gctoolsCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.gctools ngc MyGroup', fromMe: true }), 'ngc MyGroup');
    const created = s3.calls.find((c) => c.kind === 'groupCreate');
    assert.ok(created && created.name === 'MyGroup');
    assert.match(lastText(s3), /বানানো হয়েছে/);
});

test('M1 gctools: wabot ফিচার না থাকলে সৎ বার্তা; disappearing ডেলিগেট', async () => {
    const g = gid();
    const s = makeSock();
    await gctoolsCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.gctools wabot', fromMe: true }), 'wabot');
    assert.match(lastText(s), /নেই/);

    const g2 = gid();
    const s2 = makeSock();
    await gctoolsCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.gctools disappearing 24h' }), 'disappearing 24h');
    const t = s2.calls.find((c) => c.kind === 'toggleEphemeral');
    assert.ok(t && t.seconds === 86400);
});

// --------------------------------------------------------------------- gpp
test('M1 gpp: ছবি ছাড়া usage; রিপ্লাই-ছবি → updateProfilePicture', async () => {
    const g = gid();
    const s = makeSock();
    await gppCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.gpp' }));
    assert.match(lastText(s), /ব্যবহার/);

    const g2 = gid();
    const s2 = makeSock();
    const quoted = { quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } }, participant: MEMBER_JID, stanzaId: 'Q2' };
    await gppCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.gpp', quoted }));
    assert.ok(s2.calls.some((c) => c.kind === 'updateProfilePicture'));
    assert.match(lastText(s2), /প্রোফাইল ছবি/);
});

// ---------------------------------------------------------------- groupmeta
test('M1 groupmeta: setgroupname/desc/restrict; ভুল সাব-কমান্ড → usage', async () => {
    const g = gid();
    const s = makeSock();
    await groupmetaCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.groupmeta setgroupname নতুন নাম' }), 'setgroupname নতুন নাম');
    assert.ok(s.calls.some((c) => c.kind === 'updateSubject' && c.subject === 'নতুন নাম'));

    const g2 = gid();
    const s2 = makeSock();
    await groupmetaCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.groupmeta setgroupdesc নতুন বর্ণনা' }), 'setgroupdesc নতুন বর্ণনা');
    assert.ok(s2.calls.some((c) => c.kind === 'updateDescription'));

    const g3 = gid();
    const s3 = makeSock();
    await groupmetaCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.groupmeta setgrouprestrict on' }), 'setgrouprestrict on');
    assert.ok(s3.calls.some((c) => c.kind === 'settingUpdate' && c.setting === 'locked'));

    const g4 = gid();
    const s4 = makeSock();
    await groupmetaCmd(s4, g4, makeMessage({ chatId: g4, sender: ADMIN_JID, text: '.groupmeta bogus' }), 'bogus');
    assert.match(lastText(s4), /ব্যবহার/);
});

// ----------------------------------------------------------------- gstatus
test('M1 gstatus: গ্রুপে টেক্সট → isGroupStatus; কনটেন্ট ছাড়া usage', async () => {
    const g = gid();
    const s = makeSock();
    await gstatusCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.gstatus আজকের আপডেট!' }), 'আজকের আপডেট!');
    const posted = s.calls.find((c) => c.kind === 'send' && c.content && c.content.contextInfo && c.content.contextInfo.isGroupStatus);
    assert.ok(posted, 'isGroupStatus পোস্ট পাওয়া যায়নি');
    assert.equal(posted.content.text, 'আজকের আপডেট!');

    const g2 = gid();
    const s2 = makeSock();
    await gstatusCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.gstatus' }), '');
    assert.match(lastText(s2), /রিপ্লাই দাও/);
});

test('M1 gstatus: DM-এ JID-আর্গ → সেই গ্রুপে পোস্ট; ভুল লিংক → এরর', async () => {
    const dm = '8801869332798@s.whatsapp.net';
    const s = makeSock();
    await gstatusCmd(s, dm, makeMessage({ chatId: dm, sender: '8801869332798@s.whatsapp.net', text: '.gstatus 120363888888888@g.us হ্যালো', fromMe: true }), '120363888888888@g.us হ্যালো');
    const posted = s.calls.find((c) => c.kind === 'send' && c.jid === '120363888888888@g.us');
    assert.ok(posted);

    const s2 = makeSock({ inviteInfo: false });
    await gstatusCmd(s2, dm, makeMessage({ chatId: dm, sender: '8801869332798@s.whatsapp.net', text: '.gstatus https://chat.whatsapp.com/BADCODE হ্যালো', fromMe: true }), 'https://chat.whatsapp.com/BADCODE হ্যালো');
    assert.match(lastText(s2), /ভুল বা মেয়াদোত্তীর্ণ/);
});

// -------------------------------------------------------------- listonline
test('M1 listonline: গ্রুপ-ছাড়া → groupOnly; ফিড না থাকলে সৎ বার্তা', async () => {
    const dm = '8801222222222@s.whatsapp.net';
    const s0 = makeSock();
    await listonlineCmd(s0, dm, makeMessage({ chatId: dm, sender: MEMBER_JID, text: '.listonline' }));
    assert.match(lastText(s0), /শুধু গ্রুপে/);

    const g = gid();
    const s = makeSock();
    await listonlineCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.listonline' }));
    assert.match(lastText(s), /তথ্য এখন পাওয়া যাচ্ছে না/);
    assert.ok(s.calls.some((c) => c.kind === 'presenceSubscribe'));
});

// ------------------------------------------------------------------ pin/pinm
test('M1 pin: রিপ্লাই ছাড়া usage; রিপ্লাই → pin type 1; unpin → type 0', async () => {
    const g = gid();
    const s = makeSock();
    await pinCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.pin' }), '');
    assert.match(lastText(s), /রিপ্লাই দিয়ে/);

    const g2 = gid();
    const s2 = makeSock();
    const quoted = { quotedMessage: { conversation: 'hello' }, participant: MEMBER_JID, stanzaId: 'Q3' };
    await pinCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.pin', quoted }), '');
    const pinned = s2.calls.find((c) => c.kind === 'send' && c.content && c.content.pin);
    assert.ok(pinned && pinned.content.type === 1 && pinned.content.time === 86400);

    const g3 = gid();
    const s3 = makeSock();
    await pinCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.pin unpin', quoted }), 'unpin');
    const unpinned = s3.calls.find((c) => c.kind === 'send' && c.content && c.content.pin);
    assert.ok(unpinned && unpinned.content.type === 0);
});

test('M1 pinm: duration-পার্সার; রিপ্লাই+7d → 604800; আর্গ ছাড়া পিকার', async () => {
    assert.equal(pinmCmd.parseDuration('24h'), 86400);
    assert.equal(pinmCmd.parseDuration('7d'), 604800);
    assert.equal(pinmCmd.parseDuration('30d'), 2592000);
    assert.equal(pinmCmd.parseDuration('bogus'), null);
    assert.equal(pinmCmd.parseDuration('31d'), null);

    const g = gid();
    const s = makeSock();
    const quoted = { quotedMessage: { conversation: 'hello' }, participant: MEMBER_JID, stanzaId: 'Q4' };
    await pinmCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.pinm 7d', quoted }), '7d');
    const pinned = s.calls.find((c) => c.kind === 'send' && c.content && c.content.pin);
    assert.ok(pinned && pinned.content.type === 1 && pinned.content.time === 604800);

    const g2 = gid();
    const s2 = makeSock();
    await pinmCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.pinm', quoted }), '');
    assert.match(lastText(s2), /24h/);
});

// ------------------------------------------------------------------ remove
test('M1 remove: টার্গেট ছাড়া usage; বট সুরক্ষিত; মেনশন → remove', async () => {
    const g = gid();
    const s = makeSock();
    await removeCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.remove' }), '');
    assert.match(lastText(s), /মেনশন করো/);

    const g2 = gid();
    const s2 = makeSock();
    await removeCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.remove @bot', mentions: [BOT_JID] }), '');
    assert.match(lastText(s2), /সরানো যাবে না/);
    assert.equal(s2.calls.filter((c) => c.kind === 'participantsUpdate').length, 0);

    const g3 = gid();
    const s3 = makeSock();
    await removeCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.remove @x', mentions: [MEMBER_JID] }), '');
    const upd = s3.calls.find((c) => c.kind === 'participantsUpdate');
    assert.ok(upd && upd.action === 'remove' && upd.users[0] === MEMBER_JID);
});

// ------------------------------------------- resetwarn / setwarncount / warncount
test('M1 resetwarn: সিড করা ওয়ার্ন মুছে ফেলে; টার্গেট ছাড়া usage', async () => {
    const g = gid();
    seedWarnings({ [g]: { [MEMBER_JID]: 2 } });
    const s = makeSock();
    await resetwarnCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.resetwarn @x', mentions: [MEMBER_JID] }), '');
    const after = resetwarnCmd.readWarnings();
    assert.equal((after[g] && after[g][MEMBER_JID]) || 0, 0);
    assert.match(lastText(s), /মুছে ফেলা হয়েছে/);

    const g2 = gid();
    const s2 = makeSock();
    await resetwarnCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.resetwarn' }), '');
    assert.match(lastText(s2), /মেনশন করো/);
});

test('M1 setwarncount: আর্গ ছাড়া বর্তমান (৩); ৫ সেট হয়; ৯৯ রেঞ্জ-এরর', async () => {
    const g = gid();
    const s = makeSock();
    await setwarncountCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.setwarncount' }), '');
    assert.match(lastText(s), /বর্তমান ওয়ার্ন-লিমিট: 3/);

    const s2 = makeSock();
    await setwarncountCmd(s2, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.setwarncount 5' }), '5');
    assert.equal(setwarncountCmd.getWarnLimit(g), 5);
    assert.match(lastText(s2), /ওয়ার্ন-লিমিট 5 করা হয়েছে/);

    const s3 = makeSock();
    await setwarncountCmd(s3, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.setwarncount 99' }), '99');
    assert.match(lastText(s3), /১ থেকে ১০/);
    assert.equal(setwarncountCmd.getWarnLimit(g), 5);
});

test('M1 warncount: সিড করা ২/৩ দেখায়; টার্গেট ছাড়া usage', async () => {
    const g = gid();
    seedWarnings({ [g]: { [MEMBER_JID]: 2 } });
    const s = makeSock();
    await warncountCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.warncount @x', mentions: [MEMBER_JID] }), '');
    assert.match(lastText(s), /2\/3/);

    const g2 = gid();
    const s2 = makeSock();
    await warncountCmd(s2, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.warncount' }), '');
    assert.match(lastText(s2), /মেনশন করো/);
});

// --------------------------------------------------------------- retrieve
test('M1 retrieve: রিপ্লাই ছাড়া usage; নন-view-once → নয়; view-once ছবি ফেরত আসে', async () => {
    const g = gid();
    const s = makeSock();
    await retrieveCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.retrieve' }));
    assert.match(lastText(s), /view-once মেসেজে রিপ্লাই/);

    const g2 = gid();
    const s2 = makeSock();
    const qPlain = { quotedMessage: { conversation: 'hello' }, participant: MEMBER_JID, stanzaId: 'Q5' };
    await retrieveCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.retrieve', quoted: qPlain }));
    assert.match(lastText(s2), /view-once মেসেজ নয়/);

    const g3 = gid();
    const s3 = makeSock();
    const qVo = { quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } } }, participant: MEMBER_JID, stanzaId: 'Q6' };
    await retrieveCmd(s3, g3, makeMessage({ chatId: g3, sender: ADMIN_JID, text: '.retrieve', quoted: qVo }));
    const sent = s3.calls.find((c) => c.kind === 'send' && c.content && c.content.image);
    assert.ok(sent, 'উদ্ধার করা ছবি একই চ্যাটে পাঠানো হয়নি');
    assert.match(String(sent.content.caption || ''), /view-once/);
});

// -------------------------------------------------------------- tagadmins
test('M1 tagadmins: অ্যাডমিনদের মেনশন করে; গ্রুপ-ছাড়া → groupOnly', async () => {
    const g = gid();
    const s = makeSock();
    await tagadminsCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.tagadmins সাহায্য দরকার' }), 'সাহায্য দরকার');
    const sent = s.calls.find((c) => c.kind === 'send');
    assert.ok(sent);
    assert.match(String(sent.content.text || ''), /8801111111111/);
    assert.match(String(sent.content.text || ''), /সাহায্য দরকার/);
    assert.ok(Array.isArray(sent.content.mentions) && sent.content.mentions.includes(ADMIN_JID));

    const dm = '8801222222222@s.whatsapp.net';
    const s2 = makeSock();
    await tagadminsCmd(s2, dm, makeMessage({ chatId: dm, sender: MEMBER_JID, text: '.tagadmins' }));
    assert.match(lastText(s2), /শুধু গ্রুপে/);
});

// ------------------------------------------------------- antistatusmention
test('M1 antistatusmention: আর্গ ছাড়া স্ট্যাটাস; warn সেট হয়; ভুল মোড → usage', async () => {
    const g = gid();
    const s = makeSock();
    await antistatusmentionCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antistatusmention' }), '');
    assert.match(lastText(s), /বর্তমান মোড: OFF/);

    const s2 = makeSock();
    await antistatusmentionCmd(s2, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antistatusmention warn' }), 'warn');
    assert.equal(antistatusmentionCmd.getMode(g), 'warn');
    assert.match(lastText(s2), /WARN করা হয়েছে/);

    const s3 = makeSock();
    await antistatusmentionCmd(s3, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antistatusmention maybe' }), 'maybe');
    assert.match(lastText(s3), /বর্তমান মোড: WARN/);
});

// ------------------------------------------------- gates: bot-not-admin + non-admin
test('M1 gates: বট অ্যাডমিন না হলে botAdmin; নন-অ্যাডমিন প্রেরক হলে senderAdmin', async () => {
    const g = gid();
    const s = makeSock({ participants: noBotAdminParticipants() });
    await closeCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.close' }), '');
    assert.match(lastText(s), /বটকে আগে গ্রুপের অ্যাডমিন/);

    const g2 = gid();
    const s2 = makeSock({ participants: memberSenderParticipants() });
    await closeCmd(s2, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.close' }), '');
    assert.match(lastText(s2), /শুধু গ্রুপ অ্যাডমিনরা/);
});
