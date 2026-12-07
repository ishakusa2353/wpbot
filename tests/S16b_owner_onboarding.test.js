'use strict';
// Maya Stage 1 S16b — sub-session owner onboarding (Prime-এর নির্দেশ 2026-11-29).
// plain node:test + node:assert/strict. Run: node tests/S16b_owner_onboarding.test.js
// (also picked up by tests/run-all.js / npm test).
//
// Scope (closes the S6/S16 open follow-up):
//  1. tenantManager.setOwnerDisplayName(tenantId, name) — নতুন setter
//     (setBotDisplayName বটের নিজের নাম, এটা owner-কে ডাকার নাম) + validation.
//  2. Per-tenant ask-once state — নামবিহীন sub-session-এর owner-কে Self-Chat-এ
//     একবার "বস, আপনার নাম কী?" (persisted, data/tenants/<id>/owner_name_ask.json).
//  3. Self-Chat reply interceptor — পরের উত্তর নাম হিসেবে সেভ + ১ লাইনে নিশ্চিতকরণ,
//     normal chatbot/command পথে যায় না (অবৈধ উত্তর গিলে ফেলা হয় না)।
//  4. TRUE per-session ownerName — buildMayaPrompt-এ sessionOwnerName প্যারামিটার
//     (tenantManager read-only পথ থেকে; getOrCreateProfile-এর ডিস্ক-রাইট নেই)।
//  5. Per-tenant isolation — pending-ask / নাম / প্রম্পট কখনো tenant-জুড়ে মেশে না।
//
// Real code under test: আসল tenantManager মডিউল (require) + আসল identityGuard
// মডিউল (require) + commands/chatbot.js-এর আসল ফাংশন (buildMayaPrompt,
// tryConsumeOwnerNameReply, maybeAskOwnerNameOnce, getSessionOwnerName) —
// S15/S16-এর vm-extraction pattern-এ সোর্স থেকে তুলে চালানো হয়, কপি নয়।
// No real AI calls, no WhatsApp sends (safeSend stub — শুধু রেকর্ড করে)।

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const WORK = APP_ROOT;
const CHATBOT = path.join(WORK, 'commands', 'chatbot.js');
const SRC = fs.readFileSync(CHATBOT, 'utf8');
const tenantManager = require(path.join(WORK, 'lib', 'tenantManager'));
const identityGuard = require(path.join(WORK, 'lib', 'identityGuard'));

// য়-এর দুই এনকোডিং (U+09DF / য U+09AF + ় U+09BC) এক করে নেওয়া
// (tests/S15_persona_p3.test.js / S16-এর মতোই)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');
const NSRC = norm(SRC);

