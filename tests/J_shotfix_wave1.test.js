// ─────────────────────────────────────────────────────────────────────────────
// J-import (Shotfix) — Wave 1 tests: fullpp, listban, prefix, waifu, mood
// + main.js normalizeIncomingCommand রাউটিং (mood bare-ট্রিগার, .upscale,
// .bot_image) + live-trigger সেটে নতুন কমান্ডের উপস্থিতি।
// Plain node:test + node:assert/strict. নেটওয়ার্ক: globalThis.fetch স্টাব;
// ডিস্ক: শুধু tmp ডিরেক্টরি (env-ওভাররাইড পাথ) — লাইভ data/ ছোঁয়া হয় না।
// এই ফাইলে chdir নেই (main.js require-এর জন্য cwd=worktree লাগে)।
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'j-wave1-'));
process.env.MAYA_BANNED_FILE = path.join(TMP, 'banned.json');
process.env.MAYA_PREFIX_FILE = path.join(TMP, 'prefix.json');

const fullpp = require('../commands/fullpp');
const listban = require('../commands/listban');
const prefix = require('../commands/prefix');
const waifu = require('../commands/waifu');
const mood = require('../commands/mood');
const main = require('../main');

// --- Sock / message stubs --------------------------------------------------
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
function makeMessage({ text = '', fromMe = false, participant = '', remoteJid = '120363999@g.us', mentionedJid, quoted } = {}) {
    const msg = { key: { remoteJid, fromMe, id: 'msg1' } };
    if (participant) msg.key.participant = participant;
    const inner = {};
    if (text) inner.conversation = text;
    if (mentionedJid || quoted) {
        inner.extendedTextMessage = {
            text,
            contextInfo: {
                ...(mentionedJid ? { mentionedJid } : {}),
                ...(quoted ? { quotedMessage: quoted } : {})
            }
        };
    }
    msg.message = inner;
    return msg;
}
const GROUP = '120363999@g.us';
const DM = '8801911111111@s.whatsapp.net';
const OWNER_MSG = (text) => makeMessage({ text, fromMe: true, remoteJid: DM });
const USER_MSG = (text) => makeMessage({ text, fromMe: false, participant: '8801911111111@s.whatsapp.net', remoteJid: GROUP });

// --- fullpp ----------------------------------------------------------------
test('J/W1 fullpp: non-owner blocked', async () => {
    const sock = makeSock();
    await fullpp(sock, DM, USER_MSG('.fullpp'));
    assert.match(sock.lastText(), /শুধু ওনার/);
});

test('J/W1 fullpp: no media → usage', async () => {
    const sock = makeSock();
    await fullpp(sock, DM, OWNER_MSG('.fullpp'));
    assert.match(sock.lastText(), /ছবিতে রিপ্লাই/);
});

test('J/W1 fullpp: quoted image → updateProfilePicture with buffer + normalized self JID', async () => {
    const img = Buffer.from('fake-image-bytes');
    const calls = [];
    const sock = makeSock({
        downloadMediaMessage: async () => img,
        updateProfilePicture: async (jid, buf) => { calls.push({ jid, buf }); }
    });
    const msg = OWNER_MSG('.fullpp');
    msg.message.extendedTextMessage = {
        text: '.fullpp',
        contextInfo: { quotedMessage: { imageMessage: { mimetype: 'image/jpeg' } } }
    };
    await fullpp(sock, DM, msg);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].jid, '8801869332798@s.whatsapp.net');
    assert.ok(Buffer.isBuffer(calls[0].buf) && calls[0].buf.equals(img));
    assert.match(sock.lastText(), /প্রোফাইল ছবি বদলে গেছে/);
});

test('J/W1 fullpp: oversize image rejected', async () => {
    const sock = makeSock({
        downloadMediaMessage: async () => Buffer.alloc(fullpp.MAX_IMAGE_BYTES + 1),
        updateProfilePicture: async () => { throw new Error('must not be called'); }
    });
    const msg = OWNER_MSG('.fullpp');
    msg.message.imageMessage = { mimetype: 'image/jpeg' };
    await fullpp(sock, DM, msg);
    assert.match(sock.lastText(), /৫MB/);
});

test('J/W1 fullpp: normalizeSelfJid strips device suffix', () => {
    assert.equal(fullpp.normalizeSelfJid({ user: { id: '8801869332798:12@s.whatsapp.net' } }), '8801869332798@s.whatsapp.net');
    assert.equal(fullpp.normalizeSelfJid({ user: { id: '8801869332798@s.whatsapp.net' } }), '8801869332798@s.whatsapp.net');
    assert.equal(fullpp.normalizeSelfJid({}), '');
});

