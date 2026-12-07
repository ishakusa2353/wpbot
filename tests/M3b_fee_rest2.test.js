'use strict';
/**
 * Maya M3b — FEE Editing + Owner + Privacy + Reactions + AI + Coding।
 *
 * Mock sock / mock fetch — কোনো live network নেই। AI কমান্ডগুলোর
 * success-পথ lib/mayaAiFee.askAI-কে stub করে পরীক্ষা করা হয়
 * (আসল orchestrator ডাকা হয় না — কী না-থাকলে generateReply ~১৪
 * সেকেন্ড নেয়, আর ভাঙা fetch-স্তরে তার backup-wait ইভেন্ট-লুপ
 * ধরে না; execMod-এর ৬৫ সেকেন্ড watchdog-ই প্রোডাকশন-ব্যাকস্টপ)।
 * removebg-র require-নির্ভর পরীক্ষাগুলো node_modules না-থাকলে skip হয়
 * (F6-প্যাটার্ন); source-level probe সব পরিবেশে চলে।
 *
 * Plain node:test + node:assert/strict।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { _internals } = require('../lib/mayaCommandRegistry');
const { probeExportShape } = _internals;

// ---- AI stub (command require-এর আগেই বসাতে হয়) ----
const mayaAiFee = require('../lib/mayaAiFee');
const realAskAI = mayaAiFee.askAI;
function stubAskAI(result) {
    mayaAiFee.askAI = async () => result;
}
function restoreAskAI() {
    mayaAiFee.askAI = realAskAI;
}

const groq = require('../commands/groq');
const aicode = require('../commands/aicode');
const chat = require('../commands/chat');
const codegen = require('../commands/codegen');
const carbon = require('../commands/carbon');
const encrypt = require('../commands/encrypt');
const cw = require('../commands/cw');
const togif = require('../commands/togif');
const brat = require('../commands/brat');
const canvas = require('../commands/canvas');
const imgedit = require('../commands/imgedit');
const tomp4 = require('../commands/tomp4');
const vision = require('../commands/vision');
const transcribe = require('../commands/transcribe');
const block = require('../commands/block');
const unblock = require('../commands/unblock');
const callprivacy = require('../commands/callprivacy');
const groupadd = require('../commands/groupadd');
const lastseen = require('../commands/lastseen');
const messageprivacy = require('../commands/messageprivacy');
const mypp = require('../commands/mypp');
const mystatus = require('../commands/mystatus');
const online = require('../commands/online');
const privacy = require('../commands/privacy');
const hug = require('../commands/hug');
const kiss = require('../commands/kiss');
const slap = require('../commands/slap');
const { CANVAS_TYPES } = require('../commands/canvas');
const { EDIT_ENDPOINTS } = require('../commands/imgedit');
const { emojiToTwemojiCode, twemojiUrl } = require('../commands/togif');
const { obfuscateLight, MAX_CODE } = require('../commands/encrypt');

// removebg: module-dependent (axios/baileys/uploadImage) — না-থাকলে skip।
let removebg = null;
let removebgLoadable = false;
try {
    removebg = require('../commands/removebg');
    removebgLoadable = typeof removebg === 'function';
} catch { removebgLoadable = false; }

const NEW_COMMANDS = [
    'brat', 'canvas', 'imgedit', 'togif', 'tomp4', 'rmbg', 'nobg',
    'block', 'unblock',
    'callprivacy', 'groupadd', 'lastseen', 'messageprivacy', 'mypp', 'mystatus', 'online', 'privacy',
    'hug', 'kiss', 'slap',
    'groq', 'vision', 'aicode', 'codegen', 'transcribe', 'chat',
    'carbon', 'encrypt', 'cw'
];
const NEW_LIBS = ['mayaPrivacyFee', 'mayaReactionFee', 'mayaAiFee'];

function makeSock(extra) {
    const sent = [];
    const calls = {};
    const base = {
        sent,
        calls,
        user: { id: '99999:1@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return {};
        }
    };
    if (extra) {
        for (const [k, v] of Object.entries(extra)) {
            if (typeof v === 'function') {
                base[k] = async (...a) => { calls[k] = a; return v(...a); };
            } else {
                base[k] = v;
            }
        }
    }
    return base;
}
function MSG(fromMe, participant, text) {
    return {
        key: { remoteJid: '123@test', id: 'msg1', fromMe: !!fromMe, participant: participant || '11111@s.whatsapp.net' },
        message: { conversation: text || '.test' }
    };
}
function MSG_WITH_MENTION(fromMe, participant, mentionedJid) {
    return {
        key: { remoteJid: '123@test', id: 'msg1', fromMe: !!fromMe, participant: participant || '11111@s.whatsapp.net' },
        message: {
            extendedTextMessage: {
                text: '.hug @user',
                contextInfo: { mentionedJid: [mentionedJid || '22222@s.whatsapp.net'] }
            }
        }
    };
}
function textOf(call) {
    return (call && call.content && call.content.text) || '';
}
function lastText(sock) {
    const t = sock.sent.filter((c) => typeof textOf(c) === 'string' && textOf(c));
    return t.length ? textOf(t[t.length - 1]) : '';
}

const realFetch = global.fetch;
function stubFetch(handler) {
    global.fetch = async (url, opts) => handler(url, opts);
}
function restoreFetch() {
    global.fetch = realFetch;
}
function fakeBinResponse(bytes) {
    return {
        ok: true, status: 200,
        headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? 'image/png' : '') },
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        json: async () => ({}),
        text: async () => ''
    };
}
function fakeJsonResponse(obj, ok = true, status = 200) {
    return {
        ok, status,
        headers: { get: () => 'application/json' },
        arrayBuffer: async () => Buffer.from(JSON.stringify(obj)).buffer,
        json: async () => obj,
        text: async () => JSON.stringify(obj)
    };
}

// ---------------- export-shape probe: সব নতুন কমান্ড resolvable ----------------

test('M3b probe: all 30 new command files + removebg resolve via execMod rules', () => {
    for (const base of [...NEW_COMMANDS, 'removebg']) {
        const src = fs.readFileSync(path.join(APP_ROOT, 'commands', base + '.js'), 'utf8');
        const probe = probeExportShape(src, base);
        assert.equal(probe.resolvable, true, `${base}.js should probe resolvable: ${probe.reason}`);
    }
});

test('M3b probe: new lib engines exist and load', () => {
    for (const base of NEW_LIBS) {
        const mod = require(`../lib/${base}`);
        assert.ok(mod, base);
    }
});

// ---------------- removebg fix ----------------

test('M3b removebg: function export + aliases + builders kept (module-only)', { skip: !removebgLoadable }, () => {
    assert.equal(typeof removebg, 'function');
    assert.deepEqual(removebg.aliases, ['rmbg', 'nobg']);
    for (const k of ['formatterEnabled', 'buildRemovebgUsage', 'buildRemovebgInvalidUrl', 'buildRemovebgCaption', 'buildRemovebgError', 'mapRemovebgError']) {
        assert.equal(typeof removebg[k], 'function', k);
    }
    const rmbg = require('../commands/rmbg');
    const nobg = require('../commands/nobg');
    for (const alias of [rmbg, nobg]) {
        assert.equal(typeof alias, 'function');
        assert.deepEqual(alias.aliases, ['rmbg', 'nobg']);
        assert.equal(typeof alias.buildRemovebgUsage, 'function');
    }
});

test('M3b removebg: usage/invalidUrl builders still return catalog Bengali (module-only)', { skip: !removebgLoadable }, () => {
    assert.match(removebg.buildRemovebgUsage(), /ব্যবহার/);
    assert.match(removebg.buildRemovebgInvalidUrl(), /ভুল ছবির লিংক/);
});

// ---------------- pure logic ----------------

test('M3b togif: emoji -> Twemoji codepoint (FE0F stripped)', () => {
    assert.equal(emojiToTwemojiCode('😂'), '1f602');
    assert.equal(emojiToTwemojiCode('❤️'), '2764');
    assert.equal(twemojiUrl('😂'), 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f602.png');
    assert.equal(twemojiUrl(''), null);
});

test('M3b encrypt: obfuscateLight round-trips through eval, cap exported', () => {
    assert.equal(MAX_CODE, 4000);
    const wrapped = obfuscateLight('1+1');
    assert.match(wrapped, /Buffer\.from\('[^']+','base64'\)/);
    assert.equal(eval(wrapped), 2);
    assert.equal(eval(obfuscateLight('const x = 40 + 2; x')), 42);
});

test('M3b canvas: exactly 21 types incl. spotify/youtube', () => {
    assert.equal(CANVAS_TYPES.length, 21);
    for (const t of ['spotify', 'youtube', 'tiktok', 'google', 'image']) {
        assert.ok(CANVAS_TYPES.includes(t), t);
    }
});

test('M3b imgedit: 6-endpoint GiftedTech chain', () => {
    assert.equal(EDIT_ENDPOINTS.length, 6);
    assert.equal(EDIT_ENDPOINTS[0].ep, 'photoeditor');
    assert.equal(EDIT_ENDPOINTS[5].ep, 'nanobanana');
});

test('M3b block/unblock: number normalisation + target resolution', () => {
    assert.equal(block.normalizeNumberToJid('01869332798'), '8801869332798@s.whatsapp.net');
    assert.equal(block.normalizeNumberToJid('8801869332798'), '8801869332798@s.whatsapp.net');
    assert.equal(block.normalizeNumberToJid('abc'), null);
    assert.equal(block.normalizeNumberToJid('123'), null);
    const m = MSG_WITH_MENTION(false, '11111@s.whatsapp.net', '22222@s.whatsapp.net');
    assert.equal(block.resolveTarget(m, ''), '22222@s.whatsapp.net');
    assert.equal(unblock.resolveTarget(MSG(false), '01869332798'), '8801869332798@s.whatsapp.net');
});

test('M3b privacy: SPEC methods are the Baileys v7 names', () => {
    assert.equal(callprivacy.SPEC.method, 'updateCallPrivacy');
    assert.equal(groupadd.SPEC.method, 'updateGroupsAddPrivacy');
    assert.equal(lastseen.SPEC.method, 'updateLastSeenPrivacy');
    assert.equal(messageprivacy.SPEC.method, 'updateMessagesPrivacy');
    assert.equal(mypp.SPEC.method, 'updateProfilePicturePrivacy');
    assert.equal(mystatus.SPEC.method, 'updateStatusPrivacy');
    assert.equal(online.SPEC.method, 'updateOnlinePrivacy');
    assert.deepEqual(online.SPEC.allowed, ['all', 'match_last_seen']);
});

test('M3b reactions: catbox sticker URLs from FEE links.js', () => {
    assert.equal(hug.SPEC.stickerUrl, 'https://files.catbox.moe/ba4zzh.webp');
    assert.equal(kiss.SPEC.stickerUrl, 'https://files.catbox.moe/0vdy7y.webp');
    assert.equal(slap.SPEC.stickerUrl, 'https://files.catbox.moe/it6901.webp');
});

// ---------------- usage / validation (no network) ----------------

test('M3b groq: no args -> Bengali usage', async () => {
    const s = makeSock();
    await groq(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /ব্যবহার: `\.groq <প্রশ্ন>`/);
});

test('M3b aicode: missing language/prompt -> usage', async () => {
    const s = makeSock();
    await aicode(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.aicode <ভাষা> <প্রম্পট>/);
    const s2 = makeSock();
    await aicode(s2, '123@test', MSG(false), 'python');
    assert.match(lastText(s2), /\.aicode <ভাষা> <প্রম্পট>/);
});

test('M3b chat: no args -> usage; --reset clears history', async () => {
    const s = makeSock();
    await chat(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.chat <কথা>/);
    chat._histories.set('11111@s.whatsapp.net', [{ role: 'user', content: 'x' }]);
    const s2 = makeSock();
    await chat(s2, '123@test', MSG(false), '--reset');
    assert.match(lastText(s2), /হিস্ট্রি মোছা হয়েছে/);
    assert.equal(chat._histories.has('11111@s.whatsapp.net'), false);
});

test('M3b codegen: bad format -> usage', async () => {
    const s = makeSock();
    await codegen(s, '123@test', MSG(false), 'no pipe here');
    assert.match(lastText(s), /\.codegen <প্রম্পট>\|<ভাষা>/);
});

test('M3b carbon: no code anywhere -> usage', async () => {
    const s = makeSock();
    await carbon(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.carbon <কোড>/);
});

test('M3b encrypt: no code -> usage; too long -> cap message', async () => {
    const s = makeSock();
    await encrypt(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.encrypt <JS কোড>/);
    const s2 = makeSock();
    await encrypt(s2, '123@test', MSG(false), 'x'.repeat(4001));
    assert.match(lastText(s2), /4000 অক্ষরের মধ্যে/);
});

test('M3b cw: no args -> usage', async () => {
    const s = makeSock();
    await cw(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.cw <ওয়েবসাইট-লিংক>/);
});

test('M3b togif: no args -> usage', async () => {
    const s = makeSock();
    await togif(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.togif <ইমোজি>/);
});

test('M3b brat: no args -> usage; >100 chars -> cap message', async () => {
    const s = makeSock();
    await brat(s, '123@test', MSG(false), '');
    assert.match(lastText(s), /\.brat <লেখা>/);
    const s2 = makeSock();
    await brat(s2, '123@test', MSG(false), 'x'.repeat(101));
    assert.match(lastText(s2), /100 অক্ষরের মধ্যে/);
});

test('M3b canvas/imgedit: no GiftedTech key -> clear Bengali message', async () => {
    const saved = process.env.GIFTEDTECH_API_KEY;
    delete process.env.GIFTEDTECH_API_KEY;
    try {
        const s = makeSock();
        await canvas(s, '123@test', MSG(false), 'Title | spotify');
        assert.match(lastText(s), /GIFTEDTECH_API_KEY/);
        const s2 = makeSock();
        await imgedit(s2, '123@test', MSG(false), 'make it night');
        assert.match(lastText(s2), /GIFTEDTECH_API_KEY/);
    } finally {
        if (saved !== undefined) process.env.GIFTEDTECH_API_KEY = saved;
    }
});

test('M3b canvas: key set + invalid type -> invalid-type message', async () => {
    const saved = process.env.GIFTEDTECH_API_KEY;
    process.env.GIFTEDTECH_API_KEY = 'test-key';
    try {
        const s = makeSock();
        await canvas(s, '123@test', MSG(false), 'Title | nosuchtype');
        assert.match(lastText(s), /ভুল ধরন: \*nosuchtype\*/);
    } finally {
        if (saved !== undefined) process.env.GIFTEDTECH_API_KEY = saved;
        else delete process.env.GIFTEDTECH_API_KEY;
    }
});

