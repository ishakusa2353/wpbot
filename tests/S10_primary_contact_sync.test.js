'use strict';
// Stage 1 S10 — Primary contact sync hook (index.js, protected — surgical).
//
// Verifies:
//  1. index.js requires lib/contactDirectory via safeRequireOpt (null
//     fallback — boot never fails when the module is absent) exactly once.
//  2. The primary sock wires contacts.upsert / contacts.update /
//     messaging-history.set into the primary tenant's contactDirectory
//     index, each call guarded (optional chaining + try/catch) so a
//     missing/throwing module can never break the socket flow.
//  3. Behavioural (vm sandbox, same extraction pattern as the S5
//     heartbeat test): the three `primeSock.ev.on(...)` registration
//     statements are extracted from the REAL index.js source and run
//     against a mock primary sock + the REAL contactDirectory module.
//     Emitting contacts.upsert / messaging-history.set grows the primary
//     tenant's on-disk index; a non-root sock writes to its own tenant
//     dir; null/throwing modules never throw.
//  4. No real data/ is touched: the test chdirs to a fresh tmp dir BEFORE
//     requiring contactDirectory (tenantManager resolves
//     TENANTS_ROOT_DIR from process.cwd() at load time).
//
// Plain node:test + node:assert/strict. index.js itself is never
// required (it boots the bot on require).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const INDEX_PATH = path.join(APP_ROOT, 'index.js');
const INDEX_SRC = fs.readFileSync(INDEX_PATH, 'utf8');

// --- Temp cwd (must happen BEFORE requiring contactDirectory) ---------------
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s10-'));
process.chdir(TMP_DIR);

const contactDirectory = require(path.join(APP_ROOT, 'lib', 'contactDirectory'));

