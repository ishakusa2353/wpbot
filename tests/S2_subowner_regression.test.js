'use strict';
// Stage 1 S2 — sub-owner regression test (plan §5 C-4).
// getActiveSessionOwnerEntries-এর sock-scoping-এর পরেও sub-session owner-রা
// নিজের sock-এ isSessionOwner / isOwnerOrSudo (sock-স্কোপড) পথে চেনা যায় কি না,
// আর অন্য সেশনের sock-এ চেনা যায় না কি না — এটাই যাচাই করে।
// ফিক্সচার: দুইটা সাব-বট সেশন, প্রত্যেকের নিজস্ব owner।
const path = require('path');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/isOwner'))];
const isOwnerMod = require(path.join(APP_ROOT, 'lib/isOwner'));
// isOwnerMessage (lib/mayaCore.js) — chatbot.js:474 isAuthorizedOwner-এর
// sock-স্কোপড বিকল্প পথের যাচাইয়ের জন্য (S11 C-4)।
delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/mayaCore'))];
const { isOwnerMessage } = require(path.join(APP_ROOT, 'lib/mayaCore'));

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

global.__MAYA_SESSION_OWNERS__ = new Map([
    ['8801111111111', { phone: '8801999999999', lid: '', role: 'sub' }], // Sub-bot A -> owner A
    ['8802222222222', { phone: '8801888888888', lid: '', role: 'sub' }], // Sub-bot B -> owner B
]);
global.__MAYA_SESSION_OWNER__ = null;

const sockA = { user: { id: '8801111111111:1@s.whatsapp.net' } };
const sockB = { user: { id: '8802222222222:1@s.whatsapp.net' } };
const ownerA = '8801999999999@s.whatsapp.net';
const ownerB = '8801888888888@s.whatsapp.net';
const stranger = '8801777777777@s.whatsapp.net';
const rootJid = '8801869332798@s.whatsapp.net';

(async () => {
    // --- Tier-1 session-owner পথ: নিজের sock-এ চেনা যায় ---
    check('isSessionOwner: owner A নিজের sockA-তে চেনা যায়',
        await isOwnerMod.isSessionOwner(ownerA, sockA) === true);
    check('isSessionOwner: owner B নিজের sockB-তে চেনা যায়',
        await isOwnerMod.isSessionOwner(ownerB, sockB) === true);

    // --- Tier-1 session-owner পথ: অন্য সেশনের sock-এ চেনা যায় না (hijack বন্ধ) ---
    check('isSessionOwner: owner A sockB-তে চেনা যায় না',
        await isOwnerMod.isSessionOwner(ownerA, sockB) === false);
    check('isSessionOwner: owner B sockA-তে চেনা যায় না',
        await isOwnerMod.isSessionOwner(ownerB, sockA) === false);

    // --- isOwnerOrSudo পথ (chatbot.js:474 isOwnerMessage-এর sock-স্কোপড বিকল্প) ---
    // নিজের sock-এ owner চেনা যায় (positive recognition অক্ষত):
    check('isOwnerOrSudo: owner A sockA-তে true',
        await isOwnerMod(ownerA, sockA) === true);
    check('isOwnerOrSudo: owner B sockB-তে true',
        await isOwnerMod(ownerB, sockB) === true);
    // --- S11: cross-session negative চেক (S2-তে NOTE হিসেবে বাদ ছিল) ---
    // Tier-2 Dynamic পথ settings.getAllOwnerNumbers() -> settings.js
    // getActiveSessionOwnerEntries() এখন primary-only — তাই
    // isOwnerOrSudo(ownerA, sockB) আর true দেয় না (S11-এ বন্ধ হওয়া leak)।
    check('isOwnerOrSudo: owner A sockB-তে false (S11 cross-session)',
        await isOwnerMod(ownerA, sockB) === false);
    check('isOwnerOrSudo: owner B sockA-তে false (S11 cross-session)',
        await isOwnerMod(ownerB, sockA) === false);
    // isOwnerMessage (mayaCore) — এর settings.isOwnerJid / getAllOwnerNumbers
    // পথ দুটোই S11 narrowing-এর পর primary-only, তাই cross-session-এ false।
    const msgA = { key: { remoteJid: ownerA, participant: ownerA, fromMe: false, id: 's2-a' } };
    const msgB = { key: { remoteJid: ownerB, participant: ownerB, fromMe: false, id: 's2-b' } };
    check('isOwnerMessage: owner A sockB-তে false (S11 cross-session)',
        isOwnerMessage(msgA, ownerA, sockB) === false);
    check('isOwnerMessage: owner B sockA-তে false (S11 cross-session)',
        isOwnerMessage(msgB, ownerB, sockA) === false);
    // C-4 যাচাই (নথিভুক্ত আচরণ): isOwnerMessage সাব-ওনারকে নিজের sock-এও
    // চেনে না — এটি sock-স্কোপড session-owner চেক নয় (এর পথগুলো root /
    // settings.isOwnerJid / getAllOwnerNumbers / বটের নিজস্ব নম্বর)। সাব-ওনার
    // নিজের sock-এ চেনা যায় isOwnerOrSudo Tier-1 পথে (উপরের positive চেক)।
    check('isOwnerMessage: owner A নিজের sockA-তেও false (C-4: sock-স্কোপড পথ নয়)',
        isOwnerMessage(msgA, ownerA, sockA) === false);
    // Root isOwnerMessage-এও সব sock-এ চেনা যায় (গ্লোবাল অথরিটি অক্ষত)।
    const msgRoot = { key: { remoteJid: rootJid, participant: rootJid, fromMe: false, id: 's2-r' } };
    check('isOwnerMessage: root sockB-তে true',
        isOwnerMessage(msgRoot, rootJid, sockB) === true);

    // --- Root Super Owner সব sock-এই চেনা যায় (গ্লোবাল অথরিটি অক্ষত) ---
    check('isOwnerOrSudo: root sockA-তে true',
        await isOwnerMod(rootJid, sockA) === true);
    check('isOwnerOrSudo: root sockB-তে true',
        await isOwnerMod(rootJid, sockB) === true);

    // --- অচেনা নম্বর কোনো sock-এই owner নয় ---
    check('isSessionOwner: stranger sockA-তে false',
        await isOwnerMod.isSessionOwner(stranger, sockA) === false);
    check('isOwnerOrSudo: stranger sockB-তে false',
        await isOwnerMod(stranger, sockB) === false);

    console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
    process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
