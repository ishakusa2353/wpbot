'use strict';
/**
 * Maya Stage 3 Phase B — B10 socket tuning.
 *
 * Verifies settings.maya.socket (Q6 table values) plus source-level
 * wiring checks for the two socket call sites (index.js primary +
 * lib/sessionManager.js subs), the main.js read-only label path, and
 * the new lib/tenantManager.js getSessionOwnerContact accessor
 * (unit-tested with fake socks — read-only, no disk writes).
 *
 * Honest note: Baileys rc14 has NO `presence.alwaysOnline` socket
 * option (verified in node_modules Types/Socket.d.ts) — that table row
 * is covered by markOnlineOnConnect:false; no dead knob was added.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const settings = require('../settings');
const tenantManager = require('../lib/tenantManager');

const SM_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const TM_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'tenantManager.js'), 'utf8');

test('B10: settings socket knobs — Q6 table values', () => {
    const sock = settings.maya.socket;
    assert.equal(sock.qrTimeout, 45000);
    assert.equal(sock.connectTimeoutMs, 30000);
    assert.equal(sock.keepAliveIntervalMs, 30000);
    assert.equal(sock.retryRequestDelayMs, 350);
    assert.equal(sock.maxMsgRetryCount, 4);
    assert.deepEqual(sock.transactionOpts, { maxCommitRetries: 10, delayBetweenTriesMs: 3000 });
    assert.equal(sock.msgRetryCacheTtlSec, 3600);
    assert.equal(sock.markOnlineOnConnect, false);
    assert.equal(sock.syncFullHistory, false);
    // No dead presence knob: Baileys rc14 has no presence.alwaysOnline
    // socket option (verified in Types/Socket.d.ts).
    assert.equal('presenceAlwaysOnline' in sock, false);
});

test('B10: sub socket (sessionManager) reads every opt from settings', () => {
    const start = SM_SRC.indexOf('const socketOpts = {');
    assert.ok(start > 0, 'sub socketOpts block not found');
    const block = SM_SRC.slice(start, SM_SRC.indexOf('const subSock = makeWASocket(socketOpts);', start));
    assert.ok(block.includes('markOnlineOnConnect: settings.maya?.socket?.markOnlineOnConnect === true'), 'markOnline must come from settings (default false)');
    assert.ok(block.includes('qrTimeout: Number(settings.maya?.socket?.qrTimeout) || 45000'), 'qrTimeout must come from settings');
    assert.ok(block.includes('syncFullHistory: settings.maya?.socket?.syncFullHistory === true'), 'syncFullHistory must come from settings (default false)');
    assert.ok(block.includes('maxMsgRetryCount: Number(settings.maya?.socket?.maxMsgRetryCount) || 4'), 'maxMsgRetryCount must be 4 from settings');
    assert.ok(block.includes('retryRequestDelayMs: Number(settings.maya?.socket?.retryRequestDelayMs) || 350'), 'retryRequestDelayMs must be 350 from settings');
    assert.ok(block.includes('transactionOpts: {'), 'transactionOpts must be present');
    assert.ok(block.includes('maxCommitRetries: Number(settings.maya?.socket?.transactionOpts?.maxCommitRetries) || 10'), 'tx maxCommitRetries must be 10');
    assert.ok(block.includes('connectTimeoutMs: Number(settings.maya?.socket?.connectTimeoutMs) || 30000'), 'connectTimeoutMs must be 30000 from settings');
    assert.ok(block.includes('keepAliveIntervalMs: Number(settings.maya?.socket?.keepAliveIntervalMs) || 30000'), 'keepAliveIntervalMs must be 30000 from settings');
    assert.ok(!block.includes('maxMsgRetryCount: 1,'), 'old hardcoded maxMsgRetryCount 1 must be gone');
    assert.ok(!block.includes('retryRequestDelayMs: 600,'), 'old hardcoded retryRequestDelayMs 600 must be gone');
    assert.ok(!block.includes('keepAliveIntervalMs: 25000'), 'old hardcoded keepAliveIntervalMs 25000 must be gone');
    assert.ok(SM_SRC.includes('stdTTL: Number(settings.maya?.socket?.msgRetryCacheTtlSec) || 3600'), 'sub retry cache TTL must be 3600 from settings');
    // The pairing code-entry window itself is untouched.
    assert.ok(SM_SRC.includes('PAIRING_TIMEOUT_MS'), 'pairing window constant must survive (code-entry window)');
});

test('B10: primary socket (index.js) reads every opt from settings', () => {
    const start = INDEX_SRC.indexOf('const socketOpts = {');
    assert.ok(start > 0, 'primary socketOpts block not found');
    const block = INDEX_SRC.slice(start, INDEX_SRC.indexOf('const primeSock = makeWASocket(socketOpts);', start));
    assert.ok(block.includes('markOnlineOnConnect: settings.maya?.socket?.markOnlineOnConnect === true'), 'markOnline must come from settings (default false)');
    assert.ok(block.includes('qrTimeout: Number(settings.maya?.socket?.qrTimeout) || 45000'), 'qrTimeout must come from settings');
    assert.ok(block.includes('syncFullHistory: settings.maya?.socket?.syncFullHistory === true'), 'syncFullHistory must come from settings (default false)');
    assert.ok(block.includes('maxMsgRetryCount: Number(settings.maya?.socket?.maxMsgRetryCount) || 4'), 'maxMsgRetryCount must be 4 from settings');
    assert.ok(block.includes('retryRequestDelayMs: Number(settings.maya?.socket?.retryRequestDelayMs) || 350'), 'retryRequestDelayMs must be 350 from settings');
    assert.ok(block.includes('transactionOpts: {'), 'transactionOpts must be present');
    assert.ok(block.includes('connectTimeoutMs: Number(settings.maya?.socket?.connectTimeoutMs) || 30000'), 'connectTimeoutMs must be 30000 from settings');
    assert.ok(block.includes('keepAliveIntervalMs: Number(settings.maya?.socket?.keepAliveIntervalMs) || 30000'), 'keepAliveIntervalMs must be 30000 from settings');
    assert.ok(!block.includes('maxMsgRetryCount: 2,'), 'old hardcoded maxMsgRetryCount 2 must be gone');
    assert.ok(!block.includes('retryRequestDelayMs: 500,'), 'old hardcoded retryRequestDelayMs 500 must be gone');
    assert.ok(!block.includes('keepAliveIntervalMs: 20000'), 'old hardcoded keepAliveIntervalMs 20000 must be gone');
    assert.ok(INDEX_SRC.includes('stdTTL: Number(settings.maya?.socket?.msgRetryCacheTtlSec) || 3600'), 'primary retry cache TTL must be 3600 from settings');
});

test('B10: main.js getTenantOwnerLabel uses the read-only path (no disk write)', () => {
    const start = MAIN_SRC.indexOf('function getTenantOwnerLabel(sock) {');
    assert.ok(start > 0, 'getTenantOwnerLabel not found');
    const fn = MAIN_SRC.slice(start, MAIN_SRC.indexOf('\n}\n', start));
    assert.ok(fn.includes('getOwnerDisplayLabelReadOnly?.(sock)'), 'must call the read-only label');
    assert.ok(!fn.includes('getOwnerDisplayLabel?.(sock)'), 'must NOT call the writing getOwnerDisplayLabel');
});

test('B10: getSessionOwnerContact — root session canonicalizes phone/lid/name', () => {
    const contact = tenantManager.getSessionOwnerContact({ user: { id: '8801869332798:12@s.whatsapp.net' } });
    assert.deepEqual(Object.keys(contact).sort(), ['lid', 'ownerDisplayName', 'phone'], 'exactly the 3 canonical fields, no new ones');
    assert.equal(contact.phone, '8801869332798');
    assert.equal(typeof contact.ownerDisplayName, 'string');
    assert.ok(contact.ownerDisplayName.length > 0, 'root owner name must resolve');
});

test('B10: getSessionOwnerContact — sub session without a profile reports empty name', () => {
    const contact = tenantManager.getSessionOwnerContact({ user: { id: '8801799999999:3@s.whatsapp.net' } });
    assert.equal(contact.phone, '8801799999999');
    assert.equal(contact.ownerDisplayName, '', 'no profile file => empty name (never invent one)');
});

test('B10: getSessionOwnerContact — LID-only sock + null sock', () => {
    const lidContact = tenantManager.getSessionOwnerContact({ user: { lid: '214401160331317@lid' } });
    assert.equal(lidContact.phone, '');
    // normalizeLid keeps the canonical '@lid' suffix.
    assert.equal(lidContact.lid, '214401160331317@lid');
    assert.deepEqual(tenantManager.getSessionOwnerContact(null), { phone: '', lid: '', ownerDisplayName: '' });
    assert.deepEqual(tenantManager.getSessionOwnerContact({}), { phone: '', lid: '', ownerDisplayName: '' });
});

test('B10: tenantManager exports the accessor (additive only)', () => {
    assert.ok(TM_SRC.includes('getSessionOwnerContact,'), 'accessor must be exported');
    assert.equal(typeof tenantManager.getSessionOwnerContact, 'function');
});
