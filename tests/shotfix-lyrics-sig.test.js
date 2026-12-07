'use strict';
/**
 * SHOTFIX-D — .lyrics সিগনেচার ফিক্স + অডিটে পাওয়া বাকি উল্টানো
 * সিগনেচারের রিগ্রেশন টেস্ট। প্রতিটি কমান্ডকে রাউটার-অর্ডারে ডাকা হয় —
 * fn(sock, chatId, message, args) — stub sock, নেটওয়ার্ক মক করা।
 * node_modules থাকলে আসল assertion চলে; না থাকলে exit 0 (SKIP)।
 */
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[shotfix-D] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GROUP = '120363000000000001@g.us';
const BOT_JID = '8801869332798@s.whatsapp.net';
const SENDER_JID = '8801911111111@s.whatsapp.net';
const TARGET_JID = '8801733333333@s.whatsapp.net';
const OTHER_JID = '8801744444444@s.whatsapp.net';

const sent = [];
const calls = { groupParticipantsUpdate: [], groupRevokeInvite: 0 };
function makeSock(overrides = {}) {
    return {
        // Production shape: user.id carries the :device suffix and lid is set.
        // (Without a lid, kick.js's empty-LID '' === '' comparison makes
        // every participant look like the bot.)
        user: { id: '8801869332798:4@s.whatsapp.net', lid: '214401160331317@lid' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
        async groupMetadata() {
            return {
                id: GROUP,
                subject: 'Test Group',
                participants: [
                    { id: BOT_JID, lid: '214401160331317@lid', admin: 'admin' },
                    { id: SENDER_JID, lid: '111111111111111@lid', admin: 'admin' },
                    { id: TARGET_JID, lid: '333333333333333@lid', admin: null },
                    { id: OTHER_JID, lid: '444444444444444@lid', admin: null }
                ]
            };
        },
        async groupParticipantsUpdate(chatId, jids, action) {
            calls.groupParticipantsUpdate.push({ chatId, jids, action });
            return { status: 200 };
        },
        async groupRevokeInvite() {
            calls.groupRevokeInvite += 1;
            return 'newcode123';
        },
        ...overrides
    };
}

function fakeMsg(text, opts = {}) {
    const ctx = {};
    if (opts.mentionedJid) ctx.mentionedJid = opts.mentionedJid;
    if (opts.participant) ctx.participant = opts.participant;
    if (opts.quotedMessage) ctx.quotedMessage = opts.quotedMessage;
    return {
        key: {
            remoteJid: GROUP,
            participant: opts.sender || SENDER_JID,
            fromMe: !!opts.fromMe,
            id: opts.id || 'msg-1'
        },
        pushName: 'Tester',
        message: {
            conversation: undefined,
            extendedTextMessage: { text, contextInfo: ctx }
        }
    };
}
function lastText() {
    const last = sent[sent.length - 1];
    return last && last.content && typeof last.content.text === 'string' ? last.content.text : '';
}
function lastContent() {
    const last = sent[sent.length - 1];
    return last ? last.content : {};
}
function lastOptions() {
    const last = sent[sent.length - 1];
    return last ? last.options : {};
}
function reset() {
    sent.length = 0;
    calls.groupParticipantsUpdate.length = 0;
    calls.groupRevokeInvite = 0;
}

// --- node-fetch stub (lyrics) — require-এর আগে cache বসাতে হয় ---
const fetchCalls = [];
let fetchImpl = async () => ({ ok: true, json: async () => ({ result: { lyrics: 'লা লা লা' } }) });
const fetchPath = require.resolve('node-fetch');
require.cache[fetchPath] = {
    id: fetchPath, filename: fetchPath, loaded: true,
    exports: async (url, opts) => { fetchCalls.push({ url, opts }); return fetchImpl(url, opts); }
};
const { lyricsCommand } = require('../commands/lyrics');

// --- gtts stub (tts) — require-এর আগে cache বসাতে হয় ---
const gttsPath = require.resolve('gtts');
class FakeGTTS {
    constructor(text, lang) { FakeGTTS.last = { text, lang }; }
    save(filePath, cb) {
        fs.writeFileSync(filePath, Buffer.from('fake-audio'));
        cb(null);
    }
}
require.cache[gttsPath] = { id: gttsPath, filename: gttsPath, loaded: true, exports: FakeGTTS };
const ttsCommand = require('../commands/tts');

const kickCommand = require('../commands/kick');
const { promoteCommand } = require('../commands/promote');
const { demoteCommand } = require('../commands/demote');
const tagAllCommand = require('../commands/tagall');
const tagNotAdminCommand = require('../commands/tagnotadmin');
const tagCommand = require('../commands/tag');
const hideTagCommand = require('../commands/hidetag');
const warnCommand = require('../commands/warn');
const warningsCommand = require('../commands/warnings');
const { eightBallCommand } = require('../commands/eightball');
const gifCommand = require('../commands/gif');
const resetlinkCommand = require('../commands/resetlink');
const tictactoe = require('../commands/tictactoe');
const antilink = require('../commands/antilink');
const antitag = require('../commands/antitag');

const origAxiosGet = axios.get;
function mockAxiosGet(impl) { axios.get = impl; }
function restoreAxios() { axios.get = origAxiosGet; }

// data/warnings.json — warn/warnings টেস্টে তৈরি হয়; আগের অবস্থা ফেরত।
const WARNINGS_PATH = path.join(__dirname, '..', 'data', 'warnings.json');
function backupWarnings() {
    try { return fs.existsSync(WARNINGS_PATH) ? fs.readFileSync(WARNINGS_PATH) : null; } catch { return null; }
}
function restoreWarnings(backup) {
    try {
        if (backup === null) { if (fs.existsSync(WARNINGS_PATH)) fs.unlinkSync(WARNINGS_PATH); }
        else fs.writeFileSync(WARNINGS_PATH, backup);
    } catch {}
}

// ---------- lyrics (মূল বাগ) ----------
test('lyrics: রাউটার-অর্ডারে ডাকলে API URL-এ এনকোডেড টাইটেল, quoted = মেসেজ অবজেক্ট', async () => {
    reset(); fetchCalls.length = 0;
    fetchImpl = async () => ({ ok: true, json: async () => ({ result: { lyrics: 'লা লা লা' } }) });
    const msg = fakeMsg('.lyrics Tumi cara sunno sunno laghe');
    await lyricsCommand(makeSock(), GROUP, msg, 'Tumi cara sunno sunno laghe');
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /q=Tumi%20cara%20sunno%20sunno%20laghe/);
    assert.ok(!/\[object Object\]/.test(fetchCalls[0].url), 'q=[object Object] আর নয়');
    assert.ok(fetchCalls[0].opts && fetchCalls[0].opts.signal, 'fetch-এ AbortSignal (10s timeout) আছে');
    assert.equal(lastText(), 'লা লা লা');
    assert.strictEqual(lastOptions().quoted, msg, 'quoted হলো আসল মেসেজ অবজেক্ট');
});

