'use strict';
/**
 * Maya M8 — Issue M Phase 1: কভারেজ ম্যাট্রিক্স (M-R1 সারি 1–23) + malformed কেস।
 *
 * শুধু dummy credential (example.invalid, dummy UUID) — রেপোতে কখনো আসল
 * স্যাম্পল নয়। কভারেজ প্রিন্ট: `decodable-passed / decodable-total`;
 * লকড/unsupported আলাদা denominator — কখনো মেশানো নয়।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, links, safety } = vpnUnlock;

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const PASS = 'dummy-pass-123';
const NO_LEAK = [UUID, HOST, PASS, 'dummy-ca-content', 'dummy-private-key'];

function assertNoLeak(text, label) {
    for (const secret of NO_LEAK) {
        assert.ok(!String(text || '').includes(secret), `${label}: secret leaked in output`);
    }
}

function vmessLink() {
    const profile = { v: '2', ps: 'dummy', add: HOST, port: '443', id: UUID, aid: '0', net: 'tcp', type: 'none', host: '', path: '', tls: '' };
    return 'vmess://' + links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'));
}
function opaqueBytes(n = 64) {
    const b = Buffer.alloc(n);
    for (let i = 0; i < n; i++) b[i] = (i * 37 + 11) % 256;
    return b;
}

const SINK = () => {};
const OPTS = { auditSink: SINK };

// ── YES সারি (1–11): ডিকোডযোগ্য ────────────────────────────────────────────

test('M8-matrix row 1: vmess:// round-trip (PATCH 24: আউটপুট = লিংক হুবহু, .txt)', async () => {
    const link = vmessLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'vmess');
    // PATCH 24 — `{protocol}-profile.json` বাদ: ফাইলে আসল লিংক হুবহু।
    assert.equal(r.outBuffer.toString('utf8'), link);
    assert.equal(r.outName, 'PRIME_UNLOCK_vmess.txt');
    assert.equal(r.profile.add, HOST); // ফাইলের ভেতরে — চ্যাটে নয়।
    assertNoLeak(r.messageBn || '', 'vmess message');
});

test('M8-matrix row 1b: vmess non-JSON payload → NOT_VMESS, ক্র্যাশ নয়', async () => {
    const bad = 'vmess://' + links.b64urlEncode(Buffer.from('not json at all', 'utf8'));
    const r = await vpnUnlock.unlockBuffer(Buffer.from(bad, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, false);
    assertNoLeak(r.messageBn || '', 'vmess-bad');
});

test('M8-matrix row 2: vless:// + allowInsecure সতর্কতা', async () => {
    const link = `vless://${UUID}@${HOST}:443?encryption=none&security=tls&allowInsecure=1#dummy`;
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'vless');
    assert.ok(r.warnings.some((w) => w.startsWith('allowInsecure')));
    assertNoLeak(r.warnings.join(' '), 'vless warnings');
});

test('M8-matrix row 2b: vless uuid নেই → এরর', async () => {
    const r = await vpnUnlock.unlockBuffer(Buffer.from(`vless://not-a-uuid@${HOST}:443`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, false);
});

test('M8-matrix row 3: trojan:// — password কখনো আউটপুটে নয়', async () => {
    const link = `trojan://${PASS}@${HOST}:443?sni=${HOST}#dummy`;
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'trojan');
    assertNoLeak(r.messageBn || '', 'trojan message');
});

test('M8-matrix row 4: ss:// plain + base64 দুই ফর্ম', async () => {
    const plain = `ss://aes-256-gcm:${PASS}@${HOST}:8388#dummy`;
    const r1 = await vpnUnlock.unlockBuffer(Buffer.from(plain, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r1.ok, true);
    const b64 = 'ss://' + links.b64urlEncode(Buffer.from(`aes-256-gcm:${PASS}@${HOST}:8388`, 'utf8')) + '#dummy';
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(b64, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r2.ok, true);
    const bad = await vpnUnlock.unlockBuffer(Buffer.from(`ss://not-a-method:${PASS}@${HOST}:8388`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(bad.ok, false);
});

test('M8-matrix row 5: socks:// (auth + no-auth)', async () => {
    const r1 = await vpnUnlock.unlockBuffer(Buffer.from(`socks5://user1:${PASS}@${HOST}:1080`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r1.ok, true);
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(`socks://${HOST}:1080`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r2.ok, true);
});

test('M8-matrix row 6: wireguard:// — PrivateKey নেই → এরর', async () => {
    const good = `wireguard://?privateKey=dummy-private-key&address=10.0.0.2/32&endpoint=${HOST}:51820&publicKey=dummy-public-key`;
    const r = await vpnUnlock.unlockBuffer(Buffer.from(good, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assertNoLeak(r.messageBn || '', 'wg message');
    const bad = await vpnUnlock.unlockBuffer(Buffer.from(`wireguard://?address=10.0.0.2/32&endpoint=${HOST}:51820`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(bad.ok, false);
});

test('M8-matrix row 7: .ovpn — inline ব্লক বাইট-সংরক্ষিত', async () => {
    const ovpn = 'client\ndev tun\nremote example.invalid 1194\n<ca>\ndummy-ca-content\n</ca>\n<cert>\ndummy-cert\n</cert>\n';
    const r = await vpnUnlock.unlockBuffer(Buffer.from(ovpn, 'utf8'), { fileName: 'x.ovpn' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'ovpn');
    assert.ok(r.outBuffer.toString('utf8').includes('dummy-ca-content'));
    const noRemote = await vpnUnlock.unlockBuffer(Buffer.from('client\ndev tun\n', 'utf8'), { fileName: 'x.ovpn' }, OPTS);
    assert.equal(noRemote.ok, false);
});

test('M8-matrix row 8: WireGuard .conf — PrivateKey কখনো echo নয়', async () => {
    const conf = '[Interface]\nPrivateKey = dummy-private-key\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = dummy-public-key\nEndpoint = example.invalid:51820\nAllowedIPs = 0.0.0.0/0\n';
    const r = await vpnUnlock.unlockBuffer(Buffer.from(conf, 'utf8'), { fileName: 'wg.conf' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'wireguard');
    assertNoLeak(r.messageBn || '', 'wgconf message');
    const noKey = await vpnUnlock.unlockBuffer(Buffer.from('[Interface]\nAddress = 10.0.0.2/32\n', 'utf8'), { fileName: 'wg.conf' }, OPTS);
    assert.equal(noKey.ok, false);
});

test('M8-matrix row 9: plain JSON + duplicate key reject + trailing garbage', async () => {
    const json = JSON.stringify({ protocol: 'vmess', add: HOST, port: 443, id: UUID });
    const r = await vpnUnlock.unlockBuffer(Buffer.from(json, 'utf8'), { fileName: 'profile.json' }, OPTS);
    assert.equal(r.ok, true);
    const dup = await vpnUnlock.unlockBuffer(Buffer.from('{"add": "a", "add": "b", "port": 443, "id": "x"}', 'utf8'), { fileName: 'profile.json' }, OPTS);
    assert.equal(dup.ok, false);
    const garbage = await vpnUnlock.unlockBuffer(Buffer.from(json + ' trailing garbage', 'utf8'), { fileName: 'profile.json' }, OPTS);
    assert.equal(garbage.ok, false);
});

test('M8-matrix row 10: subscription — একটা খারাপ লাইন → স্কিপ + কাউন্ট', async () => {
    const good1 = links.b64urlEncode(Buffer.from(vmessLink(), 'utf8'));
    const good2 = links.b64urlEncode(Buffer.from(`vless://${UUID}@${HOST}:443?encryption=none`, 'utf8'));
    const sub = `${good1}\nthis-is-not-base64!!!\n${good2}\n`;
    const r = await vpnUnlock.unlockBuffer(Buffer.from(sub, 'utf8'), { fileName: 'sub.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'subscription');
    assert.equal(r.skipped, 1);
});

test('M8-matrix row 11: darktunnel:// অনুমান — সফল হলে notes ফ্ল্যাগ, আবর্জনা → NOT_A_CONFIG', async () => {
    const payload = links.b64urlEncode(Buffer.from(JSON.stringify({ add: HOST, port: 443, id: UUID }), 'utf8'));
    const r = await vpnUnlock.unlockBuffer(Buffer.from(`darktunnel://${payload}`, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.ok((r.notes || []).some((n) => n.includes('অনুমান-ভিত্তিক')));
    const bad = await vpnUnlock.unlockBuffer(Buffer.from('darktunnel://!!!not-base64!!!', 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(bad.ok, false);
});

// ── LIKELY সারি (12–20): শনাক্ত হয়, সৎভাবে প্রত্যাখ্যাত হয় ───────────────

test('M8-matrix row 12: .npvt NPVT1 হেডার → detect সঠিক, LOCKED_NO_KEY', async () => {
    const buf = Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]);
    const d = vpnUnlock.detectWithConfidence(buf, { fileName: 'x.npvt' });
    assert.equal(d.protocol, 'npv');
    assert.equal(d.confidence, 'high');
    const r = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.npvt' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LOCKED_NO_KEY');
    assert.equal(r.messageBn, WORDS.W_FAIL_NOT_YET);
});

test('M8-matrix row 13: .npvs NPVO1 টেক্সট (npvs1:) → PASSWORD_REQUIRED', async () => {
    const buf = Buffer.from('npvs1:' + links.b64urlEncode(opaqueBytes(32)), 'utf8');
    const r = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.npvs' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PASSWORD_REQUIRED');
    assert.equal(r.messageBn, WORDS.W_FAIL_PASSWORD_LOCKED);
});

test('M8-matrix row 14: .npvs v5 বাইনারি → PASSWORD_REQUIRED, ডিকোড চেষ্টা নয়', async () => {
    const buf = opaqueBytes(128);
    const r = await vpnUnlock.unlockBuffer(buf, { fileName: 'x.npvs' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PASSWORD_REQUIRED');
});

test('M8-matrix row 15: .hc opaque → LOCKED_NO_KEY', async () => {
    const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.hc' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LOCKED_NO_KEY');
    assert.equal(r.messageBn, WORDS.W_FAIL_NOT_YET);
});

test('M8-matrix row 15b: আনলকড .hjson JSON → ডিকোড হয়', async () => {
    const json = JSON.stringify({ payload: 'dummy', proxy: HOST, sni: HOST, expiryTime: 1893456000000 });
    const r = await vpnUnlock.unlockBuffer(Buffer.from(json, 'utf8'), { fileName: 'x.hjson' }, OPTS);
    assert.equal(r.ok, true);
});

test('M8-matrix row 16: .ehi opaque → detect + LOCKED_NO_KEY', async () => {
    const d = vpnUnlock.detectWithConfidence(opaqueBytes(96), { fileName: 'x.ehi' });
    assert.ok(d && d.protocol === 'ehi');
    assert.equal(d.locked, true);
    const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.ehi' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LOCKED_NO_KEY');
});

test('M8-matrix row 17: .nm opaque → LOCKED_NO_KEY', async () => {
    const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.nm' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LOCKED_NO_KEY');
});

test('M8-matrix row 18: nm-vmess:// লিংক → শনাক্ত, UNSUPPORTED_VERSION (ভুল পাসওয়ার্ড নয়)', async () => {
    const link = `nm-vmess://${links.b64urlEncode(Buffer.from('dummy-ciphertext', 'utf8'))}`;
    const d = vpnUnlock.detectWithConfidence(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' });
    assert.ok(d && d.protocol === 'netmod');
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'UNSUPPORTED_VERSION');
    assert.ok(!String(r.messageBn).includes('পাসওয়ার্ডটি মেলেনি'));
});

test('M8-matrix row 19: .dark opaque → DARKTUNNEL_ENCRYPTED (পাসওয়ার্ড-লক নয়)', async () => {
    const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.dark' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'DARKTUNNEL_ENCRYPTED');
    assert.equal(r.messageBn, WORDS.W_FAIL_NOT_YET);
});

test('M8-matrix row 20: .ssc opaque → LOCKED_NO_KEY', async () => {
    const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.ssc' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LOCKED_NO_KEY');
});

// ── NO সারি (21–23): W-UNSUPPORTED ────────────────────────────────────────

for (const [row, ext, name] of [[21, '.hat', 'HA Tunnel Plus'], [22, '.tnl', 'TLS Tunnel'], [23, '.epro', 'eProxy']]) {
    test(`M8-matrix row ${row}: ${ext} → W-UNSUPPORTED`, async () => {
        const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: `x${ext}` }, OPTS);
        assert.equal(r.ok, false);
        assert.equal(r.code, 'UNSUPPORTED_VERSION');
        assert.ok(String(r.messageBn).includes(name));
        assert.ok(!String(r.messageBn).includes('পরে চেষ্টা করো'));
    });
}

// ── Malformed কেস ─────────────────────────────────────────────────────────

test('M8-malformed: খালি (0-বাইট) ফাইল → UNKNOWN', async () => {
    const r = await vpnUnlock.unlockBuffer(Buffer.alloc(0), { fileName: 'x.txt' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'NOT_A_CONFIG');
});

test('M8-malformed: >512 KB → পড়ার আগে সাইজ গার্ড', async () => {
    const r = await vpnUnlock.unlockBuffer(Buffer.alloc(513 * 1024, 0x41), { fileName: 'x.txt' }, OPTS);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'OVERSIZE');
    assert.equal(r.messageBn, WORDS.W_SIZE);
});

test('M8-malformed: এক্সটেনশন/কনটেন্ট অমিল — .npvt নামে .ovpn বাইট → ovpn-ই জেতে', async () => {
    const ovpn = 'client\ndev tun\nremote example.invalid 1194\n';
    const d = vpnUnlock.detectWithConfidence(Buffer.from(ovpn, 'utf8'), { fileName: 'x.npvt' });
    assert.ok(d && d.protocol === 'ovpn');
});

test('M8-malformed: ZIP magic → NOT_A_CONFIG (Phase 1-এ ZIP সাপোর্ট নেই)', async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), opaqueBytes(64)]);
    const r = await vpnUnlock.unlockBuffer(zip, { fileName: 'x.zip' }, OPTS);
    assert.equal(r.ok, false);
});

test('M8-malformed: JPEG বাইট নাম বদলানো → চেনা যায়নি', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), opaqueBytes(64)]);
    const r = await vpnUnlock.unlockBuffer(jpeg, { fileName: 'x.ovpn' }, OPTS);
    assert.equal(r.ok, false);
});

test('M8-malformed: path traversal ফাইলনাম → sanitize', () => {
    assert.equal(safety.safeFileName('../../etc/passwd'), 'passwd');
    assert.equal(safety.safeFileName(''), 'config');
});

test('M8-malformed: গভীরভাবে nested JSON (depth ক্যাপ নয় — JSON.parse সীমা) → shape এরর', async () => {
    let deep = '{"a":';
    for (let i = 0; i < 200; i++) deep += '{"a":';
    deep += '1';
    for (let i = 0; i < 201; i++) deep += '}';
    deep += '}';
    const r = await vpnUnlock.unlockBuffer(Buffer.from(deep, 'utf8'), { fileName: 'profile.json' }, OPTS);
    assert.equal(r.ok, false);
});

// ── কভারেজ অনুপাত (আলাদা denominator) ────────────────────────────────────

test('M8-coverage: decodable-passed / decodable-total প্রিন্ট + আলাদা denominator', async () => {
    const ratio = vpnUnlock.coverageRatio();
    // Phase 1-এ 11টি decodable সারি (1–11) — সবকটিতে ওপরে ফিক্সচার চলেছে।
    assert.equal(ratio.decodableTotal, 11);
    assert.equal(ratio.lockedTotal, 9);
    assert.equal(ratio.unsupportedTotal, 3);
    assert.equal(ratio.decodableTotal + ratio.lockedTotal + ratio.unsupportedTotal, 23);
    console.log(`coverage: decodable ${ratio.decodablePassed}/${ratio.decodableTotal} | locked ${ratio.lockedTotal} (separate) | unsupported ${ratio.unsupportedTotal} (separate)`);
});
