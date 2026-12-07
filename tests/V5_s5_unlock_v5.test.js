'use strict';
/**
 * Maya §5 UNLOCK FINAL v5.0 (Prime-র নির্দেশ 2026-12-02)।
 *
 * প্রমাণ: (i) এনভেলপ-প্যারিটি — আউটপুট-B-র বাইরের আকৃতি ইনপুট
 * এনভেলপের সাথে মেলে (SELF-CONSISTENCY — গোল্ডেন প্যারিটি নয়; ডামি
 * unlocked জোড়া আসেনি বলে গোল্ডেন রেফারেন্স নেই; টাইপ/নাম বদলালে
 * গেট ১ ERR_ENVELOPE_PARITY_FAILED); (ii) সাইজ ও লেয়ার ইনটেগ্রিটি —
 * 6.1 KB-শ্রেণির ইনপুট (ডাবল-লেয়ার + base64/বাইনারি ফ্রেমিং অক্ষত),
 * আউটপুট ইনপুট-থেকে-বের-করা সাইজ-ব্যান্ডের ভেতরে; (iii) Epoch-0
 * রিগ্রেশন — expiry 0/null/undefined কোনো সাইটেই 1970-01-01 বা
 * মেয়াদোত্তীর্ণ ওয়ার্নিং দেয় না; (iv) ডক-রিডার এক্সক্লুশন — খালি
 * .dark ফরওয়ার্ডে "সরাসরি পড়া যায় না" নয়, ক্যাপশনে .unlock দিলে
 * আনলক-পথে যায়; (v) নেগেটিভ/DoS — >512KB, করাপ্ট বাইনারি,
 * ট্রাঙ্কেটেড MessagePack, ডিপ-নেস্টিং, .npvt/.dark-এ কখনো
 * ERR_PASSWORD_REQUIRED নয়।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID, "Dummy Test") —
 * কখনো আসল স্যাম্পল নয়। ডিক্রিপ্টেড ভ্যালু (IP/UUID/পাসওয়ার্ড)
 * কোনো টেস্টে লগ/ফাইলে যায় না — শুধু দৈর্ঘ্য/উপস্থিতি যাচাই।
 * Plain node:test + node:assert/strict।
 *
 * সৎ সীমা: (a) chatbot.js-এর `vpn-config` শাখা (document branch,
 * 2028-2032 অঞ্চল) এই ফাইলে এক্সিকিউট হয় না — extractPayloadFromMessage
 * মডিউল-লোকাল (export নয়) আর মিডিয়া-ডাউনলোডারে টেস্ট-সিম নেই; ওই
 * শাখাটি কোড-পড়ে যাচাইকৃত, আর এখানে তার চুক্তি (intentRouter-এর
 * {ok:false, kind:'vpn-config', silent:true} ফেরত) টেস্ট করা হয়েছে।
 * (b) main.js-এর ক্যাপশন→.unlock ডিসপ্যাচ (main.js:2728-2730,
 * :3730, :4232-4240) এক্সিকিউট হয় না — main.js require করলে বট
 * বুট হয়; এখানে হ্যান্ডলার-দিক (unlock.js + extractInput own-document)
 * ক্যাপশন-সহ মেসেজ দিয়ে লক করা হয়েছে।
 */
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { test, after } = require('node:test');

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
const { safety } = vpnUnlock;
const intentRouterMod = require('../lib/intentRouter');
const unlockCommand = require('../commands/unlock');
const cfginfoCommand = require('../commands/cfginfo');
const cfghealthCommand = require('../commands/cfghealth');
const vconvertCommand = require('../commands/vconvert');

const enc192 = (buf) => cryptoMod.aesCfbEncrypt(buf, dt.KEY_192, dt.IV);
const CHAT = '8801869332798@s.whatsapp.net';

after(() => {
    vpnUnlock._clearActiveForTests();
    try { vpnUnlock.clearTestDownloader(); } catch {}
});

