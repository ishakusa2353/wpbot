'use strict';
/**
 * Maya FINAL DIRECTIVE §2 carry-overs — M-18(h) + M-27 graph-learn.
 *
 * CARRY_graph_learn: registerPrimarySession + the sub-session register
 * (sessionManager) and indexFromMessage (contactDirectory) now feed
 * phone<->lid pairs into the identity graph — ONLY for a person the
 * graph already knows (non-ROOT); a root phone with a new LID goes to
 * the pending queue (Q4), never silently learned; an unknown person is
 * never auto-created.
 *
 * Isolation: the test chdirs to a tmp dir BEFORE requiring anything
 * (contactDirectory follows cwd) and redirects identityGraph +
 * superOwnerLock to the tmp data dir via their _setDataDirForTests
 * hooks — the real work/data/ files are never touched.
 * sessionManager needs @whiskeysockets/baileys, so the M-18(h)
 * behavioral tests skip when it cannot load (no node_modules); the
 * identityGraph + superOwnerLock guards were un-guarded by D2-1
 * (both modules landed with D1-2/D2-1) — all 7 tests run for real.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-carry-gl-'));
process.chdir(TMP_ROOT);
const TMP_DATA = path.join(TMP_ROOT, 'data');
fs.mkdirSync(TMP_DATA, { recursive: true });

// D2-1 flip: D1-2 (superOwnerLock) + D2-1 (identityGraph) have both
// landed, so these are plain requires now (the CARRY-1 guards are gone).
// sessionManager below stays guarded (baileys may be absent).
const graph = require('../lib/identityGraph');
const lockMod = require('../lib/superOwnerLock');
if (graph) graph._setDataDirForTests(TMP_DATA);
if (lockMod) lockMod._setDataDirForTests(TMP_DATA);
const contactDirectory = require('../lib/contactDirectory');

let sessionManager = null;
try { sessionManager = require('../lib/sessionManager'); } catch { sessionManager = null; }

const ROOT_PHONE = '8801869332798';
const ROOT_LID = '214401160331317@lid';
const FAKE_SOCK = { user: { id: `${ROOT_PHONE}@s.whatsapp.net` } };

function pendingQueue() {
    const f = path.join(TMP_DATA, 'pending_root_lids.json');
    if (!fs.existsSync(f)) return [];
    return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function uidOf(identity) {
    if (!graph) return null;
    return graph.resolveUid(identity)?.uid || null;
}

test('M-18(h): primary register — root phone + NEW lid goes to the pending queue, never learned', (t) => {
    if (!sessionManager) { t.skip('sessionManager needs @whiskeysockets/baileys (no node_modules in this run)'); return; }
    sessionManager.registerPrimarySession(null, { phone: ROOT_PHONE, lid: '999999999999999@lid', isRoot: true });
    const q = pendingQueue();
    const entry = q.find((e) => e.lid === '999999999999999@lid');
    assert.ok(entry, 'new root lid must be queued');
    assert.equal(entry.status, 'pending');
    assert.equal(entry.source, 'sessionManager-primary-register');
    assert.equal(uidOf('999999999999999@lid'), null, 'queued lid must NOT be in the graph');
});

test('M-18(h): primary register — root phone + FROZEN lid queues nothing', (t) => {
    if (!sessionManager) { t.skip('sessionManager needs @whiskeysockets/baileys (no node_modules in this run)'); return; }
    const before = pendingQueue().length;
    sessionManager.registerPrimarySession(null, { phone: ROOT_PHONE, lid: ROOT_LID, isRoot: true });
    assert.equal(pendingQueue().length, before);
});

test('M-18(h): primary register — known non-ROOT person learns the new lid', (t) => {
    if (!sessionManager) { t.skip('sessionManager needs @whiskeysockets/baileys (no node_modules in this run)'); return; }
    const created = graph.createPerson({ phones: ['8801000000001'], displayName: 'Carry Test One' });
    assert.equal(created.ok, true);
    const uid = uidOf('8801000000001');
    assert.ok(uid && uid !== 'ROOT-000');
    assert.equal(uidOf('555555555555555@lid'), null);
    sessionManager.registerPrimarySession(null, { phone: '8801000000001', lid: '555555555555555@lid' });
    assert.equal(uidOf('555555555555555@lid'), uid, 'lid must resolve to the same person');
    assert.equal(uidOf('8801000000001'), uid);
});

test('M-27: indexFromMessage — known non-ROOT sender learns the lid', (t) => {
    const created = graph.createPerson({ phones: ['8801000000002'], displayName: 'Carry Test Two' });
    assert.equal(created.ok, true);
    const uid = uidOf('8801000000002');
    assert.ok(uid && uid !== 'ROOT-000');
    assert.equal(uidOf('666666666666666@lid'), null);
    const contact = contactDirectory.indexFromMessage(FAKE_SOCK, {
        key: { remoteJid: '8801000000002@s.whatsapp.net', remoteJidAlt: '666666666666666@lid', fromMe: false },
        pushName: 'Carry Test Two'
    });
    assert.ok(contact, 'indexing must still return the contact');
    assert.equal(uidOf('666666666666666@lid'), uid, 'lid must resolve to the same person');
});

test('M-27: indexFromMessage — root phone + NEW lid is queued, not learned', (t) => {
    contactDirectory.indexFromMessage(FAKE_SOCK, {
        key: { remoteJid: `${ROOT_PHONE}@s.whatsapp.net`, remoteJidAlt: '777777777777777@lid', fromMe: false },
        pushName: 'Prime Monir'
    });
    const entry = pendingQueue().find((e) => e.lid === '777777777777777@lid');
    assert.ok(entry, 'new root lid must be queued');
    assert.equal(entry.source, 'contactDirectory-indexFromMessage');
    assert.equal(uidOf('777777777777777@lid'), null, 'queued lid must NOT be in the graph');
});

test('M-27: indexFromMessage — unknown person is never auto-created', (t) => {
    contactDirectory.indexFromMessage(FAKE_SOCK, {
        key: { remoteJid: '8801000000003@s.whatsapp.net', remoteJidAlt: '888888888888888@lid', fromMe: false },
        pushName: 'Nobody'
    });
    assert.equal(uidOf('888888888888888@lid'), null);
    assert.equal(uidOf('8801000000003'), null);
    assert.equal(pendingQueue().find((e) => e.lid === '888888888888888@lid'), undefined);
});

test('wiring: both learn calls exist; indexFromMessage adds no auth-path read', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    assert.match(sm, /function learnSessionOwnerPairToGraph\(phone, lid, source\)/);
    assert.match(sm, /learnSessionOwnerPairToGraph\(cleanPhone, cleanLid, 'sessionManager-primary-register'\)/);
    assert.match(sm, /learnSessionOwnerPairToGraph\(actualPhone, actualLid, 'sessionManager-sub-register'\)/);
    // Q4 rules in the helper: root new lid -> queue, root-lid conflict -> skip, ROOT-000 -> skip.
    assert.match(sm, /queueLearnedRootLid\?\.?\(cleanLid/);
    assert.match(sm, /hit\.uid === 'ROOT-000'/);

    const cd = fs.readFileSync(path.join(__dirname, '..', 'lib', 'contactDirectory.js'), 'utf8');
    assert.match(cd, /function learnSenderPairToGraph\(a, b, source\)/);
    assert.match(cd, /learnSenderPairToGraph\(jid, lid, 'contactDirectory-indexFromMessage'\)/);
    const idxFn = cd.slice(cd.indexOf('function indexFromMessage'), cd.indexOf('function indexFromHistorySync'));
    assert.doesNotMatch(idxFn, /isSuperOwner|getOwnerDisplayLabel|isRootSuperOwner/, 'indexFromMessage must not gain an auth-path read');
});
