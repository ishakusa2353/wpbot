'use strict';
/**
 * HF8 (Step 1 §1.5) — smart role + respectful address engine.
 *   (১) তুই ফায়ারওয়াল: স্কোর থেকে "তুই" এলেও ডিফল্টে "তুমি"-তে নামে —
 *       সিনিয়র "তুই" বললেও মায়া "তুই" ফেরত দেয় না; "তুই" চলে শুধু
 *       ওনার-সেট close_friend রোলে বা .style manualStyle-তে।
 *   (২) ওনার-লিক বন্ধ: ওনার কাউকে "তুই" বললে তা ওই চ্যাটের styleScores-এ
 *       জমে না (আলাদা ownerStyleScores বাকেট)।
 *   (৩) PRONOUN_LOCK_TRIPLES-এ অনুপস্থিত ৭ ক্রিয়া-পরিবার যোগ।
 *   (৪) close_friend রোল (VALID_ROLES + roleRules + style ফলব্যাক)।
 *   (৫) পেট-নেম নিষেধ: প্রম্পটে (buildMayaPrompt + wake) "জান"/"বাবু"
 *       নেই; callBlocker GF ফলব্যাকেও নেই।
 *   (৬) ওনার-নাম BUGFIX-3 এখনো ধরে — S8/1a–1f-তে কভার করা (ফুল সুইটে
 *       S8 পাস মানেই এই পিন ধরে); এখানে ডুপ্লিকেট করা হয়নি।
 *
 * Isolation: tmp CWD-তে chdir করে require (DATA_DIR = cwd/data — S2b
 * প্যাটার্ন); CI=true দিয়ে চালাতে হবে (myfunc watcher)।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 's25-fw-'));
process.chdir(TMP);

const mayaCore = require(path.join(APP_ROOT, 'lib', 'mayaCore'));
const chatbot = require(path.join(APP_ROOT, 'commands', 'chatbot'));
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const CHATBOT_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');
const CALLBLOCKER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'callBlocker.js'), 'utf8');

// য়-এর দুই এনকোডিং এক করা (S8-এর মতো)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');
// শব্দ-সীমানা যাচাই: "জানতে"/"জানাবে" নয়, একক "জান" শব্দই ধরা পড়ে।
const hasWord = (text, word) => new RegExp(`(^|[\\s।,?!;:"'()\\[\\]{}—–-])${word}(?=[\\s।,?!;:"'()\\[\\]{}—–-]|$)`, 'u').test(String(text || ''));

const CHAT_A = '8801700000001@s.whatsapp.net';
const CHAT_B = '8801700000002@s.whatsapp.net';
const CHAT_C = '8801700000003@s.whatsapp.net';

test('S25/1: ডিফল্ট রোল — কন্ট্যাক্ট "তুই" বললেও effective style "তুমি" (ক্ল্যাম্প)', () => {
    // ৩ বার "তুই" — স্কোরে tui 1.8 জমে (0.6 × 3), ফায়ারওয়াল না থাকলে 'tui' আসত।
    mayaCore.analyzePronounStyle(CHAT_A, 'তুই কি করিস?', false, CHAT_A, null);
    mayaCore.analyzePronounStyle(CHAT_A, 'তুই আসবি তো?', false, CHAT_A, null);
    mayaCore.analyzePronounStyle(CHAT_A, 'তোর খবর কি?', false, CHAT_A, null);
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_A, CHAT_A, 'auto', null), 'tumi');
});

test('S25/2: close_friend রোল — "তুই" চলে; মিশ্র তুই+তুমি → tumi_tui', () => {
    // ৪ বার "তুই" (0.6 × 4 = 2.4) — tumi_tui শর্তে tui ≥ 2 লাগে।
    mayaCore.analyzePronounStyle(CHAT_B, 'তুই কি করিস?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তুই আসবি তো?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তোর খবর কি?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তুই কোথায়?', false, CHAT_B, null);
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_B, CHAT_B, 'close_friend', null), 'tui');
    // তুমি-ও জমলে close_friend-এ tumi_tui হয়।
    mayaCore.analyzePronounStyle(CHAT_B, 'তুমি কেমন আছো?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তুমি আসবে?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তোমার খবর কি?', false, CHAT_B, null);
    mayaCore.analyzePronounStyle(CHAT_B, 'তুমি কি করো?', false, CHAT_B, null);
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_B, CHAT_B, 'close_friend', null), 'tumi_tui');
    // একই স্কোরে ডিফল্ট রোলে ক্ল্যাম্প হয়।
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_B, CHAT_B, 'auto', null), 'tumi');
});

test('S25/3: ওনারের .style manualStyle "tui" — ফায়ারওয়াল পেরিয়ে চলে', () => {
    mayaCore.setManualPronounStyle(CHAT_C, 'tui', null);
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_C, CHAT_C, 'auto', null), 'tui');
    mayaCore.setManualPronounStyle(CHAT_C, 'auto', null);
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_C, CHAT_C, 'auto', null), 'apni');
});

test('S25/4: ফলব্যাক — friend tumi_tui, gf tumi, ডিফল্ট apni (অপরিবর্তিত)', () => {
    const fresh = '8801700000004@s.whatsapp.net';
    assert.equal(mayaCore.getEffectivePronounStyle(fresh, fresh, 'friend', null), 'tumi_tui');
    assert.equal(mayaCore.getEffectivePronounStyle(fresh, fresh, 'close_friend', null), 'tumi_tui');
    assert.equal(mayaCore.getEffectivePronounStyle(fresh, fresh, 'gf', null), 'tumi');
    assert.equal(mayaCore.getEffectivePronounStyle(fresh, fresh, 'auto', null), 'apni');
});

test('S25/5: ওনার-লিক বন্ধ — ওনার "তুই" কন্ট্যাক্টের style-এ জমে না', () => {
    const chat = '8801700000005@s.whatsapp.net';
    // ওনার ৩ বার "তুই" বললেন (weight 2 করে) — কন্ট্যাক্টের effective apni-ই থাকে।
    mayaCore.analyzePronounStyle(chat, 'তুই কি করিস?', true, chat, null);
    mayaCore.analyzePronounStyle(chat, 'তুই আসবি তো?', true, chat, null);
    mayaCore.analyzePronounStyle(chat, 'তোর খবর কি?', true, chat, null);
    assert.equal(mayaCore.getEffectivePronounStyle(chat, chat, 'auto', null), 'apni');
    // কন্ট্যাক্ট নিজে "তুই" বললে স্কোর জমে (ক্ল্যাম্প হয়ে 'তুমি' আসে)।
    mayaCore.analyzePronounStyle(chat, 'তুই কি করিস?', false, chat, null);
    mayaCore.analyzePronounStyle(chat, 'তুই আসবি তো?', false, chat, null);
    mayaCore.analyzePronounStyle(chat, 'তোর খবর কি?', false, chat, null);
    assert.equal(mayaCore.getEffectivePronounStyle(chat, chat, 'auto', null), 'tumi');
    // সোর্স পিন: ওনারের লেখা আলাদা বাকেটে যায়।
    const coreSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaCore.js'), 'utf8');
    assert.ok(coreSrc.includes('ownerStyleScores'), 'ownerStyleScores বাকেট নেই');
    assert.ok(coreSrc.includes('isFromOwner ? profile.ownerStyleScores : profile.styleScores'), 'বাকেট-বিভাজন নেই');
});

test('S25/6: enforcePronounLock — নতুন ৭ ক্রিয়া-পরিবার লক হয়; "দিন" অক্ষত', () => {
    const lock = mayaCore.enforcePronounLock;
    assert.equal(lock('তুমি করেছো?', 'apni'), 'আপনি করেছেন?');
    assert.equal(lock('তুই পারিস না', 'tumi'), 'তুমি পারো না');
    assert.equal(lock('তুই জানিস?', 'tumi'), 'তুমি জানো?');
    assert.equal(lock('তুই আসছিস?', 'tumi'), 'তুমি আসছো?');
    assert.equal(lock('তুই খেয়েছিস?', 'tumi'), 'তুমি খেয়েছো?');
    assert.equal(lock('তুই দেখছিস?', 'tumi'), 'তুমি দেখছো?');
    assert.equal(lock('তুই চাস?', 'tumi'), 'তুমি চাও?');
    assert.equal(lock('tui janis?', 'tumi'), 'tumi jano?');
    assert.equal(lock('tui paris na', 'tumi'), 'tumi paro na');
    // দিন (day-নাম) কখনো দাও হয় না — পুরনো পিন (S8/3c)।
    assert.ok(lock('আগামী দিন দেখা হবে', 'tumi').includes('দিন'), 'দিন বদলে গেছে');
});

test('S25/7: buildMayaPrompt ডিফল্ট — নিষেধ-নিয়ম ছাড়া আর কোথাও "জান"/"বাবু" নেই', () => {
    const prompt = norm(chatbot.buildMayaPrompt({
        role: 'auto', style: 'apni', pushName: 'Test',
        profile: { facts: [] }, sessionOwnerName: ''
    }));
    // নিষেধ-নিয়মটি নিজেই শব্দগুলো নাম ধরে নিষেধ করে — তাই সেটা বাদ দিয়ে
    // বাকি প্রম্পটে কোনো "জান"/"বাবু"/"jan" সম্বোধন থাকা যাবে না।
    assert.ok(prompt.includes('সম্বোধন-নিষেধ'), 'নিষেধ-নিয়ম প্রম্পটে নেই');
    const rest = prompt.split('\n').filter((l) => !l.includes('সম্বোধন-নিষেধ')).join('\n');
    assert.ok(!hasWord(rest, 'জান'), 'ডিফল্ট প্রম্পটে "জান" সম্বোধন আছে');
    assert.ok(!hasWord(rest, 'বাবু'), 'ডিফল্ট প্রম্পটে "বাবু" সম্বোধন আছে');
    assert.ok(!hasWord(rest, 'jan'), 'ডিফল্ট প্রম্পটে "jan" সম্বোধন আছে');
    assert.ok(prompt.includes('সর্বনাম লক'), 'সর্বনাম-লক নিয়ম প্রম্পটে নেই');
});

test('S25/8: buildMayaPrompt close_friend — রোল-লাইন রেন্ডার হয়', () => {
    const prompt = norm(chatbot.buildMayaPrompt({
        role: 'close_friend', style: 'tumi_tui', pushName: 'Test',
        profile: { facts: [] }, sessionOwnerName: ''
    }));
    assert.ok(prompt.includes('খুব কাছের বন্ধু'), 'close_friend রোল-লাইন প্রম্পটে নেই');
});

test('S25/9: .role close_friend — VALID_ROLES-এ আছে; রোল স্টোর/রিড হয়', () => {
    assert.ok(CHATBOT_SRC.includes("'close_friend'"), 'VALID_ROLES-এ close_friend নেই');
    mayaCore.setContactRole(CHAT_A, 'close_friend', null);
    assert.equal(mayaCore.getContactRole(CHAT_A, CHAT_A, null), 'close_friend');
    // close_friend রোলে স্কোর-থেকে-আসা তুই চলে (S25/2-এর সাথে সামঞ্জস্য)।
    assert.equal(mayaCore.getEffectivePronounStyle(CHAT_A, CHAT_A, mayaCore.getContactRole(CHAT_A, CHAT_A, null), null), 'tui');
});

test('S25/10: wake প্রম্পট (main.js) — সম্বোধন + সর্বনাম-লক + নিষেধ আছে', () => {
    assert.ok(MAIN_SRC.includes('সম্বোধন: ${style'), 'wake প্রম্পটে সম্বোধন-লাইন নেই');
    assert.ok(MAIN_SRC.includes('একই উত্তরে "আপনি/আপনার" আর "তুমি/তোমার" কখনো মেশাবে না'), 'wake প্রম্পটে সর্বনাম-লক নেই');
    assert.ok(MAIN_SRC.includes('কখনো "জান"/"বাবু" বা কোনো রোমান্টিক/ফ্লার্টি সম্বোধন ব্যবহার করবে না'), 'wake প্রম্পটে নিষেধ নেই');
});

test('S25/11: callBlocker GF ফলব্যাক — "জান" শব্দ নেই', () => {
    const gfLine = CALLBLOCKER_SRC.split('\n').find((l) => l.includes("role === 'gf'"));
    assert.ok(gfLine, 'GF ফলব্যাক লাইন পাওয়া যায়নি');
    assert.ok(!hasWord(gfLine, 'জান'), 'GF ফলব্যাকে এখনো "জান" আছে');
    assert.ok(gfLine.includes('কল দিবে'), 'GF ফলব্যাক টেক্সট বদলে গেছে');
});
