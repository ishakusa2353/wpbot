'use strict';
/**
 * Maya v8.0 U16 — Dark Tunnel .unlock ফর্ম (c) — আসল আনলকড এক্সপোর্ট।
 *
 * অডিট: UNLOCK-LIVE-FAILURE-AUDIT-2026-12-03.md (§7 + §11 সংশোধন)।
 * ফর্ম (b) লক কনটেইনার রেখে দিত — অ্যাপ "Locked" ব্যাজ দেখাত,
 * Trojan পাসওয়ার্ড-বিহীন outer কনফিগে Connect ফেল করত। ফর্ম (c)
 * লক কনটেইনারটাই বাদ দেয়: `darktunnel://` + base64url(JSON
 * {type, name, vlessTunnelConfig: {v2rayConfig: <ফ্ল্যাট>, injectConfig},
 * shadowsocksTunnelConfig: {injectConfig}}) — গোল্ডেন রেফারেন্স
 * (অ্যাপের নিজের আনলকড এক্সপোর্ট, 657 B) আকৃতি-হুবহু।
 *
 * গোল্ডেন ভেক্টর বানায় এই ফাইলের ভেতরের স্বাধীন কোডেক
 * (tEncode/tCfbCrypt/tB64url — U9-র মতো, পাইপলাইনের কোডেক নয়)।
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID/পাসওয়ার্ড,
 * "Dummy Test") — কখনো আসল SGX নমুনা বা তার ডিক্রিপ্টেড ভ্যালু নয়।
 * Plain node:test + node:assert/strict।
 *
 * grpcServiceName নিয়ম (অডিট §11 + DEX/গোল্ডেন প্রমাণ):
 *  - gRPC টেমপ্লেটে grpcSettings.serviceName থাকলে সেটাই;
 *  - WS টেমপ্লেটে "GunService" + wsPath.slice(-10) (20 অক্ষর —
 *    গোল্ডেনে শেষ ১০ অক্ষর wsPath-এর সাথে মেলে, প্রিফিক্স কোথাও
 *    থেকে ডেরিভ করা যায়নি — Xray-স্ট্যান্ডার্ড ডিফল্ট প্রিফিক্স);
 *  - অন্য নেটওয়ার্কে "GunService"। ফিল্ডটি network=ws হলে অ্যাপ
 *    পড়ে না — Prime-র লাইভ ইমপোর্টই চূড়ান্ত প্রমাণ।
 * ss injectConfig: {mode:'DNSTT', payloadEnhanced:true} (DEX-প্রমাণিত
 * অ্যাপ-কনস্ট্যান্ট; গোল্ডেন ফ্ল্যাগ true)।
 */
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { test, after } = require('node:test');

const dt = require('../lib/vpnUnlock/codecs/darkTunnel');
const lockAst = require('../lib/vpnUnlock/lockAst');
const flatConfig = require('../lib/vpnUnlock/flatConfig');
const delivery = require('../lib/vpnUnlock/delivery');
const verifier = require('../lib/vpnUnlock/verifier');
const { runUnlockPipeline } = require('../lib/vpnUnlock/unlockPipeline');
const vpnUnlock = require('../lib/vpnUnlock');
const { safety, WORDS } = vpnUnlock;

after(() => {
    vpnUnlock._clearActiveForTests();
    try { vpnUnlock.clearTestDownloader(); } catch {}
});

