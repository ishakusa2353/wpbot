'use strict';
/**
 * Maya Final Directive §2 — S28 button UID-scope + .myname tests (plan T-5).
 *
 * D2-4 অংশ:
 *  - buttonToken sign/verify: payload `u` (ownerUid) — non-empty হলেই
 *    পেলোডে; verify-তে u থাকলে ক্লিককারীর UID মিলতেই হবে (uid_mismatch),
 *    u না থাকলে পুরোনো আচরণ (backward-compatible)।
 *  - buttonEngine sign: btn.ownerUid সরাসরি, নইলে btn.jidScope-কে
 *    গ্রাফ-UID-এ রেজোলভ; UID মিললে JID-স্কোপ বাদ যায় (jidScope →
 *    UID-স্কোপ); verify: ক্লিককারীর গ্রাফ-UID পাস হয়।
 *  - .myname (Q8-a, ন্যূনতম): UID-গেট + নাম দেখা/বদলানো/বাতিল —
 *    subprocess-এ (tenantManager-এর data-root cwd-ভিত্তিক)।
 *
 * BUTTON_TOKEN_SECRET_FILE env override require-এর আগেই সেট করা হয়
 * (সিক্রেট tmp dir-এ যায়, repo data/-তে নয়)। Plain node:test;
 * tmpDir-isolation; CI=true আগেই সেট করা।
 */
process.env.CI = 'true';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s28-'));
process.env.BUTTON_TOKEN_SECRET_FILE = path.join(TMP_DIR, 'buttonTokenSecret.json');

const graph = require('../lib/identityGraph');
const buttonToken = require('../lib/buttonToken');
const buttonEngine = require('../lib/buttonEngine');

const ROOT_PHONE = '8801869332798';
const ROOT_LID = '214401160331317@lid';
const SECOND_NUMBER = '8801700000000';
const UNKNOWN_PHONE = '8801799999999';

graph._setDataDirForTests(TMP_DIR);
graph.loadGraph(); // ROOT-000 seed (tmp dir)
const createdUsr = graph.createPerson({ phones: [SECOND_NUMBER], lids: ['111111111111111@lid'] });
assert.equal(createdUsr.ok, true);
test.after(() => {
    // S26-এর শিক্ষা: _resetForTests() ডেকো না (DATA_DIR ডিফল্টে ফেরে)।
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const ROOT_SOCK = { user: { id: `${ROOT_PHONE}@s.whatsapp.net`, lid: ROOT_LID } };

function signedId(btn, sock = ROOT_SOCK) {
    const out = buttonEngine.normalizeNativeButtons([btn], sock);
    assert.equal(out.length, 1, 'একটাই বাটন normalize হয়');
    return JSON.parse(out[0].buttonParamsJson).id;
}

function decodePayload(token) {
    const body = token.slice(buttonToken.BUTTON_TOKEN_PREFIX.length);
    const payloadStr = body.slice(0, body.lastIndexOf('.'));
    const pad = payloadStr.length % 4 === 0 ? '' : '='.repeat(4 - (payloadStr.length % 4));
    return JSON.parse(Buffer.from(payloadStr.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8'));
}

function clickMessage(senderJid, tokenId) {
    return {
        key: { remoteJid: senderJid, fromMe: false },
        message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: tokenId }) } } }
    };
}

// ---------- buttonToken UID-scope ----------

test('S28 token 1: ownerUid টোকেন — সঠিক UID-এ ok, ভুল/অজানা UID-এ uid_mismatch', () => {
    const token = buttonToken.signButtonToken('.dash', { ownerUid: 'ROOT-000' });
    assert.ok(token.startsWith('HMX1.'));
    const ok = buttonToken.verifyButtonToken(token, { ownerUid: 'ROOT-000' });
    assert.equal(ok.ok, true);
    assert.equal(ok.id, '.dash');
    assert.equal(ok.ownerUid, 'ROOT-000');
    assert.equal(buttonToken.verifyButtonToken(token, { ownerUid: 'USR-001' }).reason, 'uid_mismatch');
    assert.equal(buttonToken.verifyButtonToken(token, {}).reason, 'uid_mismatch', 'UID না জানা থাকলেও fail-closed');
});

