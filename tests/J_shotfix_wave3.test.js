// ─────────────────────────────────────────────────────────────────────────────
// J-import (Shotfix) — Wave 3 tests: sticker packs (lib + 3 commands),
// antidemote/antipromote/antimedia/antisticker, greact.
// এই ফাইলে process.chdir(tmp) করা হয় — lib/index-এর userGroupData.json
// যাতে tmp-তে যায়, লাইভ data/ ছোঁয়া না হয়। ffmpeg রূপান্তর-টেস্ট শুধু
// ffmpeg থাকলে চলে (না থাকলে skip)।
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { test } = require('node:test');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'j-wave3-'));
process.chdir(TMP);
process.env.MAYA_STICKERPACK_DIR = path.join(TMP, 'stickerpacks');

const spk = require('../lib/mayaStickerPack');
const addspk = require('../commands/addspk');
const delspk = require('../commands/delspk');
const spkCmd = require('../commands/spk');
const antidemote = require('../commands/antidemote');
const antipromote = require('../commands/antipromote');
const antimedia = require('../commands/antimedia');
const antisticker = require('../commands/antisticker');
const greact = require('../commands/greact');

const BOT = '8801869332798@s.whatsapp.net';
const ADMIN = '8801911111111@s.whatsapp.net';
const USER = '8801922222222@s.whatsapp.net';
const GROUP = '120363999@g.us';
const BASE = process.env.MAYA_STICKERPACK_DIR;

function makeSock(overrides = {}) {
    const sent = [];
    const sock = {
        user: { id: '8801869332798:12@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return { key: { id: 'mock-' + sent.length } };
        },
        groupMetadata: async () => ({
            subject: 'Test Group',
            participants: [
                { id: BOT, admin: 'admin' },
                { id: ADMIN, admin: 'admin' },
                { id: USER, admin: null }
            ]
        }),
        groupParticipantsUpdate: async () => {},
        ...overrides
    };
    sock._sent = sent;
    sock.lastText = () => {
        const m = sent[sent.length - 1];
        return m ? (m.content.text || m.content.caption || '') : '';
    };
    return sock;
}
function makeMessage({ text = '', fromMe = false, participant = USER, remoteJid = GROUP, quoted } = {}) {
    const msg = { key: { remoteJid, fromMe, id: 'msg1' } };
    if (participant) msg.key.participant = participant;
    const inner = { conversation: text };
    if (quoted) {
        inner.extendedTextMessage = { text, contextInfo: { quotedMessage: quoted, stanzaId: 'q1', participant } };
    }
    msg.message = inner;
    return msg;
}
// ন্যূনতম বৈধ WebP: RIFF....WEBP হেডার (isWebp শুধু ম্যাজিক দেখে)।
function fakeWebp(n) {
    const b = Buffer.alloc(20, 0);
    b.write('RIFF', 0);
    b.writeUInt32LE(12, 4);
    b.write('WEBP', 8);
    b.write('VP8 ', 12);
    b[19] = n;
    return b;
}
const OWNER = '8801900000000@s.whatsapp.net';

// --- lib/mayaStickerPack ---------------------------------------------------
test('J/W3 spk-lib: validatePackName', () => {
    assert.deepEqual(spk.validatePackName('fun'), { ok: true, name: 'fun' });
    assert.deepEqual(spk.validatePackName('FUN-Pack_1'), { ok: true, name: 'fun-pack_1' });
    assert.equal(spk.validatePackName('').ok, false);
    assert.equal(spk.validatePackName('a b').ok, false);
    assert.equal(spk.validatePackName('x'.repeat(21)).ok, false);
    assert.equal(spk.validatePackName('প্যাক').ok, false);
});

