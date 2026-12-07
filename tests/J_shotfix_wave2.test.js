// ─────────────────────────────────────────────────────────────────────────────
// J-import (Shotfix) — Wave 2 tests: pinterest, terabox, fakeff, chinfo,
// gjid, jid. নেটওয়ার্ক: globalThis.fetch স্টাব (terabox/pinterest) —
// কোনো লাইভ কল নেই। Terabox শেয়ার-পেজ HTML ফিক্সচারটি আসল পেজ-গঠন
// অনুযায়ী (shareInfo/fileInfo + sign/timestamp) বানানো।
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const pinterest = require('../commands/pinterest');
const terabox = require('../commands/terabox');
const fakeff = require('../commands/fakeff');
const chinfo = require('../commands/chinfo');
const gjid = require('../commands/gjid');
const jid = require('../commands/jid');

function makeSock(overrides = {}) {
    const sent = [];
    const sock = {
        user: { id: '8801869332798:12@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return { key: { id: 'mock-' + sent.length } };
        },
        groupMetadata: async () => ({ subject: 'Test Group', participants: [] }),
        ...overrides
    };
    sock._sent = sent;
    sock.lastText = () => {
        const m = sent[sent.length - 1];
        return m ? (m.content.text || m.content.caption || '') : '';
    };
    return sock;
}
function makeMessage({ text = '', fromMe = false, participant = '', remoteJid = '120363999@g.us', mentionedJid, quotedParticipant } = {}) {
    const msg = { key: { remoteJid, fromMe, id: 'msg1' } };
    if (participant) msg.key.participant = participant;
    const inner = { conversation: text };
    if (mentionedJid || quotedParticipant) {
        inner.extendedTextMessage = {
            text,
            contextInfo: {
                ...(mentionedJid ? { mentionedJid } : {}),
                ...(quotedParticipant ? { participant: quotedParticipant, quotedMessage: { conversation: 'hi' } } : {})
            }
        };
    }
    msg.message = inner;
    return msg;
}
const GROUP = '120363999@g.us';
const DM = '8801911111111@s.whatsapp.net';

// --- pinterest -------------------------------------------------------------
test('J/W2 pinterest: parsePrexzy / parseBay', () => {
    assert.deepEqual(pinterest.parsePrexzy({ status: true, data: ['https://i.pinimg.com/a.jpg', 'not-a-url', 42] }),
        [{ image: 'https://i.pinimg.com/a.jpg', url: '', title: '' }]);
    assert.deepEqual(pinterest.parsePrexzy({ status: false, data: [] }), []);
    assert.deepEqual(pinterest.parsePrexzy(null), []);
    assert.deepEqual(pinterest.parseBay({ items: [{ image: 'https://i.pinimg.com/b.jpg', url: 'https://www.pinterest.com/pin/1/', title: 'Cat' }, { image: 'x' }] }),
        [{ image: 'https://i.pinimg.com/b.jpg', url: 'https://www.pinterest.com/pin/1/', title: 'Cat' }]);
    assert.deepEqual(pinterest.parseBay({}), []);
});

test('J/W2 pinterest: prexzy success → image sent; prexzy fail → bay fallback', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        if (String(url).includes('prexzyapis.com')) {
            return { ok: true, json: async () => ({ status: true, data: ['https://i.pinimg.com/x1.jpg', 'https://i.pinimg.com/x2.jpg'] }) };
        }
        throw new Error('bay must not be called');
    };
    try {
        const sock = makeSock();
        await pinterest(sock, DM, makeMessage({ text: '.pinterest cat' }), 'cat');
        const sent = sock._sent[sock._sent.length - 1];
        assert.match(sent.content.image.url, /^https:\/\/i\.pinimg\.com\//);
        assert.match(sent.content.caption, /cat/);
    } finally {
        globalThis.fetch = realFetch;
    }
    globalThis.fetch = async (url) => {
        if (String(url).includes('prexzyapis.com')) throw new Error('prexzy down');
        return { ok: true, json: async () => ({ items: [{ image: 'https://i.pinimg.com/fallback.jpg', url: 'https://www.pinterest.com/pin/9/', title: '' }] }) };
    };
    try {
        const sock = makeSock();
        await pinterest(sock, DM, makeMessage({ text: '.pinterest cat' }), 'cat');
        const sent = sock._sent[sock._sent.length - 1];
        assert.equal(sent.content.image.url, 'https://i.pinimg.com/fallback.jpg');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('J/W2 pinterest: no query → usage; both providers fail → honest error; count arg', async () => {
    const sock = makeSock();
    await pinterest(sock, DM, makeMessage({ text: '.pinterest' }), '');
    assert.match(sock.lastText(), /ব্যবহার/);
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('all down'); };
    try {
        const sock2 = makeSock();
        await pinterest(sock2, DM, makeMessage({ text: '.pinterest cat' }), 'cat');
        assert.match(sock2.lastText(), /পাওয়া যায়নি/);
    } finally {
        globalThis.fetch = realFetch;
    }
    globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ status: true, data: ['https://i.pinimg.com/1.jpg', 'https://i.pinimg.com/2.jpg', 'https://i.pinimg.com/3.jpg'] })
    });
    try {
        const sock3 = makeSock();
        await pinterest(sock3, DM, makeMessage({ text: '.pinterest cat 2' }), 'cat 2');
        const images = sock3._sent.filter((s) => s.content.image);
        assert.equal(images.length, 2);
    } finally {
        globalThis.fetch = realFetch;
    }
});

