'use strict';
/**
 * Maya M3a — .checkid — WhatsApp গ্রুপ-ইনভাইট লিংক যাচাই।
 * ব্যবহার: .checkid <গ্রুপ-ইনভাইট লিংক>
 * FEE General/checkid.js-র লজিক — Baileys groupGetInviteInfo দিয়ে Maya-শেল।
 */
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.checkid <গ্রুপ-ইনভাইট লিংক>`\nযেমন `.checkid https://chat.whatsapp.com/AbCdEfGhIjKlMnOp`';

/** Pure: ইনভাইট লিংক/কোড থেকে কোড বের করা। */
function extractInviteCode(raw) {
    if (typeof raw !== 'string') return '';
    const m = raw.trim().match(/(?:chat\.whatsapp\.com\/|invite\/)?([A-Za-z0-9_-]{10,30})\/?$/);
    return m ? m[1] : '';
}

async function checkidCommand(sock, chatId, message, args) {
    const raw = S.getArgs(message, args, 'checkid');
    const code = extractInviteCode(raw);
    if (!code) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const info = await sock.groupGetInviteInfo(code);
        const rows = [];
        rows.push(`নাম: ${(info && info.subject) || 'অজানা'}`);
        if (info && info.id) rows.push(`গ্রুপ ID: ${info.id}`);
        if (info && typeof info.size === 'number') rows.push(`সদস্য: ${info.size} জন`);
        if (info && info.desc) rows.push(`বিবরণ: ${String(info.desc).slice(0, 300)}`);
        if (info && info.creation) rows.push(`তৈরি: ${new Date(info.creation * 1000).toLocaleDateString('bn-BD')}`);
        await S.reply(sock, chatId, message, S.card('🔗 গ্রুপ-লিংক যাচাই', rows));
    } catch (e) {
        console.error('[checkid] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'লিংকটি যাচাই করা যায়নি — লিংক ভুল বা মেয়াদোত্তীর্ণ হতে পারে।');
    }
}

module.exports = checkidCommand;
module.exports.extractInviteCode = extractInviteCode;
