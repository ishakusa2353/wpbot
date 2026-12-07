/**
 * Mahiru Bot - Autoread Command
 * Automatically read all messages
 */

const isOwnerOrSudo = require('../lib/isOwner');
// U3-5 (F-02/M-01) — ওনার-গেট MODERATION.gate.owner পুনঃব্যবহার,
// টগল-বাক্য কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js থেকে।
const { getModerationMessage, getCatalogMessage } = require('../lib/messageConfig');
// HF1-A (Step 1 §1.1) — Settings SSOT: the per-tenant toggle store
// (lib/mayaToggleStore.js, tenant 'root' — the .mode pattern) is the
// only writer/reader now. The old data/autoread.json is never written
// again; the store reads it through (legacy read-through) only until
// the first store write, so a pre-existing value carries over.
const toggleStore = require('../lib/mayaToggleStore');

// Toggle autoread feature
async function autoreadCommand(sock, chatId, message) {
    try {
        const senderId = message.key.participant || message.key.remoteJid;
        const isOwner = await isOwnerOrSudo(senderId, sock, chatId);

        if (!message.key.fromMe && !isOwner) {
            await sock.sendMessage(chatId, {
                text: getModerationMessage('gate.owner')
            });
            return;
        }

        // Get command arguments
        const args =
            message.message?.conversation?.trim().split(' ').slice(1) ||
            message.message?.extendedTextMessage?.text?.trim().split(' ').slice(1) ||
            [];

        // HF1-A — resolve the current value from the store, then write
        // the new value back through the store (atomic + cache-invalidated).
        const current = toggleStore.resolveToggleSync('root', 'autoread').value;
        let next;

        // Toggle based on argument or current state
        if (args.length > 0) {
            const action = args[0].toLowerCase();

            if (action === 'on' || action === 'enable') {
                next = true;
            } else if (action === 'off' || action === 'disable') {
                next = false;
            } else {
                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autoread.usage')
                });
                return;
            }
        } else {
            next = !current;
        }

        await toggleStore.setToggle('root', 'autoread', next);

        // Send confirmation message
        await sock.sendMessage(chatId, {
            text: getCatalogMessage('TOGGLE', 'autoread.changed', next)
        });

    } catch (error) {
        console.error('Error in autoread command:', error);

        await sock.sendMessage(chatId, {
            text: getCatalogMessage('TOGGLE', 'autoread.fail')
        });
    }
}

// Function to check if autoread is enabled (HF1-A: store-backed, sync).
function isAutoreadEnabled() {
    try {
        return toggleStore.resolveToggleSync('root', 'autoread').value === true;
    } catch (error) {
        console.error('Error checking autoread status:', error);
        return false;
    }
}

// Function to check if bot is mentioned in a message
function isBotMentionedInMessage(message, botNumber) {
    if (!message.message) return false;

    const messageTypes = [
        'extendedTextMessage',
        'imageMessage',
        'videoMessage',
        'stickerMessage',
        'documentMessage',
        'audioMessage',
        'contactMessage',
        'locationMessage'
    ];

    // Check for explicit mentions
    for (const type of messageTypes) {
        if (message.message[type]?.contextInfo?.mentionedJid) {
            const mentionedJid = message.message[type].contextInfo.mentionedJid;

            if (mentionedJid.some(jid => jid === botNumber)) {
                return true;
            }
        }
    }

    // Check for text mentions
    const textContent =
        message.message.conversation ||
        message.message.extendedTextMessage?.text ||
        message.message.imageMessage?.caption ||
        message.message.videoMessage?.caption ||
        '';

    if (textContent) {
        const botUsername = botNumber.split('@')[0];

        if (textContent.includes(`@${botUsername}`)) {
            return true;
        }

        const botNames = [
            global.botname?.toLowerCase(),
            'bot',
            'knight',
            'knight bot'
        ];

        const words = textContent.toLowerCase().split(/\s+/);

        if (botNames.some(name => name && words.includes(name))) {
            return true;
        }
    }

    return false;
}

// Function to handle autoread functionality
async function handleAutoread(sock, message) {
    if (isAutoreadEnabled()) {
        const botNumber = sock.user.id.split(':')[0] + '@s.whatsapp.net';

        const isBotMentioned = isBotMentionedInMessage(message, botNumber);

        if (isBotMentioned) {
            return false;
        } else {
            const key = {
                remoteJid: message.key.remoteJid,
                id: message.key.id,
                participant: message.key.participant
            };

            await sock.readMessages([key]);

            return true;
        }
    }

    return false;
}

module.exports = {
    autoreadCommand,
    isAutoreadEnabled,
    isBotMentionedInMessage,
    handleAutoread
};
