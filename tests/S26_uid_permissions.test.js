'use strict';
/**
 * Maya Final Directive §2 — S26 UID permissions tests (plan T-3).
 *
 * D2-2 অংশ (UID-রেজোলিউশন wiring, SHADOW — লগ মাত্র):
 *  - graphShadow: root-agree/missed/extra, live-owner বাকেট, same-uid
 *    মোড, never-throw, stats API।
 *  - Parity (সিদ্ধান্ত অপরিবর্তিত): settings.isSuperOwnerJid,
 *    main.isSessionOwnerIdentity, isOwner.resolveSenderOwnerTier,
 *    chatbot.isAuthorizedOwner — live-উত্তর আগের মতোই, পাশে shadow
 *    চেক চলে (stats-এ প্রমাণ)।
 *  - mayaCore.registerLidMapping learn-side: নতুন জোড়া গ্রাফে শেখে,
 *    root-জোড়া pending-কিউতে যায়, root-LID দ্বন্দ্ব শেখা হয় না।
 *  - Wiring (source-level): ৪টি wrapper + learn-হেল্পার আছে, প্রতিটি
 *    wrapper 'return live' করে।
 *
 * D2-3-এ এই ফাইলেই F-1..F-5 ফিক্সচার + requireOwner গ্রাফ-পুনঃচেষ্টা +
 * দ্বৈত-অ্যালার্ট পরীক্ষা যোগ হয়েছে — নিচে D2-3 সেকশন দেখো।
 * Plain node:test; tmpDir-isolation
 * (graph + pending-কিউ repo-তে লেখে না); CI=true আগেই সেট করা।
 */
process.env.CI = 'true';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const settings = require('../settings');
const isOwner = require('../lib/isOwner');
const graph = require('../lib/identityGraph');
const lock = require('../lib/superOwnerLock');
const shadow = require('../lib/graphShadow');
const retry = require('../lib/ownerGraphRetry');
const cutover = require('../lib/graphCutover');
const main = require('../main');
const chatbot = require('../commands/chatbot');
const settingsCommand = require('../commands/settings');
// mayaCore ইচ্ছাকৃতভাবে in-process require করা হয় না: registerLidMapping
// scheduleSaveJson-এর beforeExit-flush real data/-এ lid_map.json লেখে —
// learn-পরীক্ষা নিচে subprocess-এ চলে (cwd=tmpdir)।

const ROOT_PHONE = '8801869332798';
const ROOT_LID = '214401160331317@lid';
const SECOND_NUMBER = '8801700000000';
const BLOCKED_PHONE = '8801624235915';
const UNKNOWN_PHONE = '8801799999999';
const UNKNOWN_LID = '123456789012345@lid';
const NEW_ROOT_LID = '214401160331318@lid';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s26-'));
graph._setDataDirForTests(TMP_DIR);
lock._setDataDirForTests(TMP_DIR);
cutover._setDataDirForTests(TMP_DIR);
graph.loadGraph(); // ROOT-000 seed (tmp dir)
test.after(() => {
    // সতর্কতা: _resetForTests()/_resetDataDirForTests() ডেকো না — ওগুলো
    // DATA_DIR ডিফল্টে (work/data/) ফেরায়; main/chatbot-এর lingering
    // handle-এর পরের কোনো graph/lock-অ্যাক্সেস repo-তে ফাইল লিখত।
    // tmp dir মুছে দিলেই যথেষ্ট — lingering লেখা /tmp-এই যায়।
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const ROOT_SOCK = { user: { id: `${ROOT_PHONE}@s.whatsapp.net`, lid: ROOT_LID } };
function dmMessage(remoteJid, fromMe = false) {
    return { key: { remoteJid, fromMe } };
}
function resetShadow() { shadow._resetShadowStatsForTests(); }

// ---------- graphShadow unit ----------

test('S26 shadow 1: root-agree + non-root agree (live=false, graph null)', () => {
    resetShadow();
    const a = shadow.shadowCheck(ROOT_PHONE, { site: 't1', mode: 'root', live: true });
    assert.equal(a.agree, true);
    assert.equal(a.kind, 'agree');
    assert.equal(a.graphUid, 'ROOT-000');
    assert.equal(a.confidence, 'verified');
    const b = shadow.shadowCheck(UNKNOWN_PHONE, { site: 't1', mode: 'root', live: false });
    assert.equal(b.agree, true);
    assert.equal(b.graphUid, null);
    const st = shadow.getShadowStats();
    assert.equal(st.checks, 2);
    assert.equal(st.agree, 2);
    assert.equal(st.disagree, 0);
});

test('S26 shadow 2: root-missed → disagree + [GraphShadow] লগ', () => {
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => { logs.push(args.join(' ')); };
    try {
        resetShadow();
        const r = shadow.shadowCheck(ROOT_PHONE, { site: 't2', mode: 'root', live: false });
        assert.equal(r.agree, false);
        assert.equal(r.kind, 'root-missed');
        assert.equal(r.graphUid, 'ROOT-000');
        assert.ok(logs.some((l) => l.includes('[GraphShadow]') && l.includes('root-missed') && l.includes('t2')),
            'অমিলে এক লাইন লগ আসে');
        assert.equal(shadow.getShadowStats().rootMissed, 1);
    } finally {
        console.log = origLog;
    }
});

test('S26 shadow 3: root-extra → disagree (live root, গ্রাফে অচেনা)', () => {
    resetShadow();
    const r = shadow.shadowCheck(UNKNOWN_PHONE, { site: 't3', mode: 'root', live: true });
    assert.equal(r.agree, false);
    assert.equal(r.kind, 'root-extra');
    assert.equal(shadow.getShadowStats().rootExtra, 1);
    assert.equal(shadow.getShadowStats().disagree, 1);
});

test('S26 shadow 4: live-owner বাকেট — গ্রাফে ব্যক্তি / গ্রাফে অচেনা', () => {
    resetShadow();
    const created = graph.createPerson({ phones: [SECOND_NUMBER], lids: ['111111111111111@lid'] });
    assert.equal(created.ok, true);
    assert.equal(created.uid, 'USR-001');
    const a = shadow.shadowCheck(SECOND_NUMBER, { site: 't4', mode: 'root', live: false, liveIsOwner: true });
    assert.equal(a.agree, true, 'non-root + live-non-root = agree');
    assert.equal(shadow.getShadowStats().liveOwnerGraphPerson, 1);
    const b = shadow.shadowCheck(UNKNOWN_PHONE, { site: 't4', mode: 'root', live: false, liveIsOwner: true });
    assert.equal(b.agree, true);
    assert.equal(shadow.getShadowStats().liveOwnerGraphUnknown, 1);
    assert.equal(shadow.getShadowStats().disagree, 0, 'বাকেট অমিল নয়, লগ নয়');
});

test('S26 shadow 5: same-uid মোড — প্রেরক বনাম sock-পরিচয়', () => {
    resetShadow();
    const a = shadow.shadowCheck(dmMessage(`${ROOT_PHONE}@s.whatsapp.net`), { site: 't5', mode: 'same-uid', live: true, sock: ROOT_SOCK });
    assert.equal(a.agree, true);
    assert.equal(a.graphUid, 'ROOT-000');
    assert.equal(a.sockUid, 'ROOT-000');
    const b = shadow.shadowCheck(dmMessage(`${SECOND_NUMBER}@s.whatsapp.net`), { site: 't5', mode: 'same-uid', live: false, sock: ROOT_SOCK });
    assert.equal(b.agree, true, 'USR-প্রেরক বনাম ROOT-sock, live=false');
    assert.equal(b.graphUid, 'USR-001');
    const unknownSock = { user: { id: `${UNKNOWN_PHONE}@s.whatsapp.net` } };
    const c = shadow.shadowCheck(dmMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`), { site: 't5', mode: 'same-uid', live: true, sock: unknownSock });
    assert.equal(c.agree, false);
    assert.equal(c.kind, 'same-uid-live-only', 'live জানে, গ্রাফ জানে না — শেখার সংকেত');
});

test('S26 shadow 6: never-throw + stats API', () => {
    resetShadow();
    for (const bad of [null, undefined, '', {}, 123, { key: null }]) {
        const r = shadow.shadowCheck(bad, {});
        assert.equal(typeof r.agree, 'boolean');
    }
    const st = shadow.getShadowStats();
    assert.deepEqual(Object.keys(st).sort(), ['agree', 'checks', 'disagree', 'liveOwnerGraphPerson', 'liveOwnerGraphUnknown', 'rootExtra', 'rootMissed', 'skipped'].sort());
    assert.equal(st.checks, 6);
    resetShadow();
    assert.equal(shadow.getShadowStats().checks, 0);
});

// ---------- parity: সিদ্ধান্ত অপরিবর্তিত ----------

test('S26 parity 1: settings.isSuperOwnerJid — live-উত্তর + shadow চলে', () => {
    resetShadow();
    assert.equal(settings.isSuperOwnerJid(ROOT_PHONE), true);
    assert.equal(settings.isSuperOwnerJid(ROOT_LID), true);
    assert.equal(settings.isSuperOwnerJid(SECOND_NUMBER), false);
    assert.equal(settings.isSuperOwnerJid(BLOCKED_PHONE), false);
    assert.equal(settings.isSuperOwnerJid(UNKNOWN_LID), false);
    const st = shadow.getShadowStats();
    assert.ok(st.checks >= 5, 'প্রতিটি কলে shadow-চেক চলে');
    assert.equal(st.disagree, 0, 'কোনো অমিল নেই — গ্রাফ live-এর সাথে একমত');
});

test('S26 parity 2: main.isSessionOwnerIdentity — live-উত্তর + shadow চলে', () => {
    resetShadow();
    assert.equal(main.isSessionOwnerIdentity(`${ROOT_PHONE}@s.whatsapp.net`, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`), ROOT_SOCK), true);
    assert.equal(main.isSessionOwnerIdentity(`${SECOND_NUMBER}@s.whatsapp.net`, dmMessage(`${SECOND_NUMBER}@s.whatsapp.net`), ROOT_SOCK), false);
    assert.equal(main.isSessionOwnerIdentity('', dmMessage(`${ROOT_PHONE}@s.whatsapp.net`, true), ROOT_SOCK), true, 'fromMe + root-sock');
    const st = shadow.getShadowStats();
    assert.ok(st.checks >= 3);
    assert.equal(st.disagree, 0);
});

