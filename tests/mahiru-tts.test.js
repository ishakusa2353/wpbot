'use strict';
/**
 * Maya Shotfix-22 — Mahiru TTS ফলব্যাক পরীক্ষা।
 *   lib/mahiruAI.js (TTS-only): সাফল্য, HTTP-এরর (JSON/নন-JSON বডি),
 *   খালি অডিও, নেটওয়ার্ক-এরর মোড়ানো, env বেস-URL, খালি টেক্সট, ভয়েস,
 *   mimeType পাস-থ্রু/ডিফল্ট।
 *   commands/tts2.js: Google ব্যর্থ → Mahiru সফল → অডিও ফাইল; Google সফল →
 *   Mahiru ডাকা হয় না; দুটোই ব্যর্থ → এরর-রিপ্লাই; খালি → usage;
 *   ১০০০+ অক্ষর → Mahiru বডি ≤ ১০০০ + ছাঁটাই-নোট।
 *   ডিজাইন: fake sock + stubbed globalThis.fetch; কোনো আসল নেটওয়ার্ক নেই,
 *   কোনো আসল চাবি নেই। লাইভ টেস্ট শুধু MAHIRU_LIVE_TEST=1 হলে চলে।
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-mahiru-tts-'));
fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
process.chdir(TMP);

const CMD = path.join(__dirname, '..', 'commands');
const LIB = path.join(__dirname, '..', 'lib');
const tts2Cmd = require(path.join(CMD, 'tts2.js'));
const mahiruAI = require(path.join(LIB, 'mahiruAI.js'));

const BOT_JID = '8801869332798@s.whatsapp.net';
const MEMBER_JID = '8801222222222@s.whatsapp.net';

function makeSock() {
    const calls = [];
    return {
        user: { id: '8801869332798:1@s.whatsapp.net', lid: '214401160331317@lid' },
        calls,
        sendMessage: async (jid, content) => { calls.push({ kind: 'send', jid, content }); return { key: { id: 'MTT' } }; }
    };
}
function makeMessage({ chatId, sender, text }) {
    return { key: { remoteJid: chatId, id: 'MSG1', fromMe: false, participant: sender }, message: { conversation: text } };
}
function sends(sock) { return sock.calls.filter((c) => c.kind === 'send'); }
function lastText(sock) {
    const list = sends(sock);
    const last = list[list.length - 1];
    return last ? String(last.content.text || '') : '';
}

const realFetch = globalThis.fetch;
function stubFetch(handler) { globalThis.fetch = handler; }
function restoreFetch() { globalThis.fetch = realFetch; }

const FAKE_WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(100, 0x01)]);
function wavResponse(buf, contentType = 'audio/wav') {
    return {
        ok: true, status: 200,
        headers: { get: (name) => String(name).toLowerCase() === 'content-type' ? contentType : null },
        json: async () => { throw new Error('not json'); },
        text: async () => buf.toString('utf8'),
        arrayBuffer: async () => Uint8Array.from(buf).buffer
    };
}
function errorResponse(status, body, contentType = 'application/json') {
    return {
        ok: false, status,
        headers: { get: (name) => String(name).toLowerCase() === 'content-type' ? contentType : null },
        json: async () => JSON.parse(body),
        text: async () => body,
        arrayBuffer: async () => Uint8Array.from(Buffer.from(body)).buffer
    };
}

const G = '120363200000901@g.us';

// ---- lib/mahiruAI.js ----
test('mahiru-tts lib: সাফল্য — WAV বাইট + mimeType; POST /api/tts; টেক্সট URL-এ নেই', async () => {
    try {
        let seen = null;
        stubFetch(async (url, options) => {
            seen = { url: String(url), options };
            return wavResponse(FAKE_WAV);
        });
        const res = await mahiruAI.synthesizeWithMahiruAI('আমি মায়া');
        assert.ok(Buffer.isBuffer(res.audio));
        assert.equal(res.audio.length, FAKE_WAV.length);
        assert.equal(res.mimeType, 'audio/wav');
        assert.ok(seen.url.endsWith('/api/tts'), 'URL /api/tts দিয়ে শেষ হওয়ার কথা: ' + seen.url);
        assert.equal(seen.options.method, 'POST');
        assert.equal(seen.options.headers.Accept, 'audio/wav');
        const body = JSON.parse(seen.options.body);
        assert.equal(body.text, 'আমি মায়া');
        assert.equal(body.voice, 'Aoede');
        assert.ok(!seen.url.includes('আমি'), 'টেক্সট URL-এ থাকা যাবে না');
    } finally {
        restoreFetch();
    }
});

test('mahiru-tts lib: ভয়েস প্যারামিটার + mimeType পাস-থ্রু + কনটেন্ট-টাইপ না থাকলে ডিফল্ট', async () => {
    try {
        let seenBody = null;
        stubFetch(async (url, options) => {
            seenBody = JSON.parse(options.body);
            return wavResponse(FAKE_WAV, 'audio/x-wav');
        });
        const res = await mahiruAI.synthesizeWithMahiruAI('hello', 'Kore');
        assert.equal(seenBody.voice, 'Kore');
        assert.equal(res.mimeType, 'audio/x-wav');
        stubFetch(async () => ({
            ok: true, status: 200, headers: { get: () => null },
            text: async () => '', arrayBuffer: async () => Uint8Array.from(FAKE_WAV).buffer
        }));
        const res2 = await mahiruAI.synthesizeWithMahiruAI('hello');
        assert.equal(res2.mimeType, 'audio/wav');
    } finally {
        restoreFetch();
    }
});

test('mahiru-tts lib: HTTP-এরর JSON বডি — বিস্তারিতসহ throw; নন-JSON বডি — raw টেক্সটসহ throw', async () => {
    try {
        stubFetch(async () => errorResponse(500, JSON.stringify({ error: 'সার্ভার ব্যস্ত' })));
        await assert.rejects(
            () => mahiruAI.synthesizeWithMahiruAI('hello'),
            (e) => /HTTP 500/.test(e.message) && /সার্ভার ব্যস্ত/.test(e.message)
        );
        stubFetch(async () => errorResponse(503, 'Service Unavailable', 'text/plain'));
        await assert.rejects(
            () => mahiruAI.synthesizeWithMahiruAI('hello'),
            (e) => /HTTP 503/.test(e.message) && /Service Unavailable/.test(e.message)
        );
    } finally {
        restoreFetch();
    }
});

test('mahiru-tts lib: খালি অডিও throw; খালি টেক্সট throw; নেটওয়ার্ক-এরর মোড়ানো', async () => {
    try {
        stubFetch(async () => wavResponse(Buffer.alloc(0)));
        await assert.rejects(
            () => mahiruAI.synthesizeWithMahiruAI('hello'),
            /empty audio/
        );
        await assert.rejects(() => mahiruAI.synthesizeWithMahiruAI('   '), /Missing text/);
        await assert.rejects(() => mahiruAI.synthesizeWithMahiruAI(''), /Missing text/);
        stubFetch(async () => { throw new Error('net down'); });
        await assert.rejects(
            () => mahiruAI.synthesizeWithMahiruAI('hello'),
            (e) => /network error/.test(e.message) && /\/api\/tts/.test(e.message) && /net down/.test(e.message)
        );
    } finally {
        restoreFetch();
    }
});

test('mahiru-tts lib: env বেস-URL ওভাররাইড (MAHIRU_AI_API_URL)', async () => {
    const saved = process.env.MAHIRU_AI_API_URL;
    try {
        process.env.MAHIRU_AI_API_URL = 'https://example.invalid';
        let seenUrl = '';
        stubFetch(async (url) => { seenUrl = String(url); return wavResponse(FAKE_WAV); });
        await mahiruAI.synthesizeWithMahiruAI('hello');
        assert.ok(seenUrl.startsWith('https://example.invalid/api/tts'), seenUrl);
        assert.equal(mahiruAI.getApiBase(), 'https://example.invalid');
        delete process.env.MAHIRU_AI_API_URL;
        assert.equal(mahiruAI.getApiBase(), 'https://mahiru-shiina-ai.vercel.app');
    } finally {
        if (saved === undefined) delete process.env.MAHIRU_AI_API_URL;
        else process.env.MAHIRU_AI_API_URL = saved;
        restoreFetch();
    }
});

// ---- commands/tts2.js ----
test('tts2: Google ব্যর্থ → Mahiru সফল → অডিও ফাইল (ptt নয়, maya-tts.wav)', async () => {
    try {
        let mahiruCalls = 0;
        stubFetch(async (url) => {
            const u = String(url);
            if (u.includes('translate_tts')) throw new Error('Google down');
            if (u.includes('/api/tts')) { mahiruCalls += 1; return wavResponse(FAKE_WAV); }
            throw new Error('unexpected url: ' + u);
        });
        const s = makeSock();
        await tts2Cmd(s, G, makeMessage({ chatId: G, sender: MEMBER_JID, text: '.tts2 bn আমি মায়া' }), 'bn আমি মায়া');
        assert.equal(mahiruCalls, 1, 'Mahiru ঠিক একবার ডাকা হওয়ার কথা');
        const audio = sends(s).find((c) => c.content.audio);
        assert.ok(audio, 'অডিও ফাইল পাঠানো হয়নি');
        assert.equal(audio.content.mimetype, 'audio/wav');
        assert.equal(audio.content.fileName, 'maya-tts.wav');
        assert.equal(audio.content.ptt, false);
        assert.ok(!/ভুল হয়েছে/.test(lastText(s)), 'ফলব্যাক সফল হলে এরর-রিপ্লাই আসা যাবে না');
    } finally {
        restoreFetch();
    }
});

test('tts2: Google সফল → Mahiru একবারও ডাকা হয় না (ptt ভয়েস নোট অপরিবর্তিত)', async () => {
    try {
        let mahiruCalls = 0;
        stubFetch(async (url) => {
            const u = String(url);
            if (u.includes('/api/tts')) { mahiruCalls += 1; return wavResponse(FAKE_WAV); }
            return wavResponse(Buffer.from('fake-mp3'));
        });
        const s = makeSock();
        await tts2Cmd(s, G, makeMessage({ chatId: G, sender: MEMBER_JID, text: '.tts2 bn আমি মায়া' }), 'bn আমি মায়া');
        assert.equal(mahiruCalls, 0, 'Google সফল হলে Mahiru ডাকা যাবে না');
        const audio = sends(s).find((c) => c.content.audio);
        assert.ok(audio, 'অডিও পাঠানো হয়নি');
        assert.equal(audio.content.mimetype, 'audio/mpeg');
        assert.equal(audio.content.ptt, true);
    } finally {
        restoreFetch();
    }
});

test('tts2: দুটোই ব্যর্থ → আগের এরর-রিপ্লাই (MODERATION.fail.action)', async () => {
    try {
        stubFetch(async (url) => {
            const u = String(url);
            if (u.includes('translate_tts')) throw new Error('Google down');
            if (u.includes('/api/tts')) return errorResponse(500, JSON.stringify({ error: 'সার্ভার ব্যস্ত' }));
            throw new Error('unexpected url: ' + u);
        });
        const s = makeSock();
        await tts2Cmd(s, G, makeMessage({ chatId: G, sender: MEMBER_JID, text: '.tts2 bn আমি মায়া' }), 'bn আমি মায়া');
        assert.ok(!sends(s).some((c) => c.content.audio), 'দুটোই ব্যর্থ হলে অডিও পাঠানো যাবে না');
        assert.match(lastText(s), /কিছু একটা ভুল হয়েছে/);
    } finally {
        restoreFetch();
    }
});

test('tts2: খালি টেক্সট → usage (Mahiru ডাকা হয় না)', async () => {
    try {
        let mahiruCalls = 0;
        stubFetch(async (url) => {
            if (String(url).includes('/api/tts')) mahiruCalls += 1;
            return wavResponse(FAKE_WAV);
        });
        const s = makeSock();
        await tts2Cmd(s, G, makeMessage({ chatId: G, sender: MEMBER_JID, text: '.tts2' }), '');
        assert.equal(mahiruCalls, 0);
        assert.match(lastText(s), /ব্যবহার/);
    } finally {
        restoreFetch();
    }
});

test('tts2: ১০০০+ অক্ষর → Mahiru বডি ≤ ১০০০ অক্ষর + ছাঁটাই-নোট', async () => {
    try {
        let bodyText = '';
        stubFetch(async (url, options) => {
            const u = String(url);
            if (u.includes('translate_tts')) throw new Error('Google down');
            if (u.includes('/api/tts')) { bodyText = JSON.parse(options.body).text; return wavResponse(FAKE_WAV); }
            throw new Error('unexpected url: ' + u);
        });
        const s = makeSock();
        const longText = 'অ'.repeat(1500);
        await tts2Cmd(s, G, makeMessage({ chatId: G, sender: MEMBER_JID, text: '.tts2 bn ' + longText }), 'bn ' + longText);
        assert.ok([...bodyText].length <= 1000, 'Mahiru বডি ১০০০ অক্ষরের বেশি: ' + [...bodyText].length);
        assert.equal([...bodyText].length, 1000);
        const audio = sends(s).find((c) => c.content.audio);
        assert.ok(audio, 'অডিও ফাইল পাঠানো হয়নি');
        assert.match(lastText(s), /১০০০/);
    } finally {
        restoreFetch();
    }
});

// ---- লাইভ (শুধু MAHIRU_LIVE_TEST=1) ----
test('mahiru-tts LIVE: আসল /api/tts থেকে WAV আসে', { skip: process.env.MAHIRU_LIVE_TEST !== '1' }, async () => {
    const res = await mahiruAI.synthesizeWithMahiruAI('আমি মায়া');
    assert.ok(res.audio.length > 1000, 'লাইভ WAV খুব ছোট: ' + res.audio.length);
    assert.match(res.mimeType, /wav/);
});
