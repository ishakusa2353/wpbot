// ─────────────────────────────────────────────────────────────────────────────
// J-import (Shotfix) — Wave 4 tests: inactive, alwaysonline, goodbye/welcome
// `test` subcommand, meta/desc sweep (issue B durable source), export-shape
// (execMod-রেজোলিউশন) ও main.js ওয়্যারিং-মার্কার।
// এই ফাইলে process.chdir(tmp) করা হয় — lib/index-এর userGroupData.json
// যাতে tmp-তে যায়। node-fetch require.cache-এ স্টাব করা হয় (goodbye-র
// কার্ড-ছবি ফেচ যাতে নেটওয়ার্কে না যায়)।
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'j-wave4-'));
process.chdir(TMP);
process.env.MAYA_MESSAGE_COUNT_FILE = path.join(TMP, 'messageCount.json');
process.env.MAYA_ALWAYSONLINE_FILE = path.join(TMP, 'alwaysonline.json');

// node-fetch স্টাব — goodbye.js require-এর আগেই ক্যাশে বসাতে হয়।
const nodeFetchPath = require.resolve('node-fetch');
require.cache[nodeFetchPath] = {
    id: nodeFetchPath,
    filename: nodeFetchPath,
    loaded: true,
    exports: async () => ({ ok: false })
};

const inactive = require('../commands/inactive');
const alwaysonline = require('../commands/alwaysonline');
const goodbye = require('../commands/goodbye');
const welcome = require('../commands/welcome');
const { CATEGORIES, PERMISSIONS, _internals } = require('../lib/mayaCommandRegistry');
const { extractMeta } = _internals;

const BOT = '8801869332798@s.whatsapp.net';
const ADMIN = '8801911111111@s.whatsapp.net';
const USER = '8801922222222@s.whatsapp.net';
const USER2 = '8801933333333@s.whatsapp.net';
const GROUP = '120363999@g.us';
const DM = '8801911111111@s.whatsapp.net';

function makeSock(overrides = {}) {
    const sent = [];
    const sock = {
        user: { id: '8801869332798:12@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return { key: { id: 'mock-' + sent.length } };
        },
        groupMetadata: async () => ({
            subject: 'Test Group',
            participants: [
                { id: BOT, admin: 'admin' },
                { id: ADMIN, admin: 'admin' },
                { id: USER, admin: null },
                { id: USER2, admin: null }
            ]
        }),
        profilePictureUrl: async () => { throw new Error('no pic'); },
        ...overrides
    };
    sock._sent = sent;
    sock.lastText = () => {
        const m = sent[sent.length - 1];
        return m ? (m.content.text || m.content.caption || '') : '';
    };
    sock.texts = () => sent.map((s) => s.content.text || s.content.caption || '');
    return sock;
}
function makeMessage({ text = '', fromMe = false, participant = USER, remoteJid = GROUP } = {}) {
    const msg = { key: { remoteJid, fromMe, id: 'msg1' } };
    if (participant) msg.key.participant = participant;
    msg.message = { conversation: text };
    return msg;
}

// --- inactive ----------------------------------------------------------------
test('J/W4 inactive: lists zero-message members + counting-since', async () => {
    const counts = {};
    counts[GROUP] = {};
    counts[GROUP][ADMIN] = 5;
    counts[GROUP][USER] = 0;
    fs.writeFileSync(process.env.MAYA_MESSAGE_COUNT_FILE, JSON.stringify(counts, null, 2));
    const sock = makeSock();
    await inactive(sock, GROUP, makeMessage({ text: '.inactive' }));
    const text = sock.lastText();
    assert.match(text, /নিষ্ক্রিয় মেম্বার\* \(2 জন\)/);
    assert.match(text, /8801922222222/);
    assert.match(text, /8801933333333/);
    assert.doesNotMatch(text, /8801911111111/);
    assert.match(text, /গোনা শুরু: /);
    assert.match(text, /সক্রিয়: 1 জন • মোট: 4 জন/);
    const sent = sock._sent[sock._sent.length - 1];
    assert.ok((sent.content.mentions || []).includes(USER));
    assert.ok((sent.content.mentions || []).includes(USER2));
});

test('J/W4 inactive: no counts yet → honest empty; DM → groupOnly', async () => {
    try { fs.unlinkSync(process.env.MAYA_MESSAGE_COUNT_FILE); } catch {}
    const sock = makeSock();
    await inactive(sock, GROUP, makeMessage({ text: '.inactive' }));
    assert.match(sock.lastText(), /এখনো কোনো মেসেজ গোনা হয়নি/);
    const sock2 = makeSock();
    await inactive(sock2, DM, makeMessage({ text: '.inactive', remoteJid: DM }));
    assert.match(sock2.lastText(), /শুধু গ্রুপে/);
});

