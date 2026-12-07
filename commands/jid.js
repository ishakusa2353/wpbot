'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .jid — ইউজারের JID দেখো।
 * আর্গুমেন্ট ছাড়া: নিজের (পাঠানোকারীর) JID। মেনশন বা রিপ্লাই দিলে:
 * সেই ইউজারের JID। গ্রুপে মেনশন করা JID-ও দেখায়। চাবি লাগে না।
 * সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
function getCtx(message) {
    return (message && message.message && message.message.extendedTextMessage && message.message.extendedTextMessage.contextInfo) || {};
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
// মেনশন → রিপ্লাই করা ইউজার → নিজের — প্রথম যেটা পাওয়া যায়।
function resolveTargetJid(message) {
    const ctx = getCtx(message);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length > 0) {
        return { jid: String(ctx.mentionedJid[0]), label: 'মেনশন করা ইউজার' };
    }
    if (ctx.participant) {
        return { jid: String(ctx.participant), label: 'রিপ্লাই করা ইউজার' };
    }
    const sender = getSender(message);
    if (sender) return { jid: sender, label: 'তোমার' };
    return { jid: '', label: '' };
}

async function jidCommand(sock, chatId, message) {
    try {
        const target = resolveTargetJid(message);
        if (!target.jid) {
            await reply(sock, chatId, message, fmt('warn', 'JID বের করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const phone = target.jid.split('@')[0].split(':')[0];
        const text = '🪪 *' + target.label + ' JID*\n\n'
            + '• JID: ' + target.jid
            + (phone && phone !== target.jid ? '\n• নম্বর: ' + phone : '')
            + '\n\n' + BRAND_FOOTER_TEXT;
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in jid command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('jid')));
    }
}

jidCommand.resolveTargetJid = resolveTargetJid;
module.exports = jidCommand;
module.exports.meta = {
    name: '.jid',
    aliases: [],
    category: 'tools',
    descBengali: 'ইউজারের JID দেখো',
    usage: '.jid [@ইউজার]',
    perm: 'any',
    hidden: false
};