test('S28 token 2: u-বিহীন টোকেন backward-compatible (যেকোনো ownerUid-এ ok)', () => {
    // একই টোকেন দ্বিতীয়বার verify করলে replay হয় — প্রতিটি চেকে নতুন টোকেন।
    assert.equal(decodePayload(buttonToken.signButtonToken('.dash', {})).u, undefined, 'খালি ownerUid পেলোডে যায় না');
    assert.equal(buttonToken.verifyButtonToken(buttonToken.signButtonToken('.dash', {}), {}).ok, true);
    assert.equal(buttonToken.verifyButtonToken(buttonToken.signButtonToken('.dash', {}), { ownerUid: 'USR-001' }).ok, true);
    assert.equal(buttonToken.verifyButtonToken(buttonToken.signButtonToken('.dash', {}), { ownerUid: 'ROOT-000' }).ok, true);
});

test('S28 token 3: tenant-স্কোপ বহাল (UID-সহ) + wire-বাজেট', () => {
    const token = buttonToken.signButtonToken('.dash', { ownerUid: 'ROOT-000', tenantId: '111' });
    assert.equal(buttonToken.verifyButtonToken(token, { ownerUid: 'ROOT-000', tenantId: '222' }).reason, 'tenant_mismatch');
    assert.equal(buttonToken.verifyButtonToken(buttonToken.signButtonToken('.dash', { ownerUid: 'ROOT-000', tenantId: '111' }), { ownerUid: 'ROOT-000', tenantId: '111' }).ok, true);
    const realistic = buttonToken.signButtonToken('.dash', {
        jidScope: `${ROOT_PHONE}@s.whatsapp.net`, tenantId: ROOT_PHONE, ownerUid: 'ROOT-000'
    });
    assert.ok(realistic.length <= 220, `বাস্তবসম্মত টোকেন ২২০-এর ভেতরে (পাওয়া ${realistic.length})`);
    assert.throws(
        () => buttonToken.signButtonToken('x'.repeat(60), { jidScope: `${ROOT_PHONE}@s.whatsapp.net`, tenantId: ROOT_PHONE, ownerUid: 'ROOT-000' }),
        RangeError, 'অতিরিক্ত বড় id RangeError (নীরবে কাটা নয়)'
    );
});

// ---------- buttonEngine sign/verify ----------

test('S28 engine 1: jidScope → UID-স্কোপ — পেলোডে u, jid বাদ', () => {
    const token = signedId({ id: '.dash', text: 'Dash', secure: true, jidScope: `${ROOT_PHONE}@s.whatsapp.net` });
    const payload = decodePayload(token);
    assert.equal(payload.u, 'ROOT-000', 'jidScope গ্রাফ-UID-এ রেজোলভ হয়েছে');
    assert.ok(!payload.jid, 'UID মিললে JID-স্কোপ বাদ যায়');
    assert.equal(buttonToken.verifyButtonToken(token, { ownerUid: 'ROOT-000' }).ok, true);
});

test('S28 engine 2: অচেনা jidScope — পুরোনো JID-স্কোপ বহাল, u নেই', () => {
    const token = signedId({ id: '.dash', text: 'Dash', secure: true, jidScope: `${UNKNOWN_PHONE}@s.whatsapp.net` });
    const payload = decodePayload(token);
    assert.equal(payload.u, undefined);
    assert.equal(payload.jid, `${UNKNOWN_PHONE}@s.whatsapp.net`);
    assert.equal(buttonToken.verifyButtonToken(token, { senderJid: `${UNKNOWN_PHONE}@s.whatsapp.net` }).ok, true);
    assert.equal(buttonToken.verifyButtonToken(token, { senderJid: `${ROOT_PHONE}@s.whatsapp.net` }).reason, 'jid_mismatch');
});

test('S28 engine 3: প্লেইন বাটন আগের মতো (secure ছাড়া টোকেন নয়)', () => {
    const id = signedId({ id: '.ping', text: 'Ping' });
    assert.equal(id, '.ping');
    assert.ok(!id.startsWith('HMX1.'));
    const unscoped = signedId({ id: '.dash', text: 'Dash', secure: true });
    assert.equal(buttonToken.verifyButtonToken(unscoped, {}).ok, true, 'স্কোপহীন secure টোকেন আগের মতো ভ্যালিড');
});