// ── Dummy ফিক্সচার — আসল ফাইলের গঠন, ভুয়া ভ্যালু ─────────────────────────
// 6.1 KB-শ্রেণি: Message 1602 B (আসল নমুনার আকার) + Password 96 B +
// দুই-outbound V2Ray JSON — ইনপুট ~6187 B (আসল 6053 B-র শ্রেণি)।

function buildV2RayJson() {
    const vnext = (addr) => ({
        address: addr, port: 443,
        users: [{ encryption: 'none', id: '11111111-2222-3333-4444-555555555555', flow: '', level: 8, security: 'auto' }]
    });
    return {
        inbounds: [
            { listen: '$SOCKS5_LISTEN_HOST', port: '$SOCKS5_LISTEN_PORT', protocol: 'socks', settings: { auth: 'noauth', udp: true, userLevel: 8 } },
            { listen: '$HTTP_LISTEN_HOST', port: '$HTTP_LISTEN_PORT', protocol: 'http', settings: { userLevel: 8 } }
        ],
        log: { loglevel: 'warning' },
        outbounds: [
            {
                mux: { concurrency: 8, enabled: '$MUX_ENABLED' }, protocol: 'vless',
                settings: { vnext: [vnext('node.example.invalid')] },
                streamSettings: {
                    network: 'ws', security: 'tls',
                    tlsSettings: { allowInsecure: false, serverName: 'node.example.invalid' },
                    wsSettings: { headers: { Host: 'node.example.invalid' }, path: '/dummy-ws-path-for-test' }
                }
            },
            { protocol: 'freedom', settings: {}, tag: 'direct-outbound-node2-example-invalid' }
        ],
        policy: {
            levels: { 8: { connIdle: 300, downlinkOnly: 1, handshake: 4, uplinkOnly: 1 } },
            system: { statsOutboundUplink: true, statsOutboundDownlink: true }
        },
        stats: {}
    };
}

function buildDummyL2() {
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
    const ssh = new Map([
        ['IsEncrypted', true], ['IsLocked', true],
        ['EncryptedHost', Buffer.alloc(0)],
        ['EncryptedPort', enc192(Buffer.from('22'))],
        ['EncryptedUsername', Buffer.alloc(0)],
        ['EncryptedPassword', Buffer.alloc(0)]
    ]);
    const v2rayCfg = new Map([
        ['IsEncrypted', true], ['IsInjectModeEnabled', true],
        ['EncryptedConfig', enc192(Buffer.from(JSON.stringify(buildV2RayJson())))]
    ]);
    return new Map([['InjectConfig', inject], ['SshConfig', ssh], ['V2RayConfig', v2rayCfg]]);
}