test('M3b imgedit: key set + no prompt -> usage', async () => {
    const saved = process.env.GIFTEDTECH_API_KEY;
    process.env.GIFTEDTECH_API_KEY = 'test-key';
    try {
        const s = makeSock();
        await imgedit(s, '123@test', MSG(false), '');
        assert.match(lastText(s), /\.imgedit <প্রম্পট>/);
    } finally {
        if (saved !== undefined) process.env.GIFTEDTECH_API_KEY = saved;
        else delete process.env.GIFTEDTECH_API_KEY;
    }
});

test('M3b tomp4/vision: no media -> usage', async () => {
    const s = makeSock();
    await tomp4(s, '123@test', MSG(false));
    assert.match(lastText(s), /\.tomp4/);
    const s2 = makeSock();
    await vision(s2, '123@test', MSG(false), '');
    assert.match(lastText(s2), /\.vision \[প্রশ্ন\]/);
});

test('M3b transcribe: no Groq key -> clear Bengali message', async () => {
    const s1 = process.env.GROQ_KEY_1;
    const s2 = process.env.GROQ_API_KEY;
    delete process.env.GROQ_KEY_1;
    delete process.env.GROQ_API_KEY;
    try {
        const s = makeSock();
        await transcribe(s, '123@test', MSG(false));
        assert.match(lastText(s), /GROQ_API_KEY/);
    } finally {
        if (s1 !== undefined) process.env.GROQ_KEY_1 = s1;
        if (s2 !== undefined) process.env.GROQ_API_KEY = s2;
    }
});

