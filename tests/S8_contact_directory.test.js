'use strict';
// Stage 1 S8 — contactDirectory wiring (T-3).
//
// Verifies:
//  1. main.js requires lib/contactDirectory once via safeRequire (null
//     fallback — boot never fails when the module is absent) and calls
//     indexFromMessage ONLY for !isFromMe messages, placed AFTER the
//     ITEM 6a group kill-switch (step 6) inside handleSingleMessage,
//     try/catch-guarded. status@broadcast never reaches the hook
//     (entry early-return) and group JIDs are never indexed as contacts
//     (indexFromMessage indexes the participant).
//  2. lib/sessionManager.js wires contactDirectory for SUB-session socks
//     only — contacts.upsert / contacts.update / messaging-history.set —
//     following Claude's lib_sessionManager.js.patch pattern. The primary
//     sock is never touched here (no 'primeSock' anywhere in the file;
//     primary wiring stays index.js S10, exactly 3 feed calls).
//  3. Behavioural (vm sandbox, same extraction pattern as the S10 test):
//     the real hook / registrations are extracted from the REAL source
//     files and run against mock socks + the REAL contactDirectory module.
//     DM indexes sender (inInbox=true), fromMe never indexes, group
//     messages index the participant (not the group JID), status is
//     skipped, same contact under two tenants stays separate
//     (cross-tenant isolation, plan §7 checklist item a), and null /
//     throwing modules never throw.
//  4. No real data/ is touched: the test chdirs to a fresh tmp dir BEFORE
//     requiring contactDirectory (tenantManager resolves
//     TENANTS_ROOT_DIR from process.cwd() at load time).
//  5. findContacts ranking / Bengali suffix / transliteration logic is
//     untouched — wiring only (contactDirectory.js is not edited by S8;
//     the existing tests/contactDirectory.test.js still covers ranking).
//
// Plain node:test + node:assert/strict. main.js / sessionManager.js /
// index.js themselves are never required (they boot the bot on require).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const MAIN_PATH = path.join(APP_ROOT, 'main.js');
const SM_PATH = path.join(APP_ROOT, 'lib', 'sessionManager.js');
const INDEX_PATH = path.join(APP_ROOT, 'index.js');
const MAIN_SRC = fs.readFileSync(MAIN_PATH, 'utf8');
const SM_SRC = fs.readFileSync(SM_PATH, 'utf8');
const INDEX_SRC = fs.readFileSync(INDEX_PATH, 'utf8');

// --- Temp cwd (must happen BEFORE requiring contactDirectory) ---------------
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s8-'));
process.chdir(TMP_DIR);

const contactDirectory = require(path.join(APP_ROOT, 'lib', 'contactDirectory'));

