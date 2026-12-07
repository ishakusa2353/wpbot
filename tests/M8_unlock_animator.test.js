'use strict';
/**
 * Maya M8 — Issue M Phase 1: animator প্রক্রিয়া (M-R2)।
 *
 * fake sock এডিট ক্যাপচার করে: হুবহু ধাপ টেক্সট/ক্রম, ≤5 এডিট, প্রতি ধাপে
 * fail() টেক্সট, enableLiveEdit=false ব্রাঞ্চ, finally পরিষ্কার।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, links } = vpnUnlock;

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m8-anim-'));

after(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
    vpnUnlock._clearActiveForTests();
});

function vmessLink() {
    const profile = { v: '2', ps: 'dummy', add: HOST, port: '443', id: UUID, aid: '0', net: 'tcp', type: 'none', host: '', path: '', tls: '' };
    return 'vmess://' + links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'));
}

/** fake sock — sendMessage ক্যাপচার করে; edit: key হলে এডিট হিসেবে গোনে। */
function makeFakeSock() {
    const sent = [];
    let idSeq = 0;
    const sock = {
        user: { id: '8801869332798@s.whatsapp.net' },
        sent,
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `msg${++idSeq}` };
            sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
    return sock;
}

function makeFakeMessage() {
    return {
        key: { remoteJid: '8801869332798@s.whatsapp.net', fromMe: true, id: 'in1' },
        message: { conversation: '.unlock' }
    };
}

/** fake animator — update/finish/fail কল ক্রমসহ রেকর্ড করে। */
function makeFakeAnimatorFactory(capture) {
    return async (sock, chatId, opts, message) => {
        capture.created = true;
        capture.title = opts.title;
        capture.initialStatus = opts.initialStatus;
        const anim = {
            message: { key: { id: 'anim1' } },
            key: { id: 'anim1' },
            async update(pct, statusText) { capture.updates.push([pct, statusText]); },
            stop() { capture.stopped = true; },
            async finish(doneText, fopts) { capture.finished = doneText; capture.finishOpts = fopts; },
            async fail(errorText) { capture.failed = errorText; }
        };
        return anim;
    };
}

const CHAT = '8801869332798@s.whatsapp.net';

test('M8-animator: হুবহু ধাপ টেক্সট/ক্রম — create 10% → 30% → 60% → 85% → finish', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'pasted.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg'),
        minEditGapMs: 0, liveEdit: true
    });
    assert.equal(results[0].ok, true);
    assert.equal(capture.initialStatus, WORDS.STEP_FOUND);
    assert.deepEqual(capture.updates.map(([pct]) => pct), [30, 60, 85]);
    assert.ok(capture.updates[0][1].includes('ধরন চেনা গেছে: VMess — ডিকোড করা হচ্ছে…'));
    assert.equal(capture.updates[1][1], WORDS.STEP_DECODE);
    assert.equal(capture.updates[2][1], WORDS.STEP_VERIFY);
    assert.equal(capture.finished, WORDS.STEP_DONE);
    // মোট এডিট: 3 update + finish = 4 (≤5)।
    assert.ok(capture.updates.length + 1 <= 5);
    // document পাঠানো হয়েছে, ক্যাপশনে secret নেই।
    const doc = sock.sent.find((s) => s.content && s.content.document);
    assert.ok(doc, 'document পাঠানো হয়নি');
    assert.ok(!String(doc.content.caption).includes(UUID));
    assert.ok(!String(doc.content.caption).includes(HOST));
});

test('M8-animator: coalescing — 700ms গ্যাপের ভেতরে ধাপ জমে, finish-এর আগে flush', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'pasted.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg2'),
        minEditGapMs: 60 * 1000, liveEdit: true
    });
    assert.equal(results[0].ok, true);
    // সব ধাপ এক interval-এর ভেতরে শেষ — মাঝের এডিট স্কিপ, শেষটি flush।
    assert.ok(capture.updates.length <= 2, `edits: ${capture.updates.length}`);
    assert.equal(capture.finished, WORDS.STEP_DONE);
});

