'use strict';
/**
 * Maya M3a — .base64decode — Base64 → লেখা (সম্পূর্ণ লোকাল)।
 * ব্যবহার: .base64decode <কোড>
 * FEE Utils/base64decode.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.base64decode <কোড>` — যেমন `.base64decode SGVsbG8=`';

/** Pure: Base64 → UTF-8 লেখা। অবৈধ হলে null। */
function decode(code) {
    const t = String(code || '').trim().replace(/\s+/g, '');
    if (!t || !/^[A-Za-z0-9+/=_-]+$/.test(t)) return null;
    try {
        const norm = t.replace(/-/g, '+').replace(/_/g, '/');
        const out = Buffer.from(norm, 'base64').toString('utf8');
        // রাউন্ড-ট্রিপ যাচাই — ভুল কোড ধরা পড়ে।
        if (Buffer.from(out, 'utf8').toString('base64').replace(/=+$/, '') !== norm.replace(/=+$/, '')) return null;
        return out;
    } catch { return null; }
}

async function base64decodeCommand(sock, chatId, message, args) {
    const code = S.getArgs(message, args, 'base64decode');
    if (!code) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    const out = decode(code);
    if (out === null) {
        await S.reply(sock, chatId, message, 'এটা ঠিক Base64 কোড মনে হচ্ছে না — কোডটি আবার দেখে পাঠাও।');
        return;
    }
    await S.reply(sock, chatId, message, S.card('🔓 Base64 ডিকোড', [out]));
}

module.exports = base64decodeCommand;
module.exports.decode = decode;
