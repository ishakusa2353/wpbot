'use strict';
// lib/ownerIntentRouter.js — classifyMessage() ডিটারমিনিস্টিক ক্লাসিফায়ার টেস্ট।
// ফোকাস: SINGLE_SEND vs LOOKUP_CONTACT হ্যালুসিনেশন-ফিক্স, নেগেশন গার্ড, SAVE_CONTACT_ALIAS।

const path = require('path');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const router = require(path.join(APP_ROOT, 'lib/ownerIntentRouter'));

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

// --- রিপোর্টেড লাইভ বাগ ১: SINGLE_SEND ---
let r = router.classifyMessage('আমার লিস্টে Md Ripon নামে কন্টাক্ট খুঁজে হাই মেসেজ দেও');
check('"...নামে কন্টাক্ট খুঁজে ... দেও" -> SINGLE_SEND', r?.type === 'SINGLE_SEND' && r.nameOrPhone === 'Md Ripon', JSON.stringify(r));

// --- রিপোর্টেড লাইভ বাগ ২: LOOKUP_CONTACT (হ্যালুসিনেট করা উচিত না) ---
r = router.classifyMessage('দেখো আমার ইনবক্সে Md Ripon নামে একজন আছে');
check('"...ইনবক্সে ... আছে" (কোনো send verb ছাড়া) -> LOOKUP_CONTACT, SINGLE_SEND না', r?.type === 'LOOKUP_CONTACT' && r.nameOrPhone === 'Md Ripon', JSON.stringify(r));

// --- নেগেশন গার্ড ---
r = router.classifyMessage('Md Ripon কে হাই মেসেজ দিও না');
check('"...দিও না" -> NEGATED_SEND (জিরো সেন্ড)', r?.type === 'NEGATED_SEND', JSON.stringify(r));

r = router.classifyMessage('Karim কে কিছু বলো না');
check('"...বলো না"-জাতীয় নেগেশনও ধরা পড়ে', r?.type === 'NEGATED_SEND', JSON.stringify(r));

// --- natural pattern B: "<নাম>কে বলো <মেসেজ>" ---
r = router.classifyMessage('Ripon কে বলো কালকে অফিসে আসতে');
check('"<নাম>কে বলো <মেসেজ>" -> SINGLE_SEND (natural_b)', r?.type === 'SINGLE_SEND' && r.source === 'natural_b', JSON.stringify(r));

// --- মাল্টি-ওয়ার্ড নাম সাপোর্ট (রেগেক্স স্পেস-বাগ ফিক্স রিগ্রেশন) ---
r = router.classifyMessage('Nonexistent Guy কে বলো টেস্ট মেসেজ');
check('মাল্টি-ওয়ার্ড নাম (স্পেসসহ) সঠিকভাবে ম্যাচ হয়', r?.type === 'SINGLE_SEND' && r.nameOrPhone === 'Nonexistent Guy', JSON.stringify(r));

// --- লিটারেল কমান্ড ---
r = router.classifyMessage('.send Karim ভাই কেমন আছো');
check('.send <name> <msg> লিটারেল কমান্ড কাজ করে', r?.type === 'SINGLE_SEND' && r.source === 'literal', JSON.stringify(r));

r = router.classifyMessage('.contacts Ripon');
check('.contacts <query> লিটারেল কমান্ড কাজ করে', r?.type === 'LOOKUP_CONTACT' && r.source === 'literal', JSON.stringify(r));

r = router.classifyMessage('.savecontact Rakib 01712345678');
check('.savecontact <name> <phone> লিটারেল কমান্ড কাজ করে', r?.type === 'SAVE_CONTACT_ALIAS' && r.phone === '01712345678', JSON.stringify(r));

// --- SAVE_CONTACT_ALIAS প্রাকৃতিক ফর্ম ---
r = router.classifyMessage('Rakib এর নম্বর 01812345678');
check('"<নাম> এর নম্বর <ফোন>" -> SAVE_CONTACT_ALIAS', r?.type === 'SAVE_CONTACT_ALIAS' && r.phone === '01812345678', JSON.stringify(r));

// --- bare phone / numeric / cancel রিপ্লাই ---
r = router.classifyMessage('01912345678');
check('শুধু ফোন নম্বর -> BARE_PHONE_REPLY', r?.type === 'BARE_PHONE_REPLY', JSON.stringify(r));

r = router.classifyMessage('2');
check('শুধু সংখ্যা -> NUMERIC_REPLY', r?.type === 'NUMERIC_REPLY' && r.index === 2, JSON.stringify(r));

r = router.classifyMessage('cancel');
check('"cancel" -> CANCEL_REPLY', r?.type === 'CANCEL_REPLY', JSON.stringify(r));

// --- সম্পূর্ণ অপ্রাসঙ্গিক টেক্সটে null (কোনো ভুল পজিটিভ ক্লাসিফিকেশন না) ---
r = router.classifyMessage('আজকে আবহাওয়া কেমন হবে বলতে পারো?');
check('অপ্রাসঙ্গিক সাধারণ প্রশ্নে null রিটার্ন করে', r === null, JSON.stringify(r));

console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
