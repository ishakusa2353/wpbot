'use strict';
/**
 * Maya M3a — .base64 — লেখা → Base64 (সম্পূর্ণ লোকাল)।
 * ব্যবহার: .base64 <লেখা>
 * FEE Utils/base64.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.base64 <লেখা>` — যেমন `.base64 Hello Maya`';

/** Pure: UTF-8 লেখা → Base64। */
function encode(text) {
    return Buffer.from(String(text || ''), 'utf8').toString('base64');
}

async function base64Command(sock, chatId, message, args) {
    const text = S.getArgs(message, args, 'base64');
    if (!text) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    await S.reply(sock, chatId, message, S.card('🔐 Base64', [`\`\`\`${encode(text)}\`\`\``, 'ডিকোড করতে: `.base64decode <কোড>`']));
}

module.exports = base64Command;
module.exports.encode = encode;