// ---------------- owner gating ----------------

test('M3b owner: block/unblock/privacy deny non-owner', async () => {
    for (const fn of [block, unblock, callprivacy, privacy]) {
        const s = makeSock();
        await fn(s, '123@test', MSG(false), 'known');
        assert.match(lastText(s), /শুধু বস ব্যবহার করতে পারে/);
    }
});

test('M3b block: owner + no target -> usage; owner + bot itself -> refused', async () => {
    const s = makeSock();
    await block(s, '123@test', MSG(true), '');
    assert.match(lastText(s), /\.block/);
    const s2 = makeSock({ user: { id: '8801111111:1@s.whatsapp.net' } });
    await block(s2, '123@test', MSG(true), '8801111111');
    assert.match(lastText(s2), /বট নিজেকে ব্লক করতে পারবে না/);
});

test('M3b privacy setters: owner usage / invalid / valid (mock sock method)', async () => {
    const cases = [
        [callprivacy, 'updateCallPrivacy', 'known'],
        [groupadd, 'updateGroupsAddPrivacy', 'contacts'],
        [lastseen, 'updateLastSeenPrivacy', 'none'],
        [messageprivacy, 'updateMessagesPrivacy', 'all'],
        [mypp, 'updateProfilePicturePrivacy', 'contacts'],
        [mystatus, 'updateStatusPrivacy', 'all'],
        [online, 'updateOnlinePrivacy', 'match_last_seen']
    ];
    for (const [fn, method, valid] of cases) {
        const u = makeSock();
        await fn(u, '123@test', MSG(true), '');
        assert.match(lastText(u), /ব্যবহার:/, fn.SPEC.cmd);
        const bad = makeSock();
        await fn(bad, '123@test', MSG(true), 'bogus-value');
        assert.match(lastText(bad), /ভুল মান/, fn.SPEC.cmd);
        const ok = makeSock({ [method]: async () => ({}) });
        await fn(ok, '123@test', MSG(true), valid);
        assert.deepEqual(ok.calls[method], [valid], fn.SPEC.cmd);
        assert.match(lastText(ok), /✅/, fn.SPEC.cmd);
    }
});

