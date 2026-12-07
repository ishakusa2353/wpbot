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
// U3-4 — ডিমোশন-টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: ব্যর্থতায় '❌ '
// প্রিফিক্স ক্যাটালগেই থাকে — U3-4-আগের UX ফিরে আসে); ON:
// গেট/ব্যর্থতা — fmt.error()/fmt.warn() (ক্যাটালগের leading-আইকন
// strip করে একক ফ্রেম — double-আইকন নয়)।
const DEMOTE_TEXTS = {
    notGroup: MODERATION.gate.groupOnly,
    botAdmin: MODERATION.gate.botAdmin,
    senderAdmin: MODERATION.gate.senderAdmin,
    adminCheckFailed: MODERATION.gate.adminCheckFailed,
    noTarget: MODERATION.usage.noTarget('demote'),
    rateLimit: MODERATION.fail.rateLimit,
    failed: MODERATION.fail.demoteAdmin
};
function buildDemoteText(kind) {
    const legacy = DEMOTE_TEXTS[kind] || DEMOTE_TEXTS.failed;
    if (!formatterEnabled()) return legacy;
    if (kind === 'notGroup') return mayaFormatter.warn(legacy);
    return mayaFormatter.error(stripLeadingEmoji(legacy));
}
function buildDemotionMessage(opts) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const usernames = Array.isArray(o.usernames) ? o.usernames : [];
    const demotedBy = o.demotedBy == null ? 'System' : String(o.demotedBy);
    const date = o.date == null ? '' : String(o.date);
    const count = typeof o.count === 'number' ? o.count : usernames.length;
    const label = MODERATION.card.demoteUser;
    const bullets = usernames.map((name) => `• ${name}`).join('\n');
    if (!formatterEnabled()) {
        return '*' + MODERATION.card.demoteTitle + '*\n\n' +
            `👤 *${label}:*\n` +
            `${bullets}\n\n` +
            `👑 *${MODERATION.card.demoteBy}:* ${demotedBy}\n\n` +
            `📅 *${MODERATION.card.date}:* ${date}`;
    }
    return [
        mayaFormatter.header(MODERATION.card.demoteTitle),
        '',
        '👤 ' + mayaFormatter.bold(label + ':'),
        bullets,
        '',
        '👑 ' + mayaFormatter.bold(MODERATION.card.demoteBy + ':') + ' ' + demotedBy,
        '',
        '📅 ' + mayaFormatter.bold(MODERATION.card.date + ':') + ' ' + date
    ].join('\n');
}

async function demoteCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, mentionedJids, message) ছিল — রাউটার
    // message অবজেক্টকে mentionedJids-এ আর args স্ট্রিংকে message-এ
    // বসাত, ফলে message.key পড়তে গিয়ে crash করত। mentionedJids ও
    // senderId এখন message অবজেক্ট থেকে নেওয়া হয়।
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const mentionedJids = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        // First check if it's a group
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, { 
                text: buildDemoteText('notGroup')
            });
            return;
        }

        // Check admin status first, before any other operations
        try {
            const adminStatus = await isAdmin(sock, chatId, senderId);
            
            if (!adminStatus.isBotAdmin) {
                await sock.sendMessage(chatId, { 
                    text: buildDemoteText('botAdmin')
                });
                return;
            }

            if (!adminStatus.isSenderAdmin) {
                await sock.sendMessage(chatId, { 
                    text: buildDemoteText('senderAdmin')
                });
                return;
            }
        } catch (adminError) {
            console.error('Error checking admin status:', adminError);
            await sock.sendMessage(chatId, { 
                text: buildDemoteText('adminCheckFailed')
            });
            return;
        }

        let userToDemote = [];
        
        // Check for mentioned users
        if (mentionedJids && mentionedJids.length > 0) {
            userToDemote = mentionedJids;
        }
        // Check for replied message
        else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
            userToDemote = [message.message.extendedTextMessage.contextInfo.participant];
        }
        
        // If no user found through either method
        if (userToDemote.length === 0) {
            await sock.sendMessage(chatId, { 
                text: buildDemoteText('noTarget')
            });
            return;
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        await sock.groupParticipantsUpdate(chatId, userToDemote, "demote");
        
        // Get usernames for each demoted user
        const usernames = await Promise.all(userToDemote.map(async jid => {
            return `@${jid.split('@')[0]}`;
        }));

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        const demotionMessage = buildDemotionMessage({
            usernames: usernames,
            demotedBy: `@${senderId.split('@')[0]}`,
            date: new Date().toLocaleString(),
            count: userToDemote.length
        });
        
        await sock.sendMessage(chatId, { 
            text: demotionMessage,
            mentions: [...userToDemote, senderId]
        });
    } catch (error) {
        console.error('Error in demote command:', error);
        if (error.data === 429) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            try {
                await sock.sendMessage(chatId, { 
                    text: buildDemoteText('rateLimit')
                });
            } catch (retryError) {
                console.error('Error sending retry message:', retryError);
            }
        } else {
            try {
                await sock.sendMessage(chatId, { 
                    text: buildDemoteText('failed')
                });
            } catch (sendError) {
                console.error('Error sending error message:', sendError);
            }
        }
    }
}

// Function to handle automatic demotion detection
async function handleDemotionEvent(sock, groupId, participants, author) {
    try {
        // Safety check for participants
        if (!Array.isArray(participants) || participants.length === 0) {
            return;
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        // Get usernames for demoted participants
        const demotedUsernames = await Promise.all(participants.map(async jid => {
            // Handle case where jid might be an object or not a string
            const jidString = typeof jid === 'string' ? jid : (jid.id || jid.toString());
            return `@${jidString.split('@')[0]}`;
        }));

        let demotedBy;
        let mentionList = participants.map(jid => {
            // Ensure all mentions are proper JID strings
            return typeof jid === 'string' ? jid : (jid.id || jid.toString());
        });

        if (author && author.length > 0) {
            // Ensure author has the correct format
            const authorJid = typeof author === 'string' ? author : (author.id || author.toString());
            demotedBy = `@${authorJid.split('@')[0]}`;
            mentionList.push(authorJid);
        } else {
            demotedBy = 'System';
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        const demotionMessage = buildDemotionMessage({
            usernames: demotedUsernames,
            demotedBy: demotedBy,
            date: new Date().toLocaleString(),
            count: participants.length
        });
        
        await sock.sendMessage(groupId, {
            text: demotionMessage,
            mentions: mentionList
        });
    } catch (error) {
        console.error('Error handling demotion event:', error);
        if (error.data === 429) {
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
}

module.exports = { demoteCommand, handleDemotionEvent, formatterEnabled, buildDemoteText, buildDemotionMessage };
