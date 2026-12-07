'use strict';
/**
 * Maya v6.0 Unit 9 — Dark Tunnel .unlock APK GOLDEN test.
 *
 * অরাকল: আসল DarkTunnel 1.0.26 Build 32 APK থেকে বের-করা স্পেক
 * (docs/DARKTUNNEL-PARITY-SPEC.md) — পাইপলাইনের নিজের কোডেক নয়।
 * গোল্ডেন ভেক্টর বানায় এই ফাইলের ভেতরের স্বাধীন কোডেক:
 *  - tEncode/tDecode — MessagePack স্পেক থেকে নতুন করে লেখা (minimal form);
 *  - tCfbCrypt — AES-ECB দিয়ে হাতে-লেখা CFB128 (পাইপলাইনের aesCfb* নয়);
 *  - tB64url — base64url এনকোড/ডিকোড (Node Buffer base64)।
 * পাইপলাইনকে (a) ইন-টেস্ট-বানানো গোল্ডেন লিংক ডিকোড করতে হবে হুবহু,
 * (b) পাইপলাইনের আউটপুট-B-কে ইন-টেস্ট ডিকোডার দিয়ে ডিকোড করলে
 * হুবহু stripped ম্যাপ পেতে হবে। দুই দিকেই ক্রস-ইমপ্লিমেন্টেশন যাচাই —
 * v3-র circular self-test-এর বদলে এটাই Unit 9-এর গোল্ডেন প্রমাণ।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID, "Dummy Test") —
 * কখনো আসল SGX_-_RYZE.dark নমুনা বা তার ডিক্রিপ্টেড ভ্যালু নয়।
 * কী-লিটারাল এই ফাইলে নেই — চাবি/IV ধরা হয় রেপোর এক্সপোর্ট করা
 * কনস্ট্যান্ট থেকে (dt.KEY_256/KEY_192/IV); শুধু দৈর্ঘ্য + SHA-256
 * ফিঙ্গারপ্রিন্ট পিন করা হয়েছে (APK-তে যাচাইকৃত মানের প্রতিশ্রুতি)।
 * Plain node:test + node:assert/strict।
 *
 * সৎ সীমা: অরাকল APK-থেকে-নেওয়া স্পেক — অ্যাপ নিজে নয়। msgp
 * missing কী সহ্য করে, কিন্তু stripped কনফিগ অ্যাপের UI/connect পথ
 * মেনে নেবে কিনা তা শুধু Prime-এর লাইভ import-ই প্রমাণ করবে।
 */
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { test, after } = require('node:test');

const dt = require('../lib/vpnUnlock/codecs/darkTunnel');
const envelope = require('../lib/vpnUnlock/envelope');
const msgpack = require('../lib/vpnUnlock/msgpack');
const lockAst = require('../lib/vpnUnlock/lockAst');
const { runUnlockPipeline } = require('../lib/vpnUnlock/unlockPipeline');
const vpnUnlock = require('../lib/vpnUnlock');
const { safety } = vpnUnlock;

after(() => {
    vpnUnlock._clearActiveForTests();
    try { vpnUnlock.clearTestDownloader(); } catch {}
});

// ── APK-যাচাইকৃত কনস্ট্যান্ট (ফিঙ্গারপ্রিন্ট — লিটারাল নয়) ────────────────
// libgojni.so-তে বাইট-হুবহু মিলেছে: KEY_256 @ 0x343455, KEY_192 @ 0x336e61,
// IV @ 0x1c64c60 (+0x10 ব্যবধানে আরও ৩ কপি)। Pantegnos dark.go:17-25-ও একই।
const FP_KEY_256 = 'cc0d0fb47cb6ceadc0d6461e78073396b2b8094dc52213f1f06a785698e380b6';
const FP_KEY_192 = 'cfaf2e4c2a03f8b2434f52236bdadc4aa88c7832a7b210648b7f481aa6b4dd7a';
const FP_IV = '0091d5075150dc7d0b1666cb458c4956108d8385f4663e0b3ab98bf70d15d140';
const IV_HEX = '232e39185523184a5723586242200e05';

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
// Go cipher.NewCFBEncrypter / Node aes-*-cfb = CFB128 (full-block feedback)।
// পাইপলাইনের aesCfbEncrypt/Decrypt ব্যবহার করা হয়নি — ওটাই যাচাই হচ্ছে।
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
        // ফিডব্যাক সবসময় সাইফারটেক্সট ব্লক: encrypt-এ সদ্য-বানানো আউটপুট,
        // decrypt-এ ইনপুট চাংক।
        const feedback = encrypt ? out.subarray(off, off + n) : chunk;
        shift = Buffer.concat([shift.subarray(n), feedback]);
    }
    return out;
}