test('J/W3 spk-lib: add/list/find/remove round-trip', () => {
    const dir = path.join(TMP, 'packs-a');
    assert.equal(spk.addSticker(dir, OWNER, 'fun', fakeWebp(1)).ok, true);
    assert.equal(spk.addSticker(dir, OWNER, 'fun', fakeWebp(2)).index, 2);
    assert.deepEqual(spk.listPacks(dir, OWNER), [{ name: 'fun', count: 2, createdAt: spk.listPacks(dir, OWNER)[0].createdAt, updatedAt: spk.listPacks(dir, OWNER)[0].updatedAt }].map((p) => ({ ...p })));
    const found = spk.findPack(dir, OWNER, 'fun');
    assert.ok(found && found.mine);
    assert.ok(spk.getStickerBuffer(dir, found.pack, 1).equals(fakeWebp(1)));
    assert.ok(spk.getStickerBuffer(dir, found.pack, 2).equals(fakeWebp(2)));
    const rm = spk.removeSticker(dir, OWNER, 'fun', 1);
    assert.equal(rm.ok, true);
    assert.equal(rm.total, 1);
    assert.ok(spk.getStickerBuffer(dir, spk.findPack(dir, OWNER, 'fun').pack, 1).equals(fakeWebp(2)));
    const all = spk.removeSticker(dir, OWNER, 'fun', 'all');
    assert.equal(all.packDeleted, true);
    assert.equal(spk.findPack(dir, OWNER, 'fun'), null);
});

test('J/W3 spk-lib: caps + guards', () => {
    const dir = path.join(TMP, 'packs-b');
    assert.equal(spk.addSticker(dir, OWNER, 'x', Buffer.from('not webp')).error, 'not-webp');
    assert.equal(spk.addSticker(dir, OWNER, 'x', Buffer.alloc(spk.MAX_STICKER_BYTES + 1)).error, 'too-big');
    for (let i = 1; i <= spk.MAX_PACKS_PER_USER; i++) {
        assert.equal(spk.addSticker(dir, OWNER, 'p' + i, fakeWebp(i)).ok, true);
    }
    assert.equal(spk.addSticker(dir, OWNER, 'p6', fakeWebp(1)).error, 'pack-limit');
    const dir2 = path.join(TMP, 'packs-c');
    for (let i = 1; i <= spk.MAX_STICKERS_PER_PACK; i++) {
        assert.equal(spk.addSticker(dir2, OWNER, 'big', fakeWebp(i)).ok, true);
    }
    assert.equal(spk.addSticker(dir2, OWNER, 'big', fakeWebp(99)).error, 'sticker-limit');
    assert.equal(spk.removeSticker(dir2, OWNER, 'big', 99).error, 'bad-index');
    assert.equal(spk.removeSticker(dir2, OWNER, 'nope', 1).error, 'no-pack');
});

test('J/W3 spk-lib: ffmpeg converts a 1x1 PNG to WebP', async (t) => {
    let hasFfmpeg = false;
    try { execSync('which ffmpeg', { stdio: 'ignore' }); hasFfmpeg = true; } catch {}
    if (!hasFfmpeg) { t.skip('ffmpeg নেই'); return; }
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEklEQVR4nGP8y4AdsOAQH6QSANErARssm0F5AAAAAElFTkSuQmCC', 'base64');
    const out = await spk.convertToStickerBuffer(png, { animated: false });
    assert.ok(spk.isWebp(out), 'আউটপুট WebP হওয়া উচিত');
    assert.ok(out.length > 12);
});

// --- addspk / delspk / spk commands ---------------------------------------
test('J/W3 spk-cmd: add → list → send → del flow', async () => {
    const sock = makeSock({
        downloadMediaMessage: async () => fakeWebp(7)
    });
    const qmsg = makeMessage({ text: '.addspk fun', quoted: { stickerMessage: { mimetype: 'image/webp' } } });
    await addspk(sock, GROUP, qmsg, 'fun');
    assert.match(sock.lastText(), /প্যাকে স্টিকার যোগ হয়েছে \(1\/10\)/);
    const sock2 = makeSock();
    await spkCmd(sock2, GROUP, makeMessage({ text: '.spk' }), '');
    assert.match(sock2.lastText(), /`fun` — 1টি স্টিকার/);
    const sock3 = makeSock();
    await spkCmd(sock3, GROUP, makeMessage({ text: '.spk fun' }), 'fun');
    const stickers = sock3._sent.filter((s) => s.content.sticker);
    assert.equal(stickers.length, 1);
    assert.ok(stickers[0].content.sticker.equals(fakeWebp(7)));
    const sock4 = makeSock();
    await delspk(sock4, GROUP, makeMessage({ text: '.delspk fun 1' }), 'fun 1');
    assert.match(sock4.lastText(), /বাদ দেওয়া হয়েছে/);
    const sock5 = makeSock();
    await spkCmd(sock5, GROUP, makeMessage({ text: '.spk fun' }), 'fun');
    assert.match(sock5.lastText(), /খালি/);
});

