'use strict';
// lib/isOwner.js — Cross-Session Command Hijack ফিক্সের রিগ্রেশন টেস্ট।
// বাগ: getActiveSessionOwnerEntries(sock) আগে __MAYA_SESSION_OWNERS__-এর সব
// সেশন aggregate করতো, তাই Sub-bot B-এর ওনার Sub-bot A-তেও owner হিসেবে গণ্য হতো।
'use strict';

const path = require('path');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/isOwner'))];
const isOwnerMod = require(path.join(APP_ROOT, 'lib/isOwner'));

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

// --- ফিক্সচার: দুইটা সাব-বট সেশন ---
global.__MAYA_SESSION_OWNERS__ = new Map([
    ['8801111111111', { phone: '8801999999999', lid: '', role: 'sub' }], // Sub-bot A -> owner B1
    ['8802222222222', { phone: '8801888888888', lid: '', role: 'sub' }], // Sub-bot B -> owner B2
]);
global.__MAYA_SESSION_OWNER__ = null;

const sockA = { user: { id: '8801111111111:1@s.whatsapp.net' } };
const sockB = { user: { id: '8802222222222:1@s.whatsapp.net' } };

const entriesA = isOwnerMod.getActiveSessionOwnerEntries(sockA);
const entriesB = isOwnerMod.getActiveSessionOwnerEntries(sockB);

check(
    'sockA-এর entries-এ sockB-এর owner (8801888888888) নেই',
    !entriesA.some(e => e.phone === '8801888888888'),
    JSON.stringify(entriesA)
);
check(
    'sockA-এর entries-এ নিজের owner (8801999999999) আছে',
    entriesA.some(e => e.phone === '8801999999999'),
    JSON.stringify(entriesA)
);
check(
    'sockB-এর entries-এ sockA-এর owner (8801999999999) নেই',
    !entriesB.some(e => e.phone === '8801999999999'),
    JSON.stringify(entriesB)
);
check(
    'sockB-এর entries-এ নিজের owner (8801888888888) আছে',
    entriesB.some(e => e.phone === '8801888888888'),
    JSON.stringify(entriesB)
);

// --- primary entry শুধু তখনই মার্জ হবে যখন sock নিজেই primary ---
global.__MAYA_SESSION_OWNERS__.set('primary', { phone: '8801555555555', lid: '', role: 'primary' });
const entriesA2 = isOwnerMod.getActiveSessionOwnerEntries(sockA);
check(
    'অপ্রাসঙ্গিক sock-এ primary entry লিক হয়নি',
    !entriesA2.some(e => e.phone === '8801555555555'),
    JSON.stringify(entriesA2)
);

const sockPrimary = { user: { id: '8801555555555:1@s.whatsapp.net' } };
const entriesPrimary = isOwnerMod.getActiveSessionOwnerEntries(sockPrimary);
check(
    'sock নিজেই primary হলে primary entry সঠিকভাবে মার্জ হয়',
    entriesPrimary.some(e => e.phone === '8801555555555'),
    JSON.stringify(entriesPrimary)
);

// --- sock null/unidentifiable হলে legacy single-session ফলব্যাক, Map aggregate না ---
global.__MAYA_SESSION_OWNER__ = { phone: '8801777777777', lid: '' };
const entriesNull = isOwnerMod.getActiveSessionOwnerEntries(null);
check(
    'sock না থাকলে legacy single-session fallback ব্যবহার হয়',
    entriesNull.length === 1 && entriesNull[0].phone === '8801777777777',
    JSON.stringify(entriesNull)
);

console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
