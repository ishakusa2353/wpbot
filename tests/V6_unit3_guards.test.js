'use strict';
/**
 * v6.0 Unit 3 — post-parse empty guards (tests/V6_unit3_guards.test.js).
 *
 * গর্ত (v6.0 অডিট §2): খালি `.video`/`.play`-র গার্ড আগেই ছিল, কিন্তু
 * ফ্ল্যাগ-শুধু ইনপুট ফসকে যেত — `.vd 720p` → query `"720p"`,
 * `.pl ptt` → `"ptt"` — ডাউনলোড ইঞ্জিন ওই শব্দটাই খুঁজত।
 * এই ফাইল পিন করে:
 *  - queryGuard ম্যাট্রিক্স (ফ্ল্যাগ-শুধু true, আসল নাম false)।
 *  - কমান্ড-স্তরে: ফ্ল্যাগ-শুধু ইনপুটে ঠিক একটা usage কার্ড, কোনো
 *    ইঞ্জিন-কল নয় (relay/upload শূন্য); আসল নামে গার্ড পেরিয়ে
 *    ইঞ্জিনে পৌঁছায় (stub ছোঁড়া 'ENGINE-REACHED' বার্তায় আসে)।
 * লাইভ নেটওয়ার্ক নেই: video-তে _setTestDeps, play-তে Module._load
 * দিয়ে mediaResolve স্টাব করা।
 */
process.env.CI = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const { isFlagOnlyQuery } = require('../lib/media/queryGuard');
const videoCommand = require('../commands/video');

// play.js লোডের সময় mediaResolve স্টাব করি — pass-through টেস্টে
// searchYouTube 'ENGINE-REACHED' ছুঁড়বে (লাইভ নেটওয়ার্ক নয়)।
const origLoad = Module._load;
const stubMediaResolve = {
    WAVE_PROVIDER_NAMES: ['Samplecut', 'YtDlp'],
    TAIL_PROVIDER_NAMES: ['FormatAPI', 'JioSaavn', 'SoundCloud', 'Innertube'],
    WAVE_TIMEOUT_MS: 30000,
    TAIL_TIMEOUT_MS: [20000, 12000, 40000, 20000],
    clearMediaResolveCaches: () => {},
    normalizeSearchItem: (x) => x,
    searchYouTube: async () => { throw new Error('ENGINE-REACHED'); },
    resolveAudio: async () => { throw new Error('ENGINE-REACHED'); },
    truncateBalanced: (s, n) => String(s || '').slice(0, n),
};
Module._load = function (request, parent, isMain) {
    if (request === '../lib/mediaResolve') return stubMediaResolve;
    return origLoad.call(this, request, parent, isMain);
};
const playCommand = require('../commands/play');
Module._load = origLoad;

function mockSock() {
    const calls = { sendMessage: [], relayMessage: [], uploads: 0 };
    let n = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            calls.sendMessage.push({ chatId, content, opts });
            return { key: { id, remoteJid: chatId } };
        },
        relayMessage: async (chatId, message, opts) => {
            calls.relayMessage.push({ chatId, message, opts });
            return { key: { id: `relay-${++n}` } };
        },
        waUploadToServer: async () => {
            calls.uploads += 1;
            return { mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' };
        },
    };
    return { sock, calls };
}

function mockMessage(text) {
    return {
        key: { remoteJid: 'v6guard@s.whatsapp.net', id: 'msg-1', fromMe: false },
        message: { conversation: text },
    };
}

function sentTexts(calls) {
    return calls.sendMessage.map((c) => String(c.content?.text || ''));
}

// ---------------------------------------------------------------------------
// ১. queryGuard ম্যাট্রিক্স
// ---------------------------------------------------------------------------
test('V6/3.1: isFlagOnlyQuery — ফ্ল্যাগ-শুধু true, আসল নাম/URL false', () => {
    // ফ্ল্যাগ-শুধু
    for (const q of ['', '   ', '720p', '720P', '1080p', '1440p', 'doc', 'file', 'hd',
        'formats', 'doc 720p', '720p doc', '1080p doc', 'ptt', 'voice', 'vn',
        'search', 'find', 'list', 'খোঁজ', 'mp3', 'ptt doc', 'search 720p']) {
        assert.equal(isFlagOnlyQuery(q), true, JSON.stringify(q));
    }
    // আসল query — গার্ড পেরোবে
    for (const q of ['Banjaara', '720p Banjaara', 'Banjaara 720p', 'ptt paisa',
        'paisa ptt', 'doc paisa', 'search Banjaara',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'M4.abc123def456',
        '720p song', 'formats video']) {
        assert.equal(isFlagOnlyQuery(q), false, JSON.stringify(q));
    }
});