// --- listban ---------------------------------------------------------------
test('J/W1 listban: lists banned JIDs with mentions (DM owner)', async () => {
    fs.writeFileSync(process.env.MAYA_BANNED_FILE, JSON.stringify(['8801911111111@s.whatsapp.net', '8801922222222@s.whatsapp.net'], null, 2));
    const sock = makeSock();
    await listban(sock, DM, OWNER_MSG('.listban'));
    const text = sock.lastText();
    assert.match(text, /ব্যান তালিকা.*2 জন/);
    assert.match(text, /8801911111111/);
    assert.match(text, /8801922222222/);
    const sent = sock._sent[sock._sent.length - 1];
    assert.deepEqual(sent.content.mentions, ['8801911111111@s.whatsapp.net', '8801922222222@s.whatsapp.net']);
});

test('J/W1 listban: empty list + malformed file never crash', async () => {
    fs.writeFileSync(process.env.MAYA_BANNED_FILE, '[]');
    const sock = makeSock();
    await listban(sock, DM, OWNER_MSG('.listban'));
    assert.match(sock.lastText(), /কেউ ব্যান নেই/);
    fs.writeFileSync(process.env.MAYA_BANNED_FILE, '{broken json');
    const sock2 = makeSock();
    await listban(sock2, DM, OWNER_MSG('.listban'));
    assert.match(sock2.lastText(), /কেউ ব্যান নেই/);
    assert.deepEqual(listban.loadBannedList(), []);
});

test('J/W1 listban: non-owner DM blocked', async () => {
    const sock = makeSock();
    const msg = makeMessage({ text: '.listban', fromMe: false, participant: '8801999999999@s.whatsapp.net', remoteJid: DM });
    await listban(sock, DM, msg);
    assert.match(sock.lastText(), /শুধু ওনার/);
});

// --- prefix ----------------------------------------------------------------
test('J/W1 prefix: isValidPrefix — exactly one printable char', () => {
    assert.equal(prefix.isValidPrefix('!'), true);
    assert.equal(prefix.isValidPrefix('#'), true);
    assert.equal(prefix.isValidPrefix('.'), true);
    assert.equal(prefix.isValidPrefix(''), false);
    assert.equal(prefix.isValidPrefix('ab'), false);
    assert.equal(prefix.isValidPrefix(' '), false);
    assert.equal(prefix.isValidPrefix('\n'), false);
    assert.equal(prefix.isValidPrefix('!!'), false);
});

test('J/W1 prefix: save/load round-trip + command flow', async () => {
    assert.equal(prefix.savePrefix('!'), true);
    assert.equal(prefix.loadPrefix(), '!');
    const sock = makeSock();
    await prefix(sock, DM, OWNER_MSG('.prefix'));
    assert.match(sock.lastText(), /বর্তমান প্রিফিক্স: `!`/);
    const settings = require('../settings');
    const sock2 = makeSock();
    await prefix(sock2, DM, OWNER_MSG('.prefix #'));
    assert.equal(prefix.loadPrefix(), '#');
    assert.equal(settings.prefix, '#');
    assert.match(sock2.lastText(), /প্রিফিক্স এখন: `#`/);
    assert.match(sock2.lastText(), /কমান্ড এখনো `.` দিয়ে/);
    const sock3 = makeSock();
    await prefix(sock3, DM, OWNER_MSG('.prefix ab'));
    assert.match(sock3.lastText(), /ভুল প্রিফিক্স/);
    assert.equal(prefix.loadPrefix(), '#');
});

test('J/W1 prefix: non-owner blocked', async () => {
    const sock = makeSock();
    await prefix(sock, DM, USER_MSG('.prefix !'));
    assert.match(sock.lastText(), /শুধু ওনার/);
});

// --- waifu -----------------------------------------------------------------
test('J/W1 waifu: SFW category allowlist', () => {
    assert.deepEqual(Object.keys(waifu.SFW_CATEGORIES).sort(), ['kitsune', 'neko', 'waifu']);
});

test('J/W1 waifu: sends image from stubbed nekos.best', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        assert.match(String(url), /nekos\.best\/api\/v2\/waifu/);
        return {
            ok: true,
            json: async () => ({ results: [{ url: 'https://cdn.nekos.best/waifu.png', anime_name: 'Test Anime', artist_name: 'Tester' }] })
        };
    };
    try {
        const sock = makeSock();
        await waifu(sock, DM, USER_MSG('.waifu'));
        const sent = sock._sent[sock._sent.length - 1];
        assert.equal(sent.content.image.url, 'https://cdn.nekos.best/waifu.png');
        assert.match(sent.content.caption, /ওয়াইফু/);
        assert.match(sent.content.caption, /Test Anime/);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('J/W1 waifu: unknown category → usage, fetch failure → error', async () => {
    const sock = makeSock();
    await waifu(sock, DM, USER_MSG('.waifu nsfw'));
    assert.match(sock.lastText(), /শুধু SFW/);
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('net down'); };
    try {
        const sock2 = makeSock();
        await waifu(sock2, DM, USER_MSG('.waifu'));
        assert.match(sock2.lastText(), /আনা যায়নি/);
    } finally {
        globalThis.fetch = realFetch;
    }
});