test('M8-animator: detect ব্যর্থ → fail(W-UNKNOWN), document নয়', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from('hello world not a config', 'utf8'), fileName: 'x.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg3'),
        minEditGapMs: 0, liveEdit: true
    });
    assert.equal(results[0].ok, false);
    assert.equal(capture.failed, WORDS.W_UNKNOWN);
    assert.equal(sock.sent.filter((s) => s.content && s.content.document).length, 0);
});

test('M8-animator: লক লেয়ার → fail() নয়; stop() + ফেল-কার্ড নোটিস (PATCH 26)', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const npvt = Buffer.concat([Buffer.from('NPVT1'), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])]);
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: npvt, fileName: 'x.npvt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg4'),
        minEditGapMs: 0, liveEdit: true
    });
    assert.equal(results[0].ok, false);
    assert.equal(results[0].locked, true);
    assert.equal(capture.failed, undefined, 'লক লেয়ারে fail() ডাকা যাবে না');
    assert.equal(capture.stopped, true);
    // PATCH 26 — নোটিস এখন ফেল-কার্ড: .npvt-তে 🔒 লাইন নেই, লম্বা
    // পাসওয়ার্ড-বুলেট নেই, history-সতর্কতা নেই।
    const cardMsg = sock.sent.find((s) => String(s.content.text || '').startsWith('❌ *আনলক ফেল*'));
    assert.ok(cardMsg, 'ফেল-কার্ড নোটিস পাঠানো হয়নি');
    const cardText = String(cardMsg.content.text);
    assert.ok(cardText.includes('📄 ফাইল: x.npvt'));
    assert.ok(cardText.includes('🔌 প্রোটোকল: NPV Tunnel'));
    assert.ok(cardText.includes('⚠️ এই ফরম্যাট এখনো খোলা যায় না'));
    assert.ok(cardText.endsWith('_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'));
    assert.ok(!cardText.includes('পাসওয়ার্ড'), 'কার্ডে পাসওয়ার্ড-শব্দ থাকা উচিত নয়');
    assert.ok(!cardText.includes('history'), 'কার্ডে history-সতর্কতা থাকা উচিত নয়');
});

test('M8-animator: enableLiveEdit=false → plain completion টেক্সট পাঠানো হয়', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'pasted.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg5'),
        minEditGapMs: 0, liveEdit: false
    });
    assert.equal(results[0].ok, true);
    const plain = sock.sent.find((s) => String(s.content.text || '').includes('আনলক করা ফাইল পাঠানো হয়েছে'));
    assert.ok(plain, 'liveEdit=false-এ plain completion টেক্সট নেই');
    assert.ok(sock.sent.find((s) => s.content && s.content.document), 'document পাঠানো হয়নি');
});

test('M8-animator: size-gate animator তৈরির আগেই — plain W-SIZE, animator নয়', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false, created: false };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.alloc(513 * 1024, 0x41), fileName: 'big.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg6'),
        minEditGapMs: 0, liveEdit: true
    });
    assert.equal(results[0].ok, false);
    assert.equal(results[0].code, 'OVERSIZE');
    assert.equal(capture.created, false, 'oversize-এ animator তৈরি করা যাবে না');
    assert.ok(sock.sent.some((s) => s.content.text === WORDS.W_SIZE));
});

test('M8-animator: finally পরিষ্কার — temp ফাইল অবশিষ্ট নেই', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    const tempDir = path.join(TMP, 'clean-check');
    await vpnUnlock.runUnlockFlow(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'pasted.txt'
    }], {
        animatorFactory: makeFakeAnimatorFactory(capture),
        tempDir, auditSink: () => {}, registryRoot: path.join(TMP, 'reg7'),
        minEditGapMs: 0, liveEdit: true
    });
    const left = fs.existsSync(tempDir) ? fs.readdirSync(tempDir) : [];
    assert.deepEqual(left, [], `temp ফাইল অবশিষ্ট: ${left.join(',')}`);
});