test('S26 parity 3: isOwner.resolveSenderOwnerTier — ৫ ক্ষেত্রে live-tier অটুট', async () => {
    resetShadow();
    const rootDm = await isOwner.resolveSenderOwnerTier(
        `${ROOT_PHONE}@s.whatsapp.net`, null, null, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`));
    assert.equal(rootDm.isRoot, true);
    assert.equal(rootDm.isOwner, true);
    assert.equal(rootDm.isBlocked, false);
    const rootLidDm = await isOwner.resolveSenderOwnerTier(
        ROOT_LID, null, null, dmMessage(ROOT_LID));
    assert.equal(rootLidDm.isRoot, true, 'LID-একা DM-তেও root');
    const secondDm = await isOwner.resolveSenderOwnerTier(
        `${SECOND_NUMBER}@s.whatsapp.net`, null, null, dmMessage(`${SECOND_NUMBER}@s.whatsapp.net`));
    assert.equal(secondDm.isRoot, false);
    assert.equal(secondDm.isOwner, false);
    assert.equal(secondDm.isBlocked, false);
    const blockedDm = await isOwner.resolveSenderOwnerTier(
        `${BLOCKED_PHONE}@s.whatsapp.net`, null, null, dmMessage(`${BLOCKED_PHONE}@s.whatsapp.net`));
    assert.equal(blockedDm.isBlocked, true);
    const unknownLidDm = await isOwner.resolveSenderOwnerTier(
        UNKNOWN_LID, null, null, dmMessage(UNKNOWN_LID));
    assert.equal(unknownLidDm.isRoot, false);
    assert.equal(unknownLidDm.isOwner, false, 'অচেনা LID fail-closed');
    const st = shadow.getShadowStats();
    assert.ok(st.checks >= 5);
    assert.equal(st.disagree, 0);
});

test('S26 parity 4: chatbot.isAuthorizedOwner — live-উত্তর + shadow চলে', async () => {
    resetShadow();
    assert.equal(await chatbot.isAuthorizedOwner(ROOT_SOCK, `${ROOT_PHONE}@s.whatsapp.net`, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`)), true);
    assert.equal(await chatbot.isAuthorizedOwner(ROOT_SOCK, `${UNKNOWN_PHONE}@s.whatsapp.net`, dmMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`)), false);
    // fromMe + non-root sock: live true (blocked নয়), গ্রাফে USR-ব্যক্তি।
    const secondSock = { user: { id: `${SECOND_NUMBER}@s.whatsapp.net`, lid: '111111111111111@lid' } };
    assert.equal(await chatbot.isAuthorizedOwner(secondSock, `${SECOND_NUMBER}@s.whatsapp.net`, dmMessage(`${SECOND_NUMBER}@s.whatsapp.net`, true)), true);
    const st = shadow.getShadowStats();
    assert.ok(st.checks >= 3);
    assert.equal(st.disagree, 0);
    assert.equal(st.liveOwnerGraphPerson, 1, 'fromMe non-root → live-owner-ব্যক্তি বাকেট');
});

// ---------- mayaCore learn-side (subprocess — cwd=tmpdir) ----------
// lib/mayaCore.js:631 process.on('beforeExit', flushAllPendingSaves):
// registerLidMapping-এর scheduleSaveJson ফ্লাশ হয়ে real data/-এ
// lid_map.json লিখত। তাই learn-পরীক্ষা subprocess-এ চলে — child-এর
// cwd tmpdir বলে DATA_DIR = tmpdir/data; flush-ও সেখানেই যায়।

test('S26 learn (subprocess): registerLidMapping — শেখা / root-কিউ / দ্বন্দ্ব', () => {
    const childDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s26c-'));
    const script = `
const fs = require('fs');
const path = require('path');
const WORK = ${JSON.stringify(APP_ROOT)};
const dir = path.join(process.cwd(), 'data');
// console.log ধরে রাখো — নইলে [GraphShadow] লাইন JSON-আউটপুটে মিশে যায়।
const childLogs = [];
console.log = (...a) => { childLogs.push(a.join(' ')); };
const graph = require(path.join(WORK, 'lib/identityGraph'));
const lock = require(path.join(WORK, 'lib/superOwnerLock'));
const core = require(path.join(WORK, 'lib/mayaCore'));
graph._setDataDirForTests(dir);
lock._setDataDirForTests(dir);
graph.loadGraph();
const created = graph.createPerson({ phones: ['8801700000000'], lids: ['111111111111111@lid'] });
const before = graph.resolveUid('222222222222222@lid');
core.registerLidMapping({ key: { remoteJid: '8801700000000@s.whatsapp.net', remoteJidAlt: '222222222222222@lid' } });
const learned = graph.resolveUid('222222222222222@lid');
const phoneBack = core.resolvePhone('222222222222222@lid');
core.registerLidMapping({ key: { remoteJid: '8801869332798@s.whatsapp.net', remoteJidAlt: '214401160331318@lid' } });
const queue = lock.getPendingRootLids();
const queuedEntry = queue.find((e) => e.lid === '214401160331318@lid') || null;
const rootLidInGraph = graph.resolveUid('214401160331318@lid');
const beforeLen = queue.length;
core.registerLidMapping({ key: { remoteJid: '8801799999999@s.whatsapp.net', remoteJidAlt: '214401160331317@lid' } });
const afterLen = lock.getPendingRootLids().length;
core.registerLidMapping({ key: { remoteJid: '8801700000000@s.whatsapp.net' } });
core.registerLidMapping({});
core.registerLidMapping(null);
const out = { createdUid: created.uid, before, learned, phoneBack, queuedEntry, rootLidInGraph, beforeLen, afterLen, unknownInGraph: graph.resolveUid('8801799999999'), logs: childLogs };
fs.writeSync(1, JSON.stringify(out));
process.exit(0);
`;
    const res = spawnSync(process.execPath, ['-e', script], {
        cwd: childDir, env: { ...process.env, CI: 'true' },
        timeout: 60000, encoding: 'utf8', maxBuffer: 1024 * 1024
    });
    try { fs.rmSync(childDir, { recursive: true, force: true }); } catch {}
    assert.equal(res.status, 0, `child exit ${res.status} (error: ${res.error?.message || ''}): ${(res.stderr || '').slice(0, 500)}`);
    const out = JSON.parse(res.stdout);
    assert.equal(out.before, null, 'শেখার আগে নতুন LID গ্রাফে নেই');
    assert.equal(out.createdUid, 'USR-001');
    assert.equal(out.learned?.uid, 'USR-001', 'নতুন জোড়া গ্রাফে শিখেছে');
    assert.equal(out.learned?.confidence, 'learned');
    assert.equal(out.phoneBack, SECOND_NUMBER, 'lidMap-এও জোড়া বসেছে');
    assert.ok(out.queuedEntry, 'শেখা root-LID কিউতে গেছে');
    assert.equal(out.queuedEntry.status, 'pending');
    assert.equal(out.queuedEntry.source, 'mayaCore-lid-map');
    assert.equal(out.rootLidInGraph, null, 'অনুমোদন ছাড়া গ্রাফে root-alias বাড়ে না');
    assert.equal(out.afterLen, out.beforeLen, 'root-LID দ্বন্দ্ব কিউতেও যায় না');
    assert.equal(out.unknownInGraph, null, 'দ্বন্দ্ব-ফোন গ্রাফে শেখা হয় না');
    assert.ok((out.logs || []).some((l) => l.includes('root-lid-conflict')), 'দ্বন্দ্বে [GraphShadow] লগ আসে');
});

// ---------- wiring (source-level) ----------

test('S26 wiring: ৪টি wrapper + learn-হেল্পার আছে, প্রতিটি return live করে', () => {
    const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
    const isOwnerSrc = read('lib/isOwner.js');
    assert.match(isOwnerSrc, /resolveSenderOwnerTierLive/, 'isOwner live-ফাংশন');
    assert.match(isOwnerSrc, /site: 'isOwner\.resolveSenderOwnerTier'/, 'isOwner shadow-সাইট');
    const mainSrc = read('main.js');
    assert.match(mainSrc, /isSessionOwnerIdentityLive/, 'main live-ফাংশন');
    assert.match(mainSrc, /mode: 'same-uid'/, 'main same-uid তুলনা');
    const settingsSrc = read('settings.js');
    assert.match(settingsSrc, /_isSuperOwnerJidLive/, 'settings live-মেথড');
    assert.match(settingsSrc, /site: 'settings\.isSuperOwnerJid'/, 'settings shadow-সাইট');
    const chatbotSrc = read('commands/chatbot.js');
    assert.match(chatbotSrc, /isAuthorizedOwnerLive/, 'chatbot live-ফাংশন');
    assert.match(chatbotSrc, /site: 'chatbot\.isAuthorizedOwner'/, 'chatbot shadow-সাইট');
    const coreSrc = read('lib/mayaCore.js');
    assert.match(coreSrc, /learnChangedLidPairsToGraph/, 'mayaCore learn-হেল্পার');
    assert.match(coreSrc, /queueLearnedRootLid/, 'mayaCore root-কিউ কল');
    // প্রতিটি wrapper live-মান ফেরত দেয় (সিদ্ধান্ত বদলায় না)।
    for (const [name, src] of [['isOwner', isOwnerSrc], ['main', mainSrc], ['settings', settingsSrc], ['chatbot', chatbotSrc]]) {
        assert.match(src, /return live;/, `${name} wrapper return live করে`);
    }
    assert.ok(fs.existsSync(path.join(APP_ROOT, 'lib', 'graphShadow.js')));
});

// ============================================================
// D2-3 — false-alert fix (requireOwner graph-retry + দ্বৈত-অ্যালার্ট বন্ধ)
// ============================================================
// ফিক্সচার-পরিচয় (D2-2-এর USR-001-এর পাশে, একই tmp গ্রাফে):
//  - D23_SECOND_PHONE: Prime-এর দ্বিতীয় নম্বর — approved ROOT-000 alias।
//  - NEW_ROOT_LID: approved শেখা root-LID (lid_map-eviction F-4-এর প্রতীক)।
//  - USR-002: dynamic-ভূমিকার verified ব্যক্তি (ফোন-পুনঃযাচাইয়ের সেতু)।
//  - USR-003: ভূমিকাহীন verified ব্যক্তি (negative control)।
//  - USR-004: learned-only ব্যক্তি (negative control — learned allow নয়)।

const D23_SECOND_PHONE = '8801711111111';
const D23_DYNAMIC_PHONE = '8801722222222';
const D23_DYNAMIC_LID = '333333333333333@lid';
const D23_PLAIN_PHONE = '8801733333333';
const D23_LEARNED_PHONE = '8801744444444';
const GROUP_JID = '120363000000000000@g.us';

const neverOwner = async () => false;

function fakeAlertSock() {
    const sends = [];
    return {
        sock: {
            user: { id: `${ROOT_PHONE}@s.whatsapp.net`, lid: ROOT_LID },
            sendMessage: async (jid, content) => {
                sends.push({ jid, text: content?.text || '' });
                return { key: { id: `mid-${sends.length}` } };
            }
        },
        sends
    };
}

test('S26 retry setup: D2-3 ফিক্সচার-ব্যক্তি গ্রাফে বসাও', () => {
    const a = graph.learnAlias('ROOT-000', D23_SECOND_PHONE, { source: 'test-approved', confidence: 'verified' });
    assert.equal(a.ok, true, 'দ্বিতীয় নম্বর ROOT-000-এ verified alias');
    const b = graph.learnAlias('ROOT-000', NEW_ROOT_LID, { source: 'test-approved', confidence: 'verified' });
    assert.equal(b.ok, true, 'approved শেখা root-LID ROOT-000-এ verified alias');
    const c2 = graph.createPerson({ phones: [D23_DYNAMIC_PHONE], lids: [D23_DYNAMIC_LID], roles: ['dynamic'], source: 'test' });
    assert.equal(c2.ok, true);
    assert.equal(c2.uid, 'USR-002');
    const c3 = graph.createPerson({ phones: [D23_PLAIN_PHONE], source: 'test' });
    assert.equal(c3.ok, true);
    assert.equal(c3.uid, 'USR-003');
    const c4 = graph.createPerson({ phones: [D23_LEARNED_PHONE], source: 'test', confidence: 'learned' });
    assert.equal(c4.ok, true);
    assert.equal(c4.uid, 'USR-004');
    assert.equal(graph.resolveUid(D23_LEARNED_PHONE)?.confidence, 'learned');
});

test('S26 retry F-1: দ্বিতীয় নম্বর (verified ROOT-000 alias) → allow, অ্যালার্ট ০', async () => {
    const r = await retry.retryOwnerViaGraph({
        message: dmMessage(`${D23_SECOND_PHONE}@s.whatsapp.net`),
        sock: ROOT_SOCK, senderId: `${D23_SECOND_PHONE}@s.whatsapp.net`,
        superOnly: false, liveOwnerCheck: neverOwner
    });
    assert.equal(r.allowed, true, 'live-গেট ব্যর্থ হলেও গ্রাফ root চেনে');
    assert.equal(r.via, 'graph-root-verified');
    assert.equal(r.uid, 'ROOT-000');
});

test('S26 retry F-2: LID-only DM (frozen root LID) → allow', async () => {
    const r = await retry.retryOwnerViaGraph({
        message: dmMessage(ROOT_LID),
        sock: ROOT_SOCK, senderId: ROOT_LID,
        superOnly: true, liveOwnerCheck: neverOwner
    });
    assert.equal(r.allowed, true);
    assert.equal(r.via, 'graph-root-verified');
});

test('S26 retry F-3: গ্রুপে LID-only participant (metadata timeout-অবস্থা) → allow', async () => {
    const groupMsg = { key: { remoteJid: GROUP_JID, participant: ROOT_LID, fromMe: false } };
    const r = await retry.retryOwnerViaGraph({
        message: groupMsg,
        sock: ROOT_SOCK, senderId: ROOT_LID,
        superOnly: false, liveOwnerCheck: neverOwner
    });
    assert.equal(r.allowed, true, 'গ্রুপ-metadata ছাড়াই participant-LID গ্রাফে মেলে');
});

test('S26 retry F-4: lid_map-evicted approved root-LID → allow', async () => {
    // lid_map-এ এই LID নেই (evicted) — গ্রাফেই একমাত্র কপি।
    const r = await retry.retryOwnerViaGraph({
        message: dmMessage(NEW_ROOT_LID),
        sock: ROOT_SOCK, senderId: NEW_ROOT_LID,
        superOnly: false, liveOwnerCheck: neverOwner
    });
    assert.equal(r.allowed, true);
    assert.equal(r.uid, 'ROOT-000');
});

test('S26 retry F-5: fromMe sender-মিল (sock-এ শুধু LID) → allow', async () => {
    const fromMeMsg = { key: { remoteJid: `${ROOT_PHONE}@s.whatsapp.net`, fromMe: true } };
    const lidOnlySock = { user: { lid: ROOT_LID } };
    const r = await retry.retryOwnerViaGraph({
        message: fromMeMsg,
        sock: lidOnlySock, senderId: '',
        superOnly: false, liveOwnerCheck: neverOwner
    });
    assert.equal(r.allowed, true, 'sock-LID থেকেই root চেনা যায়');
});

test('S26 retry negative: অচেনা / learned-only / ভূমিকাহীন / blocked → deny', async () => {
    const unknown = await retry.retryOwnerViaGraph({
        message: dmMessage(UNKNOWN_LID), sock: ROOT_SOCK, senderId: UNKNOWN_LID, liveOwnerCheck: neverOwner
    });
    assert.equal(unknown.allowed, false, 'অচেনা LID fail-closed');
    const learned = await retry.retryOwnerViaGraph({
        message: dmMessage(`${D23_LEARNED_PHONE}@s.whatsapp.net`), sock: ROOT_SOCK,
        senderId: `${D23_LEARNED_PHONE}@s.whatsapp.net`, liveOwnerCheck: neverOwner
    });
    assert.equal(learned.allowed, false, 'learned alias allow করে না (R-3)');
    assert.equal(learned.uid, 'USR-004');
    const plain = await retry.retryOwnerViaGraph({
        message: dmMessage(`${D23_PLAIN_PHONE}@s.whatsapp.net`), sock: ROOT_SOCK,
        senderId: `${D23_PLAIN_PHONE}@s.whatsapp.net`, liveOwnerCheck: neverOwner
    });
    assert.equal(plain.allowed, false, 'ভূমিকাহীন verified ব্যক্তি allow নয়');
    assert.equal(plain.uid, 'USR-003');
    const blocked = await retry.retryOwnerViaGraph({
        message: dmMessage(`${BLOCKED_PHONE}@s.whatsapp.net`), sock: ROOT_SOCK,
        senderId: `${BLOCKED_PHONE}@s.whatsapp.net`, liveOwnerCheck: async () => true
    });
    assert.equal(blocked.allowed, false, 'blocked প্রেরক — live true হলেও deny');
    assert.equal(blocked.reason, 'blocked');
    const empty = await retry.retryOwnerViaGraph({});
    assert.equal(empty.allowed, false, 'খালি ইনপুটে throw নয়, deny');
});

test('S26 retry bridge: verified dynamic USR → ফোন-পুনঃযাচাইয়ে allow; superOnly-তে deny', async () => {
    const dynamicCheck = async (jid) => String(jid || '').startsWith(D23_DYNAMIC_PHONE);
    const ok = await retry.retryOwnerViaGraph({
        message: dmMessage(D23_DYNAMIC_LID), sock: ROOT_SOCK, senderId: D23_DYNAMIC_LID,
        superOnly: false, liveOwnerCheck: dynamicCheck
    });
    assert.equal(ok.allowed, true, 'verified ফোন live-অথরিটিতে মেলে');
    assert.equal(ok.via, 'graph-phone-recheck');
    assert.equal(ok.uid, 'USR-002');
    assert.equal(ok.phone, D23_DYNAMIC_PHONE);
    const superOnly = await retry.retryOwnerViaGraph({
        message: dmMessage(D23_DYNAMIC_LID), sock: ROOT_SOCK, senderId: D23_DYNAMIC_LID,
        superOnly: true, liveOwnerCheck: dynamicCheck
    });
    assert.equal(superOnly.allowed, false, 'superOnly-তে dynamic-ফোন allow নয়');
});

test('S26 dual-alert: settingsCommand deny-তে অ্যালার্ট ০, deny-রিপ্লাই ১', async () => {
    const { sock, sends } = fakeAlertSock();
    const message = {
        key: { remoteJid: `${UNKNOWN_PHONE}@s.whatsapp.net`, fromMe: false },
        message: { conversation: '.settings' },
        pushName: 'Tester'
    };
    await settingsCommand(sock, `${UNKNOWN_PHONE}@s.whatsapp.net`, message);
    const denies = sends.filter((s) => s.jid === `${UNKNOWN_PHONE}@s.whatsapp.net`);
    const alerts = sends.filter((s) => s.jid === `${ROOT_PHONE}@s.whatsapp.net`);
    assert.equal(denies.length, 1, 'deny-রিপ্লাই একটাই যায়');
    assert.match(denies[0].text, /অ্যাক্সেস ডিনাইড/, 'deny-বার্তা অটুট');
    assert.equal(alerts.length, 0, 'দ্বিতীয় গেট আর অ্যালার্ট পাঠায় না (main-গেটেরটাই একমাত্র)');
    assert.equal(sends.length, 1, 'মোট send একটাই');
});

test('S26 dedupe: একই ব্যক্তি ফোন+LID-এ ব্যর্থ → ১ অ্যালার্ট (UID-কী)', async () => {
    const { sock, sends } = fakeAlertSock();
    const cmd = '.settings dedupe-uid-t1';
    const first = await isOwner.reportUnauthorizedAttempt(sock, {
        senderId: `${D23_DYNAMIC_PHONE}@s.whatsapp.net`, chatId: `${D23_DYNAMIC_PHONE}@s.whatsapp.net`,
        command: cmd, pushName: 'Dyn', reason: 'test'
    });
    assert.equal(first, true, 'প্রথম অ্যালার্ট যায়');
    assert.equal(sends.length, 1);
    const second = await isOwner.reportUnauthorizedAttempt(sock, {
        senderId: D23_DYNAMIC_LID, chatId: D23_DYNAMIC_LID,
        command: cmd, pushName: 'Dyn', reason: 'test'
    });
    assert.equal(second, false, 'একই ব্যক্তি LID-পরিচয়ে — UID-কীতে dedupe');
    assert.equal(sends.length, 1, 'দ্বিতীয় অ্যালার্ট যায় না');
    const other = await isOwner.reportUnauthorizedAttempt(sock, {
        senderId: `${D23_PLAIN_PHONE}@s.whatsapp.net`, chatId: `${D23_PLAIN_PHONE}@s.whatsapp.net`,
        command: cmd, pushName: 'Plain', reason: 'test'
    });
    assert.equal(other, true, 'অন্য ব্যক্তি (অন্য UID) অ্যালার্ট পায়');
    assert.equal(sends.length, 2);
});

test('S26 wiring D2-3: retry-কল অ্যালার্টের আগে + settings.js-এ অ্যালার্ট-কল নেই', () => {
    const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
    const mainSrc = read('main.js');
    const reqStart = mainSrc.indexOf('const requireOwner = async');
    assert.ok(reqStart > 0, 'requireOwner আছে');
    const reqEnd = mainSrc.indexOf('return await handleOwnerDashboard', reqStart);
    const reqBody = mainSrc.slice(reqStart, reqEnd > 0 ? reqEnd : reqStart + 3000);
    assert.ok(reqBody.includes('retryOwnerViaGraph'), 'requireOwner গ্রাফ-পুনঃচেষ্টা ডাকে');
    assert.ok(reqBody.indexOf('retryOwnerViaGraph') < reqBody.indexOf('reportUnauthorizedAttempt'),
        'পুনঃচেষ্টা অ্যালার্টের আগে');
    const chatbotSrc = read('commands/chatbot.js');
    const cbStart = chatbotSrc.indexOf('async function handleChatbotCommand');
    const cbBody = chatbotSrc.slice(cbStart, cbStart + 2500);
    assert.ok(cbBody.includes('retryOwnerViaGraph'), 'handleChatbotCommand পুনঃচেষ্টা ডাকে');
    assert.ok(cbBody.indexOf('retryOwnerViaGraph') < cbBody.indexOf('reportUnauthorizedAttempt'),
        'পুনঃচেষ্টা অ্যালার্টের আগে');
    const settingsCmdSrc = read('commands/settings.js');
    assert.ok(!/reportUnauthorizedAttempt\s*\(/.test(settingsCmdSrc),
        'commands/settings.js আর অ্যালার্ট ডাকে না');
    const isOwnerSrc = read('lib/isOwner.js');
    assert.match(isOwnerSrc, /senderUid/, 'reportUnauthorizedAttempt UID-কী');
    assert.ok(fs.existsSync(path.join(APP_ROOT, 'lib', 'ownerGraphRetry.js')));
});

// ---------- D2-5: cutover mechanism (shadow ডিফল্ট; ফ্লিপ নয়) ----------

const D25_DYN_PHONE = '8801722222222';
const D25_DYN_LID = '333333333333333@lid';
const D25_SES_PHONE = '8801766666666';
const D25_SES_LID = '666666666666666@lid';
const D25_ROLELESS_PHONE = '8801755555555';
const D25_ROLELESS_LID = '555555555555555@lid';

function freshCutoverDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s26c-'));
    graph._setDataDirForTests(dir);
    cutover._setDataDirForTests(dir);
    graph.loadGraph(); // ROOT-000 seed (fresh dir)
    const dyn = graph.createPerson({ phones: [D25_DYN_PHONE], lids: [D25_DYN_LID], roles: ['dynamic'] });
    const ses = graph.createPerson({ phones: [D25_SES_PHONE], lids: [D25_SES_LID], roles: ['session'] });
    const roleless = graph.createPerson({ phones: [D25_ROLELESS_PHONE], lids: [D25_ROLELESS_LID] });
    assert.equal(dyn.ok, true);
    assert.equal(ses.ok, true);
    assert.equal(roleless.ok, true);
    return { dir, dynUid: dyn.uid, sesUid: ses.uid, rolelessUid: roleless.uid };
}

function ensureShadow() {
    try {
        if (cutover.isGraphPrimary()) {
            cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 cleanup rollback' });
        }
    } catch {}
}

test('S26 cutover 1: ডিফল্ট shadow; isGraphPrimary false; audit খালি', () => {
    const { dir } = freshCutoverDir();
    try {
        assert.equal(graph.getMode(), 'shadow');
        assert.equal(cutover.isGraphPrimary(), false);
        const state = cutover.getCutoverState();
        assert.equal(state.mode, 'shadow');
        assert.deepEqual(state.entries, []);
        assert.deepEqual(cutover.getCutoverStats(), { primaryAnswers: 0, liveFallbacks: 0, blockedDenials: 0, flips: 0 });
    } finally {
        ensureShadow();
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
});

test('S26 cutover 2: ফ্লিপ যাচাই — non-root / কারণ-ছাড়া / খাটো কারণ বাতিল', () => {
    const { dir } = freshCutoverDir();
    try {
        assert.deepEqual(cutover.requestCutover({ byUid: 'USR-001', reason: 'test flip' }), { ok: false, reason: 'not-tier0' });
        assert.deepEqual(cutover.requestCutover({ byUid: '', reason: 'test flip' }), { ok: false, reason: 'not-tier0' });
        assert.deepEqual(cutover.requestCutover({ byUid: 'ROOT-000', reason: '' }), { ok: false, reason: 'bad-reason' });
        assert.deepEqual(cutover.requestCutover({ byUid: 'ROOT-000', reason: 'ab' }), { ok: false, reason: 'bad-reason' });
        assert.deepEqual(cutover.rollbackToShadow({ byUid: 'USR-001', reason: 'test rollback' }), { ok: false, reason: 'not-tier0' });
        assert.equal(graph.getMode(), 'shadow', 'বাতিল ফ্লিপে mode বদলায় না');
        assert.deepEqual(cutover.getCutoverState().entries, [], 'বাতিল ফ্লিপে audit লেখা হয় না');
    } finally {
        ensureShadow();
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
});

test('S26 cutover 3: Tier-0 + কারণে ফ্লিপ; audit লেখা + reload-এ টিকে থাকে; rollback', () => {
    const { dir } = freshCutoverDir();
    try {
        const flipped = cutover.requestCutover({ byUid: 'ROOT-000', reason: 'S26 test cutover' });
        assert.deepEqual(flipped, { ok: true, mode: 'primary' });
        assert.equal(graph.getMode(), 'primary');
        assert.equal(cutover.isGraphPrimary(), true);
        const entries = cutover.getCutoverState().entries;
        assert.equal(entries.length, 1);
        assert.equal(entries[0].mode, 'primary');
        assert.equal(entries[0].by, 'ROOT-000');
        assert.equal(entries[0].reason, 'S26 test cutover');
        assert.ok(entries[0].at);
        // Reload-সহনশীলতা: ইন-মেমরি স্টেট ফেলে ডিস্ক থেকে আবার পড়ো।
        graph._setDataDirForTests(dir);
        graph.loadGraph();
        assert.equal(graph.getMode(), 'primary', 'reload-এও primary টিকে থাকে');
        assert.equal(cutover.getCutoverState().entries.length, 1, 'audit-ও ডিস্কে টিকে থাকে');
        const back = cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 test rollback' });
        assert.deepEqual(back, { ok: true, mode: 'shadow' });
        assert.equal(graph.getMode(), 'shadow');
        assert.equal(cutover.getCutoverState().entries.length, 2, 'rollback-ও audit-এ লেখা হয়');
        assert.equal(cutover.getCutoverState().entries[1].mode, 'shadow');
    } finally {
        ensureShadow();
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
});

test('S26 cutover 4: already-primary / already-shadow', () => {
    const { dir } = freshCutoverDir();
    try {
        assert.deepEqual(cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 no-op rollback' }), { ok: false, reason: 'already-shadow' });
        assert.equal(cutover.requestCutover({ byUid: 'ROOT-000', reason: 'S26 flip one' }).ok, true);
        assert.deepEqual(cutover.requestCutover({ byUid: 'ROOT-000', reason: 'S26 flip two' }), { ok: false, reason: 'already-primary' });
        assert.equal(cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 rollback one' }).ok, true);
        assert.deepEqual(cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 rollback two' }), { ok: false, reason: 'already-shadow' });
    } finally {
        ensureShadow();
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
});

test('S26 cutover 5: decidePrimary + graph-answer হেল্পার (unit)', () => {
    const { dir } = freshCutoverDir();
    try {
        cutover._resetCutoverStatsForTests();
        assert.equal(cutover.decidePrimary(null, 'live'), 'live');
        assert.equal(cutover.decidePrimary(undefined, 'live'), 'live');
        assert.equal(cutover.decidePrimary(false, true), false, 'গ্রাফ false-ও সিদ্ধান্ত (live-কে ছাপিয়ে)');
        assert.equal(cutover.decidePrimary(true, false), true);
        // super: ROOT-000 → true; বাকি সব → null (live-ই super-অথরিটি)।
        assert.equal(cutover.graphSuperOwnerAnswer(ROOT_PHONE), true);
        assert.equal(cutover.graphSuperOwnerAnswer('', ROOT_LID), true);
        assert.equal(cutover.graphSuperOwnerAnswer(D25_DYN_PHONE), null);
        assert.equal(cutover.graphSuperOwnerAnswer(UNKNOWN_PHONE), null);
        // same-uid: root/root → true; USR/root → false; unknown → null।
        assert.equal(cutover.graphSessionOwnerAnswer(ROOT_PHONE, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`), ROOT_SOCK), true);
        assert.equal(cutover.graphSessionOwnerAnswer(ROOT_LID, dmMessage(ROOT_LID), ROOT_SOCK), true);
        assert.equal(cutover.graphSessionOwnerAnswer(D25_DYN_PHONE, dmMessage(`${D25_DYN_PHONE}@s.whatsapp.net`), ROOT_SOCK), false);
        assert.equal(cutover.graphSessionOwnerAnswer(UNKNOWN_PHONE, dmMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`), ROOT_SOCK), null);
        // tier: root-LID → root; dynamic → isDynamic; session → isSessionOwner;
        // ভূমিকা-বিহীন verified → null (sudo live-এ); unknown → null।
        const rootTier = cutover.graphTierAnswer(ROOT_LID, ROOT_SOCK, null, dmMessage(ROOT_LID));
        assert.equal(rootTier?.isRoot, true);
        assert.equal(rootTier?.isSuper, true);
        assert.equal(rootTier?.resolvedPhone, ROOT_PHONE);
        const dynTier = cutover.graphTierAnswer(D25_DYN_PHONE, ROOT_SOCK, null, dmMessage(`${D25_DYN_PHONE}@s.whatsapp.net`));
        assert.equal(dynTier?.isDynamic, true);
        assert.equal(dynTier?.isOwner, true);
        assert.equal(dynTier?.isRoot, false);
        const sesTier = cutover.graphTierAnswer(D25_SES_PHONE, ROOT_SOCK, null, dmMessage(`${D25_SES_PHONE}@s.whatsapp.net`));
        assert.equal(sesTier?.isSessionOwner, true);
        assert.equal(sesTier?.isDynamic, false);
        assert.equal(cutover.graphTierAnswer(D25_ROLELESS_PHONE, ROOT_SOCK, null, dmMessage(`${D25_ROLELESS_PHONE}@s.whatsapp.net`)), null);
        assert.equal(cutover.graphTierAnswer(UNKNOWN_PHONE, ROOT_SOCK, null, dmMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`)), null);
        // authorized: root/dynamic/session → true; ভূমিকা-বিহীন/unknown → null।
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${ROOT_PHONE}@s.whatsapp.net`, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`)), true);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${D25_DYN_PHONE}@s.whatsapp.net`, dmMessage(`${D25_DYN_PHONE}@s.whatsapp.net`)), true);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${D25_SES_PHONE}@s.whatsapp.net`, dmMessage(`${D25_SES_PHONE}@s.whatsapp.net`)), true);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${D25_ROLELESS_PHONE}@s.whatsapp.net`, dmMessage(`${D25_ROLELESS_PHONE}@s.whatsapp.net`)), null);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${UNKNOWN_PHONE}@s.whatsapp.net`, dmMessage(`${UNKNOWN_PHONE}@s.whatsapp.net`)), null);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${ROOT_PHONE}@s.whatsapp.net`, null), null);
        // fromMe: sock-পরিচয়ই উত্তর (root-sock → tier root+session; authorized true)।
        const selfTier = cutover.graphTierAnswer('', ROOT_SOCK, null, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`, true));
        assert.equal(selfTier?.isRoot, true);
        assert.equal(selfTier?.isSessionOwner, true);
        assert.equal(cutover.graphAuthorizedOwnerAnswer(ROOT_SOCK, `${ROOT_PHONE}@s.whatsapp.net`, dmMessage(`${ROOT_PHONE}@s.whatsapp.net`, true)), true);
    } finally {
        ensureShadow();
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
});