// ── ইন-টেস্ট স্বাধীন MessagePack কোডেক (স্পেক থেকে নতুন করে লেখা) ──────────
// minimal form: fixint/uint/int, fixstr/str8/16/32, bin8/16/32,
// fixarray/array16/32, fixmap/map16/32, nil/bool, float32/64।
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
        if (typeof v === 'bigint') {
            const b = Buffer.alloc(9);
            if (v >= 0n) { b[0] = 0xcf; b.writeBigUInt64BE(v, 1); } else { b[0] = 0xd3; b.writeBigInt64BE(v, 1); }
            push(b); return;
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

function tDecode(buf) {
    if (!Buffer.isBuffer(buf)) throw new TypeError('tDecode expects Buffer');
    let off = 0;
    const need = (n) => { if (off + n > buf.length) throw new Error('tDecode: truncated'); };
    const u8 = () => { need(1); return buf[off++]; };
    const readUint = (n) => {
        need(n);
        let v = 0n;
        for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(buf[off++]);
        return v;
    };
    const toNum = (v) => (v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v);
    const dec = () => {
        const b = u8();
        if (b <= 0x7f) return b; // positive fixint
        if (b >= 0xe0) return b - 0x100; // negative fixint
        if (b >= 0x80 && b <= 0x8f) return readMap(b & 0x0f);
        if (b >= 0x90 && b <= 0x9f) return readArray(b & 0x0f);
        if (b >= 0xa0 && b <= 0xbf) return readStr(b & 0x1f);
        switch (b) {
            case 0xc0: return null;
            case 0xc2: return false;
            case 0xc3: return true;
            case 0xca: need(4); { const v = buf.readFloatBE(off); off += 4; return v; }
            case 0xcb: need(8); { const v = buf.readDoubleBE(off); off += 8; return v; }
            case 0xcc: return Number(readUint(1));
            case 0xcd: return Number(readUint(2));
            case 0xce: return Number(readUint(4));
            case 0xcf: return toNum(readUint(8));
            case 0xd0: need(1); return buf.readInt8(off++);
            case 0xd1: need(2); { const v = buf.readInt16BE(off); off += 2; return v; }
            case 0xd2: need(4); { const v = buf.readInt32BE(off); off += 4; return v; }
            case 0xd3: need(8); { const v = buf.readBigInt64BE(off); off += 8; return toNum(v); }
            case 0xd9: return readStr(Number(readUint(1)));
            case 0xda: return readStr(Number(readUint(2)));
            case 0xdb: return readStr(Number(readUint(4)));
            case 0xc4: return readBin(Number(readUint(1)));
            case 0xc5: return readBin(Number(readUint(2)));
            case 0xc6: return readBin(Number(readUint(4)));
            case 0xdc: return readArray(Number(readUint(2)));
            case 0xdd: return readArray(Number(readUint(4)));
            case 0xde: return readMap(Number(readUint(2)));
            case 0xdf: return readMap(Number(readUint(4)));
            default: throw new Error(`tDecode: unknown marker 0x${b.toString(16)}`);
        }
    };
    const readStr = (n) => { need(n); const s = buf.toString('utf8', off, off + n); off += n; return s; };
    const readBin = (n) => { need(n); const v = Buffer.from(buf.subarray(off, off + n)); off += n; return v; };
    const readArray = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(dec()); return a; };
    const readMap = (n) => {
        const m = new Map();
        for (let i = 0; i < n; i++) { const k = dec(); m.set(k, dec()); }
        return m;
    };
    const value = dec();
    return { value, bytesConsumed: off };
}