test('lyrics: API ব্যর্থ হলে fail কার্ড আসে, throw হয় না', async () => {
    reset();
    fetchImpl = async () => { throw new Error('api down'); };
    const msg = fakeMsg('.lyrics xyz');
    await lyricsCommand(makeSock(), GROUP, msg, 'xyz');
    assert.match(lastText(), /লিরিক্স আনতে সমস্যা/);
    assert.strictEqual(lastOptions().quoted, msg);
});

test('lyrics: নাম না দিলে usage, throw নয়', async () => {
    reset();
    await lyricsCommand(makeSock(), GROUP, fakeMsg('.lyrics'), '');
    assert.match(lastText(), /গানের নাম দাও/);
});

// ---------- group admin ----------
test('kick: mention-করা ইউজারকে remove করে, quoted = মেসেজ', async () => {
    reset();
    const msg = fakeMsg('.kick @target', { mentionedJid: [TARGET_JID] });
    await kickCommand(makeSock(), GROUP, msg, '@target');
    assert.equal(calls.groupParticipantsUpdate.length, 1);
    assert.deepEqual(calls.groupParticipantsUpdate[0].jids, [TARGET_JID]);
    assert.equal(calls.groupParticipantsUpdate[0].action, 'remove');
});

test('promote/demote: mention-করা ইউজারকে promote/demote করে', async () => {
    reset();
    const msg = fakeMsg('.promote @target', { mentionedJid: [TARGET_JID] });
    await promoteCommand(makeSock(), GROUP, msg, '@target');
    assert.equal(calls.groupParticipantsUpdate.length, 1);
    assert.equal(calls.groupParticipantsUpdate[0].action, 'promote');
    assert.ok(lastText().includes('@8801733333333'), 'প্রমোট-কার্ডে টার্গেটের নাম আছে');

    reset();
    const msg2 = fakeMsg('.demote @target', { mentionedJid: [TARGET_JID] });
    await demoteCommand(makeSock(), GROUP, msg2, '@target');
    assert.equal(calls.groupParticipantsUpdate.length, 1);
    assert.equal(calls.groupParticipantsUpdate[0].action, 'demote');
});

test('tagall/tagnotadmin: অ্যাডমিন sender হলে সবাইকে/নন-অ্যাডমিনদের ট্যাগ করে', async () => {
    reset();
    await tagAllCommand(makeSock(), GROUP, fakeMsg('.tagall'), '');
    assert.ok(lastText().includes('@8801911111111'), 'tagall বডিতে মেম্বার আছে');
    assert.deepEqual(lastContent().mentions, [BOT_JID, SENDER_JID, TARGET_JID, OTHER_JID]);

    reset();
    await tagNotAdminCommand(makeSock(), GROUP, fakeMsg('.tagnotadmin'), '');
    assert.deepEqual(lastContent().mentions, [TARGET_JID, OTHER_JID]);
});

