const isAdmin = require('../lib/isAdmin');
// U3-4 (F-02/M-01/M-07) — গেট/usage/সাফল্য-বাক্য কেন্দ্রীয় ক্যাটালগ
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
// U3-4 — মিউট-টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: সাফল্য/ব্যর্থতায়
// '✅ '/'❌ ' প্রিফিক্স ক্যাটালগেই থাকে); ON: গেট → fmt.warn (⚠️),
// সাফল্য → fmt.success (✅), ব্যর্থতা → fmt.error (❌) — ক্যাটালগের
// leading-আইকন strip করে একক ফ্রেম (double-আইকন নয়)।
function buildMuteText(kind, arg) {
    if (kind === 'mutedFor') {
        const legacy = MODERATION.success.mutedFor(arg);
        if (!formatterEnabled()) return legacy;
        return mayaFormatter.success(stripLeadingEmoji(legacy));
    }
    const legacyMap = {
        botAdmin: MODERATION.gate.botAdmin,
        senderAdmin: MODERATION.gate.senderAdmin,
        muted: MODERATION.success.muted,
        unmuted: MODERATION.success.unmuted,
        error: MODERATION.fail.action('mute')
    };
    const legacy = legacyMap[kind] || legacyMap.error;
    if (!formatterEnabled()) return legacy;
    if (kind === 'botAdmin' || kind === 'senderAdmin') return mayaFormatter.warn(legacy);
    if (kind === 'error') return mayaFormatter.error(stripLeadingEmoji(legacy));
    return mayaFormatter.success(stripLeadingEmoji(legacy));
}

async function muteCommand(sock, chatId, senderId, message, durationInMinutes) {
    

    const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);
    if (!isBotAdmin) {
        await sock.sendMessage(chatId, { text: buildMuteText('botAdmin') }, { quoted: message });
        return;
    }

    if (!isSenderAdmin) {
        await sock.sendMessage(chatId, { text: buildMuteText('senderAdmin') }, { quoted: message });
        return;
    }

    try {
        // Mute the group
        await sock.groupSettingUpdate(chatId, 'announcement');
        
        if (durationInMinutes !== undefined && durationInMinutes > 0) {
            const durationInMilliseconds = durationInMinutes * 60 * 1000;
            await sock.sendMessage(chatId, { text: buildMuteText('mutedFor', durationInMinutes) }, { quoted: message });
            
            // Set timeout to unmute after duration
            setTimeout(async () => {
                try {
                    await sock.groupSettingUpdate(chatId, 'not_announcement');
                    await sock.sendMessage(chatId, { text: buildMuteText('unmuted') });
                } catch (unmuteError) {
                    console.error('Error unmuting group:', unmuteError);
                }
            }, durationInMilliseconds);
        } else {
            await sock.sendMessage(chatId, { text: buildMuteText('muted') }, { quoted: message });
        }
    } catch (error) {
        console.error('Error muting/unmuting the group:', error);
        await sock.sendMessage(chatId, { text: buildMuteText('error') }, { quoted: message });
    }
}

muteCommand.formatterEnabled = formatterEnabled;
muteCommand.buildMuteText = buildMuteText;
module.exports = muteCommand;