test('J/W3 spk-cmd: no media → usage; bad name → error; unknown pack → info', async () => {
    const sock = makeSock();
    await addspk(sock, GROUP, makeMessage({ text: '.addspk fun' }), 'fun');
    assert.match(sock.lastText(), /রিপ্লাই দিয়ে/);
    const sock2 = makeSock();
    await addspk(sock2, GROUP, makeMessage({ text: '.addspk bad!' }), 'bad!');
    assert.match(sock2.lastText(), /নাম ঠিক নয়/);
    const sock3 = makeSock();
    await spkCmd(sock3, GROUP, makeMessage({ text: '.spk nope' }), 'nope');
    assert.match(sock3.lastText(), /কোনো প্যাক নেই/);
});

test('J/W3 spk-cmd: non-owner cannot delete another user\'s pack', async () => {
    const dir = BASE;
    assert.equal(spk.addSticker(dir, OWNER, 'mine', fakeWebp(3)).ok, true);
    const sock = makeSock();
    const msg = makeMessage({ text: '.delspk mine all', participant: USER });
    await delspk(sock, GROUP, msg, 'mine all');
    assert.match(sock.lastText(), /তোমার নয়/);
});

// --- antidemote / antipromote ----------------------------------------------
test('J/W3 anti: toggle get/set round-trip (userGroupData)', () => {
    assert.equal(antidemote.getMode(GROUP), 'off');
    assert.equal(antidemote.setMode(GROUP, 'on'), true);
    assert.equal(antidemote.getMode(GROUP), 'on');
    assert.equal(antidemote.isEnabled(GROUP), true);
    assert.equal(antidemote.setMode(GROUP, 'bogus'), false);
    assert.equal(antidemote.setMode(GROUP, 'off'), true);
    assert.equal(antipromote.getMode(GROUP), 'off');
    assert.equal(antipromote.setMode(GROUP, 'on'), true);
    assert.equal(antipromote.isEnabled(GROUP), true);
    assert.equal(antipromote.setMode(GROUP, 'off'), true);
});

test('J/W3 anti: shouldRepromote / shouldRedemote truth table', () => {
    const base = { enabled: true, isBotAdmin: true, isAuthorOwner: false, isSelf: false };
    assert.equal(antidemote.shouldRepromote(base), true);
    assert.equal(antidemote.shouldRepromote({ ...base, enabled: false }), false);
    assert.equal(antidemote.shouldRepromote({ ...base, isBotAdmin: false }), false);
    assert.equal(antidemote.shouldRepromote({ ...base, isAuthorOwner: true }), false);
    assert.equal(antidemote.shouldRepromote({ ...base, isSelf: true }), false);
    assert.equal(antipromote.shouldRedemote(base), true);
    assert.equal(antipromote.shouldRedemote({ ...base, isSelf: true }), false);
});

test('J/W3 anti: handleDemoteEvent repromotes, skips self + owner-author + disabled', async () => {
    const calls = [];
    const sock = makeSock({ groupParticipantsUpdate: async (g, users, action) => { calls.push({ g, users, action }); } });
    antidemote.setMode(GROUP, 'on');
    const n = await antidemote.handleDemoteEvent(sock, GROUP, [USER, BOT], ADMIN);
    assert.equal(n, 1);
    assert.deepEqual(calls[0], { g: GROUP, users: [USER], action: 'promote' });
    const calls2 = [];
    const sock2 = makeSock({ groupParticipantsUpdate: async (g, users, action) => { calls2.push({ users, action }); } });
    const n2 = await antidemote.handleDemoteEvent(sock2, GROUP, [USER], '8801869332798@s.whatsapp.net');
    assert.equal(n2, 0, 'ওনারের ডিমোটে কিছু করা যাবে না');
    assert.equal(calls2.length, 0);
    antidemote.setMode(GROUP, 'off');
    const n3 = await antidemote.handleDemoteEvent(sock, GROUP, [USER], ADMIN);
    assert.equal(n3, 0, 'OFF থাকলে কিছু করা যাবে না');
});

