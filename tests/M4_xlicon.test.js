'use strict';
/**
 * Maya M4 — XLICON batch (plan §3.2) behavioral tests.
 *   ৩০টি নতুন কমান্ড: uptime, pp, channelid, retag, all, group, poll, join,
 *   leave, antigst, resize, write, style, readmore, save, forward, ocr,
 *   shazam, tts2, bible, guessgender, guessflag, agecalculator, couplepp,
 *   husbando, kitsune, neko, logger, autoreact, autorise
 *   + ২টি নতুন lib: mayaFetch, mayaLogger।
 *   স্কিপ (ডিডাপ): groupstatus (gstatus), deltmp (cleartmp), tourl (url)।
 *   স্কিপ (নিরাপত্তা/ডেড): textpro, downloaders+AI, exec/$, xlicon-reply,
 *   niggareply, carbon।
 *
 *   ডিজাইন: fake sock + mock groupMetadata + stubbed globalThis.fetch;
 *   কোনো আসল নেটওয়ার্ক নেই, কোনো আসল চাবি নেই (env চাবি শুধু ডামি মান)।
 *   data-লেখা (userGroupData.json / maya-logger.jsonl) temp-ডিরে যায় —
 *   এই ফাইল শুরুতেই process.chdir(tmp) করে, তারপর কমান্ড require করে।
 *   guessflag-এর ৬০ সেকেন্ড টাইমার unref করা — টেস্ট প্রসেস আটকায় না।
 *   লাইভ WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m4-'));
fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
process.chdir(TMP);

const CMD = path.join(__dirname, '..', 'commands');
const LIB = path.join(__dirname, '..', 'lib');
function req(name) { return require(path.join(CMD, name + '.js')); }
function reqLib(name) { return require(path.join(LIB, name + '.js')); }

const uptimeCmd = req('uptime');
const ppCmd = req('pp');
const channelidCmd = req('channelid');
const retagCmd = req('retag');
const allCmd = req('all');
const groupCmd = req('group');
const pollCmd = req('poll');
const joinCmd = req('join');
const leaveCmd = req('leave');
const antigstCmd = req('antigst');
const resizeCmd = req('resize');
const writeCmd = req('write');
const styleCmd = req('style');
const readmoreCmd = req('readmore');
const saveCmd = req('save');
const forwardCmd = req('forward');
const ocrCmd = req('ocr');
const shazamCmd = req('shazam');
const tts2Cmd = req('tts2');
const bibleCmd = req('bible');
const guessgenderCmd = req('guessgender');
const guessflagCmd = req('guessflag');
const agecalculatorCmd = req('agecalculator');
const coupleppCmd = req('couplepp');
const husbandoCmd = req('husbando');
const kitsuneCmd = req('kitsune');
const nekoCmd = req('neko');
const loggerCmd = req('logger');
const autoreactCmd = req('autoreact');
const autoriseCmd = req('autorise');
const mayaFetch = reqLib('mayaFetch');
const mayaLogger = reqLib('mayaLogger');

const BOT_JID = '8801869332798@s.whatsapp.net';
const ADMIN_JID = '8801111111111@s.whatsapp.net';
const MEMBER_JID = '8801222222222@s.whatsapp.net';
const DM_JID = '8801999999999@s.whatsapp.net';

let gidCounter = 0;
function gid() { gidCounter += 1; return '120363200000' + String(gidCounter).padStart(3, '0') + '@g.us'; }

function defaultParticipants() {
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
        sendMessage: async (jid, content) => { calls.push({ kind: 'send', jid, content }); return { key: { id: 'M4' } }; },
        groupMetadata: async (j) => { calls.push({ kind: 'meta', jid: j }); return { id: j, subject: 'Test Group', desc: 'Test desc', announce: Boolean(opts.announce), participants, owner: ADMIN_JID }; },
        groupSettingUpdate: async (j, setting) => { calls.push({ kind: 'settingUpdate', jid: j, setting }); },
        groupUpdateSubject: async (j, subject) => { calls.push({ kind: 'updateSubject', jid: j, subject }); },
        groupUpdateDescription: async (j, desc) => { calls.push({ kind: 'updateDescription', jid: j, desc }); },
        groupRevokeInvite: async (j) => { calls.push({ kind: 'revokeInvite', jid: j }); return 'NEWCODE123'; },
        groupAcceptInvite: async (code) => { calls.push({ kind: 'acceptInvite', code }); if (opts.acceptInviteThrows) throw new Error('bad invite'); return '120363299999999@g.us'; },
        groupLeave: async (j) => { calls.push({ kind: 'leave', jid: j }); },
        profilePictureUrl: async (jid, type) => { calls.push({ kind: 'pp', jid, type }); if (opts.ppThrows) throw new Error('no pp'); return 'https://example.com/pp.jpg'; },
        newsletterMetadata: async (kind, code) => { calls.push({ kind: 'newsletter', kind2: kind, code }); return { id: '120363123456789@newsletter', name: 'Test Channel', subscribers: 42 }; },
        downloadMediaMessage: async () => (opts.downloadBuffer !== undefined ? opts.downloadBuffer : Buffer.from('fake-media-bytes')),
        relayMessage: async (jid, content, relayOpts) => { calls.push({ kind: 'relay', jid, content, opts: relayOpts }); }
    };
    if (opts.noNewsletter) delete sock.newsletterMetadata;
    if (opts.noRelay) delete sock.relayMessage;
    return sock;
}
function makeMessage({ chatId, sender, text, fromMe = false, mentions = [], quoted = null, quotedParticipant = null }) {
    const isGroup = String(chatId).endsWith('@g.us');
    const msg = { key: { remoteJid: chatId, id: 'MSG1', fromMe }, message: {} };
    if (isGroup) msg.key.participant = sender;
    if (quoted || mentions.length > 0) {
        msg.message.extendedTextMessage = {
            text,
            contextInfo: {
                mentionedJid: mentions,
                quotedMessage: quoted || undefined,
                participant: quotedParticipant || undefined,
                stanzaId: quoted ? 'QUOTED1' : undefined
            }
        };
    } else {
        msg.message.conversation = text;
    }
    return msg;
}
function sends(sock) { return sock.calls.filter((c) => c.kind === 'send'); }
function lastText(sock) {
    const list = sends(sock);
    const last = list[list.length - 1];
    return last ? String(last.content.text || '') : '';
}

// ---- fetch stub helpers (কোনো আসল নেটওয়ার্ক নেই) ----
const realFetch = globalThis.fetch;
function stubFetch(handler) { globalThis.fetch = handler; }
function restoreFetch() { globalThis.fetch = realFetch; }
function jsonResponse(obj) {
    return {
        ok: true, status: 200,
        json: async () => obj,
        text: async () => JSON.stringify(obj),
        arrayBuffer: async () => Uint8Array.from(Buffer.from(JSON.stringify(obj))).buffer
    };
}
function bufferResponse(buf) {
    return {
        ok: true, status: 200,
        json: async () => { throw new Error('not json'); },
        text: async () => buf.toString('utf8'),
        arrayBuffer: async () => Uint8Array.from(buf).buffer
    };
}
function errorResponse(status = 500) {
    return { ok: false, status, json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
}

// ---- env helpers (শুধু ডামি মান; আসল চাবি নয়) ----
const savedEnv = {
    OCR_API_KEY: process.env.OCR_API_KEY,
    ACRCLOUD_ACCESS_KEY: process.env.ACRCLOUD_ACCESS_KEY,
    ACRCLOUD_ACCESS_SECRET: process.env.ACRCLOUD_ACCESS_SECRET,
    ACRCLOUD_HOST: process.env.ACRCLOUD_HOST
};
function restoreEnv() {
    for (const k of Object.keys(savedEnv)) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
}

test('M4 inventory: ৩০টি কমান্ড + ২টি lib ফাইল আছে ও ফাংশন এক্সপোর্ট করে', () => {
    const names = ['uptime', 'pp', 'channelid', 'retag', 'all', 'group', 'poll', 'join', 'leave', 'antigst', 'resize', 'write', 'style', 'readmore', 'save', 'forward', 'ocr', 'shazam', 'tts2', 'bible', 'guessgender', 'guessflag', 'agecalculator', 'couplepp', 'husbando', 'kitsune', 'neko', 'logger', 'autoreact', 'autorise'];
    for (const n of names) {
        assert.ok(fs.existsSync(path.join(CMD, n + '.js')), n + '.js নেই');
        assert.equal(typeof req(n), 'function', n + ' ফাংশন নয়');
    }
    assert.ok(fs.existsSync(path.join(LIB, 'mayaFetch.js')));
    assert.ok(fs.existsSync(path.join(LIB, 'mayaLogger.js')));
});

test('M4 mayaFetch: stubbed fetch দিয়ে json/buffer; non-ok → throw', async () => {
    try {
        stubFetch(async (url) => (String(url).includes('buf') ? bufferResponse(Buffer.from('abc')) : jsonResponse({ hello: 'world' })));
        const j = await mayaFetch.fetchJson('https://example.test/json');
        assert.equal(j.hello, 'world');
        const b = await mayaFetch.fetchBuffer('https://example.test/buf');
        assert.ok(Buffer.isBuffer(b));
        assert.equal(b.toString(), 'abc');
        stubFetch(async () => errorResponse(500));
        await assert.rejects(() => mayaFetch.fetchJson('https://example.test/fail'), /HTTP 500/);
    } finally {
        restoreFetch();
    }
});

test('M4 uptime: কার্ডে আপটাইম + RAM; formatUptime(90061)', async () => {
    assert.equal(uptimeCmd.formatUptime(90061), '1 দিন 1 ঘণ্টা 1 মিনিট 1 সেকেন্ড');
    assert.equal(uptimeCmd.formatUptime(45), '45 সেকেন্ড');
    const s = makeSock();
    const g = gid();
    await uptimeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.uptime' }));
    assert.match(lastText(s), /আপটাইম/);
    assert.match(lastText(s), /RAM:/);
});

test('M4 style: ২০টি টেবিলই ২৬ অক্ষর; convert(3, abc); কমান্ড পাথ', async () => {
    for (let n = 1; n <= 20; n++) {
        const glyphs = [...styleCmd.STYLES[n]];
        assert.equal(glyphs.length, 26, 'style ' + n + ' ২৬ অক্ষর নয়');
    }
    assert.equal(styleCmd.convert('abc', 3), '𝒶𝒷𝒸');
    assert.equal(styleCmd.convert('Maya', 1), 'Mᴀʏᴀ'); // বড় হাতের M অপরিবর্তিত থাকে (শুধু a–z ম্যাপ হয়)
    assert.equal(styleCmd.convert('ab', 99), null);
    const s = makeSock();
    const g = gid();
    await styleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.style 3,hello' }), '3,hello');
    assert.match(lastText(s), /𝒽ℯ𝓁𝓁ℴ/);
    await styleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.style' }), '');
    assert.match(lastText(s), /স্টাইল তালিকা/);
    await styleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.style 99,hi' }), '99,hi');
    assert.match(lastText(s), /1–20/);
});

test('M4 readmore: 4001 LRM; শিরোনাম,গোপন ফরম্যাট; খালি → usage', async () => {
    const built = readmoreCmd.buildReadMore('শিরোনাম', 'গোপন');
    assert.ok(built.includes('শিরোনাম'));
    assert.ok(built.includes('গোপন'));
    assert.equal((built.match(/\u200e/g) || []).length, 4001);
    const s = makeSock();
    const g = gid();
    await readmoreCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.readmore শিরোনাম,গোপন কথা' }), 'শিরোনাম,গোপন কথা');
    assert.match(lastText(s), /শিরোনাম/);
    await readmoreCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.readmore' }), '');
    assert.match(lastText(s), /ব্যবহার/);
});

test('M4 agecalculator: parse (dd/mm, mm/dd, ISO); calculateAge স্থির তারিখে', async () => {
    assert.equal(agecalculatorCmd.parseDate('15/08/2010').toISOString().slice(0, 10), '2010-08-15');
    assert.equal(agecalculatorCmd.parseDate('08/15/2010').toISOString().slice(0, 10), '2010-08-15');
    assert.equal(agecalculatorCmd.parseDate('2010-08-15').toISOString().slice(0, 10), '2010-08-15');
    assert.equal(agecalculatorCmd.parseDate('32/13/2010'), null);
    assert.equal(agecalculatorCmd.parseDate('hello'), null);
    const age = agecalculatorCmd.calculateAge(new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(2026, 10, 30)));
    assert.equal(age.years, 26);
    assert.equal(age.months, 10);
    assert.equal(age.days, 29);
    assert.ok(age.totalDays > 9000);
    const s = makeSock();
    const g = gid();
    await agecalculatorCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.agecalculator 15/08/2010' }), '15/08/2010');
    assert.match(lastText(s), /বছর/);
    await agecalculatorCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.agecalculator 99/99/9999' }), '99/99/9999');
    assert.match(lastText(s), /বোঝা যায়নি/);
});

test('M4 pp: মেনশন → ছবি; প্রোফাইল ছবি না থাকলে সতর্কবার্তা; নিজের ছবি (DM)', async () => {
    const s = makeSock();
    const g = gid();
    await ppCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.pp', mentions: [MEMBER_JID] }), '');
    const img = sends(s).find((c) => c.content.image);
    assert.ok(img, 'ছবি পাঠানো হয়নি');
    assert.equal(img.content.image.url, 'https://example.com/pp.jpg');
    assert.deepEqual(img.content.mentions, [MEMBER_JID]);
    const s2 = makeSock({ ppThrows: true });
    const g2 = gid();
    await ppCmd(s2, g2, makeMessage({ chatId: g2, sender: ADMIN_JID, text: '.pp', mentions: [MEMBER_JID] }), '');
    assert.match(lastText(s2), /পাওয়া যায়নি/);
    const s3 = makeSock();
    await ppCmd(s3, DM_JID, makeMessage({ chatId: DM_JID, sender: DM_JID, text: '.pp' }), '');
    assert.equal(s3.calls.find((c) => c.kind === 'pp').jid, DM_JID);
});

test('M4 channelid: লিংক/কোড পার্স; মেটাডেটা → ID; মেথড না থাকলে বার্তা', async () => {
    assert.equal(channelidCmd.parseChannelCode('https://whatsapp.com/channel/0029VaXXXX'), '0029VaXXXX');
    assert.equal(channelidCmd.parseChannelCode('0029VaXXXXYYYY'), '0029VaXXXXYYYY');
    assert.equal(channelidCmd.parseChannelCode('bad'), null);
    const s = makeSock();
    const g = gid();
    await channelidCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.channelid https://whatsapp.com/channel/0029VaXXXX' }), 'https://whatsapp.com/channel/0029VaXXXX');
    assert.match(lastText(s), /120363123456789@newsletter/);
    const s2 = makeSock({ noNewsletter: true });
    await channelidCmd(s2, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.channelid 0029VaXXXX' }), '0029VaXXXX');
    assert.match(lastText(s2), /পড়া যায় না/);
    await channelidCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.channelid' }), '');
    assert.match(lastText(s), /ব্যবহার/);
});

test('M4 retag: মেনশন ও রিপ্লাই পাথ; DM → groupOnly; টার্গেট না থাকলে usage', async () => {
    const s = makeSock();
    const g = gid();
    await retagCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.retag', mentions: [MEMBER_JID] }));
    const sent = sends(s)[0];
    assert.equal(sent.content.text, '@8801222222222');
    assert.deepEqual(sent.content.mentions, [MEMBER_JID]);
    const s2 = makeSock();
    await retagCmd(s2, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.retag', quoted: { conversation: 'hi' }, quotedParticipant: MEMBER_JID }));
    assert.deepEqual(sends(s2)[0].content.mentions, [MEMBER_JID]);
    const s3 = makeSock();
    await retagCmd(s3, DM_JID, makeMessage({ chatId: DM_JID, sender: DM_JID, text: '.retag' }));
    assert.match(lastText(s3), /শুধু গ্রুপে/);
    const s4 = makeSock();
    await retagCmd(s4, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.retag' }));
    assert.match(lastText(s4), /ব্যবহার/);
});

test('M4 all: অ্যাডমিন → সবাইকে মেনশন + groupMentions; সদস্য → senderAdmin; DM → groupOnly', async () => {
    const s = makeSock();
    const g = gid();
    await allCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.all জরুরি ঘোষণা' }), 'জরুরি ঘোষণা');
    const sent = sends(s)[0];
    assert.match(sent.content.text, /জরুরি ঘোষণা/);
    assert.equal(sent.content.mentions.length, 3);
    assert.ok(Array.isArray(sent.content.groupMentions));
    assert.equal(sent.content.groupMentions[0].groupJid, g);
    const s2 = makeSock();
    const g2 = gid();
    await allCmd(s2, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.all hi' }), 'hi');
    assert.match(lastText(s2), /শুধু গ্রুপ অ্যাডমিনরা/);
    const s3 = makeSock();
    await allCmd(s3, DM_JID, makeMessage({ chatId: DM_JID, sender: DM_JID, text: '.all hi' }), 'hi');
    assert.match(lastText(s3), /শুধু গ্রুপে/);
});

test('M4 group: তথ্য; name/desc/mute/unmute/reset; সদস্যের মিউটেশন ব্লক', async () => {
    const s = makeSock();
    const g = gid();
    await groupCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.group' }), '');
    assert.match(lastText(s), /গ্রুপ তথ্য/);
    assert.match(lastText(s), /Test Group/);
    await groupCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.group name নতুন নাম' }), 'name নতুন নাম');
    assert.equal(s.calls.find((c) => c.kind === 'updateSubject').subject, 'নতুন নাম');
    await groupCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.group desc নতুন বিবরণ' }), 'desc নতুন বিবরণ');
    assert.equal(s.calls.find((c) => c.kind === 'updateDescription').desc, 'নতুন বিবরণ');
    await groupCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.group mute' }), 'mute');
    assert.equal(s.calls.find((c) => c.kind === 'settingUpdate').setting, 'announcement');
    await groupCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.group unmute' }), 'unmute');
    assert.equal(s.calls.filter((c) => c.kind === 'settingUpdate')[1].setting, 'not_announcement');
    await groupCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.group reset' }), 'reset');
    assert.ok(s.calls.find((c) => c.kind === 'revokeInvite'));
    assert.match(lastText(s), /NEWCODE123/);
    const s2 = makeSock();
    const g2 = gid();
    await groupCmd(s2, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.group mute' }), 'mute');
    assert.match(lastText(s2), /শুধু গ্রুপ অ্যাডমিনরা/);
});

test('M4 poll: বৈধ পোল; কম অপশন → usage; ১৪ অপশন → ১২-তে ছাঁটা', async () => {
    const s = makeSock();
    const g = gid();
    await pollCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.poll প্রশ্ন;ক;খ;গ' }), 'প্রশ্ন;ক;খ;গ');
    const sent = sends(s)[0];
    assert.equal(sent.content.poll.name, 'প্রশ্ন');
    assert.deepEqual(sent.content.poll.values, ['ক', 'খ', 'গ']);
    assert.equal(sent.content.poll.selectableCount, 1);
    await pollCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.poll প্রশ্ন;ক' }), 'প্রশ্ন;ক');
    assert.match(lastText(s), /ব্যবহার/);
    const many = ['প্রশ্ন'].concat(Array.from({ length: 14 }, (_, i) => 'অপশন' + (i + 1))).join(';');
    await pollCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.poll ' + many }), many);
    const polls = sends(s).filter((c) => c.content.poll);
    assert.equal(polls[polls.length - 1].content.poll.values.length, 12);
});

test('M4 join: ওনার → acceptInvite; সদস্য → deny; ভুল লিংক → usage; ব্যর্থ → ত্রুটি বার্তা', async () => {
    assert.equal(joinCmd.parseInviteCode('https://chat.whatsapp.com/AbCdEfGhIjKlMnOp'), 'AbCdEfGhIjKlMnOp');
    assert.equal(joinCmd.parseInviteCode('AbCdEfGhIjKlMnOp'), 'AbCdEfGhIjKlMnOp');
    assert.equal(joinCmd.parseInviteCode('bad!'), null);
    const s = makeSock();
    const g = gid();
    await joinCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.join https://chat.whatsapp.com/AbCdEfGhIjKlMnOp', fromMe: true }), 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp');
    assert.equal(s.calls.find((c) => c.kind === 'acceptInvite').code, 'AbCdEfGhIjKlMnOp');
    assert.match(lastText(s), /জয়েন করা হয়েছে/);
    const s2 = makeSock();
    await joinCmd(s2, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.join https://chat.whatsapp.com/AbCdEfGhIjKlMnOp' }), 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp');
    assert.match(lastText(s2), /অ্যাক্সেস ডিনাইড/);
    const s3 = makeSock({ acceptInviteThrows: true });
    await joinCmd(s3, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.join https://chat.whatsapp.com/AbCdEfGhIjKlMnOp', fromMe: true }), 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp');
    assert.match(lastText(s3), /জয়েন করা যায়নি/);
});

test('M4 leave: confirm ছাড়া usage; confirm → groupLeave; DM → groupOnly', async () => {
    const s = makeSock();
    const g = gid();
    await leaveCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.leave' }), '');
    assert.match(lastText(s), /confirm/);
    assert.equal(s.calls.find((c) => c.kind === 'leave'), undefined);
    leaveCmd._delayMs = 10;
    try {
        await leaveCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.leave confirm' }), 'confirm');
    } finally {
        leaveCmd._delayMs = 1000;
    }
    assert.ok(s.calls.find((c) => c.kind === 'leave' && c.jid === g));
    const s2 = makeSock();
    await leaveCmd(s2, DM_JID, makeMessage({ chatId: DM_JID, sender: DM_JID, text: '.leave confirm' }), 'confirm');
    assert.match(lastText(s2), /শুধু গ্রুপে/);
});

test('M4 antigst: on/off/status চক্র; ডিফল্ট off; সদস্য ব্লক', async () => {
    const s = makeSock();
    const g = gid();
    assert.equal(antigstCmd.getMode(g), 'off');
    await antigstCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antigst on' }), 'on');
    assert.equal(antigstCmd.getMode(g), 'on');
    assert.equal(antigstCmd.isEnabled(g), true);
    await antigstCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antigst on' }), 'on');
    assert.match(lastText(s), /ইতিমধ্যে ON/);
    await antigstCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antigst off' }), 'off');
    assert.equal(antigstCmd.getMode(g), 'off');
    await antigstCmd(s, g, makeMessage({ chatId: g, sender: ADMIN_JID, text: '.antigst' }), '');
    assert.match(lastText(s), /বর্তমান মোড: OFF/);
    const s2 = makeSock();
    const g2 = gid();
    await antigstCmd(s2, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.antigst on' }), 'on');
    assert.match(lastText(s2), /শুধু গ্রুপ অ্যাডমিনরা/);
});

test('M4 guessflag: শুরু → সঠিক উত্তর → ভুল উত্তর → hint → সময় শেষ', async () => {
    assert.ok(guessflagCmd.COUNTRIES.length >= 24);
    const s = makeSock();
    const g = gid();
    await guessflagCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessflag' }), '');
    assert.match(lastText(s), /পতাকা/);
    const game = guessflagCmd._games.get(g);
    assert.ok(game, 'খেলা শুরু হয়নি');
    assert.ok(guessflagCmd._isCorrect(game.country, game.country.nameEn));
    assert.ok(guessflagCmd._isCorrect(game.country, game.country.code));
    assert.equal(guessflagCmd._isCorrect(game.country, 'Xyzabc'), false);
    await guessflagCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessflag Xyzabc' }), 'Xyzabc');
    assert.match(lastText(s), /ভুল উত্তর/);
    await guessflagCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessflag hint' }), 'hint');
    assert.match(lastText(s), /ইঙ্গিত/);
    await guessflagCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessflag ' + game.country.nameEn }), game.country.nameEn);
    assert.match(lastText(s), /সঠিক/);
    assert.equal(guessflagCmd._games.has(g), false);
    const g2 = gid();
    await guessflagCmd(s, g2, makeMessage({ chatId: g2, sender: MEMBER_JID, text: '.guessflag' }), '');
    assert.equal(guessflagCmd._expireGame(s, g2), true);
    assert.equal(guessflagCmd._games.has(g2), false);
    assert.match(lastText(s), /সময় শেষ/);
});

test('M4 save: ওনার-গেট; রিপ্লাই না থাকলে usage; ছবি → ওনারের চ্যাটে; অ-মিডিয়া → সতর্কবার্তা', async () => {
    const s = makeSock();
    const g = gid();
    await saveCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.save' }));
    assert.match(lastText(s), /অ্যাক্সেস ডিনাইড/);
    await saveCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.save', fromMe: true }));
    assert.match(lastText(s), /রিপ্লাই দিয়ে/);
    const s2 = makeSock({ downloadBuffer: Buffer.from('img-bytes') });
    await saveCmd(s2, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.save', fromMe: true, quoted: { imageMessage: { mimetype: 'image/jpeg' } }, quotedParticipant: MEMBER_JID }));
    const img = sends(s2).find((c) => c.content.image);
    assert.ok(img, 'ছবি পাঠানো হয়নি');
    assert.equal(img.jid, BOT_JID);
    assert.equal(img.content.image.toString(), 'img-bytes');
    assert.match(lastText(s2), /সংরক্ষণ করা হয়েছে/);
    await saveCmd(s2, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.save', fromMe: true, quoted: { conversation: 'শুধু লেখা' }, quotedParticipant: MEMBER_JID }));
    assert.match(lastText(s2), /মিডিয়া পাওয়া যায়নি/);
});

test('M4 forward: ওনার-গেট; রিপ্লাই না থাকলে usage; অন্য চ্যাটে relay; একই চ্যাটে relay', async () => {
    const s = makeSock();
    const g = gid();
    await forwardCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.forward', quoted: { conversation: 'hi' } }));
    assert.match(lastText(s), /অ্যাক্সেস ডিনাইড/);
    await forwardCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.forward', fromMe: true }));
    assert.match(lastText(s), /রিপ্লাই দিয়ে/);
    await forwardCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.forward 8801711111111', fromMe: true, quoted: { conversation: 'hello world' } }), '8801711111111');
    const relay = s.calls.find((c) => c.kind === 'relay');
    assert.ok(relay);
    assert.equal(relay.jid, '8801711111111@s.whatsapp.net');
    assert.deepEqual(relay.content, { conversation: 'hello world' });
    assert.equal(relay.opts.messageId, 'QUOTED1');
    await forwardCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.forward', fromMe: true, quoted: { conversation: 'again' } }), '');
    assert.equal(s.calls.filter((c) => c.kind === 'relay')[1].jid, g);
});

test('M4 resize: parseSize/isValidSize; রিপ্লাই না থাকলে usage; ভুল সাইজ → সতর্কবার্তা; sharp-শাখা', async () => {
    assert.deepEqual(resizeCmd.parseSize('800x600'), { width: 800, height: 600 });
    assert.deepEqual(resizeCmd.parseSize('500'), { width: 500, height: 500 });
    assert.equal(resizeCmd.parseSize('abc'), null);
    assert.equal(resizeCmd.isValidSize({ width: 800, height: 600 }), true);
    assert.equal(resizeCmd.isValidSize({ width: 5, height: 600 }), false);
    assert.equal(resizeCmd.isValidSize({ width: 5000, height: 600 }), false);
    const s = makeSock();
    const g = gid();
    await resizeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.resize 100x100' }), '100x100');
    assert.match(lastText(s), /রিপ্লাই দিয়ে/);
    await resizeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.resize abc', quoted: { imageMessage: {} } }), 'abc');
    assert.match(lastText(s), /সাইজ ঠিক নয়/);
    let sharpAvailable = false;
    try { require.resolve('sharp'); sharpAvailable = true; } catch {}
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const s2 = makeSock({ downloadBuffer: png1x1 });
    await resizeCmd(s2, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.resize 100x100', quoted: { imageMessage: { mimetype: 'image/png' } } }), '100x100');
    if (sharpAvailable) {
        const img = sends(s2).find((c) => c.content.image);
        assert.ok(img, 'sharp থাকলে রিসাইজ করা ছবি পাঠাবে');
        assert.ok(Buffer.isBuffer(img.content.image));
        assert.match(img.content.caption, /100x100/);
    } else {
        assert.match(lastText(s2), /sharp লাইব্রেরি/);
    }
});

test('M4 write: CRC32 ভেক্টর; docx ZIP গঠন; PDF হেডার; txt/docx পাঠানো; ভুল ফরম্যাট → usage', async () => {
    assert.equal(writeCmd.crc32(Buffer.from('123456789')), 0xCBF43926);
    const docx = writeCmd.buildDocx('হ্যালো মায়া\nদ্বিতীয় লাইন');
    assert.equal(docx.subarray(0, 2).toString('latin1'), 'PK');
    assert.ok(docx.includes(Buffer.from('word/document.xml')));
    assert.ok(docx.includes(Buffer.from('হ্যালো মায়া', 'utf8')));
    const pdf = writeCmd.buildPdf('Hello Maya');
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(pdf.includes(Buffer.from('Hello Maya')));
    const s = makeSock();
    const g = gid();
    await writeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.write txt হ্যালো' }), 'txt হ্যালো');
    const doc = sends(s).find((c) => c.content.document);
    assert.ok(doc, 'ডকুমেন্ট পাঠানো হয়নি');
    assert.match(doc.content.fileName, /\.txt$/);
    assert.equal(doc.content.document.toString('utf8'), 'হ্যালো');
    await writeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.write docx হ্যালো' }), 'docx হ্যালো');
    const docxSent = sends(s).filter((c) => c.content.document)[1];
    assert.match(docxSent.content.fileName, /\.docx$/);
    assert.equal(docxSent.content.document.subarray(0, 2).toString('latin1'), 'PK');
    await writeCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.write xyz হ্যালো' }), 'xyz হ্যালো');
    assert.match(lastText(s), /ব্যবহার/);
});

test('M4 ocr: চাবি না থাকলে পরিষ্কার বার্তা; চাবি + stub → পাঠ্য; রিপ্লাই না থাকলে usage', async () => {
    try {
        delete process.env.OCR_API_KEY;
        const s = makeSock();
        const g = gid();
        await ocrCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.ocr', quoted: { imageMessage: {} } }), '');
        assert.match(lastText(s), /OCR_API_KEY/);
        process.env.OCR_API_KEY = 'dummy-test-key';
        stubFetch(async (url, opts) => {
            assert.ok(String(url).includes('api.ocr.space'));
            assert.ok(opts.body.length > 0);
            return jsonResponse({ ParsedResults: [{ ParsedText: 'Hello OCR' }], OCRExitCode: 1 });
        });
        await ocrCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.ocr', quoted: { imageMessage: {} } }), '');
        assert.match(lastText(s), /Hello OCR/);
        await ocrCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.ocr' }), '');
        assert.match(lastText(s), /রিপ্লাই দিয়ে/);
    } finally {
        restoreFetch();
        restoreEnv();
    }
});

test('M4 shazam: HMAC-SHA1 স্বাক্ষর-গঠন; চাবি না থাকলে বার্তা; চাবি + stub → গানের তথ্য', async () => {
    const expected = crypto.createHmac('sha1', 'test-secret').update('POST\n/v1/identify\ntest-key\naudio\n1\n1234567890').digest('base64');
    assert.equal(shazamCmd.computeSignature('test-secret', 'POST', '/v1/identify', 'test-key', 'audio', '1', '1234567890'), expected);
    try {
        delete process.env.ACRCLOUD_ACCESS_KEY;
        delete process.env.ACRCLOUD_ACCESS_SECRET;
        const s = makeSock();
        const g = gid();
        await shazamCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.shazam', quoted: { audioMessage: { mimetype: 'audio/mpeg' } } }));
        assert.match(lastText(s), /ACRCLOUD_ACCESS_KEY/);
        process.env.ACRCLOUD_ACCESS_KEY = 'dummy-key';
        process.env.ACRCLOUD_ACCESS_SECRET = 'dummy-secret';
        process.env.ACRCLOUD_HOST = 'example.acrcloud.test';
        stubFetch(async (url) => {
            assert.ok(String(url).startsWith('https://example.acrcloud.test/v1/identify'));
            return jsonResponse({ status: { code: 0 }, metadata: { music: [{ title: 'Test Song', artists: [{ name: 'Singer' }], album: { name: 'Album' }, release_date: '2020-01-01', score: 95 }] } });
        });
        await shazamCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.shazam', quoted: { audioMessage: { mimetype: 'audio/mpeg' } } }));
        assert.match(lastText(s), /Test Song/);
        assert.match(lastText(s), /Singer/);
        await shazamCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.shazam' }));
        assert.match(lastText(s), /রিপ্লাই দিয়ে/);
    } finally {
        restoreFetch();
        restoreEnv();
    }
});

test('M4 tts2: chunkText ২০০ অক্ষর সীমা; stub → অডিও পাঠানো; ভাষা পার্স; খালি → usage', async () => {
    const longText = 'শব্দ '.repeat(120).trim();
    const chunks = tts2Cmd.chunkText(longText);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok([...c].length <= 200, 'খণ্ড ২০০ অক্ষরের বেশি');
    assert.ok(tts2Cmd.LANGS.includes('bn'));
    try {
        let calls = 0;
        const urls = [];
        stubFetch(async (url) => {
            calls += 1;
            urls.push(String(url));
            return bufferResponse(Buffer.from('fake-mp3'));
        });
        const s = makeSock();
        const g = gid();
        await tts2Cmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.tts2 bn ' + longText }), 'bn ' + longText);
        assert.ok(calls > 1, 'লম্বা টেক্সটে একাধিক ফেচ হবে');
        assert.ok(urls[0].includes('tl=bn'));
        assert.ok(urls[0].includes('translate_tts'));
        const audio = sends(s).find((c) => c.content.audio);
        assert.ok(audio, 'অডিও পাঠানো হয়নি');
        assert.equal(audio.content.ptt, true);
        await tts2Cmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.tts2' }), '');
        assert.match(lastText(s), /ব্যবহার/);
    } finally {
        restoreFetch();
    }
});

test('M4 bible: stub → পদ; API ব্যর্থ → সতর্কবার্তা; খালি → usage', async () => {
    try {
        stubFetch(async (url) => {
            assert.ok(String(url).includes('bible-api.com'));
            assert.ok(String(url).includes('John%203%3A16'));
            return jsonResponse({ reference: 'John 3:16', text: 'For God so loved the world...', translation_name: 'King James Version' });
        });
        const s = makeSock();
        const g = gid();
        await bibleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.bible John 3:16' }), 'John 3:16');
        assert.match(lastText(s), /John 3:16/);
        assert.match(lastText(s), /For God so loved/);
        stubFetch(async () => { throw new Error('net down'); });
        await bibleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.bible John 3:16' }), 'John 3:16');
        assert.match(lastText(s), /পাওয়া যায়নি/);
        await bibleCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.bible' }), '');
        assert.match(lastText(s), /ব্যবহার/);
    } finally {
        restoreFetch();
    }
});

test('M4 guessgender: stub পুরুষ/অজানা; খালি → usage', async () => {
    try {
        stubFetch(async (url) => {
            assert.ok(String(url).includes('api.genderize.io'));
            return jsonResponse({ name: 'Monir', gender: 'male', probability: 0.97, count: 1234 });
        });
        const s = makeSock();
        const g = gid();
        await guessgenderCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessgender Monir' }), 'Monir');
        assert.match(lastText(s), /ছেলে/);
        assert.match(lastText(s), /97%/);
        stubFetch(async () => jsonResponse({ name: 'Xyzq', gender: null, probability: 0, count: 0 }));
        await guessgenderCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessgender Xyzq' }), 'Xyzq');
        assert.match(lastText(s), /অনুমান করা যায়নি/);
        await guessgenderCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.guessgender' }), '');
        assert.match(lastText(s), /ব্যবহার/);
    } finally {
        restoreFetch();
    }
});

test('M4 couplepp: stub → দুটি ছবি; তালিকা ব্যর্থ → ত্রুটি বার্তা', async () => {
    try {
        stubFetch(async (url) => {
            if (String(url).includes('ppcouple.json')) return jsonResponse([{ cowo: 'https://example.test/boy.jpg', cewe: 'https://example.test/girl.jpg' }]);
            return bufferResponse(Buffer.from('img'));
        });
        const s = makeSock();
        const g = gid();
        await coupleppCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.couplepp' }));
        const imgs = sends(s).filter((c) => c.content.image);
        assert.equal(imgs.length, 2);
        assert.match(imgs[0].content.caption, /ছেলে/);
        assert.match(imgs[1].content.caption, /মেয়ে/);
        stubFetch(async () => { throw new Error('net down'); });
        await coupleppCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.couplepp' }));
        assert.match(lastText(s), /আনা যায়নি/);
    } finally {
        restoreFetch();
    }
});

test('M4 husbando/kitsune/neko: stub → ছবি URL; ব্যর্থ → ত্রুটি বার্তা', async () => {
    try {
        const cases = [
            [husbandoCmd, 'husbando', /হাসব্যান্ডো/],
            [kitsuneCmd, 'kitsune', /কিটসুনে/],
            [nekoCmd, 'neko', /নেকো/]
        ];
        for (const [cmd, type, captionRe] of cases) {
            stubFetch(async (url) => {
                assert.ok(String(url).includes('nekos.best/api/v2/' + type));
                return jsonResponse({ results: [{ url: 'https://example.test/' + type + '.jpg' }] });
            });
            const s = makeSock();
            const g = gid();
            await cmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.' + type }));
            const img = sends(s).find((c) => c.content.image);
            assert.ok(img, type + ' ছবি পাঠানো হয়নি');
            assert.equal(img.content.image.url, 'https://example.test/' + type + '.jpg');
            assert.match(img.content.caption, captionRe);
            stubFetch(async () => { throw new Error('net down'); });
            await cmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.' + type }));
            assert.match(lastText(s), /আনা যায়নি/);
        }
    } finally {
        restoreFetch();
    }
});

test('M4 logger: ওনার-গেট; on/off/status; logMessage + getRecent', async () => {
    const s = makeSock();
    const g = gid();
    await loggerCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.logger on' }));
    assert.match(lastText(s), /অ্যাক্সেস ডিনাইড/);
    await loggerCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.logger on', fromMe: true }));
    assert.match(lastText(s), /চালু হয়েছে/);
    assert.equal(mayaLogger.isEnabled(), true);
    assert.equal(mayaLogger.logMessage({ from: '8801222222222@s.whatsapp.net', type: 'conversation', text: 'hello logger' }), true);
    const recent = mayaLogger.getRecent(5);
    assert.ok(recent.length >= 1);
    assert.equal(recent[recent.length - 1].text, 'hello logger');
    await loggerCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.logger recent 5', fromMe: true }), 'recent 5');
    assert.match(lastText(s), /সাম্প্রতিক লগ/);
    await loggerCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.logger off', fromMe: true }), 'off');
    assert.equal(mayaLogger.isEnabled(), false);
    assert.equal(mayaLogger.logMessage({ from: 'x', type: 'conversation', text: 'nope' }), false);
    await loggerCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.logger status', fromMe: true }), 'status');
    assert.match(lastText(s), /বন্ধ/);
});

test('M4 autoreact: on/off/status; shouldReactToOwnerMessage শুধু ওনার + চালু থাকলে', async () => {
    const s = makeSock();
    const g = gid();
    await autoreactCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.autoreact on' }));
    assert.match(lastText(s), /অ্যাক্সেস ডিনাইড/);
    const ownerMsg = makeMessage({ chatId: g, sender: BOT_JID, text: 'hi', fromMe: true });
    const memberMsg = makeMessage({ chatId: g, sender: MEMBER_JID, text: 'hi' });
    autoreactCmd.setEnabled(false);
    assert.equal(autoreactCmd.shouldReactToOwnerMessage(ownerMsg), false);
    await autoreactCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.autoreact on', fromMe: true }), 'on');
    assert.match(lastText(s), /চালু হয়েছে/);
    assert.equal(autoreactCmd.isEnabled(), true);
    assert.equal(autoreactCmd.shouldReactToOwnerMessage(ownerMsg), true);
    assert.equal(autoreactCmd.shouldReactToOwnerMessage(memberMsg), false);
    await autoreactCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.autoreact status', fromMe: true }), 'status');
    assert.match(lastText(s), /চালু/);
    assert.match(lastText(s), /.areact থেকে আলাদা/);
    await autoreactCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.autoreact off', fromMe: true }), 'off');
    assert.equal(autoreactCmd.isEnabled(), false);
});

test('M4 autorise: matchRise; on/off; handleRiseMessage দুই ধাপে রিপ্লাই', async () => {
    assert.equal(autoriseCmd.matchRise('arise now'), true);
    assert.equal(autoriseCmd.matchRise('Rise up'), true);
    assert.equal(autoriseCmd.matchRise('  arise'), true);
    assert.equal(autoriseCmd.matchRise('hello'), false);
    assert.equal(autoriseCmd.matchRise('praise'), false);
    assert.equal(autoriseCmd.matchRise(''), false);
    const s = makeSock();
    const g = gid();
    await autoriseCmd(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: '.autorise on' }));
    assert.match(lastText(s), /অ্যাক্সেস ডিনাইড/);
    await autoriseCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.autorise on', fromMe: true }), 'on');
    assert.equal(autoriseCmd.isEnabled(), true);
    autoriseCmd._editDelayMs = 10;
    try {
        const handled = await autoriseCmd.handleRiseMessage(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: 'arise now' }));
        assert.equal(handled, true);
        const list = sends(s);
        assert.ok(list.length >= 2, 'দুই ধাপে রিপ্লাই হবে');
        assert.match(String(list[list.length - 2].content.text), /জেগে উঠেছি/);
        assert.match(String(list[list.length - 1].content.text), /সক্রিয় আছে/);
        assert.ok(list[list.length - 1].content.edit, 'দ্বিতীয় মেসেজটি এডিট হবে');
        const notHandled = await autoriseCmd.handleRiseMessage(s, g, makeMessage({ chatId: g, sender: MEMBER_JID, text: 'hello' }));
        assert.equal(notHandled, false);
    } finally {
        autoriseCmd._editDelayMs = 1000;
    }
    await autoriseCmd(s, g, makeMessage({ chatId: g, sender: BOT_JID, text: '.autorise off', fromMe: true }), 'off');
    assert.equal(autoriseCmd.isEnabled(), false);
});

test('M4 cleanup: guessflag-এর বাকি খেলা মুছে ফেলো (টাইমার লিক নয়)', () => {
    for (const chatId of [...guessflagCmd._games.keys()]) guessflagCmd._clearGame(chatId);
    assert.equal(guessflagCmd._games.size, 0);
});
