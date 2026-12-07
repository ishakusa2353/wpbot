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
// U3-4 — কিক-গেট/ফলাফল টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: সাফল্য/ব্যর্থতায়
// '✅ '/'❌ ' প্রিফিক্স ক্যাটালগেই থাকে), ON-এ fmt.warn/info/
// success/error ফ্রেম — ক্যাটালগের leading-আইকন strip করে একক
// ফ্রেম (double-আইকন নয়)। selfKick আগেই 🤖-ফ্রেমে বাংলা —
// ON == OFF (ফ্রেম বদলানো হয় না)।
const KICK_TEXTS = {
    botAdmin: MODERATION.gate.botAdmin,
    senderAdmin: MODERATION.gate.senderAdmin,
    noTarget: MODERATION.usage.noTarget('kick'),
    selfKick: MODERATION.gate.selfKick,
    failed: MODERATION.fail.action('kick')
};
function buildKickText(kind, arg) {
    if (kind === 'kicked') {
        const names = Array.isArray(arg) ? arg : [];
        const legacy = MODERATION.success.kicked(names);
        if (!formatterEnabled()) return legacy;
        return mayaFormatter.success(stripLeadingEmoji(legacy));
    }
    const legacy = KICK_TEXTS[kind] || KICK_TEXTS.failed;
    if (!formatterEnabled() || kind === 'selfKick') return legacy;
    if (kind === 'failed') return mayaFormatter.error(stripLeadingEmoji(legacy));
    if (kind === 'noTarget') return mayaFormatter.info(legacy);
    return mayaFormatter.warn(legacy);
}

async function kickCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, senderId, mentionedJids, message) ছিল — রাউটার
    // message-কে senderId-এ আর args-কে mentionedJids-এ বসাত, message
    // undefined হয়ে message.key পড়তে গিয়ে crash করত। senderId ও
    // mentionedJids এখন message অবজেক্ট থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const mentionedJids = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
    const isOwner = !!message?.key?.fromMe;
    if (!isOwner) {
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: buildKickText('botAdmin') }, { quoted: message });
            return;
        }

        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: buildKickText('senderAdmin') }, { quoted: message });
            return;
        }
    }

    let usersToKick = [];
    
    if (mentionedJids && mentionedJids.length > 0) {
        usersToKick = mentionedJids;
    }
    else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        usersToKick = [message.message.extendedTextMessage.contextInfo.participant];
    }
    
    if (usersToKick.length === 0) {
        await sock.sendMessage(chatId, { 
            text: buildKickText('noTarget')
        }, { quoted: message });
        return;
    }

    const botId = sock.user?.id || '';
    const botLid = sock.user?.lid || '';
    const botPhoneNumber = botId.includes(':') ? botId.split(':')[0] : (botId.includes('@') ? botId.split('@')[0] : botId);
    const botIdFormatted = botPhoneNumber + '@s.whatsapp.net';
    
    // Extract numeric part from bot LID (remove session identifier like :4)
    const botLidNumeric = botLid.includes(':') ? botLid.split(':')[0] : (botLid.includes('@') ? botLid.split('@')[0] : botLid);
    const botLidWithoutSuffix = botLid.includes('@') ? botLid.split('@')[0] : botLid;

    const metadata = await sock.groupMetadata(chatId);
    const participants = metadata.participants || [];

    const isTryingToKickBot = usersToKick.some(userId => {
        const userPhoneNumber = userId.includes(':') ? userId.split(':')[0] : (userId.includes('@') ? userId.split('@')[0] : userId);
        const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';
        
        // Direct match checks
        const directMatch = (
            userId === botId ||
            userId === botLid ||
            userId === botIdFormatted ||
            userPhoneNumber === botPhoneNumber ||
            (userLidNumeric && botLidNumeric && userLidNumeric === botLidNumeric)
        );
        
        if (directMatch) {
            return true;
        }
        
        // Check against participants
        const participantMatch = participants.some(p => {
            const pPhoneNumber = p.phoneNumber ? p.phoneNumber.split('@')[0] : '';
            const pId = p.id ? p.id.split('@')[0] : '';
            const pLid = p.lid ? p.lid.split('@')[0] : '';
            const pFullId = p.id || '';
            const pFullLid = p.lid || '';
            
            // Extract numeric part from participant LID
            const pLidNumeric = pLid.includes(':') ? pLid.split(':')[0] : pLid;
            
            // Check if this participant is the bot
            const isThisParticipantBot = (
                pFullId === botId ||
                pFullLid === botLid ||
                pLidNumeric === botLidNumeric ||
                pPhoneNumber === botPhoneNumber ||
                pId === botPhoneNumber ||
                p.phoneNumber === botIdFormatted ||
                (botLid && pLid && botLidWithoutSuffix === pLid)
            );
            
            if (isThisParticipantBot) {
                // Check if the userId matches this bot participant
                return (
                    userId === pFullId ||
                    userId === pFullLid ||
                    userPhoneNumber === pPhoneNumber ||
                    userPhoneNumber === pId ||
                    userId === p.phoneNumber ||
                    (pLid && userLidNumeric && userLidNumeric === pLidNumeric) ||
                    (userLidNumeric && pLidNumeric && userLidNumeric === pLidNumeric)
                );
            }
            return false;
        });
        
        return participantMatch;
    });

    if (isTryingToKickBot) {
        await sock.sendMessage(chatId, { 
            text: buildKickText('selfKick')
        }, { quoted: message });
        return;
    }

    try {
        await sock.groupParticipantsUpdate(chatId, usersToKick, "remove");
        
        const usernames = await Promise.all(usersToKick.map(async jid => {
            return `@${jid.split('@')[0]}`;
        }));
        
        await sock.sendMessage(chatId, { 
            text: buildKickText('kicked', usernames),
            mentions: usersToKick
        });
    } catch (error) {
        console.error('Error in kick command:', error);
        await sock.sendMessage(chatId, { 
            text: buildKickText('failed')
        });
    }
}

kickCommand.formatterEnabled = formatterEnabled;
kickCommand.buildKickText = buildKickText;
module.exports = kickCommand;
