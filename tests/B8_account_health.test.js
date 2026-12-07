'use strict';
/**
 * Maya Stage 3 Phase B — B8 account health + CAPPED gate.
 *
 * Verifies lib/accountHealth.js directly (fetch/throttle/degrade,
 * cap updates, gate rules) plus safeSend regression tests through the
 * real lib/mayaCore.js (mock socket) and source-level wiring checks
 * for lib/ownerAgent.js / index.js / settings.js.
 *
 * Gate contract (Q5): unknown health => ALLOW (fail-open); owner chat,
 * groups and reactions are NEVER blocked; a block NEVER silently drops
 * (safeSend returns a short Bengali message).
 *
 * The Baileys APIs exist in the installed 7.0.0-rc14 (verified):
 * fetchAccountReachoutTimelock / fetchNewChatMessageCap /
 * 'message-capping.update'.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const accountHealth = require('../lib/accountHealth');
const mayaCore = require('../lib/mayaCore');
const settings = require('../settings');

const MAYA_CORE_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaCore.js'), 'utf8');
const OWNER_AGENT_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'ownerAgent.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');

const ROOT_JID = '8801869332798@s.whatsapp.net';
const NEW_CHAT = '8801711111111@s.whatsapp.net';
const OLD_CHAT = '8801722222222@s.whatsapp.net';

function mockHealthSock(overrides) {
    return {
        fetchAccountReachoutTimelock: async () => ({ isActive: false, enforcementType: 'DEFAULT' }),
        fetchNewChatMessageCap: async () => ({ total_quota: 10, used_quota: 2, capping_status: 'NONE' }),
        ...(overrides || {})
    };
}

function mockSendSock() {
    const calls = [];
    return {
        calls,
        user: { id: '8801869332798:12@s.whatsapp.net' },
        sendMessage: async (jid, payload) => {
            calls.push({ jid, payload });
            return { key: { id: 'mock-msg-1' } };
        }
    };
}

function setCapped() {
    accountHealth._clearAll();
    const upd = accountHealth.onCapUpdate('root', { capping_status: 'CAPPED', total_quota: 10, used_quota: 10 });
    assert.equal(upd.notify, true);
}

test('B8: fetchHealth — stores timelock + cap; snapshot reflects them', async () => {
    accountHealth._clearAll();
    assert.equal(accountHealth.isHealthKnown('root'), false);
    const res = await accountHealth.fetchHealth(mockHealthSock({
        fetchAccountReachoutTimelock: async () => ({ isActive: true, timeEnforcementEnds: new Date(Date.now() + 3600000), enforcementType: 'BIZ_QUALITY' }),
        fetchNewChatMessageCap: async () => ({ total_quota: 10, used_quota: 10, capping_status: 'CAPPED' })
    }), 'root', { fetchIntervalMs: 1800000, nowMs: 1000 });
    assert.equal(res.ok, true);
    const snap = accountHealth.getHealthSnapshot('root');
    assert.equal(snap.known, true);
    assert.equal(snap.timelockActive, true);
    assert.equal(snap.capStatus, 'CAPPED');
    assert.equal(snap.usedQuota, 10);
    assert.equal(snap.totalQuota, 10);
});

test('B8: fetchHealth — throttles inside fetchIntervalMs; force bypasses', async () => {
    accountHealth._clearAll();
    let calls = 0;
    const sock = mockHealthSock({
        fetchNewChatMessageCap: async () => { calls++; return { capping_status: 'NONE' }; }
    });
    await accountHealth.fetchHealth(sock, 'root', { fetchIntervalMs: 1800000, nowMs: 1000 });
    const cached = await accountHealth.fetchHealth(sock, 'root', { fetchIntervalMs: 1800000, nowMs: 2000 });
    assert.equal(cached.cached, true);
    assert.equal(calls, 1);
    await accountHealth.fetchHealth(sock, 'root', { fetchIntervalMs: 1800000, nowMs: 2000, force: true });
    assert.equal(calls, 2);
    await accountHealth.fetchHealth(sock, 'root', { fetchIntervalMs: 1800000, nowMs: 2000000 });
    assert.equal(calls, 3, 'after the interval a fresh fetch runs');
});

test('B8: fetchHealth — graceful degrade when the socket lacks the APIs', async () => {
    accountHealth._clearAll();
    const res = await accountHealth.fetchHealth({}, 'root', {});
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'unsupported');
    assert.equal(accountHealth.isHealthKnown('root'), false, 'gate must stay fail-open');
    // One fn present, one failing: partial success still counts as known.
    const partial = await accountHealth.fetchHealth(mockHealthSock({
        fetchAccountReachoutTimelock: async () => { throw new Error('mex fail'); }
    }), 'root', { force: true });
    assert.equal(partial.ok, true);
    assert.equal(accountHealth.isHealthKnown('root'), true);
});

test('B8: onCapUpdate — CAPPED notifies once per episode, then resets', () => {
    accountHealth._clearAll();
    assert.deepEqual(accountHealth.onCapUpdate('root', { capping_status: 'FIRST_WARNING' }), { changed: true, status: 'FIRST_WARNING', notify: false });
    const first = accountHealth.onCapUpdate('root', { capping_status: 'CAPPED' });
    assert.deepEqual(first, { changed: true, status: 'CAPPED', notify: true });
    const again = accountHealth.onCapUpdate('root', { capping_status: 'CAPPED' });
    assert.equal(again.notify, false, 'second CAPPED update must not re-notify');
    assert.equal(again.changed, false);
    const cleared = accountHealth.onCapUpdate('root', { capping_status: 'NONE' });
    assert.equal(cleared.changed, true);
    const second = accountHealth.onCapUpdate('root', { capping_status: 'CAPPED' });
    assert.equal(second.notify, true, 'a new CAPPED episode notifies again');
});

test('B8: onTimelockUpdate — active timelock stored; expired end is inactive', () => {
    accountHealth._clearAll();
    const active = accountHealth.onTimelockUpdate('root', { isActive: true, timeEnforcementEnds: new Date(Date.now() + 60000) });
    assert.equal(active.active, true);
    assert.equal(accountHealth.getHealthSnapshot('root').timelockActive, true);
    const expired = accountHealth.onTimelockUpdate('root', { isActive: true, timeEnforcementEnds: new Date(Date.now() - 1000) });
    assert.equal(expired.active, false);
    const inactive = accountHealth.onTimelockUpdate('root', { isActive: false });
    assert.equal(inactive.active, false);
});

test('B8: gate — unknown health allows; owner/old-chat/warning allow; CAPPED+new blocks', () => {
    accountHealth._clearAll();
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true }).blocked, false, 'unknown health must fail-open');
    accountHealth.onCapUpdate('root', { capping_status: 'FIRST_WARNING' });
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true }).blocked, false, 'warnings never block');
    accountHealth.onCapUpdate('root', { capping_status: 'CAPPED' });
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true }).blocked, true);
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true }).reason, 'capped');
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: false }).blocked, false, 'old chat always allowed');
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true, isOwner: true }).blocked, false, 'owner never blocked');
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: undefined }).blocked, false, 'unknown newness => allow');
});

test('B8: gate — active timelock blocks new chats; expired does not', () => {
    accountHealth._clearAll();
    accountHealth.onTimelockUpdate('root', { isActive: true, timeEnforcementEnds: new Date(Date.now() + 60000) });
    const blocked = accountHealth.isNewChatBlocked('root', { isNew: true });
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.reason, 'timelock');
    accountHealth.onTimelockUpdate('root', { isActive: true, timeEnforcementEnds: new Date(Date.now() - 1000) });
    assert.equal(accountHealth.isNewChatBlocked('root', { isNew: true }).blocked, false);
});

test('B8: blockedMessage — short Bengali, never empty', () => {
    for (const reason of ['capped', 'timelock']) {
        const msg = accountHealth.blockedMessage(reason);
        assert.ok(typeof msg === 'string' && msg.length > 10 && msg.length < 200, `blocked message for ${reason} wrong length`);
    }
    assert.ok(accountHealth.blockedMessage('capped').includes('CAPPED'));
    assert.ok(accountHealth.blockedMessage('timelock').includes('timelock'));
});

test('B8: known-chats set — seed + markSent + hasSentTo', () => {
    accountHealth._clearAll();
    assert.equal(accountHealth.seedKnownChats('root', [OLD_CHAT, '8801733333333@s.whatsapp.net']), 2);
    assert.equal(accountHealth.hasSentTo('root', OLD_CHAT), true);
    assert.equal(accountHealth.hasSentTo('root', NEW_CHAT), false);
    accountHealth.markSent('root', NEW_CHAT);
    assert.equal(accountHealth.hasSentTo('root', NEW_CHAT), true);
});

test('B8: safeSend regression — CAPPED + new chat is blocked (no send, Bengali reply)', async () => {
    setCapped();
    const sock = mockSendSock();
    const res = await mayaCore.safeSend(sock, NEW_CHAT, { text: 'hello' }, { isNewChat: true });
    assert.equal(sock.calls.length, 0, 'blocked send must never reach sendMessage');
    assert.equal(res?.blocked, true);
    assert.equal(res?.reason, 'capped');
    assert.ok(typeof res?.message === 'string' && res.message.includes('CAPPED'));
});

test('B8: safeSend regression — CAPPED allows old chat, owner chat, groups, reactions', async () => {
    setCapped();
    const sock = mockSendSock();
    // Old chat (explicit flag).
    assert.ok(await mayaCore.safeSend(sock, OLD_CHAT, { text: 'hi' }, { isNewChat: false }));
    // Owner chat (self chat) — no flag needed.
    assert.ok(await mayaCore.safeSend(sock, ROOT_JID, { text: 'hi' }));
    // Group — never a "new individual chat".
    assert.ok(await mayaCore.safeSend(sock, '120363000000000000@g.us', { text: 'hi' }, { isNewChat: true }));
    // Reaction — outside the gate.
    assert.ok(await mayaCore.safeSend(sock, NEW_CHAT, { react: { text: '❤️', key: { id: 'x' } } }, { isNewChat: true }));
    assert.equal(sock.calls.length, 4);
});

test('B8: safeSend regression — unknown health allows (fail-open); a sent chat stops being new', async () => {
    accountHealth._clearAll();
    const sock = mockSendSock();
    assert.ok(await mayaCore.safeSend(sock, NEW_CHAT, { text: 'first' }));
    assert.equal(sock.calls.length, 1);
    // Now the account becomes CAPPED — but this chat was already messaged.
    accountHealth.onCapUpdate('root', { capping_status: 'CAPPED' });
    assert.ok(await mayaCore.safeSend(sock, NEW_CHAT, { text: 'second' }), 'previously messaged chat must still send under CAPPED');
    assert.equal(sock.calls.length, 2);
    // A genuinely new chat is still blocked.
    const blocked = await mayaCore.safeSend(sock, '8801799999999@s.whatsapp.net', { text: 'third' });
    assert.equal(blocked?.blocked, true);
    assert.equal(sock.calls.length, 2);
});

test('B8: settings knobs — fetchIntervalMs 1800000 / notifyOnce true', () => {
    assert.equal(settings.accountHealth.fetchIntervalMs, 1800000);
    assert.equal(settings.accountHealth.notifyOnce, true);
});

test('B8: mayaCore gate wiring — block return, exemptions, markSent', () => {
    assert.ok(MAYA_CORE_SRC.includes('isNewChatBlocked'), 'safeSend must call the gate');
    assert.ok(MAYA_CORE_SRC.includes("return { blocked: true, reason: gate.reason"), 'block must return the Bengali message object');
    assert.ok(MAYA_CORE_SRC.includes("!payload.react"), 'reactions must be outside the gate');
    assert.ok(MAYA_CORE_SRC.includes("target.endsWith('@s.whatsapp.net')"), 'gate must apply to individual chats');
    assert.ok(MAYA_CORE_SRC.includes("target.endsWith('@s.whatsapp.net') || target.includes('@lid')"), 'LID chats are individual too');
    assert.ok(MAYA_CORE_SRC.includes("accountHealth?.markSent?.("), 'successful sends must mark the chat known');
    assert.ok(MAYA_CORE_SRC.includes('_healthSessionId'), 'session id must resolve (root for primary)');
});

test('B8: ownerAgent — sendToTargets requires safeSendFn (no raw fallback)', () => {
    assert.ok(OWNER_AGENT_SRC.includes('safeSendFn is required (B8'), 'missing sender must throw loudly');
    const region = OWNER_AGENT_SRC.slice(OWNER_AGENT_SRC.indexOf('async sendToTargets'), OWNER_AGENT_SRC.indexOf('async sendToTargets') + 2000);
    const codeOnly = region.replace(/\/\/[^\n]*/g, '');
    assert.ok(!codeOnly.includes('sock.sendMessage('), 'sendToTargets must not call raw sendMessage');
    assert.ok(codeOnly.includes('await safeSendFn(sock, t.chatId'), 'sendToTargets must send via safeSendFn');
});

test('B8: index.js — fetchHealth on open + cap listener + /health snapshot + WORKING payload', () => {
    assert.ok(INDEX_SRC.includes("fetchHealth?.(primeSock, 'root'"), 'open must fetch health');
    assert.ok(INDEX_SRC.includes("'message-capping.update'"), 'cap listener must be registered');
    assert.ok(INDEX_SRC.includes('onCapUpdate?.'), 'listener must feed onCapUpdate');
    assert.ok(INDEX_SRC.includes('accountHealthMod?.getHealthSnapshot?.'), '/health must carry the snapshot');
    assert.ok(INDEX_SRC.includes("healthExtra.accountHealth"), '/health field must be accountHealth');
    assert.ok(INDEX_SRC.includes("health: { known: snap.known, capped:"), 'WORKING payload must carry the health summary');
    assert.ok(INDEX_SRC.includes('onTimelockUpdate?.'), 'connection.update must feed timelock updates');
});
