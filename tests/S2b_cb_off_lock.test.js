// S2b — HF2 (§1.2): `.cb off` universal lock (Text + Voice + LID).
//
// The test runs with CWD = a fresh tmp dir BEFORE requiring chatbot.js:
// CONFIG_FILE (`data/chatbot_pro_config.json`), memoryEngine DATA_DIR and
// the mayaCore lidMap are all `process.cwd()`-based, so no state ever
// touches the repo `data/` dir. The toggle store is `__dirname`-based,
// so it gets `setDataDirForTests(tmp)` explicitly (HF1-A lesson).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s2b-'));
fs.mkdirSync(path.join(TMP_DIR, 'data'), { recursive: true });
process.chdir(TMP_DIR);

// Requires AFTER chdir (see header).
const chatbot = require('../commands/chatbot');
const mayaCore = require('../lib/mayaCore');
const toggleStore = require('../lib/mayaToggleStore');
const autostatus = require('../commands/autostatus');
const { buildDisabledInboxesReport } = require('../lib/primeKnowledge');

const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const CHATBOT_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');

function readBotConfig() {
    return JSON.parse(fs.readFileSync(path.join(TMP_DIR, 'data', 'chatbot_pro_config.json'), 'utf8'));
}

const PN = (n) => `${n}@s.whatsapp.net`;
const LID = (n) => `${n}@lid`;

// Distinct numbers per test — botConfig + memoryEngine are module-level
// and persist across tests in this file.
const PHONE_A = '8801000000001';
const LID_A = '111111111111111';
const PHONE_B = '8801000000002';
const LID_B = '222222222222222';
const PHONE_C = '8801000000003';
const LID_C = '333333333333333';
const PHONE_D = '8801000000004';
const PHONE_E = '8801000000005';
const PHONE_F = '8801000000006';
const GROUP_G = '120363999888777@g.us';
const GROUP_FRESH = '120363000111222@g.us';
const OWNER_JID = '8801869332798@s.whatsapp.net';

test('S2b/1: PN-form disable writes raw JID + phone digits + scope key; all three read back', () => {
    chatbot.setChatDisabled(PN(PHONE_A), PHONE_A, true);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_A), PHONE_A), true);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_A)), true);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_A), ''), true);
    const cfg = readBotConfig();
    assert.equal(cfg.disabledChats[PN(PHONE_A)], true);
    assert.equal(cfg.disabledChats[PHONE_A], true);
    assert.equal(cfg.disabledChats[`dm:phone:${PHONE_A}`], true);
    chatbot.setChatDisabled(PN(PHONE_A), PHONE_A, false);
});

test('S2b/2: LID flip, mapped — PN-off blocks the LID form, and back', () => {
    // Every live message registers its mapping; simulate that first.
    mayaCore.registerLidMapping({ key: { remoteJid: LID(LID_B), remoteJidAlt: PN(PHONE_B) } });
    chatbot.setChatDisabled(PN(PHONE_B), PHONE_B, true);
    assert.equal(chatbot.isChatDisabled(LID(LID_B), LID(LID_B)), true, 'LID form must hit the PN-form disable via the scope key');
    assert.equal(chatbot.isChatDisabled(LID(LID_B)), true);
    // Reverse: disable in the LID form, read in the PN form.
    chatbot.setChatDisabled(PN(PHONE_B), PHONE_B, false);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_B), PHONE_B), false);
    chatbot.setChatDisabled(LID(LID_B), LID(LID_B), true);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_B), PHONE_B), true, 'PN form must hit the LID-form disable via the scope key');
    chatbot.setChatDisabled(LID(LID_B), LID(LID_B), false);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_B), PHONE_B), false);
});

test('S2b/3: DOCUMENTED LIMIT — unmapped LID flip misses (no mapping exists anywhere)', () => {
    // No registerLidMapping call for C: the LID was never seen with its
    // phone (fresh process + pruned lidMap + no remoteJidAlt). No write
    // could have known the other form, so the flip misses. This test pins
    // the residual honestly — if identity resolution ever learns the
    // mapping another way, this test must be updated, not deleted silently.
    chatbot.setChatDisabled(PN(PHONE_C), PHONE_C, true);
    assert.equal(chatbot.isChatDisabled(LID(LID_C), LID(LID_C)), false);
    chatbot.setChatDisabled(PN(PHONE_C), PHONE_C, false);
});

