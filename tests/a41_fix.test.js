'use strict';
/**
 * v8.0 U16 A4.1 — live-test audit fixes (2026-12-04 17:38–17:41):
 * fromMe sender principal, honest failure labels, drawer state fields,
 * close-clears-list, new-search action, last-page "more" safety net.
 * No live site calls, no real sock — fake sock + fake messages only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const xh = require('../commands/xh');
const xApproved = require('../lib/xApproved');

const PRIME = '8801869332798@s.whatsapp.net';
const PRIME_KEY = '8801869332798';
const PARTNER = '8801912345678@s.whatsapp.net'; // MSkBro0 stand-in
const CHAT = PARTNER;

const PRIME_SOCK = { user: { id: PRIME } };

function freshStore(t) {
    const p = path.join(os.tmpdir(), `a41-xapproved-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    xApproved.setStorePathForTests(p);
    xApproved.resetForTests();
    t.after(() => {
        xApproved.setStorePathForTests(null);
        try { fs.unlinkSync(p); } catch {}
    });
    return p;
}

function fakeSock() {
    const calls = [];
    return {
        sock: {
            user: { id: PRIME },
            sendMessage: async (chatId, content, opts) => {
                calls.push({ chatId, content, opts });
                return { key: { id: `sent-${calls.length}`, remoteJid: chatId } };
            },
        },
        calls,
    };
}

function fromMeMsg() {
    return { key: { remoteJid: PARTNER, fromMe: true, id: 'MSG-FROMME-1' }, message: { conversation: '.xh test' } };
}

function sampleResults(n) {
    return Array.from({ length: n }, (_, i) => ({
        title: `Video title number ${i + 1} here`,
        pageUrl: `https://example.com/v${i + 1}`,
        thumbUrl: '',
        durationSec: 300 + i * 60,
        views: 1000 * (i + 1),
        isHd: i % 2 === 0,
        quality: '',
        uploader: '',
        site: 'xhamster',
    }));
}

test('A4.1/fix-1: resolveSenderJid — fromMe is the bot itself, never the chat partner', () => {
    const { resolveSenderJid } = xh.__testables;
    // Live 2026-12-04: .xh in MSkBro0's DM derived MSkBro0 as the
    // sender and the gate denied silently; .m worked (main.js knows).
    assert.equal(resolveSenderJid(fromMeMsg(), PRIME_SOCK), PRIME);
    const dm = { key: { remoteJid: PARTNER, fromMe: false, id: 'M2' } };
    assert.equal(resolveSenderJid(dm, PRIME_SOCK), PARTNER, 'incoming DM → the partner');
    const group = { key: { remoteJid: '123@g.us', participant: PARTNER, fromMe: false, id: 'M3' } };
    assert.equal(resolveSenderJid(group, PRIME_SOCK), PARTNER, 'group → the participant');
    const noSock = { key: { remoteJid: PARTNER, fromMe: true, id: 'M4' } };
    assert.equal(resolveSenderJid(noSock, null), PARTNER, 'fromMe without a sock falls back to remoteJid, never crashes');
});

test('A4.1/fix-2: gate passes fromMe-in-another-DM ONLY when the message is passed', (t) => {
    freshStore(t);
    const msg = fromMeMsg();
    assert.equal(
        xApproved.isXApproved(PARTNER, PRIME_SOCK, msg), true,
        'owner (fromMe) in another DM must pass — the live .xh/.xn silence'
    );
    assert.equal(
        xApproved.isXApproved(PARTNER, PRIME_SOCK, null), false,
        'REGRESSION PIN: the same call with message=null must fail (the old xApproved.js:134)'
    );
    const incoming = { key: { remoteJid: PARTNER, fromMe: false, id: 'M5' } };
    assert.equal(xApproved.isXApproved(PARTNER, PRIME_SOCK, incoming), false, 'partner without fromMe must not pass');
    // A4.1 (corrected 2026-12-04): WITHOUT a sock the bot identity
    // cannot be verified, so the gate fails CLOSED — isOwner.js:1033
    // deliberately refuses bare fromMe (the old selfHealer shortcut
    // bug: any fromMe → "SuperOwner"). In production sock is never
    // null (every handler has one), so this is a test-only path.
    assert.equal(xApproved.isXApproved(PARTNER, null, msg), false, 'no sock → fail-closed, even with fromMe');
});

test('A4.1/fix-3: failReplyFor never says the site changed', () => {
    const { failReplyFor } = xh.__testables;
    assert.ok(!failReplyFor('layout-changed').includes('বদলে গেছে'), 'the false label is gone');
    assert.ok(failReplyFor('layout-changed').includes('অন্য নামে'), 'honest guidance stays');
    assert.ok(failReplyFor('challenge').includes('কিছুক্ষণ পরে'));
    assert.ok(failReplyFor('not-found').includes('অন্য নামে'));
});

test('A4.1/fix-4: drawer state carries listKey + headerThumb (null at creation)', () => {
    const { createDrawer, getDrawer } = xh.__testables;
    const id = createDrawer({
        cmd: '.xh', site: 'xhamster', query: 'bangladeshi',
        results: sampleResults(10), senderKey: PRIME_KEY, chatJid: CHAT,
    });
    const d = getDrawer(id);
    assert.ok(d, 'drawer must exist');
    assert.equal(d.listKey, null, 'no text list yet — drawer-first flow');
    assert.equal(d.headerThumb, null, 'no header thumb yet — blurred on present');
    assert.equal(d.query, 'bangladeshi');
});

test('A4.1/fix-5: close deletes the drawer AND the text list (no orphan)', async () => {
    const { createDrawer, getDrawer, handleDrawer } = xh.__testables;
    const { sock, calls } = fakeSock();
    const id = createDrawer({
        cmd: '.xh', site: 'xhamster', query: 'bangladeshi',
        results: sampleResults(10), senderKey: PRIME_KEY, chatJid: CHAT,
    });
    const d = getDrawer(id);
    d.lastKey = { id: 'drawer-msg', remoteJid: CHAT };
    d.listKey = { id: 'list-msg', remoteJid: CHAT };
    await handleDrawer(sock, CHAT, fromMeMsg(), ['drawer', id, 'close'], { site: 'xhamster', cmd: '.xh' });
    assert.equal(getDrawer(id), null, 'drawer must be gone');
    const deleted = calls.filter((c) => c.content?.delete).map((c) => c.content.delete.id);
    assert.ok(deleted.includes('drawer-msg'), 'drawer message must be deleted');
    assert.ok(deleted.includes('list-msg'), 'text list must be deleted too (was orphaned before)');
    assert.ok(!calls.some((c) => typeof c.content?.text === 'string' && c.content.text.includes('বন্ধ করা হয়েছে')), 'no confirmation text when both deletes worked');
});

test('A4.1/fix-6: new-search action answers with usage; more on the last page is a safety net', async () => {
    const { createDrawer, getDrawer, handleDrawer } = xh.__testables;
    const { sock, calls } = fakeSock();
    const id = createDrawer({
        cmd: '.xh', site: 'xhamster', query: 'bangladeshi',
        results: sampleResults(10), senderKey: PRIME_KEY, chatJid: CHAT,
    });
    await handleDrawer(sock, CHAT, fromMeMsg(), ['drawer', id, 'newsearch'], { site: 'xhamster', cmd: '.xh' });
    const usage = calls.find((c) => typeof c.content?.text === 'string' && c.content.text.includes('.xh <নাম>'));
    assert.ok(usage, 'new-search must answer with the usage line');
    assert.ok(getDrawer(id), 'new-search must NOT kill the drawer');

    const d = getDrawer(id);
    d.page = 2; // last page of 10 results at PAGE_SIZE 5
    const before = calls.length;
    await handleDrawer(sock, CHAT, fromMeMsg(), ['drawer', id, 'more'], { site: 'xhamster', cmd: '.xh' });
    const lastPage = calls.slice(before).find((c) => typeof c.content?.text === 'string' && c.content.text.includes('আর নেই'));
    assert.ok(lastPage, 'stale last-page tap must still answer "আর নেই" (the button itself is hidden now)');
});
