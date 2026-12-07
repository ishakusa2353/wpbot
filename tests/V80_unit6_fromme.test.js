'use strict';
/**
 * v8.0 U6 — fromMe fix (tests/V80_unit6_fromme.test.js).
 *
 * What this pins (audit §5 / §9 V8-U6, directive §3):
 *  (a) The JID-counter fallback in index.js `__MAYA_IS_BOT_OUTGOING__`
 *      NEVER drops a fromMe DOT-COMMAND on the counter alone. The
 *      counter returns true for ANY fromMe message while ANY bot send is
 *      in-flight in that chat — so an owner command typed right after a
 *      bot send (e.g. `.apk Snapseed` in Humayra's inbox) was silently
 *      dropped. After the fix the counter leg is skipped for dot-commands
 *      (id check first, still applies).
 *  (b) The id-matched check stays FIRST: a genuine bot echo (tracked
 *      id) is still dropped — no self-reply loop. The signature leg
 *      (isBotOwnOutgoing) is NOT weakened.
 *  (c) main.js step 1 logs the drop reason instead of returning
 *      silently: 'global-id' | 'global-inflight-counter' | 'core-id' |
 *      'core-signature'.
 *  (d) botSentIds eviction (max 180) unchanged.
 *
 * How the REAL index.js guard is tested without booting the bot:
 * index.js has no require.main guard — requiring it would start the
 * health server, the primary lock and WhatsApp. So the test extracts
 * the EXACT `global.__MAYA_IS_BOT_OUTGOING__ = ...` assignment from
 * the index.js source and evaluates it against a fake global. If the
 * shape changes, extraction throws loudly — that is the pin.
 * The mayaCore leg (id + signature) and the main.js decision helper
 * (shouldDropFromMeMessage) are tested with their real code.
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. All chat
 * JIDs and message ids are fake (u6-… style); no real owner data.
 */

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    trackBotMessage,
    isBotSentMessage,
    isBotOwnOutgoing,
    markOutgoingBotPayload,
} = require('../lib/mayaCore');
const main = require('../main');
const { shouldDropFromMeMessage } = main;

// ── Load the REAL __MAYA_IS_BOT_OUTGOING__ from index.js source ──────
// The assignment is the only occurrence of the marker in the file; the
// function ends at the first `\n};` at column 0. The body references
// only `global.__MAYA_BOT_SENT_IDS__` / `global.__MAYA_BOT_INFLIGHT__`.
function loadRealOutgoingGuard() {
    const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    const marker = 'global.__MAYA_IS_BOT_OUTGOING__ = ';
    const start = src.indexOf(marker);
    assert.notEqual(start, -1, 'U6/pin: __MAYA_IS_BOT_OUTGOING__ assignment not found in index.js');
    const end = src.indexOf('\n};', start);
    assert.notEqual(end, -1, 'U6/pin: __MAYA_IS_BOT_OUTGOING__ closing `};` not found in index.js');
    const code = src.slice(start, end + 3);
    const fn = new Function('global', `${code}\nreturn global.__MAYA_IS_BOT_OUTGOING__;`)(global);
    assert.equal(typeof fn, 'function', 'U6/pin: extracted __MAYA_IS_BOT_OUTGOING__ is not a function');
    return fn;
}

const CHAT = 'u6-chat-1234567890@lid';
const OTHER_CHAT = 'u6-chat-0987654321@lid';

// The in-flight counter is what the 250 ms (captured id) / 1100 ms
// (no id) grace window holds above zero after a bot send — so a
// counter set here IS the "500 ms after a bot send" state.
function setInflight(jid, n = 1) {
    global.__MAYA_BOT_INFLIGHT__.set(String(jid).split('@')[0].split(':')[0], n);
}

test.before(() => {
    if (!global.__MAYA_BOT_SENT_IDS__) global.__MAYA_BOT_SENT_IDS__ = new Set();
    if (!global.__MAYA_BOT_INFLIGHT__) global.__MAYA_BOT_INFLIGHT__ = new Map();
    global.__MAYA_IS_BOT_OUTGOING__ = loadRealOutgoingGuard();
});

test.after(() => {
    delete global.__MAYA_IS_BOT_OUTGOING__;
    global.__MAYA_BOT_SENT_IDS__?.clear?.();
    global.__MAYA_BOT_INFLIGHT__?.clear?.();
});

// ── A. Real index.js guard ────────────────────────────────────────────

test('U6/1 dot-command 500ms after a bot send executes (counter alone never drops it)', () => {
    setInflight(CHAT, 1);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-dot-1', '.apk Snapseed'), false);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-dot-2', '.play Banjaara'), false);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-dot-3', '. apk Snapseed'), false);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-dot-4', '.'), false);
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/2 dot-command with a TRACKED id is still dropped (id check first — no loop)', () => {
    setInflight(CHAT, 1);
    global.__MAYA_BOT_SENT_IDS__.add('u6-echo-id-1');
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-echo-id-1', '.apk Snapseed'), true);
    global.__MAYA_BOT_SENT_IDS__.delete('u6-echo-id-1');
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/3 non-dot text still drops on the counter (fallback unchanged)', () => {
    setInflight(CHAT, 1);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-plain-1', 'hello boss'), true);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-plain-2', '..apk Snapseed'), true);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-plain-3', 'hello boss'), true);
    global.__MAYA_BOT_INFLIGHT__.clear();
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-plain-4', 'hello boss'), false);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(OTHER_CHAT, 'u6-msg-plain-5', 'hello boss'), false);
});