test('J/W3 anti: handlePromoteEvent redemotes', async () => {
    const calls = [];
    const sock = makeSock({ groupParticipantsUpdate: async (g, users, action) => { calls.push({ users, action }); } });
    antipromote.setMode(GROUP, 'on');
    const n = await antipromote.handlePromoteEvent(sock, GROUP, [USER], ADMIN);
    assert.equal(n, 1);
    assert.deepEqual(calls[0], { users: [USER], action: 'demote' });
    antipromote.setMode(GROUP, 'off');
});

test('J/W3 anti: toggle command flow (admin gate via isAdmin stub metadata)', async () => {
    const sock = makeSock();
    await antidemote(sock, GROUP, makeMessage({ text: '.antidemote', participant: ADMIN }), '');
    assert.match(sock.lastText(), /বর্তমান মোড: OFF/);
    const sock2 = makeSock();
    await antidemote(sock2, GROUP, makeMessage({ text: '.antidemote on', participant: ADMIN }), 'on');
    assert.match(sock2.lastText(), /অ্যান্টি-ডিমোট ON/);
    assert.equal(antidemote.isEnabled(GROUP), true);
    const sock3 = makeSock();
    await antidemote(sock3, GROUP, makeMessage({ text: '.antidemote off', participant: ADMIN }), 'off');
    assert.equal(antidemote.isEnabled(GROUP), false);
});

// --- antimedia / antisticker -----------------------------------------------
test('J/W3 anti-media: shouldDelete truth table', () => {
    const base = { enabled: true, isOwner: false, isSenderAdmin: false, isBotAdmin: true, hasMedia: true, isCommand: false };
    assert.equal(antimedia.shouldDelete(base), true);
    assert.equal(antimedia.shouldDelete({ ...base, enabled: false }), false);
    assert.equal(antimedia.shouldDelete({ ...base, hasMedia: false }), false);
    assert.equal(antimedia.shouldDelete({ ...base, isCommand: true }), false);
    assert.equal(antimedia.shouldDelete({ ...base, isOwner: true }), false);
    assert.equal(antimedia.shouldDelete({ ...base, isSenderAdmin: true }), false);
    assert.equal(antimedia.shouldDelete({ ...base, isBotAdmin: false }), false);
    const sbase = { enabled: true, isOwner: false, isSenderAdmin: false, isBotAdmin: true, hasSticker: true, isCommand: false };
    assert.equal(antisticker.shouldDelete(sbase), true);
    assert.equal(antisticker.shouldDelete({ ...sbase, hasSticker: false }), false);
});

test('J/W3 anti-media: handleMediaMessage deletes non-admin image, skips the rest', async () => {
    antimedia.setMode(GROUP, 'on');
    const deleted = [];
    const sock = makeSock({ sendMessage: async (chatId, content) => { deleted.push(content); return { key: { id: 'x' } }; } });
    const imgMsg = makeMessage({ text: '', participant: USER });
    imgMsg.message.imageMessage = { mimetype: 'image/jpeg' };
    assert.equal(await antimedia.handleMediaMessage(sock, GROUP, imgMsg, USER), true);
    assert.equal(deleted.length, 1);
    assert.deepEqual(deleted[0], { delete: imgMsg.key });
    // স্টিকার antimedia-র আওতায় নয়
    const stkMsg = makeMessage({ text: '', participant: USER });
    stkMsg.message.stickerMessage = { mimetype: 'image/webp' };
    assert.equal(await antimedia.handleMediaMessage(sock, GROUP, stkMsg, USER), false);
    // অ্যাডমিনের মিডিয়া মোছা হয় না
    const adminMsg = makeMessage({ text: '', participant: ADMIN });
    adminMsg.message.imageMessage = { mimetype: 'image/jpeg' };
    assert.equal(await antimedia.handleMediaMessage(sock, GROUP, adminMsg, ADMIN), false);
    // কমান্ড-ক্যাপশন মোছা হয় না
    const cmdMsg = makeMessage({ text: '.sticker', participant: USER });
    cmdMsg.message.imageMessage = { mimetype: 'image/jpeg', caption: '.sticker' };
    assert.equal(await antimedia.handleMediaMessage(sock, GROUP, cmdMsg, USER), false);
    antimedia.setMode(GROUP, 'off');
    assert.equal(await antimedia.handleMediaMessage(sock, GROUP, imgMsg, USER), false);
});

