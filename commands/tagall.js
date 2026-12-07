const isAdmin = require('../lib/isAdmin');  // Move isAdmin to helpers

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
// F7 — গ্রুপ-গেট/এরর টেক্সট (behavioral-টেস্টের জন্য exported)।
// legacy-টেক্সট (OFF-এ byte-identical); ON: গেট → fmt.warn (⚠️),
// তথ্য → fmt.info (ℹ️), ব্যর্থতা → fmt.error (❌) — শব্দ অপরিবর্তিত।
const TAGALL_TEXTS = {
    botAdmin: 'Please make the bot an admin first.',
    senderAdmin: 'Only group admins can use the .tagall command.',
    noParticipants: 'No participants found in the group.',
    failed: 'Failed to tag all members.'
};
function buildTagallText(kind) {
    const legacy = TAGALL_TEXTS[kind] || TAGALL_TEXTS.failed;
    if (!formatterEnabled()) return legacy;
    if (kind === 'failed') return mayaFormatter.error(legacy);
    if (kind === 'noParticipants') return mayaFormatter.info(legacy);
    return mayaFormatter.warn(legacy);
}
// ট্যাগ-বডি: '🔊 *Hello Everyone:*' + প্রতি লাইনে @mention। ON == OFF
// (হেডার আগেই bold — formatter শুধু মালিকানা নেয়; mention-লাইন raw
// থাকে, kvRow/card-এ গেলে mention ভাঙত — F5b-শিক্ষা)।
function buildTagallBody(participantIds) {
    const lines = (participantIds || []).map((p) => {
        const id = typeof p === 'string' ? p : (p && p.id) || '';
        return `@${String(id).split('@')[0]}\n`;
    }).join('');
    if (formatterEnabled()) return '🔊 ' + mayaFormatter.bold('Hello Everyone:') + '\n\n' + lines;
    return '🔊 *Hello Everyone:*\n\n' + lines;
}

async function tagAllCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, senderId, message) ছিল — রাউটার message
    // অবজেক্টকে senderId-এ আর args স্ট্রিংকে message-এ বসাত, ফলে
    // admin-চেক ব্যর্থ হতো আর quoted স্ট্রিং Baileys-এ crash করত।
    // senderId এখন message অবজেক্ট থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);
        

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: buildTagallText('botAdmin') }, { quoted: message });
            return;
        }

        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: buildTagallText('senderAdmin') }, { quoted: message });
            return;
        }

        // Get group metadata
        const groupMetadata = await sock.groupMetadata(chatId);
        const participants = groupMetadata.participants;

        if (!participants || participants.length === 0) {
            await sock.sendMessage(chatId, { text: buildTagallText('noParticipants') });
            return;
        }

        // Create message with each member on a new line (F7: বডি-বিল্ডার)
        const messageText = buildTagallBody(participants);

        // Send message with mentions
        await sock.sendMessage(chatId, {
            text: messageText,
            mentions: participants.map(p => p.id)
        });

    } catch (error) {
        console.error('Error in tagall command:', error);
        await sock.sendMessage(chatId, { text: buildTagallText('failed') });
    }
}

tagAllCommand.formatterEnabled = formatterEnabled;
tagAllCommand.buildTagallText = buildTagallText;
tagAllCommand.buildTagallBody = buildTagallBody;
module.exports = tagAllCommand;  // Export directly
