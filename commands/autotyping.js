
/**
 * Mahiru - A WhatsApp Bot
 * Autotyping Command - Shows typing status
 */

const isOwnerOrSudo = require('../lib/isOwner');
// U3-5 (F-02/M-01) — ওনার-গেট MODERATION.gate.owner পুনঃব্যবহার,
// টগল-বাক্য কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js থেকে।
const { getModerationMessage, getCatalogMessage } = require('../lib/messageConfig');
// HF1-A (Step 1 §1.1) — Settings SSOT: the per-tenant toggle store
// (lib/mayaToggleStore.js, tenant 'root' — the .mode pattern) is the
// only writer/reader now. The old data/autotyping.json is never written
// again; the store reads it through (legacy read-through) only until
// the first store write, so a pre-existing value carries over.
const toggleStore = require('../lib/mayaToggleStore');

// Toggle autotyping feature
async function autotypingCommand(sock, chatId, message) {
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
        const current = toggleStore.resolveToggleSync('root', 'autotyping').value;
        let next;

        // Toggle based on argument or toggle current state if no argument
        if (args.length > 0) {
            const action = args[0].toLowerCase();

            if (action === 'on' || action === 'enable') {
                next = true;
            } else if (action === 'off' || action === 'disable') {
                next = false;
            } else {
                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autotyping.usage')
                });
                return;
            }
        } else {
            // Toggle current state
            next = !current;
        }

        await toggleStore.setToggle('root', 'autotyping', next);

        // Send confirmation message
        await sock.sendMessage(chatId, {
            text: getCatalogMessage('TOGGLE', 'autotyping.changed', next)
        });

    } catch (error) {
        console.error('Error in autotyping command:', error);

        await sock.sendMessage(chatId, {
            text: getCatalogMessage('TOGGLE', 'autotyping.fail')
        });
    }
}

// Function to check if autotyping is enabled (HF1-A: store-backed, sync).
function isAutotypingEnabled() {
    try {
        return toggleStore.resolveToggleSync('root', 'autotyping').value === true;
    } catch (error) {
        console.error('Error checking autotyping status:', error);
        return false;
    }
}

// Function to handle autotyping for regular messages
async function handleAutotypingForMessage(sock, chatId, userMessage) {
    if (isAutotypingEnabled()) {
        try {
            // Subscribe to presence updates
            await sock.presenceSubscribe(chatId);

            // Send available status first
            await sock.sendPresenceUpdate('available', chatId);
            await new Promise(resolve => setTimeout(resolve, 500));

            // Send composing status
            await sock.sendPresenceUpdate('composing', chatId);

            // Simulate typing time based on message length
            const messageLength = String(userMessage || '').length;
            const typingDelay = Math.max(
                3000,
                Math.min(8000, messageLength * 150)
            );

            await new Promise(resolve => setTimeout(resolve, typingDelay));

            // Keep typing indicator active
            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1500));

            // Finally send paused status
            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending typing indicator:', error);
            return false;
        }
    }

    return false;
}

// Function to handle autotyping for commands - BEFORE command execution
async function handleAutotypingForCommand(sock, chatId) {
    if (isAutotypingEnabled()) {
        try {
            await sock.presenceSubscribe(chatId);

            await sock.sendPresenceUpdate('available', chatId);
            await new Promise(resolve => setTimeout(resolve, 500));

            await sock.sendPresenceUpdate('composing', chatId);

            // Keep typing indicator active for commands
            const commandTypingDelay = 3000;
            await new Promise(resolve => setTimeout(resolve, commandTypingDelay));

            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1500));

            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending command typing indicator:', error);
            return false;
        }
    }

    return false;
}

// Function to show typing status AFTER command execution
async function showTypingAfterCommand(sock, chatId) {
    if (isAutotypingEnabled()) {
        try {
            await sock.presenceSubscribe(chatId);

            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1000));

            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending post-command typing indicator:', error);
            return false;
        }
    }

    return false;
}

module.exports = {
    autotypingCommand,
    isAutotypingEnabled,
    handleAutotypingForMessage,
    handleAutotypingForCommand,
    showTypingAfterCommand
};
