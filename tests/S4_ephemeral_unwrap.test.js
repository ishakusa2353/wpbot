'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-1 ephemeral-unwrap tests.
 *
 * S4_ephemeral_unwrap: BEHAVIOUR PARITY FIRST — the old
 * implementations (main.js 6-layer, buttonEngine 6-layer,
 * viewOnceVault 7-wrapper, sessionManager/index.js 1-layer upsert
 * strip, sessionManager 3-layer / index.js 4-layer cache loops) are
 * inlined below verbatim from the §1+§2 base; the new canonical
 * lib/mayaUnwrap must give the SAME output on everything the old
 * copies handled. The two INTENDED extensions are tested separately:
 * deviceSentMessage in main.js/buttonEngine (their old loops lacked
 * it) and deeper unwrap in the upsert strips.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const uw = require('../lib/mayaUnwrap');

// ---- OLD implementations, inlined verbatim from the base ----
// main.js unwrapMessageContent (6 layers, 6 wrappers).
function oldMain(rawMsg) {
    let m = rawMsg || {};
    for (let i = 0; i < 6; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
        break;
    }
    return m;
}
// lib/viewOnceVault.js unwrapLayers (6 layers, 7 wrappers).
function oldVault(msgObj) {
    let m = msgObj || {};
    for (let i = 0; i < 6; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.deviceSentMessage?.message) { m = m.deviceSentMessage.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
        break;
    }
    return m;
}
// Upsert 1-layer ephemeral strip (sessionManager.js + index.js).
function oldUpsertStrip(message) {
    if (message?.ephemeralMessage?.message) return message.ephemeralMessage.message;
    return message;
}
// sessionManager cache loop (3 layers, ephemeral-only).
function oldSmCache(message) {
    let cur = message;
    for (let i = 0; i < 3; i++) {
        if (cur?.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else break;
    }
    return cur;
}
// index.js cache loop (4 layers, ephemeral/deviceSent).
function oldIxCache(message) {
    let cur = message;
    for (let i = 0; i < 4; i++) {
        if (cur?.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else if (cur?.deviceSentMessage?.message) cur = cur.deviceSentMessage.message;
        else break;
    }
    return cur;
}

const conv = (text) => ({ conversation: text });
const wrap = (key, inner) => ({ [key]: { message: inner } });

const FIXTURES = [
    ['plain conversation', conv('hello')],
    ['empty object', {}],
    ['null', null],
    ['undefined', undefined],
    ['ephemeral x1', wrap('ephemeralMessage', conv('e1'))],
    ['ephemeral x2', wrap('ephemeralMessage', wrap('ephemeralMessage', conv('e2')))],
    ['ephemeral x3', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', conv('e3'))))],
    ['viewOnce', wrap('viewOnceMessage', { imageMessage: { caption: 'vv', viewOnce: true } })],
    ['viewOnceV2', wrap('viewOnceMessageV2', { videoMessage: { caption: 'vv2', viewOnce: true } })],
    ['viewOnceV2Extension', wrap('viewOnceMessageV2Extension', { audioMessage: { ptt: true, viewOnce: true } })],
    ['documentWithCaption', wrap('documentWithCaptionMessage', { documentMessage: { caption: 'doc' } })],
    ['editedMessage', wrap('editedMessage', conv('edited'))],
    ['ephemeral > viewOnceV2', wrap('ephemeralMessage', wrap('viewOnceMessageV2', { imageMessage: { caption: 'mix' } }))],
    ['viewOnce > ephemeral', wrap('viewOnceMessage', wrap('ephemeralMessage', conv('mix2')))],
    ['ephemeral > doc > edited', wrap('ephemeralMessage', wrap('documentWithCaptionMessage', wrap('editedMessage', conv('deep'))))],
    ['6-level deep', wrap('ephemeralMessage', wrap('viewOnceMessage', wrap('viewOnceMessageV2', wrap('viewOnceMessageV2Extension', wrap('documentWithCaptionMessage', wrap('editedMessage', conv('six')))))))],
    ['7-level deep (cap: 6 peeled)', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', conv('seven'))))))))],
    ['direct viewOnce flag (no wrapper)', { imageMessage: { caption: 'direct', viewOnce: true } }],
    ['direct viewOnce video', { videoMessage: { caption: 'direct-v', viewOnce: true } }],
    ['non-object passthrough', 'just-a-string'],
    ['wrapper with empty message', { ephemeralMessage: {} }],
    ['wrapper with null message', { ephemeralMessage: { message: null } }]
];

test('parity: new unwrapper == old main.js on the old surface', () => {
    for (const [name, input] of FIXTURES) {
        if (name === '7-level deep (cap: 6 peeled)') continue; // cap behaviour differs by 1 layer count only in depth, output equal — covered below
        assert.deepEqual(uw.unwrapMessage(input), oldMain(input), `main parity: ${name}`);
    }
});

test('parity: new unwrapper == old viewOnceVault on the old surface', () => {
    for (const [name, input] of FIXTURES) {
        assert.deepEqual(uw.unwrapMessage(input), oldVault(input), `vault parity: ${name}`);
    }
});

test('parity: 7-level nest peels exactly 6 (same cap as old loops)', () => {
    const input = FIXTURES.find(([n]) => n.startsWith('7-level'))[1];
    const out = uw.unwrapMessage(input);
    assert.deepEqual(out, oldMain(input));
    assert.deepEqual(out, oldVault(input));
    assert.equal(uw.unwrapDepth(input), 6);
    // One ephemeral layer remains (7th), holding the conversation.
    assert.ok(out.ephemeralMessage?.message?.conversation === 'seven');
});

test('parity: upsert 1-layer strip — new agrees on 1-layer input, unwraps deeper (intended)', () => {
    const one = wrap('ephemeralMessage', conv('x'));
    assert.deepEqual(uw.unwrapMessage(one), oldUpsertStrip(one));
    const two = wrap('ephemeralMessage', wrap('ephemeralMessage', conv('y')));
    assert.deepEqual(oldUpsertStrip(two), wrap('ephemeralMessage', conv('y'))); // old stops at 1
    assert.deepEqual(uw.unwrapMessage(two), conv('y')); // new goes all the way (intended)
});

test('parity: cache loops — new agrees where old stopped, unwraps further (intended)', () => {
    const three = wrap('ephemeralMessage', wrap('ephemeralMessage', wrap('ephemeralMessage', conv('c3'))));
    assert.deepEqual(uw.unwrapMessage(three), oldSmCache(three));
    assert.deepEqual(uw.unwrapMessage(three), oldIxCache(three));
    const mixed = wrap('deviceSentMessage', wrap('ephemeralMessage', conv('m')));
    assert.deepEqual(uw.unwrapMessage(mixed), oldIxCache(mixed));
    // sessionManager's ephemeral-only cache loop could NOT see through
    // deviceSent — the new one can (intended extension).
    assert.notDeepEqual(uw.unwrapMessage(mixed), oldSmCache(mixed));
    assert.deepEqual(uw.unwrapMessage(mixed), conv('m'));
});

test('extension: deviceSentMessage now unwraps in main/buttonEngine surface', () => {
    const input = wrap('deviceSentMessage', conv('ds'));
    assert.deepEqual(uw.unwrapMessage(input), conv('ds'));
    assert.notDeepEqual(oldMain(input), conv('ds')); // old main left it wrapped
    const nested = wrap('ephemeralMessage', wrap('deviceSentMessage', wrap('viewOnceMessageV2', { imageMessage: { caption: 'd' } })));
    assert.deepEqual(uw.unwrapMessage(nested), { imageMessage: { caption: 'd' } });
});

test('extension: senderKeyDistributionMessage with nested .message unwraps', () => {
    const input = wrap('senderKeyDistributionMessage', conv('skd'));
    assert.deepEqual(uw.unwrapMessage(input), conv('skd'));
    assert.equal(uw.unwrapDepth(input), 1);
});

test('isViewOnceMessage: wrappers + direct viewOnce flags', () => {
    assert.equal(uw.isViewOnceMessage(wrap('viewOnceMessage', {})), true);
    assert.equal(uw.isViewOnceMessage(wrap('viewOnceMessageV2', {})), true);
    assert.equal(uw.isViewOnceMessage(wrap('viewOnceMessageV2Extension', {})), true);
    assert.equal(uw.isViewOnceMessage({ imageMessage: { viewOnce: true } }), true);
    assert.equal(uw.isViewOnceMessage({ videoMessage: { viewOnce: true } }), true);
    assert.equal(uw.isViewOnceMessage({ audioMessage: { viewOnce: true } }), true);
    assert.equal(uw.isViewOnceMessage({ ptvMessage: { viewOnce: true } }), true);
    assert.equal(uw.isViewOnceMessage({ imageMessage: { viewOnce: false } }), false);
    assert.equal(uw.isViewOnceMessage(conv('plain')), false);
    assert.equal(uw.isViewOnceMessage(null), false);
    assert.equal(uw.isViewOnceMessage({}), false);
});

test('unwrapDepth: counts peeled layers, 0 for plain', () => {
    assert.equal(uw.unwrapDepth(conv('x')), 0);
    assert.equal(uw.unwrapDepth(wrap('ephemeralMessage', conv('x'))), 1);
    assert.equal(uw.unwrapDepth(wrap('ephemeralMessage', wrap('viewOnceMessageV2', conv('x')))), 2);
    assert.equal(uw.unwrapDepth(null), 0);
});

test('null/undefined/non-object: same as old main.js', () => {
    assert.deepEqual(uw.unwrapMessage(null), {});
    assert.deepEqual(uw.unwrapMessage(undefined), {});
    assert.deepEqual(uw.unwrapMessage('just-a-string'), 'just-a-string');
    assert.deepEqual(uw.unwrapMessage(42), 42);
});

test('delegation: all 5 call sites use mayaUnwrap (old loops gone except guarded fallbacks)', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const be = fs.readFileSync(path.join(__dirname, '..', 'lib', 'buttonEngine.js'), 'utf8');
    const vv = fs.readFileSync(path.join(__dirname, '..', 'lib', 'viewOnceVault.js'), 'utf8');
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(main, /mayaUnwrap\.unwrapMessage\(rawMsg\)/);
    assert.match(be, /mayaUnwrap\.unwrapMessage\(message\?\.message\)/);
    assert.match(vv, /mayaUnwrap\.unwrapMessage\(msgObj\)/);
    assert.match(sm, /mayaUnwrap\.unwrapMessage\(mek\.message\)/);
    assert.match(ix, /mayaUnwrapMod\.unwrapMessage\(mek\.message\)/);
    assert.match(sm, /mayaUnwrap\.isViewOnceMessage\(cur\)/);
    assert.match(ix, /mayaUnwrapMod\.isViewOnceMessage\(cur\)/);
});