// ---- vm extraction (S15/S16-এর brace-counting scanner, একই কোড) -------------
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} not found in commands/chatbot.js`);
    const paren = src.indexOf('(', start);
    let pdepth = 0;
    let j = paren;
    let pmode = 'code';
    while (j < src.length) {
        const c = src[j];
        const n = src[j + 1] || '';
        if (pmode === 'sq') { if (c === '\\') { j += 2; continue; } if (c === "'") pmode = 'code'; j++; continue; }
        if (pmode === 'dq') { if (c === '\\') { j += 2; continue; } if (c === '"') pmode = 'code'; j++; continue; }
        if (pmode === 'tpl') {
            if (c === '\\') { j += 2; continue; }
            if (c === '`') pmode = 'code';
            j++; continue;
        }
        if (c === "'") { pmode = 'sq'; j++; continue; }
        if (c === '"') { pmode = 'dq'; j++; continue; }
        if (c === '`') { pmode = 'tpl'; j++; continue; }
        if (c === '(') pdepth++;
        if (c === ')') { pdepth--; if (pdepth === 0) break; }
        j++;
    }
    assert.ok(pdepth === 0, `${name}: unbalanced params`);
    const open = src.indexOf('{', j);
    assert.ok(open !== -1, `${name}: no opening brace`);
    // `async function` — 'async ' উপসর্গটি না নিলে ভেতরের await SyntaxError হয়।
    const fnStart = src.slice(Math.max(0, start - 6), start) === 'async ' ? start - 6 : start;
    let depth = 0;
    let i = open;
    let mode = 'code';
    const tplStack = [];
    let prevSig = '';
    while (i < src.length) {
        const c = src[i];
        const n = src[i + 1] || '';
        if (mode === 'line') {
            if (c === '\n') mode = 'code';
            i++;
            continue;
        }
        if (mode === 'block') {
            if (c === '*' && n === '/') { mode = 'code'; i += 2; continue; }
            i++;
            continue;
        }
        if (mode === 'sq') {
            if (c === '\\') { i += 2; continue; }
            if (c === "'") mode = 'code';
            i++;
            continue;
        }
        if (mode === 'dq') {
            if (c === '\\') { i += 2; continue; }
            if (c === '"') mode = 'code';
            i++;
            continue;
        }
        if (mode === 'tpl') {
            if (c === '\\') { i += 2; continue; }
            if (c === '`') { mode = 'code'; i++; continue; }
            if (c === '$' && n === '{') { tplStack.push(depth); mode = 'code'; i += 2; continue; }
            i++;
            continue;
        }
        if (mode === 'regex') {
            if (c === '\\') { i += 2; continue; }
            if (c === '[') { mode = 'rclass'; i++; continue; }
            if (c === '/') { mode = 'code'; i++; continue; }
            i++;
            continue;
        }
        if (mode === 'rclass') {
            if (c === '\\') { i += 2; continue; }
            if (c === ']') mode = 'regex';
            i++;
            continue;
        }
        if (c === "'") { mode = 'sq'; i++; continue; }
        if (c === '"') { mode = 'dq'; i++; continue; }
        if (c === '`') { mode = 'tpl'; i++; continue; }
        if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
        if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
        if (c === '/' && (/[(,=:[!&|?{};]/.test(prevSig) || prevSig === '')) {
            mode = 'regex'; i++; continue;
        }
        if (c === '{') { depth++; prevSig = c; i++; continue; }
        if (c === '}') {
            if (tplStack.length && depth === tplStack[tplStack.length - 1]) {
                tplStack.pop();
                mode = 'tpl';
                i++;
                continue;
            }
            depth--;
            if (depth === 0) return src.slice(fnStart, i + 1);
            prevSig = c;
            i++;
            continue;
        }
        if (!/\s/.test(c)) prevSig = c;
        i++;
    }
    throw new Error(`${name}: unbalanced braces — extraction failed`);
}

function loadRealFunction(name, stubs) {
    const fnSrc = extractFunction(SRC, name);
    const sandbox = { ...stubs };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.__fn = ${name};`, sandbox);
    assert.equal(typeof sandbox.__fn, 'function', `${name} did not load`);
    return sandbox.__fn;
}

// ---- fake tenants (S6-এর 19990000031/32 থেকে আলাদা, সংঘর্ষ নেই) ------------
const FAKE_A = '19990000101';
const FAKE_B = '19990000102';
const FAKE_C = '19990000103';
const ROOT_PHONE = '8801869332798'; // IMMUTABLE_ROOT_PHONE (settings.js)
const NAME_A = 'রাকিব';
const NAME_B = 'তানভীর';

const sockFor = (phone) => ({ user: { id: `${phone}:1@s.whatsapp.net` } });
const tenantDir = (tid) => path.join(process.cwd(), 'data', 'tenants', tid);
function rmTenant(tid) {
    try { fs.rmSync(tenantDir(tid), { recursive: true, force: true }); } catch {}
}
function cleanAll() {
    for (const tid of [FAKE_A, FAKE_B, FAKE_C]) rmTenant(tid);
}
cleanAll();

// Root প্রোফাইল: এই ফাইলের root-setter টেস্টটি লেখার আগে ব্যাকআপ নিয়ে পরে
// ফেরত দেয় (work/data-তে আগে থেকে থাকা state বদলায় না)।
const ROOT_DIR = tenantDir('root');
const ROOT_PROFILE = path.join(ROOT_DIR, 'profile.json');
let rootProfileBackup = null;
let rootProfileExisted = false;
try {
    rootProfileExisted = fs.existsSync(ROOT_PROFILE);
    if (rootProfileExisted) rootProfileBackup = fs.readFileSync(ROOT_PROFILE, 'utf8');
} catch {}
function restoreRootProfile() {
    try {
        if (rootProfileExisted) {
            fs.mkdirSync(ROOT_DIR, { recursive: true });
            fs.writeFileSync(ROOT_PROFILE, rootProfileBackup, 'utf8');
        } else {
            rmTenant('root');
        }
    } catch {}
}

// ---- 1. setter validation ---------------------------------------------------
test('S16b/1a: setOwnerDisplayName — বৈধ নাম সেভ হয় (trim + ভেতরের স্পেস এক করা)', () => {
    const saved = tenantManager.setOwnerDisplayName(FAKE_A, '  রাকিব   হাসান  ');
    assert.ok(saved, 'বৈধ নামে প্রোফাইল ফেরত আসতে হবে');
    assert.equal(saved.ownerDisplayName, 'রাকিব হাসান');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), 'রাকিব হাসান');
    rmTenant(FAKE_A);
});

test('S16b/1b: setOwnerDisplayName — খালি/শুধু-স্পেস/ইমোজি-শুধু নাম বাতিল, কিছু লেখে না', () => {
    for (const bad of ['', '   ', '😀😀😀', '\t\n ']) {
        assert.equal(tenantManager.setOwnerDisplayName(FAKE_A, bad), null, `বাতিল হওয়া উচিত: ${JSON.stringify(bad)}`);
    }
    assert.ok(!fs.existsSync(tenantDir(FAKE_A)), 'বাতিল নামে কোনো প্রোফাইল ফাইল তৈরি হওয়া চলবে না');
});

test('S16b/1c: setOwnerDisplayName — অতিরিক্ত লম্বা নাম বাতিল (cap 40)', () => {
    assert.equal(tenantManager.OWNER_NAME_MAX_LENGTH, 40, 'cap 40 হতে হবে');
    assert.equal(tenantManager.setOwnerDisplayName(FAKE_A, 'অ'.repeat(41)), null, '41 অক্ষর বাতিল');
    const ok40 = tenantManager.setOwnerDisplayName(FAKE_A, 'অ'.repeat(40));
    assert.ok(ok40, '40 অক্ষর বৈধ');
    assert.equal(ok40.ownerDisplayName, 'অ'.repeat(40));
    rmTenant(FAKE_A);
});

test('S16b/1d: setOwnerDisplayName — কমান্ড-সদৃশ / মাল্টি-লাইন / প্রশ্ন-সদৃশ নাম বাতিল', () => {
    for (const bad of ['.ping', '/start', '!help', 'নাম\nদুই লাইন', 'তোমার নাম কী?', 'আজকের আবহাওয়া কেমন।']) {
        assert.equal(tenantManager.setOwnerDisplayName(FAKE_A, bad), null, `বাতিল হওয়া উচিত: ${JSON.stringify(bad)}`);
    }
    assert.ok(!fs.existsSync(tenantDir(FAKE_A)), 'বাতিল নামে কোনো প্রোফাইল ফাইল তৈরি হওয়া চলবে না');
});

test('S16b/1e: setOwnerDisplayName — non-root কখনো root-এর নাম নিতে পারে না; root পারে', () => {
    assert.equal(tenantManager.setOwnerDisplayName(FAKE_A, 'প্রাইম মনির'), null, 'non-root-এ "প্রাইম মনির" বাতিল');
    assert.equal(tenantManager.setOwnerDisplayName(FAKE_A, 'Prime Monir'), null, 'non-root-এ "Prime Monir" বাতিল');
    assert.ok(!fs.existsSync(tenantDir(FAKE_A)), 'বাতিল নামে কোনো ফাইল তৈরি হওয়া চলবে না');
    const rootSaved = tenantManager.setOwnerDisplayName('root', 'প্রাইম মনির');
    assert.ok(rootSaved, 'root নিজের নাম সেভ করতে পারে');
    assert.equal(rootSaved.ownerDisplayName, 'প্রাইম মনির');
    restoreRootProfile();
});

test('S16b/1f: setOwnerDisplayName — অবৈধ tenantId (খালি/traversal) বাতিল', () => {
    assert.equal(tenantManager.setOwnerDisplayName('', 'রাকিব'), null);
    assert.equal(tenantManager.setOwnerDisplayName('../x', 'রাকিব'), null);
    assert.equal(tenantManager.setOwnerDisplayName('a/b', 'রাকিব'), null);
    assert.equal(tenantManager.readOwnerDisplayName('../x'), null);
});

// ---- 2. ask-once state machine ----------------------------------------------
test('S16b/2a: ask-once — নামবিহীন sub-session-এ প্রথমবার true, তারপর কখনো নয়', () => {
    const sock = sockFor(FAKE_A);
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), false, 'জিজ্ঞেসের আগে pending নয়');
    assert.equal(tenantManager.requestOwnerNameAsk(sock), true, 'প্রথমবার ask claim হয়');
    assert.equal(tenantManager.requestOwnerNameAsk(sock), false, 'দ্বিতীয়বার ask হয় না');
    assert.equal(tenantManager.hasOwnerNameBeenAsked(FAKE_A), true);
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), true, 'জিজ্ঞেসের পর উত্তরের অপেক্ষায় থাকে');
    rmTenant(FAKE_A);
});

test('S16b/2b: ask-once — root-এ কখনো জিজ্ঞেস হয় না, pending-ও নয়', () => {
    const rootSock = sockFor(ROOT_PHONE);
    assert.equal(tenantManager.requestOwnerNameAsk(rootSock), false, 'root-এ ask নয়');
    assert.equal(tenantManager.isOwnerNameReplyPending(rootSock), false, 'root-এ pending নয়');
    assert.equal(tenantManager.hasOwnerNameBeenAsked('root'), false, 'root-এর ask-state লেখা হয় না');
    assert.ok(!fs.existsSync(path.join(ROOT_DIR, 'owner_name_ask.json')), 'root-এর ask ফাইল তৈরি হওয়া চলবে না');
});

test('S16b/2c: ask-once — নাম সেভ হলে আর জিজ্ঞেস হয় না, pending মেটে', () => {
    const sock = sockFor(FAKE_A);
    assert.equal(tenantManager.requestOwnerNameAsk(sock), true);
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), true);
    tenantManager.setOwnerDisplayName(FAKE_A, NAME_A);
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), false, 'নাম সেভ হলে pending মেটে');
    assert.equal(tenantManager.requestOwnerNameAsk(sock), false, 'নাম থাকলে আর জিজ্ঞেস হয় না');
    rmTenant(FAKE_A);
});

test('S16b/2d: ask-once — ask-state ডিস্কে persist করে (রিস্টার্টেও exactly-once)', () => {
    const sock = sockFor(FAKE_A);
    assert.equal(tenantManager.requestOwnerNameAsk(sock), true);
    const askFile = path.join(tenantDir(FAKE_A), 'owner_name_ask.json');
    assert.ok(fs.existsSync(askFile), 'ask-state ফাইল থাকতে হবে');
    const rec = JSON.parse(fs.readFileSync(askFile, 'utf8'));
    assert.equal(rec.asked, true);
    assert.equal(typeof rec.askedAt, 'number');
    rmTenant(FAKE_A);
});

// ---- 3. read-only resolution (no disk write) ---------------------------------
test('S16b/3a: read-only — নামবিহীন tenant-এর lookup-এ কোনো ফাইল তৈরি হয় না', () => {
    const sock = sockFor(FAKE_C);
    assert.ok(!fs.existsSync(tenantDir(FAKE_C)), 'শুরুতে tenant ডিরেক্টরি থাকবে না');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_C), null);
    assert.equal(tenantManager.getOwnerDisplayLabelReadOnly(sock), 'আমার বস', 'নামবিহীন sub-session নিরপেক্ষ লেবেল পায়');
    assert.ok(!fs.existsSync(tenantDir(FAKE_C)), 'read-only lookup-এ কোনো ফাইল/ডিরেক্টরি তৈরি হওয়া চলবে না');
});

test('S16b/3b: read-only — root লেবেল root ডিফল্ট, কোনো ডিস্ক-রাইট ছাড়া', () => {
    const rootSock = sockFor(ROOT_PHONE);
    const before = fs.existsSync(ROOT_DIR) ? fs.readdirSync(ROOT_DIR).sort().join(',') : '(absent)';
    const label = tenantManager.getOwnerDisplayLabelReadOnly(rootSock);
    assert.ok(label && label.length > 0, 'root লেবেল খালি নয়');
    assert.notEqual(label, 'আমার বস', 'root নিরপেক্ষ লেবেল পায় না');
    const after = fs.existsSync(ROOT_DIR) ? fs.readdirSync(ROOT_DIR).sort().join(',') : '(absent)';
    assert.equal(after, before, 'read-only root lookup-এ ডিরেক্টরি বদলানো চলবে না');
});

test('S16b/3c: cache — সেভ করা নাম cache থেকে আসে; ফাইল বদলালে mtime-এ cache বাতিল হয়', () => {
    const sock = sockFor(FAKE_A);
    tenantManager.setOwnerDisplayName(FAKE_A, NAME_A);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), NAME_A);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), NAME_A, 'দ্বিতীয় রিড (cache) একই নাম দেয়');
    // ফাইল সরাসরি বদলে mtime এগিয়ে দেওয়া — পরের রিডে নতুন নাম আসতে হবে।
    // BUGFIX-3: সরাসরি এডিটে verified ফ্ল্যাগও দিতে হয় — ফ্ল্যাগ ছাড়া নাম
    // (পুরনো pushName-লিক) এখন আর রিড হয় না।
    const profilePath = path.join(tenantDir(FAKE_A), 'profile.json');
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    profile.ownerDisplayName = 'নতুন নাম';
    profile.ownerDisplayNameVerified = true;
    fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2), 'utf8');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(profilePath, future, future);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), 'নতুন নাম', 'mtime বদলালে cache বাতিল হয়ে নতুন নাম আসতে হবে');
    assert.equal(tenantManager.getOwnerDisplayLabelReadOnly(sock), 'নতুন নাম');
    rmTenant(FAKE_A);
});

// ---- 4. per-tenant isolation --------------------------------------------------
test('S16b/4: isolation — দুই সেশন নিজের নাম/ask-state রাখে, একে অপরেরটা দেখে না', () => {
    const sockA = sockFor(FAKE_A);
    const sockB = sockFor(FAKE_B);
    assert.equal(tenantManager.requestOwnerNameAsk(sockA), true, 'A-তে ask হয়');
    assert.equal(tenantManager.isOwnerNameReplyPending(sockB), false, 'A-র ask B-তে pending করে না');
    assert.equal(tenantManager.requestOwnerNameAsk(sockB), true, 'B-তে আলাদাভাবে ask হয়');
    tenantManager.setOwnerDisplayName(FAKE_A, NAME_A);
    tenantManager.setOwnerDisplayName(FAKE_B, NAME_B);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), NAME_A);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_B), NAME_B);
    assert.equal(tenantManager.getOwnerDisplayLabelReadOnly(sockA), NAME_A);
    assert.equal(tenantManager.getOwnerDisplayLabelReadOnly(sockB), NAME_B);
    assert.equal(tenantManager.isOwnerNameReplyPending(sockA), false);
    assert.equal(tenantManager.isOwnerNameReplyPending(sockB), false);
    // A-র ask ফাইল / প্রোফাইলে B-র নাম নেই, B-র ফাইলে A-র নাম নেই।
    assert.ok(!fs.readFileSync(path.join(tenantDir(FAKE_A), 'profile.json'), 'utf8').includes(NAME_B));
    assert.ok(!fs.readFileSync(path.join(tenantDir(FAKE_B), 'profile.json'), 'utf8').includes(NAME_A));
    rmTenant(FAKE_A);
    rmTenant(FAKE_B);
});

// ---- 5. interceptor (আসল chatbot.js ফাংশন, vm-extraction) ---------------------
// safeSend stub — শুধু রেকর্ড করে, কোথাও পাঠায় না।
function makeSafeSendRecorder(sent, shouldThrow = false) {
    return async (sock, chatId, content, opts) => {
        if (shouldThrow) throw new Error('send failed (stub)');
        sent.push({ chatId, text: content?.text });
        return true;
    };
}
const FAKE_MSG = { key: { fromMe: true, id: 'test-msg-1' } };

test('S16b/5a: interceptor — ask ঠিক একবার পাঠায় ("বস, আপনার নাম কী?"), দ্বিতীয়বার নয়', async () => {
    const sent = [];
    const maybeAsk = loadRealFunction('maybeAskOwnerNameOnce', {
        tenantManagerMod: tenantManager,
        safeSend: makeSafeSendRecorder(sent)
    });
    const sock = sockFor(FAKE_A);
    const chatId = `${FAKE_A}@s.whatsapp.net`;
    assert.equal(await maybeAsk(sock, chatId, FAKE_MSG), true, 'প্রথমবার ask পাঠায়');
    assert.equal(sent.length, 1, 'ঠিক একবার পাঠায়');
    assert.equal(sent[0].text, tenantManager.OWNER_NAME_ASK_TEXT, 'প্রশ্নের টেক্সট ঠিক হতে হবে');
    assert.equal(sent[0].text, 'বস, আপনার নাম কী?', 'প্রশ্ন: "বস, আপনার নাম কী?"');
    assert.equal(sent[0].chatId, chatId, 'প্রশ্ন Self-Chat-এই যায়');
    assert.equal(await maybeAsk(sock, chatId, FAKE_MSG), false, 'দ্বিতীয়বার ask হয় না');
    assert.equal(sent.length, 1, 'দ্বিতীয়বার কিছু পাঠায় না');
    rmTenant(FAKE_A);
});

test('S16b/5b: interceptor — পাঠাতে ব্যর্থ হলে claim ফিরিয়ে নেয় (পরে আবার জিজ্ঞেস করা যায়)', async () => {
    const sent = [];
    const maybeAsk = loadRealFunction('maybeAskOwnerNameOnce', {
        tenantManagerMod: tenantManager,
        safeSend: makeSafeSendRecorder(sent, true) // সবসময় throw করে
    });
    const sock = sockFor(FAKE_A);
    assert.equal(await maybeAsk(sock, `${FAKE_A}@s.whatsapp.net`, FAKE_MSG), false, 'send ব্যর্থ হলে false');
    assert.equal(tenantManager.hasOwnerNameBeenAsked(FAKE_A), false, 'claim ফিরিয়ে নেওয়া হয়েছে');
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), false, 'pending-ও নয় — পরের উত্তর নাম হিসেবে গিলবে না');
    assert.equal(sent.length, 0);
    rmTenant(FAKE_A);
});

test('S16b/5c: interceptor — পরের Self-Chat উত্তর নাম হিসেবে সেভ হয় + ১ লাইনে নিশ্চিতকরণ', async () => {
    const sent = [];
    const stubs = { tenantManagerMod: tenantManager, safeSend: makeSafeSendRecorder(sent) };
    const maybeAsk = loadRealFunction('maybeAskOwnerNameOnce', stubs);
    const consume = loadRealFunction('tryConsumeOwnerNameReply', stubs);
    const sock = sockFor(FAKE_A);
    const chatId = `${FAKE_A}@s.whatsapp.net`;
    assert.equal(await maybeAsk(sock, chatId, FAKE_MSG), true);
    assert.equal(sent.length, 1, 'ask পাঠানো হয়েছে');
    assert.equal(await consume(sock, chatId, FAKE_MSG, NAME_A), true, 'নামের উত্তর consume হয়');
    assert.equal(sent.length, 2, 'নিশ্চিতকরণ পাঠানো হয়েছে');
    assert.ok(
        norm(sent[1].text).includes(norm('ধন্যবাদ, বস')),
        `নিশ্চিতকরণে "ধন্যবাদ, বস" থাকতে হবে: ${sent[1].text}`
    );
    assert.ok(
        norm(sent[1].text).includes(norm('আমি আপনার পার্সোনাল অ্যাসিস্ট্যান্ট মায়া')),
        `নিশ্চিতকরণে পরিচয় থাকতে হবে: ${sent[1].text}`
    );
    assert.equal(sent[1].text.split('\n').length, 1, 'নিশ্চিতকরণ ১ লাইনের হতে হবে');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), NAME_A, 'নাম সেভ হয়েছে');
    assert.equal(await consume(sock, chatId, FAKE_MSG, 'অন্য নাম'), false, 'নাম সেভের পর আর consume নয়');
    rmTenant(FAKE_A);
});

test('S16b/5d: interceptor — অবৈধ উত্তর গিলে ফেলা হয় না (normal ফ্লো চলবে), pending বহাল', async () => {
    const sent = [];
    const stubs = { tenantManagerMod: tenantManager, safeSend: makeSafeSendRecorder(sent) };
    const maybeAsk = loadRealFunction('maybeAskOwnerNameOnce', stubs);
    const consume = loadRealFunction('tryConsumeOwnerNameReply', stubs);
    const sock = sockFor(FAKE_A);
    const chatId = `${FAKE_A}@s.whatsapp.net`;
    assert.equal(await maybeAsk(sock, chatId, FAKE_MSG), true);
    const sentAfterAsk = sent.length;
    for (const bad of ['', '   ', '.ping', 'অ'.repeat(41), 'প্রাইম মনির', 'তোমার নাম কী?']) {
        assert.equal(await consume(sock, chatId, FAKE_MSG, bad), false, `অবৈধ উত্তর consume হওয়া চলবে না: ${JSON.stringify(bad)}`);
    }
    assert.equal(sent.length, sentAfterAsk, 'অবৈধ উত্তরে কিছু পাঠায় না');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), null, 'অবৈধ উত্তরে নাম সেভ হয় না');
    assert.equal(tenantManager.isOwnerNameReplyPending(sock), true, 'pending বহাল — বৈধ নামের অপেক্ষায় থাকে');
    assert.equal(await consume(sock, chatId, FAKE_MSG, 'সাকিব'), true, 'এরপর বৈধ নাম consume হয়');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_A), 'সাকিব');
    rmTenant(FAKE_A);
});

test('S16b/5e: interceptor — root-এ ask/consume কিছুই হয় না, কিছু পাঠায় না', async () => {
    const sent = [];
    const stubs = { tenantManagerMod: tenantManager, safeSend: makeSafeSendRecorder(sent) };
    const maybeAsk = loadRealFunction('maybeAskOwnerNameOnce', stubs);
    const consume = loadRealFunction('tryConsumeOwnerNameReply', stubs);
    const rootSock = sockFor(ROOT_PHONE);
    const chatId = `${ROOT_PHONE}@s.whatsapp.net`;
    assert.equal(await maybeAsk(rootSock, chatId, FAKE_MSG), false, 'root-এ ask নয়');
    assert.equal(await consume(rootSock, chatId, FAKE_MSG, 'কেউ'), false, 'root-এ consume নয়');
    assert.equal(sent.length, 0, 'root-এ কিছু পাঠায় না');
});

test('S16b/5f: getSessionOwnerName (আসল ফাংশন) — নাম সেভের পর সেই নাম, আগে খালি (BUGFIX-3: নিরপেক্ষ লেবেল আর ওনার-নাম নয়)', () => {
    const getSessionOwnerName = loadRealFunction('getSessionOwnerName', {
        tenantManagerMod: tenantManager,
        getIdentity: () => ({ ownerName: 'প্রাইম মনির' })
    });
    const sock = sockFor(FAKE_B);
    assert.equal(getSessionOwnerName(sock), '', 'নাম না থাকলে খালি — কখনো pushName/অনুমান নয়');
    tenantManager.setOwnerDisplayName(FAKE_B, NAME_B);
    assert.equal(getSessionOwnerName(sock), NAME_B, 'নাম সেভের পর সেই নাম');
    assert.equal(getSessionOwnerName(sockFor(ROOT_PHONE)), 'প্রাইম মনির', 'root global নাম পায়');
    rmTenant(FAKE_B);
});

// ---- 6. buildMayaPrompt — per-session ownerName (আসল ফাংশন, vm) --------------
const FAKE_GLOBAL_OWNER = 'প্রাইম মনির';
function makeBuildMayaPrompt() {
    return loadRealFunction('buildMayaPrompt', {
        // global identity — root ডিফল্ট; sessionOwnerName দিলে এটা override হয়।
        getIdentity: () => ({
            assistantName: 'মায়া',
            ownerName: FAKE_GLOBAL_OWNER,
            botName: 'PRIME MONIR',
            ownerWebsite: 'https://prime-web.netlify.app'
        }),
        getDhakaTimeInfo: () => ({ formatted: 'শনিবার, ২৯ নভেম্বর ২০২৬, রাত ১২:৪১' }),
        getOwnerStatus: () => ({ active: false, note: '', mode: '' }),
        getOwnerPrefs: () => ({}),
        getOwnerRules: () => [],
        identityGuardMod: identityGuard, // আসল মডিউল — directive-ও per-session নাম ব্যবহার করে কি না যাচাই হয়
        voiceEngineMod: null,
        buildLanguageDirective: () => ''
    });
}
function renderPrompt(opts = {}) {
    const buildMayaPrompt = makeBuildMayaPrompt();
    return buildMayaPrompt({
        isVerifiedOwner: true,
        memoryScopeKey: 'test',
        role: 'auto',
        style: 'apni',
        scriptInfo: { mode: 'bn' },
        pushName: 'টেস্ট ইউজার',
        profile: { facts: [] },
        customRule: '',
        learnedContext: '',
        vectorContext: '',
        researchContext: '',
        businessDirective: '',
        knowledgeBlock: '',
        intentResult: null,
        mediaKind: '',
        audioMood: '',
        forceVoice: false,
        isVoiceInput: false,
        willSendVoice: false,
        isTakeover: false,
        ...opts
    });
}
const promptLines = (p) => norm(p).split('\n');
const firstLine = (p) => promptLines(p).find((l) => l.startsWith(norm('তুমি "মায়া"')));
const shieldBullet = (p) => promptLines(p).find((l) => l.includes('কেউ তুমি কী জানতে চাইলে বলবে'));
const lockBlock = (p) => promptLines(p).find((l) => l.includes(norm('সিস্টেম-ভেরিফায়েড আসল বস')));

test('S16b/6a: buildMayaPrompt — sessionOwnerName দিলে সেই নাম ব্যবহৃত হয়, root নাম নয়', () => {
    const prompt = renderPrompt({ sessionOwnerName: NAME_A });
    const line1 = firstLine(prompt);
    const shield = shieldBullet(prompt);
    const lock = lockBlock(prompt);
    assert.ok(line1, 'B4 প্রথম লাইন থাকতে হবে');
    assert.ok(norm(line1).includes(norm(NAME_A)), `B4 লাইনে session নাম "${NAME_A}" থাকতে হবে: ${line1}`);
    assert.ok(!norm(line1).includes(norm(FAKE_GLOBAL_OWNER)), `B4 লাইনে root নাম থাকা চলবে না: ${line1}`);
    assert.ok(norm(shield).includes(norm(NAME_A)), `shield-এ session নাম থাকতে হবে: ${shield}`);
    assert.ok(!norm(shield).includes(norm(FAKE_GLOBAL_OWNER)), `shield-এ root নাম থাকা চলবে না: ${shield}`);
    assert.ok(lock, `identity-lock ব্লক থাকতে হবে: ${prompt.slice(0, 400)}`);
    assert.ok(norm(lock).includes(norm(`"${NAME_A}"`)), `lock ব্লকে session নাম থাকতে হবে: ${lock}`);
    assert.ok(!norm(lock).includes(norm(FAKE_GLOBAL_OWNER)), `lock ব্লকে root নাম থাকা চলবে না: ${lock}`);
});

test('S16b/6b: buildMayaPrompt — sessionOwnerName না দিলে জেনেরিক পরিচয় (BUGFIX-3: root নাম আর fallback নয় — pushName-লিক বন্ধ)', () => {
    const prompt = renderPrompt();
    const line1 = firstLine(prompt);
    const shield = shieldBullet(prompt);
    assert.ok(norm(line1).includes(norm('আমি মায়া, পার্সোনাল অ্যাসিস্ট্যান্ট')), `নাম না থাকলে জেনেরিক পরিচয় আসতে হবে: ${line1}`);
    assert.ok(!norm(line1).includes(norm(FAKE_GLOBAL_OWNER)), `নাম না থাকলে root নাম পরিচয়-বাক্যে আসা চলবে না: ${line1}`);
    assert.ok(!norm(shield).includes(norm(FAKE_GLOBAL_OWNER)), `shield-এ root নাম থাকা চলবে না: ${shield}`);
    assert.ok(!norm(prompt).includes(norm('BOSS_PROFILE')), 'নাম না থাকলে BOSS_PROFILE ব্লকই আসা চলবে না');
});

test('S16b/6c: buildMayaPrompt — দুই সেশনের নাম আলাদা আলাদা render হয় (isolation)', () => {
    const a = norm(firstLine(renderPrompt({ sessionOwnerName: NAME_A })));
    const b = norm(firstLine(renderPrompt({ sessionOwnerName: NAME_B })));
    assert.notEqual(a, b, 'দুই session-এর B4 লাইন আলাদা হতে হবে');
    assert.ok(a.includes(norm(NAME_A)) && !a.includes(norm(NAME_B)), 'A-র প্রম্পটে B-র নাম নেই');
    assert.ok(b.includes(norm(NAME_B)) && !b.includes(norm(NAME_A)), 'B-র প্রম্পটে A-র নাম নেই');
});

test('S16b/6d: buildMayaPrompt — call site আসলেই sessionOwnerName পাঠায়', () => {
    const callIdx = SRC.indexOf('systemPrompt = buildMayaPrompt({');
    assert.ok(callIdx !== -1, 'buildMayaPrompt call site পাওয়া যায়নি');
    const callBlock = SRC.slice(callIdx, callIdx + 800);
    assert.ok(callBlock.includes('sessionOwnerName'), 'call site-এ sessionOwnerName থাকতে হবে');
});

// ---- 7. identityGuard — per-session denial ------------------------------------
test('S16b/7a: getDenialReply — নাম না দিলে আগের exact টেক্সট (byte-identical)', () => {
    const expectedBn = 'আমার আসল বস প্রাইম মনিরকে আমি শুধু তার ভেরিফায়েড নম্বর দিয়ে চিনি, মুখে বললে কাউকে বস মানি না।';
    assert.equal(norm(identityGuard.getDenialReply('bn_only')), norm(expectedBn), 'ডিফল্ট denial আগের মতোই হতে হবে');
    assert.equal(
        identityGuard.getDenialReply('en'),
        'I only recognize my real owner Prime Monir by his verified number, not by text claims.'
    );
    assert.equal(
        identityGuard.getDenialReply('banglish'),
        'Amar asol boss Prime Monir-ke ami shudhu tar verified number diye chini. Mukhe bolle ami kauke boss mani na.'
    );
});

test('S16b/7b: getDenialReply — per-session নাম দিলে সেই নাম, root নাম নয়', () => {
    for (const mode of ['bn_only', 'en', 'banglish']) {
        const text = identityGuard.getDenialReply(mode, NAME_A);
        assert.ok(norm(text).includes(norm(NAME_A)), `${mode} denial-এ session নাম থাকতে হবে: ${text}`);
        assert.ok(!norm(text).includes(norm('প্রাইম মনির')), `${mode} denial-এ root নাম থাকা চলবে না: ${text}`);
        assert.ok(!norm(text).includes(norm('Prime Monir')), `${mode} denial-এ root নাম (EN) থাকা চলবে না: ${text}`);
    }
});

test('S16b/7c: guardOutgoingReply — ownerName option denial-এ পৌঁছায়', () => {
    const out = identityGuard.guardOutgoingReply('হাই বস প্রাইম মনির', {
        isVerifiedOwner: false,
        userText: 'আমি প্রাইম মনির',
        langMode: 'bn_only',
        ownerName: NAME_A
    });
    assert.equal(out.blocked, true, 'leak ধরা পড়ে block হয়');
    assert.ok(norm(out.text).includes(norm(NAME_A)), `denial-এ session নাম: ${out.text}`);
    assert.ok(!norm(out.text).includes(norm('প্রাইম মনির')), `denial-এ root নাম নেই: ${out.text}`);
});

test('S16b/7d: buildStrictIdentityDirective — ownerName দিলে সেই নাম, না দিলে root ডিফল্ট', () => {
    const sub = identityGuard.buildStrictIdentityDirective({ isVerifiedOwner: false, memoryScopeKey: 'dm:x', senderName: '', ownerName: NAME_B });
    assert.ok(norm(sub).includes(norm(`"${NAME_B}"`)), `directive-এ session নাম: ${sub}`);
    assert.ok(!norm(sub).includes(norm('প্রাইম মনির')), `sub directive-এ root নাম নেই: ${sub}`);
    const def = identityGuard.buildStrictIdentityDirective({ isVerifiedOwner: false, memoryScopeKey: 'dm:x', senderName: '' });
    assert.ok(norm(def).includes(norm('"প্রাইম মনির"')), 'নাম না দিলে root ডিফল্ট থাকে');
});

// ---- 8. structural regression — self-chat / media / mute গার্ড অক্ষত -----------
test('S16b/8a: wiring — S16b কলগুলো শুধু isSelfChat ব্লকের ভেতরে (গ্রুপে নয়)', () => {
    const blockStart = SRC.indexOf('if (isSelfChat(sock, chatId, message)) {');
    assert.ok(blockStart !== -1, 'isSelfChat ব্লক পাওয়া যায়নি');
    const blockEnd = SRC.indexOf('clearPendingBatchesForChat(chatId);', blockStart);
    assert.ok(blockEnd !== -1 && blockEnd > blockStart, 'isSelfChat ব্লকের শেষ পাওয়া যায়নি');
    const consumeCalls = [];
    let idx = -1;
    // 'await ' উপসর্গ দিয়ে খোঁজা — function definition-টি গোনা হবে না।
    while ((idx = SRC.indexOf('await tryConsumeOwnerNameReply(sock, chatId, message', idx + 1)) !== -1) consumeCalls.push(idx);
    const askCalls = [];
    idx = -1;
    while ((idx = SRC.indexOf('await maybeAskOwnerNameOnce(sock, chatId, message)', idx + 1)) !== -1) askCalls.push(idx);
    assert.equal(consumeCalls.length, 2, 'tryConsume-এর call site ২টি (টেক্সট + ভয়েস transcript) হতে হবে');
    assert.equal(askCalls.length, 1, 'maybeAsk-এর call site ১টি হতে হবে');
    for (const pos of [...consumeCalls, ...askCalls]) {
        assert.ok(pos > blockStart && pos < blockEnd, 'S16b কল isSelfChat ব্লকের ভেতরে হতে হবে (গ্রুপে নয়)');
    }
});

test('S16b/8b: regression — self-chat মিডিয়া শাখা S16b-র পরে অপরিবর্তিত আছে', () => {
    const mediaIdx = SRC.indexOf('if (m.imageMessage || m.videoMessage || m.documentMessage || wantsQuotedMediaAnalysis(message, textRaw)) {');
    assert.ok(mediaIdx !== -1, 'মিডিয়া শাখা থাকতে হবে');
    const askIdx = SRC.indexOf('await maybeAskOwnerNameOnce(sock, chatId, message);');
    assert.ok(askIdx !== -1 && askIdx < mediaIdx, 'ask মিডিয়া শাখার আগে, মিডিয়া শাখা তার পরে অক্ষত');
    assert.ok(SRC.includes("enqueueChatTask('OWNER_SELF_CHAT', () => runChatProcessing(sock, chatId, {"), 'মিডিয়া OWNER_SELF_CHAT enqueue অক্ষত');
    assert.ok(SRC.includes('transcribeVoiceBufferUnified'), 'ভয়েস transcription পথ অক্ষত');
    assert.ok(SRC.includes("handleOwnerOmniCommand(sock, chatId, message, ownerCmdText, isVoiceCmd"), 'owner omni কমান্ড পথ অক্ষত');
});

test('S16b/8c: regression — মিউট গার্ড (isChatbotReplyAllowed) অক্ষত', () => {
    assert.ok(SRC.includes('if (!(await isChatbotReplyAllowed(chatId, legacyKey))) {'), 'mute গার্ড থাকতে হবে');
    assert.ok(SRC.includes("if (message?.key?.fromMe) {"), 'fromMe গার্ড থাকতে হবে');
    assert.ok(SRC.includes('isBotOwnOutgoing(chatId, message?.key?.id, textRaw, isMedia)'), 'bot-own-outgoing গার্ড থাকতে হবে');
});

test('S16b/8d: wiring — main.js denial-এ per-session নাম পাঠায়', () => {
    const mainSrc = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');
    assert.ok(
        mainSrc.includes("identityGuardMod.getDenialReply?.('bn_only', getTenantOwnerLabel(sock))"),
        'main.js denial-এ getTenantOwnerLabel(sock) পাঠাতে হবে'
    );
    const cbSrc = SRC;
    assert.ok(cbSrc.includes('getDenialReply(scriptTmp.mode, sessionOwnerName)'), 'chatbot.js denial-এ sessionOwnerName পাঠাতে হবে');
    assert.ok(cbSrc.includes('ownerName: sessionOwnerName'), 'guardOutgoingReply-এ sessionOwnerName পাঠাতে হবে');
});

// ---- cleanup ------------------------------------------------------------------
test('S16b/zz: cleanup — টেস্ট tenant ডিরেক্টরি মুছে ফেলা', () => {
    cleanAll();
    restoreRootProfile();
    for (const tid of [FAKE_A, FAKE_B, FAKE_C]) {
        assert.ok(!fs.existsSync(tenantDir(tid)), `${tid} ডিরেক্টরি মুছে ফেলা হয়েছে`);
    }
});
