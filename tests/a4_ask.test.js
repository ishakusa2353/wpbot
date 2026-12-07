'use strict';
/**
 * v8.0 U16 A4 — ask-store extension (lib/apkAskStore.js): .xh/.xn kinds,
 * 1–10 numbers, 10 candidates, peekAsk. Plus the A1.3 consumeAsk return
 * shape the main.js fix depends on ({ kind, query, candidate, number }).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const askStore = require('../lib/apkAskStore');

const CHAT = '8801869332798@s.whatsapp.net';
const PRIME = '8801869332798@s.whatsapp.net';

function videoCandidates(n) {
    return Array.from({ length: n }, (_, i) => ({
        title: `Video ${i + 1}`,
        pageUrl: `https://example.com/v${i + 1}`,
        thumbUrl: '',
        durationSec: 300,
        views: 1000,
        isHd: false,
        site: 'xhamster',
    }));
}

test('A4/ask-1: xh kind survives + keeps 10 candidates (apk still caps at 3)', () => {
    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'xh', query: 'bangladeshi', candidates: videoCandidates(10) });
    const peeked = askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME });
    assert.equal(peeked.kind, 'xh');
    assert.equal(peeked.candidates.length, 10, 'xh keeps all 10');
    assert.equal(peeked.candidates[9].title, 'Video 10');

    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: videoCandidates(10) });
    assert.equal(askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME }).candidates.length, 3, 'apk still caps at 3');
    askStore.resetForTests();
});

test('A4/ask-2: parseAskNumber — 1–10 incl. Bengali ১০; 0/11/text → 0', () => {
    assert.equal(askStore.parseAskNumber('1'), 1);
    assert.equal(askStore.parseAskNumber('10'), 10);
    assert.equal(askStore.parseAskNumber('১০'), 10);
    assert.equal(askStore.parseAskNumber('৭'), 7);
    assert.equal(askStore.parseAskNumber(' 9 '), 9);
    assert.equal(askStore.parseAskNumber('0'), 0);
    assert.equal(askStore.parseAskNumber('11'), 0);
    assert.equal(askStore.parseAskNumber('hello'), 0);
    assert.equal(askStore.parseAskNumber('1 2'), 0);
    assert.equal(askStore.parseAskNumber(''), 0);
});

test('A4/ask-3: number reply 7 selects the 7th video; 10 selects the 10th', () => {
    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'xh', query: 'bangladeshi', candidates: videoCandidates(10) });
    const hit = askStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '7' });
    assert.ok(hit, '7 must hit');
    assert.equal(hit.kind, 'xh');
    assert.equal(hit.number, 7);
    assert.equal(hit.candidate.title, 'Video 7');
    assert.equal(hit.query, 'bangladeshi');
    // A1.3 contract: the shape is { kind, query, candidate, number } —
    // NO .candidates / .index (the old main.js read those and always
    // got null, swallowing every number reply).
    assert.equal(hit.candidates, undefined);
    assert.equal(hit.index, undefined);
    assert.equal(askStore._sizeForTests(), 0, 'one-shot: consumed');
    askStore.resetForTests();
});

test('A4/ask-4: "10" on a 3-candidate apk ask does not match', () => {
    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'apk', query: 'lite', candidates: videoCandidates(3) });
    assert.equal(askStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '10' }), null);
    assert.equal(askStore._sizeForTests(), 1, 'ask survives a wrong number');
    assert.ok(askStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '3' }), '3 still hits');
    askStore.resetForTests();
});

test('A4/ask-5: peekAsk does NOT consume (main.js peeks before consumeAsk)', () => {
    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'xn', query: 'indian', candidates: videoCandidates(10) });
    const peeked = askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME });
    assert.ok(peeked);
    assert.equal(peeked.candidates.length, 10);
    assert.equal(askStore._sizeForTests(), 1, 'peek must not consume');
    const hit = askStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' });
    assert.ok(hit);
    assert.equal(askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME }), null, 'after consume, nothing to peek');
    askStore.resetForTests();
});

test('A4/ask-6: xn kind survives the round-trip', () => {
    askStore.resetForTests();
    askStore.registerAsk({ chatJid: CHAT, senderJid: PRIME, kind: 'xn', query: 'indian', candidates: videoCandidates(5) });
    const hit = askStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '5' });
    assert.equal(hit.kind, 'xn');
    assert.equal(hit.candidate.title, 'Video 5');
    askStore.resetForTests();
});