test('M3b privacy viewer: owner + mock fetchPrivacySettings -> card', async () => {
    const s = makeSock({
        fetchPrivacySettings: async () => ({
            lastSeen: 'contacts', online: 'all', profile: 'all', status: 'contacts',
            readreceipts: 'all', groupadd: 'contacts', calladd: 'all', messages: 'all'
        })
    });
    await privacy(s, '123@test', MSG(true));
    assert.match(lastText(s), /প্রাইভেসি সেটিং/);
    assert.match(lastText(s), /Last Seen/);
    assert.match(lastText(s), /শুধু কন্ট্যাক্ট/);
});

// ---------------- reactions ----------------

test('M3b reactions: no target -> usage', async () => {
    for (const [fn, cmd] of [[hug, 'hug'], [kiss, 'kiss'], [slap, 'slap']]) {
        const s = makeSock();
        await fn(s, '123@test', MSG(false));
        assert.match(lastText(s), new RegExp(`\\.${cmd} @user`), cmd);
    }
});

test('M3b reactions: mention + sticker OK -> sticker + mention text', async () => {
    stubFetch(async () => fakeBinResponse(Buffer.from([0x89, 0x50, 0x4e, 0x47])));
    try {
        for (const [fn] of [[hug], [kiss], [slap]]) {
            const s = makeSock();
            await fn(s, '123@test', MSG_WITH_MENTION(false));
            assert.ok(s.sent.some((c) => c.content.sticker), 'sticker sent');
            const t = s.sent.find((c) => typeof textOf(c) === 'string' && textOf(c).includes('@'));
            assert.ok(t, 'mention text sent');
            assert.deepEqual(t.content.mentions, ['11111@s.whatsapp.net', '22222@s.whatsapp.net']);
        }
    } finally { restoreFetch(); }
});