test('J/W3 anti-sticker: handleStickerMessage deletes sticker only', async () => {
    antisticker.setMode(GROUP, 'on');
    const deleted = [];
    const sock = makeSock({ sendMessage: async (chatId, content) => { deleted.push(content); return { key: { id: 'x' } }; } });
    const stkMsg = makeMessage({ text: '', participant: USER });
    stkMsg.message.stickerMessage = { mimetype: 'image/webp' };
    assert.equal(await antisticker.handleStickerMessage(sock, GROUP, stkMsg, USER), true);
    assert.equal(deleted.length, 1);
    const imgMsg = makeMessage({ text: '', participant: USER });
    imgMsg.message.imageMessage = { mimetype: 'image/jpeg' };
    assert.equal(await antisticker.handleStickerMessage(sock, GROUP, imgMsg, USER), false);
    antisticker.setMode(GROUP, 'off');
});

// --- greact ----------------------------------------------------------------
test('J/W3 greact: emoji validation + toggle', () => {
    assert.equal(greact.isValidEmoji('❤️'), true);
    assert.equal(greact.isValidEmoji('🔥'), true);
    assert.equal(greact.isValidEmoji('hello'), false);
    assert.equal(greact.isValidEmoji(''), false);
    assert.equal(greact.isEnabled(GROUP), false);
    assert.equal(greact.setEmoji(GROUP, '🔥'), true);
    assert.equal(greact.getEmoji(GROUP), '🔥');
    assert.equal(greact.isEnabled(GROUP), true);
    assert.equal(greact.setEmoji(GROUP, ''), true);
    assert.equal(greact.isEnabled(GROUP), false);
});

test('J/W3 greact: throttle — max 1 reaction / 5s per chat', () => {
    const now = Date.now();
    greact._resetThrottle();
    assert.equal(greact.shouldReactNow(GROUP, now), true);
    // maybeReact-এর ভেতরে lastReactAt সেট হয় — এখানে সরাসরি যাচাই:
    assert.equal(greact.shouldReactNow(GROUP, now), true);
    assert.equal(greact.MIN_INTERVAL_MS, 5000);
});

test('J/W3 greact: maybeReact reacts once, throttles second, skips commands/fromMe', async () => {
    greact._resetThrottle();
    greact.setEmoji(GROUP, '❤️');
    const reacted = [];
    const sock = makeSock({ sendMessage: async (chatId, content) => { reacted.push(content); return { key: { id: 'x' } }; } });
    const msg = makeMessage({ text: 'hello', participant: USER });
    assert.equal(await greact.maybeReact(sock, GROUP, msg), true);
    assert.equal(reacted.length, 1);
    assert.deepEqual(reacted[0], { react: { text: '❤️', key: msg.key } });
    assert.equal(await greact.maybeReact(sock, GROUP, msg), false, '৫ সেকেন্ডের মধ্যে দ্বিতীয় রিঅ্যাকশন নয়');
    const cmdMsg = makeMessage({ text: '.ping', participant: USER });
    greact._resetThrottle();
    assert.equal(await greact.maybeReact(sock, GROUP, cmdMsg), false, 'কমান্ডে রিঅ্যাক্ট নয়');
    const meMsg = makeMessage({ text: 'hi', fromMe: true, participant: '' });
    assert.equal(await greact.maybeReact(sock, GROUP, meMsg), false, 'নিজের মেসেজে রিঅ্যাক্ট নয়');
    greact.setEmoji(GROUP, '');
    greact._resetThrottle();
    assert.equal(await greact.maybeReact(sock, GROUP, msg), false, 'OFF থাকলে রিঅ্যাক্ট নয়');
});

test('J/W3 greact: command flow on/off/status', async () => {
    const sock = makeSock();
    await greact(sock, GROUP, makeMessage({ text: '.greact', participant: ADMIN }), '');
    assert.match(sock.lastText(), /বর্তমান: OFF/);
    const sock2 = makeSock();
    await greact(sock2, GROUP, makeMessage({ text: '.greact on 🔥', participant: ADMIN }), 'on 🔥');
    assert.match(sock2.lastText(), /অটো-রিঅ্যাকশন ON/);
    assert.equal(greact.getEmoji(GROUP), '🔥');
    const sock3 = makeSock();
    await greact(sock3, GROUP, makeMessage({ text: '.greact off', participant: ADMIN }), 'off');
    assert.match(sock3.lastText(), /OFF করা হয়েছে/);
    assert.equal(greact.isEnabled(GROUP), false);
});
