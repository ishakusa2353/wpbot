'use strict';
/**
 * FOLD — `.hisab clear` Tier-0/Tier-1/Admin gate (Prime's decision 2026-11-30 17:27).
 *
 * Before the fold, `clear` wiped the chat ledger for ANY sender with no
 * check at all. Now: only the bot owner (Tier-0 root / Tier-1 session
 * owner, fromMe or root number), a mayaRbac Tier-0/1 caller, or a group
 * admin may clear. Everyone else is refused in Bengali and the state is
 * left UNCHANGED. `add`/`list` stay open to everyone (only `clear` is gated).
 */
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-fold-hisab-'));
process.env.MAYA_ORIG_DATA_DIR = path.join(TMP, 'orig-data');

const S = require('../lib/origStore');
const hisab = require('../commands/hisab');

const CHAT = '120363000000000001@g.us';
const MEMBER = '8801711111111@s.whatsapp.net';
const ADMIN = '8801722222222@s.whatsapp.net';

function makeMsg(sender, text, fromMe = false) {
    return {
        key: { remoteJid: CHAT, id: 'MSG1', participant: sender, fromMe },
        message: { conversation: text },
        pushName: 'পরীক্ষা'
    };
}
function makeSock(capture, groupMeta) {
    return {
        sent: capture,
        user: { id: '8801869332798@s.whatsapp.net' },
        groupMetadata: groupMeta || (async () => ({ participants: [] })),
        sendMessage: async (chatId, content) => { capture.push({ chatId, content }); return { key: { id: 'S1' } }; }
    };
}
function lastText(capture) {
    const c = capture[capture.length - 1];
    return (c && c.content && c.content.text) || '';
}
function seed() {
    S.save('hisab', CHAT, { entries: [
        { by: MEMBER, byName: 'পরীক্ষা', amount: 500, note: 'বাজার', ts: 1 },
        { by: ADMIN, byName: 'অ্যাডমিন', amount: 300, note: 'চা', ts: 2 }
    ] });
}

test('FOLD hisab clear: সদস্য → প্রত্যাখ্যান + তথ্য অপরিবর্তিত', async () => {
    seed();
    const capture = [];
    const sock = makeSock(capture);
    await hisab(sock, CHAT, makeMsg(MEMBER, '.hisab clear'), 'clear');
    assert.match(lastText(capture), /শুধু বস/);
    const after = hisab.loadState(CHAT);
    assert.equal(after.entries.length, 2, 'non-admin clear must NOT wipe state');
});

test('FOLD hisab clear: ওনার (fromMe) → মোছে', async () => {
    seed();
    const capture = [];
    const sock = makeSock(capture);
    await hisab(sock, CHAT, makeMsg(MEMBER, '.hisab clear', true), 'clear');
    assert.match(lastText(capture), /মুছে ফেলা হয়েছে/);
    assert.equal(hisab.loadState(CHAT).entries.length, 0);
});

test('FOLD hisab clear: গ্রুপ অ্যাডমিন → মোছে', async () => {
    seed();
    const capture = [];
    const sock = makeSock(capture, async () => ({ participants: [{ id: ADMIN, admin: 'admin' }] }));
    await hisab(sock, CHAT, makeMsg(ADMIN, '.hisab clear'), 'clear');
    assert.match(lastText(capture), /মুছে ফেলা হয়েছে/);
    assert.equal(hisab.loadState(CHAT).entries.length, 0);
});

test('FOLD hisab clear: mayaRbac পথ — Tier-0/1 অনুমোদন, বাকিরা না', async () => {
    const msg = makeMsg(MEMBER, '.hisab clear');
    const allowRbac = { checkTier: () => ({ allowed: true, tier: 0, reason: 'ok' }) };
    assert.equal(await hisab.canClearHisab(null, CHAT, msg, { rbac: allowRbac, isAdmin: async () => false }), true);
    const denyRbac = { checkTier: () => ({ allowed: false, tier: 3, reason: 'tier-insufficient' }) };
    assert.equal(await hisab.canClearHisab(null, CHAT, msg, { rbac: denyRbac, isAdmin: async () => false }), false);
    assert.equal(await hisab.canClearHisab(null, CHAT, msg, { rbac: denyRbac, isAdmin: async () => true }), true);
    const throwingRbac = { checkTier: () => { throw new Error('boom'); } };
    assert.equal(await hisab.canClearHisab(null, CHAT, msg, { rbac: throwingRbac, isAdmin: async () => false }), false, 'fail-closed on error');
});

test('FOLD hisab: add/list সদস্যের জন্য খোলা থাকে (শুধু clear গেটেড)', async () => {
    seed();
    const capture = [];
    const sock = makeSock(capture);
    await hisab(sock, CHAT, makeMsg(MEMBER, '.hisab add ৫০০ বাজার'), 'add ৫০০ বাজার');
    assert.equal(hisab.loadState(CHAT).entries.length, 3);
});