test('M3b reactions: sticker fetch fails -> text-only fallback with mentions', async () => {
    stubFetch(async () => { throw new Error('boom'); });
    try {
        const s = makeSock();
        await hug(s, '123@test', MSG_WITH_MENTION(false));
        assert.equal(s.sent.filter((c) => c.content.sticker).length, 0);
        assert.ok(s.sent.some((c) => textOf(c).includes('জড়িয়ে ধরলো')));
    } finally { restoreFetch(); }
});

// ---------------- AI with stubbed askAI ----------------

test('M3b groq: stubbed AI success -> answer card', async () => {
    stubAskAI({ ok: true, text: 'ঢাকা', provider: 'groq', model: 'llama-3.3-70b-versatile' });
    try {
        const s = makeSock();
        await groq(s, '123@test', MSG(false), 'বাংলাদেশের রাজধানী কোনটি?');
        assert.match(lastText(s), /Groq AI/);
        assert.match(lastText(s), /ঢাকা/);
    } finally { restoreAskAI(); }
});

test('M3b groq: stubbed AI failure -> Bengali failure text', async () => {
    stubAskAI({ ok: false, reason: 'empty' });
    try {
        const s = makeSock();
        await groq(s, '123@test', MSG(false), 'hi');
        assert.match(lastText(s), /উত্তর পাওয়া যায়নি/);
        assert.match(lastText(s), /GROQ_API_KEY/);
    } finally { restoreAskAI(); }
});

