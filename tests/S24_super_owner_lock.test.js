'use strict';
/**
 * Maya Final Directive §1 — D1-1 canonical Super Owner Lock (S24).
 *
 * যাচাই করে:
 *  - lib/isOwner.js:isSuperOwner (async canonical) + isSuperOwnerSync (sync
 *    যমজ) — একই Tier-0 নিয়ম; বাকি ৫টি wrapper (settings.isSuperOwnerJid,
 *    main.isSuperOwnerIdentity, chatbot.isSuperOwnerCaller,
 *    ownerAgent.checkIsSuperOwner, selfHealer.isTier0RestoreCaller) সবাই
 *    canonical-এ delegate করে — edge-case-এ ৭টি entry-point একই উত্তর দেয়।
 *  - Frozen root (8801869332798 / 214401160331317@lid) বদলানো যায় না।
 *  - selfHealer fromMe-shortcut বাগ বন্ধ: যেকোনো fromMe আর "SuperOwner"
 *    নয় — শুধু বটের নিজের পরিচয় root হলেই Tier-0 (isSelfChatCaller শুধু
 *    self-chat শনাক্ত করে, অথরিটি দেয় না)।
 *  - দ্বিতীয় নম্বর / অচেনা LID / ব্লকড পরিচয় / গ্রুপ-JID / broadcast —
 *    সব fail-closed (false)।
 *
 * সীমা (সৎ): parity শুধু in-memory সিদ্ধান্ত-তলে প্রমাণিত — async
 * canonical-এর sock-নির্ভর LID→PN রেজোলিউশন ও গ্রুপ-metadata পথ sync
 * wrapper-রা কভার করে না (পরিকল্পিত; async-ই সেখানে কর্তৃপক্ষ)।
 * Plain node:test + node:assert/strict; tmpDir নয় — শুধু read-only চেক,
 * কোনো ডিস্ক-রাইট নেই (CI=true আগেই সেট করা)।
 */
process.env.CI = 'true';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const settings = require('../settings');
const isOwner = require('../lib/isOwner');
const ownerAgent = require('../lib/ownerAgent');
const selfHealer = require('../lib/selfHealer');
const chatbot = require('../commands/chatbot');
const main = require('../main');

const ROOT_PHONE = '8801869332798';
const ROOT_LID = '214401160331317@lid';
const SECOND_NUMBER = '8801700000000'; // F-1: দ্বিতীয় নম্বর — কখনো root নয়
const UNKNOWN_LID = '123456789012345@lid';
const BLOCKED_PHONE = '8801624235915'; // FALLBACK_HARD_BLOCKED
const BLOCKED_LID = '216123442245856@lid'; // FALLBACK_BLOCKED_LIDS

function msg({ fromMe = false, participant = '', remoteJid = '', participantAlt = '', remoteJidAlt = '' } = {}) {
    return { key: { fromMe, participant, remoteJid, participantAlt, remoteJidAlt, id: 's24-test-mid' } };
}

function sockFor(phone, lid) {
    return { user: { id: phone ? `${phone}@s.whatsapp.net` : '', lid: lid || '' } };
}

// ৭টি entry-point — একই (senderId, altId, message, sock) ইনপুটে একই উত্তর
// দিতে হবে। settings/ownerAgent-এর message/sock নেই (jid-only চেক)।
async function allAnswers(senderId, altId = '', message = null, sock = null, chatId = '') {
    const chat = chatId || senderId;
    return {
        asyncCanonical: await isOwner.isSuperOwner(senderId, sock, chat, message),
        syncCanonical: isOwner.isSuperOwnerSync(senderId, altId, message, sock),
        settings: settings.isSuperOwnerJid(senderId, altId),
        main: main.isSuperOwnerIdentity(senderId, message, sock),
        chatbot: chatbot.isSuperOwnerCaller(sock, chat, message),
        ownerAgent: ownerAgent.checkIsSuperOwner(senderId, altId),
        selfHealerRestore: selfHealer.isTier0RestoreCaller(sock, message, chat)
    };
}