test('S26 cutover 6: repo-তে ফ্লিপ-কলার নেই — requestCutover/rollback শুধু টেস্টে', () => {
    const walk = (d) => {
        let out = [];
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            if (e.name === 'node_modules' || e.name === '.git') continue;
            const p = path.join(d, e.name);
            if (e.isDirectory()) out = out.concat(walk(p));
            else if (e.name.endsWith('.js')) out.push(p);
        }
        return out;
    };
    const files = walk(APP_ROOT).filter((f) => !f.includes(`${path.sep}tests${path.sep}`));
    const callers = [];
    for (const f of files) {
        for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
            const t = line.trim();
            if (t.startsWith('*') || t.startsWith('//')) continue;
            if (t.startsWith('function requestCutover') || t.startsWith('function rollbackToShadow')) continue;
            if (/requestCutover\s*\(/.test(line) || /rollbackToShadow\s*\(/.test(line)) {
                callers.push(`${path.relative(APP_ROOT, f)}: ${t}`);
            }
        }
    }
    assert.deepEqual(callers, [], 'ফ্লিপ শুধু Prime-এর সিদ্ধান্তে (কোড থেকে কেউ ডাকে না)');
    assert.ok(fs.existsSync(path.join(APP_ROOT, 'lib', 'graphCutover.js')));
});