// ── অর্ডার-সহ গভীর তুলনা (Map কী-অর্ডার + Buffer) ──────────────────────────
function assertDeepValue(actual, expected, path) {
    if (Buffer.isBuffer(expected)) {
        assert.ok(Buffer.isBuffer(actual), `${path}: expected Buffer`);
        assert.ok(actual.equals(expected), `${path}: Buffer differs`);
        return;
    }
    if (expected instanceof Map) {
        assert.ok(actual instanceof Map, `${path}: expected Map`);
        assert.deepEqual([...actual.keys()], [...expected.keys()], `${path}: Map key order differs`);
        for (const [k, v] of expected) assertDeepValue(actual.get(k), v, `${path}.${k}`);
        return;
    }
    if (Array.isArray(expected)) {
        assert.ok(Array.isArray(actual), `${path}: expected Array`);
        assert.equal(actual.length, expected.length, `${path}: Array length differs`);
        expected.forEach((v, i) => assertDeepValue(actual[i], v, `${path}[${i}]`));
        return;
    }
    assert.deepEqual(actual, expected, path);
}

// ── গোল্ডেন ফিক্সচার (dummy — আসল নমুনার গঠন, ভুয়া ভ্যালু) ────────────────
// L1 রুট [LockedAppConfig, EncryptedLockedConfig] (0x82); L2 রুট
// [InjectConfig, SshConfig, V2RayConfig] (0x83); LockedAppConfig ক্যাননিকাল
// অর্ডার VersionCode, VersionName, Message, ConnectedMessage, Password,
// ExpiredAtTimestamp, HardwareIdList, TunnelType, IsSshLocked।
const DUMMY_UUID = '11111111-2222-3333-4444-555555555555';
const V2RAY_TEMPLATE = {
    inbounds: [
        { listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true } },
        { listen: '$HTTP_LISTEN_HOST', port: '$HTTP_LISTEN_PORT', protocol: 'http', settings: {} }
    ],
    log: { loglevel: 'warning' },
    outbounds: [{
        mux: { concurrency: 8, enabled: '$MUX_ENABLED' }, protocol: 'vless',
        settings: { vnext: [{ address: 'node.example.invalid', port: 443, users: [{ encryption: 'none', id: DUMMY_UUID }] }] },
        streamSettings: { network: 'ws', security: 'tls', wsSettings: { path: '/dummy-ws-path-for-test' } }
    }]
};
const V2RAY_JSON = JSON.stringify(V2RAY_TEMPLATE);

function buildGoldenL2() {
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
        ['IsInjectModeEnabled', true], // লক নয় (ফরেনসিক) — strip-এর পরেও true থাকবে
        ['EncryptedConfig', enc192(V2RAY_JSON)]
    ]);
    return new Map([['InjectConfig', inject], ['SshConfig', ssh], ['V2RayConfig', v2ray]]);
}

function buildGoldenL1(expiryMs = 0) {
    const app = new Map([
        ['VersionCode', 32], // Go E-তে 32L + aapt2 versionCode 32
        ['VersionName', Buffer.from('1.0.26', 'utf8')],
        ['Message', Buffer.alloc(1602, 65)], // আসল নমুনার আকার, ভুয়া ভ্যালু
        ['ConnectedMessage', Buffer.from('connected', 'utf8')],
        ['Password', Buffer.alloc(96, 7)],
        ['ExpiredAtTimestamp', expiryMs],
        ['HardwareIdList', []],
        ['TunnelType', 'VLESS'],
        ['IsSshLocked', true]
    ]);
    return new Map([['LockedAppConfig', app]]);
}

function buildGoldenLink(expiryMs = 0) {
    const l2 = buildGoldenL2();
    const l1 = buildGoldenL1(expiryMs);
    const l2Plain = tEncode(l2);
    const l2Cipher = tCfbCrypt(l2Plain, dt.KEY_192, dt.IV, true);
    l1.set('EncryptedLockedConfig', l2Cipher);
    const l1Plain = tEncode(l1);
    const l1Cipher = tCfbCrypt(l1Plain, dt.KEY_256, dt.IV, true);
    const envObj = {
        type: 'VLESS', name: 'Dummy Test',
        vlessTunnelConfig: { tls: true, inject: { enabled: true } },
        encryptedLockedConfig: tB64urlEncode(l1Cipher)
    };
    const link = 'darktunnel://' + tB64urlEncode(Buffer.from(JSON.stringify(envObj), 'utf8'));
    return { link, buf: Buffer.from(link, 'utf8'), l1, l2, l1Plain, l2Plain, envObj };
}

