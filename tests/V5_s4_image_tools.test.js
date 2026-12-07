'use strict';
/**
 * V5 §4 — .remini / .removebg + image toolbox (mocked network, no live I/O).
 *
 * কভার করে:
 *   - BUG #1: `.remini <URL>` স্ট্রিং-args (আগে args.join ছুড়ত);
 *     `.removebg <URL>` স্ট্রিং-args।
 *   - extractor: quoted / own-caption / ephemeral / view-once /
 *     document-image / URL / invalid-arg; reuploadRequest পাস হয়।
 *   - toolbox: `.t` → tool.js, M4.-টোকেন ডিস্কে লেখা হয়, ক্লিকে
 *     synthetic quoted-মেসেজে ছবি ফেরত আসে (Buffer mediaKey অক্ষত)।
 *   - error-mapping: 404/402/403/5xx → serverError (কখনো invalidImage
 *     নয়); TLS/SNI ব্যর্থতা (Railway 2026-12-02 EPROTO) → networkError।
 *   - Sharp লোকাল ফলব্যাক: প্রোভাইডার মৃত থাকলেও আপস্কেলড বাফার আসে;
 *     removebg লোকাল ফলব্যাকে একরঙা BG কাটে, ব্যস্ত BG সৎভাবে ব্যর্থ হয়।
 *   - outcome-লগ: usage/success-পথেও [remini]/[removebg]-লাইন আসে
 *     (আগে শুধু catch-এ লগ ছিল — Railway-নীরবতার কারণ)।
 *
 * Module-dependent (sharp/axios): না থাকলে exit 0 (SKIP)।
 */
let sharp;
try {
    sharp = require('sharp');
} catch {
    console.log('[V5_s4] skip: sharp not installed');
    process.exit(0);
}
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[V5_s4] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CHAT = '8801999999999@s.whatsapp.net';

// Provider-env পরিষ্কার — লোকাল ফলব্যাক-পথই পরীক্ষা হয় (চাবি থাকলে
// প্রোভাইডার-পথে যেত)।
for (const k of ['NEOXR_API_KEY', 'REMINI_API_KEY', 'REMINI_PROVIDER_URL', 'LEONARDO_API_KEY', 'REMOVEBG_PROVIDER_URL', 'REMOVEBG_PROVIDER_KEY']) delete process.env[k];
// Toolbox-টোকেন ফাইল: টেস্ট-অস্থায়ী (আসল data/mediaTokens.json নয়)।
const TOKEN_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'maya-v5s4-')), 'mediaTokens.json');
process.env.MEDIA_TOKEN_FILE = TOKEN_FILE;

const remini = require('../commands/remini');
const removebg = require('../commands/removebg');
const { extractImage, isValidUrl, isTlsError, argsToText } = require('../lib/media/extractImage');
const tool = require('../commands/tool');
const { MEDIA } = require('../lib/messageConfig');

const sent = [];
const relayed = [];
function makeSock(overrides = {}) {
    return {
        user: { id: '8801869332798@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent1' } };
        },
        async relayMessage(chatId, message, options) {
            relayed.push({ chatId, message, options });
            return { key: { id: 'relayed1' } };
        },
        async updateMediaMessage() { return {}; },
        ...overrides
    };
}
function lastContent() { return sent.length ? sent[sent.length - 1].content : {}; }
function lastText() {
    const c = lastContent();
    return typeof c.text === 'string' ? c.text : '';
}
function fakeMsg(message, extra = {}) {
    return {
        key: { remoteJid: CHAT, fromMe: false, id: 'm1', participant: '8801888888888@s.whatsapp.net' },
        pushName: 'Tester',
        message,
        ...extra
    };
}
const IMG_NODE = (extra = {}) => ({
    mimetype: 'image/jpeg',
    mediaKey: Buffer.from('0123456789abcdef0123456789abcdef'),
    fileSha256: Buffer.from('sha256sha256sha256sha256sha256sh'),
    fileEncSha256: Buffer.from('encsha256encsha256encsha256encsh'),
    directPath: '/direct/path.jpg',
    url: 'https://example.com/x.jpg',
    ...extra
});
async function solidBgPng() {
    return await sharp({ create: { width: 100, height: 80, channels: 3, background: { r: 255, g: 255, b: 255 } } })
        .composite([{ input: await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer(), left: 30, top: 25 }])
        .png().toBuffer();
}
async function noisePng() {
    const px = Buffer.from(Array.from({ length: 60 * 60 * 3 }, () => Math.floor(Math.random() * 256)));
    return await sharp(px, { raw: { width: 60, height: 60, channels: 3 } }).png().toBuffer();
}
function captureConsole() {
    const lines = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => { lines.push(a.join(' ')); };
    console.error = (...a) => { lines.push(a.join(' ')); };
    return { lines, restore() { console.log = origLog; console.error = origErr; } };
}

