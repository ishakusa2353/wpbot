'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .gjid — গ্রুপের JID দেখো।
 * শুধু গ্রুপে কাজ করে। গ্রুপের নাম (groupMetadata থেকে, best-effort)
 * সহ JID দেখায়। চাবি লাগে না।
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function gjidCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        let groupName = '';
        try {
            const meta = await sock.groupMetadata(chatId);
            if (meta && meta.subject) groupName = String(meta.subject);
        } catch {}
        const text = '👥 *গ্রুপ JID*\n\n'
            + (groupName ? '• নাম: ' + groupName + '\n' : '')
            + '• JID: ' + chatId
            + '\n\n' + BRAND_FOOTER_TEXT;
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in gjid command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('gjid')));
    }
}

module.exports = gjidCommand;
module.exports.meta = {
    name: '.gjid',
    aliases: [],
    category: 'tools',
    descBengali: 'গ্রুপের JID দেখো',
    usage: '.gjid',
    perm: 'any',
    hidden: false
};