function buildDummyL1(expiryMs = 1893456000000) {
    const app = new Map([
        ['VersionCode', 26],
        ['VersionName', Buffer.from('1.0.26')],
        ['Message', Buffer.alloc(1602, 65)],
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
    const l2 = buildDummyL2();
    const l1 = buildDummyL1(opts.expiryMs !== undefined ? opts.expiryMs : 1893456000000);
    const { ciphertextB64 } = dt.encryptDark(l1, l2);
    const link = envelope.buildDarkTunnelEnvelope({
        type: 'VLESS', name: 'Dummy Test',
        vlessTunnelConfig: { tls: true, inject: { enabled: true } },
        ciphertextB64
    });
    return { link, buf: Buffer.from(link, 'utf8'), l1, l2 };
}

function makeFakeSock() {
    const sent = [];
    let idSeq = 0;
    return {
        user: { id: CHAT },
        sent,
        async sendMessage(chatId, content, opts) {
            const rec = { chatId, content, opts: opts || {}, id: `msg${++idSeq}` };
            sent.push(rec);
            return { key: { id: rec.id, remoteJid: chatId } };
        }
    };
}

function makeDocMessage({ fileName, caption }) {
    return {
        key: { remoteJid: CHAT, fromMe: true, id: 'in-doc-1' },
        message: { documentMessage: { fileName, caption: caption || '' } }
    };
}

// ── (i) এনভেলপ-প্যারিটি (সেলফ-কনসিসটেন্সি — গোল্ডেন নয়) ─────────────────

test('V5/i: এনভেলপ-প্যারিটি — আউটপুট-B ইনপুট এনভেলপের আকৃতি মেলে; নতুন কোড আছে', () => {
    assert.equal(typeof errors.envelopeParityFailed, 'function', 'ERR_ENVELOPE_PARITY_FAILED ফ্যাক্টরি নেই');
    assert.equal(errors.envelopeParityFailed().code, 'ERR_ENVELOPE_PARITY_FAILED');
    const { buf } = buildDummyDarkLink();
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code} ${res.message || ''}`);
    assert.deepEqual(res.verifyGates, { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    // ইনপুট বনাম আউটপুট এনভেলপ — কী-সেট, type/name, vlessTunnelConfig।
    const inEnv = envelope.parseDarkTunnelEnvelope(buf).envelope;
    const outEnv = envelope.parseDarkTunnelEnvelope(res.outputB).envelope;
    assert.deepEqual(Object.keys(outEnv).sort(), Object.keys(inEnv).sort(), 'এনভেলপ কী-সেট মেলেনি');
    assert.equal(outEnv.type, inEnv.type);
    assert.equal(outEnv.name, inEnv.name);
    assert.deepEqual(outEnv.vlessTunnelConfig, inEnv.vlessTunnelConfig);
    // base64url ফ্রেমিং: প্যাডিং নেই, IV 16 বাইট।
    assert.ok(!res.outputB.includes('='), 'আউটপুট এনভেলপে base64 প্যাডিং আছে');
    assert.equal(dt.IV.length, 16, 'IV 16 বাইট নয়');
    // type বদলালে গেট ১ ERR_ENVELOPE_PARITY_FAILED।
    const inCipher = envelope.parseDarkTunnelEnvelope(buf).ciphertext;
    void inCipher;
    const tamperedLink = envelope.buildDarkTunnelEnvelope({
        type: 'TROJAN', name: inEnv.name,
        vlessTunnelConfig: inEnv.vlessTunnelConfig,
        ciphertextB64: envelope.parseDarkTunnelEnvelope(res.outputB).envelope.encryptedLockedConfig
    });
    const decoded = dt.decryptDark(buf, {});
    const stripped = lockAst.stripLocks(decoded.l1, decoded.l2);
    const bad = verifier.verifyUnlock({
        codecId: 'darktunnel', originalInput: buf,
        detected: { format: 'darktunnel-link' }, decoded, stripped,
        outputA: res.outputA, outputB: tamperedLink, opts: {}
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.failedGate, 1);
    assert.equal(bad.code, 'ERR_ENVELOPE_PARITY_FAILED');
});

// ── (ii) সাইজ ও লেয়ার ইনটেগ্রিটি (6.1 KB-শ্রেণি) ─────────────────────────

test('V5/ii: সাইজ ও লেয়ার — 6.1 KB-শ্রেণির ইনপুট, ডাবল-লেয়ার অক্ষত, আউটপুট ব্যান্ডে', () => {
    const { buf } = buildDummyDarkLink();
    assert.ok(buf.length >= 5500 && buf.length <= 6500, `ইনপুট 6.1 KB-শ্রেণি নয়: ${buf.length} B`);
    assert.ok(buf.toString('utf8').startsWith('darktunnel://'), 'ইনপুট এনভেলপ নয়');
    const inEnv = envelope.parseDarkTunnelEnvelope(buf).envelope;
    assert.deepEqual(Object.keys(inEnv).sort(), ['encryptedLockedConfig', 'name', 'type', 'vlessTunnelConfig']);
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true);
    // স্ট্রিক্ট MessagePack: দুই স্তরেই নিখুঁত বাইট-খরচ।
    assert.equal(dec.l1Bytes.consumed, dec.l1Bytes.total, 'L1-তে trailing garbage');
    assert.equal(dec.l2Bytes.consumed, dec.l2Bytes.total, 'L2-তে trailing garbage');
    assert.equal(dec.l1.size, 2, 'L1 ২-কী ম্যাপ নয় (লেয়ার ১)');
    assert.equal(dec.l2.size, 3, 'L2 ৩-কনফিগ ম্যাপ নয় (লেয়ার ২)');
    const res = runUnlockPipeline(buf, { fileName: 'Dummy Test.dark' }, {});
    assert.equal(res.ok, true, `pipeline failed: ${res.code}`);
    const outLen = res.outputB.length;
    assert.ok(outLen < buf.length, `আউটপুট ইনপুটের চেয়ে ছোট নয়: ${outLen} vs ${buf.length}`);
    // আউটপুট ইনপুট-থেকে-বের-করা ব্যান্ডের ভেতরে (গেট ৬-র হিসাব)।
    const band = verifier.sizeBandFor(buf.length, 1720);
    assert.ok(outLen >= band.min && outLen <= band.max, `আউটপুট ব্যান্ডের বাইরে: ${outLen} not in [${band.min}, ${band.max}]`);
    // আউটপুটের সাইফার ইনপুটের সাইফারের চেয়ে ছোট (লক মোছা হয়েছে)।
    const inCipherLen = envelope.parseDarkTunnelEnvelope(buf).ciphertext.length;
    const outCipherLen = envelope.parseDarkTunnelEnvelope(res.outputB).ciphertext.length;
    assert.ok(outCipherLen > 0 && outCipherLen < inCipherLen, 'আউটপুট সাইফার ছোট হয়নি');
    // আউটপুট আবার ডিকোড হয় — L1 ২ কী, L2 ৩ কনফিগ, লক ০।
    const re = dt.decryptDark(res.outputB, {});
    assert.equal(re.ok, true);
    assert.equal(re.l1.size, 2);
    assert.equal(re.l2.size, 3);
    assert.equal(lockAst.inventoryLocks(re.l1, re.l2).length, 0);
});

// ── (iii) Epoch-0 রিগ্রেশন ────────────────────────────────────────────────

test('V5/iii-a: formatExpiry — 0/null/undefined/ঋণাত্মক → Unlimited, কখনো 1970 নয়', () => {
    for (const bad of [0, null, undefined, -5, NaN, '']) {
        const f = safety.formatExpiry(bad);
        assert.equal(f.expired, false, `${String(bad)}-এ expired true`);
        assert.equal(f.timeMs, null, `${String(bad)}-এ timeMs null নয়`);
        assert.equal(f.date, null, `${String(bad)}-এ date null নয়`);
        assert.ok(f.text.includes('Unlimited'), `${String(bad)}-এ Unlimited টেক্সট নেই`);
        assert.ok(!f.text.includes('1970'), `${String(bad)}-এ 1970 এসেছে`);
    }
    const past = safety.formatExpiry(1000000000000);
    assert.equal(past.expired, true);
    assert.equal(past.date, '2001-09-09');
    const future = safety.formatExpiry(1893456000000);
    assert.equal(future.expired, false);
    assert.equal(future.timeMs, 1893456000000);
    assert.ok(future.date && !future.date.includes('1970'));
});

test('V5/iii-b: validateConfig — expiryTime 0 → expiry null, কোনো expired-ওয়ার্নিং নয়', () => {
    const zero = safety.validateConfig({ protocol: 'npv', payload: 'x', expiryTime: 0 }, 'json');
    assert.equal(zero.expiry, null, 'expiryTime 0-এ expiry null নয়');
    assert.ok(!zero.warnings.some((w) => w.startsWith('expired')), 'expiry 0-এ expired-ওয়ার্নিং এসেছে');
    const missing = safety.validateConfig({ protocol: 'npv', payload: 'x' }, 'json');
    assert.equal(missing.expiry, null);
    const past = safety.validateConfig({ protocol: 'npv', payload: 'x', expiryTime: 1000000000000 }, 'json');
    assert.ok(past.expiry && past.expiry.expired);
    assert.equal(past.expiry.date, '2001-09-09');
});

test('V5/iii-c: codec + unlockBuffer — ExpiredAtTimestamp 0 → expiry null, done.expiry null', async () => {
    const { buf } = buildDummyDarkLink({ expiryMs: 0 });
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true);
    assert.equal(dec.expiry, null, 'decryptDark এখনো {timeMs: 0} দিচ্ছে');
    const res = await vpnUnlock.unlockBuffer(buf, { fileName: 'Dummy Test.dark' }, { auditSink: () => {} });
    assert.equal(res.ok, true, `unlockBuffer failed: ${res.code}`);
    assert.equal(res.expiry, null, 'unlockBuffer-এ expiry null নয় — 1970-ঝুঁকি আছে');
    assert.ok(res.outBuffer.toString('utf8').startsWith('darktunnel://'));
});

test('V5/iii-d: cfginfo/cfghealth/vconvert — মেয়াদ 0-এর ফাইলে কখনো 1970-01-01 নয়', async () => {
    const { buf } = buildDummyDarkLink({ expiryMs: 0 });
    vpnUnlock.setTestDownloader(async () => buf);
    try {
        const sock1 = makeFakeSock();
        await cfginfoCommand(sock1, CHAT, makeDocMessage({ fileName: 'Dummy Test.dark' }), '');
        const infoText = sock1.sent.map((s) => String(s.content.text || '')).join('\n');
        assert.ok(infoText.includes('মেয়াদ: নেই'), `cfginfo-তে "মেয়াদ: নেই" নেই: ${infoText}`);
        assert.ok(!infoText.includes('1970'), `cfginfo-তে 1970 এসেছে: ${infoText}`);
        assert.ok(!infoText.includes('শেষ হয়ে গেছে'), `cfginfo-তে ভুয়া মেয়াদোত্তীর্ণ: ${infoText}`);

        const sock2 = makeFakeSock();
        await cfghealthCommand(sock2, CHAT, makeDocMessage({ fileName: 'Dummy Test.dark' }), '');
        const healthText = sock2.sent.map((s) => String(s.content.text || '')).join('\n');
        assert.ok(healthText.includes('মেয়াদ: নেই'), `cfghealth-এ "মেয়াদ: নেই" নেই: ${healthText}`);
        assert.ok(!healthText.includes('1970'), `cfghealth-এ 1970 এসেছে: ${healthText}`);

        const sock3 = makeFakeSock();
        await vconvertCommand(sock3, CHAT, makeDocMessage({ fileName: 'Dummy Test.dark' }), 'json');
        const doc = sock3.sent.find((s) => s.content && s.content.document);
        assert.ok(doc, 'vconvert ডকুমেন্ট পাঠায়নি');
        const outText = doc.content.document.toString('utf8');
        assert.ok(!outText.includes('1970'), `vconvert আউটপুটে 1970 এসেছে`);
        assert.ok(!outText.includes('# মেয়াদ:'), `vconvert আউটপুটে ভুয়া মেয়াদ-লাইন: ${outText.slice(0, 200)}`);
        assert.ok(String(doc.content.caption || '').includes('মেয়াদ: নেই'), 'vconvert ক্যাপশনে "মেয়াদ: নেই" নেই');
    } finally {
        vpnUnlock.clearTestDownloader();
    }
});

test('V5/iii-e: formatExpiry — pre-2000 threshold (<946684800000 ms → Unlimited)', () => {
    // Small sentinels + seconds-before-2000 all read as "no expiry".
    for (const v of [1, 100, 946684799, 100000000]) {
        const f = safety.formatExpiry(v);
        assert.equal(f.timeMs, null, `${v} → timeMs null নয়`);
        assert.equal(f.date, null, `${v} → date null নয়`);
        assert.ok(f.text.includes('Unlimited'), `${v} → Unlimited টেক্সট নেই`);
    }
    // Boundary: exactly 2000-01-01 in SECONDS normalizes to the threshold
    // itself — NOT below it — so it formats as a real (expired) date.
    const edge = safety.formatExpiry(946684800);
    assert.equal(edge.timeMs, 946684800000);
    assert.equal(edge.date, '2000-01-01');
    assert.equal(edge.expired, true);
    // KNOWN EDGE (documented in safety.js): a genuine pre-2001 MS date
    // in (946684800, 1e12) is ambiguous under the codebase's <1e12 → ×1000
    // seconds heuristic and is misread as seconds. No live config has
    // such a date; the pin only guards the boundary from silent drift.
    const misread = safety.formatExpiry(946684800000);
    assert.equal(misread.timeMs, 946684800000000, 'heuristic misread pin — see safety.js comment');
});

test('V5/iii-f: formatExpiry — seconds normalization (1700000000 s → 2023-11-15)', () => {
    const past = safety.formatExpiry(1700000000);
    assert.equal(past.timeMs, 1700000000000, 'seconds must become ms');
    assert.equal(past.date, '2023-11-15', 'Dhaka date for 1700000000 s');
    assert.equal(past.expired, true);
    assert.ok(!past.text.includes('1970'), 'seconds must never format as 1970');
    const future = safety.formatExpiry(1893456000);
    assert.equal(future.timeMs, 1893456000000);
    assert.equal(future.date, '2030-01-01');
    assert.equal(future.expired, false);
});

test('V55/iii-g: validateConfig — seconds expiryTime normalizes, pre-2000 seconds → expiry null', () => {
    const past = safety.validateConfig({ protocol: 'npv', payload: 'x', expiryTime: 1700000000 }, 'json');
    assert.ok(past.expiry, 'seconds expiry must survive validateConfig');
    assert.equal(past.expiry.timeMs, 1700000000000);
    assert.equal(past.expiry.date, '2023-11-15');
    assert.equal(past.expiry.expired, true);
    const future = safety.validateConfig({ protocol: 'npv', payload: 'x', expiryTime: 1893456000 }, 'json');
    assert.equal(future.expiry.date, '2030-01-01');
    assert.equal(future.expiry.expired, false);
    const pre2000 = safety.validateConfig({ protocol: 'npv', payload: 'x', expiryTime: 946684799 }, 'json');
    assert.equal(pre2000.expiry, null, 'pre-2000 seconds expiry → null, never a 1970 date');
    assert.ok(!pre2000.warnings.some((w) => w.startsWith('expired')), 'no false expired warning');
});

// ── (iv) ডক-রিডার এক্সক্লুশন + ক্যাপশন-.unlock ────────────────────────────

test('V5/iv-a: ডক-রিডার — VPN এক্সটেনশনে vpn-config/silent, .conf এখনো পড়া যায়', async () => {
    const sample = Buffer.from('darktunnel://dummy', 'utf8');
    for (const ext of ['.dark', '.npvt', '.npvs', '.hc', '.nm', '.ehi', '.hat', '.sip', '.ovpn']) {
        const r = await intentRouterMod.extractDocumentContent(sample, { filename: `x${ext}` });
        assert.equal(r.ok, false, `${ext}-এ ok:true — রিডারে ঢুকে গেছে`);
        assert.equal(r.kind, 'vpn-config', `${ext}-এ kind vpn-config নয়: ${r.kind}`);
        assert.equal(r.silent, true, `${ext}-এ silent নয়`);
        assert.ok(!String(r.error || '').includes('সরাসরি পড়া যায় না'), `${ext}-এ স্প্যাম-টেক্সট এখনো আছে`);
    }
    // .conf বাদ — WireGuard টেক্সট আগের মতোই পড়া যায়।
    const conf = await intentRouterMod.extractDocumentContent(
        Buffer.from('[Interface]\nPrivateKey = dummy', 'utf8'), { filename: 'x.conf' });
    assert.equal(conf.ok, true, '.conf আর পড়া যাচ্ছে না');
    assert.equal(conf.kind, 'text_code');
});

test('V5/iv-b: ক্যাপশন-.unlock — documentMessage + ".unlock" ক্যাপশন আনলক-পথে যায়', async () => {
    const { buf } = buildDummyDarkLink();
    vpnUnlock.setTestDownloader(async () => buf);
    vpnUnlock._clearActiveForTests();
    try {
        const sock = makeFakeSock();
        await unlockCommand(sock, CHAT, makeDocMessage({ fileName: 'Dummy Test.dark', caption: '.unlock' }), '');
        const doc = sock.sent.find((s) => s.content && s.content.document);
        assert.ok(doc, 'ক্যাপশন-.unlock-এ ডকুমেন্ট পাঠানো হয়নি');
        assert.equal(doc.content.fileName, 'UNLOCKED_Dummy_Test.dark');
        assert.ok(doc.content.document.toString('utf8').startsWith('darktunnel://'), 'পাঠানো ফাইল এনভেলপ নয়');
        assert.ok(!String(doc.content.caption || '').includes('Round-Trip Verify: PASS'), 'ক্যাপশনে ভুয়া PASS-দাবি');
        const allText = sock.sent.map((s) => String(s.content.text || '')).join('\n');
        assert.ok(!allText.includes('সরাসরি পড়া যায় না'), 'ক্যাপশন-.unlock-এ ডক-রিডার স্প্যাম এসেছে');
    } finally {
        vpnUnlock.clearTestDownloader();
        vpnUnlock._clearActiveForTests();
    }
});

// ── (v) নেগেটিভ/DoS ───────────────────────────────────────────────────────

test('V5/v: নেগেটিভ/DoS — >512KB, করাপ্ট, ট্রাঙ্কেটেড, ডিপ-নেস্টেড; .npvt/.dark-এ কখনো পাসওয়ার্ড-কোড নয়', () => {
    // >512KB
    assert.throws(() => guard.checkInput(Buffer.alloc(512 * 1024 + 1)), (e) => e.code === 'ERR_INPUT_TOO_LARGE');
    const big = runUnlockPipeline(Buffer.alloc(512 * 1024 + 1, 65), { fileName: 'Big.dark' }, {});
    assert.equal(big.ok, false);
    assert.equal(big.code, 'ERR_INPUT_TOO_LARGE');
    // করাপ্ট বাইনারি .dark (র‍্যান্ডম বাইট)
    const garbage = runUnlockPipeline(
        Buffer.from([0x15, 0xf2, 0xe3, 0x1a, 0x93, 0x0f, 0x9f, 0xdd, 0xde, 0xad, 0xbe, 0xef]),
        { fileName: 'Bad.dark' }, {});
    assert.equal(garbage.ok, false);
    assert.notEqual(garbage.code, 'ERR_PASSWORD_REQUIRED');
    // ট্রাঙ্কেটেড MessagePack — ভেতরের সাইফার কাটা এনভেলপ
    const { buf } = buildDummyDarkLink();
    const cut = runUnlockPipeline(buf.subarray(0, Math.floor(buf.length * 0.6)), { fileName: 'Cut.dark' }, {});
    assert.equal(cut.ok, false);
    assert.notEqual(cut.code, 'ERR_PASSWORD_REQUIRED');
    // ডিপ-নেস্টেড MessagePack (ডেপথ ২০ > ১৬)
    const deepParts = [];
    for (let i = 0; i < 20; i++) deepParts.push(Buffer.from([0x81, 0xa4, 0x6e, 0x65, 0x78, 0x74]));
    deepParts.push(Buffer.from([0x81, 0xa4, 0x6c, 0x65, 0x61, 0x66, 0x01]));
    assert.throws(() => serializer.decodeMessagePack(Buffer.concat(deepParts), {}), (e) => e.code === 'ERR_DECOMPRESSION_BOMB');
    // জিপ-বম্ব মক (৩ MB → gzip, ডিকমপ্রেস সীমা ২ MB)
    const bomb = zlib.gzipSync(Buffer.alloc(3 * 1024 * 1024, 65));
    assert.throws(() => serializer.decompressIfNeeded(bomb), (e) => e.code === 'ERR_DECOMPRESSION_BOMB');
    // .npvt আবর্জনা — কখনো পাসওয়ার্ড-কোড নয়
    const npvt = runUnlockPipeline(
        Buffer.from([0x4e, 0x50, 0x56, 0x54, 0x31, 0x00, 0x01, 0x02, 0xff, 0xfe]),
        { fileName: 'Bad.npvt' }, {});
    assert.equal(npvt.ok, false);
    assert.notEqual(npvt.code, 'ERR_PASSWORD_REQUIRED');
    assert.notEqual(npvt.code, 'PASSWORD_REQUIRED');
    // গার্ড: .dark/.npvt-এ ERR_PASSWORD_REQUIRED বানানোই যায় না
    for (const proto of ['darktunnel', 'npvt']) {
        assert.throws(
            () => errors.createUnlockError('ERR_PASSWORD_REQUIRED', 'x', { protocol: proto }),
            /Unreachable Invariant/
        );
    }
});

test('V5/vi: AST ট্রান্সফর্মার — শুধু লকড-প্রমাণিত ফিল্ড বদলায়, টানেল ফিল্ড অক্ষত', () => {
    const { buf } = buildDummyDarkLink();
    const dec = dt.decryptDark(buf, {});
    assert.equal(dec.ok, true);
    const before = lockAst.payloadSha256(dt.normalizeForJSON(dec.l2));
    const stripped = lockAst.stripLocks(dec.l1, dec.l2);
    // আসল ম্যাপ ছোঁয়া হয়নি (deep-clone)।
    assert.ok(dec.l1.get('LockedAppConfig').has('Password'), 'আসল L1 মিউটেট হয়েছে');
    // মোছা ফিল্ড (ASSUMED টার্গেট — গোল্ডেন নয়, লকড-ইনভেন্টরি থেকে অনুমান)।
    const app = stripped.l1.get('LockedAppConfig');
    for (const f of ['Password', 'Message', 'ExpiredAtTimestamp', 'HardwareIdList']) {
        assert.equal(app.get(f), undefined, `stripped-এ ${f} রয়ে গেছে`);
    }
    assert.equal(app.get('IsSshLocked'), false, 'IsSshLocked false হয়নি');
    assert.equal(stripped.l2.get('InjectConfig').get('IsEncrypted'), false);
    assert.equal(stripped.l2.get('SshConfig').get('IsEncrypted'), false);
    assert.equal(stripped.l2.get('SshConfig').get('IsLocked'), false);
    assert.equal(stripped.l2.get('V2RayConfig').get('IsEncrypted'), false);
    // টানেল ফিল্ড অক্ষত — পেলোড হ্যাশ হুবহু।
    const after = lockAst.payloadSha256(dt.normalizeForJSON(stripped.l2));
    assert.equal(after, before, 'স্ট্রিপে টানেল পেলোড বদলে গেছে');
    // মেয়াদ আনলকড আউটপুটে অনুপস্থিত, কখনো 0 নয়।
    assert.equal(app.has('ExpiredAtTimestamp'), false);
    // একক সংজ্ঞা: কোডেকের inventory/strip lockAst-এরই প্রতিরূপ।
    assert.equal(dt.inventoryLocks(dec.l1, dec.l2).length, lockAst.inventoryLocks(dec.l1, dec.l2).length);
    const codecStripped = dt.stripLocks(dec.l1, dec.l2);
    assert.equal(codecStripped.removed.length, stripped.removed.length);
});