test('S2b/4: `on` clears every form (raw JID, phone digits, scope key)', () => {
    chatbot.setChatDisabled(PN(PHONE_D), PHONE_D, true);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_D), PHONE_D), true);
    chatbot.setChatDisabled(PN(PHONE_D), PHONE_D, false);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_D), PHONE_D), false);
    assert.equal(chatbot.isChatDisabled(PN(PHONE_D)), false);
    const cfg = readBotConfig();
    assert.equal(cfg.disabledChats[PN(PHONE_D)], undefined);
    assert.equal(cfg.disabledChats[PHONE_D], undefined);
    assert.equal(cfg.disabledChats[`dm:phone:${PHONE_D}`], undefined);
});

test('S2b/5: group — explicit `.cb off` is recorded; `.cb on` clears it; fresh groups are NOT off', () => {
    assert.equal(chatbot.isGroupChatbotDisabled(GROUP_FRESH), false, 'never-enabled group must not count as off');
    chatbot.setChatDisabled(GROUP_G, GROUP_G, true);
    assert.equal(chatbot.isGroupChatbotDisabled(GROUP_G), true);
    assert.equal(chatbot.isChatDisabled(GROUP_G), true);
    assert.equal(readBotConfig().disabledGroups[GROUP_G], true);
    chatbot.setChatDisabled(GROUP_G, GROUP_G, false);
    assert.equal(chatbot.isGroupChatbotDisabled(GROUP_G), false);
    assert.equal(readBotConfig().disabledGroups[GROUP_G], undefined);
});

test('S2b/6: isChatbotReplyAllowed reflects the lock (single guard)', async () => {
    assert.equal(await chatbot.isChatbotReplyAllowed(PN(PHONE_E)), true);
    chatbot.setChatDisabled(PN(PHONE_E), PHONE_E, true);
    assert.equal(await chatbot.isChatbotReplyAllowed(PN(PHONE_E)), false);
    assert.equal(await chatbot.isChatbotReplyAllowed(PN(PHONE_E), PHONE_E), false);
    chatbot.setChatDisabled(PN(PHONE_E), PHONE_E, false);
    assert.equal(await chatbot.isChatbotReplyAllowed(PN(PHONE_E)), true);
});

test('S2b/7: handleChatbotResponse sends NOTHING in a disabled DM (text + voice)', async () => {
    const sent = [];
    const sock = {
        user: { id: OWNER_JID },
        sendMessage: async (...a) => { sent.push(a); return { key: { id: 'x' } }; },
    };
    chatbot.setChatDisabled(PN(PHONE_F), PHONE_F, true);
    const textMsg = {
        key: { remoteJid: PN(PHONE_F), fromMe: false, id: 's2b-t1' },
        message: { conversation: 'হ্যালো মায়া' },
        pushName: 'Test',
    };
    await chatbot.handleChatbotResponse(sock, PN(PHONE_F), textMsg, 'হ্যালো মায়া', PN(PHONE_F));
    // Voice note: must not download/STT/reply — the ITEM 6a guard returns
    // before extractPayloadFromMessage ever runs.
    const voiceMsg = {
        key: { remoteJid: PN(PHONE_F), fromMe: false, id: 's2b-v1' },
        message: { audioMessage: { seconds: 5, mimetype: 'audio/ogg; codecs=opus' } },
        pushName: 'Test',
    };
    await chatbot.handleChatbotResponse(sock, PN(PHONE_F), voiceMsg, '', PN(PHONE_F));
    assert.deepEqual(sent, [], 'disabled chat must get zero replies (text or voice)');
    // HF2 TDZ fix: the disabled text must ALSO reach the missed digest —
    // in HEAD the guard threw ReferenceError (isPoisonAttempt declared
    // after the guard) and saveMemory never ran.
    const mem = mayaCore.getMemory(PN(PHONE_F), textMsg);
    assert.ok(
        mem.some((m) => String(m?.text || '').includes('হ্যালো মায়া')),
        'disabled-DM text must be recorded for the missed digest'
    );
    chatbot.setChatDisabled(PN(PHONE_F), PHONE_F, false);
});

test('S2b/8: offlist report collapses the three forms into ONE inbox (no `dm` line)', () => {
    const report = buildDisabledInboxesReport({
        [PN(PHONE_A)]: true,
        [PHONE_A]: true,
        [`dm:phone:${PHONE_A}`]: true,
        [LID(LID_A)]: true,
        [`dm:lid:${LID_A}`]: true,
    }, {});
    assert.match(report, /\(2টি\)/, 'two people (one PN, one LID), not five keys');
    assert.doesNotMatch(report, /\+dm\b/, 'scope key must never render as a `dm` inbox');
});