test('J/W4 inactive: loadCounts tolerates missing/corrupt file', () => {
    try { fs.unlinkSync(process.env.MAYA_MESSAGE_COUNT_FILE); } catch {}
    assert.deepEqual(inactive.loadCounts(GROUP), { counts: {}, sinceMs: 0 });
    fs.writeFileSync(process.env.MAYA_MESSAGE_COUNT_FILE, '{broken');
    assert.deepEqual(inactive.loadCounts(GROUP), { counts: {}, sinceMs: 0 });
});

// --- alwaysonline ------------------------------------------------------------
test('J/W4 alwaysonline: toggle + apply + cache', async () => {
    alwaysonline._resetCache();
    assert.equal(alwaysonline.isAlwaysOnline(), false);
    assert.equal(alwaysonline.setAlwaysOnline(true), true);
    assert.equal(alwaysonline.isAlwaysOnline(), true);
    const presence = [];
    const sock = makeSock({ sendPresenceUpdate: async (st) => { presence.push(st); } });
    assert.equal(await alwaysonline.applyAlwaysOnline(sock), true);
    assert.deepEqual(presence, ['available']);
    assert.equal(alwaysonline.setAlwaysOnline(false), true);
    assert.equal(alwaysonline.isAlwaysOnline(), false);
    assert.equal(await alwaysonline.applyAlwaysOnline(sock), false);
    assert.equal(presence.length, 1);
});

test('J/W4 alwaysonline: command on/off/status + owner gate', async () => {
    alwaysonline._resetCache();
    const presence = [];
    const sock = makeSock({ sendPresenceUpdate: async (st) => { presence.push(st); } });
    const ownerMsg = makeMessage({ text: '.alwaysonline', fromMe: true, participant: '', remoteJid: DM });
    await alwaysonline(sock, DM, ownerMsg, '');
    assert.match(sock.lastText(), /বর্তমান: OFF/);
    const sock2 = makeSock({ sendPresenceUpdate: async (st) => { presence.push(st); } });
    await alwaysonline(sock2, DM, makeMessage({ text: '.alwaysonline on', fromMe: true, participant: '', remoteJid: DM }), 'on');
    assert.match(sock2.lastText(), /অলওয়েজ-অনলাইন ON/);
    assert.deepEqual(presence, ['available']);
    const sock3 = makeSock({ sendPresenceUpdate: async (st) => { presence.push(st); } });
    await alwaysonline(sock3, DM, makeMessage({ text: '.alwaysonline off', fromMe: true, participant: '', remoteJid: DM }), 'off');
    assert.deepEqual(presence, ['available', 'unavailable']);
    const sock4 = makeSock();
    await alwaysonline(sock4, DM, makeMessage({ text: '.alwaysonline on', participant: USER, remoteJid: DM }), 'on');
    assert.match(sock4.lastText(), /শুধু ওনার/);
});

// --- goodbye / welcome test --------------------------------------------------
test('J/W4 goodbye test: admin fires the leave card (force, even when OFF)', async () => {
    const sock = makeSock();
    const msg = makeMessage({ text: '.goodbye test', participant: ADMIN });
    await goodbye.goodbyeCommand(sock, GROUP, msg, 'test');
    const texts = sock.texts();
    assert.ok(texts.some((t) => /টেস্ট বিদায়-কার্ড পাঠানো হয়েছে/.test(t)), 'confirmation missing: ' + JSON.stringify(texts));
    assert.ok(texts.some((t) => /goodbye OFF/.test(t)), 'OFF নোট থাকা উচিত');
    assert.ok(texts.length >= 2, 'কার্ড + কনফার্মেশন — দুটো মেসেজ');
});

test('J/W4 goodbye test: non-admin cannot fire test card', async () => {
    const sock = makeSock();
    const msg = makeMessage({ text: '.goodbye test', participant: USER });
    await goodbye.goodbyeCommand(sock, GROUP, msg, 'test');
    const texts = sock.texts();
    assert.ok(!texts.some((t) => /টেস্ট বিদায়-কার্ড/.test(t)), 'non-admin টেস্ট চালাতে পারবে না');
    assert.ok(texts.some((t) => /অ্যাডমিন/.test(t)));
});

