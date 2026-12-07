const { isAdmin } = require('../lib/isAdmin');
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
// U3-4 — প্রমোশন-টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: কার্ড — fmt.header() + raw-সারি (kvRow/card() নয় —
// mention/Date ভাঙত, F5b-শিক্ষা); শব্দ ক্যাটালগের বাংলা।
// U3-6/M-04: ব্যর্থতা-বাক্যে '❌ ' প্রিফিক্স ক্যাটালগেই থাকে (OFF-এ
// যায়), ON-এ strip করে fmt.error()-এর একক ফ্রেম (double-আইকন নয়)।
function buildPromoteText(kind) {
    const legacy = kind === 'noTarget'
        ? MODERATION.usage.noTarget('promote')
        : MODERATION.fail.action('promote');
    if (!formatterEnabled()) return legacy;
    return kind === 'noTarget' ? mayaFormatter.info(legacy) : mayaFormatter.error(stripLeadingEmoji(legacy));
}
function buildPromotionMessage(opts) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const usernames = Array.isArray(o.usernames) ? o.usernames : [];
    const promotedBy = o.promotedBy == null ? 'System' : String(o.promotedBy);
    const date = o.date == null ? '' : String(o.date);
    const count = typeof o.count === 'number' ? o.count : usernames.length;
    const label = MODERATION.card.promoteUser;
    const bullets = usernames.map((name) => `• ${name}`).join('\n');
    if (!formatterEnabled()) {
        return '*' + MODERATION.card.promoteTitle + '*\n\n' +
            `👥 *${label}:*\n` +
            `${bullets}\n\n` +
            `👑 *${MODERATION.card.promoteBy}:* ${promotedBy}\n\n` +
            `📅 *${MODERATION.card.date}:* ${date}`;
    }
    return [
        mayaFormatter.header(MODERATION.card.promoteTitle),
        '',
        '👥 ' + mayaFormatter.bold(label + ':'),
        bullets,
        '',
        '👑 ' + mayaFormatter.bold(MODERATION.card.promoteBy + ':') + ' ' + promotedBy,
        '',
        '📅 ' + mayaFormatter.bold(MODERATION.card.date + ':') + ' ' + date
    ].join('\n');
}

// Function to handle manual promotions via command
async function promoteCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, mentionedJids, message) ছিল — রাউটার
    // message অবজেক্টকে mentionedJids-এ আর args স্ট্রিংকে message-এ
    // বসাত, ফলে mention কখনো মিলত না (সবসময় noTarget)। mentionedJids
    // এখন message-এর contextInfo থেকে নেওয়া হয়।
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const mentionedJids = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
    let userToPromote = [];
    
    // Check for mentioned users
    if (mentionedJids && mentionedJids.length > 0) {
        userToPromote = mentionedJids;
    }
    // Check for replied message
    else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        userToPromote = [message.message.extendedTextMessage.contextInfo.participant];
    }
    
    // If no user found through either method
    if (userToPromote.length === 0) {
        await sock.sendMessage(chatId, { 
            text: buildPromoteText('noTarget')
        });
        return;
    }

    try {
        await sock.groupParticipantsUpdate(chatId, userToPromote, "promote");
        
        // Get usernames for each promoted user
        const usernames = await Promise.all(userToPromote.map(async jid => {
            
            return `@${jid.split('@')[0]}`;
        }));

        // Get promoter's name (the bot user in this case)
        const promoterJid = sock.user.id;
        
        const promotionMessage = buildPromotionMessage({
            usernames: usernames,
            promotedBy: `@${promoterJid.split('@')[0]}`,
            date: new Date().toLocaleString(),
            count: userToPromote.length
        });
        await sock.sendMessage(chatId, { 
            text: promotionMessage,
            mentions: [...userToPromote, promoterJid]
        });
    } catch (error) {
        console.error('Error in promote command:', error);
        await sock.sendMessage(chatId, { text: buildPromoteText('failed') });
    }
}

// Function to handle automatic promotion detection
async function handlePromotionEvent(sock, groupId, participants, author) {
    try {
        // Safety check for participants
        if (!Array.isArray(participants) || participants.length === 0) {
            return;
        }

        // Get usernames for promoted participants
        const promotedUsernames = await Promise.all(participants.map(async jid => {
            // Handle case where jid might be an object or not a string
            const jidString = typeof jid === 'string' ? jid : (jid.id || jid.toString());
            return `@${jidString.split('@')[0]} `;
        }));

        let promotedBy;
        let mentionList = participants.map(jid => {
            // Ensure all mentions are proper JID strings
            return typeof jid === 'string' ? jid : (jid.id || jid.toString());
        });

        if (author && author.length > 0) {
            // Ensure author has the correct format
            const authorJid = typeof author === 'string' ? author : (author.id || author.toString());
            promotedBy = `@${authorJid.split('@')[0]}`;
            mentionList.push(authorJid);
        } else {
            promotedBy = 'System';
        }

        const promotionMessage = buildPromotionMessage({
            usernames: promotedUsernames,
            promotedBy: promotedBy,
            date: new Date().toLocaleString(),
            count: participants.length
        });
        
        await sock.sendMessage(groupId, {
            text: promotionMessage,
            mentions: mentionList
        });
    } catch (error) {
        console.error('Error handling promotion event:', error);
    }
}

module.exports = { promoteCommand, handlePromotionEvent, formatterEnabled, buildPromoteText, buildPromotionMessage };