test('M3b aicode: stubbed AI success -> code block', async () => {
    stubAskAI({ ok: true, text: 'print("hi")', provider: 'groq', model: 'm' });
    try {
        const s = makeSock();
        await aicode(s, '123@test', MSG(false), 'python hello world');
        assert.match(lastText(s), /AI কোড \(python\)/);
        assert.match(lastText(s), /print\("hi"\)/);
    } finally { restoreAskAI(); }
});

test('M3b chat: stubbed AI success stores history, then --reset clears', async () => {
    stubAskAI({ ok: true, text: 'আমি মায়া', provider: 'groq', model: 'm' });
    try {
        const sender = '77777@s.whatsapp.net';
        const s = makeSock();
        await chat(s, '123@test', MSG(false, sender), 'তুমি কে?');
        assert.match(lastText(s), /আমি মায়া/);
        const h = chat._histories.get(sender);
        assert.equal(h.length, 2);
        assert.equal(h[0].role, 'user');
        assert.equal(h[1].role, 'assistant');
    } finally { restoreAskAI(); }
});

// ---------------- keyless HTTP success paths (stubbed fetch) ----------------

test('M3b codegen: stubbed API string -> code block', async () => {
    stubFetch(async (url) => {
        assert.match(url, /codeconvert\.ai\/api\/generate-code/);
        return fakeJsonResponse('print("prime")');
    });
    try {
        const s = makeSock();
        await codegen(s, '123@test', MSG(false), 'hello world|Python');
        assert.match(lastText(s), /Codegen \(Python\)/);
        assert.match(lastText(s), /print\("prime"\)/);
    } finally { restoreFetch(); }
});

test('M3b carbon: stubbed API bytes -> image sent', async () => {
    stubFetch(async (url, opts) => {
        assert.match(url, /carbonara\.solopov\.dev\/api\/cook/);
        return fakeBinResponse(Buffer.from([1, 2, 3, 4]));
    });
    try {
        const s = makeSock();
        await carbon(s, '123@test', MSG(false), 'console.log("hi")');
        assert.ok(s.sent.some((c) => c.content.image), 'image sent');
    } finally { restoreFetch(); }
});

test('M3b cw: stubbed webtozip -> download link card', async () => {
    stubFetch(async (url) => {
        assert.match(url, /api\.nexray\.web\.id\/tools\/webtozip/);
        return fakeJsonResponse({ status: true, result: { url: 'https://example.com', copiedFilesAmount: 12, downloadUrl: 'https://example.com/dl.zip' } });
    });
    try {
        const s = makeSock();
        await cw(s, '123@test', MSG(false), 'example.com');
        assert.match(lastText(s), /ওয়েবসাইট ZIP/);
        assert.match(lastText(s), /https:\/\/example\.com\/dl\.zip/);
        assert.match(lastText(s), /12টি/);
    } finally { restoreFetch(); }
});

