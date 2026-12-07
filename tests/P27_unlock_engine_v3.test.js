'use strict';
/**
 * Maya PATCH 27 — UNLOCK ENGINE v3.0 §2–§5 (Prime-র নির্দেশ 2026-12-01)।
 *
 * প্রমাণ: (a) সেলফ-কনসিসটেন্সি রাউন্ড-ট্রিপ — ডামি লকড .dark → পাইপলাইন →
 * ৬/৬ গেট, afterLocks 0, পেলোড SHA-256 ম্যাচ ("গোল্ডেন" নয় — ডামি
 * unlocked জোড়া আসেনি বলে গেট ১/৩-এর রেফারেন্স ইনপুট এনভেলপ নিজেই);
 * (b) পাসওয়ার্ড-গার্ড ইনভ্যারিয়েন্ট — করাপ্ট/র‍্যান্ডম/ভুল-ভার্সন .dark ও
 * .npvt-এ কখনো ERR_PASSWORD_REQUIRED নয়; (c) বাইনারি .npvs →
 * ERR_UNSUPPORTED_DECRYPTOR; (d) DoS/ফাজ — >512KB, ট্রাঙ্কেটেড,
 * ডিপ-নেস্টেড MessagePack, জিপ-বম্ব মক — সব সেফ প্রত্যাখ্যান;
 * (e) ভেরিফায়ার ব্লক — লক রাখলে/পেলোড বদলালে/আউটপুট ভাঙলে
 * গেট ৪/৫/১ ফেল; (f) unlockBuffer ওয়্যারিং — ডিফল্ট
 * UNLOCKED_<name>.dark = আসল আনলকড এক্সপোর্ট (ফর্ম c), ৬-লাইন v5
 * ক্যাপশন (কোনো "Round-Trip Verify: PASS"-দাবি নেই),
 * --json → .json, করাপ্ট .dark-এ আগের সৎ ফেল-কার্ড অপরিবর্তিত;
 * ফর্ম (b) আউটপুট শুধু --form b-তে (রিগ্রেশন);
 * (g) জেনেরিক রেস্ট্রিকশন ফ্ল্যাগ (blockRoot) স্ট্রিপ হয়, গেট ৫ পাস।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID, "Dummy Test") —
 * কখনো আসল স্যাম্পল নয়। Prime-র আসল ফাইল (SGX - RYZE 🇸🇬.dark)
 * কখনো পড়া/কপি করা হয়নি। ডিক্রিপ্টেড ভ্যালু (IP/UUID/পাসওয়ার্ড)
 * কোনো টেস্টে লগ/ফাইলে যায় না — শুধু দৈর্ঘ্য/উপস্থিতি যাচাই।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { test } = require('node:test');

const dt = require('../lib/vpnUnlock/codecs/darkTunnel');
const cryptoMod = require('../lib/vpnUnlock/crypto');
const msgpack = require('../lib/vpnUnlock/msgpack');
const envelope = require('../lib/vpnUnlock/envelope');
const errors = require('../lib/vpnUnlock/errors');
const guard = require('../lib/vpnUnlock/guard');
const serializer = require('../lib/vpnUnlock/serializer');
const lockAst = require('../lib/vpnUnlock/lockAst');
const verifier = require('../lib/vpnUnlock/verifier');
const { runUnlockPipeline } = require('../lib/vpnUnlock/unlockPipeline');
const vpnUnlock = require('../lib/vpnUnlock');
const delivery = require('../lib/vpnUnlock/delivery');

const enc192 = (buf) => cryptoMod.aesCfbEncrypt(buf, dt.KEY_192, dt.IV);

// ── Dummy ফিক্সচার — আসল ফাইলের গঠন, ভুয়া ভ্যালু ─────────────────────────

function buildDummyL2(extraInject) {
    // UNLOCK v5.1 (§11): V2RayConfig টেমপ্লেট = Xray টেমপ্লেট
    // (অ্যাপের আসল এক্সপোর্টে প্রমাণিত) — আগের vmess-JSON {v:'2', add, id}
    // আকৃতি ছিল Dec-1-এর অনুমান, অ্যাপ কখনো ওই আকৃতি দেয় না;
    // templateToFlat ওটাকে সৎ ERR_UNSUPPORTED_PROTOCOL দেয়।
    const v2ray = {
        inbounds: [
            { listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } },
            { listen: '$HTTP_LISTEN_HOST', port: '$HTTP_LISTEN_PORT', protocol: 'http', settings: {} }
        ],
        log: { loglevel: 'warning' },
        outbounds: [{
            mux: { concurrency: 8, enabled: '$MUX_ENABLED' }, protocol: 'vless',
            settings: { vnext: [{ address: 'node.example.invalid', port: 443, users: [{ encryption: 'none', id: '11111111-2222-3333-4444-555555555555' }] }] },
            streamSettings: { network: 'ws', security: 'tls', wsSettings: { path: '/dummy' } }
        }]
    };
    const inject = new Map([
        ['IsEncrypted', true],
        ['EncryptedMode', enc192(Buffer.from('mode-dummy'))],
        ['EncryptedProxyHost', enc192(Buffer.from('proxy.example.invalid'))],
        ['EncryptedProxyPort', enc192(Buffer.from('443'))],
        ['EncryptedServerNameIndication', Buffer.alloc(0)],
        ['EncryptedPayload', enc192(Buffer.from('GET / HTTP/1.1'))],
        ['EncryptedDnsttDnsHost', enc192(Buffer.from('dns.example.invalid'))],
        ['EncryptedDnsttDnsPort', enc192(Buffer.from('53'))],
        ['EncryptedDnsttServerName', Buffer.alloc(0)],
        ['EncryptedDnsttPubkey', Buffer.alloc(0)]
    ]);
    if (extraInject) for (const [k, v] of Object.entries(extraInject)) inject.set(k, v);
    const ssh = new Map([
        ['IsEncrypted', true], ['IsLocked', true],
        ['EncryptedHost', Buffer.alloc(0)],
        ['EncryptedPort', enc192(Buffer.from('22'))],
        ['EncryptedUsername', Buffer.alloc(0)],
        ['EncryptedPassword', Buffer.alloc(0)]
    ]);
    const v2rayCfg = new Map([
        ['IsEncrypted', true], ['IsInjectModeEnabled', true],
        ['EncryptedConfig', enc192(Buffer.from(JSON.stringify(v2ray)))]
    ]);
    return new Map([['InjectConfig', inject], ['SshConfig', ssh], ['V2RayConfig', v2rayCfg]]);
}

function buildDummyL1(versionName = '1.0.26', expiryMs = 1893456000000) {
    const app = new Map([
        ['VersionCode', 26],
        ['VersionName', Buffer.from(versionName)],
        ['Message', Buffer.from('Dummy lock notice - not a real config')],
        ['ConnectedMessage', Buffer.from('connected')],
        ['Password', Buffer.alloc(96, 7)],
        ['ExpiredAtTimestamp', expiryMs],
        ['HardwareIdList', []],
        ['TunnelType', 'VLESS'],
        ['IsSshLocked', true]
    ]);
    return new Map([['LockedAppConfig', app], ['EncryptedLockedConfig', Buffer.alloc(0)]]);
}

function buildDummyDarkLink(opts = {}) {
    const l2 = buildDummyL2(opts.extraInject);
    const l1 = buildDummyL1(opts.versionName, opts.expiryMs);
    const { ciphertextB64 } = dt.encryptDark(l1, l2);
    const link = envelope.buildDarkTunnelEnvelope({
        type: 'VLESS', name: 'Dummy Test',
        vlessTunnelConfig: { tls: true, inject: { enabled: true } },
        ciphertextB64
    });
    return { link, buf: Buffer.from(link, 'utf8'), l1, l2 };
}

// ── (a) সেলফ-কনসিসটেন্সি রাউন্ড-ট্রিপ (গোল্ডেন নয় — ডামি জোড়া আসেনি) ─────

test('P27/a: সেলফ-কনসিসটেন্সি রাউন্ড-ট্রিপ — ৬/৬ গেট, afterLocks 0, পেলোড হ্যাশ ম্যাচ', () => {
    const { buf } = buildDummyDarkLink();
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    assert.deepEqual(res.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    // UNLOCK v5.1 (§7 ফিক্স): ডিফল্ট ফর্ম (c) — v3-র ৬ গেটও পাস।
    assert.equal(res.form, 'c', 'ডিফল্ট ফর্ম c নয়');
    assert.deepEqual(res.verifyGatesV3, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    assert.equal(typeof res.outputC, 'string');
    assert.ok(res.outputC.startsWith('darktunnel://'), 'outputC লিংক নয়');
    const kinds = (res.beforeLocks || []).map((l) => l.kind);
    for (const k of ['encryption', 'password-field', 'message', 'expiry', 'ssh-lock']) {
        assert.ok(kinds.includes(k), `beforeLocks-এ ${k} নেই: ${kinds.join(',')}`);
    }
    assert.ok((res.removedLocks || []).length >= 6, 'removedLocks < 6');
    // outputA — ক্লিন JSON, লক-ফিল্ড নেই, টানেল ফিল্ড হুবহু।
    const parsed = JSON.parse(res.outputA.toString('utf8'));
    assert.ok(parsed.InjectConfig && parsed.SshConfig && parsed.V2RayConfig, 'outputA-তে ৩ কনফিগ নেই');
    assert.equal(parsed.InjectConfig.EncryptedProxyHost, 'proxy.example.invalid');
    // EncryptedConfig: JSON-টেক্সট Buffer → normalizeForJSON পার্স করা অবজেক্ট।
    const v2cfg = parsed.V2RayConfig.EncryptedConfig;
    const v2text = typeof v2cfg === 'string' ? v2cfg : JSON.stringify(v2cfg);
    assert.ok(v2text.includes('node.example.invalid'), 'V2Ray host বদলে গেছে');
    // outputB — আবার ডিকোড: লক ০ + পেলোড হ্যাশ হুবহু + L1 লক-ফিল্ড নেই।
    assert.equal(typeof res.outputB, 'string');
    assert.ok(res.outputB.startsWith('darktunnel://'), 'outputB লিংক নয়');
    const re = dt.decryptDark(res.outputB, {});
    assert.equal(re.ok, true, `outputB re-decode failed: ${re.code}`);
    assert.equal(lockAst.inventoryLocks(re.l1, re.l2).length, 0, 're-decode-এ লক রয়ে গেছে');
    const reApp = re.l1.get('LockedAppConfig');
    assert.ok(reApp, 're-decode-এ LockedAppConfig নেই');
    for (const f of ['Password', 'Message', 'ExpiredAtTimestamp', 'HardwareIdList']) {
        assert.equal(reApp.get(f), undefined, `re-decode-এ ${f} রয়ে গেছে`);
    }
    assert.equal(reApp.get('IsSshLocked'), false, 'L1 IsSshLocked false হয়নি');
    const reHash = lockAst.payloadSha256(dt.normalizeForJSON(re.l2));
    assert.equal(reHash, res.payloadHash, 'পেলোড SHA-256 মেলেনি');
    assert.equal(re.version, '1.0.26');
});

// ── (f) unlockBuffer ওয়্যারিং ─────────────────────────────────────────────

test('P27/b: unlockBuffer — ডিফল্ট .dark এনভেলপ (ফর্ম c) + v5 ক্যাপশন (PASS-দাবি নেই), --json → .json', async () => {
    const { buf } = buildDummyDarkLink();
    const res = await vpnUnlock.unlockBuffer(buf, { fileName: 'Dummy Test.dark' }, { auditSink: () => {} });
    assert.equal(res.ok, true, `unlockBuffer failed: ${res.code} ${res.messageBn || ''}`);
    assert.equal(res.outName, 'UNLOCKED_Dummy_Test.dark');
    assert.equal(res.outExt, '.dark');
    assert.equal(res.format, 'darktunnel-envelope', 'ডিফল্ট ফর্ম এনভেলপ নয়');
    assert.ok(res.v3, 'v3 তথ্য নেই');
    assert.deepEqual(res.v3.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    // UNLOCK v5.1 (§7 ফিক্স): ডিফল্ট ফর্ম (c) — v3-র ৬ গেটও পাস।
    assert.equal(res.v3.form, 'c', 'ডিফল্ট ফর্ম c নয়');
    assert.deepEqual(res.v3.verifyGatesV3, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    assert.ok((res.removedLocks || []).length >= 6);
    // ডিফল্ট আউটপুট এনভেলপ — খালি JSON নয় (v3-র ভুল ফর্ম আর নয়)।
    const outText = res.outBuffer.toString('utf8');
    assert.ok(outText.startsWith('darktunnel://'), 'ডিফল্ট আউটপুট এনভেলপ নয়');
    assert.ok(!outText.startsWith('{'), 'ডিফল্ট আউটপুট খালি JSON — ফর্ম (a) ভুল করে পাঠানো হয়েছে');
    // ফর্ম (c) এনভেলপ: JSON পার্স হয়, ব্লব নেই, ফ্ল্যাট uuid আছে।
    const payload = outText.slice('darktunnel://'.length).trim();
    const env = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (payload.length % 4)) % 4), 'base64').toString('utf8'));
    assert.deepEqual(Object.keys(env), ['type', 'name', 'vlessTunnelConfig', 'shadowsocksTunnelConfig']);
    assert.equal(env.vlessTunnelConfig.v2rayConfig.uuid, '11111111-2222-3333-4444-555555555555');
    // ফর্ম (b) রিগ্রেশন আউটপুট আবার ডিকোড হয়, লক ০।
    const re = dt.decryptDark(res.v3.outputB, {});
    assert.equal(re.ok, true, `outputB re-decode failed: ${re.code}`);
    assert.equal(lockAst.inventoryLocks(re.l1, re.l2).length, 0, 're-decode-এ লক রয়ে গেছে');
    const caption = delivery.buildUnlockedCaption(res, res.outName);
    const lines = caption.split('\n');
    assert.equal(lines.length, 6, `v5 ক্যাপশন ৬ লাইন নয়: ${lines.length}`);
    assert.ok(!caption.includes('Round-Trip Verify: PASS'), 'ভুয়া PASS-দাবি এখনো আছে');
    assert.ok(caption.includes('এনভেলপ'), 'ক্যাপশনে ফর্ম-লাইন নেই');
    assert.ok(caption.includes('আনলকড এক্সপোর্ট'), 'ক্যাপশনে ফর্ম (c) লেবেল নেই');
    assert.ok(!caption.includes('পাসওয়ার্ড সরানো'), 'ভুয়া পাসওয়ার্ড-দাবি আছে');
    assert.equal(lines[lines.length - 1], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    assert.ok(!caption.includes('node.example.invalid'), 'ক্যাপশনে host লিক');

    const j = await vpnUnlock.unlockBuffer(buf, { fileName: 'Dummy Test.dark' }, { auditSink: () => {}, jsonPreview: true });
    assert.equal(j.ok, true);
    assert.equal(j.outName, 'UNLOCKED_Dummy_Test.json');
    assert.equal(j.outExt, '.json');
    assert.equal(j.format, 'json');
    JSON.parse(j.outBuffer.toString('utf8')); // --json-এ বৈধ JSON
});

// ── (b) পাসওয়ার্ড-গার্ড ইনভ্যারিয়েন্ট ──────────────────────────────────────

test('P27/c: পাসওয়ার্ড-গার্ড — করাপ্ট/র‍্যান্ডম/ভুল-ভার্সন .dark ও .npvt-এ কখনো ERR_PASSWORD_REQUIRED নয়', () => {
    const bad = [
        ['corrupt-link', Buffer.from('darktunnel://!!!not-base64!!!', 'utf8'), { fileName: 'Bad.dark' }],
        ['random-bytes', Buffer.from([0x15, 0xf2, 0xe3, 0x1a, 0x93, 0x0f, 0x9f, 0xdd, 0x01, 0x02]), { fileName: 'Bad.dark' }],
        ['wrong-version', buildDummyDarkLink({ versionName: '9.9.9' }).buf, { fileName: 'Bad.dark' }],
        ['npvt-garbage', Buffer.from([0x4e, 0x50, 0x56, 0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]), { fileName: 'Bad.npvt' }]
    ];
    for (const [name, input, meta] of bad) {
        const res = runUnlockPipeline(input, meta, {});
        assert.equal(res.ok, false, `${name}: পাইপলাইন সফল হওয়ার কথা নয়`);
        assert.notEqual(res.code, 'ERR_PASSWORD_REQUIRED', `${name}: ERR_PASSWORD_REQUIRED ফিরেছে`);
        assert.notEqual(res.code, 'PASSWORD_REQUIRED', `${name}: PASSWORD_REQUIRED ফিরেছে`);
    }
    for (const proto of ['darktunnel', 'npv', 'npvt', 'npvs']) {
        assert.throws(
            () => errors.createUnlockError('ERR_PASSWORD_REQUIRED', 'x', { protocol: proto }),
            /Unreachable Invariant/,
            `${proto}-তে গার্ড throw করেনি`
        );
        assert.throws(
            () => new errors.UnlockError('ERR_PASSWORD_REQUIRED', 'x', { protocol: proto }),
            /Unreachable Invariant/
        );
    }
    // গার্ড-বহির্ভূত protocol-এ বানানো যায় (অন্য ফরম্যাটের জন্য খোলা)।
    const other = errors.createUnlockError('ERR_PASSWORD_REQUIRED', 'x', { protocol: 'ehi' });
    assert.equal(other.code, 'ERR_PASSWORD_REQUIRED');
});

// ── (c) .npvs নেগেটিভ ─────────────────────────────────────────────────────

test('P27/d: বাইনারি .npvs → ERR_UNSUPPORTED_DECRYPTOR (কখনো পাসওয়ার্ড-কোড নয়)', () => {
    const buf = Buffer.from([0x4e, 0x50, 0x56, 0x53, 0x05, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03]);
    const res = runUnlockPipeline(buf, { fileName: 'Locked.npvs' }, {});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'ERR_UNSUPPORTED_DECRYPTOR');
});

// ── (d) DoS/ফাজ ───────────────────────────────────────────────────────────

test('P27/e: DoS/ফাজ — >512KB, ট্রাঙ্কেটেড, ডিপ-নেস্টেড, জিপ-বম্ব — সেফ প্রত্যাখ্যান', () => {
    // >512KB
    assert.throws(() => guard.checkInput(Buffer.alloc(512 * 1024 + 1)), (e) => e.code === 'ERR_INPUT_TOO_LARGE');
    const big = runUnlockPipeline(Buffer.alloc(512 * 1024 + 1, 65), { fileName: 'Big.dark' }, {});
    assert.equal(big.ok, false);
    assert.equal(big.code, 'ERR_INPUT_TOO_LARGE');
    // ট্রাঙ্কেটেড লিংক
    const { buf } = buildDummyDarkLink();
    const cut = runUnlockPipeline(buf.subarray(0, Math.floor(buf.length / 2)), { fileName: 'Cut.dark' }, {});
    assert.equal(cut.ok, false);
    assert.notEqual(cut.code, 'ERR_PASSWORD_REQUIRED');
    // ডিপ-নেস্টেড MessagePack (ডেপথ ২০ > ১৬) — হাতে বানানো বাইট
    // (নিজের এনকোডারও ডেপথ ১৬-এ বাধা দেয়, তাই এনকোডার দিয়ে নয়):
    // fixmap{next: fixmap{next: ... fixmap{leaf: 1}}}।
    const deepParts = [];
    for (let i = 0; i < 20; i++) deepParts.push(Buffer.from([0x81, 0xa4, 0x6e, 0x65, 0x78, 0x74])); // 0x81 + 'next'
    deepParts.push(Buffer.from([0x81, 0xa4, 0x6c, 0x65, 0x61, 0x66, 0x01])); // fixmap{'leaf': 1}
    const deepBuf = Buffer.concat(deepParts);
    assert.throws(() => serializer.decodeMessagePack(deepBuf, {}), (e) => e.code === 'ERR_DECOMPRESSION_BOMB');
    // জিপ-বম্ব মক (৩ MB → gzip, ডিকমপ্রেস সীমা ২ MB)
    const bomb = zlib.gzipSync(Buffer.alloc(3 * 1024 * 1024, 65));
    assert.throws(() => serializer.decompressIfNeeded(bomb), (e) => e.code === 'ERR_DECOMPRESSION_BOMB');
    // ডেপথ গার্ড সরাসরি
    assert.throws(() => guard.checkDepth(17), (e) => e.code === 'ERR_DECOMPRESSION_BOMB');
    guard.checkDepth(16); // সীমায় OK
});

// ── (e) ভেরিফায়ার ব্লক ────────────────────────────────────────────────────

test('P27/f: ভেরিফায়ার v2 ব্লক — লক রাখলে গেট ৪, পেলোড বদলালে গেট ৫, আউটপুট ভাঙলে গেট ১', () => {
    const { buf } = buildDummyDarkLink();
    const good = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(good.ok, true);
    const decoded = dt.decryptDark(buf, {});
    assert.equal(decoded.ok, true);
    const stripped = lockAst.stripLocks(decoded.l1, decoded.l2);
    const base = {
        codecId: 'darktunnel', originalInput: buf,
        detected: { format: 'darktunnel-link' }, decoded,
        stripped, outputA: good.outputA, outputB: good.outputB, opts: {}
    };
    // (i) পেলোড বদল — গেট ৫ ERR_PAYLOAD_MUTATED
    const tampered = lockAst.deepClone(stripped);
    tampered.l2.get('V2RayConfig').set('EncryptedConfig', Buffer.from('{"tampered":true}'));
    const v4 = verifier.verifyUnlock({ ...base, stripped: tampered });
    assert.equal(v4.ok, false);
    assert.equal(v4.failedGate, 5);
    assert.equal(v4.code, 'ERR_PAYLOAD_MUTATED');
    // (ii) লক রাখা — গেট ৪ ফেল
    const v3res = verifier.verifyUnlock({ ...base, stripped: { l1: decoded.l1, l2: decoded.l2 } });
    assert.equal(v3res.ok, false);
    assert.equal(v3res.failedGate, 4);
    // (iii) ভাঙা outputB — গেট ১ ERR_ENVELOPE_PARITY_FAILED
    const v5 = verifier.verifyUnlock({ ...base, outputB: 'darktunnel://AAAA' });
    assert.equal(v5.ok, false);
    assert.equal(v5.failedGate, 1);
    assert.equal(v5.code, 'ERR_ENVELOPE_PARITY_FAILED');
});

// ── (g) জেনেরিক রেস্ট্রিকশন ফ্ল্যাগ ────────────────────────────────────────

test('P27/g: জেনেরিক ফ্ল্যাগ (blockRoot) স্ট্রিপ হয়, ৬ গেট পাস, ইনভেন্টরিতে restriction আসে', () => {
    const { buf } = buildDummyDarkLink({ extraInject: { blockRoot: true } });
    const decoded = dt.decryptDark(buf, {});
    assert.equal(decoded.ok, true);
    const kinds = lockAst.inventoryLocks(decoded.l1, decoded.l2).map((l) => l.kind);
    assert.ok(kinds.includes('restriction'), `restriction kind নেই: ${kinds.join(',')}`);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code}`);
    const parsed = JSON.parse(res.outputA.toString('utf8'));
    assert.equal(parsed.InjectConfig.blockRoot, undefined, 'blockRoot রয়ে গেছে');
    assert.deepEqual(res.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
});

// ── ক্যাপশন রিগ্রেশন + করাপ্ট .dark-এ আগের ফেল-কার্ড ───────────────────────

test('P27/h: ক্যাপশন — v5 ঠিক ৬ লাইন (PASS-দাবি নেই), delivered-ক্যাপশন অপরিবর্তিত, করাপ্ট .dark-এ ৫-লাইন ফেল-কার্ড', async () => {
    const cap = delivery.buildUnlockedCaption({
        outName: 'UNLOCKED_Dummy_Test.dark', protocolName: 'Dark Tunnel',
        confidence: 'high', removedLocks: [{ kind: 'encryption' }, { kind: 'hwid' }, { kind: 'ssh-lock' }]
    }, 'UNLOCKED_Dummy_Test.dark');
    assert.equal(cap.split('\n').length, 6);
    // UNLOCK v5.1 (§7 ফিক্স): "Config Lock" লেবেল বাতিল — এনক্রিপশন
    // কখনো সরানো হয়নি; HWID/SSH Lock লেবেল অক্ষত।
    assert.ok(!cap.includes('Config Lock') && cap.includes('HWID') && cap.includes('SSH Lock'));
    assert.ok(!cap.includes('Round-Trip Verify: PASS'), 'ভুয়া PASS-দাবি এখনো আছে');
    assert.ok(cap.includes('এনভেলপ'), 'ক্যাপশনে ফর্ম-লাইন নেই');
    assert.ok(!cap.includes('পাসওয়ার্ড সরানো'));
    assert.equal(cap.split('\n').pop(), '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');

    const old = delivery.buildDeliveredCaption({
        outName: 'PRIME_UNLOCK_X.txt', protocolName: 'VMess', confidence: 'high',
        outBuffer: Buffer.from('x'), outExt: '.txt'
    }, 'PRIME_UNLOCK_X.txt');
    assert.equal(old.split('\n').length, 6, 'PATCH 25 ক্যাপশন বদলে গেছে');
    assert.ok(!old.includes('Round-Trip Verify'), 'পুরনো ক্যাপশনে v3 লাইন ঢুকেছে');

    const bad = await vpnUnlock.unlockBuffer(
        Buffer.from('darktunnel://!!!not-base64!!!', 'utf8'),
        { fileName: 'Bad.dark' }, { auditSink: () => {} }
    );
    assert.equal(bad.ok, false);
    assert.equal(bad.locked, true, 'করাপ্ট .dark locked:true নয় — আগের আচরণ বদলে গেছে');
    const card = vpnUnlock.failCaptionFor(bad, 'Bad.dark');
    assert.equal(card.split('\n').length, 5, 'ফেল-কার্ড ৫ লাইন নয়');
    assert.ok(!card.includes('🔒'), 'করাপ্ট .dark-এ 🔒 লাইন এসেছে');
    assert.equal(card.split('\n').pop(), '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
});
