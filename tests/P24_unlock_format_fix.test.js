'use strict';
/**
 * Maya PATCH 24 — UNLOCK FORMAT FIX (Prime-র নির্দেশ, 2026-12-01).
 *
 * প্রমাণ: (a) `.dark` in (darktunnel:// লিংক) → `.dark` out, কনটেন্ট =
 * আসল লিংক হুবহু (JSON নয়); (b) ফাইলনাম স্কিম
 * `PRIME_UNLOCK_<নাম>.<ext>` + sanitize; (c) ইনফো ব্লক — PATCH 25-এ
 * ছোট করা হয়েছে (ঠিক ৬ লাইন; আমদানি/ব্যবহার-সতর্কতা/পাসওয়ার্ড/
 * মেয়াদ/সময়/পরের ধাপ/কভারেজ বাদ), শেষ লাইন ঠিক
 * `_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_`, নতুন টেক্সটে বটের নাম-শব্দ নেই,
 * কোনো ডিকোডযোগ্য পথে `-profile.json` outName নেই; (d) NPV/HC
 * আনলকড JSON — আসল বাইট, আসল ext; (e) লিংক/ovpn/wg/subscription
 * আউটপুট; (f) detect-first — NPV/NetMod কখনো `.dark` নয়, অনিশ্চিত
 * ডিটেকশন → সৎ প্রত্যাখ্যান; (g) NPVO1 round-trip; (h) পিন অপরিবর্তিত।
 *
 * শুধু dummy ফিক্সচার (example.invalid, dummy UUID) — কখনো আসল স্যাম্পল নয়।
 * Plain node:test + node:assert/strict।
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const vpnUnlock = require('../lib/vpnUnlock');
const { links, delivery } = vpnUnlock;
const { buildDeliveredCaption, unlockOutName, mimeForExt } = delivery;

const UUID = '11111111-2222-4333-8444-555555555555';
const HOST = 'example.invalid';
const PASS = 'dummy-pass-123';
const SINK = () => {};
const OPTS = { auditSink: SINK };

function vmessLink() {
    const profile = { v: '2', ps: 'dummy', add: HOST, port: '443', id: UUID, aid: '0', net: 'tcp', type: 'none', host: '', path: '', tls: '' };
    return 'vmess://' + links.b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'));
}
function darkLink() {
    const payload = links.b64urlEncode(Buffer.from(JSON.stringify({ type: 'vmess', name: 'dummy', config: { add: HOST, port: 443, id: UUID } }), 'utf8'));
    return `darktunnel://${payload}`;
}
function opaqueBytes(n = 64) {
    const b = Buffer.alloc(n);
    for (let i = 0; i < n; i++) b[i] = (i * 37 + 11) % 256;
    return b;
}
function npvo1Text() {
    const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
    return `NPVO1${JSON.stringify({ name: `npvs1:${b64('dummy-name')}`, address: `npvs1:${b64(HOST)}` })}`;
}

// ── (a) .dark in → .dark out, লিংক হুবহু ─────────────────────────────────

test('P24/a: Prime-র কেস — `SGX - RYZE 🇸🇬.dark` + darktunnel:// → `.dark` out, লিংক হুবহু', async () => {
    const link = darkLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'darktunnel');
    assert.equal(r.outName, 'PRIME_UNLOCK_SGX_-_RYZE_.dark');
    assert.equal(r.outExt, '.dark');
    assert.equal(r.mimetype, 'application/octet-stream');
    assert.equal(r.outBuffer.toString('utf8'), link, 'আউটপুট = আসল লিংক হুবহু');
    assert.ok(!r.outBuffer.toString('utf8').trim().startsWith('{'), 'JSON নয়');
    assert.ok(!r.outName.includes('-profile.json'));
});

test('P24/a2: পেস্ট করা darktunnel:// লিংক → PRIME_UNLOCK_darktunnel.dark', async () => {
    const link = darkLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.outName, 'PRIME_UNLOCK_darktunnel.dark');
    assert.equal(r.outBuffer.toString('utf8'), link);
});

// ── (b) ফাইলনাম স্কিম ────────────────────────────────────────────────────

test('P24/b: ফাইলনাম — sanitize + দৈর্ঘ্য + traversal', () => {
    assert.equal(unlockOutName('my config.ovpn', '.ovpn', 'ovpn'), 'PRIME_UNLOCK_my_config.ovpn');
    assert.equal(unlockOutName('../../etc/passwd', '.txt', 'vmess'), 'PRIME_UNLOCK_passwd.txt');
    assert.equal(unlockOutName('/tmp/evil/x.txt', '.txt', 'vmess'), 'PRIME_UNLOCK_x.txt');
    assert.equal(unlockOutName('a/b/c.dark', '.dark', 'darktunnel'), 'PRIME_UNLOCK_c.dark');
    assert.equal(unlockOutName('pasted.txt', '.txt', 'vless'), 'PRIME_UNLOCK_vless.txt');
    assert.equal(unlockOutName('', '.txt', 'trojan'), 'PRIME_UNLOCK_trojan.txt');
    // মোট ≤ 80 অক্ষর (প্রিফিক্স-সহ)।
    const long = unlockOutName(`${'x'.repeat(120)}.dark`, '.dark', 'darktunnel');
    assert.ok(long.length <= 80, `দৈর্ঘ্য ${long.length}`);
    assert.ok(long.startsWith('PRIME_UNLOCK_'));
    assert.ok(long.endsWith('.dark'));
    // MIME: .dark বাইনারি লেবেল, .txt/.ovpn/.conf টেক্সট, .json JSON।
    assert.equal(mimeForExt('.dark'), 'application/octet-stream');
    assert.equal(mimeForExt('.npvt'), 'application/octet-stream');
    assert.equal(mimeForExt('.txt'), 'text/plain');
    assert.equal(mimeForExt('.ovpn'), 'text/plain');
    assert.equal(mimeForExt('.conf'), 'text/plain');
    assert.equal(mimeForExt('.json'), 'application/json');
});

// ── (c) ইনফো ব্লক ────────────────────────────────────────────────────────

test('P24/c: ইনফো ব্লক (PATCH 25: ছোট) — ঠিক ৬ লাইন, শেষ লাইন, নিষিদ্ধ শব্দ নেই, secret নেই', async () => {
    const link = darkLink();
    const r = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'SGX - RYZE 🇸🇬.dark' }, OPTS);
    assert.equal(r.ok, true);
    const caption = buildDeliveredCaption(r, r.outName);
    const lines = caption.split('\n');
    assert.equal(lines.length, 6, `ক্যাপশন ঠিক ৬ লাইন হওয়া উচিত, পাওয়া গেছে ${lines.length}`);
    assert.equal(lines[0], `🔓 *আনলক করা ফাইল — ${r.outName}*`);
    assert.equal(lines[1], '━━━━━━━━━━━━━━');
    assert.ok(lines[2].startsWith('🔌 প্রোটোকল: Dark Tunnel ('), 'প্রোটোকল লাইন আছে');
    assert.ok(lines[3].includes('.dark (ইনপুটের মতোই)'), 'ফরম্যাট লাইন আছে');
    assert.ok(lines[4].startsWith('📏 সাইজ: '), 'সাইজ লাইন আছে');
    assert.equal(lines[5], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    assert.ok(!caption.includes('মায়া'), 'নতুন টেক্সটে বটের নাম-শব্দ নেই');
    assert.ok(!caption.includes(UUID) && !caption.includes(HOST), 'host/UUID ক্যাপশনে নয়');
    assert.ok(caption.includes('PRIME_UNLOCK_SGX_-_RYZE_.dark'), 'আউটপুট ফাইলনাম আছে');
    // PATCH 25 — Prime-র নির্দেশ: আমদানির ধাপ, ব্যবহার-সতর্কতা,
    // পাসওয়ার্ড/মেয়াদ/সময়/পরের ধাপ/কভারেজ লাইন — কিছুই নয়।
    for (const gone of ['আমদানি', 'নিজের ব্যবহারের জন্য', 'পাসওয়ার্ড', 'সরানো হয়েছে', 'পরের ধাপ', 'আরও খোলা যায়', 'মেয়াদ', '.vconvert', '.cfginfo']) {
        assert.ok(!caption.includes(gone), `ক্যাপশনে '${gone}' থাকা উচিত নয়`);
    }
});

test('P24/c2: কোনো ডিকোডযোগ্য পথে `-profile.json` outName নেই', async () => {
    const cases = [
        [Buffer.from(vmessLink(), 'utf8'), 'pasted.txt'],
        [Buffer.from(`vless://${UUID}@${HOST}:443?encryption=none`, 'utf8'), 'pasted.txt'],
        [Buffer.from(`trojan://${PASS}@${HOST}:443`, 'utf8'), 'pasted.txt'],
        [Buffer.from(`ss://aes-256-gcm:${PASS}@${HOST}:8388`, 'utf8'), 'pasted.txt'],
        [Buffer.from(`socks5://${HOST}:1080`, 'utf8'), 'pasted.txt'],
        [Buffer.from(`wireguard://?privateKey=dummy-private-key&endpoint=${HOST}:51820`, 'utf8'), 'pasted.txt'],
        [Buffer.from(darkLink(), 'utf8'), 'x.dark'],
        [Buffer.from('client\ndev tun\nremote example.invalid 1194\n', 'utf8'), 'x.ovpn'],
        [Buffer.from('[Interface]\nPrivateKey = dummy-private-key\n\n[Peer]\nEndpoint = example.invalid:51820\n', 'utf8'), 'wg.conf'],
        [Buffer.from(JSON.stringify({ protocol: 'vmess', add: HOST, port: 443, id: UUID }), 'utf8'), 'profile.json'],
        [Buffer.from(`${links.b64urlEncode(Buffer.from(vmessLink(), 'utf8'))}\n${links.b64urlEncode(Buffer.from(`vless://${UUID}@${HOST}:443?encryption=none`, 'utf8'))}\n`, 'utf8'), 'sub.txt'],
        [Buffer.from(JSON.stringify({ payload: 'dummy', proxy: HOST, expiryTime: 1893456000000 }), 'utf8'), 'x.npvt'],
        [Buffer.from(JSON.stringify({ payload: 'dummy', proxy: HOST, sni: HOST }), 'utf8'), 'x.hjson'],
        [Buffer.from(npvo1Text(), 'utf8'), 'x.npvs']
    ];
    for (const [buf, name] of cases) {
        const r = await vpnUnlock.unlockBuffer(buf, { fileName: name }, OPTS);
        assert.equal(r.ok, true, `${name} আনলক হওয়া উচিত`);
        assert.ok(!r.outName.includes('-profile.json'), `${name}: outName ${r.outName}`);
        assert.ok(r.outName.startsWith('PRIME_UNLOCK_'), `${name}: outName ${r.outName}`);
    }
});

// ── (d) NPV/HC আনলকড JSON — আসল বাইট, আসল ext ──────────────────────────

test('P24/d: আনলকড NPV JSON (.npvt) + HC JSON (.hjson) — বাইট-হুবহু, আসল ext', async () => {
    const npvJson = JSON.stringify({ name: 'dummy', address: HOST, type: 'SSH', sshConfig: { host: HOST }, lockConfig: {} });
    const r1 = await vpnUnlock.unlockBuffer(Buffer.from(npvJson, 'utf8'), { fileName: 'my.npvt' }, OPTS);
    assert.equal(r1.ok, true);
    assert.equal(r1.outBuffer.toString('utf8'), npvJson);
    assert.equal(r1.outName, 'PRIME_UNLOCK_my.npvt');
    const hcJson = JSON.stringify({ payload: 'dummy', proxy: HOST, sni: HOST, expiryTime: 1893456000000 });
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(hcJson, 'utf8'), { fileName: 'my.hjson' }, OPTS);
    assert.equal(r2.ok, true);
    assert.equal(r2.outBuffer.toString('utf8'), hcJson);
    assert.equal(r2.outName, 'PRIME_UNLOCK_my.hjson');
});

// ── (e) লিংক / ovpn / wg / subscription ──────────────────────────────────

test('P24/e: vmess পেস্ট → লিংক-টেক্সট .txt; ovpn → .ovpn; wg → .conf; subscription → লিংক-প্রতি-লাইন .txt', async () => {
    const link = vmessLink();
    const r1 = await vpnUnlock.unlockBuffer(Buffer.from(link, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r1.ok, true);
    assert.equal(r1.outBuffer.toString('utf8'), link);
    assert.equal(r1.outName, 'PRIME_UNLOCK_vmess.txt');
    assert.equal(r1.mimetype, 'text/plain');
    const ovpn = 'client\ndev tun\nremote example.invalid 1194\n<ca>\ndummy-ca-content\n</ca>\n';
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(ovpn, 'utf8'), { fileName: 'office.ovpn' }, OPTS);
    assert.equal(r2.ok, true);
    assert.equal(r2.outBuffer.toString('utf8'), ovpn);
    assert.equal(r2.outName, 'PRIME_UNLOCK_office.ovpn');
    const conf = '[Interface]\nPrivateKey = dummy-private-key\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = dummy-public-key\nEndpoint = example.invalid:51820\nAllowedIPs = 0.0.0.0/0\n';
    const r3 = await vpnUnlock.unlockBuffer(Buffer.from(conf, 'utf8'), { fileName: 'home.conf' }, OPTS);
    assert.equal(r3.ok, true);
    assert.equal(r3.outBuffer.toString('utf8'), conf);
    assert.equal(r3.outName, 'PRIME_UNLOCK_home.conf');
    const vless = `vless://${UUID}@${HOST}:443?encryption=none`;
    const sub = `${links.b64urlEncode(Buffer.from(vmessLink(), 'utf8'))}\n${links.b64urlEncode(Buffer.from(vless, 'utf8'))}\n`;
    const r4 = await vpnUnlock.unlockBuffer(Buffer.from(sub, 'utf8'), { fileName: 'sub.txt' }, OPTS);
    assert.equal(r4.ok, true);
    assert.equal(r4.outExt, '.txt');
    assert.equal(r4.outName, 'PRIME_UNLOCK_sub.txt');
    const outLines = r4.outBuffer.toString('utf8').trim().split('\n');
    assert.equal(outLines.length, 2, 'দুই লিংক, দুই লাইন');
    assert.ok(outLines[0].startsWith('vmess://') && outLines[1].startsWith('vless://'));
    assert.ok(!r4.outBuffer.toString('utf8').includes('{'), 'subscription আউটপুটে JSON নেই');
});

// ── (f) detect-first — ভুল ফরম্যাটে ফেরত নয় ─────────────────────────────

test('P24/f: NPV / NetMod ইনপুট কখনো `.dark` হয়ে ফেরে না; অনিশ্চিত → সৎ প্রত্যাখ্যান', async () => {
    // NPVT1 লকড → প্রত্যাখ্যান, আউটপুট নেই।
    const npvt = Buffer.concat([Buffer.from('NPVT1'), opaqueBytes(48)]);
    const r1 = await vpnUnlock.unlockBuffer(npvt, { fileName: 'x.npvt' }, OPTS);
    assert.equal(r1.ok, false);
    assert.equal(r1.code, 'LOCKED_NO_KEY');
    assert.ok(!r1.outName, 'লকড ফাইলে outName নেই');
    // NetMod লিংক → প্রত্যাখ্যান (stretch শিপ হয়নি), `.dark` নয়।
    const nm = `nm-vmess://${links.b64urlEncode(Buffer.from('dummy-ciphertext', 'utf8'))}`;
    const r2 = await vpnUnlock.unlockBuffer(Buffer.from(nm, 'utf8'), { fileName: 'pasted.txt' }, OPTS);
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'UNSUPPORTED_VERSION');
    assert.ok(!r2.outName);
    // .nm বাইনারি ফাইল → লকড প্রত্যাখ্যান।
    const r3 = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: 'x.nm' }, OPTS);
    assert.equal(r3.ok, false);
    assert.ok(!r3.outName);
    // অস্পষ্ট opaque .hat/.tnl/.epro (শুধু এক্সটেনশন) → সৎ প্রত্যাখ্যান, আউটপুট নেই।
    for (const ext of ['.hat', '.tnl', '.epro']) {
        const r = await vpnUnlock.unlockBuffer(opaqueBytes(96), { fileName: `x${ext}` }, OPTS);
        assert.equal(r.ok, false, `${ext} প্রত্যাখ্যাত হওয়া উচিত`);
        assert.ok(!r.outName, `${ext}: আউটপুট নেই`);
    }
    // JPEG-বাইট .tnl → FORMAT_UNCERTAIN, বার্তায় JPEG-এর উল্লেখ।
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), opaqueBytes(64)]);
    const rj = await vpnUnlock.unlockBuffer(jpeg, { fileName: 'x.tnl' }, OPTS);
    assert.equal(rj.ok, false);
    assert.equal(rj.code, 'FORMAT_UNCERTAIN');
    assert.ok(String(rj.messageBn).includes('JPEG'), 'বার্তায় JPEG উল্লেখ থাকতে হবে');
    assert.ok(String(rj.messageBn).includes('.tnl'), 'বার্তায় এক্সটেনশন থাকতে হবে');
    assert.ok(!rj.outName);
});

// ── (g) NPVO1 round-trip ─────────────────────────────────────────────────

test('P24/g: NPVO1 (.npvs) — ডিকোড + round-trip, আউটপুট আসল বাইট হুবহু', async () => {
    const text = npvo1Text();
    const npvPlugin = require('../lib/vpnUnlock/plugins/npv');
    const decoded = npvPlugin.decodeNpvo1(text);
    assert.equal(decoded.values.name, 'dummy-name');
    assert.equal(decoded.values.address, HOST);
    assert.equal(decoded.reEncode(), text, 're-encode == আসল টেক্সট');
    const r = await vpnUnlock.unlockBuffer(Buffer.from(text, 'utf8'), { fileName: 'export.npvs' }, OPTS);
    assert.equal(r.ok, true);
    assert.equal(r.protocol, 'npv');
    assert.equal(r.outBuffer.toString('utf8'), text);
    assert.equal(r.outName, 'PRIME_UNLOCK_export.npvs');
    assert.equal(r.outExt, '.npvs');
    // ভাঙা টোকেন → প্রত্যাখ্যান, অনুমানে ফাইল নয়।
    const bad = `NPVO1${JSON.stringify({ name: 'npvs1:!!!not-base64!!!' })}`;
    const rb = await vpnUnlock.unlockBuffer(Buffer.from(bad, 'utf8'), { fileName: 'x.npvs' }, OPTS);
    assert.equal(rb.ok, false);
    assert.ok(!rb.outName);
});

// ── runUnlockFlow — সঠিক নাম/MIME/ক্যাপশন পাঠায় ─────────────────────────

test('P24/flow: runUnlockFlow — .dark ডকুমেন্ট application/octet-stream + ইনফো-ব্লক ক্যাপশন', async () => {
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
    const link = darkLink();
    const capture = { updates: [] };
    const animatorFactory = async () => ({
        message: { key: { id: 'anim1' } }, key: { id: 'anim1' },
        async update(pct, statusText) { capture.updates.push([pct, statusText]); },
        stop() {},
        async finish() {},
        async fail() {}
    });
    const tmpDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'maya-p24-flow-'));
    const results = await vpnUnlock.runUnlockFlow(sock, chatId, message, [
        { buffer: Buffer.from(link, 'utf8'), fileName: 'SGX - RYZE 🇸🇬.dark' }
    ], { auditSink: SINK, liveEdit: false, animatorFactory, tempDir: tmpDir, registryRoot: path.join(tmpDir, 'reg'), minEditGapMs: 0 });
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const doc = sent.find((s) => s.content.document);
    assert.ok(doc, 'ডকুমেন্ট পাঠানো হয়েছে');
    assert.equal(doc.content.fileName, 'PRIME_UNLOCK_SGX_-_RYZE_.dark');
    assert.equal(doc.content.mimetype, 'application/octet-stream');
    assert.equal(doc.content.document.toString('utf8'), link);
    const captionLines = String(doc.content.caption).split('\n');
    assert.equal(captionLines[captionLines.length - 1], '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    assert.ok(!String(doc.content.caption).includes('মায়া'));
    assert.ok(!String(doc.content.caption).includes(UUID));
});

// ── .vlink — লিংক হুবহু ফাইলে ────────────────────────────────────────────

test('P24/vlink: .vlink — JSON নয়, লিংক হুবহু; darktunnel → .dark', async () => {
    const vlinkCommand = require('../commands/vlink');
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
    const message = { key: { remoteJid: chatId, fromMe: true, id: 'm0' }, message: { conversation: '.vlink' } };
    await vlinkCommand(sock, chatId, message, darkLink());
    const doc = sent.find((s) => s.content.document);
    assert.ok(doc, '.vlink ডকুমেন্ট পাঠায়');
    assert.equal(doc.content.fileName, 'PRIME_UNLOCK_darktunnel.dark');
    assert.equal(doc.content.mimetype, 'application/octet-stream');
    assert.equal(doc.content.document.toString('utf8'), darkLink());
    sent.length = 0;
    await vlinkCommand(sock, chatId, message, vmessLink());
    const doc2 = sent.find((s) => s.content.document);
    assert.ok(doc2);
    assert.equal(doc2.content.fileName, 'PRIME_UNLOCK_vmess.txt');
    assert.equal(doc2.content.document.toString('utf8'), vmessLink());
});

// ── (h) পিন অপরিবর্তিত ───────────────────────────────────────────────────

test('P24/h: কাউন্ট পিন (commands 323 [v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323], U3 total 318, menu 339 rows)', () => {
    const appRoot = path.join(__dirname, '..');
    const files = fs.readdirSync(path.join(appRoot, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    const ratio = vpnUnlock.coverageRatio();
    assert.equal(ratio.decodableTotal + ratio.lockedTotal + ratio.unsupportedTotal, 23);
});
