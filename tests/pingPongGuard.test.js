'use strict';
// lib/pingPongGuard.js — Bot-to-Bot Infinite Ping-Pong সার্কিট ব্রেকার টেস্ট।

const path = require('path');
const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/pingPongGuard'))];
const guard = require(path.join(APP_ROOT, 'lib/pingPongGuard'));

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

global.__MAYA_SESSION_OWNERS__ = new Map([
    ['8801111111111', { phone: '8801111111111', lid: '', role: 'sub' }],
    ['8802222222222', { phone: '8802222222222', lid: '', role: 'sub' }],
    ['primary', { phone: '8801999999999', lid: '', role: 'primary' }],
]);

check('sibling bot number (sub) সঠিকভাবে শনাক্ত হয়', guard.isKnownSiblingBotNumber('8801111111111@s.whatsapp.net') === true);
check('sibling bot number (primary) সঠিকভাবে শনাক্ত হয়', guard.isKnownSiblingBotNumber('+880 1999-999999') === true);
check('সাধারণ মানুষের নম্বর sibling হিসেবে ভুলভাবে শনাক্ত হয় না', guard.isKnownSiblingBotNumber('8801234567890@s.whatsapp.net') === false);
check('খালি ইনপুটে false (no crash)', guard.isKnownSiblingBotNumber('') === false);
check('shouldBlockAutoReply(): sibling হলে true', guard.shouldBlockAutoReply('8802222222222@s.whatsapp.net') === true);
check('shouldBlockAutoReply(): সাধারণ ইউজারে false', guard.shouldBlockAutoReply('8801234567890@s.whatsapp.net') === false);

// Map না থাকলে (এখনো কোনো সাব-সেশন রেজিস্টার হয়নি) ক্র্যাশ না করে false
global.__MAYA_SESSION_OWNERS__ = undefined;
check('__MAYA_SESSION_OWNERS__ অনুপস্থিত থাকলেও ক্র্যাশ না করে false', guard.isKnownSiblingBotNumber('8801111111111') === false);

console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