// --- terabox ---------------------------------------------------------------
const SHARE_PAGE = '<!doctype html><html><head><title>mov_bbb.mp4 - Share Files</title></head><body>'
    + '<script>var yunData = {"share":{"shareInfo":{"surl":"6SoMuF1uIg1WAh-4VVAH7g","shareid":23374513014,"uk":"81366385892393",'
    + '"fileInfo":{"category":"1","dlink":"","fs_id":"315750638510829","isdir":"0","server_filename":"mov_bbb.mp4","size":"788493",'
    + '"thumbs":{"icon":"https://example.com/icon.jpg","url1":"https://example.com/thumb.jpg"}}}}};\n'
    + 'var x = {"sign":"0464ad6a5d5937c27de5bab297a630501e7bce7d","timestamp":1796106564};\n'
    + 'fn("6F6832DB1C1763450879E2CE609101268638131C96BDC12758006BE39E88A21A60D25DAEE5D434B6D8D7CA46938F8FA9951AA177456106C85570C093B94C712F778B5AD05D5260BD7BE62C5C5EFF0D3EC868C2E02D75BF276C88C6A6A3708AAA");\n'
    + '</script></body></html>';

test('J/W2 terabox: parseShareUrl', () => {
    assert.equal(terabox.parseShareUrl('https://1024terabox.com/s/16SoMuF1uIg1WAh-4VVAH7g').surl, '16SoMuF1uIg1WAh-4VVAH7g');
    assert.equal(terabox.parseShareUrl('https://www.terabox.com/sharing/link?surl=abc123').surl, 'abc123');
    assert.equal(terabox.parseShareUrl('https://example.com/s/abc'), null);
    assert.equal(terabox.parseShareUrl('not a url'), null);
    assert.equal(terabox.parseShareUrl(''), null);
});

test('J/W2 terabox: extractBalancedJsonObject handles nested braces + strings', () => {
    const text = 'xx "shareInfo":{"a":1,"fileInfo":{"b":"x{y}z","c":[1,{"d":2}]},"e":"done"} yy';
    const obj = terabox.extractBalancedJsonObject(text, 'shareInfo');
    assert.equal(obj.a, 1);
    assert.equal(obj.fileInfo.b, 'x{y}z');
    assert.equal(obj.fileInfo.c[1].d, 2);
    assert.equal(terabox.extractBalancedJsonObject('nope', 'shareInfo'), null);
});

test('J/W2 terabox: extractSignInfo + findDlink + formatBytes', () => {
    const info = terabox.extractSignInfo(SHARE_PAGE);
    assert.equal(info.sign, '0464ad6a5d5937c27de5bab297a630501e7bce7d');
    assert.equal(info.timestamp, '1796106564');
    assert.ok(info.jsToken.startsWith('6F6832DB'));
    assert.equal(terabox.findDlink({ errno: 0, list: [{ dlink: 'https://dl.example.com/f.mp4' }] }, 0), 'https://dl.example.com/f.mp4');
    assert.equal(terabox.findDlink({ errno: 400310 }, 0), '');
    assert.equal(terabox.formatBytes(788493), '770.0 KB');
    assert.equal(terabox.formatBytes(5 * 1024 * 1024), '5.0 MB');
    assert.equal(terabox.formatBytes(0), '0 B');
});

