'use strict';
/**
 * Maya PATCH 26 — DARK TUNNEL FORMAT RESEARCH + FAIL-CARD REDESIGN
 * (Prime-র নির্দেশ 2026-12-01 18:20 — ফেল মেসেজের ডিজাইন, একই কমিটে)।
 *
 * রিসার্চের সিদ্ধান্ত (পাবলিক সোর্স): `.dark` আসলে base64-JSON নয় —
 * পাবলিক লেবেল অনুযায়ী AES-CFB-256 + MessagePack (FrontierTM/
 * Pantegnos), অ্যাপ-বাঁধা চাবিতে এনক্রিপ্টেড; nested দ্বিতীয়
 * base64-JSON স্তর বলে কিছু নেই। চাবি/IV/বাইট-বিন্যাস প্রকাশ্যে
 * পাওয়া যায়নি — আসল ডিকোডার লিখতে স্যাম্পল + dark.go পড়া লাগবে।
 * Dark Tunnel-এ পাসওয়ার্ড দিয়ে এক্সপোর্টের অপশনই নেই (Prime নিশ্চিত
 * করেছেন) — তাই `.dark` কখনো "পাসওয়ার্ড দিয়ে লক করা" নয়।
 *
 * প্রমাণ: (a) ফেল-কার্ড ঠিক ৫ লাইন — ❌ আনলক ফেল / 📄 ফাইল / 🔌
 * প্রোটোকল / 🔒 বা ⚠️ কারণ-লাইন / _✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_; (b) 🔒
 * লাইন শুধু PASSWORD_REQUIRED-এ (.npvs) — .dark (DARKTUNNEL_ENCRYPTED)
 * ও .npvt (LOCKED_NO_KEY) — কখনো নয়; (c) W_LOCKED + লম্বা বুলেট-
 * ব্যাখ্যা মুছে গেছে — WORDS-এও নেই, কার্ডেও নেই; (d) Flow B শুধু
 * নোটিস মেসেজের id-তে চলে — নতুন কার্ডেও কাজ করে (নিচের টেস্ট);
 * (e) ব্যাচ সারাংশে .dark/.npvt-তে "পাসওয়ার্ড লাগবে" আর নেই।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID) — কখনো আসল স্যাম্পল নয়।
 * Prime-র আসল ফাইল (SGX - RYZE 🇸🇬.dark) কখনো পড়া/কপি করা হয়নি।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { links, delivery, passwords } = vpnUnlock;
const { buildFailCaption, buildDeliveredCaption } = delivery;
const { WORDS } = require('../lib/vpnUnlock/words');
const darkPlugin = require('../lib/vpnUnlock/plugins/darktunnel');

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const SINK = () => {};
const OPTS = { auditSink: SINK };

function darkLinkWith(profile) {
    return `darktunnel://${links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'))}`;
}
function lockedDarkLink() {
    return darkLinkWith({
        type: 'vmess', name: 'SGX - RYZE', locked: true, cipher: 'aes-256-gcm',
        data: Buffer.from('dummy-ciphertext-bytes-0123456789abcdef', 'utf8').toString('base64')
    });
}
function opaqueBytes(n) {
    const b = Buffer.alloc(n);
    for (let i = 0; i < n; i++) b[i] = (i * 37 + 11) % 256;
    return b;
}
function makeSock() {
    const sent = [];
    return {
        sent,
        user: { id: '8801869332798@s.whatsapp.net' },
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `m${sent.length + 1}` };
            sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
}
function makeAnimatorFactory(capture) {
    return async () => ({
        message: { key: { id: 'anim1' } }, key: { id: 'anim1' },
        async update() { if (capture) capture.updates.push(1); },
        stop() { if (capture) capture.stopped = true; },
        async finish() {},
        async fail(text) { if (capture) capture.failed = text; }
    });
}
function tmpDir(tag) {
    return fs.mkdtempSync(path.join(os.tmpdir(), `maya-p26-${tag}-`));
}
const CHAT = '8801869332798@s.whatsapp.net';
function flowOpts(sock, tag) {
    return {
        auditSink: SINK, liveEdit: false,
        animatorFactory: makeAnimatorFactory(),
        tempDir: tmpDir(tag), registryRoot: path.join(tmpDir(`${tag}reg`), 'reg'),
        minEditGapMs: 0
    };
}

// ── (a) ফেল-কার্ডের আকৃতি — Prime-র খসড়া হুবহু ─────────────────────────

test('P26/a: .dark ফেল-কার্ড — ঠিক ৫ লাইন, খসড়া হুবহু, পাসওয়ার্ড-শব্দ নেই', () => {
    const card = buildFailCaption({
        fileName: 'SGX - RYZE 🇸🇬.dark', protocolName: 'Dark Tunnel',
        reason: 'এই ফরম্যাট এখনো খোলা যায় না', passwordLocked: false
    });
    const lines = card.split('\n');
    assert.equal(lines.length, 5, `কার্ড ঠিক ৫ লাইন হওয়া উচিত, পাওয়া গেছে ${lines.length}`);
    assert.equal(lines[0], '❌ *আনলক ফেল*');
    assert.equal(lines[1], '📄 ফাইল: SGX - RYZE 🇸🇬.dark');
    assert.equal(lines[2], '🔌 প্রোটোকল: Dark Tunnel');
    assert.equal(lines[3], '⚠️ এই ফরম্যাট এখনো খোলা যায় না');
    assert.equal(lines[4], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    for (const gone of ['পাসওয়ার্ড', 'Encrypted', 'রিপ্লাইয়ে', 'history', 'এনক্রিপশনের নিয়ম', 'ছাড়া এটি কেউ']) {
        assert.ok(!card.includes(gone), `কার্ডে '${gone}' থাকা উচিত নয়`);
    }
});

test('P26/a2: সত্যিকারের পাসওয়ার্ড-লক কার্ড — 🔒 লাইন আছে, ⚠️ লাইন নেই', () => {
    const card = buildFailCaption({
        fileName: 'config.npvs', protocolName: 'NPV Tunnel',
        reason: 'এই ফরম্যাট এখনো খোলা যায় না', passwordLocked: true
    });
    const lines = card.split('\n');
    assert.equal(lines.length, 5);
    assert.equal(lines[0], '❌ *আনলক ফেল*');
    assert.equal(lines[1], '📄 ফাইল: config.npvs');
    assert.equal(lines[2], '🔌 প্রোটোকল: NPV Tunnel');
    assert.equal(lines[3], '🔒 Encrypted by password');
    assert.equal(lines[4], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    assert.ok(!card.includes('⚠️'), 'পাসওয়ার্ড-লক কার্ডে ⚠️ কারণ-লাইন থাকা উচিত নয়');
});

test('P26/a3: ফাইলের নামে নতুন লাইন / অনেক লম্বা নাম — কার্ডের আকৃতি ভাঙে না', () => {
    const card = buildFailCaption({
        fileName: 'evil\nname.dark', protocolName: 'Dark Tunnel',
        reason: 'এই ফরম্যাট এখনো খোলা যায় না', passwordLocked: false
    });
    assert.equal(card.split('\n').length, 5, 'নতুন লাইন নামে ঢুকলে কার্ড ৫ লাইনেই থাকতে হবে');
    assert.ok(card.includes('📄 ফাইল: evil name.dark'));
    const long = buildFailCaption({
        fileName: `${'x'.repeat(100)}.dark`, protocolName: 'Dark Tunnel',
        reason: 'এই ফরম্যাট এখনো খোলা যায় না', passwordLocked: false
    });
    assert.equal(long.split('\n').length, 5);
    assert.ok(long.split('\n')[1].length <= '📄 ফাইল: '.length + 64);
});

// ── (b) failCaptionFor — কোড → কারণ-লাইন + 🔒 গেট ───────────────────────

test('P26/b: failCaptionFor — .dark/.npvt-তে 🔒 নেই, .npvs-এ আছে', () => {
    const dark = vpnUnlock.failCaptionFor(
        { code: 'DARKTUNNEL_ENCRYPTED', protocol: 'darktunnel', protocolName: 'Dark Tunnel' },
        'SGX - RYZE 🇸🇬.dark');
    assert.ok(dark.startsWith('❌ *আনলক ফেল*'));
    assert.ok(dark.includes('⚠️ এই ফরম্যাট এখনো খোলা যায় না'));
    assert.ok(!dark.includes('🔒'), '.dark কার্ডে 🔒 লাইন থাকা উচিত নয়');
    assert.ok(!dark.includes('পাসওয়ার্ড'), '.dark কার্ডে পাসওয়ার্ড-শব্দ থাকা উচিত নয়');
    assert.ok(dark.endsWith('_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'));

    // Prime-র খসড়ার উদাহরণ (.npvt) সংশোধন: NPVT1 অ্যাপ-কি-বাঁধা,
    // ইউজার-পাসওয়ার্ড নয় — তাই .npvt-তেও 🔒 লাইন নেই।
    const npvt = vpnUnlock.failCaptionFor(
        { code: 'LOCKED_NO_KEY', protocol: 'npv', protocolName: 'NPV Tunnel' }, 'x.npvt');
    assert.ok(!npvt.includes('🔒'), '.npvt কার্ডে 🔒 লাইন থাকা উচিত নয়');
    assert.ok(npvt.includes('⚠️ এই ফরম্যাট এখনো খোলা যায় না'));

    const npvs = vpnUnlock.failCaptionFor(
        { code: 'PASSWORD_REQUIRED', protocol: 'npv', protocolName: 'NPV Tunnel' }, 'x.npvs');
    assert.ok(npvs.includes('🔒 Encrypted by password'), 'PASSWORD_REQUIRED-এ 🔒 লাইন থাকতে হবে');
    assert.ok(!npvs.includes('⚠️'), 'PASSWORD_REQUIRED কার্ডে ⚠️ লাইন থাকা উচিত নয়');
});

test('P26/b2: failCaptionFor — অন্যান্য কোডের কারণ-লাইন', () => {
    const cases = [
        ['DECODE_FAIL', 'ফাইলটি ডিকোড করা যায়নি'],
        ['CORRUPT', 'ফাইলটি ডিকোড করা যায়নি'],
        ['NOT_A_CONFIG', 'ফাইলটি ডিকোড করা যায়নি'],
        ['VERIFY_FAIL', 'যাচাই করা যায়নি'],
        ['UNKNOWN_FORMAT', 'এই ফরম্যাট চেনা যায়নি'],
        ['OVERSIZE', 'ফাইলটি অনেক বড়'],
        ['FORMAT_UNCERTAIN', 'এই ফাইলটি কনফিগ নয়'],
        ['UNSUPPORTED_VERSION', 'এই ফরম্যাট সাপোর্ট করা হয় না']
    ];
    for (const [code, reason] of cases) {
        const card = vpnUnlock.failCaptionFor({ code, protocol: 'x', protocolName: 'X' }, 'f.bin');
        assert.ok(card.includes(`⚠️ ${reason}`), `${code} → '${reason}' হওয়া উচিত`);
        assert.ok(!card.includes('🔒'), `${code}-এ 🔒 লাইন থাকা উচিত নয়`);
        assert.equal(card.split('\n').length, 5);
    }
});

// ── (c) unlockBuffer — কোড + messageBn ───────────────────────────────────

test('P26/c: unlockBuffer — .dark DARKTUNNEL_ENCRYPTED, .npvt LOCKED_NO_KEY, .npvs PASSWORD_REQUIRED', async () => {
    const dark = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.dark' }, OPTS);
    assert.equal(dark.ok, false);
    assert.equal(dark.code, 'DARKTUNNEL_ENCRYPTED');
    assert.equal(dark.messageBn, WORDS.W_FAIL_NOT_YET);

    const darkLink = await vpnUnlock.unlockBuffer(Buffer.from(lockedDarkLink(), 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
    assert.equal(darkLink.code, 'DARKTUNNEL_ENCRYPTED');
    assert.equal(darkLink.messageBn, WORDS.W_FAIL_NOT_YET);

    const npvt = await vpnUnlock.unlockBuffer(
        Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]), { fileName: 'x.npvt' }, OPTS);
    assert.equal(npvt.code, 'LOCKED_NO_KEY');
    assert.equal(npvt.messageBn, WORDS.W_FAIL_NOT_YET);

    const npvs = await vpnUnlock.unlockBuffer(
        Buffer.from(`npvs1:${links.b64urlEncode(opaqueBytes(32))}`, 'utf8'), { fileName: 'x.npvs' }, OPTS);
    assert.equal(npvs.code, 'PASSWORD_REQUIRED');
    assert.equal(npvs.messageBn, WORDS.W_FAIL_PASSWORD_LOCKED);

    const hc = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.hc' }, OPTS);
    assert.equal(hc.code, 'LOCKED_NO_KEY');
    assert.equal(hc.messageBn, WORDS.W_FAIL_NOT_YET);
});

// ── (d) runUnlockFlow — কার্ড নোটিস + pending-এন্ট্রি গেট ───────────────

test('P26/d: runUnlockFlow .dark → ফেল-কার্ড, ডকুমেন্ট নয়, pending এন্ট্রি নেই', async () => {
    const sock = makeSock();
    const message = { key: { remoteJid: CHAT, fromMe: true, id: 'm0' }, message: { conversation: '.unlock' } };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, message, [
        { buffer: Buffer.from(lockedDarkLink(), 'utf8'), fileName: 'SGX - RYZE 🇸🇬.dark' }
    ], flowOpts(sock, 'dark'));
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].code, 'DARKTUNNEL_ENCRYPTED');
    assert.ok(!sock.sent.some((s) => s.content.document), 'ডকুমেন্ট পাঠানো হয়নি');
    const card = sock.sent.find((s) => typeof s.content.text === 'string' && s.content.text.startsWith('❌ *আনলক ফেল*'));
    assert.ok(card, 'ফেল-কার্ড নোটিস পাঠানো হয়নি');
    assert.ok(card.content.text.includes('📄 ফাইল: SGX - RYZE 🇸🇬.dark'));
    assert.ok(!card.content.text.includes('পাসওয়ার্ড'), '.dark কার্ডে পাসওয়ার্ড-শব্দ নেই');
    // pending এন্ট্রি নেই — .dark-এ Flow B-র পাসওয়ার্ড-লুপ আর নেই।
    assert.equal(passwords.getPendingPassword(card.id), null, '.dark নোটিসে pending এন্ট্রি থাকা উচিত নয়');
});

test('P26/d2: runUnlockFlow .npvs → 🔒 কার্ড + pending এন্ট্রি আছে', async () => {
    const sock = makeSock();
    const message = { key: { remoteJid: CHAT, fromMe: true, id: 'm0' }, message: { conversation: '.unlock' } };
    const results = await vpnUnlock.runUnlockFlow(sock, CHAT, message, [
        { buffer: Buffer.from(`npvs1:${links.b64urlEncode(opaqueBytes(32))}`, 'utf8'), fileName: 'config.npvs' }
    ], flowOpts(sock, 'npvs'));
    assert.equal(results[0].code, 'PASSWORD_REQUIRED');
    const card = sock.sent.find((s) => typeof s.content.text === 'string' && s.content.text.startsWith('❌ *আনলক ফেল*'));
    assert.ok(card, 'ফেল-কার্ড নোটিস পাঠানো হয়নি');
    assert.ok(card.content.text.includes('🔒 Encrypted by password'), '.npvs কার্ডে 🔒 লাইন থাকতে হবে');
    assert.ok(passwords.getPendingPassword(card.id) !== null, '.npvs নোটিসে pending এন্ট্রি থাকতে হবে');
    // পরিষ্কার — পরের টেস্টে residue নয়।
    passwords.consumePendingPassword(card.id);
    assert.equal(passwords.getPendingPassword(card.id), null);
});

// ── (e) Flow B — নতুন কার্ডেও শুধু নোটিস id-তে চলে ──────────────────────

test('P26/e: Flow B — নতুন 🔒 কার্ডে রিপ্লাই দিলে handled:true (টেক্সট-নির্ভর নয়)', async () => {
    const sock = makeSock();
    const message = { key: { remoteJid: CHAT, fromMe: true, id: 'm0' }, message: { conversation: '.unlock' } };
    await vpnUnlock.runUnlockFlow(sock, CHAT, message, [
        { buffer: Buffer.from(`npvs1:${links.b64urlEncode(opaqueBytes(32))}`, 'utf8'), fileName: 'config.npvs' }
    ], flowOpts(sock, 'flowb'));
    const card = sock.sent.find((s) => typeof s.content.text === 'string' && s.content.text.startsWith('❌ *আনলক ফেল*'));
    assert.ok(card, 'ফেল-কার্ড নোটিস পাঠানো হয়নি');
    const noticeId = card.id;
    assert.ok(passwords.getPendingPassword(noticeId) !== null, 'pending এন্ট্রি থাকতে হবে');
    // কার্ডের টেক্সট বদলেছে — কিন্তু রিপ্লাই শুধু stanzaId দিয়ে মেলে।
    const reply = {
        key: { remoteJid: CHAT, fromMe: true, id: 'r1' },
        message: { extendedTextMessage: { text: 'dummy-pass-123', contextInfo: { stanzaId: noticeId } } }
    };
    const res = await vpnUnlock.handlePasswordReply(sock, CHAT, reply, flowOpts(sock, 'flowb2'));
    assert.equal(res.handled, true, 'Flow B নতুন কার্ডেও handled হতে হবে');
    assert.equal(res.reason, 'attempted');
    assert.equal(passwords.getPendingPassword(noticeId), null, 'one-shot: এন্ট্রি খরচ হয়ে গেছে');
    // পাসওয়ার্ড-চেষ্টার দ্বিতীয় নোটিসের এন্ট্রি পরিষ্কার করো।
    for (const s of sock.sent) {
        if (s.content && typeof s.content.text === 'string' && s.content.text.startsWith('❌ *আনলক ফেল*')) {
            passwords.consumePendingPassword(s.id);
        }
    }
});

// ── (f) ব্যাচ সারাংশ — "পাসওয়ার্ড লাগবে" শুধু PASSWORD_REQUIRED-এ ──────

test('P26/f: ব্যাচ সারাংশ — .dark/.npvt লাইনে "পাসওয়ার্ড লাগবে" নেই', async () => {
    const sock = makeSock();
    const message = { key: { remoteJid: CHAT, fromMe: true, id: 'm0' }, message: { conversation: '.unlock' } };
    const items = [
        { buffer: Buffer.from(lockedDarkLink(), 'utf8'), fileName: 'SGX - RYZE 🇸🇬.dark' },
        { buffer: Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]), fileName: 'c.npvt' }
    ];
    const results = await vpnUnlock.runBatchUnlock(sock, CHAT, message, items, flowOpts(sock, 'batch'));
    assert.equal(results.length, 2);
    const summary = sock.sent.find((s) => String(s.content.text || '').startsWith('📋 একসাথে ২টি ফাইলের ফলাফল'));
    assert.ok(summary, 'ব্যাচ সারাংশ নেই');
    assert.ok(String(summary.content.text).includes('এখনো খোলা যায় না'), 'সারাংশে "এখনো খোলা যায় না" থাকতে হবে');
    assert.ok(!String(summary.content.text).includes('পাসওয়ার্ড লাগবে'), 'সারাংশে "পাসওয়ার্ড লাগবে" থাকা উচিত নয়');
});

// ── (g) W_LOCKED মুছে গেছে — সোর্স + WORDS গার্ড ─────────────────────────

test('P26/g: W_LOCKED বাদ — WORDS-এ নেই, কোনো ভ্যালুতেই পুরোনো দাবি নেই', () => {
    assert.equal(WORDS.W_LOCKED, undefined, 'W_LOCKED আর থাকা উচিত নয়');
    assert.equal(WORDS.W_PASS_HISTORY_WARN, undefined, 'W_PASS_HISTORY_WARN আর থাকা উচিত নয়');
    assert.equal(WORDS.W_FAIL_NOT_YET, 'এই ফরম্যাট এখনো খোলা যায় না');
    assert.equal(WORDS.W_FAIL_PASSWORD_LOCKED, 'Encrypted by password');
    for (const [k, v] of Object.entries(WORDS)) {
        assert.ok(!String(v).includes('পাসওয়ার্ড দিয়ে লক করা'), `WORDS.${k}-এ পুরোনো দাবি থাকা উচিত নয়`);
        assert.ok(!String(v).includes('history-তে থেকে যাবে'), `WORDS.${k}-এ history-সতর্কতা থাকা উচিত নয়`);
    }
    // সোর্স-গার্ড: user-মুখী মডিউলগুলোতে পুরোনো শব্দবন্ধ কোথাও নেই।
    const appRoot = path.join(__dirname, '..');
    for (const rel of [
        'lib/vpnUnlock/words.js', 'lib/vpnUnlock/delivery.js', 'lib/vpnUnlock/locked.js',
        'lib/vpnUnlock/index.js', 'lib/vpnUnlock/plugins/darktunnel.js',
        'commands/cfghealth.js', 'commands/vconvert.js'
    ]) {
        const src = fs.readFileSync(path.join(appRoot, rel), 'utf8');
        assert.ok(!src.includes('পাসওয়ার্ড দিয়ে লক করা'), `${rel}-এ পুরোনো শব্দবন্ধ থাকা উচিত নয়`);
    }
});

// ── (h) ডেলিভারি ক্যাপশন অটুট + পিন অপরিবর্তিত ───────────────────────────

test('P26/h: সাকসেস ক্যাপশন এখনো ঠিক ৬ লাইন (PATCH 25 অটুট)', async () => {
    const link = darkLinkWith({ type: 'vmess', name: 'dummy', config: { add: HOST, port: 443, id: UUID } });
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
    assert.equal(r.ok, true);
    const caption = buildDeliveredCaption(r, r.outName);
    assert.equal(caption.split('\n').length, 6, 'সাকসেস ক্যাপশন ঠিক ৬ লাইন');
    assert.equal(r.passwordUsed, false, 'darktunnel-এ passwordUsed false');
});

test('P26/pins: কাউন্ট পিন (commands 323 [v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323], U3 total 318, menu 339 rows)', () => {
    const appRoot = path.join(__dirname, '..');
    const files = fs.readdirSync(path.join(appRoot, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    const ratio = vpnUnlock.coverageRatio();
    assert.equal(ratio.decodableTotal + ratio.lockedTotal + ratio.unsupportedTotal, 23);
});