function assertAllEqual(answers, expected, label) {
    for (const [name, val] of Object.entries(answers)) {
        assert.equal(val, expected, `${label}: ${name} → ${val}, চাই ${expected}`);
    }
}

// --- অ-ফ্রমমি ফিক্সচার: ৭টি entry-point-ই একই উত্তর ---

const DM_CASES = [
    ['root ফোন (bare)', ROOT_PHONE, '', true],
    ['root ফোন (+ সহ)', `+${ROOT_PHONE}`, '', true],
    ['root ফোন (jid)', `${ROOT_PHONE}@s.whatsapp.net`, '', true],
    ['root ফোন (device suffix)', `${ROOT_PHONE}:12@s.whatsapp.net`, '', true],
    ['root LID', ROOT_LID, '', true],
    ['root LID (altId দিয়ে)', SECOND_NUMBER, ROOT_LID, true],
    ['দ্বিতীয় নম্বর (F-1)', SECOND_NUMBER, '', false],
    ['অচেনা LID', UNKNOWN_LID, '', false],
    ['ব্লকড ফোন', BLOCKED_PHONE, '', false],
    ['ব্লকড LID', BLOCKED_LID, '', false],
    ['গ্রুপ-JID sender', '123456789@g.us', '', false],
    ['status@broadcast', 'status@broadcast', '', false],
    ['খালি sender', '', '', false]
];

for (const [label, senderId, altId, expected] of DM_CASES) {
    test(`S24 parity (DM): ${label} → ${expected}`, async () => {
        // DM-এ alt-ফিল্ড remoteJidAlt (participantAlt শুধু গ্রুপে) — সব
        // entry-point-কে একই alt দিতে হবে, নইলে তুলনাই ভুল হবে।
        const m = msg({ participant: senderId, remoteJid: senderId, participantAlt: '', remoteJidAlt: altId });
        const answers = await allAnswers(senderId, altId, m, null, senderId);
        assertAllEqual(answers, expected, label);
    });
}

test('S24 parity (গ্রুপ): root participant → true, বাকিরা false', async () => {
    const groupJid = '120363000000000000@g.us';
    const rootMsg = msg({ participant: `${ROOT_PHONE}@s.whatsapp.net`, remoteJid: groupJid });
    assertAllEqual(
        await allAnswers(`${ROOT_PHONE}@s.whatsapp.net`, '', rootMsg, null, groupJid),
        true, 'গ্রুপে root participant'
    );
    const otherMsg = msg({ participant: `${SECOND_NUMBER}@s.whatsapp.net`, remoteJid: groupJid });
    assertAllEqual(
        await allAnswers(`${SECOND_NUMBER}@s.whatsapp.net`, '', otherMsg, null, groupJid),
        false, 'গ্রুপে দ্বিতীয় নম্বর'
    );
    const lidMsg = msg({ participant: ROOT_LID, remoteJid: groupJid });
    assertAllEqual(
        await allAnswers(ROOT_LID, '', lidMsg, null, groupJid),
        true, 'গ্রুপে root LID participant'
    );
});

// --- fromMe ফিক্সচার: ৫টি message-aware entry-point একই উত্তর ---

test('S24 fromMe: বটের নিজের পরিচয় root হলে Tier-0 true', async () => {
    const sock = sockFor(ROOT_PHONE, ROOT_LID);
    const m = msg({ fromMe: true, remoteJid: `${ROOT_PHONE}@s.whatsapp.net` });
    assert.equal(await isOwner.isSuperOwner('', sock, '', m), true, 'async canonical');
    assert.equal(isOwner.isSuperOwnerSync('', '', m, sock), true, 'sync canonical');
    assert.equal(main.isSuperOwnerIdentity('', m, sock), true, 'main');
    assert.equal(chatbot.isSuperOwnerCaller(sock, '', m), true, 'chatbot');
    assert.equal(selfHealer.isTier0RestoreCaller(sock, m, ''), true, 'selfHealer restore gate');
});