// ── ইন-টেস্ট স্বাধীন base64url ──────────────────────────────────────────────
function tB64urlEncode(buf) {
    return Buffer.from(buf).toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function tB64urlDecode(s) {
    const clean = String(s).replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(clean + '='.repeat((4 - (clean.length % 4)) % 4), 'base64');
}

// ── ইন-টেস্ট স্বাধীন AES-CFB128 (ECB দিয়ে হাতে লেখা) ───────────────────────
function tCfbCrypt(data, key, iv, encrypt) {
    if (!Buffer.isBuffer(data)) throw new TypeError('tCfbCrypt expects Buffer');
    const algo = key.length === 32 ? 'aes-256-ecb' : key.length === 24 ? 'aes-192-ecb' : null;
    if (!algo) throw new Error('tCfbCrypt: bad key length');
    const blockCipher = (input) => {
        const c = nodeCrypto.createCipheriv(algo, key, null);
        c.setAutoPadding(false);
        return Buffer.concat([c.update(input), c.final()]);
    };
    let shift = Buffer.from(iv);
    const out = Buffer.alloc(data.length);
    for (let off = 0; off < data.length; off += 16) {
        const n = Math.min(16, data.length - off);
        const ks = blockCipher(shift);
        const chunk = data.subarray(off, off + n);
        for (let i = 0; i < n; i++) out[off + i] = chunk[i] ^ ks[i];
        const feedback = encrypt ? out.subarray(off, off + n) : chunk;
        shift = Buffer.concat([shift.subarray(n), feedback]);
    }
    return out;
}

// ── ইন-টেস্ট স্বাধীন MessagePack এনকোডার (minimal form) ────────────────────
function tEncode(value) {
    const parts = [];
    const push = (b) => parts.push(Buffer.isBuffer(b) ? b : Buffer.from([b]));
    const header = (marker, n, bytes) => {
        const b = Buffer.alloc(1 + bytes);
        b[0] = marker;
        if (bytes === 1) b.writeUInt8(n, 1);
        else if (bytes === 2) b.writeUInt16BE(n, 1);
        else if (bytes === 4) b.writeUInt32BE(n, 1);
        else if (bytes === 8) b.writeBigUInt64BE(BigInt(n), 1);
        push(b);
    };
    const enc = (v) => {
        if (v === null || v === undefined) { push(0xc0); return; }
        if (v === false) { push(0xc2); return; }
        if (v === true) { push(0xc3); return; }
        if (typeof v === 'number') {
            if (Number.isInteger(v) && Number.isSafeInteger(v)) {
                if (v >= 0) {
                    if (v <= 0x7f) push(v);
                    else if (v <= 0xff) header(0xcc, v, 1);
                    else if (v <= 0xffff) header(0xcd, v, 2);
                    else if (v <= 0xffffffff) header(0xce, v, 4);
                    else header(0xcf, v, 8);
                } else {
                    if (v >= -32) push(v & 0xff);
                    else if (v >= -128) header(0xd0, v & 0xff, 1);
                    else if (v >= -32768) { const b = Buffer.alloc(3); b[0] = 0xd1; b.writeInt16BE(v, 1); push(b); }
                    else if (v >= -2147483648) { const b = Buffer.alloc(5); b[0] = 0xd2; b.writeInt32BE(v, 1); push(b); }
                    else { const b = Buffer.alloc(9); b[0] = 0xd3; b.writeBigInt64BE(BigInt(v), 1); push(b); }
                }
                return;
            }
            const b = Buffer.alloc(9); b[0] = 0xcb; b.writeDoubleBE(v, 1); push(b); return;
        }
        if (typeof v === 'string') {
            const bytes = Buffer.from(v, 'utf8');
            if (bytes.length <= 31) push(0xa0 | bytes.length);
            else if (bytes.length <= 0xff) header(0xd9, bytes.length, 1);
            else if (bytes.length <= 0xffff) header(0xda, bytes.length, 2);
            else header(0xdb, bytes.length, 4);
            push(bytes); return;
        }
        if (Buffer.isBuffer(v)) {
            if (v.length <= 0xff) header(0xc4, v.length, 1);
            else if (v.length <= 0xffff) header(0xc5, v.length, 2);
            else header(0xc6, v.length, 4);
            push(v); return;
        }
        if (Array.isArray(v)) {
            if (v.length <= 15) push(0x90 | v.length);
            else if (v.length <= 0xffff) header(0xdc, v.length, 2);
            else header(0xdd, v.length, 4);
            for (const el of v) enc(el);
            return;
        }
        if (v instanceof Map) {
            if (v.size <= 15) push(0x80 | v.size);
            else if (v.size <= 0xffff) header(0xde, v.size, 2);
            else header(0xdf, v.size, 4);
            for (const [k, val] of v) { enc(k); enc(val); }
            return;
        }
        throw new TypeError(`tEncode: cannot encode ${typeof v}`);
    };
    enc(value);
    return Buffer.concat(parts);
}

// ── গোল্ডেন ফিক্সচার (dummy — আসল নমুনার গঠন, ভুয়া ভ্যালু) ────────────────
const DUMMY_UUID = '11111111-2222-3333-4444-555555555555';
const VMESS_UUID = '22222222-3333-4444-5555-666666666666';
const TROJAN_PASS = 'dummy-trojan-pass';

function vlessTemplate({ tlsServerName, wsPath, wsHost, grpcServiceName, network } = {}) {
    const streamSettings = { network: network || 'ws', security: 'tls' };
    if (grpcServiceName) streamSettings.grpcSettings = { serviceName: grpcServiceName };
    else streamSettings.wsSettings = { path: wsPath || '/dummy-ws-path-for-test' };
    if (tlsServerName) streamSettings.tlsSettings = { serverName: tlsServerName };
    if (wsHost) streamSettings.wsSettings.headers = { Host: wsHost };
    return JSON.stringify({
        inbounds: [
            { listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } },
            { listen: '$HTTP_LISTEN_HOST', port: '$HTTP_LISTEN_PORT', protocol: 'http', settings: {} }
        ],
        log: { loglevel: 'warning' },
        outbounds: [{
            mux: { concurrency: 8, enabled: '$MUX_ENABLED' }, protocol: 'vless',
            settings: { vnext: [{ address: 'node.example.invalid', port: 443, users: [{ encryption: 'none', id: DUMMY_UUID }] }] },
            streamSettings
        }]
    });
}
const VLESS_MINIMAL_JSON = vlessTemplate();
const VLESS_FULL_JSON = vlessTemplate({
    tlsServerName: 'sni.example.invalid', wsPath: '/ws-full-path-x', wsHost: 'host.example.invalid'
});
const VLESS_GRPC_JSON = vlessTemplate({
    network: 'grpc', grpcServiceName: 'DummyGrpcService', tlsServerName: 'grpc.example.invalid'
});
const TROJAN_JSON = JSON.stringify({
    inbounds: [{ listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
    log: { loglevel: 'warning' },
    outbounds: [{
        protocol: 'trojan',
        settings: { servers: [{ address: 'trojan.example.invalid', port: 443, password: TROJAN_PASS }] },
        streamSettings: { network: 'ws', security: 'tls', tlsSettings: { serverName: 'sni-trojan.example.invalid' }, wsSettings: { path: '/trojan-ws-path' } }
    }]
});
const VMESS_JSON = JSON.stringify({
    inbounds: [{ listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
    log: { loglevel: 'warning' },
    outbounds: [{
        protocol: 'vmess',
        settings: { vnext: [{ address: 'vmess.example.invalid', port: 443, users: [{ id: VMESS_UUID }] }] },
        streamSettings: { network: 'ws', security: 'tls', wsSettings: { path: '/vmess-ws-path' } }
    }]
});
const SS_JSON = JSON.stringify({
    inbounds: [{ listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
    log: { loglevel: 'warning' },
    outbounds: [{
        protocol: 'shadowsocks',
        settings: { servers: [{ address: 'ss.example.invalid', port: 8388, password: 'dummy-ss-pass', method: 'aes-256-gcm' }] },
        streamSettings: { network: 'tcp', security: 'none' }
    }]
});

function buildGoldenL2WithTemplate(templateJson) {
    const enc192 = (s) => tCfbCrypt(Buffer.from(s, 'utf8'), dt.KEY_192, dt.IV, true);
    const inject = new Map([
        ['IsEncrypted', true],
        ['EncryptedMode', enc192('mode-dummy')],
        ['EncryptedProxyHost', enc192('proxy.example.invalid')],
        ['EncryptedProxyPort', enc192('443')],
        ['EncryptedServerNameIndication', Buffer.alloc(0)],
        ['EncryptedPayload', enc192('GET / HTTP/1.1')],
        ['EncryptedDnsttDnsHost', enc192('dns.example.invalid')],
        ['EncryptedDnsttDnsPort', enc192('53')],
        ['EncryptedDnsttServerName', Buffer.alloc(0)],
        ['EncryptedDnsttPubkey', Buffer.alloc(0)]
    ]);
    const ssh = new Map([
        ['IsEncrypted', true], ['IsLocked', true],
        ['EncryptedHost', Buffer.alloc(0)],
        ['EncryptedPort', enc192('22')],
        ['EncryptedUsername', Buffer.alloc(0)],
        ['EncryptedPassword', Buffer.alloc(0)]
    ]);
    const v2ray = new Map([
        ['IsEncrypted', true],
        ['IsInjectModeEnabled', true],
        ['EncryptedConfig', enc192(templateJson)]
    ]);
    return new Map([['InjectConfig', inject], ['SshConfig', ssh], ['V2RayConfig', v2ray]]);
}

function buildGoldenL1(tunnelType = 'VLESS', expiryMs = 0) {
    const app = new Map([
        ['VersionCode', 32],
        ['VersionName', Buffer.from('1.0.26', 'utf8')],
        ['Message', Buffer.alloc(1602, 65)],
        ['ConnectedMessage', Buffer.from('connected', 'utf8')],
        ['Password', Buffer.alloc(96, 7)],
        ['ExpiredAtTimestamp', expiryMs],
        ['HardwareIdList', []],
        ['TunnelType', tunnelType],
        ['IsSshLocked', true]
    ]);
    return new Map([['LockedAppConfig', app]]);
}

function buildGoldenLink(templateJson, { type = 'VLESS', tunnelType = 'VLESS', name = 'Dummy Test', expiryMs = 0 } = {}) {
    const l2 = buildGoldenL2WithTemplate(templateJson);
    const l1 = buildGoldenL1(tunnelType, expiryMs);
    const l2Cipher = tCfbCrypt(tEncode(l2), dt.KEY_192, dt.IV, true);
    l1.set('EncryptedLockedConfig', l2Cipher);
    const l1Cipher = tCfbCrypt(tEncode(l1), dt.KEY_256, dt.IV, true);
    const envObj = {
        type, name,
        vlessTunnelConfig: { tls: true, inject: { enabled: true } },
        encryptedLockedConfig: tB64urlEncode(l1Cipher)
    };
    const link = 'darktunnel://' + tB64urlEncode(Buffer.from(JSON.stringify(envObj), 'utf8'));
    return { link, buf: Buffer.from(link, 'utf8') };
}

// outputC পার্স (JSON এনভেলপ — msgpack নয়)।
function decodeOutputC(outputC) {
    assert.equal(typeof outputC, 'string');
    assert.ok(outputC.startsWith('darktunnel://'), 'outputC darktunnel:// নয়');
    const payload = outputC.slice('darktunnel://'.length).trim();
    assert.ok(/^[A-Za-z0-9_-]+$/.test(payload), 'outputC clean base64url নয়');
    return JSON.parse(tB64urlDecode(payload).toString('utf8'));
}
function hasForbiddenKey(value, depth = 0) {
    if (depth > 8) return false;
    if (Array.isArray(value)) return value.some((el) => hasForbiddenKey(el, depth + 1));
    if (value && typeof value === 'object') {
        for (const k of Object.keys(value)) {
            if (k === 'LockedAppConfig' || k === 'EncryptedLockedConfig' || k === 'encryptedLockedConfig') return true;
            if (hasForbiddenKey(value[k], depth + 1)) return true;
        }
    }
    return false;
}

// ── 1. outputC — ব্লব নেই, লক ম্যাপ নেই, গোল্ডেন কী-সেট ───────────────────
test('V80-C/1: outputC-তে encryptedLockedConfig নেই, LockedAppConfig নেই, কী-সেট গোল্ডেন-হুবহু', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    assert.equal(res.form, 'c', 'ডিফল্ট ফর্ম c নয়');
    assert.equal(typeof res.outputC, 'string');
    const env = decodeOutputC(res.outputC);
    assert.deepEqual(Object.keys(env), ['type', 'name', 'vlessTunnelConfig', 'shadowsocksTunnelConfig']);
    assert.ok(!('encryptedLockedConfig' in env), 'outputC-তে ব্লব রয়ে গেছে');
    assert.equal(hasForbiddenKey(env), false, 'outputC-তে লক-সংকেত কী রয়ে গেছে');
    assert.equal(env.type, 'VLESS');
    assert.equal(env.name, 'Dummy Test');
});

// ── 2. ফ্ল্যাট v2rayConfig বৈধ + ক্রেডেনশিয়াল খালি নয় (ফলব্যাক-সহ) ─────────
test('V80-C/2: ফ্ল্যাট v2rayConfig — টেমপ্লেট মান + ফলব্যাক (SNI/Host=host, grpcServiceName নিয়ম)', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    const env = decodeOutputC(res.outputC);
    const flat = env.vlessTunnelConfig.v2rayConfig;
    assert.equal(flatConfig.isFlatV2RayConfig(flat, 'vless'), true);
    assert.equal(flat.host, 'node.example.invalid');
    assert.equal(flat.port, 443);
    assert.equal(flat.uuid, DUMMY_UUID, 'uuid খালি/বদলে গেছে');
    assert.equal(flat.tls, true);
    assert.equal(flat.serverNameIndication, 'node.example.invalid', 'tlsSettings না থাকলে SNI = host');
    assert.equal(flat.wsPath, '/dummy-ws-path-for-test');
    assert.equal(flat.wsHeaderHost, 'node.example.invalid', 'ws headers না থাকলে Host = host');
    assert.equal(flat.grpcServiceName, 'GunServiceh-for-test', 'WS grpcServiceName = "GunService" + wsPath.slice(-10)');
    assert.deepEqual(env.vlessTunnelConfig.injectConfig, { enabled: true, payload: 'GET / HTTP/1.1' });
    assert.deepEqual(env.shadowsocksTunnelConfig.injectConfig, { mode: 'DNSTT', payloadEnhanced: true });
});

// ── 3. টেমপ্লেট/পেলোড ইনভ্যারিয়েন্স ─────────────────────────────────────────
test('V80-C/3: টেমপ্লেট ইনভ্যারিয়েন্স — ডিকোডেড L2 থেকে আবার বের-করা ফ্ল্যাট = আউটপুটের ফ্ল্যাট', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    assert.deepEqual(res.verifyGatesV3, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    assert.match(res.payloadHash, /^[0-9a-f]{64}$/, 'payloadHash 64-hex নয়');
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true);
    const expected = flatConfig.templateToFlat(dec.l2);
    const env = decodeOutputC(res.outputC);
    assert.deepEqual(env.vlessTunnelConfig, expected.vlessTunnelConfig);
    assert.deepEqual(env.shadowsocksTunnelConfig, expected.shadowsocksTunnelConfig);
    // আউটপুট আবার পাইপলাইনে গেলে লক ০ (already-unlocked পথের আগের ধাপ)।
    const re = dt.decryptDark(Buffer.from(res.outputC, 'utf8'), {});
    assert.equal(re.ok, false, 'outputC decryptDark-এ খোলা উচিত নয় (ব্লব নেই)');
});

// ── 4. গোল্ডেন আকৃতি-প্যারিটি (ফিল্ড-সেট হুবহু) ────────────────────────────
test('V80-C/4: গোল্ডেন আকৃতি-প্যারিটি — ফ্ল্যাট ফিল্ড-সেট + injectConfig কী-সেট হুবহু', () => {
    const { buf } = buildGoldenLink(VLESS_FULL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    const env = decodeOutputC(res.outputC);
    const flat = env.vlessTunnelConfig.v2rayConfig;
    assert.deepEqual(
        Object.keys(flat).sort(),
        ['grpcServiceName', 'host', 'port', 'serverNameIndication', 'tls', 'uuid', 'wsHeaderHost', 'wsPath']
    );
    assert.equal(flat.serverNameIndication, 'sni.example.invalid', 'tlsSettings.serverName ম্যাপ হয়নি');
    assert.equal(flat.wsHeaderHost, 'host.example.invalid', 'wsSettings.headers.Host ম্যাপ হয়নি');
    assert.equal(flat.wsPath, '/ws-full-path-x');
    assert.equal(flat.grpcServiceName, 'GunServiceull-path-x');
    assert.deepEqual(Object.keys(env.vlessTunnelConfig.injectConfig).sort(), ['enabled', 'payload']);
    assert.deepEqual(Object.keys(env.shadowsocksTunnelConfig), ['injectConfig']);
    assert.deepEqual(Object.keys(env.shadowsocksTunnelConfig.injectConfig).sort(), ['mode', 'payloadEnhanced']);
});

// ── 5. নেগেটিভ: ফর্ম (b) আউটপুট v3 গেটে ফেল করে ───────────────────────────
test('V80-C/5: নেগেটিভ — ফর্ম (b) আউটপুট v3 গেট ১-এ ফেল করে (v2 রিগ্রেশন পাস)', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, { formB: true });
    assert.equal(res.ok, true, `formB pipeline failed: ${res.code} ${res.message || ''}`);
    assert.equal(res.form, 'b');
    assert.deepEqual(res.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true }, 'v2 রিগ্রেশন ভাঙা');
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true);
    const stripped = lockAst.stripLocks(dec.l1, dec.l2);
    const v3 = verifier.verifyUnlockV3({
        originalInput: buf,
        detected: { format: 'darktunnel-link' },
        decoded: dec,
        stripped,
        outputC: res.outputB
    });
    assert.equal(v3.ok, false, 'ফর্ম (b) v3 পাস করেছে — গেট ভুল');
    assert.equal(v3.failedGate, 1, `ফর্ম (b) গেট ${v3.failedGate}-এ ফেল করেছে, গেট ১ আশা করা`);
    assert.equal(v3.code, 'ERR_ENVELOPE_PARITY_FAILED');
});