function stubTeraboxFetch(downloadBody) {
    return async (url) => {
        const u = String(url);
        if (u.includes('/share/download')) {
            return { ok: true, json: async () => downloadBody };
        }
        return {
            ok: true,
            text: async () => SHARE_PAGE,
            headers: { getSetCookie: () => [] }
        };
    };
}

test('J/W2 terabox: verify_v2 wall → metadata card + share link, no fake link', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = stubTeraboxFetch({ errno: 400310, errmsg: 'need verify_v2' });
    try {
        const sock = makeSock();
        await terabox(sock, DM, makeMessage({ text: '.terabox https://1024terabox.com/s/16SoMuF1uIg1WAh-4VVAH7g' }), 'https://1024terabox.com/s/16SoMuF1uIg1WAh-4VVAH7g');
        const text = sock.lastText();
        assert.match(text, /mov_bbb\.mp4/);
        assert.match(text, /770\.0 KB/);
        assert.match(text, /যাচাই/);
        assert.match(text, /1024terabox\.com\/s\//);
        assert.ok(!sock._sent.some((s) => s.content.document), 'document পাঠানো যাবে না');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('J/W2 terabox: errno 0 + small file → document sent', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = stubTeraboxFetch({ errno: 0, dlink: [{ dlink: 'https://dl.example.com/mov_bbb.mp4' }] });
    try {
        const sock = makeSock();
        await terabox(sock, DM, makeMessage({ text: '.terabox https://1024terabox.com/s/16SoMuF1uIg1WAh-4VVAH7g' }), 'https://1024terabox.com/s/16SoMuF1uIg1WAh-4VVAH7g');
        const doc = sock._sent.find((s) => s.content.document);
        assert.ok(doc, 'document পাঠানো উচিত');
        assert.equal(doc.content.fileName, 'mov_bbb.mp4');
        assert.equal(doc.content.document.url, 'https://dl.example.com/mov_bbb.mp4');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('J/W2 terabox: bad link → usage; page fetch fail → error', async () => {
    const sock = makeSock();
    await terabox(sock, DM, makeMessage({ text: '.terabox' }), '');
    assert.match(sock.lastText(), /ব্যবহার/);
    const sock2 = makeSock();
    await terabox(sock2, DM, makeMessage({ text: '.terabox https://example.com/x' }), 'https://example.com/x');
    assert.match(sock2.lastText(), /ব্যবহার/);
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('net down'); };
    try {
        const sock3 = makeSock();
        await terabox(sock3, DM, makeMessage({ text: '.terabox https://1024terabox.com/s/abc' }), 'https://1024terabox.com/s/abc');
        assert.match(sock3.lastText(), /খোলা যায়নি/);
    } finally {
        globalThis.fetch = realFetch;
    }
});

// --- fakeff ----------------------------------------------------------------
test('J/W2 fakeff: deterministic per name+day, watermark top+bottom', () => {
    const a = fakeff.buildFakeCard('Prime', new Date(2026, 11, 1));
    const b = fakeff.buildFakeCard('Prime', new Date(2026, 11, 1));
    const c = fakeff.buildFakeCard('Prime', new Date(2026, 11, 2));
    const d = fakeff.buildFakeCard('Other', new Date(2026, 11, 1));
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.notEqual(a, d);
    assert.ok(a.startsWith('⚠️ *FAKE / মজার জন্য'));
    assert.match(a, /FAKE — আসল নয়, শুধু মজার জন্য বানানো/);
    assert.match(a, /FREE FIRE — Prime/);
    assert.match(a, /লেভেল: \d+/);
    assert.match(a, /K\/D: \d+\.\d+/);
});

test('J/W2 fakeff: command sends card; default name from sender', async () => {
    const sock = makeSock();
    await fakeff(sock, DM, makeMessage({ text: '.fakeff Boss', fromMe: false, participant: '8801911111111@s.whatsapp.net', remoteJid: DM }), 'Boss');
    assert.match(sock.lastText(), /FREE FIRE — Boss/);
    assert.match(sock.lastText(), /FAKE/);
    const sock2 = makeSock();
    await fakeff(sock2, DM, makeMessage({ text: '.fakeff', fromMe: false, participant: '8801911111111@s.whatsapp.net', remoteJid: DM }), '');
    assert.match(sock2.lastText(), /FREE FIRE — 8801911111111/);
});

// --- chinfo ----------------------------------------------------------------
test('J/W2 chinfo: parseChannelInput', () => {
    assert.deepEqual(chinfo.parseChannelInput('https://whatsapp.com/channel/0029VaXXXX'), { type: 'invite', key: '0029VaXXXX' });
    assert.deepEqual(chinfo.parseChannelInput('0029VaXXXXYYYY'), { type: 'invite', key: '0029VaXXXXYYYY' });
    assert.deepEqual(chinfo.parseChannelInput('120363012345678901@newsletter'), { type: 'jid', key: '120363012345678901@newsletter' });
    assert.equal(chinfo.parseChannelInput('short'), null);
    assert.equal(chinfo.parseChannelInput(''), null);
});

test('J/W2 chinfo: buildChannelInfoText renders all fields', () => {
    const text = chinfo.buildChannelInfoText({
        id: '120363012345678901@newsletter',
        name: 'Test Channel',
        subscribers: 1234,
        description: 'Hello world',
        creation_time: 1700000000,
        verification: { verified: true },
        invite: '0029VaXXXX'
    });
    assert.match(text, /Test Channel/);
    assert.match(text, /120363012345678901@newsletter/);
    assert.match(text, /1234/);
    assert.match(text, /ভেরিফায়েড/);
    assert.match(text, /Hello world/);
    assert.match(text, /whatsapp\.com\/channel\/0029VaXXXX/);
    assert.match(text, /তৈরি: /);
    const minimal = chinfo.buildChannelInfoText({ id: 'x@newsletter' });
    assert.match(minimal, /—/);
});

test('J/W2 chinfo: command with stubbed newsletterMetadata', async () => {
    const sock = makeSock({
        newsletterMetadata: async (type, key) => {
            assert.equal(type, 'invite');
            assert.equal(key, '0029VaXXXX');
            return { id: '120363012345678901@newsletter', name: 'C', subscribers: 5, description: 'd' };
        }
    });
    await chinfo(sock, DM, makeMessage({ text: '.chinfo https://whatsapp.com/channel/0029VaXXXX' }), 'https://whatsapp.com/channel/0029VaXXXX');
    assert.match(sock.lastText(), /চ্যানেল তথ্য/);
    const sock2 = makeSock({ newsletterMetadata: async () => null });
    await chinfo(sock2, DM, makeMessage({ text: '.chinfo 0029VaXXXX' }), '0029VaXXXX');
    assert.match(sock2.lastText(), /পাওয়া যায়নি/);
    const sock3 = makeSock({});
    await chinfo(sock3, DM, makeMessage({ text: '.chinfo 0029VaXXXX' }), '0029VaXXXX');
    assert.match(sock3.lastText(), /চ্যানেল তথ্য পড়া যায় না/);
});

// --- gjid / jid ------------------------------------------------------------
test('J/W2 gjid: group → JID + name; DM → groupOnly', async () => {
    const sock = makeSock();
    await gjid(sock, GROUP, makeMessage({ text: '.gjid', remoteJid: GROUP }));
    assert.match(sock.lastText(), new RegExp(GROUP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(sock.lastText(), /Test Group/);
    const sock2 = makeSock();
    await gjid(sock2, DM, makeMessage({ text: '.gjid', remoteJid: DM }));
    assert.match(sock2.lastText(), /শুধু গ্রুপে/);
});

test('J/W2 jid: sender / mentioned / quoted', async () => {
    const sock = makeSock();
    await jid(sock, GROUP, makeMessage({ text: '.jid', participant: '8801911111111@s.whatsapp.net', remoteJid: GROUP }));
    assert.match(sock.lastText(), /8801911111111@s\.whatsapp\.net/);
    const sock2 = makeSock();
    await jid(sock2, GROUP, makeMessage({ text: '.jid', participant: '8801911111111@s.whatsapp.net', remoteJid: GROUP, mentionedJid: ['8801922222222@s.whatsapp.net'] }));
    assert.match(sock2.lastText(), /8801922222222@s\.whatsapp\.net/);
    assert.match(sock2.lastText(), /মেনশন/);
    const sock3 = makeSock();
    await jid(sock3, GROUP, makeMessage({ text: '.jid', participant: '8801911111111@s.whatsapp.net', remoteJid: GROUP, quotedParticipant: '8801933333333@s.whatsapp.net' }));
    assert.match(sock3.lastText(), /8801933333333@s\.whatsapp\.net/);
    assert.match(sock3.lastText(), /রিপ্লাই/);
});