test('U6/4 phone-prefixed in-flight key still counts (Fix 3.4 preserved)', () => {
    global.__MAYA_BOT_INFLIGHT__.set(`15550123456:${CHAT.split('@')[0]}`, 1);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-ph-1', 'hello boss'), true);
    // …but not for a dot-command:
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-ph-2', '.menu'), false);
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/5 no text passed keeps the old behaviour (presence tracking)', () => {
    setInflight(CHAT, 1);
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-notext-1'), true);
    global.__MAYA_BOT_INFLIGHT__.clear();
    assert.equal(global.__MAYA_IS_BOT_OUTGOING__(CHAT, 'u6-msg-notext-2'), false);
});

// ── B. Real mayaCore guard (id + signature, unchanged) ───────────────

test('U6/6 core: tracked id drops the echo (id leg)', () => {
    trackBotMessage({ key: { id: 'u6-core-id-1' } });
    assert.equal(isBotOwnOutgoing(CHAT, 'u6-core-id-1', '.apk Snapseed', false), true);
    assert.equal(isBotSentMessage('u6-core-id-1'), true);
});

test('U6/7 core: signature match drops the echo, then the entry is consumed', () => {
    markOutgoingBotPayload('u6-chat-sig-1', 'status text from the bot');
    assert.equal(isBotOwnOutgoing('u6-chat-sig-1', 'u6-sig-echo-1', 'status text from the bot', false), true);
    // Consumed: the same echo a second time is NOT dropped by signature.
    assert.equal(isBotOwnOutgoing('u6-chat-sig-1', 'u6-sig-echo-2', 'status text from the bot', false), false);
});

test('U6/8 core: unrelated text with an untracked id is NOT dropped', () => {
    assert.equal(isBotOwnOutgoing('u6-chat-nomatch-1', 'u6-nomatch-1', '.apk Snapseed', false), false);
    assert.equal(isBotOwnOutgoing('u6-chat-nomatch-1', 'u6-nomatch-2', 'some other text', false), false);
});

test('U6/9 core: botSentIds eviction at 180 unchanged', () => {
    const ids = Array.from({ length: 181 }, (_, i) => `u6-evict-${i}`);
    for (const id of ids) trackBotMessage({ key: { id } });
    assert.equal(isBotSentMessage(ids[0]), false, 'oldest id must be evicted at 180');
    assert.equal(isBotSentMessage(ids[180]), true, 'newest id must survive');
});

// ── C. main.js decision helper — real guard + real core, as step 1 runs ─

test('U6/10 helper: owner dot-command 500ms after a bot send EXECUTES', () => {
    setInflight(CHAT, 1);
    const r = shouldDropFromMeMessage({ chatId: CHAT, msgId: 'u6-helper-dot-1', rawText: '.apk Snapseed', hasMedia: false });
    assert.deepEqual(r, { drop: false, reason: null });
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/11 helper: genuine bot echo (tracked id) is still dropped — global-id', () => {
    setInflight(CHAT, 1);
    global.__MAYA_BOT_SENT_IDS__.add('u6-helper-echo-1');
    const r = shouldDropFromMeMessage({ chatId: CHAT, msgId: 'u6-helper-echo-1', rawText: '.apk Snapseed', hasMedia: false });
    assert.deepEqual(r, { drop: true, reason: 'global-id' });
    global.__MAYA_BOT_SENT_IDS__.delete('u6-helper-echo-1');
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/12 helper: plain text on the counter drops — global-inflight-counter', () => {
    setInflight(CHAT, 1);
    const r = shouldDropFromMeMessage({ chatId: CHAT, msgId: 'u6-helper-plain-1', rawText: 'hello boss', hasMedia: false });
    assert.deepEqual(r, { drop: true, reason: 'global-inflight-counter' });
    global.__MAYA_BOT_INFLIGHT__.clear();
});

test('U6/13 helper: core id-match drops — core-id', () => {
    trackBotMessage({ key: { id: 'u6-helper-core-id-1' } });
    const r = shouldDropFromMeMessage({ chatId: 'u6-chat-core-id-1', msgId: 'u6-helper-core-id-1', rawText: '.menu', hasMedia: false });
    assert.deepEqual(r, { drop: true, reason: 'core-id' });
});

test('U6/14 helper: core signature-match drops — core-signature', () => {
    markOutgoingBotPayload('u6-chat-core-sig-1', 'bot status line here');
    const r = shouldDropFromMeMessage({ chatId: 'u6-chat-core-sig-1', msgId: 'u6-helper-core-sig-1', rawText: 'bot status line here', hasMedia: false });
    assert.deepEqual(r, { drop: true, reason: 'core-signature' });
});

test('U6/15 helper: dot-command in another inbox with no echo trace executes', () => {
    const r = shouldDropFromMeMessage({ chatId: OTHER_CHAT, msgId: 'u6-helper-other-1', rawText: '.apk Snapseed', hasMedia: false });
    assert.deepEqual(r, { drop: false, reason: null });
});