// --- ১. isValidUrl কঠোর (https: ছাড়া সব বাতিল) ---
test('isValidUrl: শুধু https: + hostname', () => {
    assert.equal(isValidUrl('https://example.com/image.jpg'), true);
    assert.equal(isValidUrl('http://example.com/image.jpg'), false);
    assert.equal(isValidUrl('ftp://example.com/image.jpg'), false);
    assert.equal(isValidUrl('not a url'), false);
    assert.equal(isValidUrl('https://'), false);
    assert.equal(isValidUrl(''), false);
});

test('argsToText: স্ট্রিং-args ও অ্যারে-args দুটোই', () => {
    assert.equal(argsToText(fakeMsg({ conversation: '.remini' }), 'https://example.com/a.jpg'), 'https://example.com/a.jpg');
    assert.equal(argsToText(fakeMsg({ conversation: '.remini' }), ['https://example.com/a.jpg']), 'https://example.com/a.jpg');
    assert.equal(argsToText(fakeMsg({ conversation: '.remini https://example.com/b.jpg' }), ''), 'https://example.com/b.jpg');
    assert.equal(argsToText(fakeMsg({ conversation: '.remini' }), ''), '');
});

// --- ২. extractor: সব ইনপুট-পথ ---
test('extractor: quoted imageMessage → buffer + reuploadRequest', async () => {
    const seen = [];
    const dl = async (dlMsg, type, _o, opts) => {
        seen.push({ dlMsg, type, opts });
        return Buffer.from('fake-image-bytes');
    };
    const sock = makeSock();
    const msg = fakeMsg({ extendedTextMessage: { text: '.remini', contextInfo: { quotedMessage: { imageMessage: IMG_NODE() }, stanzaId: 'q1', participant: '8801111111111@s.whatsapp.net' } } });
    const got = await extractImage(sock, msg, '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got.source, 'quoted');
    assert.equal(got.buffer.toString(), 'fake-image-bytes');
    assert.equal(got.mime, 'image/jpeg');
    assert.equal(seen.length, 1);
    assert.ok(seen[0].dlMsg.message.imageMessage, 'unwrapped imageMessage দেওয়া হয়');
    assert.equal(seen[0].opts.reuploadRequest, sock.updateMediaMessage, 'reuploadRequest পাস হয়');
    assert.equal(seen[0].dlMsg.key.id, 'q1');
});

test('extractor: own image + caption / ephemeral / view-once / document', async () => {
    const dl = async () => Buffer.from('img');
    const sock = makeSock();
    // নিজের ছবি (caption-সহ)
    let got = await extractImage(sock, fakeMsg({ imageMessage: { ...IMG_NODE(), caption: '.removebg' } }), '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got.source, 'own');
    // ephemeral-মোড়া quoted
    got = await extractImage(sock, fakeMsg({ extendedTextMessage: { text: '.remini', contextInfo: { quotedMessage: { ephemeralMessage: { message: { imageMessage: IMG_NODE() } } }, stanzaId: 'q2' } } }), '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got.source, 'quoted');
    // viewOnceMessageV2-মোড়া quoted
    got = await extractImage(sock, fakeMsg({ extendedTextMessage: { text: '.remini', contextInfo: { quotedMessage: { viewOnceMessageV2: { message: { imageMessage: IMG_NODE() } } }, stanzaId: 'q3' } } }), '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got.source, 'quoted');
    // image-as-documentMessage
    got = await extractImage(sock, fakeMsg({ extendedTextMessage: { text: '.removebg', contextInfo: { quotedMessage: { documentMessage: { mimetype: 'image/png', mediaKey: Buffer.from('k') } }, stanzaId: 'q4' } } }), '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got.source, 'quoted');
    assert.equal(got.mime, 'image/png');
    // non-image document → null
    got = await extractImage(sock, fakeMsg({ extendedTextMessage: { text: '.removebg', contextInfo: { quotedMessage: { documentMessage: { mimetype: 'application/pdf' } }, stanzaId: 'q5' } } }), '', { chatId: CHAT, downloadMediaMessage: dl });
    assert.equal(got, null);
});

test('extractor: direct URL / invalid-arg', async () => {
    const sock = makeSock();
    const png = await solidBgPng();
    const httpGet = async () => ({ status: 200, headers: { 'content-type': 'image/png' }, data: png });
    const got = await extractImage(sock, fakeMsg({ conversation: '.remini https://example.com/a.png' }), 'https://example.com/a.png', { chatId: CHAT, httpGet });
    assert.equal(got.source, 'url');
    assert.ok(got.buffer.equals(png));
    const bad = await extractImage(sock, fakeMsg({ conversation: '.remini hello' }), 'hello', { chatId: CHAT });
    assert.deepEqual(bad, { error: 'invalid-arg' });
    const badCt = await extractImage(sock, fakeMsg({ conversation: '.remini' }), 'https://example.com/a.html', {
        chatId: CHAT,
        httpGet: async () => ({ status: 200, headers: { 'content-type': 'text/html' }, data: Buffer.from('<html>') })
    }).catch((e) => e);
    assert.equal(badCt.code, 'invalid-image');
});

// --- ৩. BUG #1: `.remini <URL>` স্ট্রিং-args ---
test('remini string-args URL: আগে args.join ছুড়ত — এখন ছবি ফেরে (Sharp ফলব্যাক)', async () => {
    sent.length = 0;
    const png = await solidBgPng();
    const sock = makeSock();
    const cap = captureConsole();
    try {
        await remini.reminiCommand(sock, CHAT, fakeMsg({ conversation: '.remini https://example.com/a.png' }), 'https://example.com/a.png', {
            httpGet: async () => ({ status: 200, headers: { 'content-type': 'image/png' }, data: png })
        });
    } finally { cap.restore(); }
    const c = lastContent();
    assert.ok(Buffer.isBuffer(c.image), 'image পাঠানো হয়');
    assert.ok(String(c.caption || '').includes(MEDIA.remini.success), 'success-ক্যাপশন');
    const meta = await sharp(c.image).metadata();
    assert.equal(meta.width, 200, 'Lanczos 2x আপস্কেল (100→200)');
    assert.ok(cap.lines.some((l) => l.includes('[remini] outcome=sent')), 'outcome=sent লগ হয়');
});

test('remini: প্রোভাইডার TLS-ব্যর্থ হলেও Sharp ফলব্যাকে ছবি ফেরে', async () => {
    sent.length = 0;
    const png = await solidBgPng();
    const sock = makeSock();
    process.env.REMINI_PROVIDER_URL = 'https://dead.invalid/remini?image={url}&apikey={key}';
    const tlsErr = new Error('write EPROTO 123: error:0A000152:SSL routines:ssl3_read_bytes:sslv3 alert handshake failure (SSL alert number 112)');
    tlsErr.code = 'EPROTO';
    try {
        await remini.reminiCommand(sock, CHAT, fakeMsg({ conversation: '.remini https://example.com/a.png' }), 'https://example.com/a.png', {
            httpGet: async (url) => {
                if (String(url).includes('dead.invalid')) throw tlsErr;
                return { status: 200, headers: { 'content-type': 'image/png' }, data: png };
            }
        });
    } finally { delete process.env.REMINI_PROVIDER_URL; }
    const c = lastContent();
    assert.ok(Buffer.isBuffer(c.image), 'TLS-ব্যর্থতার পরেও লোকাল ছবি ফেরে');
});

test('removebg string-args URL: লোকাল ফলব্যাকে স্বচ্ছ PNG ফেরে', async () => {
    sent.length = 0;
    const png = await solidBgPng();
    const sock = makeSock();
    await removebg(sock, CHAT, fakeMsg({ conversation: '.removebg https://example.com/a.png' }), 'https://example.com/a.png', {
        httpGet: async () => ({ status: 200, headers: { 'content-type': 'image/png' }, data: png })
    });
    const c = lastContent();
    assert.ok(Buffer.isBuffer(c.image), 'image পাঠানো হয়');
    const meta = await sharp(c.image).metadata();
    assert.equal(meta.hasAlpha, true, 'আলফা-সহ PNG');
    const raw = await sharp(c.image).ensureAlpha().raw().toBuffer();
    assert.equal(raw[3], 0, 'কোণার ব্যাকগ্রাউন্ড স্বচ্ছ');
});

test('removebg: ছবি না-থাকলে usage + outcome-লগ (Railway-নীরবতার ফিক্স)', async () => {
    sent.length = 0;
    const sock = makeSock();
    const cap = captureConsole();
    try {
        await removebg(sock, CHAT, fakeMsg({ conversation: '.removebg' }), '', {
            downloadMediaMessage: async () => { throw new Error('should not be called'); }
        });
    } finally { cap.restore(); }
    assert.ok(lastText().includes('ব্যবহার'), 'usage-কার্ড');
    assert.ok(cap.lines.some((l) => l.includes('[removebg] outcome=usage')), 'usage-পথেও লগ হয়');
});

test('removebg local fallback: ব্যস্ত ব্যাকগ্রাউন্ড সৎভাবে ব্যর্থ (ভাঙা ছবি নয়)', async () => {
    const noise = await noisePng();
    await assert.rejects(removebg.removeBgLocalSharp(noise), /local-matting-unsuitable/);
});

// --- ৪. error-mapping: 404/TLS কখনো invalidImage নয় ---
test('error-mapping: 404/402/403/5xx → serverError; TLS → networkError', () => {
    assert.equal(removebg.mapRemovebgError({ response: { status: 404 }, message: 'x' }), MEDIA.removebg.serverError);
    assert.equal(removebg.mapRemovebgError({ response: { status: 402 }, message: 'x' }), MEDIA.removebg.serverError);
    assert.equal(removebg.mapRemovebgError({ response: { status: 503 }, message: 'x' }), MEDIA.removebg.serverError);
    assert.notEqual(removebg.mapRemovebgError({ response: { status: 404 }, message: 'x' }), MEDIA.removebg.invalidImage);
    assert.equal(remini.mapReminiError({ response: { status: 404 }, message: 'x' }), MEDIA.remini.serverError);
    assert.notEqual(remini.mapReminiError({ response: { status: 404 }, message: 'x' }), MEDIA.remini.invalidImage);
    // Railway 2026-12-02 07:05-এর verbatim TLS-এরর
    const tls = new Error('write EPROTO 123456: error:0A000152:SSL routines:ssl3_read_bytes:tlsv1 unrecognized name (SSL alert number 112)');
    tls.code = 'EPROTO';
    assert.equal(remini.mapReminiError(tls), MEDIA.remini.networkError);
    assert.equal(removebg.mapRemovebgError(tls), MEDIA.removebg.networkError);
    assert.notEqual(remini.mapReminiError(tls), MEDIA.remini.invalidImage);
    assert.equal(isTlsError(tls), true);
    assert.equal(isTlsError({ message: 'boom' }), false);
    assert.equal(isTlsError({ code: 'EPROTO', message: 'x' }), true);
    // পুরোনো পিন অক্ষত
    assert.equal(removebg.mapRemovebgError({ response: { status: 400 }, message: 'x' }), MEDIA.removebg.invalidImage);
    assert.equal(removebg.mapRemovebgError({ response: { status: 500 }, message: 'x' }), MEDIA.removebg.serverError);
});

// --- ৫. toolbox: `.t` → tool.js, M4.-টোকেন ডিস্কে, ক্লিকে ছবি ফেরে ---
test('toolbox: `.t` রিপ্লাই → M4.-বাটন; টোকেন ডিস্কে লেখা; ক্লিকে synthetic quoted', async () => {
    sent.length = 0;
    relayed.length = 0;
    const sock = makeSock();
    const imgMsg = fakeMsg({
        extendedTextMessage: {
            text: '.t',
            contextInfo: { quotedMessage: { imageMessage: IMG_NODE() }, stanzaId: 'q9', participant: '8801111111111@s.whatsapp.net' }
        }
    });
    await tool(sock, CHAT, imgMsg);
    // sendInteractiveCard আসল interactive-পথে relayMessage দিয়ে পাঠায়
    // (relayMessage না-থাকলে image+caption ফলব্যাক)।
    assert.equal(relayed.length, 1, 'interactive-কার্ড relay হয়');
    const cardJson = JSON.stringify(relayed[0].message, (k, v) => Buffer.isBuffer(v) ? '<BUF>' : v);
    const m = cardJson.match(/\.t removebg (M4\.[0-9a-f]{16})/);
    assert.ok(m, 'removebg-বাটনে M4.-টোকেন থাকে: ' + cardJson.slice(0, 300));
    const token = m[1];
    // ডিস্কে লেখা হয়েছে (রিস্টার্ট-সেফ)
    const stored = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    assert.ok(stored.tokens.some((t) => t.id === token), 'টোকেন ডিস্ক-ফাইলে আছে');
    // Buffer mediaKey round-trip অক্ষত
    const resolved = tool.resolveToolToken(token);
    assert.ok(Buffer.isBuffer(resolved.mediaMsg.imageMessage.mediaKey), 'mediaKey Buffer হিসেবে ফেরে');
    assert.equal(resolved.stanzaId, 'q9');
    // ক্লিক: remini/removebg-কে স্টাব করে synthetic quoted যাচাই
    const reminiPath = require.resolve('../commands/remini');
    const removebgPath = require.resolve('../commands/removebg');
    const seenClicks = [];
    const stub = (label) => async (s, c, synMsg, args) => {
        seenClicks.push({ label, synMsg, args });
        await s.sendMessage(c, { text: 'stubbed-' + label }, { quoted: synMsg });
    };
    const prevRemini = require.cache[reminiPath];
    const prevRemovebg = require.cache[removebgPath];
    require.cache[reminiPath] = { exports: { reminiCommand: stub('remini') } };
    require.cache[removebgPath] = { exports: stub('removebg') };
    try {
        sent.length = 0;
        await tool(sock, CHAT, fakeMsg({ conversation: '.t removebg ' + token }));
    } finally {
        if (prevRemini) require.cache[reminiPath] = prevRemini; else delete require.cache[reminiPath];
        if (prevRemovebg) require.cache[removebgPath] = prevRemovebg; else delete require.cache[removebgPath];
    }
    assert.equal(seenClicks.length, 1, 'ক্লিক removebg-কে ডাকে');
    const q = seenClicks[0].synMsg.message.extendedTextMessage.contextInfo.quotedMessage;
    assert.ok(q.imageMessage, 'synthetic quoted-এ ছবি ফেরে');
    assert.equal(seenClicks[0].synMsg.message.extendedTextMessage.contextInfo.stanzaId, 'q9');
});

test('toolbox: ভুল/মেয়াদোত্তীর্ণ টোকেনে ২৪-ঘণ্টা মেয়াদের বার্তা', async () => {
    sent.length = 0;
    const sock = makeSock();
    await tool(sock, CHAT, fakeMsg({ conversation: '.t removebg M4.0000000000000000' }));
    assert.ok(lastText().includes('২৪ ঘণ্টা'), 'মেয়াদ-বার্তায় ২৪ ঘণ্টা');
});

// --- ৬. Sharp লোকাল ফলব্যাক সরাসরি ---
test('enhanceLocalSharp: প্রোভাইডার ছাড়াই 2x আপস্কেলড বাফার', async () => {
    const png = await solidBgPng();
    const out = await remini.enhanceLocalSharp(png);
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 200);
    assert.equal(meta.height, 160);
});
