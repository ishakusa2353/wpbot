// U3-4 (F-02/M-01/M-07) — গেট/সাফল্য-বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে; গেট-লজিক (কে পারবে) অপরিবর্তিত।
const { MODERATION } = require('../lib/messageConfig');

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

// F7 — legacy-টেক্সটের leading emoji সরানো (formatter নিজে একক
// ফ্রেম-emoji বসায় — F6-প্যাটার্ন); শুধু শুরুর emoji কাটা হয়, শব্দ অপরিবর্তিত।
const LEADING_EMOJI_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}]|©|®|™|\u200D)+/u;
function stripLeadingEmoji(s) {
    return String(s == null ? '' : s).replace(LEADING_EMOJI_RE, '').trimStart();
}
// U3-4 — রিসেট-লিংক টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: সাফল্য/ব্যর্থতায়
// '✅ '/'❌ ' প্রিফিক্স ক্যাটালগেই থাকে); ON-এ fmt.error()/
// fmt.success() — ক্যাটালগের leading-আইকন strip করে একক ফ্রেম
// (double-আইকন নয়); নতুন লিংক-URL raw থাকে (kvRow নয় — 38-অক্ষরে কাটা
// পড়লে লিংক ভাঙত, F5b-শিক্ষা)।
function buildResetlinkText(kind, arg) {
    if (kind === 'success') {
        const legacy = MODERATION.success.resetLink(arg);
        if (!formatterEnabled()) return legacy;
        return mayaFormatter.success(stripLeadingEmoji(legacy));
    }
    const legacyMap = {
        notAdmin: MODERATION.gate.senderAdmin,
        botNotAdmin: MODERATION.gate.botAdmin,
        failed: MODERATION.fail.action('resetLink')
    };
    const legacy = legacyMap[kind] || legacyMap.failed;
    if (!formatterEnabled()) return legacy;
    if (kind === 'failed') return mayaFormatter.error(stripLeadingEmoji(legacy));
    return mayaFormatter.error(stripLeadingEmoji(legacy));
}

async function resetlinkCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, senderId) ছিল — রাউটার message অবজেক্টকে
    // senderId-এ বসাত, ফলে admin-চেক সবসময় ব্যর্থ হতো। senderId
    // এখন message অবজেক্ট থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        // Check if sender is admin
        const groupMetadata = await sock.groupMetadata(chatId);
        const isAdmin = groupMetadata.participants
            .filter(p => p.admin)
            .map(p => p.id)
            .includes(senderId);

        // Check if bot is admin
        const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
        const isBotAdmin = groupMetadata.participants
            .filter(p => p.admin)
            .map(p => p.id)
            .includes(botId);

        if (!isAdmin) {
            await sock.sendMessage(chatId, { text: buildResetlinkText('notAdmin') });
            return;
        }

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: buildResetlinkText('botNotAdmin') });
            return;
        }

        // Reset the group link
        const newCode = await sock.groupRevokeInvite(chatId);
        
        // Send the new link
        await sock.sendMessage(chatId, { 
            text: buildResetlinkText('success', newCode)
        });

    } catch (error) {
        console.error('Error in resetlink command:', error);
        await sock.sendMessage(chatId, { text: buildResetlinkText('failed') });
    }
}

resetlinkCommand.formatterEnabled = formatterEnabled;
resetlinkCommand.buildResetlinkText = buildResetlinkText;
module.exports = resetlinkCommand; 