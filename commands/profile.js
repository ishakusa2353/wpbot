'use strict';
/**
 * Maya M3a — .profile — ব্যবহারকারীর/গ্রুপের প্রোফাইল দেখা (Baileys তথ্য)।
 * ব্যবহার: .profile [নম্বর] — নম্বর না দিলে নিজের/গ্রুপের প্রোফাইল
 *          কারো মেসেজ reply করে .profile দিলে তার প্রোফাইল
 * Maya-তে .profile ট্রিগার মৃত ছিল — এই ফাইল দিয়ে পুনরুজ্জীবিত হচ্ছে।
 */
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.profile [নম্বর]` — নম্বর না দিলে নিজের প্রোফাইল দেখাবে।';

/** Pure: নম্বর/জিড থেকে JID বানানো। */
function toJid(raw) {
    const digits = String(raw || '').replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.length < 7 || digits.length > 15) return '';
    return `${digits}@s.whatsapp.net`;
}

function quotedParticipant(message) {
    try {
        const ctx = message && message.message && message.message.extendedTextMessage
            && message.message.extendedTextMessage.contextInfo;
        return (ctx && ctx.participant) || '';
    } catch { return ''; }
}

function senderJid(message) {
    try {
        return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
    } catch { return ''; }
}

async function profileCommand(sock, chatId, message, args) {
    const raw = S.getArgs(message, args, 'profile');
    let target = raw ? toJid(raw) : '';
    if (!target) target = quotedParticipant(message) || senderJid(message);
    if (!target) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    const isGroup = typeof chatId === 'string' && chatId.endsWith('@g.us') && target === chatId;
    try {
        if (isGroup) {
            const meta = await sock.groupMetadata(chatId);
            const rows = [
                `গ্রুপ: ${(meta && meta.subject) || 'অজানা'}`,
                `সদস্য: ${(meta && meta.participants && meta.participants.length) || 0} জন`,
            ];
            if (meta && meta.desc) rows.push(`বিবরণ: ${String(meta.desc).slice(0, 300)}`);
            await S.reply(sock, chatId, message, S.card('👥 গ্রুপ প্রোফাইল', rows));
            return;
        }
        const phone = target.split('@')[0];
        let pic = null;
        try { pic = await sock.profilePictureUrl(target, 'image'); } catch { pic = null; }
        let status = '';
        try {
            const st = await sock.fetchStatus(target);
            status = (st && st.status) || '';
        } catch { status = ''; }
        const captionRows = [
            `নম্বর: +${phone}`,
        ];
        if (status) captionRows.push(`স্ট্যাটাস: ${status}`);
        const caption = S.card('👤 প্রোফাইল', captionRows);
        if (pic) {
            await sock.sendMessage(chatId, { image: { url: pic }, caption }, { quoted: message });
        } else {
            await S.reply(sock, chatId, message, caption);
        }
    } catch (e) {
        console.error('[profile] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'প্রোফাইল দেখাতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = profileCommand;
module.exports.toJid = toJid;