after(() => {
    // S6 pattern: cwd আগে repo root-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে
    // ফেললে node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(APP_ROOT); } catch {}
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const SUB_PHONE_A = '8801700000000'; // sub-session A tenant
const SUB_PHONE_B = '8801700000009'; // sub-session B tenant
const ROOT_PHONE = '8801869332798'; // default root owner (settings.js fallback)

function indexPathFor(tenantId) {
    return path.join(TMP_DIR, 'data', 'tenants', tenantId, 'contacts_index.json');
}

function readIndex(tenantId) {
    const p = indexPathFor(tenantId);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function makeMockSock(phone) {
    const handlers = {};
    const sock = {
        user: { id: `${phone}@s.whatsapp.net` },
        ev: { on: (event, fn) => { handlers[event] = fn; } },
        handlers,
    };
    return sock;
}

// --- Extraction ------------------------------------------------------------
// main.js S8 hook: the exact `if (!isFromMe) { try { ...indexFromMessage... } }` block.
const MAIN_HOOK_RE = /if \(!isFromMe\) \{\s*\n\s*try \{ contactDirectoryMod\?\.indexFromMessage\?\.\(sock, message\); \} catch \{\}\s*\n\s*\}/;
function extractMainHook() {
    const m = MAIN_SRC.match(MAIN_HOOK_RE);
    assert.ok(m, 'S8 indexFromMessage hook block not found in main.js');
    return m[0];
}

// sessionManager S8 registrations: the three subSock.ev.on(...) statements.
const SM_REG_RE = /subSock\.ev\.on\('(contacts\.upsert|contacts\.update|messaging-history\.set)'[\s\S]*?\n        \}\);/g;
function extractSmRegistrations() {
    const found = [...SM_SRC.matchAll(SM_REG_RE)].map((m) => m[0]);
    assert.equal(found.length, 3, `expected 3 S8 subSock registrations, got ${found.length}`);
    const events = [...SM_SRC.matchAll(SM_REG_RE)].map((m) => m[1]);
    assert.deepEqual([...events].sort(), ['contacts.update', 'contacts.upsert', 'messaging-history.set']);
    return found;
}

function runMainHook({ sock, message, isFromMe, contactDirectoryMod }) {
    const sb = { sock, message, isFromMe, contactDirectoryMod };
    vm.createContext(sb);
    vm.runInContext(extractMainHook(), sb);
}

function runSmRegistrations({ sock, contactDirectoryMod }) {
    const sb = { subSock: sock, contactDirectoryMod };
    vm.createContext(sb);
    for (const stmt of extractSmRegistrations()) vm.runInContext(stmt, sb);
    return sock.handlers;
}

// --- 1. Static wiring: main.js ---------------------------------------------
test('S8/static: contactDirectory required once via safeRequire (null fallback)', () => {
    const matches = MAIN_SRC.match(/const contactDirectoryMod = safeRequire\('\.\/lib\/contactDirectory', null\);/g) || [];
    assert.equal(matches.length, 1, 'exactly one safeRequire contactDirectory require in main.js');
});

test('S8/static: indexFromMessage hook is the only call site, !isFromMe + try/catch', () => {
    const calls = MAIN_SRC.match(/indexFromMessage/g) || [];
    assert.equal(calls.length, 1, `expected exactly 1 indexFromMessage call site, got ${calls.length}`);
    assert.ok(MAIN_HOOK_RE.test(MAIN_SRC), 'hook must be `if (!isFromMe) { try { ...indexFromMessage... } catch {} }`');
});

test('S8/static: hook sits inside handleSingleMessage AFTER the ITEM 6a kill-switch', () => {
    const hookIdx = MAIN_SRC.search(MAIN_HOOK_RE);
    const step6Idx = MAIN_SRC.indexOf('৬) গ্রুপ মাস্টার কিল-সুইচ');
    const fnIdx = MAIN_SRC.indexOf('async function handleSingleMessage');
    const nextFnIdx = MAIN_SRC.indexOf('async function handleMessages(');
    assert.ok(step6Idx > 0 && fnIdx > 0 && nextFnIdx > fnIdx, 'anchors missing');
    assert.ok(hookIdx > step6Idx, 'hook must come AFTER the step-6 group kill-switch');
    assert.ok(hookIdx > fnIdx && hookIdx < nextFnIdx, 'hook must live inside handleSingleMessage');
});

test('S8/static: S8 lines touch no version and no other hook', () => {
    const s8Lines = MAIN_SRC.split('\n').filter((l) => l.includes('S8'));
    assert.ok(s8Lines.length > 0, 'S8 comment markers missing in main.js');
    assert.ok(!/2\.2\.0-ULTRA|1\.0\.0-ULTRA/.test(s8Lines.join('\n')), 'S8 lines must not touch the version');
});

// --- 2. Static wiring: sessionManager.js ------------------------------------
test('S8/static: contactDirectory required once via guarded IIFE in sessionManager', () => {
    const matches = SM_SRC.match(/const contactDirectoryMod = \(\(\) => \{\s*\n\s*try \{ return require\('\.\/contactDirectory'\); \} catch \{ return null; \}\s*\n\}\)\(\);/g) || [];
    assert.equal(matches.length, 1, 'exactly one guarded contactDirectory require in sessionManager.js');
});

test('S8/static: sub-sock upsert/update/history wired with guarded calls', () => {
    assert.ok(SM_SRC.includes("subSock.ev.on('contacts.upsert'"), 'sub contacts.upsert handler missing');
    assert.ok(SM_SRC.includes("subSock.ev.on('contacts.update'"), 'sub contacts.update handler missing');
    assert.ok(SM_SRC.includes("subSock.ev.on('messaging-history.set'"), 'sub messaging-history.set handler missing');
    assert.ok(SM_SRC.includes('contactDirectoryMod?.indexFromContactsEvent?.(subSock, contacts)'), 'upsert feed call missing');
    assert.ok(SM_SRC.includes('contactDirectoryMod?.indexFromContactsEvent?.(subSock, update)'), 'update feed call missing');
    assert.ok(SM_SRC.includes('contactDirectoryMod?.indexFromHistorySync?.(subSock, { contacts, chats })'), 'history feed call missing');
    const feedLines = SM_SRC.split('\n').filter((l) => l.includes('contactDirectoryMod?.indexFrom'));
    assert.equal(feedLines.length, 3, `expected 3 feed calls, got ${feedLines.length}`);
    for (const line of feedLines) {
        assert.ok(/try \{.*\} catch \{\}/.test(line.trim()), `feed call not try/catch-guarded: ${line.trim()}`);
    }
});

test('S8/static: history handler tolerates a missing payload (destructure default)', () => {
    assert.ok(SM_SRC.includes("subSock.ev.on('messaging-history.set', ({ contacts, chats } = {}) => {"),
        'history handler must default-destructure so a null payload cannot throw');
});

test('S8/static: sessionManager never touches the primary sock (no double-index)', () => {
    assert.equal((SM_SRC.match(/primeSock/g) || []).length, 0, 'sessionManager.js must not reference primeSock at all');
    const smContactRegs = [...SM_SRC.matchAll(/\.ev\.on\('(contacts\.upsert|contacts\.update|messaging-history\.set)'/g)];
    assert.equal(smContactRegs.length, 3, 'exactly 3 contact-event registrations in sessionManager.js');
    assert.ok(SM_SRC.includes("subSock.ev.on('contacts.upsert'"), 'registrations must be on subSock, not the primary sock');
});

test('S8/static: tri-metric scaling intact (no getMaxSessionsLimit regression)', () => {
    assert.ok(SM_SRC.includes('function getMaxSessionsLimitDetail()'), 'tri-metric getMaxSessionsLimitDetail must still exist');
    const s8Lines = SM_SRC.split('\n').filter((l) => l.includes('S8'));
    assert.ok(!/getMaxSessionsLimit/.test(s8Lines.join('\n')), 'S8 lines must not touch session limits');
});

test('S8/static: index.js S10 primary hook untouched (still exactly 3 feed calls)', () => {
    const feedLines = INDEX_SRC.split('\n').filter((l) => l.includes('contactDirectoryMod?.indexFrom'));
    assert.equal(feedLines.length, 3, `S10 primary hook must stay at 3 feed calls, got ${feedLines.length}`);
    assert.equal((INDEX_SRC.match(/indexFromMessage/g) || []).length, 0, 'index.js must not gain an indexFromMessage call');
});

// --- 3. Behavioural: main.js hook -------------------------------------------
test('S8/hook: !isFromMe DM indexes sender (pushName + inInbox=true)', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    const msg = { key: { remoteJid: '8801711111111@s.whatsapp.net', fromMe: false, id: 'm1' }, pushName: 'Ripon' };
    runMainHook({ sock, message: msg, isFromMe: false, contactDirectoryMod: contactDirectory });
    const idx = readIndex(SUB_PHONE_A);
    assert.ok(idx, 'tenant index file must be created');
    const entry = idx.entries['8801711111111'];
    assert.ok(entry, 'sender entry missing');
    assert.equal(entry.pushName, 'Ripon');
    assert.equal(entry.inInbox, true);
});

test('S8/hook: fromMe message is never indexed', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    const msg = { key: { remoteJid: '8801722222222@s.whatsapp.net', fromMe: true, id: 'm2' }, pushName: 'SelfSent' };
    runMainHook({ sock, message: msg, isFromMe: true, contactDirectoryMod: contactDirectory });
    const idx = readIndex(SUB_PHONE_A);
    assert.ok(!idx?.entries['8801722222222'], 'fromMe sender must not be indexed');
});

test('S8/hook: group message indexes the participant, never the group JID', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    const msg = {
        key: { remoteJid: '120363000000000000@g.us', participant: '8801733333333@s.whatsapp.net', fromMe: false, id: 'm3' },
        pushName: 'Karim',
    };
    runMainHook({ sock, message: msg, isFromMe: false, contactDirectoryMod: contactDirectory });
    const idx = readIndex(SUB_PHONE_A);
    const entry = idx?.entries['8801733333333'];
    assert.ok(entry, 'group participant entry missing');
    assert.equal(entry.pushName, 'Karim');
    assert.ok(!Object.values(idx.entries).some((e) => String(e.jid || '').endsWith('@g.us')),
        'no group JID may appear as a contact entry');
});