test('S28 engine 4 (e2e): UID-স্কোপড বাটন — সঠিক ক্লিকারেই কমান্ড, অন্যে নীরব drop', () => {
    // প্রতিটি ক্লিকে নতুন টোকেন — একই টোকেন দ্বিতীয়বার verify করলে replay হয়।
    const btn = { id: '.dash', text: 'Dash', secure: true, ownerUid: 'ROOT-000' };
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(`${ROOT_PHONE}@s.whatsapp.net`, signedId(btn)), ROOT_SOCK), '.dash');
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(ROOT_LID, signedId(btn)), ROOT_SOCK), '.dash',
        'LID-ক্লিকও চলে — UID মেলে, JID-স্কোপ নেই');
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(`${SECOND_NUMBER}@s.whatsapp.net`, signedId(btn)), ROOT_SOCK), '',
        'USR-001-এর ক্লিকে uid_mismatch → নীরব drop');
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`, signedId(btn)), ROOT_SOCK), '');
    const unscoped = signedId({ id: '.dash', text: 'Dash', secure: true });
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(`${SECOND_NUMBER}@s.whatsapp.net`, unscoped), ROOT_SOCK), '.dash',
        'u-বিহীন পুরোনো টোকেন যেকোনো ক্লিকেই চলে');
});

// ---------- .myname (subprocess — tenant data-root cwd-ভিত্তিক) ----------

test('S28 myname (subprocess): UID-গেট + নাম দেখা/বদলানো/বাতিল', () => {
    const childDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s28c-'));
    const script = `
