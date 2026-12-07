'use strict';
/**
 * Maya M8 — Issue M Phase 1: পাসওয়ার্ড ফ্লো (M-R3)।
 *
 * Flow A/B পার্সিং (space-সহ), empty-string নিয়ম, buffer-wipe assertion,
 * ভুল-পাসওয়ার্ড ×3 → লকআউট, সব ক্যাপচার করা আউটপুট + ফেক লগ সিংকে
 * পাসওয়ার্ড নেই। শুধু dummy পাসওয়ার্ড — কখনো আসল নয়।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, passwords } = vpnUnlock;

afterEach(() => { passwords._clearPendingForTests(); });

const DUMMY_PASS = 'dummy-pass-123';
const WRONG_PASS = 'wrong-pass-999';

// টেস্ট-সিম প্লাগইন: শুধু 'dummy-pass-123' সঠিক, বাকি সব WRONG_PASSWORD।
const STUB_PLUGIN = {
    id: 'testlocked',
    name: 'Test Locked',
    exts: ['.tlock'],
    schemes: [],
    status: 'locked-needs-key',
    detect(buf, meta = {}) {
        if (String(meta.fileName || '').endsWith('.tlock')) {
            return { protocol: 'testlocked', confidence: 0.9, locked: true, reason: 'টেস্ট লকড ফরম্যাট' };
        }
        return null;
    },
    decode(buf, opts = {}) {
        const pw = opts.password;
        if (!pw || pw.length === 0) {
            return { ok: false, code: 'PASSWORD_REQUIRED', messageBn: WORDS.W_FAIL_PASSWORD_LOCKED };
        }
        const text = Buffer.from(pw).toString('utf8');
        if (text === DUMMY_PASS) {
            return { ok: true, format: 'json', unlocked: Buffer.from(JSON.stringify({ protocol: 'testlocked', add: 'example.invalid', port: 443 }), 'utf8'), outName: 'test-profile.json', notes: [] };
        }
        return { ok: false, code: 'WRONG_PASSWORD', messageBn: WORDS.W_WRONG_PASS };
    }
};

const STUB_OPTS = {
    auditSink: () => {},
    plugins: { testlocked: STUB_PLUGIN },
    chatId: '8801869332798@s.whatsapp.net'
};

function lockedBuffer() {
    return Buffer.from('TESTLOCKED:' + 'x'.repeat(48), 'utf8');
}

test('M8-password Flow A: inline পার্সিং — space-সহ পাসওয়ার্ড হুবহু', () => {
    assert.equal(passwords.parseInlinePassword('.unlock my secret pass'), 'my secret pass');
    assert.equal(passwords.parseInlinePassword('.unlock   spaced   '), 'spaced');
    assert.equal(passwords.parseInlinePassword('.unlock'), null);
    assert.equal(passwords.parseInlinePassword('.unlock    '), null);
    // ভেতরের space trim নয়, case-folding নয়।
    assert.equal(passwords.parseInlinePassword('.unlock AbC dEf'), 'AbC dEf');
});

test('M8-password Flow A: সঠিক পাসওয়ার্ড → ডিকোড, ভুল → W-WRONG-PASS', async () => {
    const ok = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, { ...STUB_OPTS, password: DUMMY_PASS });
    assert.equal(ok.ok, true);
    assert.equal(ok.protocol, 'testlocked');
    const wrong = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, { ...STUB_OPTS, password: WRONG_PASS });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.code, 'WRONG_PASSWORD');
    assert.equal(wrong.messageBn, WORDS.W_WRONG_PASS);
    assert.ok(!String(wrong.messageBn).includes(WRONG_PASS));
});

test('M8-password: পাসওয়ার্ড নেই → PASSWORD_REQUIRED (Flow C)', async () => {
    const r = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, STUB_OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PASSWORD_REQUIRED');
    assert.equal(r.messageBn, WORDS.W_FAIL_PASSWORD_LOCKED);
});

test('M8-password: empty-string passphrase — NPVS v5-এ "কিছু দেওয়া হয়নি", অন্যত্রও no-password', async () => {
    // টেস্ট প্লাগইনে empty → PASSWORD_REQUIRED (no-password পথ)।
    const r = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, { ...STUB_OPTS, password: '' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PASSWORD_REQUIRED');
    // আসল .npvs বাইনারি + empty password → PASSWORD_REQUIRED, ভুল-পাসওয়ার্ড নয়।
    const npvs = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]);
    const r2 = await vpnUnlock.unlockBuffer(npvs, { fileName: 'x.npvs' }, { auditSink: () => {}, password: '' });
    assert.equal(r2.ok, false);
    assert.equal(r2.messageBn, WORDS.W_FAIL_PASSWORD_LOCKED);
});

test('M8-password: buffer-wipe — ব্যবহারের পর বাফার শূন্য', async () => {
    let captured = null;
    await passwords.withPasswordBuffer(DUMMY_PASS, async (buf) => {
        captured = buf;
        assert.equal(buf.toString('utf8'), DUMMY_PASS);
    });
    assert.ok(captured);
    assert.ok(captured.every((b) => b === 0), 'পাসওয়ার্ড বাফার wipe হয়নি');
});

test('M8-password: ভুল ×3 → লকআউট (প্রতি ফাইলে প্রতি 10 মিনিটে 3)', async () => {
    const chatId = '8801869332798@s.whatsapp.net';
    const buf = lockedBuffer();
    const fileHash = passwords.fileHashOf(buf);
    assert.equal(passwords.passwordAttemptsLeft(fileHash, chatId), 3);
    const r1 = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.tlock' }, { ...STUB_OPTS, password: 'wrong-1' });
    assert.equal(r1.code, 'WRONG_PASSWORD');
    const r2 = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.tlock' }, { ...STUB_OPTS, password: 'wrong-2' });
    assert.equal(r2.code, 'WRONG_PASSWORD');
    const r3 = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.tlock' }, { ...STUB_OPTS, password: 'wrong-3' });
    assert.equal(r3.code, 'LOCKOUT');
    assert.equal(r3.messageBn, WORDS.W_LOCKOUT);
    assert.equal(passwords.passwordAttemptsLeft(fileHash, chatId), 0);
});

test('M8-password Flow B: pending এন্ট্রি — TTL, one-shot consume, expired', async () => {
    const entry = passwords.createPendingPassword({
        noticeMessageId: 'notice-1', fileHash: 'aabbcc', fileName: 'x.tlock',
        protocol: 'testlocked', chatId: '8801869332798@s.whatsapp.net', buf: lockedBuffer()
    });
    assert.ok(entry);
    assert.equal(passwords.pendingCount(), 1);
    // quoted id দিয়ে মিলে।
    const msg = { message: { extendedTextMessage: { contextInfo: { stanzaId: 'notice-1' } } } };
    assert.equal(passwords.shouldRedactMessage(msg), true);
    assert.equal(passwords.redactLogText(msg, `user typed ${DUMMY_PASS} here`), '[REDACTED-PASSWORD]');
    // consume — ডিকোড শুরুর আগে মুছে যায় (one-shot)।
    const consumed = passwords.consumePendingPassword('notice-1');
    assert.ok(consumed && consumed.buf);
    assert.equal(passwords.pendingCount(), 0);
    assert.equal(passwords.getPendingPassword('notice-1'), null);
    // মেয়াদোত্তীর্ণ এন্ট্রি → expired।
    passwords.createPendingPassword({
        noticeMessageId: 'notice-old', fileHash: 'ddeeff', fileName: 'x.tlock',
        protocol: 'testlocked', chatId: '8801869332798@s.whatsapp.net', buf: lockedBuffer()
    });
    // createdAt পেছনে নিয়ে যাওয়া (টেস্ট-সিম — TTL যাচাই)।
    const lookup = passwords.getPendingPassword('notice-old');
    assert.ok(lookup && lookup.entry);
    lookup.entry.createdAt = Date.now() - passwords.PASS_TTL_MS - 1000;
    const expired = passwords.getPendingPassword('notice-old');
    assert.ok(expired && expired.expired);
});

test('M8-password: পাসওয়ার্ড কোনো আউটপুট/লগে নেই — fake log sink', async () => {
    const logged = [];
    const sink = (line) => logged.push(line);
    const r = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, { ...STUB_OPTS, password: DUMMY_PASS, auditSink: sink });
    assert.equal(r.ok, true);
    for (const line of logged) {
        assert.ok(!line.includes(DUMMY_PASS), `audit লাইনে পাসওয়ার্ড: ${line}`);
        assert.ok(!line.includes('example.invalid'));
    }
    const wrong = await vpnUnlock.unlockBuffer(lockedBuffer(), { fileName: 'x.tlock' }, { ...STUB_OPTS, password: WRONG_PASS, auditSink: sink });
    assert.equal(wrong.ok, false);
    for (const line of logged) {
        assert.ok(!line.includes(WRONG_PASS));
        assert.ok(!line.includes(DUMMY_PASS));
    }
});

test('M8-password Flow B handler: অতিরিক্ত টেক্সট → W-PASS-FORMAT, pending থাকে', async () => {
    const sock = {
        user: { id: '8801869332798@s.whatsapp.net' },
        sent: [],
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `m${this.sent.length + 1}` };
            this.sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
    const chatId = '8801869332798@s.whatsapp.net';
    passwords.createPendingPassword({
        noticeMessageId: 'notice-2', fileHash: 'aabbcc', fileName: 'x.tlock',
        protocol: 'testlocked', chatId, buf: lockedBuffer()
    });
    const reply = {
        key: { remoteJid: chatId, fromMe: true, id: 'r1' },
        message: { extendedTextMessage: { text: 'my password is dummy-pass-123 please', contextInfo: { stanzaId: 'notice-2' } } }
    };
    // নতুন লাইনযুক্ত রিপ্লাই → format এরর, pending থাকে।
    const multi = {
        key: { remoteJid: chatId, fromMe: true, id: 'r2' },
        message: { extendedTextMessage: { text: 'line1\nline2', contextInfo: { stanzaId: 'notice-2' } } }
    };
    const res = await vpnUnlock.handlePasswordReply(sock, chatId, multi, { auditSink: () => {} });
    assert.equal(res.handled, true);
    assert.equal(res.reason, 'format');
    assert.ok(sock.sent.some((s) => s.content.text === WORDS.W_PASS_FORMAT));
    assert.equal(passwords.pendingCount(), 1, 'format ভুলে pending থাকতে হবে');
    void reply;
});