// ---------- D2-5: wrapper আচরণ — shadow বনাম primary (subprocess) ----------

test('S26 cutover 7 (subprocess): shadow-এ live, primary-তে গ্রাফ (+ live-ফলব্যাক)', () => {
    const childDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s26d-'));
    const script = `
const fs = require('fs');
const path = require('path');
const WORK = ${JSON.stringify(APP_ROOT)};
const dir = path.join(process.cwd(), 'data');
const logs = [];
console.log = (...a) => { logs.push(a.join(' ')); };
const graph = require(path.join(WORK, 'lib/identityGraph'));
const cutover = require(path.join(WORK, 'lib/graphCutover'));
const settings = require(path.join(WORK, 'settings'));
const isOwner = require(path.join(WORK, 'lib/isOwner'));
const main = require(path.join(WORK, 'main'));
const chatbot = require(path.join(WORK, 'commands/chatbot'));
graph._setDataDirForTests(dir);
cutover._setDataDirForTests(dir);
graph.loadGraph();
graph.createPerson({ phones: ['8801722222222'], lids: ['333333333333333@lid'], roles: ['dynamic'] });
graph.createPerson({ phones: ['8801766666666'], lids: ['666666666666666@lid'], roles: ['session'] });
graph.createPerson({ phones: ['8801755555555'], lids: ['555555555555555@lid'] });
const ROOT_SOCK = { user: { id: '8801869332798@s.whatsapp.net', lid: '214401160331317@lid' } };
function dm(remoteJid, fromMe = false) { return { key: { remoteJid, fromMe } }; }
(async () => {
    const out = { shadow: {}, primary: {}, stats: {} };
    // --- Phase 1: shadow (live-ই সিদ্ধান্ত) ---
    out.shadow.superRoot = settings.isSuperOwnerJid('8801869332798', '');
    out.shadow.superDyn = settings.isSuperOwnerJid('8801722222222', '');
    out.shadow.sessionRoot = main.isSessionOwnerIdentity('8801869332798', dm('8801869332798@s.whatsapp.net'), ROOT_SOCK);
    out.shadow.sessionDyn = main.isSessionOwnerIdentity('8801722222222', dm('8801722222222@s.whatsapp.net'), ROOT_SOCK);
    out.shadow.sessionBareBd = main.isSessionOwnerIdentity('01869332798', dm('01869332798'), ROOT_SOCK);
    const tDynS = await isOwner.resolveSenderOwnerTier('8801722222222', ROOT_SOCK, null, dm('8801722222222@s.whatsapp.net'));
    out.shadow.tierDyn = { isOwner: tDynS.isOwner, isDynamic: tDynS.isDynamic };
    const tRootS = await isOwner.resolveSenderOwnerTier('214401160331317@lid', ROOT_SOCK, null, dm('214401160331317@lid'));
    out.shadow.tierRoot = { isRoot: tRootS.isRoot };
    out.shadow.authDyn = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801722222222@s.whatsapp.net', dm('8801722222222@s.whatsapp.net'));
    out.shadow.authRoleless = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801755555555@s.whatsapp.net', dm('8801755555555@s.whatsapp.net'));
    out.shadow.authRoot = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801869332798@s.whatsapp.net', dm('8801869332798@s.whatsapp.net'));
    // --- Flip (audited, Tier-0) ---
    out.flip = cutover.requestCutover({ byUid: 'ROOT-000', reason: 'S26 child cutover test' });
    out.modeAfterFlip = graph.getMode();
    // --- Phase 2: primary (গ্রাফ আগে, live-ফলব্যাক) ---
    out.primary.superRoot = settings.isSuperOwnerJid('8801869332798', '');
    out.primary.superDyn = settings.isSuperOwnerJid('8801722222222', '');
    out.primary.sessionRoot = main.isSessionOwnerIdentity('8801869332798', dm('8801869332798@s.whatsapp.net'), ROOT_SOCK);
    out.primary.sessionDyn = main.isSessionOwnerIdentity('8801722222222', dm('8801722222222@s.whatsapp.net'), ROOT_SOCK);
    out.primary.sessionBareBd = main.isSessionOwnerIdentity('01869332798', dm('01869332798'), ROOT_SOCK);
    const tDynP = await isOwner.resolveSenderOwnerTier('8801722222222', ROOT_SOCK, null, dm('8801722222222@s.whatsapp.net'));
    out.primary.tierDyn = { isOwner: tDynP.isOwner, isDynamic: tDynP.isDynamic };
    const tSesP = await isOwner.resolveSenderOwnerTier('8801766666666', ROOT_SOCK, null, dm('8801766666666@s.whatsapp.net'));
    out.primary.tierSes = { isOwner: tSesP.isOwner, isSessionOwner: tSesP.isSessionOwner };
    const tRoleP = await isOwner.resolveSenderOwnerTier('8801755555555', ROOT_SOCK, null, dm('8801755555555@s.whatsapp.net'));
    out.primary.tierRoleless = { isOwner: tRoleP.isOwner, isDynamic: tRoleP.isDynamic };
    const tBlkP = await isOwner.resolveSenderOwnerTier('8801624235915', ROOT_SOCK, null, dm('8801624235915@s.whatsapp.net'));
    out.primary.tierBlocked = { isBlocked: tBlkP.isBlocked, isOwner: tBlkP.isOwner };
    const tRootP = await isOwner.resolveSenderOwnerTier('214401160331317@lid', ROOT_SOCK, null, dm('214401160331317@lid'));
    out.primary.tierRoot = { isRoot: tRootP.isRoot };
    out.primary.authDyn = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801722222222@s.whatsapp.net', dm('8801722222222@s.whatsapp.net'));
    out.primary.authSes = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801766666666@s.whatsapp.net', dm('8801766666666@s.whatsapp.net'));
    out.primary.authRoleless = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801755555555@s.whatsapp.net', dm('8801755555555@s.whatsapp.net'));
    out.primary.authUnknown = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801799999999@s.whatsapp.net', dm('8801799999999@s.whatsapp.net'));
    out.primary.authBlocked = await chatbot.isAuthorizedOwner(ROOT_SOCK, '8801624235915@s.whatsapp.net', dm('8801624235915@s.whatsapp.net'));
    out.stats = cutover.getCutoverStats();
    out.rollback = cutover.rollbackToShadow({ byUid: 'ROOT-000', reason: 'S26 child rollback' });
    out.modeAfterRollback = graph.getMode();
    out.logs = logs;
    fs.writeSync(1, JSON.stringify(out));
    process.exit(0);
})();
`;
    const res = spawnSync(process.execPath, ['-e', script], {
        cwd: childDir, env: { ...process.env, CI: 'true' },
        timeout: 120000, encoding: 'utf8', maxBuffer: 1024 * 1024
    });
    try { fs.rmSync(childDir, { recursive: true, force: true }); } catch {}
    assert.equal(res.status, 0, `child exit ${res.status} (error: ${res.error?.message || ''}): ${(res.stderr || '').slice(0, 600)}`);
    const out = JSON.parse(res.stdout);
    // Phase 1 — shadow: live-ই সিদ্ধান্ত (গ্রাফ-শুধু dynamic কেউ নয়)।
    assert.equal(out.shadow.superRoot, true, 'shadow: root super (live)');
    assert.equal(out.shadow.superDyn, false, 'shadow: dynamic super নয়');
    assert.equal(out.shadow.sessionRoot, true, 'shadow: root session-owner (live)');
    assert.equal(out.shadow.sessionDyn, false, 'shadow: dynamic session-owner নয়');
    assert.equal(out.shadow.sessionBareBd, true, 'shadow: bare-BD ফর্ম live-এ root-এ মেলে');
    assert.deepEqual(out.shadow.tierDyn, { isOwner: false, isDynamic: false }, 'shadow: গ্রাফ-dynamic live-এ denied');
    assert.deepEqual(out.shadow.tierRoot, { isRoot: true }, 'shadow: root-LID tier root');
    assert.equal(out.shadow.authDyn, false, 'shadow: গ্রাফ-dynamic chatbot-এ denied');
    assert.equal(out.shadow.authRoleless, false, 'shadow: roleless denied');
    assert.equal(out.shadow.authRoot, true, 'shadow: root authorized (live)');
    // Flip।
    assert.deepEqual(out.flip, { ok: true, mode: 'primary' });
    assert.equal(out.modeAfterFlip, 'primary');
    // Phase 2 — primary: গ্রাফ আগে।
    assert.equal(out.primary.superRoot, true, 'primary: root super (graph)');
    assert.equal(out.primary.superDyn, false, 'primary: dynamic super নয় (live-ফলব্যাক)');
    assert.equal(out.primary.sessionRoot, true, 'primary: root same-uid (graph)');
    assert.equal(out.primary.sessionDyn, false, 'primary: ভিন্ন UID (graph)');
    assert.equal(out.primary.sessionBareBd, true, 'primary: bare-BD গ্রাফে অচেনা → live-ফলব্যাক true');
    assert.deepEqual(out.primary.tierDyn, { isOwner: true, isDynamic: true }, 'primary: গ্রাফ-dynamic tier (live-এ এন্ট্রি নেই)');
    assert.deepEqual(out.primary.tierSes, { isOwner: true, isSessionOwner: true }, 'primary: গ্রাফ-session tier');
    assert.deepEqual(out.primary.tierRoleless, { isOwner: false, isDynamic: false }, 'primary: roleless → live-ফলব্যাক denied');
    assert.deepEqual(out.primary.tierBlocked, { isBlocked: true, isOwner: false }, 'primary: blocked আগেই deny');
    assert.deepEqual(out.primary.tierRoot, { isRoot: true }, 'primary: root-LID tier root (graph)');
    assert.equal(out.primary.authDyn, true, 'primary: গ্রাফ-dynamic authorized');
    assert.equal(out.primary.authSes, true, 'primary: গ্রাফ-session authorized');
    assert.equal(out.primary.authRoleless, false, 'primary: roleless → live-ফলব্যাক denied');
    assert.equal(out.primary.authUnknown, false, 'primary: unknown → live-ফলব্যাক denied');
    assert.equal(out.primary.authBlocked, false, 'primary: blocked chatbot-এ deny');
    assert.ok(out.stats.primaryAnswers > 0, 'primary-উত্তর গোনা হয়েছে');
    assert.ok(out.stats.liveFallbacks > 0, 'live-ফলব্যাক গোনা হয়েছে');
    assert.deepEqual(out.rollback, { ok: true, mode: 'shadow' });
    assert.equal(out.modeAfterRollback, 'shadow');
});