// ---------------------------------------------------------------------------
// ২. .video / .vd — ফ্ল্যাগ-শুধু → একটা usage কার্ড, ইঞ্জিন-কল শূন্য
// ---------------------------------------------------------------------------
test('V6/3.2: .vd ফ্ল্যাগ-শুধু → usage কার্ড, কোনো relay/upload নয়', async () => {
    const cases = ['.vd 720p', '.vd doc', '.vd formats', '.vd search', '.video 1080p doc', '.vd 1440p', '.vd hd', '.vd'];
    for (let i = 0; i < cases.length; i++) {
        const { sock, calls } = mockSock();
        await videoCommand(sock, `v6-guard-v-${i}@s.whatsapp.net`, mockMessage(cases[i]));
        assert.equal(calls.sendMessage.length, 1, `${cases[i]}: ঠিক একটা send`);
        assert.ok(sentTexts(calls)[0].includes('ʏᴛ ᴠɪᴅᴇᴏ ꜱᴛᴜᴅɪᴏ'), `${cases[i]}: usage কার্ড`);
        assert.equal(calls.relayMessage.length, 0, `${cases[i]}: relay নয়`);
        assert.equal(calls.uploads, 0, `${cases[i]}: upload নয়`);
    }
});

// ---------------------------------------------------------------------------
// ৩. .video — আসল নাম গার্ড পেরিয়ে ইঞ্জিনে পৌঁছায়
// ---------------------------------------------------------------------------
test('V6/3.3: .video 720p Banjaara — গার্ড পেরিয়ে searchPreview-এ পৌঁছায়', async () => {
    const { sock, calls } = mockSock();
    videoCommand._setTestDeps({
        searchPreview: async () => { throw new Error('ENGINE-REACHED'); },
    });
    try {
        await videoCommand(sock, 'v6-guard-v-pass@s.whatsapp.net', mockMessage('.video 720p Banjaara'));
    } finally {
        videoCommand._clearTestDeps();
    }
    const texts = sentTexts(calls);
    assert.ok(texts.some((t) => t.includes('ENGINE-REACHED')), 'ইঞ্জিনে পৌঁছেছে (stub এরর বার্তায়)');
    assert.ok(!texts.some((t) => t.includes('ʏᴛ ᴠɪᴅᴇᴏ ꜱᴛᴜᴅɪᴏ')), 'usage কার্ড নয়');
});

// ---------------------------------------------------------------------------
// ৪. .play / .pl — ফ্ল্যাগ-শুধু → একটা usage কার্ড
// ---------------------------------------------------------------------------
test('V6/3.4: .pl ফ্ল্যাগ-শুধু → usage কার্ড, কোনো relay নয়', async () => {
    const cases = ['.pl ptt', '.pl doc', '.pl search', '.play mp3', '.pl 720p', '.pl voice', '.pl vn', '.pl'];
    for (let i = 0; i < cases.length; i++) {
        const { sock, calls } = mockSock();
        await playCommand(sock, `v6-guard-p-${i}@s.whatsapp.net`, mockMessage(cases[i]));
        assert.equal(calls.sendMessage.length, 1, `${cases[i]}: ঠিক একটা send`);
        assert.ok(sentTexts(calls)[0].includes('ᴍᴜꜱɪᴄ ꜱᴛᴜᴅɪᴏ'), `${cases[i]}: usage কার্ড`);
        assert.equal(calls.relayMessage.length, 0, `${cases[i]}: relay নয়`);
    }
});

// ---------------------------------------------------------------------------
// ৫. .play — আসল নাম গার্ড পেরিয়ে রিজল্ভারে পৌঁছায়
// ---------------------------------------------------------------------------
test('V6/3.5: .pl ptt paisa — গার্ড পেরিয়ে searchYouTube-এ পৌঁছায়', async (t) => {
    playCommand.clearPlayCaches();
    const { sock, calls } = mockSock();
    await playCommand(sock, 'v6-guard-p-pass@s.whatsapp.net', mockMessage('.pl ptt paisa'));
    const texts = sentTexts(calls);
    assert.ok(texts.some((x) => x.includes('ENGINE-REACHED')), 'ইঞ্জিনে পৌঁছেছে (stub এরর বার্তায়)');
    assert.ok(!texts.some((x) => x.includes('ᴍᴜꜱɪᴄ ꜱᴛᴜᴅɪᴏ')), 'usage কার্ড নয়');
});
