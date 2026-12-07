'use strict';
/**
 * Maya PATCH 25 — UNLOCK HONESTY (Prime লাইভে ধরেছেন, 2026-12-01 17:46).
 *
 * প্রমাণ: (a) লকড darktunnel পেলোড (লক-চিহ্ন + অস্বচ্ছ ব্লব, বা চেনা
 * কনফিগ ফিল্ডহীন) → সৎ প্রত্যাখ্যান (DARKTUNNEL_ENCRYPTED,
 * W_FAIL_NOT_YET — PATCH 26: পাসওয়ার্ড-লক দাবি নয়), ফাইল নেই;
 * (b) প্লেইনটেক্সট darktunnel লিংক → সফল + ছোট ক্যাপশন
 * ঠিক ৬ লাইন, বাদ যাওয়া লাইনের একটিও নেই; (c) passwordUsed —
 * পাসওয়ার্ড না দিলে, খালি দিলে, এমনকি দিলেও (darktunnel ডিক্রিপ্ট
 * করে না) false; (d) darktunnel decode কখনো passwordConsumed
 * দাবি করে না; (e) runUnlockFlow — লকড পেলোডে ডকুমেন্ট নয়, ফেল-কার্ড
 * নোটিস (PATCH 26 — W_LOCKED বুলেট-ব্যাখ্যা বাদ)।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID) — কখনো আসল স্যাম্পল নয়।
 * Prime-র আসল ফাইল (SGX - RYZE 🇸🇬.dark) কখনো পড়া/কপি করা হয়নি।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { links, delivery } = vpnUnlock;
const { buildDeliveredCaption } = delivery;
const darkPlugin = require('../lib/vpnUnlock/plugins/darktunnel');
const { WORDS } = require('../lib/vpnUnlock/words');

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const SINK = () => {};
const OPTS = { auditSink: SINK };

function darkLinkWith(profile) {
    return `darktunnel://${links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'))}`;
}
function plaintextDarkLink() {
    // চেনা প্লেইনটেক্সট কনফিগ — nested config-এ add + port + id।
    return darkLinkWith({ type: 'vmess', name: 'dummy', config: { add: HOST, port: 443, id: UUID } });
}
function lockedDarkLink() {
    // Prime-র কেসের আকৃতি: এনক্রিপ্টেড কনটেইনার — লক-চিহ্ন + সাইফার
    // + অস্বচ্ছ ব্লব, চেনা সার্ভার ফিল্ড নেই।
    return darkLinkWith({
        type: 'vmess', name: 'SGX - RYZE', locked: true, cipher: 'aes-256-gcm',
        data: Buffer.from('dummy-ciphertext-bytes-0123456789abcdef', 'utf8').toString('base64')
    });
}
function noFieldsDarkLink() {
    // পার্স হয়, কিন্তু চেনা কনফিগ ফিল্ড একটাও নেই — রক্ষণশীল নিয়মে প্রত্যাখ্যান।
    return darkLinkWith({
        type: 'vmess', name: 'SGX - RYZE',
        data: Buffer.from('dummy-opaque-blob-0123456789abcdef', 'utf8').toString('base64')
    });
}

// ── (a) লকড পেলোড → সৎ প্রত্যাখ্যান ───────────────────────────────────────

test('P25/a: লকড darktunnel পেলোড → প্রত্যাখ্যান, ফাইল নেই, DARKTUNNEL_ENCRYPTED', async () => {
    for (const [label, link] of [['locked-markers', lockedDarkLink()], ['no-fields', noFieldsDarkLink()]]) {
        const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
        assert.equal(r.ok, false, `${label}: ok false হওয়া উচিত`);
        assert.equal(r.code, 'DARKTUNNEL_ENCRYPTED', `${label}: DARKTUNNEL_ENCRYPTED`);
        assert.equal(r.messageBn, WORDS.W_FAIL_NOT_YET, `${label}: W_FAIL_NOT_YET বার্তা`);
        assert.equal(r.locked, true, `${label}: locked true`);
        assert.ok(!r.outName && !r.outBuffer, `${label}: আউটপুট নেই`);
    }
    // classifier সরাসরি — চিহ্নের প্রতিটি শাখা।
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ locked: true, data: 'abcd' }).usable, false);
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ encrypted: true }).usable, false);
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ cipher: 'aes-256-gcm', data: 'abcd' }).usable, false);
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ add: HOST, port: 443, id: UUID }).usable, true);
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ type: 'vmess', config: { add: HOST, port: 443, id: UUID } }).usable, true);
    assert.equal(darkPlugin.classifyDarkTunnelPayload({ type: 'vmess', name: 'x', data: 'aGVsbG8td29ybGQtZHVtbXktYmxvYi0wMTIzNDU2Nzg5' }).usable, false);
    assert.equal(darkPlugin.classifyDarkTunnelPayload(null).usable, false);
    assert.equal(darkPlugin.classifyDarkTunnelPayload('not-an-object').usable, false);
});

// ── (b) প্লেইনটেক্সট → সফল + ছোট ক্যাপশন ──────────────────────────────────

test('P25/b: প্লেইনটেক্সট darktunnel লিংক → সফল + ছোট ক্যাপশন (ঠিক ৬ লাইন)', async () => {
    const link = plaintextDarkLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'darktunnel');
    assert.equal(r.outBuffer.toString('utf8'), link, 'আউটপুট = আসল লিংক হুবহু');
    assert.equal(r.outName, 'PRIME_UNLOCK_SGX_-_RYZE_.dark');
    const caption = buildDeliveredCaption(r, r.outName);
    const lines = caption.split('\n');
    assert.equal(lines.length, 6, `ক্যাপশন ঠিক ৬ লাইন হওয়া উচিত, পাওয়া গেছে ${lines.length}`);
    assert.equal(lines[0], `🔓 *আনলক করা ফাইল — ${r.outName}*`);
    assert.equal(lines[1], '━━━━━━━━━━━━━━');
    assert.ok(lines[2].startsWith('🔌 প্রোটোকল: Dark Tunnel ('), 'প্রোটোকল লাইন আছে');
    assert.equal(lines[3], '📦 ফরম্যাট: .dark (ইনপুটের মতোই)');
    assert.ok(lines[4].startsWith('📏 সাইজ: ') && lines[4].endsWith(' KB'), 'সাইজ লাইন আছে');
    assert.equal(lines[5], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    for (const gone of ['আমদানি', 'নিজের ব্যবহারের জন্য', 'পাসওয়ার্ড', 'সরানো হয়েছে', 'পরের ধাপ', 'আরও খোলা যায়', 'মেয়াদ', 'মায়া']) {
        assert.ok(!caption.includes(gone), `ক্যাপশনে '${gone}' থাকা উচিত নয়`);
    }
    assert.ok(!caption.includes(UUID) && !caption.includes(HOST), 'host/UUID ক্যাপশনে নয়');
});

// ── (c) passwordUsed সততা ─────────────────────────────────────────────────

test('P25/c: passwordUsed — না দিলে, খালি দিলে, দিলেও false', async () => {
    const link = plaintextDarkLink();
    const r1 = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'x.dark' }, OPTS);
    assert.equal(r1.ok, true);
    assert.equal(r1.passwordUsed, false, 'পাসওয়ার্ড না দিলে false');
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'x.dark' }, { auditSink: SINK, password: '' });
    assert.equal(r2.ok, true);
    assert.equal(r2.passwordUsed, false, 'খালি পাসওয়ার্ডে false');
    const r3 = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'x.dark' }, { auditSink: SINK, password: 'dummy-pass-123' });
    assert.equal(r3.ok, true);
    assert.equal(r3.passwordUsed, false, 'পাসওয়ার্ড দিলেও darktunnel ডিক্রিপ্ট করে না — false');
});

// ── (d) darktunnel decode কখনো পাসওয়ার্ড-খরচ দাবি করে না ────────────────

test('P25/d: darktunnel decode — passwordConsumed সবসময় false', async () => {
    const good = darkPlugin.decode(Buffer.from(plaintextDarkLink(), 'utf8'), { password: Buffer.from('dummy-pass-123', 'utf8') });
    assert.equal(good.ok, true);
    assert.equal(good.passwordConsumed, false, 'darktunnel কখনো পাসওয়ার্ড খরচ করে না');
    const locked = darkPlugin.decode(Buffer.from(lockedDarkLink(), 'utf8'), { password: Buffer.from('dummy-pass-123', 'utf8') });
    assert.equal(locked.ok, false);
    assert.equal(locked.code, 'DARKTUNNEL_ENCRYPTED');
    assert.equal(locked.messageBn, WORDS.W_FAIL_NOT_YET);
    // unlockBuffer-এ পাসওয়ার্ড-সহ লকড পেলোড → প্রত্যাখ্যান, ফাইল নেই।
    const r = await vpnUnlock.unlockBuffer(Buffer.from(lockedDarkLink(), 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, { auditSink: SINK, password: 'dummy-pass-123' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'DARKTUNNEL_ENCRYPTED');
    assert.ok(!r.outName && !r.outBuffer);
});

// ── (e) runUnlockFlow — লকড পেলোডে ডকুমেন্ট নয়, লকড নোটিস ─────────────

test('P25/e: runUnlockFlow — লকড darktunnel পেলোডে ডকুমেন্ট নয়, ফেল-কার্ড নোটিস', async () => {
    const sent = [];
    const sock = {
        user: { id: '8801869332798@s.whatsapp.net' },
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `m${sent.length + 1}` };
            sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
    const chatId = '8801869332798@s.whatsapp.net';
    const message = { key: { remoteJid: chatId, fromMe: true, id: 'm0' }, message: { conversation: '.unlock' } };
    const animatorFactory = async () => ({
        message: { key: { id: 'anim1' } }, key: { id: 'anim1' },
        async update() {}, stop() {}, async finish() {}, async fail() {}
    });
    const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'maya-p25-flow-'));
    const results = await vpnUnlock.runUnlockFlow(sock, chatId, message, [
        { buffer: Buffer.from(lockedDarkLink(), 'utf8'), fileName: 'SGX - RYZE 🇸🇬.dark' }
    ], { auditSink: SINK, liveEdit: false, animatorFactory, tempDir: tmpDir, registryRoot: path.join(tmpDir, 'reg'), minEditGapMs: 0 });
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].code, 'DARKTUNNEL_ENCRYPTED');
    assert.ok(!sent.some((s) => s.content.document), 'লকড ফাইলে ডকুমেন্ট পাঠানো হয়নি');
    // PATCH 26 — নোটিস এখন ফেল-কার্ড, পুরোনো W_LOCKED বুলেট-ব্যাখ্যা নয়।
    const card = sent.find((s) => typeof s.content.text === 'string' && s.content.text.startsWith('❌ *আনলক ফেল*'));
    assert.ok(card, 'ফেল-কার্ড নোটিস পাঠানো হয়নি');
    assert.ok(!sent.some((s) => typeof s.content.text === 'string' && s.content.text.includes('পাসওয়ার্ড দিয়ে লক করা')), 'পুরোনো পাসওয়ার্ড-লক দাবি কোথাও নেই');
    assert.ok(!sent.some((s) => typeof s.content.caption === 'string' && s.content.caption.includes('আনলক করা ফাইল')), 'ভুয়া "আনলক করা ফাইল" ক্যাপশন কোথাও নেই');
});

// ── পিন অপরিবর্তিত ─────────────────────────────────────────────────────────

test('P25/pins: কাউন্ট পিন (commands 323 [v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323], U3 total 318, menu 339 rows)', () => {
    const appRoot = path.join(__dirname, '..');
    const files = fs.readdirSync(path.join(appRoot, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    const ratio = vpnUnlock.coverageRatio();
    assert.equal(ratio.decodableTotal + ratio.lockedTotal + ratio.unsupportedTotal, 23);
});
