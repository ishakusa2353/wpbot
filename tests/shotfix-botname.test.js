'use strict';
/**
 * SHOTFIX-E — .botname: আসল এরর লগ + শ্রেণিবিন্যাস + ক্ষণস্থায়ী
 * ব্যর্থতায় একবার রিট্রাই + নির্দিষ্ট বাংলা কারণ। stub sock, নো নেটওয়ার্ক।
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const botnameCommand = require('../commands/botname');

const CHAT = '8801999999999@s.whatsapp.net';
const sent = [];
function makeSock(impl) {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
        updateProfileName: impl
    };
}
function ownerMsg() {
    return {
        key: { remoteJid: CHAT, fromMe: true, id: 'm1' },
        message: { conversation: '.botname মায়া' }
    };
}
function nonOwnerMsg() {
    return {
        key: { remoteJid: CHAT, participant: '8801911111111@s.whatsapp.net', fromMe: false, id: 'm2' },
        message: { conversation: '.botname মায়া' }
    };
}
function lastText() {
    const last = sent[sent.length - 1];
    return last ? last.content.text : '';
}
function reset() { sent.length = 0; }

// console.error ক্যাপচার (আসল এরর লগ হয় কি না যাচাইয়ে)।
let logged = [];
const origConsoleError = console.error;
function captureLogs() { logged = []; console.error = (...a) => { logged.push(a.join(' ')); }; }
function restoreLogs() { console.error = origConsoleError; }

test('botname: সফল হলে সফলতার রিপ্লাই, একবারই ডাকা হয়', async () => {
    reset();
    let calls = 0;
    const sock = makeSock(async (name) => { calls += 1; assert.equal(name, 'মায়া'); });
    await botnameCommand(sock, CHAT, ownerMsg(), 'মায়া');
    assert.equal(calls, 1);
    assert.match(lastText(), /বটের নাম এখন: মায়া/);
});

test('botname: Boom-429-ধরনের এররে একবার রিট্রাই, তারপর rate-limit কারণ + এরর লগ হয়', async () => {
    reset(); captureLogs();
    let calls = 0;
    const boom429 = new Error('429 Too Many Requests');
    boom429.output = { statusCode: 429 };
    const sock = makeSock(async () => { calls += 1; throw boom429; });
    try {
        await botnameCommand(sock, CHAT, ownerMsg(), 'মায়া');
    } finally { restoreLogs(); }
    assert.equal(calls, 2, 'ক্ষণস্থায়ী ব্যর্থতায় ঠিক একবার রিট্রাই');
    assert.match(lastText(), /রেট লিমিট/);
    assert.match(lastText(), /কিছুক্ষণ পর আবার চেষ্টা করো/);
    assert.ok(logged.some((l) => /429/.test(l) && /botname/.test(l)), 'আসল এরর সার্ভার-সাইডে লগ হয়েছে: ' + logged.join(' | '));
});

test('botname: প্রথমবার timeout, দ্বিতীয়বার সফল হলে সফলতার রিপ্লাই', async () => {
    reset(); captureLogs();
    let calls = 0;
    const sock = makeSock(async () => {
        calls += 1;
        if (calls === 1) throw new Error('request timed out');
    });
    try {
        await botnameCommand(sock, CHAT, ownerMsg(), 'মায়া');
    } finally { restoreLogs(); }
    assert.equal(calls, 2);
    assert.match(lastText(), /বটের নাম এখন: মায়া/);
});

test('botname: 403-এ রিট্রাই নয়, নির্দিষ্ট কারণ আসে', async () => {
    reset();
    let calls = 0;
    const err403 = new Error('403 Forbidden');
    err403.statusCode = 403;
    const sock = makeSock(async () => { calls += 1; throw err403; });
    await botnameCommand(sock, CHAT, ownerMsg(), 'মায়া');
    assert.equal(calls, 1, '403 ক্ষণস্থায়ী নয় — রিট্রাই হবে না');
    assert.match(lastText(), /অনুমতি দেয়নি/);
});

test('botname: মেথড না থাকলে সাপোর্ট-বার্তা, throw নয়', async () => {
    reset();
    const sock = makeSock(undefined);
    delete sock.updateProfileName;
    await botnameCommand(sock, CHAT, ownerMsg(), 'মায়া');
    assert.match(lastText(), /সাপোর্ট নেই/);
});

test('botname: গেট/ভ্যালিডেশন অপরিবর্তিত — নন-ওনার, খালি নাম, ২৫+ অক্ষর', async () => {
    reset();
    await botnameCommand(makeSock(async () => {}), CHAT, nonOwnerMsg(), 'মায়া');
    assert.match(lastText(), /শুধু বস/);

    reset();
    const bareMsg = ownerMsg();
    bareMsg.message = { conversation: '.botname' };
    await botnameCommand(makeSock(async () => { throw new Error('must not be called'); }), CHAT, bareMsg, '');
    assert.match(lastText(), /ব্যবহার:/);

    reset();
    await botnameCommand(makeSock(async () => { throw new Error('must not be called'); }), CHAT, ownerMsg(), 'ম'.repeat(26));
    assert.match(lastText(), /২৫ অক্ষরের মধ্যে/);
});

test('botname: classifyBotnameError — 429/timeout/403/401/unknown', () => {
    const c = botnameCommand.classifyBotnameError;
    assert.equal(c(Object.assign(new Error('x'), { data: 429 })), 'rate-limit');
    assert.equal(c(new Error('connection timed out')), 'timeout');
    assert.equal(c(Object.assign(new Error('x'), { statusCode: 403 })), 'forbidden');
    assert.equal(c(Object.assign(new Error('x'), { statusCode: 401 })), 'unauthorized');
    assert.equal(c(new Error('weird boom')), 'unknown');
});