test('S8/hook: status@broadcast is never indexed', () => {
    const sock = makeMockSock(SUB_PHONE_B);
    const msg = { key: { remoteJid: 'status@broadcast', fromMe: false, id: 'm4' }, pushName: 'Someone' };
    runMainHook({ sock, message: msg, isFromMe: false, contactDirectoryMod: contactDirectory });
    assert.equal(readIndex(SUB_PHONE_B), null, 'status@broadcast must not create any index entry');
});

test('S8/hook: null / throwing module never throws', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    const msg = { key: { remoteJid: '8801744444444@s.whatsapp.net', fromMe: false, id: 'm5' }, pushName: 'Nope' };
    assert.doesNotThrow(() => runMainHook({ sock, message: msg, isFromMe: false, contactDirectoryMod: null }));
    const throwing = { indexFromMessage: () => { throw new Error('boom'); } };
    assert.doesNotThrow(() => runMainHook({ sock, message: msg, isFromMe: false, contactDirectoryMod: throwing }));
    assert.ok(!readIndex(SUB_PHONE_A)?.entries['8801744444444'], 'throwing module must not index anything');
});

// --- 4. Behavioural: sessionManager sub-sock wiring --------------------------
test('S8/sub: contacts.upsert/update/history feed the sub-tenant index', () => {
    const sock = makeMockSock(SUB_PHONE_B);
    const handlers = runSmRegistrations({ sock, contactDirectoryMod: contactDirectory });
    handlers['contacts.upsert']([{ id: '8801755555555@s.whatsapp.net', name: 'Md Ripon', notify: 'Ripon' }]);
    handlers['contacts.update']([{ id: '8801766666666@s.whatsapp.net', notify: 'Karim' }]);
    handlers['messaging-history.set']({
        contacts: [{ id: '8801777777777@s.whatsapp.net', name: 'Sakib', notify: 'Sakib' }],
        chats: [{ id: '8801788888888@s.whatsapp.net', conversationTimestamp: 1700000000 }],
    });
    const idx = readIndex(SUB_PHONE_B);
    assert.ok(idx, 'sub-tenant index file must be created');
    assert.equal(idx.entries['8801755555555']?.savedName, 'Md Ripon');
    assert.equal(idx.entries['8801766666666']?.pushName, 'Karim');
    assert.equal(idx.entries['8801777777777']?.savedName, 'Sakib');
    assert.equal(idx.entries['8801788888888']?.inInbox, true);
});

