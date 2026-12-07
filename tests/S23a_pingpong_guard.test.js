'use strict';
// STAGE 1 S23a (GAP-1, T-6) — pingPongGuard wiring tests.
// lib/pingPongGuard.js S1-এ কপি হয়েছিল, tests/pingPongGuard.test.js 7/7
// পাস করে, কিন্তু main.js-এ কোথাও require/call ছিল না — গার্ড dead code
// ছিল। এই টেস্ট (a) আসল মডিউল, (b) main.js-এর wiring (require + helper +
// DM/গ্রুপ কল-সাইট + ওনার-ছাড়), (c) fail-open আচরণ — তিনটিই যাচাই করে।

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');

delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/pingPongGuard'))];
const guard = require(path.join(APP_ROOT, 'lib/pingPongGuard'));

// Map key ফরম্যাট (HEAD যাচাইকৃত): 'primary' + cleanPhone digits
// (sessionManager.js:759 / :1377)। value.phone সবসময় digits-only
// canonical phone — গার্ড শুধু value.phone দেখে, key দেখে না।
function seedOwners() {
    global.__MAYA_SESSION_OWNERS__ = new Map([
        ['primary', { phone: '8801999999999', lid: '', role: 'primary' }],
        ['8801111111111', { phone: '8801111111111', lid: '', role: 'sub' }],
        ['8801222222222', { phone: '8801222222222', lid: '', role: 'sub' }],
    ]);
}

// ---- (a) আসল মডিউল -------------------------------------------------------

test('S23a/1: DM — sibling sub-bot sender → auto-reply blocked', () => {
    seedOwners();
    assert.equal(guard.shouldBlockAutoReply('8801111111111@s.whatsapp.net'), true);
});

test('S23a/2: DM — primary বটের নম্বর থেকে sender → blocked', () => {
    seedOwners();
    assert.equal(guard.shouldBlockAutoReply('8801999999999@s.whatsapp.net'), true);
});

test('S23a/3: DM — সাধারণ মানুষের sender → NOT blocked', () => {
    seedOwners();
    assert.equal(guard.shouldBlockAutoReply('8801234567890@s.whatsapp.net'), false);
});

test('S23a/4: DM — অজানা sender → NOT blocked', () => {
    seedOwners();
    assert.equal(guard.shouldBlockAutoReply('8801999888777@s.whatsapp.net'), false);
});

test('S23a/5: key-format — key যাই হোক, value.phone দিয়েই ম্যাচ হয়', () => {
    // key ইচ্ছাকৃতভাবে 'primary'/cleanPhone কোনোটাই নয় — গার্ড key দেখে
    // না, শুধু value.phone দেখে, তাই ম্যাচ হতেই হবে।
    global.__MAYA_SESSION_OWNERS__ = new Map([
        ['weird-key', { phone: '8801333333333', lid: '', role: 'sub' }],
        ['primary', { phone: '8801999999999', lid: '', role: 'primary' }],
    ]);
    assert.equal(guard.isKnownSiblingBotNumber('8801333333333@s.whatsapp.net'), true);
    assert.equal(guard.isKnownSiblingBotNumber('8801999999999@s.whatsapp.net'), true);
    assert.equal(guard.isKnownSiblingBotNumber('8801444444444@s.whatsapp.net'), false);
});

test('S23a/6: LID JID (`...@lid`) sender → মেলে না (জানা সীমা, ডকুমেন্টেড)', () => {
    seedOwners();
    // LID-এর digits .phone-এর সাথে মেলে না — গার্ড phone-ভিত্তিক।
    assert.equal(guard.shouldBlockAutoReply('123456789012345@lid'), false);
});

test('S23a/7: Map অনুপস্থিত থাকলে ক্র্যাশ না করে false', () => {
    global.__MAYA_SESSION_OWNERS__ = undefined;
    assert.equal(guard.shouldBlockAutoReply('8801111111111@s.whatsapp.net'), false);
});

// ---- (b) main.js wiring — সোর্স-স্তর -------------------------------------

test('S23a/8: wiring — main.js-এ pingPongGuard require + OK-ফ্ল্যাগ আছে', () => {
    assert.ok(MAIN_SRC.includes("safeRequire('./lib/pingPongGuard', null)"), 'safeRequire লাইন নেই');
    assert.ok(MAIN_SRC.includes('PING_PONG_GUARD_OK'), 'PING_PONG_GUARD_OK নেই');
    assert.ok(MAIN_SRC.includes("typeof pingPongGuardMod.shouldBlockAutoReply === 'function'"), 'ফাংশন-চেক নেই');
    assert.ok(MAIN_SRC.includes('function isSiblingBotAutoReplyBlocked(senderId'), 'helper ফাংশন নেই');
});

test('S23a/9: wiring — গ্রুপ সেকশনে ITEM 6a গার্ডের পরে গার্ড বসেছে', () => {
    const groupIdx = MAIN_SRC.indexOf('ঘ) গ্রুপ মেসেজ হ্যান্ডলিং');
    assert.ok(groupIdx > 0, 'গ্রুপ সেকশন পাওয়া যায়নি');
    const section = MAIN_SRC.slice(groupIdx, groupIdx + 4000);
    const muteIdx = section.indexOf("if (!isVerifiedOwner && !(await isChatbotReplyAllowed(chatId)))");
    const guardIdx = section.indexOf('if (!isVerifiedOwner && isSiblingBotAutoReplyBlocked(senderId)) return;');
    const wakeIdx = section.indexOf('const wake = detectMayaWakeCall(sock, message, unwrapped, rawText, true);');
    assert.ok(muteIdx > 0 && guardIdx > 0 && wakeIdx > 0, 'গ্রুপ সেকশনে mute/guard/wake লাইন পাওয়া যায়নি');
    assert.ok(muteIdx < guardIdx, 'গার্ড ITEM 6a মিউট গার্ডের আগে বসেছে — মিউট প্রথমে থাকতে হবে');
    assert.ok(guardIdx < wakeIdx, 'গার্ড wake-ডিটেকশনের পরে বসেছে — wake-এর আগেই থামাতে হবে');
});

