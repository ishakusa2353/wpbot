'use strict';
/**
 * Maya M3a — .password — নিরাপদ পাসওয়ার্ড বানানো (crypto.randomBytes, লোকাল)।
 * ব্যবহার: .password [দৈর্ঘ্য] — ডিফল্ট ১২, সর্বোচ্চ ৬৪
 * FEE Utils/password.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */
const crypto = require('crypto');
const S = require('../lib/origStore');

const CHARSET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%^&*';
const DEFAULT_LEN = 12;
const MAX_LEN = 64;

/** Pure: নিরাপদ পাসওয়ার্ড তৈরি। */
function generatePassword(length) {
    const len = Math.min(MAX_LEN, Math.max(4, Number(length) || DEFAULT_LEN));
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) out += CHARSET[bytes[i] % CHARSET.length];
    return out;
}

async function passwordCommand(sock, chatId, message, args) {
    const raw = S.getArgs(message, args, 'password');
    const n = raw ? parseInt(raw, 10) : DEFAULT_LEN;
    if (raw && (!Number.isFinite(n) || n < 4 || n > MAX_LEN)) {
        await S.reply(sock, chatId, message, `দৈর্ঘ্য ৪ থেকে ${MAX_LEN}-এর মধ্যে দাও — যেমন \`.password 16\``);
        return;
    }
    const pw = generatePassword(n);
    await S.reply(sock, chatId, message, S.card('🔑 নতুন পাসওয়ার্ড', [`\`\`\`${pw}\`\`\``, 'নোট: পাসওয়ার্ডটি কোথাও নিরাপদে রেখে এই চ্যাট থেকে মুছে ফেলো।']));
}

module.exports = passwordCommand;
module.exports.generatePassword = generatePassword;