// --- mood ------------------------------------------------------------------
test('J/W1 mood: endpoint map — sad→cry, shy→blush (nekos.best has no sad/shy)', () => {
    assert.equal(mood.MOODS.sad.endpoint, 'cry');
    assert.equal(mood.MOODS.shy.endpoint, 'blush');
    assert.equal(mood.MOODS.angry.endpoint, 'angry');
    assert.equal(mood.MOODS.happy.endpoint, 'happy');
    assert.equal(mood.MOODS.confused.endpoint, 'confused');
    assert.equal(mood.MOODS.heart.endpoint, 'hug');
    assert.ok(!('moon' in mood.MOODS));
});

test('J/W1 mood: moonPhase — known new moon + full moon', () => {
    const nm = mood.moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14)));
    assert.equal(nm.index, 0);
    assert.equal(nm.name, 'অমাবস্যা');
    assert.ok(nm.illuminationPct <= 1, 'new moon ~0% light, got ' + nm.illuminationPct);
    const fm = mood.moonPhase(new Date(Date.UTC(2000, 0, 21, 4, 40)));
    assert.equal(fm.index, 4);
    assert.equal(fm.name, 'পূর্ণিমা');
    assert.ok(fm.illuminationPct >= 99, 'full moon ~100% light, got ' + fm.illuminationPct);
    assert.match(mood.buildMoonCard(new Date(Date.UTC(2000, 0, 21, 4, 40))), /পূর্ণিমা/);
});

test('J/W1 mood: no args → usage; unknown mood → usage', async () => {
    const sock = makeSock();
    await mood(sock, DM, USER_MSG('.mood'));
    assert.match(sock.lastText(), /\.angry/);
    const sock2 = makeSock();
    await mood(sock2, DM, USER_MSG('.mood xyz'));
    assert.match(sock2.lastText(), /\.angry/);
});

test('J/W1 mood: .moon → local text card, no network', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('must not fetch for moon'); };
    try {
        const sock = makeSock();
        await mood(sock, DM, USER_MSG('.moon'), 'moon');
        assert.match(sock.lastText(), /চাঁদ/);
        assert.match(sock.lastText(), /আলো: \d+%/);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('J/W1 mood: gif mood sends video with gifPlayback', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        assert.match(String(url), /nekos\.best\/api\/v2\/angry/);
        return { ok: true, json: async () => ({ results: [{ url: 'https://cdn.nekos.best/angry.gif', anime_name: 'A' }] }) };
    };
    try {
        const sock = makeSock();
        await mood(sock, DM, USER_MSG('.angry'), 'angry');
        const sent = sock._sent[sock._sent.length - 1];
        assert.equal(sent.content.video.url, 'https://cdn.nekos.best/angry.gif');
        assert.equal(sent.content.gifPlayback, true);
    } finally {
        globalThis.fetch = realFetch;
    }
});

// --- main.js routing -------------------------------------------------------
test('J/W1 routing: mood bare-triggers → .mood <mood>', () => {
    for (const [bare, m] of [['.angry', 'angry'], ['.confused', 'confused'], ['.happy', 'happy'], ['.moon', 'moon'], ['.sad', 'sad'], ['.shy', 'shy'], ['.heart', 'heart']]) {
        const r = main.normalizeIncomingCommand(bare);
        assert.equal(r.base, '.mood', bare);
        assert.equal(r.args, m, bare);
    }
    const r = main.normalizeIncomingCommand('.happy extra words');
    assert.equal(r.base, '.mood');
    assert.equal(r.args, 'happy extra words');
});

test('J/W1 routing: .upscale → .remini, .bot_image → .fullpp', () => {
    assert.equal(main.normalizeIncomingCommand('.upscale https://x/y.jpg').base, '.remini');
    assert.equal(main.normalizeIncomingCommand('.bot_image').base, '.fullpp');
    assert.equal(main.normalizeIncomingCommand('.mood happy').base, '.mood');
});

test('J/W1 routing: live trigger set contains the new commands', () => {
    const set = main.getLiveTriggerSet();
    for (const c of ['fullpp', 'listban', 'prefix', 'waifu', 'mood', 'pinterest', 'terabox', 'fakeff', 'chinfo', 'gjid', 'jid', 'addspk', 'delspk', 'spk', 'antidemote', 'antipromote', 'antimedia', 'antisticker', 'greact', 'inactive', 'alwaysonline']) {
        assert.ok(set.has(c), 'live সেটে ' + c + ' নেই');
    }
    // .remini / .goodbye / .welcome আগের মতোই live।
    for (const c of ['remini', 'goodbye', 'welcome']) assert.ok(set.has(c), 'live সেটে ' + c + ' নেই');
});
