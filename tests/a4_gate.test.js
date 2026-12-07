'use strict';
/**
 * v8.0 U16 A4 — approved-list gate + daily rate limit (lib/xApproved.js).
 * The store path is redirected to a temp file per test run; the real
 * data/xApproved.json is never touched by the suite.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const xApproved = require('../lib/xApproved');

const PRIME = '8801869332798@s.whatsapp.net';
const PRIME_DEVICE = '8801869332798:47@s.whatsapp.net';
const FRIEND = '8801912345678@s.whatsapp.net';
const STRANGER = '8801711111111@s.whatsapp.net';

function freshStore(t) {
    const p = path.join(os.tmpdir(), `a4-xapproved-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    xApproved.setStorePathForTests(p);
    xApproved.resetForTests();
    t.after(() => {
        xApproved.setStorePathForTests(null);
        try { fs.unlinkSync(p); } catch {}
    });
    return p;
}

test('A4/gate-1: owner passes WITHOUT being in the list (checked FIRST)', (t) => {
    freshStore(t);
    assert.equal(xApproved.isXApproved(PRIME, null), true, 'owner must pass even with an empty list');
    assert.equal(xApproved.isXApproved(PRIME_DEVICE, null), true, 'device-suffixed owner JID is the same owner');
    assert.equal(xApproved.isXApproved(STRANGER, null), false, 'stranger must not pass');
});

test('A4/gate-2: add/list/remove — numbers canonicalize, list is masked', (t) => {
    freshStore(t);
    const added = xApproved.addApproved('01812345678', '8801869332798');
    assert.equal(added.ok, true);
    assert.equal(added.added, true);
    assert.equal(added.jid, '8801812345678', '018… canonicalizes to 88018…');
    assert.equal(xApproved.addApproved('+8801912345678').added, true);
    assert.equal(xApproved.addApproved('01812345678').added, false, 're-add is idempotent');
    assert.equal(xApproved.addApproved('not-a-number').ok, false);
    assert.equal(xApproved.addApproved('not-a-number').reason, 'bad-number');

    assert.equal(xApproved.isXApproved(FRIEND, null), true);
    assert.equal(xApproved.isXApproved('8801912345678:3@s.whatsapp.net', null), true, 'device suffix, same person');
    assert.equal(xApproved.isXApproved('8801812345678@s.whatsapp.net', null), true);

    const list = xApproved.listApproved();
    assert.equal(list.length, 2);
    assert.ok(list.every((e) => e.masked.includes('••••••')), 'listed numbers must be masked');
    assert.ok(list.some((e) => e.masked === '018••••••78'), `mask form wrong: ${JSON.stringify(list)}`);
    assert.ok(!JSON.stringify(list).includes('8801812345678'), 'full number must never appear in the list output');

    assert.equal(xApproved.removeApproved('01812345678').removed, true);
    assert.equal(xApproved.isXApproved('8801812345678@s.whatsapp.net', null), false);
    assert.equal(xApproved.removeApproved('01812345678').removed, false, 'second remove is a no-op');
});

test('A4/gate-3: maskNumber forms', () => {
    assert.equal(xApproved.maskNumber('8801869332798'), '018••••••98');
    assert.equal(xApproved.maskNumber('8801912345678'), '019••••••78');
    assert.equal(xApproved.maskNumber(''), '••••••');
});

test('A4/gate-4: daily cap — 20 videos, then deny (in-memory)', (t) => {
    freshStore(t);
    xApproved.addApproved('01812345678');
    for (let i = 0; i < 20; i++) {
        assert.equal(xApproved.checkRate(FRIEND).ok, true, `send ${i + 1} must be allowed`);
        xApproved.recordVideoSent(FRIEND);
    }
    const denied = xApproved.checkRate(FRIEND);
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'daily-limit');
    assert.equal(denied.count, 20);
    // Another user is unaffected.
    assert.equal(xApproved.checkRate('8801812345678@s.whatsapp.net').ok, true);
    // A restart (reset) clears the in-memory counter.
    xApproved.resetForTests();
    assert.equal(xApproved.checkRate(FRIEND).ok, true);
});

test('A4/gate-5: denial logs only a hash — senderHash never equals the id', () => {
    const h = xApproved.senderHash(PRIME);
    assert.equal(h.length, 8);
    assert.ok(!h.includes('8801869332798'));
    assert.notEqual(xApproved.senderHash(PRIME), xApproved.senderHash(FRIEND));
});