// ── 6. আগেই-আনলক করা ইনপুট → সৎ উত্তর, ফেল-কার্ড নয় ──────────────────────
test('V80-C/6: আগেই-আনলক করা ইনপুট — পাইপলাইন ERR_ALREADY_UNLOCKED, unlockBuffer ALREADY_UNLOCKED', async () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    const again = runUnlockPipeline(Buffer.from(res.outputC, 'utf8'), { fileName: 'UNLOCKED_Dummy Test.dark' }, {});
    assert.equal(again.ok, false);
    assert.equal(again.code, 'ERR_ALREADY_UNLOCKED');
    const ub = await vpnUnlock.unlockBuffer(Buffer.from(res.outputC, 'utf8'), { fileName: 'UNLOCKED_Dummy Test.dark' }, {});
    assert.equal(ub.ok, false);
    assert.equal(ub.code, 'ALREADY_UNLOCKED');
    assert.equal(ub.messageBn, WORDS.W_ALREADY_UNLOCKED);
    assert.ok(!ub.messageBn.includes('এই ফরম্যাট এখনো খোলা যায় না'), 'আগেই-আনলক করায় ভুল ফেল-বার্তা');
});

// ── 7. ডিফল্ট ফর্ম (c); --form b-তে ফর্ম (b) ─────────────────────────────
test('V80-C/7: ডিফল্ট ফর্ম c; opts.formB → ফর্ম b (outputB darktunnel://)', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const def = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(def.ok, true);
    assert.equal(def.form, 'c');
    assert.ok(def.outputC.startsWith('darktunnel://'));
    assert.ok(def.outputB.startsWith('darktunnel://'), 'outputB রিগ্রেশন হিসেবে থাকা উচিত');
    const b = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, { formB: true });
    assert.equal(b.ok, true);
    assert.equal(b.form, 'b');
    assert.ok(b.outputB.startsWith('darktunnel://'));
});