test('J/W4 welcome test: admin fires the join card (force, even when OFF)', async () => {
    const sock = makeSock();
    const msg = makeMessage({ text: '.welcome test', participant: ADMIN });
    await welcome.welcomeCommand(sock, GROUP, msg, 'test');
    const texts = sock.texts();
    assert.ok(texts.some((t) => /টেস্ট স্বাগত-কার্ড পাঠানো হয়েছে/.test(t)), 'confirmation missing: ' + JSON.stringify(texts));
    assert.ok(texts.some((t) => /স্বাগতম/.test(t)), 'কার্ডে স্বাগতম থাকা উচিত');
});

test('J/W4 welcome test: non-admin blocked; non-test still goes to config', async () => {
    const sock = makeSock();
    const msg = makeMessage({ text: '.welcome test', participant: USER });
    await welcome.welcomeCommand(sock, GROUP, msg, 'test');
    assert.ok(!sock.texts().some((t) => /টেস্ট স্বাগত-কার্ড/.test(t)));
});

// --- meta sweep (issue B durable source) --------------------------------------
const NEW_FILES = [
    'fullpp', 'listban', 'prefix', 'waifu', 'mood', 'pinterest', 'terabox',
    'fakeff', 'chinfo', 'gjid', 'jid', 'addspk', 'delspk', 'spk',
    'antidemote', 'antipromote', 'antimedia', 'antisticker', 'greact',
    'inactive', 'alwaysonline', 'remini'
];
test('J/W4 meta: every new/edited command file has a real Bengali desc', () => {
    for (const name of NEW_FILES) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', name + '.js'), 'utf8');
        const { meta, error } = extractMeta(src, name + '.js');
        assert.equal(error, null, name + ': meta extract error ' + error);
        assert.ok(meta, name + ': module.exports.meta নেই');
        assert.equal(typeof meta.descBengali, 'string', name + ': descBengali নেই');
        assert.ok(meta.descBengali.trim().length > 0, name + ': descBengali খালি');
        assert.ok(meta.descBengali.length <= 40, name + ': descBengali ৪০ অক্ষরের বেশি: ' + meta.descBengali);
        assert.ok(!/^কমান্ড:/.test(meta.descBengali), name + ': desc "কমান্ড:" দিয়ে শুরু');
        assert.notEqual(meta.descBengali, '.' + name, name + ': desc নামের সমান');
        assert.ok(CATEGORIES.includes(meta.category), name + ': ভুল category ' + meta.category);
        assert.ok(PERMISSIONS.includes(meta.perm), name + ': ভুল perm ' + meta.perm);
        assert.equal(meta.name, '.' + name, name + ': meta.name ফাইলের নামের সাথে মেলে না');
    }
});

test('J/W4 meta: remini keeps FALLBACK desc + gains .upscale alias', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'remini.js'), 'utf8');
    const { meta } = extractMeta(src, 'remini.js');
    assert.equal(meta.descBengali, 'ছবি HD এনহ্যান্স করো');
    assert.equal(meta.category, 'sticker');
    assert.ok((meta.aliases || []).includes('.upscale'));
});

// --- export shape (execMod resolution) ----------------------------------------
function resolveExecFn(mod, name) {
    if (typeof mod === 'function') return mod;
    if (mod && typeof mod.default === 'function') return mod.default;
    if (mod && typeof mod === 'object') {
        const cap = name[0].toUpperCase() + name.slice(1);
        return mod[name + 'Command'] || mod['handle' + cap + 'Command'] || mod.execute || mod.run
            || Object.entries(mod).find(([k, v]) => /Command$/i.test(k) && typeof v === 'function')?.[1];
    }
    return undefined;
}
test('J/W4 shape: every new command file resolves like execMod expects', () => {
    for (const name of NEW_FILES) {
        const mod = require('../commands/' + name);
        const fn = resolveExecFn(mod, name);
        assert.equal(typeof fn, 'function', name + ': execMod-রেজোলিউশনে ফাংশন পাওয়া যায়নি');
    }
    for (const name of ['goodbye', 'welcome']) {
        const mod = require('../commands/' + name);
        const fn = resolveExecFn(mod, name);
        assert.equal(typeof fn, 'function', name + ': execMod-রেজোলিউশনে ফাংশন পাওয়া যায়নি');
    }
});

// --- main.js wiring markers ---------------------------------------------------
test('J/W4 wiring: main.js-এ J-import হুকগুলো আছে', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    for (const marker of [
        "'..upscale': '.remini'",
        "'..bot_image': '.fullpp'",
        'MOOD_TRIGGERS',
        'handlePromoteEvent',
        'handleDemoteEvent',
        'handleMediaMessage',
        'handleStickerMessage',
        'maybeReact',
        'applyAlwaysOnline'
    ]) {
        assert.ok(src.includes(marker.replace('..', '.')), 'main.js-এ নেই: ' + marker);
    }
});
