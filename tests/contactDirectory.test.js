'use strict';
// lib/contactDirectory.js — Per-Tenant Contact Directory টেস্ট।
// মূল ফোকাস: Md Ripon / Ripon Vai-এর মতো honorific-stripped tie-কেস সঠিকভাবে
// rank করা (০ম্যাচ ফোন > exact raw name > exact normalized > startsWith > substring > fuzzy)।

const path = require('path');
const fs = require('fs');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const cd = require(path.join(APP_ROOT, 'lib/contactDirectory'));

const FAKE_TENANT = '19990000031';
const DIR = path.join(process.cwd(), 'data', 'tenants', FAKE_TENANT);
function clean() { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {} }

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

clean();
const sock = { user: { id: `${FAKE_TENANT}:1@s.whatsapp.net` } };

cd.upsertContact(sock, { jid: '8801111111111@s.whatsapp.net', phone: '8801111111111', savedName: 'Md Ripon', inInbox: true });
cd.upsertContact(sock, { jid: '8802222222222@s.whatsapp.net', phone: '8802222222222', savedName: 'Ripon Vai', inInbox: true });
cd.upsertContact(sock, { jid: '8803333333333@s.whatsapp.net', phone: '8803333333333', savedName: 'Karim Sheikh', inInbox: true });

// 1) phone-number query -> rank 0, instant unique match
const byPhone = cd.findContacts(sock, '8801111111111');
check('ফোন নম্বর দিয়ে খুঁজলে rank 0 (সর্বোচ্চ প্রায়োরিটি)', byPhone.length > 0 && byPhone[0]._rank === 0, JSON.stringify(byPhone));

// 2) exact raw name query -> "Md Ripon" টাই-ব্রেক করে "Ripon Vai"-এর উপরে জেতে
// (honorific stripping-এর পরে দুটোই "ripon"-এ normalize হয়, কিন্তু raw exact ম্যাচ জেতে)
const byExactRaw = cd.findContacts(sock, 'Md Ripon');
check(
    '"Md Ripon" এক্সাক্ট কোয়েরিতে সবচেয়ে উপরে "Md Ripon"-ই আসে (raw-exact rank জেতে)',
    byExactRaw.length > 0 && byExactRaw[0].savedName === 'Md Ripon' && byExactRaw[0]._rank === 0.5,
    JSON.stringify(byExactRaw.map(c => ({ n: c.savedName, r: c._rank })))
);

// 3) দুইজনই "ripon" নামে normalize হওয়ায় শুধু "ripon" লিখলে multi-match (ambiguity দরকার)
const byAmbiguous = cd.findContacts(sock, 'ripon');
const topRank = byAmbiguous[0]?._rank;
const tiedAtTop = byAmbiguous.filter(c => c._rank === topRank);
check(
    'শুধু "ripon" লিখলে Md Ripon ও Ripon Vai দুটোই টপ-র‍্যাঙ্কে টাই করে (ambiguity কেস)',
    tiedAtTop.length === 2,
    JSON.stringify(byAmbiguous.map(c => ({ n: c.savedName, r: c._rank })))
);

// 4) 0-ম্যাচ কোয়েরি -> খালি array, হ্যালুসিনেশন না
const byNone = cd.findContacts(sock, 'Nonexistent Person XYZ');
check('অস্তিত্বহীন নামে কোনো ফলস-ম্যাচ হ্যালুসিনেট করে না', byNone.length === 0, JSON.stringify(byNone));

// 5) tier cap সীমা প্রয়োগ হয় (ডিফল্ট টায়ারে ১০০০+ হলে prune)
const count = cd.getContactCount(sock);
check('getContactCount সঠিক সংখ্যা রিটার্ন করে', count === 3, String(count));

// 6) maskPhone কখনো পুরো নম্বর প্লেইনটেক্সটে দেখায় না
const masked = cd.maskPhone('8801234567890');
check('maskPhone পুরো নম্বর মাস্ক করে', masked !== '8801234567890' && masked.length > 0, masked);

clean();
console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
