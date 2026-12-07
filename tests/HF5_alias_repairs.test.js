'use strict';
/**
 * HF5 (Step 1 §1.4) — alias repairs.
 *   - `.emix` → `.emojimix`, `.trt` → `.translate`, `.ttt` → `.tictactoe`,
 *     `.guess` → `.hangman`, `.answer` → `.trivia` (SHORT_CMD_ALIASES).
 *   - মৃত `.st` + `.status` KNOWN_BUILTIN_CMDS থেকে বাদ (কোনো ফাইল/শাখা
 *     নেই — শুধু তালিকায় ছিল; সংখ্যা-পিন S6/e1 ও S6/f-এ 85 → 83)।
 *   - `.simage` সিগনেচার-ফিক্স (sock, chatId, message) + ক্যাটালগ-বাক্য।
 *   - 3D textmaker: main.js ডিসপ্যাচার + q-পার্সিং-ফিক্স।
 *   - `.hangman` / `.trivia`: execMod-resolvable *Command এক্সপোর্ট।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const simage = require('../commands/simage');
const textmaker = require('../commands/textmaker');
const hangman = require('../commands/hangman');
const trivia = require('../commands/trivia');
const { getCatalogMessage } = require('../lib/messageConfig');

const CHAT = '8801869332798@s.whatsapp.net';
function fakeSock(captured) {
    return {
        sendMessage: async (_chatId, payload) => {
            captured.push(payload);
            return { key: { id: 'fake-' + captured.length } };
        }
    };
}
function fakeMsgNoQuote(text = '.simage') {
    return {
        key: { remoteJid: CHAT, fromMe: true, id: 'm1' },
        message: { conversation: text }
    };
}
function fakeMsgWithQuote(quoted, text = '.simage') {
    return {
        key: { remoteJid: CHAT, fromMe: true, id: 'm1' },
        message: {
            extendedTextMessage: {
                text,
                contextInfo: { quotedMessage: quoted }
            }
        }
    };
}

test('HF5/1: short aliases — .emix/.trt/.ttt/.guess/.answer (main.js)', () => {
    for (const [alias, target] of [
        ['.emix', '.emojimix'],
        ['.trt', '.translate'],
        ['.ttt', '.tictactoe'],
        ['.guess', '.hangman'],
        ['.answer', '.trivia']
    ]) {
        assert.ok(MAIN_SRC.includes(`'${alias}': '${target}'`), `${alias} → ${target} নেই`);
    }
});

test('HF5/2: মৃত .st/.status KNOWN_BUILTIN_CMDS-এ নেই (suggestion-pool সুরক্ষা)', () => {
    const m = MAIN_SRC.match(/const KNOWN_BUILTIN_CMDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    assert.ok(m, 'KNOWN_BUILTIN_CMDS পাওয়া যায়নি');
    assert.ok(!m[1].includes("'.st'"), '.st এখনো তালিকায়');
    assert.ok(!m[1].includes("'.status'"), '.status এখনো তালিকায়');
    // alias-গুলোর টার্গেট আসলেই আছে: .emojimix/.translate/.tictactoe ফাইল,
    // .hangman/.trivia ফাইল + *Command এক্সপোর্ট (HF5/12-এ পিন করা)।
    for (const f of ['emojimix.js', 'translate.js', 'tictactoe.js']) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'commands', f)), `${f} নেই`);
    }
});

test('HF5/3: .simage — quote ছাড়া ক্যাটালগ-usage (কোনো ডাউনলোড নয়)', async () => {
    const captured = [];
    await simage(fakeSock(captured), CHAT, fakeMsgNoQuote());
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, getCatalogMessage('MEDIA', 'fail.simageUsage'));
});

test('HF5/4: .simage — quoted মেসেজ স্টিকার না হলে usage (ভুল টার্গেট নয়)', async () => {
    const captured = [];
    await simage(fakeSock(captured), CHAT, fakeMsgWithQuote({ imageMessage: { mimetype: 'image/jpeg' } }));
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, getCatalogMessage('MEDIA', 'fail.simageUsage'));
});

test('HF5/5: .simage — quoted স্টিকার কনভার্ট হয় (mock ডাউনলোডার + আসল sharp)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hf5-simage-'));
    // 1x1 PNG (sharp এটিকে PNG→PNG কনভার্ট করে — webp-স্নিফ নয়, কনটেন্ট-স্নিফ)।
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    simage.setDownloaderForTests(async function* (_msg, _type) { yield png1x1; });
    simage.setTempDirForTests(tmp);
    try {
        const captured = [];
        await simage(
            fakeSock(captured), CHAT,
            fakeMsgWithQuote({ stickerMessage: { mimetype: 'image/webp' } })
        );
        assert.equal(captured.length, 1, 'একটাই ছবি-উত্তর');
        assert.ok(Buffer.isBuffer(captured[0].image), 'image Buffer হতে হবে');
        assert.equal(captured[0].image.subarray(0, 4).toString('hex'), '89504e47', 'আউটপুট PNG ম্যাজিক');
        assert.equal(captured[0].caption, getCatalogMessage('MEDIA', 'fail.simageDone'));
        // extractQuotedMessage: captioned-media reply-তেও quote খুঁজে পায়
        const viaImage = {
            key: { remoteJid: CHAT, fromMe: true, id: 'm2' },
            message: { imageMessage: { caption: '.simage', contextInfo: { quotedMessage: { stickerMessage: {} } } } }
        };
        assert.deepEqual(simage.extractQuotedMessage(viaImage), { stickerMessage: {} });
        assert.equal(simage.extractQuotedMessage(fakeMsgNoQuote()), null);
    } finally {
        simage.setDownloaderForTests(null);
        simage.setTempDirForTests(null);
    }
});

test('HF5/6: textmaker — TEXTMAKER_STYLES-এ মেনুর ১০ স্টাইল + মোট ১৮', () => {
    assert.ok(Array.isArray(textmaker.TEXTMAKER_STYLES));
    assert.equal(textmaker.TEXTMAKER_STYLES.length, 18);
    for (const s of ['neon', 'glitch', 'fire', 'thunder', 'hacker', 'matrix', 'metallic', 'ice', 'blackpink', 'purple']) {
        assert.ok(textmaker.TEXTMAKER_STYLES.includes(s), `মেনু-স্টাইল ${s} নেই`);
    }
});

test('HF5/7: .textmaker — স্টাইল ছাড়া / অচেনা স্টাইলে usage (নেটওয়ার্ক নয়)', async () => {
    const captured = [];
    await textmaker(fakeSock(captured), CHAT, fakeMsgNoQuote('.textmaker'), '');
    assert.equal(captured.length, 1);
    assert.ok(captured[0].text.includes('স্টাইল দাও'), 'স্টাইল-usage: ' + captured[0].text);
    captured.length = 0;
    await textmaker(fakeSock(captured), CHAT, fakeMsgNoQuote('.textmaker bogus Hello'), 'bogus Hello');
    assert.equal(captured.length, 1);
    assert.ok(captured[0].text.includes('স্টাইল দাও'), 'অচেনা স্টাইলেও usage, "Invalid type" নয়');
});

test('HF5/8: textmaker — direct style-এ প্রথম শব্দ কাটা পড়ে না (mock ephoto)', async () => {
    let seen = null;
    textmaker.setEphotoForTests(async (url, text) => {
        seen = { url, text };
        return { image: 'https://example.com/neon.png' };
    });
    try {
        const captured = [];
        // main.js ডিসপ্যাচার যেভাবে ডাকে: (sock, chatId, message, args, style)
        await textmaker(fakeSock(captured), CHAT, fakeMsgNoQuote('.neon Hello World'), 'Hello World', 'neon');
        assert.ok(seen, 'ephoto ডাকা হয়নি');
        assert.equal(seen.text, 'Hello World', 'পুরো টেক্সট যায় (আগে "Hello" কাটা পড়ত)');
        assert.ok(seen.url.includes('neon-light'), 'neon-এর ephoto URL: ' + seen.url);
        assert.equal(captured[0].image.url, 'https://example.com/neon.png');
        // base form: `.textmaker neon Hello` — q-এর প্রথম শব্দই স্টাইল
        captured.length = 0;
        seen = null;
        await textmaker(fakeSock(captured), CHAT, fakeMsgNoQuote('.textmaker neon Hello'), 'neon Hello');
        assert.equal(seen.text, 'Hello');
        assert.ok(seen.url.includes('neon-light'));
        assert.equal(captured[0].image.url, 'https://example.com/neon.png');
    } finally {
        textmaker.setEphotoForTests(null);
    }
});

test('HF5/9: main.js — textmaker ডিসপ্যাচার (style → 5th arg)', () => {
    assert.ok(MAIN_SRC.includes('function getTextmakerStyle(bare)'), 'getTextmakerStyle নেই');
    assert.ok(MAIN_SRC.includes("execMod('textmaker', null, (fn) => fn(sock, chatId, message, args, _tmStyle)"), 'ডিসপ্যাচার কল নেই');
    assert.ok(MAIN_SRC.includes("TEXTMAKER_STYLES"), 'স্টাইল-তালিকা textmaker.js থেকে আসে না');
});

test('HF5/10: .hangman — শুরু + ভুল অনুমান + আগেই-বলা অক্ষর', async () => {
    hangman.resetForTests();
    const captured = [];
    const sock = fakeSock(captured);
    await hangman.hangmanCommand(sock, CHAT, fakeMsgNoQuote('.hangman'), '');
    assert.equal(captured.length, 1);
    assert.ok(captured[0].text.startsWith('গেম শুরু! শব্দটি: '), 'শুরুর মেসেজ: ' + captured[0].text);
    // 'z' পাঁচটি শব্দের কোনোটিতেই নেই — নিশ্চিত ভুল অনুমান
    await hangman.hangmanCommand(sock, CHAT, fakeMsgNoQuote('.hangman z'), 'z');
    assert.equal(captured.length, 2);
    assert.equal(captured[1].text, 'ভুল! আর 5 বার চেষ্টা বাকি আছে।');
    await hangman.hangmanCommand(sock, CHAT, fakeMsgNoQuote('.hangman z'), 'z');
    assert.equal(captured.length, 3);
    assert.equal(captured[2].text, '"z" আগেই বলা হয়েছে। অন্য অক্ষর বলো।');
    hangman.resetForTests();
});

test('HF5/11: .trivia — গেম ছাড়া উত্তর → noGame; mock প্রশ্ন + সঠিক উত্তর', async () => {
    trivia.resetForTests();
    const captured = [];
    const sock = fakeSock(captured);
    await trivia.triviaCommand(sock, CHAT, fakeMsgNoQuote('.trivia Paris'), 'Paris');
    assert.equal(captured.length, 1);
    assert.equal(captured[0].text, 'কোনো ট্রিভিয়া গেম চলছে না।');
    trivia.setAxiosForTests({
        get: async () => ({
            data: {
                results: [{
                    question: 'Capital of France?',
                    correct_answer: 'Paris',
                    incorrect_answers: ['London', 'Berlin', 'Madrid']
                }]
            }
        })
    });
    try {
        await trivia.triviaCommand(sock, CHAT, fakeMsgNoQuote('.trivia'), '');
        assert.equal(captured.length, 2);
        assert.ok(captured[1].text.includes('Capital of France?'), 'প্রশ্ন আসে: ' + captured[1].text);
        assert.ok(captured[1].text.includes('Paris'), 'অপশনে সঠিক উত্তর আছে');
        await trivia.triviaCommand(sock, CHAT, fakeMsgNoQuote('.trivia Paris'), 'Paris');
        assert.equal(captured.length, 3);
        assert.equal(captured[2].text, 'সঠিক! উত্তর: Paris');
        // উত্তর দেওয়ার পর গেম মুছে যায় — আবার উত্তর দিলে noGame
        await trivia.triviaCommand(sock, CHAT, fakeMsgNoQuote('.trivia Paris'), 'Paris');
        assert.equal(captured[3].text, 'কোনো ট্রিভিয়া গেম চলছে না।');
    } finally {
        trivia.setAxiosForTests(null);
        trivia.resetForTests();
    }
});

test('HF5/12: *Command এক্সপোর্ট — execMod যেভাবে খোঁজে সেভাবেই আছে', () => {
    // execMod: mod[modName + 'Command'] — plain-function নয়, object-এক্সপোর্ট।
    assert.equal(typeof hangman.hangmanCommand, 'function', 'hangmanCommand নেই');
    assert.equal(typeof trivia.triviaCommand, 'function', 'triviaCommand নেই');
    assert.equal(typeof textmaker, 'function', 'textmaker plain-function এক্সপোর্ট');
    assert.equal(typeof simage, 'function', 'simage plain-function এক্সপোর্ট');
});