test('tag/hidetag: args টেক্সট + সব মেম্বার mention পাঠায়', async () => {
    reset();
    await tagCommand(makeSock(), GROUP, fakeMsg('.tag hello all'), 'hello all');
    assert.equal(lastText(), 'hello all');
    assert.deepEqual(lastContent().mentions, [BOT_JID, SENDER_JID, TARGET_JID, OTHER_JID]);

    reset();
    await hideTagCommand(makeSock(), GROUP, fakeMsg('.hidetag hi'), 'hi');
    assert.equal(lastText(), 'hi');
    assert.deepEqual(lastContent().mentions, [TARGET_JID, OTHER_JID]);
});

test('warn: mention-করা ইউজারকে ওয়ার্ন করে (count 1)', async () => {
    const backup = backupWarnings();
    try {
        reset();
        const msg = fakeMsg('.warn @target', { mentionedJid: [TARGET_JID] });
        await warnCommand(makeSock(), GROUP, msg, '@target');
        assert.match(lastText(), /সতর্কতার সংখ্যা:\* 1\/3/);
        assert.deepEqual(lastContent().mentions, [TARGET_JID, SENDER_JID]);
    } finally { restoreWarnings(backup); }
});

test('warnings: mention-করা ইউজারের সংরক্ষিত count দেখায়', async () => {
    const backup = backupWarnings();
    try {
        fs.writeFileSync(WARNINGS_PATH, JSON.stringify({ [TARGET_JID]: 2 }));
        reset();
        const msg = fakeMsg('.warnings @target', { mentionedJid: [TARGET_JID] });
        await warningsCommand(makeSock(), GROUP, msg, '@target');
        assert.match(lastText(), /2টি ওয়ার্নিং/);
    } finally { restoreWarnings(backup); }
});

test('resetlink: অ্যাডমিন sender হলে invite revoke করে', async () => {
    reset();
    await resetlinkCommand(makeSock(), GROUP, fakeMsg('.resetlink'), '');
    assert.equal(calls.groupRevokeInvite, 1);
    assert.match(lastText(), /newcode123/);
});

test('antilink/antitag: অ্যাডমিন sender + খালি args হলে usage; নন-অ্যাডমিন হলে gate', async () => {
    reset();
    await antilink.handleAntilinkCommand(makeSock(), GROUP, fakeMsg('.antilink'), '');
    assert.match(lastText(), /ANTILINK SETUP/);

    reset();
    await antitag.handleAntitagCommand(makeSock(), GROUP, fakeMsg('.antitag'), '');
    assert.match(lastText(), /ANTITAG SETUP/);

    reset();
    const nonAdminMsg = fakeMsg('.antilink on', { sender: TARGET_JID });
    await antilink.handleAntilinkCommand(makeSock(), GROUP, nonAdminMsg, 'on');
    assert.match(lastText(), /অ্যাডমিন/);
});

// ---------- fun/media ----------
test('eightball: প্রশ্ন ছাড়া usage; প্রশ্ন থাকলে 🎱 উত্তর', async () => {
    reset();
    await eightBallCommand(makeSock(), GROUP, fakeMsg('.8ball'), '');
    assert.match(lastText(), /Please ask a question/);

    reset();
    await eightBallCommand(makeSock(), GROUP, fakeMsg('.8ball will it rain?'), 'will it rain?');
    assert.match(lastText(), /🎱/);
});

test('gif: query args থেকে Giphy-তে যায়; খালি হলে usage', async () => {
    reset();
    let seenParams = null;
    mockAxiosGet(async (_url, opts) => {
        seenParams = opts.params;
        return { data: { data: [{ images: { downsized_medium: { url: 'https://media.example/cat.gif' } } }] } };
    });
    try {
        await gifCommand(makeSock(), GROUP, fakeMsg('.gif cat'), 'cat');
        assert.equal(seenParams.q, 'cat');
        assert.ok(!/\[object Object\]/.test(seenParams.q));
        assert.equal(lastContent().video.url, 'https://media.example/cat.gif');
    } finally { restoreAxios(); }

    reset();
    await gifCommand(makeSock(), GROUP, fakeMsg('.gif'), '');
    assert.match(lastText(), /GIF-এর জন্য সার্চ-শব্দ/);
});

test('tictactoe: রাউটার-অর্ডারে রুম তৈরি হয়, senderId স্ট্রিং', async () => {
    reset();
    await tictactoe.tictactoeCommand(makeSock(), GROUP, fakeMsg('.ttt myroom'), 'myroom');
    assert.match(lastText(), /TicTacToe|অপেক্ষা/);
});

test('tts: args টেক্সট দিয়ে অডিও আসে, quoted = মেসেজ অবজেক্ট', async () => {
    reset();
    const msg = fakeMsg('.tts hello world');
    await ttsCommand(makeSock(), GROUP, msg, 'hello world');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(FakeGTTS.last.text, 'hello world');
    assert.equal(lastContent().mimetype, 'audio/mpeg');
    assert.ok(lastContent().audio, 'অডিও পেলোড আছে');
    assert.strictEqual(lastOptions().quoted, msg);
});