// ── 8. grpcServiceName নিয়ম (তিন শাখা) ────────────────────────────────────
test('V80-C/8: grpcServiceName — WS → "GunService"+slice(-10); gRPC → serviceName', () => {
    const wsMin = runUnlockPipeline(buildGoldenLink(VLESS_MINIMAL_JSON).buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(wsMin.ok, true);
    assert.equal(decodeOutputC(wsMin.outputC).vlessTunnelConfig.v2rayConfig.grpcServiceName, 'GunServiceh-for-test');
    const wsFull = runUnlockPipeline(buildGoldenLink(VLESS_FULL_JSON).buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(wsFull.ok, true);
    assert.equal(decodeOutputC(wsFull.outputC).vlessTunnelConfig.v2rayConfig.grpcServiceName, 'GunServiceull-path-x');
    const grpc = runUnlockPipeline(buildGoldenLink(VLESS_GRPC_JSON).buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(grpc.ok, true);
    assert.equal(decodeOutputC(grpc.outputC).vlessTunnelConfig.v2rayConfig.grpcServiceName, 'DummyGrpcService');
    assert.equal(decodeOutputC(grpc.outputC).vlessTunnelConfig.v2rayConfig.serverNameIndication, 'grpc.example.invalid');
});

// ── 9. trojan + vmess ক্রেডেনশিয়াল ────────────────────────────────────────
test('V80-C/9: trojan → password, vmess → uuid — দুটোই ফ্ল্যাটে + v3 পাস', () => {
    const trojan = runUnlockPipeline(
        buildGoldenLink(TROJAN_JSON, { type: 'TROJAN', tunnelType: 'TROJAN', name: 'Dummy Trojan' }).buf,
        { fileName: 'Dummy Trojan.dark' }, {}
    );
    assert.equal(trojan.ok, true, `trojan pipeline failed: ${trojan.code} ${trojan.message || ''}`);
    const tFlat = decodeOutputC(trojan.outputC).vlessTunnelConfig.v2rayConfig;
    assert.equal(tFlat.password, TROJAN_PASS);
    assert.equal(tFlat.host, 'trojan.example.invalid');
    assert.equal(tFlat.serverNameIndication, 'sni-trojan.example.invalid');
    assert.deepEqual(trojan.verifyGatesV3, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });

    const vmess = runUnlockPipeline(
        buildGoldenLink(VMESS_JSON, { type: 'VMESS', tunnelType: 'VMESS', name: 'Dummy Vmess' }).buf,
        { fileName: 'Dummy Vmess.dark' }, {}
    );
    assert.equal(vmess.ok, true, `vmess pipeline failed: ${vmess.code} ${vmess.message || ''}`);
    const vFlat = decodeOutputC(vmess.outputC).vlessTunnelConfig.v2rayConfig;
    assert.equal(vFlat.uuid, VMESS_UUID);
    assert.equal(vFlat.host, 'vmess.example.invalid');
    assert.deepEqual(vmess.verifyGatesV3, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
});

// ── 10. SS টেমপ্লেট → সৎ অসমর্থিত-প্রোটোকল ব্যর্থতা ────────────────────────
test('V80-C/10: SS টেমপ্লেট → ERR_UNSUPPORTED_PROTOCOL (ভুল ফর্ম নয়, ভুয়া সাফল্য নয়)', () => {
    const { buf } = buildGoldenLink(SS_JSON, { type: 'SHADOWSOCKS', tunnelType: 'SHADOWSOCKS', name: 'Dummy SS' });
    const res = runUnlockPipeline(buf, { fileName: 'Dummy SS.dark' }, {});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'ERR_UNSUPPORTED_PROTOCOL');
    assert.ok(!String(res.message || '').includes('আনলক'), 'ব্যর্থ বার্তায় আনলক-দাবি থাকা উচিত নয়');
});

// ── 11. safety দুই ফর্মই গ্রহণ করে; ক্যাপশন ফর্ম (c)-তে সৎ ─────────────────
test('V80-C/11: safety ফর্ম (c) + ফর্ম (b) দুটোই গ্রহণ করে; ক্যাপশনে "Config Lock" নেই', () => {
    const { buf } = buildGoldenLink(VLESS_MINIMAL_JSON);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true);
    const okC = safety.verifyDecoded({ format: 'darktunnel-envelope', decoded: Buffer.from(res.outputC, 'utf8') });
    assert.equal(okC.ok, true, `safety ফর্ম (c) প্রত্যাখ্যান করেছে: ${okC.code || ''}`);
    const okB = safety.verifyDecoded({ format: 'darktunnel-envelope', decoded: Buffer.from(res.outputB, 'utf8') });
    assert.equal(okB.ok, true, `safety ফর্ম (b) প্রত্যাখ্যান করেছে: ${okB.code || ''}`);
    const bad = safety.verifyDecoded({ format: 'darktunnel-envelope', decoded: Buffer.from('darktunnel://!!!not-base64!!!', 'utf8') });
    assert.equal(bad.ok, false, 'আবর্জনা এনভেলপ safety পাস করেছে');

    const cap = delivery.buildUnlockedCaption({
        outName: 'UNLOCKED_Dummy Test.dark', protocolName: 'Dark Tunnel',
        confidence: 'high', v3: { form: 'c', removedLocks: res.removedLocks }
    }, 'UNLOCKED_Dummy Test.dark');
    assert.equal(cap.split('\n').length, 6, 'ক্যাপশন ৬ লাইন নয়');
    assert.ok(cap.includes('আনলকড এক্সপোর্ট'), 'ক্যাপশনে ফর্ম (c) লেবেল নেই');
    assert.ok(cap.includes('অ্যাপে ইমপোর্ট যাচাই বাকি'), 'ক্যাপশনে সৎ যাচাই-বাকি লেবেল নেই');
    assert.ok(cap.includes('লক কনটেইনার'), 'ক্যাপশনে লক-কনটেইনার লাইন নেই');
    assert.ok(!cap.includes('Config Lock'), 'ক্যাপশনে ভুল "Config Lock" লেবেল এখনো আছে');
    assert.ok(!cap.includes('রি-এনক্রিপ্টেড'), 'ফর্ম (c) ক্যাপশনে ফর্ম (b) লাইন ঢুকেছে');
});
