'use strict';
// lib/tenantManager.js — Multi-Tenant Identity Manager টেস্ট।

const path = require('path');
const fs = require('fs');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const tenantManager = require(path.join(APP_ROOT, 'lib/tenantManager'));

const FAKE_SUB_PHONE = '19990000021';
const FAKE_ROOT_PHONE = '8801869332798'; // IMMUTABLE_ROOT_PHONE (settings.js)
const DIR_SUB = path.join(process.cwd(), 'data', 'tenants', FAKE_SUB_PHONE);

function clean() {
    try { fs.rmSync(DIR_SUB, { recursive: true, force: true }); } catch {}
}

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

clean();

const subSock = { user: { id: `${FAKE_SUB_PHONE}:1@s.whatsapp.net` } };

// 1) resolveTenantIdentity — non-root tenant সঠিকভাবে শনাক্ত হয়
const idn = tenantManager.resolveTenantIdentity(subSock);
check('non-root sub-session: isRoot=false', idn && idn.isRoot === false, JSON.stringify(idn));
check('non-root sub-session: tenantId = নিজের ফোন নম্বর', idn && idn.tenantId === FAKE_SUB_PHONE, JSON.stringify(idn));

// 2) buildDefaultProfile — কখনো "Prime Monir" hardcode হয়ে non-root tenant-এ লিক করে না
const profile = tenantManager.getOrCreateProfile(subSock);
check(
    'non-root tenant-এর ডিফল্ট প্রোফাইলে "Prime Monir" / "প্রাইম মনির" নেই',
    !/prime\s*monir|প্রাইম\s*মনির/i.test(JSON.stringify(profile)),
    JSON.stringify(profile)
);
check(
    'non-root tenant নিরপেক্ষ লেবেল (আমার বস) ব্যবহার করে',
    JSON.stringify(profile).includes('আমার বস') || (profile.ownerName && profile.ownerName.length > 0),
    JSON.stringify(profile)
);

// 3) isAuthorizedToUpdateProfile — anti-spoofing: fromMe=false + senderId owner-না হলে false
const spoofedMsg = { key: { fromMe: false } };
const authSpoofed = tenantManager.isAuthorizedToUpdateProfile(spoofedMsg, '8801111111111@s.whatsapp.net', subSock);
check('spoofed sender (fromMe=false, non-owner) প্রোফাইল আপডেটের অনুমতি পায় না', authSpoofed === false, String(authSpoofed));

const fromMeMsg = { key: { fromMe: true } };
const authOwner = tenantManager.isAuthorizedToUpdateProfile(fromMeMsg, '', subSock);
check('fromMe=true (verified owner) প্রোফাইল আপডেটের অনুমতি পায়', authOwner === true, String(authOwner));

// 4) isEmptyOrEmojiOnlyName — ইমোজি-অনলি/খালি নাম শনাক্তকরণ
check('খালি নাম emptyOrEmojiOnly ধরা পড়ে', tenantManager.isEmptyOrEmojiOnlyName('') === true);
check('শুধু ইমোজি নাম emptyOrEmojiOnly ধরা পড়ে', tenantManager.isEmptyOrEmojiOnlyName('😀😀😀') === true);
check('স্বাভাবিক নাম emptyOrEmojiOnly ধরা পড়ে না', tenantManager.isEmptyOrEmojiOnlyName('Rakib Ahmed') === false);

// 5) getTenantDataPath — প্রতি-টেন্যান্ট আলাদা পাথ তৈরি করে
const p1 = tenantManager.getTenantDataPath(subSock, 'state.json');
check('getTenantDataPath tenantId দিয়ে path তৈরি করে', p1.includes(FAKE_SUB_PHONE), p1);

clean();
console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