test('S8/sub: group JIDs and status@broadcast are skipped in sub wiring', () => {
    const sock = makeMockSock(SUB_PHONE_B);
    const handlers = runSmRegistrations({ sock, contactDirectoryMod: contactDirectory });
    handlers['contacts.upsert']([
        { id: '120363000000000001@g.us', name: 'Some Group' },
        { id: 'status@broadcast', name: 'Status' },
    ]);
    const idx = readIndex(SUB_PHONE_B);
    assert.ok(!Object.values(idx?.entries || {}).some((e) => String(e.jid || '').endsWith('@g.us')),
        'group JID must not be indexed');
    assert.ok(!Object.values(idx?.entries || {}).some((e) => e.jid === 'status@broadcast'),
        'status@broadcast must not be indexed');
});

test('S8/sub: sub wiring writes ONLY to its own tenant (root index untouched)', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    const handlers = runSmRegistrations({ sock, contactDirectoryMod: contactDirectory });
    handlers['contacts.upsert']([{ id: '8801799999999@s.whatsapp.net', name: 'SubOnly', notify: 'SubOnly' }]);
    assert.ok(readIndex(SUB_PHONE_A)?.entries['8801799999999'], 'sub-tenant entry missing');
    assert.equal(readIndex('root'), null, 'root tenant index must not be touched by sub-sock wiring');
});

