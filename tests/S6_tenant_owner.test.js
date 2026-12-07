'use strict';
/**
 * Maya Stage 1 S6 — tenantManager + ownerTrainer wiring (T-2, T-5).
 *
 * (a) C-15: root শনাক্তকরণে settings.isRootSuperOwner-ই primary; hardcoded
 *     fallback শুধু settings লোড ব্যর্থ হলে (vm-এ settings require ভেঙে
 *     যাচাই); settings লোড হয়েছে কিন্তু ফাংশন নেই → fail-closed (isRoot=false)।
 * (b) C-14: bootstrapFromHistory আসল Baileys shape-এ (m.key.fromMe +
 *     m.message.conversation) train করে; পুরোনো ভুল double-nested shape আর
 *     train করে না (regression); ephemeral/viewOnce wrapper খোলে; শেষ ৫০টি
 *     এন্ট্রির বেশি স্ক্যান করে না।
 * (c) ownerTrainer brain isolation per tenant (প্ল্যান §7 চেকলিস্ট b) —
 *     এক tenant-এর নোট/ফ্যাক্ট অন্য tenant-এর brain-এ লিক করে না।
 * (d) sessionManager.normalizePhone/normalizeLid export হয়েছে (T-2 dep)।
 * (e) main.js wiring — static + behavioural (vm-এ extract করা
 *     handleTenantProfileCommand): .myprofile/.mybot/.mybio/.mybrain শাখা
 *     §6 ITEM 6a গ্রুপ কিল-সুইচের পরে, owner-only (requireOwner), KNOWN_
 *     BUILTIN_CMDS-এ ৪টি নতুন নাম; fromMe প্যাসিভ-লার্নিং হুক আছে; নতুন
 *     কোডে owner-এর নাম literal হিসেবে নেই (dynamic ownerName)।
 * (f) কমান্ড-সংখ্যা: commands/ ফাইল 108 (অপরিবর্তিত) + ৪টি নতুন main.js
 *     শাখা = ১১২টি নামযুক্ত কমান্ড; KNOWN_BUILTIN_CMDS 76 → 80।
 *     [S7 আপডেট: .send/.contacts/.savecontact শাখা যোগ হয়েছে — KNOWN 80 → 82,
 *     মোট 112 → 115; e1/f assertion সেই অনুযায়ী আপডেট করা হয়েছে।]
 *     [S21 আপডেট: .bc শাখা যোগ হয়েছে — KNOWN 82 → 83, মোট 115 → 116;
 *     e1/f assertion সেই অনুযায়ী আপডেট করা হয়েছে।]
 *
 * Temp-dir isolation — tenantManager/ownerTrainer data পথ process.cwd()
 * থেকে বানায়, তাই require-এর আগেই chdir করতে হয়। এই ফাইল work/data/-তে
 * কিছু লেখে না।
 *
 * Run: node tests/S6_tenant_owner.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const after = require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');

const WORK = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');
const TENANT_MANAGER_SRC = fs.readFileSync(path.join(WORK, 'lib', 'tenantManager.js'), 'utf8');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s6-'));
process.chdir(TMP);

const tenantManager = require(path.join(WORK, 'lib', 'tenantManager'));
const ownerTrainer = require(path.join(WORK, 'lib', 'ownerTrainer'));
// NOTE: lib/sessionManager.js সরাসরি require করা যায় না — work/-এ node_modules
// নেই (chalk/pino/node-cache/@whiskeysockets/baileys অনুপস্থিত)। তাই (d)-তে
// vm-এ stubbed require দিয়ে আসল সোর্স লোড করে export যাচাই করা হয়।

after(() => {
    // cwd আগে WORK-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে ফেললে node:test
    // রানার cwd-রেজোলিউশনে আটকে যায় (hang)। S4-এর প্যাটার্নে এই সমস্যা
    // দেখা যায়নি, কিন্তু ownerTrainer/mayaCore চেইন লোড থাকলে hang হয়।
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

const ROOT_PHONE = '8801869332798';
const FAKE_A = '19990000031';
const FAKE_B = '19990000032';

function sockFor(phone) {
    return { user: { id: `${phone}:1@s.whatsapp.net`, name: '', verifiedName: '' } };
}
function fromMeMsg() { return { key: { fromMe: true } }; }

// ---------- (d) sessionManager normalize exports ----------

const SESSION_MANAGER_SRC = fs.readFileSync(path.join(WORK, 'lib', 'sessionManager.js'), 'utf8');

function loadSessionManagerVm() {
    const identityFn = (s) => s;
    const chalkStub = new Proxy({}, { get: () => identityFn });
    const pinoStub = () => ({ child: () => ({ info: () => {}, warn: () => {}, error: () => {} }), info: () => {}, warn: () => {}, error: () => {} });
    class NodeCacheStub { constructor() { this._m = new Map(); } get(k) { return this._m.get(k); } set(k, v) { this._m.set(k, v); return true; } del(k) { this._m.delete(k); } flushAll() { this._m.clear(); } }
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(WORK, 'lib'),
        __filename: path.join(WORK, 'lib', 'sessionManager.js'),
        process,
        Buffer,
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        require: (id) => {
            if (id === 'chalk') return chalkStub;
            if (id === 'pino') return pinoStub;
            if (id === 'node-cache') return NodeCacheStub;
            if (id === '@whiskeysockets/baileys') {
                return { default: () => ({}), useMultiFileAuthState: () => ({}), DisconnectReason: {}, jidDecode: () => null, jidNormalizedUser: (j) => j, makeCacheableSignalKeyStore: () => ({}), delay: async () => {} };
            }
            // settings: delegation প্রমাণের জন্য marker ফাংশন দেওয়া হয়
            if (id === '../settings') return { normalizePhone: (s) => `N:${s}`, normalizeLid: (s) => `L:${s}` };
            if (id === './waVersion') return { resolveWaVersion: () => ({}) };
            if (id === './lightweight_store') return {};
            if (id === './myfunc') return { smsg: () => ({}) };
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    // sessionManager সোর্সে `global.__MAYA_...` ব্যবহার হয় — vm context-এ
    // global স্বয়ংক্রিয়ভাবে থাকে না, নিজেকে point করতে হয়।
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SESSION_MANAGER_SRC, sandbox, { filename: 'sessionManager.vm.js' });
    return sandbox.module.exports;
}

test('S6/d: sessionManager.normalizePhone/normalizeLid exported (T-2 dep)', () => {
    // static: export ব্লকে দুটি নামই আছে
    const m = SESSION_MANAGER_SRC.match(/module\.exports = \{([\s\S]*?)\};/);
    assert.ok(m, 'module.exports পাওয়া যায়নি');
    assert.match(m[1], /normalizePhone/);
    assert.match(m[1], /normalizeLid/);
    // behavioural: আসল সোর্স vm-এ লোড করে — settings-এ delegate করে
    const sm = loadSessionManagerVm();
    assert.equal(typeof sm.normalizePhone, 'function');
    assert.equal(typeof sm.normalizeLid, 'function');
    assert.equal(sm.normalizePhone('8801'), 'N:8801');
    assert.equal(sm.normalizeLid('123@lid'), 'L:123@lid');
});

// ---------- (a) C-15 ----------

test('S6/a1: settings primary — root sock isRoot=true, sub sock isRoot=false', () => {
    const root = tenantManager.resolveTenantIdentity(sockFor(ROOT_PHONE));
    assert.equal(root.isRoot, true);
    assert.equal(root.tenantId, 'root');
    const sub = tenantManager.resolveTenantIdentity(sockFor(FAKE_A));
    assert.equal(sub.isRoot, false);
    assert.equal(sub.tenantId, FAKE_A);
});

function loadTenantManagerVm(mode) {
    const warns = [];
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(WORK, 'lib'),
        __filename: path.join(WORK, 'lib', 'tenantManager.js'),
        process,
        Buffer,
        console: { ...console, warn: (...a) => { warns.push(a.join(' ')); } },
        require: (id) => {
            if (id === '../settings') {
                if (mode === 'load-fail') throw new Error('mock settings load failure');
                if (mode === 'no-fn') return {};
                throw new Error('unexpected settings mode');
            }
            if (id === './sessionManager') return {};
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    vm.createContext(sandbox);
    vm.runInContext(TENANT_MANAGER_SRC, sandbox, { filename: 'tenantManager.vm.js' });
    return { tm: sandbox.module.exports, warns };
}

test('S6/a2: C-15 load-failure fallback — settings ভাঙলে শুধু তখনই hardcoded root মেলে, একবার warn', () => {
    const { tm, warns } = loadTenantManagerVm('load-fail');
    const root = tm.resolveTenantIdentity(sockFor(ROOT_PHONE));
    assert.equal(root.isRoot, true);
    assert.equal(root.tenantId, 'root');
    const sub = tm.resolveTenantIdentity(sockFor(FAKE_A));
    assert.equal(sub.isRoot, false);
    assert.equal(warns.length, 1, `fallback warn ঠিক একবার হওয়া উচিত, পাওয়া গেছে ${warns.length}`);
    assert.match(warns[0], /C-15/);
    // দ্বিতীয়বার fallback ব্যবহারে আর warn নয় (warn-once)
    tm.resolveTenantIdentity(sockFor(ROOT_PHONE));
    assert.equal(warns.length, 1);
});

test('S6/a3: C-15 fail-closed — settings লোড হয়েছে কিন্তু isRootSuperOwner নেই → isRoot=false', () => {
    const { tm, warns } = loadTenantManagerVm('no-fn');
    const root = tm.resolveTenantIdentity(sockFor(ROOT_PHONE));
    assert.equal(root.isRoot, false, 'settings লোড হয়েছে — hardcoded নম্বরে ভরসা করা যাবে না');
    assert.equal(root.tenantId, ROOT_PHONE);
    assert.equal(warns.length, 0, 'fail-closed পথে fallback warn হওয়া উচিত নয়');
});

// ---------- (b) C-14 ----------

test('S6/b1: C-14 bootstrapFromHistory আসল Baileys shape-এ train করে (ephemeral/viewOnce-সহ)', () => {
    const sock = sockFor(FAKE_A);
    ownerTrainer.clearBrain(sock);
    const before = ownerTrainer.loadBrain(sock).notes.length;
    const hist = [
        { key: { fromMe: true }, message: { conversation: 'বাস্তব হিস্টোরি নোট এক' } },
        { key: { fromMe: false }, message: { conversation: 'অন্যের মেসেজ — স্কিপ' } },
        { key: { fromMe: true }, message: { extendedTextMessage: { text: 'বাস্তব হিস্টোরি নোট দুই' } } },
        { key: { fromMe: true }, message: { conversation: '' } },
        { key: { fromMe: true }, message: { ephemeralMessage: { message: { conversation: 'বাস্তব হিস্টোরি নোট তিন' } } } },
        { key: { fromMe: true }, message: { viewOnceMessageV2: { message: { conversation: 'বাস্তব হিস্টোরি নোট চার' } } } },
        { key: { fromMe: true }, message: { conversation: '.ping' } },
    ];
    const res = ownerTrainer.bootstrapFromHistory(sock, { messages: hist });
    assert.equal(res.trained, 4, JSON.stringify(res));
    const afterNotes = ownerTrainer.loadBrain(sock).notes;
    assert.equal(afterNotes.length, before + 4);
    assert.ok(afterNotes.some((n) => n.text.includes('নোট তিন')));
    assert.ok(afterNotes.some((n) => n.text.includes('নোট চার')));
});

test('S6/b2: C-14 regression — পুরোনো ভুল double-nested shape আর train করে না', () => {
    const sock = sockFor(FAKE_A);
    ownerTrainer.clearBrain(sock);
    const wrongShape = [
        { message: { key: { fromMe: true }, message: { conversation: 'ভুল shape নোট এক' } } },
        { message: { key: { fromMe: true }, message: { conversation: 'ভুল shape নোট দুই' } } },
    ];
    const res = ownerTrainer.bootstrapFromHistory(sock, { messages: wrongShape });
    assert.equal(res.trained, 0, 'ভুল shape-এ 0 train হওয়া উচিত');
    assert.equal(ownerTrainer.loadBrain(sock).notes.length, 0);
});

test('S6/b3: C-14 bootstrap সর্বোচ্চ শেষ ৫০টি এন্ট্রি স্ক্যান করে', () => {
    const sock = sockFor(FAKE_A);
    ownerTrainer.clearBrain(sock);
    const hist = Array.from({ length: 60 }, (_, i) => ({
        key: { fromMe: true },
        message: { conversation: `বাল্ক নোট ${String(i).padStart(2, '0')} xyz` }
    }));
    const res = ownerTrainer.bootstrapFromHistory(sock, { messages: hist });
    assert.equal(res.trained, 50, JSON.stringify(res));
    const notes = ownerTrainer.loadBrain(sock).notes;
    assert.equal(notes.length, 50);
    assert.ok(!notes.some((n) => n.text.includes('বাল্ক নোট 00')), 'প্রথম ১০টি স্ক্যানের বাইরে থাকা উচিত');
    assert.ok(notes.some((n) => n.text.includes('বাল্ক নোট 59')));
});

// ---------- (c) brain isolation per tenant ----------

test('S6/c: ownerTrainer brain isolation — A-র নোট/ফ্যাক্ট B-তে লিক করে না', () => {
    const sockA = sockFor(FAKE_A);
    const sockB = sockFor(FAKE_B);
    ownerTrainer.clearBrain(sockA);
    ownerTrainer.clearBrain(sockB);
    ownerTrainer.trainFromSelfChat(sockA, fromMeMsg(), 'A-র গোপন পছন্দ হলো নীল রং', '');
    ownerTrainer.setFact(sockA, 'প্রিয় খাবার', 'A-র বিরিয়ানি');
    ownerTrainer.trainFromSelfChat(sockB, fromMeMsg(), 'B-র পছন্দ হলো সবুজ রং', '');
    const brainA = ownerTrainer.loadBrain(sockA);
    const brainB = ownerTrainer.loadBrain(sockB);
    assert.equal(brainA.tenantId, FAKE_A);
    assert.equal(brainB.tenantId, FAKE_B);
    assert.ok(brainA.notes.some((n) => n.text.includes('নীল')));
    assert.ok(!brainB.notes.some((n) => n.text.includes('নীল')), 'A-র নোট B-র brain-এ থাকা যাবে না');
    assert.ok(!brainA.notes.some((n) => n.text.includes('সবুজ')), 'B-র নোট A-র brain-এ থাকা যাবে না');
    assert.ok(brainA.facts.some((f) => f.key === 'প্রিয় খাবার'));
    assert.ok(!brainB.facts.some((f) => f.key === 'প্রিয় খাবার'), 'A-র ফ্যাক্ট B-র brain-এ থাকা যাবে না');
    const sumB = ownerTrainer.summarizeBrain(sockB);
    assert.ok(!sumB.includes('নীল') && !sumB.includes('বিরিয়ানি'), 'B-র summary-তে A-র তথ্য লিক করা যাবে না');
});

// ---------- (e) main.js wiring: static ----------

test('S6/e1: KNOWN_BUILTIN_CMDS-এ ৪টি নতুন কমান্ড, মোট 76 → 80 (+S7: .contacts/.savecontact → 82, +S21: .bc → 83, +S22: .banner → 84, +BUGFIX-3: .setname → 85, +HF5: মৃত .st/.status বাদ → 83, +HF7: মৃত .dcmd/.remind/.scrub/.tasks/.trigger/.removebg বাদ → 77)', () => {
    const m = MAIN_SRC.match(/const KNOWN_BUILTIN_CMDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    assert.ok(m, 'KNOWN_BUILTIN_CMDS পাওয়া যায়নি');
    const entries = m[1].match(/'\.[^']+'/g) || [];
    // S7 (T-4): '.contacts' + '.savecontact' যোগ হয়েছে ('.send' আগেই ছিল) → 80 → 82
    // S21: '.bc' যোগ হয়েছে → 82 → 83
    // S22: '.banner' যোগ হয়েছে → 83 → 84
    // BUGFIX-3: '.setname' যোগ হয়েছে → 84 → 85
    // HF5: মৃত '.st' + '.status' বাদ (কোনো ফাইল/শাখা নেই — শুধু তালিকায় ছিল) → 85 → 83
    // HF7: মৃত '.dcmd' + '.remind' + '.scrub' + '.tasks' + '.trigger' বাদ (একই কারণ) → 83 → 78
    // HF7: মৃত '.removebg' বাদ (ফাইল unresolvable — .exec এক্সপোর্ট) → 78 → 77
    assert.equal(entries.length, 77, `KNOWN_BUILTIN_CMDS 77 হওয়া উচিত, পাওয়া গেছে ${entries.length}`);
    for (const c of ['.myprofile', '.mybot', '.mybio', '.mybrain', '.setname']) {
        assert.ok(entries.includes(`'${c}'`), `${c} KNOWN_BUILTIN_CMDS-এ নেই`);
    }
    for (const c of ['.st', '.status', '.dcmd', '.remind', '.scrub', '.tasks', '.trigger', '.removebg']) {
        assert.ok(!entries.includes(`'${c}'`), `মৃত ${c} KNOWN_BUILTIN_CMDS-এ থাকা যাবে না`);
    }
});

test('S6/e2: dot-router শাখা §6 ITEM 6a গ্রুপ কিল-সুইচের পরে + owner-only', () => {
    const guardIdx = MAIN_SRC.indexOf('গ্রুপ মাস্টার কিল-সুইচ (.g off)');
    assert.ok(guardIdx > 0, '§6 কিল-সুইচ কমেন্ট পাওয়া যায়নি');
    const branchIdx = MAIN_SRC.indexOf("if (base === '.myprofile' || base === '.mybot'");
    assert.ok(branchIdx > guardIdx, 'নতুন শাখা ITEM 6a গার্ডের পরে থাকতে হবে');
    const branchBlock = MAIN_SRC.slice(branchIdx, branchIdx + 400);
    assert.match(branchBlock, /requireOwner\(false\)/, 'শাখাগুলো owner-only (requireOwner) হতে হবে');
    // BUGFIX-3: .setname-এর Tier-0/Tier-1 গেটের জন্য কল-সাইটে tier ফ্ল্যাগ পাস হয়।
    assert.match(MAIN_SRC, /handleTenantProfileCommand\(sock, chatId, message, base, args, senderId(, \{[^}]*\})?\)/);
});

test('S6/e3: fromMe প্যাসিভ-লার্নিং হুক আছে (T-5), isFromMe ব্লকের ভেতরে', () => {
    const fromMeIdx = MAIN_SRC.indexOf('if (isFromMe && !isSelf)');
    assert.ok(fromMeIdx > 0);
    const hookIdx = MAIN_SRC.indexOf('trainPassiveFromOwnerReply?.(sock, message, rawText, senderId)');
    assert.ok(hookIdx > fromMeIdx, 'প্যাসিভ হুক isFromMe ব্লকের ভেতরে থাকতে হবে');
});

test('S6/e4: S6-এর নতুন main.js কোডে owner-এর নাম literal হিসেবে নেই', () => {
    // S6 ব্লকগুলো: requires + getTenantOwnerLabel + handler + router শাখা + হুক।
    const slices = [];
    const reqIdx = MAIN_SRC.indexOf('STAGE 1 S6 (T-2, T-5) — per-tenant');
    slices.push(MAIN_SRC.slice(reqIdx, reqIdx + 600));
    const labelIdx = MAIN_SRC.indexOf('function getTenantOwnerLabel(sock)');
    slices.push(MAIN_SRC.slice(labelIdx, labelIdx + 900));
    const handlerIdx = MAIN_SRC.indexOf('async function handleTenantProfileCommand');
    slices.push(MAIN_SRC.slice(handlerIdx, handlerIdx + 6000));
    for (const s of slices) {
        assert.ok(!/প্রাইম মনির|Prime Monir|prime monir/i.test(s), 'নতুন কোডে owner-নাম literal থাকা যাবে না');
    }
    // KNOWN list-এ নতুন নামগুলো আছে কি না — e1-এ যাচাই হয়েছে।
});

// ---------- (e) main.js wiring: behavioural (vm-extracted handler) ----------

function loadHandlerVm() {
    const sent = [];
    const sandbox = {
        console,
        safeSend: async (sock, chatId, content) => {
            sent.push(typeof content?.text === 'string' ? content.text : '');
            return true;
        },
        // getTenantOwnerLabel-এর আসল রেজোলিউশন tenantManager দিয়ে আলাদাভাবে
        // যাচাই হয় (e5); এখানে handler-এর আচরণের জন্য স্থির লেবেল যথেষ্ট।
        getTenantOwnerLabel: () => 'টেস্ট বস',
        tenantManagerMod: tenantManager,
        ownerTrainerMod: ownerTrainer
    };
    const start = MAIN_SRC.indexOf('function maskPhoneForDisplay');
    const end = MAIN_SRC.indexOf('// ১৩. মূল মাস্টার মেসেজ হ্যান্ডলার');
    assert.ok(start > 0 && end > start, 'handler slice পাওয়া যায়নি');
    vm.createContext(sandbox);
    vm.runInContext(MAIN_SRC.slice(start, end), sandbox, { filename: 'handleTenantProfileCommand.vm.js' });
    assert.equal(typeof sandbox.handleTenantProfileCommand, 'function');
    return { handler: sandbox.handleTenantProfileCommand, sent };
}

test('S6/e5: handler behavioural — .myprofile/.mybot/.mybio/.mybrain + mask + auth', async () => {
    const { handler, sent } = loadHandlerVm();
    const sock = sockFor(FAKE_A);
    tenantManager.getOrCreateProfile(sock);
    ownerTrainer.clearBrain(sock);

    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.myprofile', '', '');
    assert.match(sent.at(-1), /টেস্ট বস-এর প্রোফাইল/);
    assert.match(sent.at(-1), new RegExp(FAKE_A.slice(0, 4)));
    assert.ok(!sent.at(-1).includes(FAKE_A), '.myprofile উত্তরে পুরো ফোন নম্বর থাকা যাবে না (মাস্কড)');

    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybot', '', '');
    assert.match(sent.at(-1), /বর্তমান ডিসপ্লে-নাম/);
    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybot', 'মায়া-টেস্ট', '');
    assert.match(sent.at(-1), /মায়া-টেস্ট/);
    assert.equal(tenantManager.getOrCreateProfile(sock).botDisplayName, 'মায়া-টেস্ট');

    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybot', '😀😀😀', '');
    assert.match(sent.at(-1), /সেট করা যায়নি/);
    assert.equal(tenantManager.getOrCreateProfile(sock).botDisplayName, 'মায়া-টেস্ট', 'ইমোজি-শুধু নাম পুরোনো নাম বদলাতে পারবে না');

    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybio', 'টেস্ট বায়ো লাইন', '');
    assert.match(sent.at(-1), /বায়ো সেভ হয়েছে/);
    assert.equal(tenantManager.getOrCreateProfile(sock).bio, 'টেস্ট বায়ো লাইন');

    ownerTrainer.trainFromSelfChat(sock, fromMeMsg(), 'হ্যান্ডলার টেস্ট নোট', '');
    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybrain', '', '');
    assert.match(sent.at(-1), /হ্যান্ডলার টেস্ট নোট/);
    await handler(sock, '1@s.whatsapp.net', fromMeMsg(), '.mybrain', 'clear', '');
    assert.match(sent.at(-1), /পরিষ্কার করা হয়েছে/);
    assert.equal(ownerTrainer.loadBrain(sock).notes.length, 0);

    // spoofed sender — fromMe=false + non-owner → প্রোফাইল আপডেটে অনুমতি নেই
    const spoofed = { key: { fromMe: false } };
    await handler(sock, '1@s.whatsapp.net', spoofed, '.mybot', 'হ্যাকার-নাম', '8801111111111@s.whatsapp.net');
    assert.match(sent.at(-1), /অনুমতি নেই/);
    assert.equal(tenantManager.getOrCreateProfile(sock).botDisplayName, 'মায়া-টেস্ট');
});

test('S6/e6: dynamic ownerName — sub-session-এ নাম না থাকলে নিরপেক্ষ লেবেল', () => {
    const label = tenantManager.getOwnerDisplayLabel(sockFor(FAKE_B));
    assert.equal(label, 'আমার বস');
    const rootLabel = tenantManager.getOwnerDisplayLabel(sockFor(ROOT_PHONE));
    assert.equal(typeof rootLabel, 'string');
    assert.ok(rootLabel.length > 0);
    assert.notEqual(rootLabel, 'আমার বস', 'root-এর লেবেল নিরপেক্ষ লেবেল হওয়া উচিত নয়');
});

// ---------- (f) command count ----------

test('S6/f: কমান্ড-সংখ্যা — commands/ 323 ফাইল (v8.0 U13: .sgit +1; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323) + ৪টি নতুন main.js শাখা = ১১৩ (+S7: ৩টি শাখা → ১১৬, +S21: .bc → ১১৭, +S22: .banner → ১১৮; D2-4: .myname ১০৯তম ফাইল; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + 21 Nobita + 6 M unlocker (Shotfix 13) = 304; Google APIs: +3 (.ytinfo/.ytchannel/.book) = 307 − 1 (v7.5 U1: song.js বাদ) = 306; v8.0 U13: .sgit +1 = 307; BUGFIX-3: .setname → KNOWN_BUILTIN ৮৫; HF5: মৃত .st/.status বাদ → ৮৩; HF7: মৃত ৬ বিল্টইন বাদ → ৭৭)', () => {
    const files = fs.readdirSync(path.join(WORK, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ ফাইল 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    const m = MAIN_SRC.match(/const KNOWN_BUILTIN_CMDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    const known = (m[1].match(/'\.[^']+'/g) || []).length;
    assert.equal(known, 77);
    // লগের জন্য (রিপোর্টে যাবে): 323 file-based + 11 main.js branch (S6: 4 + S7: .send/.contacts/.savecontact + S21: .bc + S22: .banner + BUGFIX-3: .setname + .getsession) = 333 distinct (branch-only 10 — .getsession-এর ফাইলও আছে)
    console.log(`[S6] command total: ${files.length} files + 11 main.js branches = ${files.length + 10}`);
});