test('S23a/10: wiring — DM সেকশনে takeover-কিউ ও handleChatbotResponse-এর আগে গার্ড', () => {
    const dmIdx = MAIN_SRC.indexOf('ঙ) প্রাইভেট DM (অন্যান্য ইউজার)');
    assert.ok(dmIdx > 0, 'DM সেকশন পাওয়া যায়নি');
    const section = MAIN_SRC.slice(dmIdx, dmIdx + 2500);
    const guardIdx = section.indexOf('if (!isVerifiedOwner && isSiblingBotAutoReplyBlocked(senderId)) return;');
    const takeoverIdx = section.indexOf('if (tryQueueSmartTakeoverReply(sock, chatId, message, rawText, senderId)) return;');
    const chatIdx = section.indexOf('await handleChatbotResponse(sock, chatId, message, rawText, senderId);');
    assert.ok(guardIdx > 0 && takeoverIdx > 0 && chatIdx > 0, 'DM সেকশনে guard/takeover/chat লাইন পাওয়া যায়নি');
    assert.ok(guardIdx < takeoverIdx, 'গার্ড takeover-কিউর পরে — sibling-বটে কিউড রিপ্লাই যেত');
    assert.ok(guardIdx < chatIdx, 'গার্ড handleChatbotResponse-এর পরে — DM অটো-রিপ্লাই ব্লক হতো না');
});

test('S23a/11: wiring — দুই কল-সাইটেই ওনার-ছাড় (`!isVerifiedOwner`) আছে', () => {
    const hits = MAIN_SRC.match(/if \(!isVerifiedOwner && isSiblingBotAutoReplyBlocked\(senderId\)\) return;/g) || [];
    assert.equal(hits.length, 2, `ওনার-ছাড়সহ গার্ড কল ${hits.length}টি — DM + গ্রুপ = 2টি হতে হবে`);
});

test('S23a/12: wiring — DM-এর ITEM 6a মিউট গার্ড (chatbot.js) ছোঁয়া হয়নি', () => {
    const cb = fs.readFileSync(path.join(APP_ROOT, 'commands/chatbot.js'), 'utf8');
    assert.ok(cb.includes('if (!(await isChatbotReplyAllowed(chatId, legacyKey)))'), 'chatbot.js-এর ITEM 6a গার্ড নেই/বদলেছে');
});

// ---- (b2) main.js helper — vm-এ আসল মডিউল দিয়ে -------------------------

function extractHelper() {
    const start = MAIN_SRC.indexOf('function isSiblingBotAutoReplyBlocked(senderId');
    assert.ok(start > 0, 'helper সোর্স পাওয়া যায়নি');
    const end = MAIN_SRC.indexOf('\n}\n', start) + 3;
    return MAIN_SRC.slice(start, end);
}

function runHelperWith(mod, ok, senderId) {
    const sandbox = {
        pingPongGuardMod: mod,
        PING_PONG_GUARD_OK: ok,
        console,
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(`${extractHelper()}\nthis.__blocked = isSiblingBotAutoReplyBlocked;`, sandbox);
    return sandbox.__blocked(senderId);
}

test('S23a/13: helper (vm) — sibling sender → true, মানুষ → false', () => {
    seedOwners();
    assert.equal(runHelperWith(guard, true, '8801111111111@s.whatsapp.net'), true);
    assert.equal(runHelperWith(guard, true, '8801222222222@s.whatsapp.net'), true);
    assert.equal(runHelperWith(guard, true, '8801999999999@s.whatsapp.net'), true);
    assert.equal(runHelperWith(guard, true, '8801234567890@s.whatsapp.net'), false);
    assert.equal(runHelperWith(guard, true, '8801999888777@s.whatsapp.net'), false);
});

test('S23a/14: helper (vm) — মডিউল throw করলেও ক্র্যাশ নয়, false (fail-open)', () => {
    seedOwners();
    const throwing = { shouldBlockAutoReply: () => { throw new Error('boom'); } };
    assert.equal(runHelperWith(throwing, true, '8801111111111@s.whatsapp.net'), false);
});

// ---- (c) fail-open আচরণ ---------------------------------------------------

test('S23a/15: fail-open — মডিউল লোড না হলে (OK=false) sibling-কেও false', () => {
    seedOwners();
    assert.equal(runHelperWith(null, false, '8801111111111@s.whatsapp.net'), false);
    assert.equal(runHelperWith(guard, false, '8801111111111@s.whatsapp.net'), false);
});

test('S23a/16: fail-open — লোড-ব্যর্থতায় LOUD warn সোর্সে আছে', () => {
    assert.ok(MAIN_SRC.includes('[PingPongGuard][FAIL-OPEN]'), 'FAIL-OPEN warn নেই');
    assert.ok(MAIN_SRC.includes('sibling-bot auto-reply গার্ড নিষ্ক্রিয়'), 'warn টেক্সট নেই');
});

// ---- cleanup ---------------------------------------------------------------

test('S23a/zz: cleanup — গ্লোবাল Map আগের অবস্থায়', () => {
    delete global.__MAYA_SESSION_OWNERS__;
    assert.equal(global.__MAYA_SESSION_OWNERS__, undefined);
});