// আউটপুট-B-কে ইন-টেস্ট ডিকোডার দিয়ে খোলো: envelope → L1 → L2।
function decodeOutputBWithTestCodec(outputB) {
    const parsed = envelope.parseDarkTunnelEnvelope(outputB);
    const l1Plain = tCfbCrypt(parsed.ciphertext, dt.KEY_256, dt.IV, false);
    const l1d = tDecode(l1Plain);
    assert.equal(l1d.bytesConsumed, l1Plain.length, 'outputB L1 trailing garbage');
    const l1 = l1d.value;
    const l2Cipher = l1.get('EncryptedLockedConfig');
    assert.ok(Buffer.isBuffer(l2Cipher), 'outputB L2 not bin');
    const l2Plain = tCfbCrypt(l2Cipher, dt.KEY_192, dt.IV, false);
    const l2d = tDecode(l2Plain);
    assert.equal(l2d.bytesConsumed, l2Plain.length, 'outputB L2 trailing garbage');
    return { envelope: parsed.envelope, l1, l2: l2d.value };
}

// ── 1. কনস্ট্যান্ট পিন (APK-যাচাইকৃত) ───────────────────────────────────────
test('U9/1: চাবি/IV — দৈর্ঘ্য + SHA-256 ফিঙ্গারপ্রিন্ট APK-যাচাইকৃত মানের সাথে মেলে', () => {
    assert.equal(dt.KEY_256.length, 32);
    assert.equal(dt.KEY_192.length, 24);
    assert.equal(dt.IV.length, 16);
    const sha = (b) => nodeCrypto.createHash('sha256').update(b).digest('hex');
    assert.equal(sha(dt.KEY_256), FP_KEY_256);
    assert.equal(sha(dt.KEY_192), FP_KEY_192);
    assert.equal(sha(dt.IV), FP_IV);
    assert.equal(dt.IV.toString('hex'), IV_HEX);
    assert.equal(dt.DT_CONSTANTS.key256Len, 32);
    assert.equal(dt.DT_CONSTANTS.key192Len, 24);
    assert.equal(dt.DT_CONSTANTS.ivLen, 16);
    assert.equal(dt.DT_CONSTANTS.version, '1.0.26');
});

// ── 2. ইন-টেস্ট কোডেক নিজে + আমাদের এনকোডারের বাইট-প্যারিটি ───────────────
test('U9/2: ইন-টেস্ট কোডেক রাউন্ড-ট্রিপ + L1 0x82 / L2 0x83 + আমাদের msgpack বাইট-হুবহু', () => {
    const { l1, l2, l1Plain, l2Plain } = buildGoldenLink(0);
    // ইন-টেস্ট রাউন্ড-ট্রিপ (অর্ডার সহ)।
    const r1 = tDecode(l1Plain);
    assert.equal(r1.bytesConsumed, l1Plain.length, 'L1 trailing garbage');
    assertDeepValue(r1.value, l1, 'L1');
    const r2 = tDecode(l2Plain);
    assert.equal(r2.bytesConsumed, l2Plain.length, 'L2 trailing garbage');
    assertDeepValue(r2.value, l2, 'L2');
    // আসল নমুনার first byte: L1 0x82 (fixmap 2), L2 0x83 (fixmap 3)।
    assert.equal(l1Plain[0], 0x82, 'L1 first byte 0x82 নয়');
    assert.equal(l2Plain[0], 0x83, 'L2 first byte 0x83 নয়');
    // আমাদের msgpack এনকোডার ইন-টেস্ট এনকোডারের সাথে বাইট-হুবহু
    // (দুটোই minimal form — Go msgp-র ফ্রেমিংয়ের সাথে মেলে)।
    assert.ok(msgpack.encode(l1).equals(l1Plain), 'আমাদের L1 এনকোড ইন-টেস্টের সাথে মেলেনি');
    assert.ok(msgpack.encode(l2).equals(l2Plain), 'আমাদের L2 এনকোড ইন-টেস্টের সাথে মেলেনি');
    // আমাদের ডিকোডারও ইন-টেস্ট-বানানো ব্লব হুবহু পড়ে।
    assertDeepValue(msgpack.decode(l1Plain).value, l1, 'repo-decode L1');
    assertDeepValue(msgpack.decode(l2Plain).value, l2, 'repo-decode L2');
});