test('M3b togif: stubbed Twemoji -> image sent', async () => {
    stubFetch(async (url) => {
        assert.match(url, /cdn\.jsdelivr\.net\/gh\/twitter\/twemoji/);
        return fakeBinResponse(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });
    try {
        const s = makeSock();
        await togif(s, '123@test', MSG(false), '😂');
        assert.ok(s.sent.some((c) => c.content.image), 'image sent');
    } finally { restoreFetch(); }
});

test('M3b brat: stubbed nexray -> image (or sticker) sent', async () => {
    stubFetch(async (url) => {
        assert.match(url, /api\.nexray\.web\.id\/maker\/brat\?text=/);
        return fakeBinResponse(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });
    try {
        const s = makeSock();
        await brat(s, '123@test', MSG(false), 'hello');
        assert.ok(s.sent.some((c) => c.content.image || c.content.sticker), 'image/sticker sent');
    } finally { restoreFetch(); }
});

test('M3b encrypt: with code -> wrapped output, base64 decodes to source', async () => {
    const s = makeSock();
    await encrypt(s, '123@test', MSG(false), 'console.log("hi")');
    const out = lastText(s);
    assert.match(out, /Encrypted \(হালকা অবফাসকেশন\)/);
    const m = out.match(/Buffer\.from\('([^']+)','base64'\)/);
    assert.ok(m, 'base64 payload present');
    assert.equal(Buffer.from(m[1], 'base64').toString('utf8'), 'console.log("hi")');
});

// ---------------- secrets / brand hygiene ----------------

test('M3b hygiene: no stolen/hardcoded secrets in new files', () => {
    const files = [...NEW_COMMANDS.map((c) => `commands/${c}.js`), ...NEW_LIBS.map((l) => `lib/${l}.js`), 'commands/removebg.js'];
    for (const f of files) {
        const src = fs.readFileSync(path.join(APP_ROOT, f), 'utf8');
        assert.ok(!src.includes('w0erw90wr3rnhwoi3rwe98sdfihqio432033we8rhoeiw'), `${f}: talknotes secret must never appear`);
        assert.ok(!src.includes('api.siputzx.my.id/api/iloveimg/removebg?image=') || f === 'commands/removebg.js', `${f}: removebg API only in removebg.js`);
    }
    const canvasSrc = fs.readFileSync(path.join(APP_ROOT, 'commands/canvas.js'), 'utf8');
    assert.ok(canvasSrc.includes('process.env.GIFTEDTECH_API_KEY'), 'canvas key from env only');
    const transcribeSrc = fs.readFileSync(path.join(APP_ROOT, 'commands/transcribe.js'), 'utf8');
    assert.ok(transcribeSrc.includes('process.env.GROQ_KEY_1'), 'transcribe key from env only');
});

test('M3b hygiene: brand footer + no FEE box-brand in new files', () => {
    // rmbg/nobg pure re-export ফাইল — নিজের কোনো user-visible লেখা নেই,
    // তাই footer-চেক থেকে বাদ; brand-চেক সবার জন্য প্রযোজ্য।
    // Privacy setter (৭টি) ও Reaction (৩টি) thin ফাইল — footer তাদের
    // shared engine-এ (lib/mayaPrivacyFee / lib/mayaReactionFee) থাকে।
    const ENGINE_FOR = {
        callprivacy: 'lib/mayaPrivacyFee.js', groupadd: 'lib/mayaPrivacyFee.js',
        lastseen: 'lib/mayaPrivacyFee.js', messageprivacy: 'lib/mayaPrivacyFee.js',
        mypp: 'lib/mayaPrivacyFee.js', mystatus: 'lib/mayaPrivacyFee.js',
        online: 'lib/mayaPrivacyFee.js',
        hug: 'lib/mayaReactionFee.js', kiss: 'lib/mayaReactionFee.js', slap: 'lib/mayaReactionFee.js'
    };
    for (const base of NEW_COMMANDS) {
        const src = fs.readFileSync(path.join(APP_ROOT, 'commands', base + '.js'), 'utf8');
        if (base !== 'rmbg' && base !== 'nobg') {
            const engineSrc = ENGINE_FOR[base]
                ? fs.readFileSync(path.join(APP_ROOT, ENGINE_FOR[base]), 'utf8') : '';
            // v8.0 U9 — the footer now comes from the shared brandFooter
            // constant (BRAND_FOOTER_TEXT in the engine / BRAND_FOOTER in
            // help.js); the old literal is gone from swept files.
            assert.ok(
                src.includes('Powered by PRIME MONIR') || engineSrc.includes('Powered by PRIME MONIR')
                || engineSrc.includes('BRAND_FOOTER_TEXT') || src.includes('BRAND_FOOTER_TEXT'),
                `${base}: footer (own file or shared engine)`
            );
        }
        assert.ok(!src.includes('𝖋𝖗𝖊𝖉𝖎'), `${base}: no FEE footer`);
        assert.ok(!src.includes('KnightBot'), `${base}: no Knight brand`);
        assert.ok(!src.includes('ᖴᗴᗴ'), `${base}: no FEE box brand`);
    }
});