test('S2b/9: autostatus gate — canInteract=false blocks the view; true/omitted allows it', async () => {
    toggleStore.setDataDirForTests(TMP_DIR);
    toggleStore.setToggle('root', 'autostatus', true);
    const reads = [];
    const sock = {
        readMessages: async (keys) => { reads.push(keys); },
        relayMessage: async () => {},
    };
    const status = { messages: [{ key: { remoteJid: 'status@broadcast', id: 'st1', participant: PN(PHONE_A) } }] };
    await autostatus.handleStatusUpdate(sock, status, { canInteract: async () => false });
    assert.deepEqual(reads, [], 'disabled author: no auto-view (and no react behind it)');
    await autostatus.handleStatusUpdate(sock, status, { canInteract: async () => true });
    assert.equal(reads.length, 1, 'allowed author: status is viewed');
    toggleStore.setToggle('root', 'autostatus', false);
});

test('S2b/10: owner Self-Chat is never gated', async () => {
    assert.equal(await chatbot.isChatbotReplyAllowed(OWNER_JID), true);
});

test('S2b/11: main.js — early gate sits after the firewall, before sleep/router; group branch uses disabledGroups, never enabledGroups-absence', () => {
    const gateIdx = MAIN_SRC.indexOf('HF2 (§1.2) — `.cb off` universal lock: early gate');
    assert.ok(gateIdx > 0, 'early gate comment missing in main.js');
    const firewallIdx = MAIN_SRC.indexOf('// ৩) হার্ড-ব্লকড, ব্যানড ও বট-টু-বট ফায়ারওয়াল');
    const sleepIdx = MAIN_SRC.indexOf('// ৪) স্লিপ ও মেইনটেন্যান্স গেট');
    const routerIdx = MAIN_SRC.indexOf('// ৭) ডট-কমান্ড রাউটার');
    assert.ok(firewallIdx < gateIdx && gateIdx < sleepIdx && sleepIdx < routerIdx, 'gate must sit firewall < gate < sleep < router');
    const gateBlock = MAIN_SRC.slice(gateIdx, gateIdx + 1500);
    assert.match(gateBlock, /!isVerifiedOwner && !isFromMe/, 'owner + fromMe exempt');
    assert.match(gateBlock, /!isGroup\s*\n?\s*\? !\(await isChatbotReplyAllowed\(chatId\)\)\s*\n?\s*: isGroupChatbotDisabled\(chatId\)/, 'DM uses the single guard, group uses explicit disabledGroups');
    assert.match(gateBlock, /recordMissedTurnIfAny\(chatId, rawText, message/, 'missed turn still recorded for the owner digest');
});

test('S2b/12: send-time re-checks — runChatProcessing + takeover flush + status predicate', () => {
    assert.match(
        CHATBOT_SRC,
        /HF2 \(§1\.2\) — send-time re-check:[\s\S]{0,400}if \(!isAuthOwner && !\(await isChatbotReplyAllowed\(chatId, legacyKey\)\)\) return;/,
        'runChatProcessing must re-check the lock after the debounce window'
    );
    assert.match(
        MAIN_SRC,
        /HF2 \(§1\.2\) — unified re-check:[\s\S]{0,400}if \(!\(await isChatbotReplyAllowed\(chatId\)\)\) return;/,
        'takeover flush must use the unified guard, not memoryEngine-only'
    );
    assert.match(
        MAIN_SRC,
        /canInteract: \(jid\) => isChatbotReplyAllowed\(jid\)/,
        'status path must pass the unified guard as canInteract'
    );
    assert.match(
        CHATBOT_SRC,
        /botConfig\.disabledGroups\[chatId\] = true;/,
        '`.cb off` in a group must record disabledGroups'
    );
    assert.match(
        CHATBOT_SRC,
        /if \(cmd === 'onall'\) \{[\s\S]{0,300}botConfig\.disabledGroups = \{\};/,
        '`.cb onall` must clear disabledGroups too'
    );
});

test('S2b/13: getDisabledInboxCount collapses scope keys (source pin)', () => {
    assert.match(
        CHATBOT_SRC,
        /for \(const k of Object\.keys\(botConfig\.disabledChats \|\| \{\}\)\) unique\.add\(normalizeDisabledKey\(k\)\);/,
        'inbox count must normalize scope keys, not count them separately'
    );
});
