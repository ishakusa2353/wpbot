const isAdmin = require('../lib/isAdmin');

// F7 (U2 P3 গ্রুপ) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5/F6-প্যাটার্ন (commands/ping.js, commands/owner.js, commands/sticker.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}
// F7 — tagnotadmin-টেক্সট (behavioral-টেস্টের জন্য exported)।
// legacy-টেক্সট (OFF-এ byte-identical); ON: গেট → fmt.warn (⚠️),
// তথ্য → fmt.info (ℹ️), ব্যর্থতা → fmt.error (❌) — শব্দ অপরিবর্তিত।
// বডি: tagall-এর মতো — '🔊 *Hello Everyone:*' + @mention-লাইন, ON == OFF।
const TAGNOTADMIN_TEXTS = {
    botAdmin: 'Please make the bot an admin first.',
    senderAdmin: 'Only admins can use the .tagnotadmin command.',
    noNonAdmins: 'No non-admin members to tag.',
    failed: 'Failed to tag non-admin members.'
};
function buildTagNotAdminText(kind) {
    const legacy = TAGNOTADMIN_TEXTS[kind] || TAGNOTADMIN_TEXTS.failed;
    if (!formatterEnabled()) return legacy;
    if (kind === 'failed') return mayaFormatter.error(legacy);
    if (kind === 'noNonAdmins') return mayaFormatter.info(legacy);
    return mayaFormatter.warn(legacy);
}
function buildTagNotAdminBody(nonAdminIds) {
    const lines = (nonAdminIds || []).map((jid) => `@${String(jid).split('@')[0]}\n`).join('');
    if (formatterEnabled()) return '🔊 ' + mayaFormatter.bold('Hello Everyone:') + '\n\n' + lines;
    return '🔊 *Hello Everyone:*\n\n' + lines;
}

async function tagNotAdminCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, senderId, message) ছিল — tagall-এর মতোই
    // senderId/message উল্টে যেত। senderId এখন message থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: buildTagNotAdminText('botAdmin') }, { quoted: message });
            return;
        }

        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: buildTagNotAdminText('senderAdmin') }, { quoted: message });
            return;
        }

        const groupMetadata = await sock.groupMetadata(chatId);
        const participants = groupMetadata.participants || [];

        const nonAdmins = participants.filter(p => !p.admin).map(p => p.id);
        if (nonAdmins.length === 0) {
            await sock.sendMessage(chatId, { text: buildTagNotAdminText('noNonAdmins') }, { quoted: message });
            return;
        }

        const text = buildTagNotAdminBody(nonAdmins);

        await sock.sendMessage(chatId, { text, mentions: nonAdmins }, { quoted: message });
    } catch (error) {
        console.error('Error in tagnotadmin command:', error);
        await sock.sendMessage(chatId, { text: buildTagNotAdminText('failed') }, { quoted: message });
    }
}

tagNotAdminCommand.formatterEnabled = formatterEnabled;
tagNotAdminCommand.buildTagNotAdminText = buildTagNotAdminText;
tagNotAdminCommand.buildTagNotAdminBody = buildTagNotAdminBody;
module.exports = tagNotAdminCommand;