after(() => {
    // S6 pattern: cwd আগে repo root-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে
    // ফেললে node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(APP_ROOT); } catch {}
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const ROOT_PHONE = '8801869332798'; // default root owner (settings.js fallback)
const OTHER_PHONE = '8801700000000';

function rootIndexPath() {
    return path.join(TMP_DIR, 'data', 'tenants', 'root', 'contacts_index.json');
}

function readIndex(tenantId) {
    const p = path.join(TMP_DIR, 'data', 'tenants', tenantId, 'contacts_index.json');
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// --- vm extraction: the three ev.on registration statements -----------------
function extractHookRegistrations() {
    const re = /primeSock\.ev\.on\('(contacts\.upsert|contacts\.update|messaging-history\.set)'[\s\S]*?\n        \}\);/g;
    const found = [...INDEX_SRC.matchAll(re)].map((m) => m[0]);
    assert.equal(found.length, 3, `expected 3 S10 hook registrations, got ${found.length}`);
    const events = [...INDEX_SRC.matchAll(re)].map((m) => m[1]);
    assert.deepEqual([...events].sort(), ['contacts.update', 'contacts.upsert', 'messaging-history.set']);
    return found;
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

function runRegistrations({ sock, contactDirectoryMod, activity = { n: 0 }, memory = { n: 0 } }) {
    const sb = {
        primeSock: sock,
        contactDirectoryMod,
        recordSocketActivity: () => { activity.n += 1; },
        syncContactsToMemory: () => { memory.n += 1; },
    };
    vm.createContext(sb);
    for (const stmt of extractHookRegistrations()) vm.runInContext(stmt, sb);
    return { activity, memory };
}

// --- 1. Static wiring -------------------------------------------------------
test('S10/static: contactDirectory required once via safeRequireOpt (null fallback)', () => {
    const matches = INDEX_SRC.match(/const contactDirectoryMod = safeRequireOpt\('\.\/lib\/contactDirectory', null\);/g) || [];
    assert.equal(matches.length, 1, 'exactly one safeRequireOpt contactDirectory require');
});

test('S10/static: upsert/update/history wired with guarded optional-chained calls', () => {
    assert.ok(INDEX_SRC.includes("primeSock.ev.on('contacts.upsert'"), 'contacts.upsert handler missing');
    assert.ok(INDEX_SRC.includes("primeSock.ev.on('contacts.update'"), 'contacts.update handler missing');
    assert.ok(INDEX_SRC.includes("primeSock.ev.on('messaging-history.set'"), 'messaging-history.set handler missing');
    assert.ok(INDEX_SRC.includes('contactDirectoryMod?.indexFromContactsEvent?.(primeSock, contacts)'), 'upsert feed call missing');
    assert.ok(INDEX_SRC.includes('contactDirectoryMod?.indexFromContactsEvent?.(primeSock, update)'), 'update feed call missing');
    assert.ok(INDEX_SRC.includes('contactDirectoryMod?.indexFromHistorySync?.(primeSock, { contacts, chats })'), 'history feed call missing');
    // Every feed call sits inside a try/catch (never breaks the socket flow).
    const feedLines = INDEX_SRC.split('\n').filter((l) => l.includes('contactDirectoryMod?.indexFrom'));
    assert.equal(feedLines.length, 3, `expected 3 feed calls, got ${feedLines.length}`);
    for (const line of feedLines) {
        assert.ok(/try \{.*\} catch \{\}/.test(line.trim()), `feed call not try/catch-guarded: ${line.trim()}`);
    }
});

test('S10/static: history handler tolerates a missing payload (destructure default)', () => {
    assert.ok(INDEX_SRC.includes("primeSock.ev.on('messaging-history.set', ({ contacts, chats } = {}) => {"),
        'history handler must default-destructure so a null payload cannot throw');
});

test('S10/static: S10 touches only index.js wiring (no version / no other hook)', () => {
    assert.ok(!/2\.2\.0-ULTRA|1\.0\.0-ULTRA/.test(INDEX_SRC.split('\n').filter((l) => l.includes('S10')).join('\n')),
        'S10 lines must not touch the version');
});

// --- 2. Behavioural (vm sandbox + real contactDirectory, temp cwd) ----------
test('S10/behaviour: contacts.upsert feeds the primary (root) tenant index', () => {
    const sock = makeMockSock(ROOT_PHONE);
    const { activity, memory } = runRegistrations({ sock, contactDirectoryMod: contactDirectory });
    assert.equal(activity.n, 0, 'no activity before any event');
    sock.handlers['contacts.upsert']([
        { id: '8801911111111@s.whatsapp.net', name: 'Ripon', notify: 'Ripon Vai' },
        { id: '8801922222222@s.whatsapp.net', notify: 'Karim' },
        { id: '120363000000000000@g.us', name: 'Some Group' }, // groups skipped
        { id: 'status@broadcast', name: 'Status' }, // skipped
    ]);
    assert.equal(activity.n, 1, 'recordSocketActivity still runs');
    assert.equal(memory.n, 1, 'existing syncContactsToMemory still runs');
    const idx = readIndex('root');
    assert.ok(idx, 'root contacts_index.json must exist after upsert');
    assert.equal(idx.entries['8801911111111']?.savedName, 'Ripon');
    assert.equal(idx.entries['8801911111111']?.pushName, 'Ripon Vai');
    assert.equal(idx.entries['8801922222222']?.pushName, 'Karim');
    assert.ok(!idx.entries['120363000000000000'], 'groups must not be indexed');
    assert.ok(!idx.entries['status'], 'status@broadcast must not be indexed');
    // findContacts (the .bc / contact-search consumer) sees the new entry.
    const hits = contactDirectory.findContacts(sock, 'Ripon');
    assert.ok(hits.some((h) => h.phone === '8801911111111'), 'findContacts must find the upserted contact');
});

test('S10/behaviour: messaging-history.set seeds contacts + chats (inInbox)', () => {
    const sock = makeMockSock(ROOT_PHONE);
    runRegistrations({ sock, contactDirectoryMod: contactDirectory });
    sock.handlers['messaging-history.set']({
        contacts: [{ id: '8801933333333@s.whatsapp.net', name: 'Sakib', notify: 'Sakib' }],
        chats: [{ id: '8801944444444@s.whatsapp.net', conversationTimestamp: 1764000000 }],
    });
    const idx = readIndex('root');
    assert.equal(idx.entries['8801933333333']?.savedName, 'Sakib');
    assert.equal(idx.entries['8801944444444']?.inInbox, true, 'chat with a timestamp marks inInbox');
    const hits = contactDirectory.findContacts(sock, 'Sakib');
    assert.ok(hits.some((h) => h.phone === '8801933333333'));
});

test('S10/behaviour: contacts.update refreshes an existing entry', () => {
    const sock = makeMockSock(ROOT_PHONE);
    runRegistrations({ sock, contactDirectoryMod: contactDirectory });
    sock.handlers['contacts.upsert']([{ id: '8801955555555@s.whatsapp.net', name: 'Old Name' }]);
    sock.handlers['contacts.update']([{ id: '8801955555555@s.whatsapp.net', name: 'New Name' }]);
    const idx = readIndex('root');
    assert.equal(idx.entries['8801955555555']?.savedName, 'New Name');
});

test('S10/behaviour: non-root sock writes to its own tenant dir, never root', () => {
    const before = readIndex('root');
    const beforeCount = before ? Object.keys(before.entries).length : 0;
    const sock = makeMockSock(OTHER_PHONE);
    runRegistrations({ sock, contactDirectoryMod: contactDirectory });
    sock.handlers['contacts.upsert']([{ id: '8801966666666@s.whatsapp.net', name: 'Other Tenant Contact' }]);
    const otherIdx = readIndex(OTHER_PHONE);
    assert.ok(otherIdx, 'other tenant index must exist');
    assert.equal(otherIdx.entries['8801966666666']?.savedName, 'Other Tenant Contact');
    const after = readIndex('root');
    assert.equal(after ? Object.keys(after.entries).length : 0, beforeCount, 'root index must be untouched by another tenant');
    assert.ok(!after?.entries['8801966666666'], 'other-tenant contact must not leak into root');
});

// --- 3. Guards: module absent / throwing / payload missing ------------------
test('S10/guard: null contactDirectory module never throws; existing flow intact', () => {
    const sock = makeMockSock(ROOT_PHONE);
    const { activity, memory } = runRegistrations({ sock, contactDirectoryMod: null });
    assert.doesNotThrow(() => sock.handlers['contacts.upsert']([{ id: '8801977777777@s.whatsapp.net', name: 'No Module' }]));
    assert.doesNotThrow(() => sock.handlers['contacts.update']([{ id: '8801977777777@s.whatsapp.net' }]));
    assert.doesNotThrow(() => sock.handlers['messaging-history.set']({ contacts: [], chats: [] }));
    assert.equal(activity.n, 3, 'recordSocketActivity runs even without the module');
    assert.equal(memory.n, 2, 'syncContactsToMemory runs even without the module');
    assert.ok(!readIndex('root')?.entries['8801977777777'], 'nothing indexed without the module');
});

test('S10/guard: throwing contactDirectory module never throws; flow intact', () => {
    const throwing = {
        indexFromContactsEvent: () => { throw new Error('mock index boom'); },
        indexFromHistorySync: () => { throw new Error('mock history boom'); },
    };
    const sock = makeMockSock(ROOT_PHONE);
    const { activity } = runRegistrations({ sock, contactDirectoryMod: throwing });
    assert.doesNotThrow(() => sock.handlers['contacts.upsert']([{ id: '8801988888888@s.whatsapp.net' }]));
    assert.doesNotThrow(() => sock.handlers['messaging-history.set']({ contacts: [], chats: [] }));
    assert.equal(activity.n, 2);
});

test('S10/guard: messaging-history.set with no payload does not throw', () => {
    const sock = makeMockSock(ROOT_PHONE);
    runRegistrations({ sock, contactDirectoryMod: contactDirectory });
    assert.doesNotThrow(() => sock.handlers['messaging-history.set']());
    assert.doesNotThrow(() => sock.handlers['messaging-history.set'](undefined));
});
