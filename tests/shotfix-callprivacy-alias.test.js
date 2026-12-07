'use strict';
/**
 * SHOTFIX-H(1) — .callprivacy on/off alias (on→all, off→none), কঠোর
 * মান প্রাইমারি থাকে, এরর হিন্টে alias-ও তালিকাভুক্ত হয়। stub sock।
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const callprivacyCommand = require('../commands/callprivacy');
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const CHAT = '8801999999999@s.whatsapp.net';
const sent = [];
function makeSock(methods = {}) {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
        ...methods
    };
}
function ownerMsg() {
    return {
        key: { remoteJid: CHAT, fromMe: true, id: 'm1' },
        message: { conversation: '.callprivacy on' }
    };
}
function lastText() {
    const last = sent[sent.length - 1];
    return last ? last.content.text : '';
}
function reset() { sent.length = 0; }

test('callprivacy: on → all, off → none (alias, কঠোর মান প্রাইমারি)', async () => {
    reset();
    let got = null;
    const sock = makeSock({ updateCallPrivacy: async (v) => { got = v; } });
    await callprivacyCommand(sock, CHAT, ownerMsg(), 'on');
    assert.equal(got, 'all');
    assert.match(lastText(), /সবাই/);

    reset(); got = null;
    await callprivacyCommand(sock, CHAT, ownerMsg(), 'off');
    assert.equal(got, 'none');
    assert.match(lastText(), /কেউ না/);

    reset(); got = null;
    await callprivacyCommand(sock, CHAT, ownerMsg(), 'known');
    assert.equal(got, 'known', 'কঠোর মান আগের মতোই কাজ করে');
});

test('callprivacy: ভুল মানে এরর হিন্টে alias তালিকাভুক্ত', async () => {
    reset();
    const sock = makeSock({ updateCallPrivacy: async () => { throw new Error('must not be called'); } });
    await callprivacyCommand(sock, CHAT, ownerMsg(), 'bogus');
    assert.match(lastText(), /ভুল মান: \*bogus\*/);
    assert.match(lastText(), /on → all/);
    assert.match(lastText(), /off → none/);
});

test('callprivacy: খালি args-এ usage-এও alias দেখায়', async () => {
    reset();
    const sock = makeSock({ updateCallPrivacy: async () => { throw new Error('must not be called'); } });
    await callprivacyCommand(sock, CHAT, ownerMsg(), '');
    assert.match(lastText(), /ব্যবহার:/);
    assert.match(lastText(), /on → all/);
});

test('privacy engine: মেথড না থাকলে সাপোর্ট-বার্তা; alias লক্ষ্য allowed-এ না থাকলে প্রযোজ্য নয়', async () => {
    reset();
    const sock = makeSock({});
    await callprivacyCommand(sock, CHAT, ownerMsg(), 'on');
    assert.match(lastText(), /সাপোর্ট নেই/);

    // SPEC যেখানে 'all' allowed নয় (যেমন শুধু known/none) — 'on'
    // alias প্রযোজ্য হবে না, ভুল-মান এরর আসবে।
    reset();
    const sock2 = makeSock({ updateCallPrivacy: async () => { throw new Error('must not be called'); } });
    await runPrivacyCommand(sock2, CHAT, ownerMsg(), 'on', {
        cmd: 'fake', label: 'টেস্ট', method: 'updateCallPrivacy',
        allowed: ['known', 'none'], example: 'known'
    });
    assert.match(lastText(), /ভুল মান/);
});
