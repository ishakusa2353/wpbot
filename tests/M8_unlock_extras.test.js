'use strict';
/**
 * Maya M8 — Issue M Phase 1: এক্সট্রা E1–E5।
 * E1 confidence, E2 ব্যাচ সারাংশ, E3 ভ্যালিডেটর (ভ্যালু ছাড়া), E4 শুধু-হ্যাশ
 * persistence, E5 রসিদ লাইন। শুধু dummy credential।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, links, safety, registry } = vpnUnlock;

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const PASS = 'dummy-pass-123';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m8-extras-'));

after(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
    vpnUnlock._clearActiveForTests();
});

function opaqueBytes(n = 64) {
    const b = Buffer.alloc(n);
    for (let i = 0; i < n; i++) b[i] = (i * 37 + 11) % 256;
    return b;
}

function vmessLink() {
    const profile = { v: '2', ps: 'dummy', add: HOST, port: '443', id: UUID, aid: '0', net: 'tcp', type: 'none', host: '', path: '', tls: '' };
    return 'vmess://' + links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'));
}

function makeFakeSock() {
    const sent = [];
    let idSeq = 0;
    return {
        user: { id: '8801869332798@s.whatsapp.net' },
        sent,
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `msg${++idSeq}` };
            sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
}

function makeFakeMessage() {
    return { key: { remoteJid: '8801869332798@s.whatsapp.net', fromMe: true, id: 'in1' }, message: { conversation: '.unlock' } };
}

function nullAnimatorFactory() {
    return async () => ({
        message: { key: { id: 'anim1' } },
        key: { id: 'anim1' },
        async update() {},
        stop() {},
        async finish() {},
        async fail() {}
    });
}

const CHAT = '8801869332798@s.whatsapp.net';

// ── E1 ────────────────────────────────────────────────────────────────────

test('M8-E1: confidence — high (magic+ext), medium (হেডার মেলে ext নয়), low (শুধু ext)', () => {
    const npvt = Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]);
    const high = vpnUnlock.detectWithConfidence(npvt, { fileName: 'x.npvt' });
    assert.equal(high.confidence, 'high');
    assert.equal(high.confidenceBn, 'নিশ্চিত');
    // .npvt এক্সটেনশনসহ JSON ফাইল → medium, high নয়।
    const jsonAsNpvt = vpnUnlock.detectWithConfidence(
        Buffer.from(JSON.stringify({ add: HOST, port: 443, id: UUID }), 'utf8'),
        { fileName: 'x.npvt' }
    );
    assert.ok(jsonAsNpvt);
    assert.equal(jsonAsNpvt.confidence, 'medium');
    assert.equal(jsonAsNpvt.confidenceBn, 'ধারণা করা');
    // শুধু এক্সটেনশন, অস্পষ্ট বাইট → low।
    const low = vpnUnlock.detectWithConfidence(opaqueBytes(32), { fileName: 'x.hat' });
    assert.ok(low);
    assert.equal(low.confidence, 'low');
});

// ── E2 ────────────────────────────────────────────────────────────────────

test('M8-E2: ব্যাচ 5-ফাইল মিশ্র (2 ok / 1 locked / 1 unknown / 1 oversize) → সারাংশ কাউন্ট হুবহু', async () => {
    const sock = makeFakeSock();
    const npvt = Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]);
    const items = [
        { buffer: Buffer.from(vmessLink(), 'utf8'), fileName: 'a.txt' },
        { buffer: Buffer.from(`vless://${UUID}@${HOST}:443?encryption=none`, 'utf8'), fileName: 'b.txt' },
        { buffer: npvt, fileName: 'c.npvt' },
        { buffer: Buffer.from('hello world not a config', 'utf8'), fileName: 'd.txt' },
        { buffer: Buffer.alloc(513 * 1024, 0x41), fileName: 'e.txt' }
    ];
    const results = await vpnUnlock.runBatchUnlock(sock, CHAT, makeFakeMessage(), items, {
        animatorFactory: nullAnimatorFactory(),
        tempDir: path.join(TMP, 'batch'), auditSink: () => {},
        registryRoot: path.join(TMP, 'reg-batch'), minEditGapMs: 0, liveEdit: true
    });
    assert.equal(results.length, 5);
    assert.equal(results.filter((r) => r.ok).length, 2);
    assert.equal(results.filter((r) => !r.ok && r.locked).length, 1);
    const summary = sock.sent.find((s) => String(s.content.text || '').startsWith('📋 একসাথে ৫টি ফাইলের ফলাফল'));
    assert.ok(summary, 'W-BATCH-DONE সারাংশ নেই');
    assert.ok(String(summary.content.text).includes('✅ খুলেছে: ২'));
    assert.ok(String(summary.content.text).includes('🔒 লক করা: ১'));
    assert.ok(String(summary.content.text).includes('❌ হয়নি: ২'));
});

test('M8-E2: 6ষ্ঠ ফাইল → সামনে থেকে প্রত্যাখ্যান, কাউন্টসহ', async () => {
    const sock = makeFakeSock();
    const items = Array.from({ length: 6 }, (_, i) => ({ buffer: Buffer.from(vmessLink(), 'utf8'), fileName: `f${i}.txt` }));
    const results = await vpnUnlock.runBatchUnlock(sock, CHAT, makeFakeMessage(), items, {
        animatorFactory: nullAnimatorFactory(),
        tempDir: path.join(TMP, 'batch6'), auditSink: () => {},
        registryRoot: path.join(TMP, 'reg-batch6'), minEditGapMs: 0, liveEdit: true
    });
    assert.ok(results.every((r) => r.code === 'BATCH_TOO_BIG'));
    assert.equal(sock.sent.filter((s) => s.content && s.content.document).length, 0);
    assert.ok(sock.sent.some((s) => String(s.content.text || '').includes('৬টি')));
});

// ── E3 ────────────────────────────────────────────────────────────────────

test('M8-E3: ভ্যালিডেটর — মেয়াদোত্তীর্ণ → W-EXPIRED তারিখসহ, ভ্যালু ছাড়া', () => {
    const expired = safety.validateConfig(
        { protocol: 'npv', payload: 'x', expiryTime: 1000000000000 },
        'json'
    );
    assert.ok(expired.expiry && expired.expiry.expired);
    assert.equal(expired.expiry.date, '2001-09-09');
    const text = WORDS.W_EXPIRED.replace('{date}', expired.expiry.date);
    assert.ok(text.includes('2001-09-09'));
    assert.ok(!text.includes('example.invalid'));
});

test('M8-E3: .ovpn-এ remote নেই → ফিল্ডের নাম ধরে এরর', () => {
    const v = safety.validateConfig({ protocol: 'ovpn' }, 'ovpn');
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.includes('remote')));
});

test('M8-E3: allowInsecure লিংক → সতর্কতা আছে, ভ্যালু নেই', async () => {
    const r = await vpnUnlock.unlockBuffer(
        Buffer.from(`vless://${UUID}@${HOST}:443?encryption=none&allowInsecure=1`, 'utf8'),
        { fileName: 'pasted.txt' }, { auditSink: () => {} }
    );
    assert.equal(r.ok, true);
    assert.ok(r.warnings.some((w) => w.startsWith('allowInsecure')));
    const joined = r.warnings.join(' ');
    assert.ok(!joined.includes(UUID));
    assert.ok(!joined.includes(HOST));
});

test('M8-E3: duplicate UUID হ্যাশ দিয়ে ফ্ল্যাগ — ভ্যালু নয়', () => {
    const h = safety.sha256(UUID);
    const v = safety.validateConfig({ uuid: UUID, host: HOST, port: 443 }, 'vless', { batchHashes: [h] });
    assert.ok(v.warnings.some((w) => w.startsWith('duplicate')));
    assert.ok(!v.warnings.join(' ').includes(UUID));
});

// ── E4 ────────────────────────────────────────────────────────────────────

test('M8-E4: শুধু-হ্যাশ persistence — data dir-এ ফিক্সচার secret নেই', async () => {
    const root = path.join(TMP, 'e4-reg');
    const link = vmessLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, {
        auditSink: () => {}, registryRoot: root
    });
    assert.equal(r.ok, true);
    const found = registry.lookupUnlock(r.outSha256, { rootDir: root });
    assert.ok(found, 'রেজিস্ট্রি এন্ট্রি নেই');
    assert.equal(found.count, 1);
    assert.equal(found.protocol, 'vmess');
    // দ্বিতীয়বার → count 2, "আগেও আনলক করা হয়েছে"।
    await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, {
        auditSink: () => {}, registryRoot: root
    });
    const found2 = registry.lookupUnlock(r.outSha256, { rootDir: root });
    assert.equal(found2.count, 2);
    // data dir-এর সব ফাইলে secret substring শূন্য বার।
    const regFile = registry.registryPath(root);
    const content = fs.readFileSync(regFile, 'utf8');
    for (const secret of [UUID, HOST, PASS]) {
        assert.ok(!content.includes(secret), `রেজিস্ট্রিতে secret: ${secret}`);
    }
    assert.ok(content.includes(r.outSha256));
});

// ── E5 ────────────────────────────────────────────────────────────────────

test('M8-E5: রসিদ লাইন — চার ফলাফলেই ফরম্যাট + secret শূন্য', async () => {
    const lines = [];
    const sink = (l) => lines.push(l);
    const npvt = Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]);
    await vpnUnlock.unlockBuffer(Buffer.from(vmessLink(), 'utf8'), { fileName: 'pasted.txt' }, { auditSink: sink });
    await vpnUnlock.unlockBuffer(npvt, { fileName: 'x.npvt' }, { auditSink: sink });
    await vpnUnlock.unlockBuffer(Buffer.from('hello world not a config', 'utf8'), { fileName: 'x.txt' }, { auditSink: sink });
    await vpnUnlock.unlockBuffer(Buffer.alloc(513 * 1024, 0x41), { fileName: 'x.txt' }, { auditSink: sink });
    assert.equal(lines.length, 4);
    const re = /^unlock (ok|locked|unknown|oversize) \S+ \d+ [0-9a-f]{8} \d{2}\/\d{2}\/\d{4}/;
    for (const line of lines) {
        assert.ok(re.test(line), `রসিদ ফরম্যাট ভুল: ${line}`);
        assert.ok(!line.includes(UUID));
        assert.ok(!line.includes(HOST));
        assert.ok(!line.includes(PASS));
    }
    assert.ok(lines.some((l) => l.startsWith('unlock ok vmess')));
    assert.ok(lines.some((l) => l.startsWith('unlock locked npv')));
});

// ── রেজিস্ট্রি meta + resolvability ────────────────────────────────────────

test('M8-registry: ছয় কমান্ডের meta + discovered-commands resolvability', () => {
    const cmds = ['unlock', 'cfginfo', 'cfglist', 'vlink', 'cfghealth', 'vconvert'];
    for (const name of cmds) {
        const mod = require(`../commands/${name}`);
        assert.equal(typeof mod, 'function', `${name} export ফাংশন নয়`);
        assert.ok(mod.meta && typeof mod.meta === 'object', `${name} meta নেই`);
        assert.ok(String(mod.meta.name || '').startsWith('.'), `${name} meta.name ভুল`);
        assert.ok(['owner', 'any', 'admin', 'bot-admin'].includes(mod.meta.perm), `${name} perm ভুল`);
        assert.ok(mod.meta.descBengali && mod.meta.descBengali.length > 0, `${name} desc খালি`);
    }
    const unlock = require('../commands/unlock');
    assert.equal(unlock.meta.hidden, true);
    assert.equal(unlock.meta.perm, 'owner');
    const vconvert = require('../commands/vconvert');
    assert.equal(vconvert.meta.hidden, true);
    const cfglist = require('../commands/cfglist');
    assert.equal(cfglist.meta.perm, 'owner');
    assert.equal(cfglist.meta.hidden, false);
});