test('S24 fromMe: সাব-ওনারের বট (fromMe হলেও root নয়) → Tier-0 false — shortcut-বাগ বন্ধ', async () => {
    const sock = sockFor(SECOND_NUMBER, '');
    const m = msg({ fromMe: true, remoteJid: `${SECOND_NUMBER}@s.whatsapp.net` });
    assert.equal(await isOwner.isSuperOwner('', sock, '', m), false, 'async canonical');
    assert.equal(isOwner.isSuperOwnerSync('', '', m, sock), false, 'sync canonical');
    assert.equal(main.isSuperOwnerIdentity('', m, sock), false, 'main');
    assert.equal(chatbot.isSuperOwnerCaller(sock, '', m), false, 'chatbot');
    assert.equal(selfHealer.isTier0RestoreCaller(sock, m, ''), false, 'selfHealer restore gate');
    // নামের সততা: isSelfChatCaller শুধু self-chat শনাক্ত করে — অথরিটি নয়।
    assert.equal(selfHealer.isSelfChatCaller(m), true, 'isSelfChatCaller(fromMe) = true (শনাক্তকরণ মাত্র)');
    assert.equal(selfHealer.isSelfChatCaller(msg({})), false, 'isSelfChatCaller(সাধারণ মেসেজ) = false');
});

test('S24 fromMe: ব্লকড বট-পরিচয় → Tier-0 false', async () => {
    const sock = sockFor(BLOCKED_PHONE, BLOCKED_LID);
    const m = msg({ fromMe: true, remoteJid: `${BLOCKED_PHONE}@s.whatsapp.net` });
    assert.equal(await isOwner.isSuperOwner('', sock, '', m), false, 'async canonical');
    assert.equal(isOwner.isSuperOwnerSync('', '', m, sock), false, 'sync canonical');
    assert.equal(main.isSuperOwnerIdentity('', m, sock), false, 'main');
    assert.equal(chatbot.isSuperOwnerCaller(sock, '', m), false, 'chatbot');
    assert.equal(selfHealer.isTier0RestoreCaller(sock, m, ''), false, 'selfHealer restore gate');
});

// --- ফ্রোজেন রুট + delegation সোর্স-গার্ড ---

test('S24 frozen root: মান + reassign-এ throw', () => {
    assert.equal(settings.rootSuperOwner, ROOT_PHONE);
    assert.equal(settings.ownerLid, ROOT_LID);
    assert.throws(() => { settings.rootSuperOwner = SECOND_NUMBER; }, TypeError);
    assert.throws(() => { settings.superOwnerNumbers.push(SECOND_NUMBER); }, TypeError);
});

test('S24 delegation: ৫ wrapper-ই canonical isSuperOwnerSync ডাকে; selfHealer-এ পুরোনো নাম নেই', () => {
    const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
    assert.match(read('settings.js'), /isSuperOwnerSync/, 'settings delegates');
    assert.match(read('main.js'), /isSuperOwnerSync/, 'main delegates');
    assert.match(read('commands/chatbot.js'), /isSuperOwnerSync/, 'chatbot delegates');
    assert.match(read('lib/ownerAgent.js'), /isSuperOwnerSync/, 'ownerAgent delegates');
    assert.match(read('lib/selfHealer.js'), /isSuperOwnerSync/, 'selfHealer delegates');
    assert.ok(!/function isSuperOwnerCaller/.test(read('lib/selfHealer.js')),
        'selfHealer-এ আর isSuperOwnerCaller ফাংশন নেই (নাম বদলে isSelfChatCaller)');
    assert.match(read('lib/selfHealer.js'), /function isSelfChatCaller/, 'isSelfChatCaller আছে');
    assert.match(read('lib/selfHealer.js'), /isTier0RestoreCaller\(sock, message, chatId\)/,
        '.heal restore গেট Tier-0 চেকে বাঁধা');
    assert.match(read('lib/isOwner.js'), /CANONICAL isSuperOwner/, 'canonical JSDoc আছে');
});
