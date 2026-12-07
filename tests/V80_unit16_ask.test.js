'use strict';
/**
 * v8.0 U16 A1.3 — ambiguous-ask store (lib/apkAskStore.js).
 *
 * Live 2026-12-03 18:21: Prime replied "1" to an `.apk` ask and the
 * bot answered with AI — there was NO number-reply code at all for the
 * apk ask. The ask must work for ANY sender in public mode (owner AND
 * MSk), quoted AND bare, and expire cleanly (a late "1" falls through
 * to the chatbot, never sends the wrong app).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const apkAskStore = require('../lib/apkAskStore');

const CHAT = '8801999999999@s.whatsapp.net';
const GROUP = '120363123456789012@g.us';
const PRIME = '8801869332798@s.whatsapp.net';
const PRIME_DEVICE = '8801869332798:47@s.whatsapp.net';
const MSK = '8801954233197@s.whatsapp.net';

function candidates() {
    return [
        { name: 'Facebook Lite', package: 'com.facebook.lite', score: 97 },
        { name: 'Messenger Lite', package: 'com.facebook.mlite', score: 97 },
        { name: 'imo Lite', package: 'com.imo.android.imoimlite', score: 97 },
    ];
}

test.beforeEach(() => { apkAskStore.resetForTests(); });

test('V80/U16-A1.3: bare "1" selects the asker\'s own ask (owner, DM)', () => {
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' });
    assert.ok(hit, 'hit থাকা উচিত');
    assert.equal(hit.kind, 'apk');
    assert.equal(hit.candidate.package, 'com.facebook.lite');
    assert.equal(hit.number, 1);
    // One-shot: a second "1" finds nothing.
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' }), null);
});

test('V80/U16-A1.3: bare "2"/"3" + Bengali digits ১২৩', () => {
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '২' });
    assert.ok(hit);
    assert.equal(hit.candidate.package, 'com.facebook.mlite');
    assert.equal(hit.number, 2);
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-2' });
    const hit3 = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '৩' });
    assert.equal(hit3.candidate.package, 'com.imo.android.imoimlite');
});

test('V80/U16-A1.3: quoted reply matches by stanzaId (primary path)', () => {
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1', quotedStanzaId: 'ask-1' });
    assert.ok(hit, 'stanzaId মিললে hit হওয়া উচিত');
    assert.equal(hit.candidate.package, 'com.facebook.lite');
});

test('V80/U16-A1.3: quoted reply to a DIFFERENT message does not match', () => {
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1', quotedStanzaId: 'some-other-message' });
    assert.equal(hit, null, 'ভুল stanzaId-তে hit হওয়া যাবে না');
    assert.equal(apkAskStore._sizeForTests(), 1, 'ask বহাল থাকা উচিত (consume হয়নি)');
});

test('V80/U16-A1.3: asker isolation — MSk\'s "1" selects MSk\'s ask, not Prime\'s', () => {
    apkAskStore.registerAsk({ chatJid: GROUP, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-prime' });
    apkAskStore.registerAsk({
        chatJid: GROUP, senderJid: MSK, kind: 'apk', query: 'pubg', candidates: [
            { name: 'PUBG MOBILE', package: 'com.tencent.ig', score: 100 },
        ], stanzaId: 'ask-msk',
    });
    const hit = apkAskStore.consumeAsk({ chatJid: GROUP, senderJid: MSK, text: '1' });
    assert.ok(hit);
    assert.equal(hit.candidate.package, 'com.tencent.ig', 'MSk-র ask-ই জেতা উচিত');
    assert.equal(apkAskStore._sizeForTests(), 1, 'Prime-র ask বহাল থাকা উচিত');
});

test('V80/U16-A1.3: device-suffixed JID is the same asker (U14 bug never returns)', () => {
    // Prime's ask was registered from a bare JID; his "1" arrives with
    // the :47 device suffix — the U14 settings bug was exactly this.
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME_DEVICE, text: '1' });
    assert.ok(hit, ':47-সহ JID-তেও hit হওয়া উচিত');
    assert.equal(hit.candidate.package, 'com.facebook.lite');
});

test('V80/U16-A1.3: single ask in the chat answers a friend\'s number', () => {
    apkAskStore.registerAsk({ chatJid: GROUP, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    const hit = apkAskStore.consumeAsk({ chatJid: GROUP, senderJid: MSK, text: '2' });
    assert.ok(hit, 'চ্যাটে একটাই ask থাকলে বন্ধুর নম্বরও চলে');
    assert.equal(hit.candidate.package, 'com.facebook.mlite');
});

test('V80/U16-A1.3: two asks in the chat — a stranger\'s number matches neither', () => {
    apkAskStore.registerAsk({ chatJid: GROUP, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1' });
    apkAskStore.registerAsk({ chatJid: GROUP, senderJid: MSK, kind: 'apk', query: 'pubg', candidates: [{ name: 'PUBG', package: 'com.tencent.ig' }], stanzaId: 'ask-2' });
    const hit = apkAskStore.consumeAsk({ chatJid: GROUP, senderJid: '8801700000000@s.whatsapp.net', text: '1' });
    assert.equal(hit, null, 'দুটো ask থাকলে তৃতীয় জনের নম্বর মেলানো যাবে না');
});

test('V80/U16-A1.3: TTL — a "1" after 5 minutes expires (falls to chatbot)', () => {
    const t0 = Date.now();
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-1', now: t0 });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1', now: t0 + apkAskStore.ASK_TTL_MS + 1000 });
    assert.equal(hit, null, 'TTL পেরোলে hit হওয়া যাবে না');
    assert.equal(apkAskStore._sizeForTests(), 0, 'মেয়াদোত্তীর্ণ ask মুছে যাওয়া উচিত');
    // Just inside the TTL still works.
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates(), stanzaId: 'ask-2', now: t0 });
    const hit2 = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1', now: t0 + apkAskStore.ASK_TTL_MS - 1000 });
    assert.ok(hit2, 'TTL-এর ভেতরে hit হওয়া উচিত');
});

test('V80/U16-A1.3: number out of range / non-number never matches', () => {
    apkAskStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: candidates().slice(0, 2), stanzaId: 'ask-1' });
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '3' }), null, '৩ নম্বর প্রার্থী নেই — hit নয়');
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '4' }), null);
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: 'hello' }), null);
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1 2' }), null, '"1 2" একটিমাত্র নম্বর নয়');
    // Trailing space is fine (trimmed) — the ask is consumed here.
    assert.ok(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1 ' }), '"1 " trim-এর পর "1" — hit হওয়া উচিত');
    assert.equal(apkAskStore._sizeForTests(), 0, 'ask consume হয়েছে');
});

test('V80/U16-A1.3: sgit kind survives the round-trip', () => {
    apkAskStore.registerAsk({
        chatJid: CHAT, senderJid: PRIME, kind: 'sgit', query: 'flow', stanzaId: 'ask-s',
        candidates: [{ name: 'meta/flow', owner: 'meta', repo: 'flow', defaultBranch: 'main', stars: 22325 }],
    });
    const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' });
    assert.ok(hit);
    assert.equal(hit.kind, 'sgit');
    assert.equal(hit.candidate.repo, 'flow');
    assert.equal(hit.candidate.owner, 'meta');
});

test('V80/U16-A1.3: no open ask → null (falls through to chatbot)', () => {
    assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' }), null);
});