const fs = require('fs');
const path = require('path');
const WORK = ${JSON.stringify(APP_ROOT)};
const dir = path.join(process.cwd(), 'data');
const logs = [];
console.log = (...a) => { logs.push(a.join(' ')); };
const graph = require(path.join(WORK, 'lib/identityGraph'));
const myname = require(path.join(WORK, 'commands/myname'));
graph._setDataDirForTests(dir);
graph.loadGraph();
graph.createPerson({ phones: ['8801700000000'], lids: ['111111111111111@lid'] });
function fakeSock(user) {
    const sends = [];
    return { sock: { user, sendMessage: async (jid, content) => { sends.push({ jid, text: content?.text || '' }); return { key: { id: 'm' + sends.length } }; } }, sends };
}
function dmMsg(remoteJid) { return { key: { remoteJid, fromMe: false } }; }
const ROOT_USER = { id: '8801869332798@s.whatsapp.net', lid: '214401160331317@lid' };
const SUB_USER = { id: '8801700000000@s.whatsapp.net', lid: '111111111111111@lid' };
const ROOT_CHAT = '8801869332798@s.whatsapp.net';
const SUB_CHAT = '8801700000000@s.whatsapp.net';
function readProfile(tenantId) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'tenants', tenantId, 'profile.json'), 'utf8')).ownerDisplayName; } catch { return null; }
}
(async () => {
    const out = {};
    { const { sock, sends } = fakeSock(ROOT_USER);
      await myname(sock, ROOT_CHAT, dmMsg(ROOT_CHAT), '');
      out.a = sends.map((s) => s.text); }
    { const { sock, sends } = fakeSock(ROOT_USER);
      await myname(sock, ROOT_CHAT, dmMsg(ROOT_CHAT), 'বস মনির');
      out.b = sends.map((s) => s.text); out.bProfile = readProfile('root'); }
    { const { sock, sends } = fakeSock(ROOT_USER);
      await myname(sock, ROOT_CHAT, dmMsg(ROOT_CHAT), '???');
      out.c = sends.map((s) => s.text); out.cProfile = readProfile('root'); }
    { const { sock, sends } = fakeSock(ROOT_USER);
      await myname(sock, '8801799999999@s.whatsapp.net', dmMsg('8801799999999@s.whatsapp.net'), 'Hacker');
      out.d = sends.map((s) => s.text); }
    { const { sock, sends } = fakeSock(SUB_USER);
      await myname(sock, SUB_CHAT, dmMsg(SUB_CHAT), 'Sub Boss');
      out.e = sends.map((s) => s.text); out.eProfile = readProfile('8801700000000'); }
    { const { sock, sends } = fakeSock(ROOT_USER);
      await myname(sock, SUB_CHAT, dmMsg(SUB_CHAT), 'Sub Boss');
      out.f = sends.map((s) => s.text); }
    { const { sock, sends } = fakeSock(SUB_USER);
      await myname(sock, SUB_CHAT, dmMsg(SUB_CHAT), 'Prime Monir');
      out.g = sends.map((s) => s.text); out.gProfile = readProfile('8801700000000'); }
    out.logs = logs;
    fs.writeSync(1, JSON.stringify(out));
    process.exit(0);
})();
`;
    const res = spawnSync(process.execPath, ['-e', script], {
        cwd: childDir, env: { ...process.env, CI: 'true' },
        timeout: 60000, encoding: 'utf8', maxBuffer: 1024 * 1024
    });
    try { fs.rmSync(childDir, { recursive: true, force: true }); } catch {}
    assert.equal(res.status, 0, `child exit ${res.status} (error: ${res.error?.message || ''}): ${(res.stderr || '').slice(0, 500)}`);
    const out = JSON.parse(res.stdout);
    assert.match(out.a[0], /বর্তমান নাম/, 'আর্গুমেন্ট ছাড়া বর্তমান নাম দেখায়');
    assert.ok(out.a[0].includes('—'), 'এখনো নাম সেট হয়নি');
    assert.match(out.b[0], /সেভ হয়েছে/, 'root নিজের নাম বদলাতে পারে');
    assert.ok(out.b[0].includes('বস মনির'));
    assert.equal(out.bProfile, 'বস মনির', 'প্রোফাইল ফাইলে সেভ হয়েছে');
    assert.match(out.c[0], /গ্রহণযোগ্য নয়/, 'অবৈধ নাম বাতিল');
    assert.equal(out.cProfile, 'বস মনির', 'বাতিলে আগের নাম অটুট');
    assert.match(out.d[0], /অনুমতি নেই/, 'অচেনা প্রেরক deny');
    assert.match(out.e[0], /সেভ হয়েছে/, 'sub-owner নিজের tenant-এ নাম বদলাতে পারে');
    assert.equal(out.eProfile, 'Sub Boss');
    assert.match(out.f[0], /অনুমতি নেই/, 'sub-owner root-tenant-এ নাম বদলাতে পারে না (UID mismatch)');
    assert.match(out.g[0], /গ্রহণযোগ্য নয়/, 'non-root সুরক্ষিত root-নাম নিতে পারে না');
    assert.equal(out.gProfile, 'Sub Boss', 'সুরক্ষিত-নাম বাতিলে আগের নাম অটুট');
});

// ---------- count + wiring ----------

test('S28 wiring: ৩২৩ ফাইল (v8.0 U13: .sgit +1; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323) + UID-স্কোপ ওয়্যারিং আছে', () => {
    const files = fs.readdirSync(path.join(APP_ROOT, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, 'commands/ ৩২৩ ফাইল (.myname-সহ; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession + 21 Nobita (Shotfix J) + 6 M unlocker (Shotfix 13); Google APIs: +3 = 307 − 1 (v7.5 U1: song.js বাদ) = 306; v8.0 U13: .sgit +1 = 307; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323)');
    assert.ok(files.includes('myname.js'), '.myname ফাইল আছে');
    const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
    assert.match(read('lib/buttonToken.js'), /uid_mismatch/, 'verify-তে UID-চেক');
    assert.match(read('lib/buttonEngine.js'), /clickerUid/, 'verify-সাইটে ক্লিককারীর UID');
    assert.match(read('lib/buttonEngine.js'), /ownerUid \? '' :/, 'sign-সাইটে jidScope → UID-স্কোপ');
    assert.match(read('commands/myname.js'), /resolveUidForMessage/, '.myname UID-গেট');
    assert.match(read('commands/myname.js'), /setOwnerDisplayName/, '.myname setter');
});
