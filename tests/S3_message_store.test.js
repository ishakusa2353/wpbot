'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-6 message-store tests.
 *
 * S3_message_store: key tenantId + messageId (cross-tenant same id
 * isolated); profile caps 200/500/1500 with FIFO eviction; getMessage
 * returns the stored .message; restart-clear is acceptable (in-memory);
 * bad keys rejected. Pure in-memory module.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ms = require('../lib/mayaMessageStore');

const mek = (id, text) => ({ key: { id, remoteJid: '8801000000000@s.whatsapp.net' }, message: { conversation: text || 'hi' } });

test('capacity: profile caps are 200/500/1500, default 500', () => {
    assert.equal(ms.capacityForProfile('lite'), 200);
    assert.equal(ms.capacityForProfile('LITE'), 200);
    assert.equal(ms.capacityForProfile('standard'), 500);
    assert.equal(ms.capacityForProfile('ultra'), 1500);
    assert.equal(ms.capacityForProfile('ULTRA'), 1500);
    assert.equal(ms.capacityForProfile('unknown'), 500);
    assert.equal(ms.capacityForProfile(), 500);
    assert.equal(ms.DEFAULT_CAPACITY, 500);
});

test('put/get: stores and returns the full message by tenant + id', async () => {
    ms._clearAll();
    assert.equal(ms.put('root', 'mid1', mek('mid1', 'hello')), true);
    assert.deepEqual(ms.get('root', 'mid1'), mek('mid1', 'hello'));
    assert.deepEqual(await ms.getMessage('root', { id: 'mid1' }), { conversation: 'hello' });
    ms._clearAll();
});

test('isolation: same message id in two tenants stays separate', async () => {
    ms._clearAll();
    ms.put('root', 'mid1', mek('mid1', 'root-msg'));
    ms.put('8801000000001', 'mid1', mek('mid1', 'sub-msg'));
    assert.equal(ms.get('root', 'mid1').message.conversation, 'root-msg');
    assert.equal(ms.get('8801000000001', 'mid1').message.conversation, 'sub-msg');
    assert.equal((await ms.getMessage('root', { id: 'mid1' })).conversation, 'root-msg');
    assert.equal(ms.size('root'), 1);
    assert.equal(ms.size('8801000000001'), 1);
    ms._clearAll();
});

test('eviction: over capacity the oldest entry goes first (FIFO)', () => {
    ms._clearAll();
    for (let i = 0; i < 5; i++) ms.put('root', `m${i}`, mek(`m${i}`), { capacity: 3 });
    assert.equal(ms.size('root'), 3);
    assert.equal(ms.get('root', 'm0'), undefined);
    assert.equal(ms.get('root', 'm1'), undefined);
    assert.ok(ms.get('root', 'm2'));
    assert.ok(ms.get('root', 'm4'));
    ms._clearAll();
});

test('eviction: re-putting an existing id does not grow the store or evict', () => {
    ms._clearAll();
    ms.put('root', 'm0', mek('m0', 'v1'), { capacity: 2 });
    ms.put('root', 'm1', mek('m1'), { capacity: 2 });
    ms.put('root', 'm0', mek('m0', 'v2'), { capacity: 2 });
    assert.equal(ms.size('root'), 2);
    assert.equal(ms.get('root', 'm0').message.conversation, 'v2');
    assert.ok(ms.get('root', 'm1'));
    ms._clearAll();
});

test('getMessage: unknown id / bad key returns undefined, never throws', async () => {
    ms._clearAll();
    assert.equal(await ms.getMessage('root', { id: 'nope' }), undefined);
    assert.equal(await ms.getMessage('root', {}), undefined);
    assert.equal(await ms.getMessage('root', null), undefined);
    assert.equal(ms.get('root', 'nope'), undefined);
    assert.equal(ms.has('root', 'nope'), false);
    ms.put('root', 'mid1', mek('mid1'));
    assert.equal(ms.has('root', 'mid1'), true);
    ms._clearAll();
});

test('keys: empty tenant or id is rejected (key must carry tenantId)', () => {
    ms._clearAll();
    assert.equal(ms.put('', 'mid1', mek('mid1')), false);
    assert.equal(ms.put('root', '', mek('mid1')), false);
    assert.equal(ms.put('root', 'mid1', null), false);
    assert.equal(ms.put(null, 'mid1', mek('mid1')), false);
    assert.equal(ms.size('root'), 0);
    ms._clearAll();
});

test('clear: per-tenant clear drops only that tenant', () => {
    ms._clearAll();
    ms.put('root', 'a', mek('a'));
    ms.put('other', 'a', mek('a'));
    assert.equal(ms.clear('root'), true);
    assert.equal(ms.size('root'), 0);
    assert.equal(ms.size('other'), 1);
    ms._clearAll();
});

test('wiring: getMessage checks the store first in both socket call sites; upsert populates it', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(sm, /mayaMessageStore\?\.getMessage\?\.\(cleanPhone/);
    assert.match(ix, /mayaMessageStoreMod\?\.getMessage\?\.\('root'/);
    assert.match(sm, /mayaMessageStore\?\.put\?\.\(cleanPhone/);
    assert.match(ix, /mayaMessageStoreMod\?\.put\?\.\('root'/);
    // The shared lightweight_store stays the fallback (never removed).
    assert.match(sm, /store\.loadMessage/);
    assert.match(ix, /store\.loadMessage/);
});