// ── 3. ক্রস-ডিকোড: ইন-টেস্ট গোল্ডেন → পাইপলাইন ────────────────────────────
test('U9/3: পাইপলাইন ইন-টেস্ট গোল্ডেন লিংক হুবহু ডিকোড করে (কী-অর্ডার + নেস্টেড ডিক্রিপ্ট)', () => {
    const { buf, l1, l2 } = buildGoldenLink(0);
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true, `decryptDark failed: ${dec.code} ${dec.message || ''}`);
    assert.equal(dec.version, '1.0.26');
    assert.equal(dec.expiry, null, 'Epoch-0 expiry null নয়');
    assert.equal(dec.l1Bytes.consumed, dec.l1Bytes.total, 'L1 trailing garbage');
    assert.equal(dec.l2Bytes.consumed, dec.l2Bytes.total, 'L2 trailing garbage');
    // L1 রুট অর্ডার + LockedAppConfig ক্যাননিকাল অর্ডার।
    assert.deepEqual([...dec.l1.keys()], ['LockedAppConfig', 'EncryptedLockedConfig']);
    const app = dec.l1.get('LockedAppConfig');
    assert.deepEqual([...app.keys()], ['VersionCode', 'VersionName', 'Message', 'ConnectedMessage', 'Password', 'ExpiredAtTimestamp', 'HardwareIdList', 'TunnelType', 'IsSshLocked']);
    assert.equal(app.get('VersionCode'), 32);
    assert.ok(app.get('VersionName').equals(Buffer.from('1.0.26', 'utf8')));
    assert.equal(app.get('ExpiredAtTimestamp'), 0);
    assert.deepEqual(app.get('HardwareIdList'), []);
    assert.equal(app.get('TunnelType'), 'VLESS');
    assert.equal(app.get('IsSshLocked'), true);
    // L2 রুট অর্ডার + নেস্টেড Encrypted* ডিক্রিপ্ট (cleanEncrypted)।
    assert.deepEqual([...dec.l2.keys()], ['InjectConfig', 'SshConfig', 'V2RayConfig']);
    const v2ray = dec.l2.get('V2RayConfig');
    assert.equal(v2ray.get('EncryptedConfig').toString('utf8'), V2RAY_JSON, 'V2Ray $VAR টেমপ্লেট বদলে গেছে');
    for (const v of ['$SOCKS5_LISTEN_HOST', '$SOCKS5_LISTEN_PORT', '$HTTP_LISTEN_HOST', '$HTTP_LISTEN_PORT', '$MUX_ENABLED']) {
        assert.ok(V2RAY_JSON.includes(v), `$VAR ${v} টেমপ্লেটে নেই`);
    }
    assert.equal(dec.l2.get('InjectConfig').get('EncryptedPayload').toString('utf8'), 'GET / HTTP/1.1');
    assert.equal(dec.l2.get('SshConfig').get('EncryptedPort').toString('utf8'), '22');
    // beforeLocks-এ ৯ লক (V5 §5-র হিসাব): ৪ L1 ফিল্ড + IsSshLocked + L2 ফ্ল্যাগ।
    assert.equal(dec.beforeLocks.length, 9, `beforeLocks 9 নয়: ${dec.beforeLocks.length}`);
    void l1; void l2;
});

