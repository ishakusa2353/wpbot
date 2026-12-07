'use strict';
/**
 * v8.0 U16 A4.2 P1-7 — args[0] bug-class sweep (live 2026-12-04):
 * the router passes args as a STRING, but misc.js:57 and pies.js:16
 * indexed args[0] as if it were an ARRAY — '.misc heart' read sub='h',
 * '.pies india' read sub='i'. Both normalize at the head now (HF1-A).
 * The rest of the 117-hit sweep is documented in the build doc:
 * local getArgs() arrays, Array.isArray guards, self-split handlers —
 * all verified safe, no change. No network: every case below answers
 * before any fetch.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { miscCommand } = require('../commands/misc');
const { piesCommand } = require('../commands/pies');

function fakeSock() {
    const calls = [];
    return {
        sock: {
            sendMessage: async (chatId, content, opts) => {
                calls.push({ chatId, content, opts });
                return { key: { id: `sent-${calls.length}` } };
            },
        },
        calls,
    };
}

const CHAT = '8801912345678@s.whatsapp.net';
const msg = () => ({ key: { remoteJid: CHAT, fromMe: true, id: 'M1' }, message: { conversation: '.misc x' } });
const textReplies = (calls) => calls.filter((c) => typeof c.content?.text === 'string').map((c) => c.content.text);

test('A4.2/sweep-1: misc STRING args read the whole first word (was sub="h")', async () => {
    const { sock, calls } = fakeSock();
    await miscCommand(sock, CHAT, msg(), 'its-so-stupid');
    assert.deepEqual(textReplies(calls), ['Usage: .misc its-so-stupid <text>'], 'the subcommand, not its first letter');
});

test('A4.2/sweep-2: misc STRING args "namecard" reach the namecard branch', async () => {
    const { sock, calls } = fakeSock();
    await miscCommand(sock, CHAT, msg(), 'namecard');
    assert.deepEqual(textReplies(calls), ['Usage: .misc namecard username|birthday|description(optional)']);
});

test('A4.2/sweep-3: misc ARRAY args still work (back-compat)', async () => {
    const { sock, calls } = fakeSock();
    await miscCommand(sock, CHAT, msg(), ['its-so-stupid']);
    assert.deepEqual(textReplies(calls), ['Usage: .misc its-so-stupid <text>']);
});

test('A4.2/sweep-4: misc empty args show the default usage (pin)', async () => {
    const { sock, calls } = fakeSock();
    await miscCommand(sock, CHAT, msg(), '');
    assert.ok(textReplies(calls)[0].startsWith('Usage: .misc <heart'), 'empty args → the default usage line');
});

test('A4.2/sweep-5: pies STRING args read the whole country (was sub="i")', async () => {
    const { sock, calls } = fakeSock();
    await piesCommand(sock, CHAT, msg(), 'xx');
    assert.ok(textReplies(calls)[0].includes('Unsupported country: xx.'), 'the whole word, not its first letter');
});

test('A4.2/sweep-6: pies ARRAY args still work (back-compat)', async () => {
    const { sock, calls } = fakeSock();
    await piesCommand(sock, CHAT, msg(), ['xx']);
    assert.ok(textReplies(calls)[0].includes('Unsupported country: xx.'));
});

test('A4.2/sweep-7: pies empty args show the usage line (pin)', async () => {
    const { sock, calls } = fakeSock();
    await piesCommand(sock, CHAT, msg(), '');
    assert.ok(textReplies(calls)[0].startsWith('Usage: .pies <country>'), 'empty args → the usage line');
    assert.ok(textReplies(calls)[0].includes('india'), 'the usage line lists the countries');
});
