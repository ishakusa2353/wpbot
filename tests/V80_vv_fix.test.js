'use strict';
/**
 * Maya VV-FIX (2026-12-04) — .vv / .v2 লাইভ-ফেইলিউরের ফিক্স-ইউনিট টেস্ট।
 *
 * অডিট: VV-FAILURE-AUDIT-2026-12-04.md §7 D1–D8 (D6-2 কী-রিফ্রেশ বাদে)।
 *   D1 সাব-ক্যাপচার (wrapper-check, full unwrap নয়) + arrival ডায়াগনস্টিকস
 *   D2 স্টোর slimming — view-once র‍্যাপার-চেইনে depth cap শিথিল
 *   D3 স্টোর সাব-সকেটের ev-তেও বাঁধা
 *   D4 plain `.vv`-তে ডিস্ক-ভল্ট fallback
 *   D6 consent-gate: ওনার অথবা প্রেরক ছাড়া আনলক বন্ধ (.vv / .v2 / .vv last)
 *   D7 সৎ মেসেজ ("পুরোনো" নয়) + সৎ টিপ (VV_KEY_MISSING)
 *   D8 `.vv status`-এ ডায়াগনস্টিক রেট + reason-code লগ
 * পিন অপরিবর্তিত (নতুন কমান্ড নেই) — HF7_live_count স্যুটেই ধরে।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const viewonce = require('../commands/viewonce');
const vv2 = require('../commands/vv2');
const vault = require('../lib/viewOnceVault');
const diag = require('../lib/viewOnceDiagnostics');
const store = require('../lib/lightweight_store');
const sanitizer = require('../lib/core/errorSanitizer');

const APP_ROOT = path.join(__dirname, '..');
const DEFAULT_VAULT_DIR = path.join(__dirname, '..', 'vv_vault');
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 0x41)]);
const KEY32 = Buffer.from('fake-key-32-bytes-0123456789abcdef');

function tmpVault() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-vv-fix-vault-'));
    vault.setVaultDirForTests(dir);
    return dir;
}

function restoreVault() {
    vault.setDownloaderForTests(null);
    vault.setVaultDirForTests(DEFAULT_VAULT_DIR);
}

function fakeDownloader() {
    const calls = [];
    const fn = async (node, kind) => {
        calls.push({ hasUrl: Boolean(node?.url), hasDirectPath: Boolean(node?.directPath), kind });
        async function* gen() { yield JPEG; }
        return gen();
    };
    fn.calls = calls;
    return fn;
}

async function waitFor(fn, timeoutMs = 5000) {
    const start = Date.now();
    for (;;) {
        if (fn()) return true;
        if (Date.now() - start > timeoutMs) return false;
        await new Promise((r) => setTimeout(r, 50));
    }
}

// flagless V2: ভেতরের imageMessage-এ viewOnce flag নেই (আধুনিক আকৃতি)।
function flaglessV2Mek(id, chatId, { withKeys = true, participant = '' } = {}) {
    const node = { mimetype: 'image/jpeg', caption: 'test' };
    if (withKeys) {
        node.mediaKey = KEY32;
        node.directPath = '/fake/direct/path';
        node.url = 'https://mmg.whatsapp.net/fake-expired-token';
    }
    const key = { id, remoteJid: chatId, fromMe: false };
    if (participant) key.participant = participant;
    return {
        key,
        messageTimestamp: Math.floor(Date.now() / 1000) - 5,
        message: { viewOnceMessageV2: { message: { imageMessage: node } } }
    };
}

function keylessQuoted(stanzaParticipant = '') {
    return {
        viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } }
    };
}

function mockSock() {
    const sends = [];
    const sock = {
        sends,
        user: { id: '8801869332798:1@s.whatsapp.net' },
        sendMessage: async (jid, content, opts) => {
            sends.push({ jid, content, opts });
            return { key: { id: `m${sends.length}`, remoteJid: jid } };
        }
    };
    return sock;
}

function sentTexts(sock) {
    return sock.sends.map((s) => String(s.content?.text || s.content?.caption || '')).filter(Boolean);
}

function mockVvMessage({ chatId, participant = '', fromMe = false, text = '.vv', stanzaId = '', quotedParticipant = '', quotedMessage = null }) {
    const key = { remoteJid: chatId, id: `cmd-${Math.random().toString(36).slice(2, 8)}`, fromMe };
    if (participant) key.participant = participant;
    const ctx = { stanzaId };
    if (quotedParticipant) ctx.participant = quotedParticipant;
    if (quotedMessage) ctx.quotedMessage = quotedMessage;
    return {
        key,
        message: { extendedTextMessage: { text, contextInfo: ctx } }
    };
}

function freshRamVault() {
    global.__MAYA_VV_VAULT__ = new Map();
}

// --- D1 -----------------------------------------------------------------

test('D1: lib capture — flagless V2 (কী-সহ) ধরে, diagnostics লগ করে', () => {
    diag.resetForTests();
    freshRamVault();
    const mek = flaglessV2Mek('vv-d1-a', '8801000000000@s.whatsapp.net');
    assert.equal(vault.captureIncomingViewOnce(null, mek), true);
    assert.ok(global.__MAYA_VV_VAULT__.has('vv-d1-a'), 'RAM vault-এ এন্ট্রি আছে');
    const d = diag.getDiagnostics();
    assert.equal(d.total, 1);
    assert.equal(d.hasMediaKey, 1);
    assert.equal(d.byWrapper.viewOnceMessageV2, 1);
    diag.resetForTests();
    freshRamVault();
});

test('D1: lib capture — flagless V2 (কী-ছাড়া) ধরে, withNeither গোনে', () => {
    diag.resetForTests();
    freshRamVault();
    const mek = flaglessV2Mek('vv-d1-b', '8801000000000@s.whatsapp.net', { withKeys: false });
    assert.equal(vault.captureIncomingViewOnce(null, mek), true);
    assert.ok(global.__MAYA_VV_VAULT__.has('vv-d1-b'), 'কী-ছাড়া এন্ট্রিও RAM-এ থাকে');
    const d = diag.getDiagnostics();
    assert.equal(d.total, 1);
    assert.equal(d.withNeither, 1);
    assert.equal(d.hasMediaKey, 0);
    diag.resetForTests();
    freshRamVault();
});

test('D1: logArrivalFromMessage — flagless V2 থেকে boolean-মাত্র লগ', () => {
    diag.resetForTests();
    const mek = flaglessV2Mek('vv-d1-c', '8801000000000-1@g.us');
    assert.equal(diag.logArrivalFromMessage(mek, mek.message), true);
    const d = diag.getDiagnostics();
    assert.equal(d.total, 1);
    assert.equal(d.hasMediaKey, 1);
    assert.equal(d.byChatKind.group, 1);
    const keyless = flaglessV2Mek('vv-d1-d', '8801000000000@s.whatsapp.net', { withKeys: false });
    assert.equal(diag.logArrivalFromMessage(keyless, keyless.message), true);
    assert.equal(diag.getDiagnostics().withNeither, 1);
    diag.resetForTests();
});

// B3-প্যাটার্নের vm harness: আসল sessionManager সোর্স, stubbed require।
function loadSessionManagerVm() {
    const src = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
    const identityFn = (s) => s;
    const chalkStub = new Proxy({}, { get: () => identityFn });
    const pinoStub = () => ({ child: () => ({ info: () => {}, warn: () => {}, error: () => {} }), info: () => {}, warn: () => {}, error: () => {} });
    class NodeCacheStub { constructor() { this._m = new Map(); } get(k) { return this._m.get(k); } set(k, v) { this._m.set(k, v); return true; } del(k) { this._m.delete(k); } keys() { return [...this._m.keys()]; } flushAll() { this._m.clear(); } }
    const nodeRequire = require;
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(APP_ROOT, 'lib'),
        __filename: path.join(APP_ROOT, 'lib', 'sessionManager.js'),
        process, Buffer, console, setTimeout, clearTimeout, setInterval, clearInterval,
        require: (id) => {
            if (id === 'chalk') return chalkStub;
            if (id === 'pino') return pinoStub;
            if (id === 'node-cache') return NodeCacheStub;
            if (id === '@whiskeysockets/baileys') {
                return { default: () => ({}), useMultiFileAuthState: () => ({}), DisconnectReason: {}, jidDecode: () => null, jidNormalizedUser: (j) => j, makeCacheableSignalKeyStore: () => ({}), delay: async () => {} };
            }
            if (id === '../settings') return {};
            if (id === './hardwareScanner') return { getHardwareSnapshot: () => ({}) };
            if (id === './mayaProfile') return { getProfileReport: () => ({ profile: 'TEST', caps: {} }) };
            if (id === './waVersion') return { resolveWaVersion: () => ({}), clearMemoryCache: () => {} };
            if (id === './lightweight_store') return {};
            if (id === './myfunc') return { smsg: () => ({}) };
            if (id === './mayaUnwrap') return nodeRequire('../lib/mayaUnwrap');
            if (id === './viewOnceDiagnostics') return nodeRequire('../lib/viewOnceDiagnostics');
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox, { filename: 'sessionManager.vm.js' });
    return sandbox;
}

test('D1: sub-session cache — flagless V2 আর ড্রপ হয় না (vm)', () => {
    diag.resetForTests();
    const sb = loadSessionManagerVm();
    assert.equal(typeof sb.module.exports.cacheIncomingViewOnce, 'function', 'cacheIncomingViewOnce exported (test hook)');
    const mek = flaglessV2Mek('vv-d1-vm', '8801000000000@s.whatsapp.net');
    sb.module.exports.cacheIncomingViewOnce(mek, '8801869332798');
    // NOTE: vm-র ভেতরে তৈরি Map host-র Map-এর instanceof নয় (আলাদা
    // realm) — duck-typing-এ যাচাই করো, .has/.get cross-realm চলে।
    const vvVault = sb.__MAYA_VV_VAULT__;
    assert.ok(vvVault && typeof vvVault.has === 'function' && typeof vvVault.get === 'function', 'vm-এ vault Map আছে');
    assert.ok(vvVault.has('vv-d1-vm'), 'flagless V2 সাব-ক্যাশে ধরা পড়েছে');
    // সাধারণ মেসেজ ক্যাপচার হয় না, diagnostics-ও বাড়ে না।
    const before = diag.getDiagnostics().total;
    sb.module.exports.cacheIncomingViewOnce({ key: { id: 'plain-1', remoteJid: 'x@s.whatsapp.net' }, message: { conversation: 'hello' } }, '8801869332798');
    assert.equal(vvVault.has('plain-1'), false);
    assert.equal(diag.getDiagnostics().total, before);
    // ephemeral-মোড়া flagless V2-ও ধরে।
    const eph = { key: { id: 'vv-d1-vm2', remoteJid: '8801000000000@s.whatsapp.net', fromMe: false }, message: { ephemeralMessage: { message: flaglessV2Mek('vv-d1-vm2', 'x@s.whatsapp.net').message } } };
    sb.module.exports.cacheIncomingViewOnce(eph, '8801869332798');
    assert.ok(vvVault.has('vv-d1-vm2'), 'ephemeral-মোড়া flagless V2 ধরা পড়েছে');
    diag.resetForTests();
});

test('D1+D3: source — পুরো unwrap-তারপর-flag-চেক নেই; store.bind(subSock.ev) আছে', () => {
    const sm = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
    const smFn = sm.slice(sm.indexOf('function cacheIncomingViewOnce'), sm.indexOf('\nfunction trackBotSentId'));
    assert.match(smFn, /VV-FIX D1/);
    assert.doesNotMatch(smFn, /unwrapMessage\(cur\)/, 'সাব-ক্যাশে আর full unwrap নেই');
    assert.match(smFn, /ephemeralMessage\?\.message/);
    assert.match(sm, /store\.bind\(subSock\.ev\)/, 'D3: সাব-সকেটে store bind');
    const ix = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
    const ixFn = ix.slice(ix.indexOf('function cacheIncomingViewOnce'), ix.indexOf('\nfunction trackBotSentId'));
    assert.match(ixFn, /VV-FIX D1/);
    assert.doesNotMatch(ixFn, /unwrapMessage\(cur\)/, 'legacy fallback-এ আর full unwrap নেই');
});

// --- D2 + D3 --------------------------------------------------------------

test('D2: slimming — ephemeral-মোড়া V2-তে mediaKey বাঁচে, ভারী ফিল্ড ছাঁটে', () => {
    const ephV2 = {
        key: { remoteJid: '99420657959131@lid', id: 'vv-d2-a', fromMe: false },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: {
            ephemeralMessage: { message: { viewOnceMessageV2: { message: {
                imageMessage: { mediaKey: KEY32, directPath: '/d', url: 'https://u', mimetype: 'image/jpeg', jpegThumbnail: Buffer.alloc(5000, 1) }
            } } } }
        }
    };
    const slim = store._slimFullMessageForTests(ephV2);
    const kept = slim.message?.ephemeralMessage?.message?.viewOnceMessageV2?.message?.imageMessage;
    assert.ok(kept && Buffer.isBuffer(kept.mediaKey), 'ephemeral V2 mediaKey বেঁচেছে');
    assert.equal(kept.directPath, '/d');
    assert.equal(kept.jpegThumbnail, undefined, 'ভারী thumbnail এখনো ছাঁটে');
    // মোড়া-ছাড়া V2 আগের মতোই বাঁচে।
    const plain = { key: { remoteJid: 'x@s.whatsapp.net', id: 'vv-d2-b' }, messageTimestamp: 1, message: { viewOnceMessageV2: { message: { imageMessage: { mediaKey: KEY32 } } } } };
    assert.ok(store._slimFullMessageForTests(plain).message?.viewOnceMessageV2?.message?.imageMessage?.mediaKey, 'plain V2 mediaKey বাঁচে');
    // আসল কনটেন্টের গভীর nesting এখনো ছাঁটে (মেমরি-সুরক্ষা অক্ষুণ্ণ)।
    const deep = { key: { remoteJid: 'x@s.whatsapp.net', id: 'vv-d2-c' }, messageTimestamp: 1, message: { conversation: 'hi', a: { b: { c: { d: { e: { f: 'gone' } } } } } } };
    assert.equal(store._slimFullMessageForTests(deep).message?.a?.b?.c?.d, undefined, 'non-wrapper deep nesting ছাঁটে');
});

test('D2+D3: store.bind — দ্বিতীয় ev-তে বাঁধলেও মেসেজ স্টোরে ঢোকে', async () => {
    // persistence ছুঁই না: এই প্রসেসে writeToFile stub করে দাও — আর
    // রিস্টোর করো না (রিস্টোর করলে exit-hook খালি baileys_store.json
    // লিখে ফেলে — ট্রি-চার্ন)।
    store.writeToFile = () => {};
    try {
        const handlers = {};
        const fakeEv = { on: (evt, fn) => { handlers[evt] = fn; } };
        store.bind(fakeEv);
        assert.equal(typeof handlers['messages.upsert'], 'function', 'upsert listener বাঁধা হয়েছে');
        const chatId = '99420657959131@lid';
        const mek = flaglessV2Mek('vv-d3-a', chatId);
        mek.messageTimestamp = Math.floor(Date.now() / 1000);
        handlers['messages.upsert']({ messages: [mek] });
        const found = await store.loadMessage(chatId, 'vv-d3-a');
        assert.ok(found, 'দ্বিতীয় ev-র মেসেজ loadMessage-এ পাওয়া যায়');
        const node = found.message?.viewOnceMessageV2?.message?.imageMessage;
        assert.ok(node && Buffer.isBuffer(node.mediaKey), 'স্টোর করা কপিতে mediaKey আছে (D2)');
    } finally {
        delete store.messages['99420657959131@lid'];
        if (store.messages) {
            for (const k of Object.keys(store.messages)) {
                store.messages[k] = (store.messages[k] || []).filter((m) => m?.key?.id !== 'vv-d3-a');
                if (!store.messages[k].length) delete store.messages[k];
            }
        }
    }
});

// --- D4 -------------------------------------------------------------------

test('D4: plain .vv — RAM খালি থাকলেও ডিস্ক ভল্ট থেকে ফাইল ফেরত আসে', async () => {
    const dir = tmpVault();
    try {
        freshRamVault();
        vault.setDownloaderForTests(fakeDownloader());
        const chatId = '8801000000000@s.whatsapp.net';
        const mek = flaglessV2Mek('vv-d4-a', chatId);
        assert.equal(vault.captureIncomingViewOnce(null, mek), true);
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true, 'ডিস্কে ফাইল নামলো');
        // রিস্টার্টের ভান: RAM খালি করো — layer 1 মরবে, D4 ডিস্ক দেখবে।
        freshRamVault();
        const quoted = keylessQuoted();
        const payload = viewonce.extractViewOncePayload(quoted, { allowNormalMedia: false });
        assert.ok(payload && !payload.node.mediaKey, 'quoted পে-লোড কী-ছাড়া');
        const buf = await viewonce.downloadViewOnceSafe(
            {},
            payload,
            { stanzaId: 'vv-d4-a', quotedMessage: quoted },
            { key: { remoteJid: chatId, id: 'cmd-d4' } }
        );
        assert.ok(Buffer.isBuffer(buf), 'ডিস্ক fallback থেকে buffer এলো');
        assert.deepEqual(buf, JPEG, 'ডিস্কের JPEG হুবহু ফেরত');
    } finally {
        restoreVault();
        freshRamVault();
    }
});

// --- D6 + D7 + D8 ----------------------------------------------------------

test('D6: .vv gate — অপরিচিত প্রত্যাখ্যাত, প্রেরক ও ওনার অনুমোদিত', async () => {
    freshRamVault();
    const groupId = '8801000000000-111111@g.us';
    const sender = '8801408601481@lid';
    const stranger = '8801999888777@lid';
    const quoted = keylessQuoted();

    // অপরিচিত (গ্রুপে): refusal, কোনো মিডিয়া নয়।
    const sockB = mockSock();
    const msgB = mockVvMessage({ chatId: groupId, participant: stranger, text: '.vv', stanzaId: 'vv-d6-a', quotedParticipant: sender, quotedMessage: quoted });
    await viewonce(sockB, groupId, msgB);
    const textsB = sentTexts(sockB);
    assert.ok(textsB.some((t) => t.includes('শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন')), 'অপরিচিত refusal পেয়েছে');
    assert.equal(sockB.sends.some((s) => s.content?.image || s.content?.video || s.content?.audio), false, 'অপরিচিতকে মিডিয়া যায়নি');

    // প্রেরক শনাক্ত না হলে fail-closed।
    const sockU = mockSock();
    const msgU = mockVvMessage({ chatId: groupId, participant: stranger, text: '.vv', stanzaId: 'vv-d6-a', quotedParticipant: '', quotedMessage: quoted });
    await viewonce(sockU, groupId, msgU);
    assert.ok(sentTexts(sockU).some((t) => t.includes('শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন')), 'unknown-sender refusal');

    // প্রেরক (DM): গেট পেরিয়ে সৎ কী-এরর পায় — refusal নয়।
    const sockS = mockSock();
    const dmId = '99420657959131@lid';
    const msgS = mockVvMessage({ chatId: dmId, text: '.vv', stanzaId: 'vv-d6-a', quotedParticipant: dmId, quotedMessage: quoted });
    await viewonce(sockS, dmId, msgS);
    const textsS = sentTexts(sockS);
    assert.ok(textsS.some((t) => t.includes('পৌঁছায়নি')), 'প্রেরক সৎ কী-এরর পেয়েছে');
    assert.equal(textsS.some((t) => t.includes('শুধু বটের ওনার')), false, 'প্রেরককে refusal দেওয়া হয়নি');

    // ওনার (fromMe): গেট পেরোয়।
    const sockO = mockSock();
    const msgO = mockVvMessage({ chatId: dmId, fromMe: true, text: '.vv', stanzaId: 'vv-d6-a', quotedParticipant: sender, quotedMessage: quoted });
    await viewonce(sockO, dmId, msgO);
    assert.ok(sentTexts(sockO).some((t) => t.includes('পৌঁছায়নি')), 'ওনার সৎ কী-এরর পেয়েছে');
    freshRamVault();
});

test('D6: .vv last gate — অপরিচিত প্রত্যাখ্যাত, প্রেরক মিডিয়া পায়', async () => {
    const dir = tmpVault();
    try {
        freshRamVault();
        vault.setDownloaderForTests(fakeDownloader());
        const groupId = '8801000000000-222222@g.us';
        const sender = '8801408601481@s.whatsapp.net';
        const stranger = '8801999888777@s.whatsapp.net';
        const mek = flaglessV2Mek('vv-d6-last', groupId, { participant: sender });
        assert.equal(vault.captureIncomingViewOnce(null, mek), true);
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true, 'ডিস্কে ফাইল নামলো');

        const sockB = mockSock();
        const msgB = mockVvMessage({ chatId: groupId, participant: stranger, text: '.vv last' });
        await viewonce(sockB, groupId, msgB);
        assert.ok(sentTexts(sockB).some((t) => t.includes('শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন')), 'অপরিচিত .vv last-এ refusal');
        assert.equal(sockB.sends.some((s) => s.content?.image || s.content?.video || s.content?.audio), false, 'অপরিচিতকে মিডিয়া যায়নি');

        const sockA = mockSock();
        const msgA = mockVvMessage({ chatId: groupId, participant: sender, text: '.vv last' });
        await viewonce(sockA, groupId, msgA);
        assert.ok(sockA.sends.some((s) => s.content?.image), 'প্রেরক .vv last-এ ছবি পেয়েছে');
    } finally {
        restoreVault();
        freshRamVault();
    }
});

test('D6: .v2 gate — অপরিচিত প্রত্যাখ্যাত, প্রেরক DM-এ মিডিয়া পায়', async () => {
    const dir = tmpVault();
    try {
        freshRamVault();
        vault.setDownloaderForTests(fakeDownloader());
        const groupId = '8801000000000-333333@g.us';
        const sender = '8801408601481@s.whatsapp.net';
        const stranger = '8801999888777@s.whatsapp.net';
        const mek = flaglessV2Mek('vv-d6-v2', groupId, { participant: sender });
        assert.equal(vault.captureIncomingViewOnce(null, mek), true);
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true, 'ডিস্কে ফাইল নামলো');

        const quoted = keylessQuoted();
        const sockB = mockSock();
        const msgB = mockVvMessage({ chatId: groupId, participant: stranger, text: '.v2', stanzaId: 'vv-d6-v2', quotedParticipant: sender, quotedMessage: quoted });
        await vv2(sockB, groupId, msgB, stranger);
        assert.ok(sentTexts(sockB).some((t) => t.includes('শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন')), 'অপরিচিত .v2-তে refusal');
        assert.equal(sockB.sends.some((s) => s.content?.image), false, 'অপরিচিতকে stealth মিডিয়া যায়নি');

        // প্রেরক: RAM খালি করে দাও — D4 ডিস্ক fallback দিয়ে DM-এ যাবে।
        freshRamVault();
        const sockA = mockSock();
        const msgA = mockVvMessage({ chatId: groupId, participant: sender, text: '.v2', stanzaId: 'vv-d6-v2', quotedParticipant: sender, quotedMessage: quoted });
        await vv2(sockA, groupId, msgA, sender);
        const dmSend = sockA.sends.find((s) => s.jid === sender && s.content?.image);
        assert.ok(dmSend, 'প্রেরকের DM-এ ছবি গেছে');
        // নিশ্চিতকরণ গ্রুপে যায় (ASCII 'View-Once' দিয়ে মেলাও — সোর্সের
        // বাংলা যুক্তাক্ষরের ইউনিকোড-রূপ টেস্ট-লেখকের থেকে আলাদা হতে পারে)।
        const groupConfirm = sockA.sends.find((s) => s.jid === groupId && String(s.content?.text || '').includes('View-Once'));
        assert.ok(groupConfirm, 'গ্রুপে stealth-নিশ্চিতকরণ এসেছে');
    } finally {
        restoreVault();
        freshRamVault();
    }
});

test('D7: সৎ এরর — "পুরোনো" নেই, code VV_KEY_MISSING, টিপ সৎ', async () => {
    const vSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'viewonce.js'), 'utf8');
    const vaultSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'viewOnceVault.js'), 'utf8');
    assert.doesNotMatch(vSrc, /পুরোনো ভিউ-ওয়ান্সটির/, 'viewonce.js-এ পুরোনো লেবেল নেই');
    assert.doesNotMatch(vaultSrc, /পুরোনো ভিউ-ওয়ান্সটির/, 'viewOnceVault.js-এ পুরোনো লেবেল নেই');
    const sanSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'core', 'errorSanitizer.js'), 'utf8');
    assert.match(sanSrc, /VV_KEY_MISSING/, 'sanitizer-এ VV_KEY_MISSING টিপ-শাখা আছে');

    freshRamVault();
    const quoted = keylessQuoted();
    const payload = viewonce.extractViewOncePayload(quoted, { allowNormalMedia: false });
    let err = null;
    try {
        await viewonce.downloadViewOnceSafe({}, payload, { stanzaId: 'vv-d7-a', quotedMessage: quoted }, { key: { remoteJid: 'x@s.whatsapp.net', id: 'cmd-d7' } });
    } catch (e) { err = e; }
    assert.ok(err, 'কী-ছাড়া ডাউনলোড throw করে');
    assert.equal(err.code, 'VV_KEY_MISSING');
    assert.equal(err.message.includes('পুরোনো'), false, 'এরর-মেসেজে পুরোনো নেই');
    assert.ok(err.message.includes('পৌঁছায়নি'), 'সৎ কারণ আছে');
    const txt = sanitizer.userErrorText(err, '❌ *ভিউ-ওয়ান্স আনলক ব্যর্থ হয়েছে*');
    assert.ok(txt.includes('প্রেরককে নতুন করে পাঠাতে বলো'), 'সৎ টিপ');
    assert.equal(txt.includes('একটু পরে আবার চেষ্টা করো'), false, 'মিথ্যা retry-টিপ নেই');
    freshRamVault();
});

test('D8: reason-code — ram-keyless / store-keyless / quoted-stripped আলাদা হয়', async () => {
    freshRamVault();
    const quoted = keylessQuoted();
    const ctx = { stanzaId: 'vv-d8-a', quotedMessage: quoted };
    // কিছুই নেই → quoted-stripped।
    await viewonce.resolveFullViewOncePayload({}, 'x@s.whatsapp.net', ctx);
    assert.equal(viewonce.getLastResolveReason(), 'quoted-stripped');
    // RAM-এ কী-ছাড়া এন্ট্রি → ram-keyless।
    global.__MAYA_VV_VAULT__.set('vv-d8-a', { key: { id: 'vv-d8-a' }, message: quoted, ts: Date.now() });
    await viewonce.resolveFullViewOncePayload({}, 'x@s.whatsapp.net', ctx);
    assert.equal(viewonce.getLastResolveReason(), 'ram-keyless');
    freshRamVault();
    // স্টোরে কী-ছাড়া মেসেজ → store-keyless।
    const mockStoreSock = { store: { loadMessage: async () => ({ message: quoted }) } };
    await viewonce.resolveFullViewOncePayload(mockStoreSock, 'x@s.whatsapp.net', ctx);
    assert.equal(viewonce.getLastResolveReason(), 'store-keyless');
    freshRamVault();
});

test('D8: .vv status — arrival ডায়াগনস্টিকস দেখায়', async () => {
    const dir = tmpVault();
    try {
        diag.resetForTests();
        diag.logArrival({ hasMediaKey: true, hasDirectPath: true, hasUrl: true, wrapper: 'viewOnceMessageV2', chatKind: 'dm' }, 1000000);
        diag.logArrival({ hasMediaKey: false, hasDirectPath: false, hasUrl: false, wrapper: 'ephemeralMessage', chatKind: 'dm' }, 1000000);
        const sock = mockSock();
        const msg = mockVvMessage({ chatId: '8801869332798@s.whatsapp.net', fromMe: true, text: '.vv status' });
        await viewonce(sock, '8801869332798@s.whatsapp.net', msg);
        const text = sentTexts(sock).join('\n');
        assert.ok(text.includes('Arrival'), 'status-এ Arrival লাইন আছে');
        assert.ok(text.includes('2টি'), 'মোট 2টি দেখায়');
        assert.ok(text.includes('50%'), 'কী-সহ 50% দেখায়');
        assert.ok(text.includes('1টি'), 'কী-ছাড়া 1টি দেখায়');
        diag.resetForTests();
    } finally {
        restoreVault();
    }
});