// ── 4. ক্রস-এনকোড: পাইপলাইন আউটপুট-B → ইন-টেস্ট ডিকোডার ───────────────────
test('U9/4: পাইপলাইনের আউটপুট-B ইন-টেস্ট ডিকোডারে হুবহু stripped ম্যাপ দেয়', () => {
    const { buf } = buildGoldenLink(0);
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    assert.deepEqual(res.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    assert.equal(res.expiry, null, 'Epoch-0 আউটপুটে expiry থাকা উচিত নয়');
    assert.equal(res.version, '1.0.26');
    assert.equal(res.beforeLocks.length, 9, `beforeLocks 9 নয়: ${res.beforeLocks.length}`);
    assert.equal(res.removedLocks.length, 9, `removedLocks 9 নয়: ${res.removedLocks.length}`);
    const { envelope: outEnv, l1, l2 } = decodeOutputBWithTestCodec(res.outputB);
    // এনভেলপ: একই ৪ কী, একই type/name/vlessTunnelConfig।
    assert.deepEqual(Object.keys(outEnv), ['type', 'name', 'vlessTunnelConfig', 'encryptedLockedConfig']);
    assert.equal(outEnv.type, 'VLESS');
    assert.equal(outEnv.name, 'Dummy Test');
    assert.deepEqual(outEnv.vlessTunnelConfig, { tls: true, inject: { enabled: true } });
    // L1: ক্যাননিকাল অর্ডার, লক-ফিল্ড ৪টি নেই, IsSshLocked=false।
    assert.deepEqual([...l1.keys()], ['LockedAppConfig', 'EncryptedLockedConfig']);
    const app = l1.get('LockedAppConfig');
    assert.deepEqual([...app.keys()], ['VersionCode', 'VersionName', 'ConnectedMessage', 'TunnelType', 'IsSshLocked']);
    assert.equal(app.get('VersionCode'), 32);
    assert.ok(app.get('VersionName').equals(Buffer.from('1.0.26', 'utf8')));
    assert.equal(app.get('IsSshLocked'), false);
    // L2: ফ্ল্যাগ false, IsInjectModeEnabled অক্ষত, $VAR bare, nested মান অক্ষত।
    assert.deepEqual([...l2.keys()], ['InjectConfig', 'SshConfig', 'V2RayConfig']);
    const inject = l2.get('InjectConfig');
    assert.equal(inject.get('IsEncrypted'), false);
    assert.equal(l2.get('SshConfig').get('IsEncrypted'), false);
    assert.equal(l2.get('SshConfig').get('IsLocked'), false);
    assert.equal(l2.get('V2RayConfig').get('IsEncrypted'), false);
    assert.equal(l2.get('V2RayConfig').get('IsInjectModeEnabled'), true, 'IsInjectModeEnabled লক নয় — বদলানো যাবে না');
    const encCfg = l2.get('V2RayConfig').get('EncryptedConfig');
    assert.ok(Buffer.isBuffer(encCfg), 'EncryptedConfig bin নয়');
    assert.equal(tCfbCrypt(encCfg, dt.KEY_192, dt.IV, false).toString('utf8'), V2RAY_JSON, 'আউটপুটে V2Ray $VAR টেমপ্লেট বদলে গেছে');
    assert.equal(tCfbCrypt(inject.get('EncryptedPayload'), dt.KEY_192, dt.IV, false).toString('utf8'), 'GET / HTTP/1.1');
    // আউটপুট আবার পাইপলাইনে গেলে লক ০ (already-unlocked পথ)।
    const re = dt.decryptDark(res.outputB, {});
    assert.equal(re.ok, true);
    assert.equal(lockAst.inventoryLocks(re.l1, re.l2).length, 0, 'আউটপুটে লক রয়ে গেছে');
});

// ── 5. এনভেলপ: কী-অর্ডার + first-line গেট + অচেনা প্রিফিক্স প্রত্যাখ্যান ────
test('U9/5: এনভেলপ — ৪ কী অর্ডার, first-line নিয়ম, অচেনা প্রথম লাইন প্রত্যাখ্যাত', () => {
    const { link, buf } = buildGoldenLink(0);
    const parsed = envelope.parseDarkTunnelEnvelope(buf);
    assert.deepEqual(Object.keys(parsed.envelope), ['type', 'name', 'vlessTunnelConfig', 'encryptedLockedConfig']);
    assert.ok(parsed.ciphertext.length > 0);
    // অ্যাপের readLine(): বৈধ লাইন ১ + আবর্জনা লাইন ২ → ইমপোর্ট হয়।
    const multiLine = Buffer.from(`${link}\nGARBAGE SECOND LINE\n`, 'utf8');
    const parsedMulti = envelope.parseDarkTunnelEnvelope(multiLine);
    assert.equal(parsedMulti.envelope.name, 'Dummy Test');
    const decMulti = dt.decryptDark(multiLine, {});
    assert.equal(decMulti.ok, true, 'প্রথম লাইন বৈধ হলেও মাল্টি-লাইন ফেল করেছে');
    const resMulti = runUnlockPipeline(multiLine, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(resMulti.ok, true, 'মাল্টি-লাইন পাইপলাইন ফেল করেছে');
    // CRLF ফাইলও একইভাবে চলে।
    const crlf = Buffer.from(`${link}\r\nGARBAGE\r\n`, 'utf8');
    assert.equal(dt.decryptDark(crlf, {}).ok, true, 'CRLF ফাইল ফেল করেছে');
    assert.equal(dt.isDarkTunnelEnvelopeText(`${link}\nGARBAGE`), true);
    // আবর্জনা প্রথম লাইন → অ্যাপের "unknown config file"-এর মতো প্রত্যাখ্যান।
    const badFirst = Buffer.from(`GARBAGE FIRST LINE\n${link}\n`, 'utf8');
    assert.throws(() => envelope.parseDarkTunnelEnvelope(badFirst), (e) => e && e.code === 'ERR_SCHEMA_UNRECOGNIZED');
    assert.equal(dt.isDarkTunnelEnvelopeText('GARBAGE FIRST LINE'), false);
    const resBad = runUnlockPipeline(badFirst, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(resBad.ok, false, 'আবর্জনা প্রথম লাইন পাইপলাইন গ্রহণ করেছে');
    assert.equal(resBad.code, 'ERR_SCHEMA_UNRECOGNIZED');
    // শুধু আবর্জনা (কোনো প্রিফিক্স নেই) → প্রত্যাখ্যান।
    const garbage = runUnlockPipeline(Buffer.from('hello world, not a config', 'utf8'), { fileName: 'x.dark' }, {});
    assert.equal(garbage.ok, false);
    assert.equal(garbage.code, 'ERR_SCHEMA_UNRECOGNIZED');
});

// ── 6. মেয়াদ: অ্যাপের নিয়ম (ms) + Epoch-0 ──────────────────────────────────
test('U9/6: isExpiredByAppRule — ms নিয়ম, 0 → নয়, সেকেন্ড-মান → expired', () => {
    const now = Date.now();
    // 0/null/undefined/ঋণাত্মক/NaN → NOT expired (অ্যাপ: value <= 0 → false)।
    for (const v of [0, null, undefined, -5, NaN]) {
        assert.equal(safety.isExpiredByAppRule(v), false, `isExpiredByAppRule(${v}) false নয়`);
        assert.equal(safety.formatExpiry(v).expired, false, `formatExpiry(${v}).expired false নয়`);
        assert.equal(safety.formatExpiry(v).text, 'মেয়াদ: নেই (Unlimited)', `formatExpiry(${v}) Unlimited নয়`);
        assert.equal(safety.formatExpiry(v).timeMs, null);
    }
    // সেকেন্ড-মান (1796200000) অ্যাপের চোখে ~1970 ms → expired।
    assert.equal(safety.isExpiredByAppRule(1796200000), true, 'সেকেন্ড-মান অ্যাপ-নিয়মে expired নয়');
    // আসল অতীত ms → expired; ভবিষ্যৎ ms → নয়।
    assert.equal(safety.isExpiredByAppRule(now - 3600 * 1000), true);
    assert.equal(safety.isExpiredByAppRule(now + 3600 * 1000), false);
    // Epoch-0 ফিক্সচার: পাইপলাইনে expiry null; ভবিষ্যৎ-ms ফিক্সচারে expiry থাকে।
    const epoch0 = buildGoldenLink(0);
    assert.equal(dt.decryptDark(epoch0.buf, {}).expiry, null);
    assert.equal(runUnlockPipeline(epoch0.buf, { fileName: 'Dummy Test.dark' }, {}).expiry, null);
    const futureMs = now + 365 * 24 * 3600 * 1000;
    const future = buildGoldenLink(futureMs);
    const decFuture = dt.decryptDark(future.buf, {});
    assert.equal(decFuture.ok, true);
    assert.equal(decFuture.expiry.timeMs, futureMs);
    assert.equal(safety.isExpiredByAppRule(decFuture.expiry.timeMs), false);
    assert.equal(safety.formatExpiry(futureMs).expired, false);
    assert.notEqual(safety.formatExpiry(futureMs).date, null, 'ভবিষ্যৎ মেয়াদের তারিখ null');
    const resFuture = runUnlockPipeline(future.buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(resFuture.ok, true);
    assert.equal(resFuture.expiry.timeMs, futureMs);
});