test('S8/sub: null / throwing module never throws; null history payload is safe', () => {
    const sock = makeMockSock(SUB_PHONE_A);
    assert.doesNotThrow(() => {
        const h = runSmRegistrations({ sock, contactDirectoryMod: null });
        h['contacts.upsert']([{ id: '8801700000001@s.whatsapp.net' }]);
        h['messaging-history.set']();
    });
    const throwing = {
        indexFromContactsEvent: () => { throw new Error('boom'); },
        indexFromHistorySync: () => { throw new Error('boom'); },
    };
    assert.doesNotThrow(() => {
        const h = runSmRegistrations({ sock, contactDirectoryMod: throwing });
        h['contacts.upsert']([{ id: '8801700000001@s.whatsapp.net' }]);
        h['contacts.update']([{ id: '8801700000001@s.whatsapp.net' }]);
        h['messaging-history.set']({ contacts: [], chats: [] });
    });
});

// --- 5. Cross-tenant isolation (§7 checklist item a) ------------------------
test('S8/isolation: same contact under two tenants stays separate', () => {
    const sockA = makeMockSock(SUB_PHONE_A);
    const sockB = makeMockSock(SUB_PHONE_B);
    const phone = '8801710101010@s.whatsapp.net';
    runMainHook({
        sock: sockA,
        message: { key: { remoteJid: phone, fromMe: false, id: 'iso-a' }, pushName: 'Alice' },
        isFromMe: false,
        contactDirectoryMod: contactDirectory,
    });
    runMainHook({
        sock: sockB,
        message: { key: { remoteJid: phone, fromMe: false, id: 'iso-b' }, pushName: 'Bob' },
        isFromMe: false,
        contactDirectoryMod: contactDirectory,
    });
    const idxA = readIndex(SUB_PHONE_A);
    const idxB = readIndex(SUB_PHONE_B);
    assert.ok(idxA && idxB, 'both tenant indexes must exist');
    assert.notEqual(indexPathFor(SUB_PHONE_A), indexPathFor(SUB_PHONE_B), 'tenant index paths must differ');
    assert.equal(idxA.entries['8801710101010']?.pushName, 'Alice', 'tenant A must keep its own pushName');
    assert.equal(idxB.entries['8801710101010']?.pushName, 'Bob', 'tenant B must keep its own pushName');
    // findContacts is per-sock: A never sees B's names and vice versa.
    assert.equal(contactDirectory.findContacts(sockA, 'alice').length, 1, 'A finds Alice');
    assert.equal(contactDirectory.findContacts(sockA, 'bob').length, 0, 'A must not see Bob');
    assert.equal(contactDirectory.findContacts(sockB, 'bob').length, 1, 'B finds Bob');
    assert.equal(contactDirectory.findContacts(sockB, 'alice').length, 0, 'B must not see Alice');
});