test('M8-animator: W-BUSY — একই চ্যাটে দ্বিতীয় আনলক চলতে দেওয়া হয় না', async () => {
    const sock = makeFakeSock();
    const capture = { updates: [], stopped: false };
    // প্রথম রান ধরে রাখতে লক হাতে সেট করো (TTL-লক সরাসরি পরীক্ষা)।
    const slowFactory = async () => {
        await new Promise((r) => setTimeout(r, 50));
        return makeFakeAnimatorFactory(capture)(sock, CHAT, {}, makeFakeMessage());
    };
    const p1 = vpnUnlock.runBatchUnlock(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'a.txt'
    }], { animatorFactory: slowFactory, tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg8'), minEditGapMs: 0, liveEdit: true });
    const r2 = await vpnUnlock.runBatchUnlock(sock, CHAT, makeFakeMessage(), [{
        buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'b.txt'
    }], { animatorFactory: makeFakeAnimatorFactory(capture), tempDir: TMP, auditSink: () => {}, registryRoot: path.join(TMP, 'reg8'), minEditGapMs: 0, liveEdit: true });
    assert.equal(r2[0].code, 'BUSY');
    assert.ok(sock.sent.some((s) => s.content.text === WORDS.W_BUSY));
    await p1;
});

// ── কমান্ড-স্তর গেট (T8/T9) ───────────────────────────────────────────────

const unlockCommand = require('../commands/unlock');
const cfglistCommand = require('../commands/cfglist');

test('M8-command: non-owner → W-GATE, কোনো document নয়', async () => {
    const sock = makeFakeSock();
    const msg = {
        key: { remoteJid: '8801000000000@s.whatsapp.net', fromMe: false, id: 'x1' },
        message: { conversation: '.unlock' }
    };
    await unlockCommand(sock, '8801000000000@s.whatsapp.net', msg, vmessLink());
    assert.ok(sock.sent.some((s) => s.content.text === WORDS.W_GATE));
    assert.equal(sock.sent.filter((s) => s.content && s.content.document).length, 0);
});

test('M8-command: গ্রুপে owner → W-GATE, ফাইল হ্যান্ডলিং নেই, উত্তর owner DM-এ', async () => {
    const sock = makeFakeSock();
    const msg = {
        key: { remoteJid: '120363000000000@g.us', participant: '8801869332798@s.whatsapp.net', fromMe: true, id: 'x2' },
        message: { conversation: '.unlock' }
    };
    await unlockCommand(sock, '120363000000000@g.us', msg, vmessLink());
    assert.ok(sock.sent.some((s) => s.chatId === '120363000000000@g.us' && s.content.text === WORDS.W_GATE));
    assert.equal(sock.sent.filter((s) => s.content && s.content.document).length, 0);
});

test('M8-command: owner DM-এ পেস্ট করা vmess লিংক → document পাঠানো হয়', async () => {
    const sock = makeFakeSock();
    const msg = {
        key: { remoteJid: CHAT, fromMe: true, id: 'x3' },
        message: { conversation: '.unlock' }
    };
    await unlockCommand(sock, CHAT, msg, vmessLink());
    const doc = sock.sent.find((s) => s.content && s.content.document);
    assert.ok(doc, 'document পাঠানো হয়নি');
    assert.ok(!String(doc.content.caption).includes(UUID));
    assert.ok(!String(doc.content.caption).includes(HOST));
});

test('M8-command: .cfglist — capability টেবিল + কভারেজ সংখ্যা, secret নেই', async () => {
    const sock = makeFakeSock();
    const msg = {
        key: { remoteJid: CHAT, fromMe: true, id: 'x4' },
        message: { conversation: '.cfglist' }
    };
    await cfglistCommand(sock, CHAT, msg);
    const text = sock.sent.map((s) => s.content.text || '').join('\n');
    assert.ok(text.includes('vmess:// লিংক — ✅ খোলা যায়'));
    assert.ok(text.includes('.hat (HA Tunnel) — ❌ এখনো খোলা যায় না'));
    assert.ok(text.includes('ডিকোডযোগ্য: 11 ধরন'));
    assert.ok(!text.includes(UUID));
});
