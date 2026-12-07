'use strict';
/**
 * Maya M7 — .link — গ্রুপের ইনভাইট লিংক দেখানো।
 * ধারণা: neoxr/neoxr-bot (MIT) — link। sock.groupInviteCode; বট অ্যাডমিন
 * হতে হয় (না হলে WhatsApp কোড দেয় না)। চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function linkCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        let r;
        try {
            r = await isAdmin(sock, chatId, getSender(message));
        } catch {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
            return;
        }
        if (!r || !r.isBotAdmin) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin));
            return;
        }
        let subject = 'এই গ্রুপ';
        try {
            const meta = await sock.groupMetadata(chatId);
            if (meta && meta.subject) subject = String(meta.subject);
        } catch {}
        let code = '';
        try {
            code = await sock.groupInviteCode(chatId);
        } catch {
            code = '';
        }
        if (!code) {
            await reply(sock, chatId, message, fmt('error', 'ইনভাইট লিংক আনা যায়নি। বট অ্যাডমিন কি না যাচাই করুন।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', `${subject}-এর ইনভাইট লিংক:\nhttps://chat.whatsapp.com/${code}`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'ইনভাইট লিংক আনতে সমস্যা হয়েছে।')); } catch {}
    }
}

linkCommand.meta = {
    name: 'link',
    aliases: ['grouplink', 'invitelink'],
    category: 'group',
    descBengali: 'গ্রুপের ইনভাইট লিংক দেখানো (বট অ্যাডমিন হতে হবে)।',
    usage: '.link',
    perm: 'any'
};

module.exports = linkCommand;
