
const isOwnerOrSudo = require('../lib/isOwner');
// U3-5 (F-02/M-01) — ওনার-গেট MODERATION.gate.owner পুনঃব্যবহার,
// টগল-বাক্য কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js থেকে।
const { getModerationMessage, getCatalogMessage } = require('../lib/messageConfig');
// HF1-A (Step 1 §1.1) — Settings SSOT: the `autostatus` enabled flag
// lives in the per-tenant toggle store (tenant 'root' — the .mode
// pattern) now; the old data/autoStatus.json is never written for it
// again (legacy read-through carries a pre-existing value over).
// HF1-B — `reactOn` moved to the 11th store key (autostatusReact) +
// panel row 11; the legacy file is fully read-only now (the store
// reads its `reactOn` through until the first store write).
const toggleStore = require('../lib/mayaToggleStore');

async function autoStatusCommand(sock, chatId, msg, args) {
    try {
        const senderId = msg.key.participant || msg.key.remoteJid;
        const isOwner = await isOwnerOrSudo(senderId, sock, chatId);

        if (!msg.key.fromMe && !isOwner) {
            await sock.sendMessage(chatId, {
                text: getModerationMessage('gate.owner')
            });
            return;
        }

        // HF1-A — args-shape fix: the router passes `args` as a STRING
        // (normalizeIncomingCommand, main.js:2781-2797), but this handler
        // indexed it like an array (args[0] = first CHARACTER). That made
        // `.autostatus on` / `.autostatus react on` print the usage text
        // instead of toggling (verified live in the work tree). Split the
        // string into words first; bare (no words) = status card.
        const argWords = String(args || '').trim().split(/\s+/).filter(Boolean);

        // HF1-B — current values: both from the store now.
        const config = {
            enabled: toggleStore.resolveToggleSync('root', 'autostatus').value === true,
            reactOn: toggleStore.resolveToggleSync('root', 'autostatusReact').value === true
        };

        // If no arguments, show current status
        if (argWords.length === 0) {
            const status = config.enabled ? 'চালু' : 'বন্ধ';
            const reactStatus = config.reactOn ? 'চালু' : 'বন্ধ';

            await sock.sendMessage(chatId, {
                text:
                    `🔄 *${getCatalogMessage('TOGGLE', 'autostatus.settingsTitle')}*\n\n` +
                    `📱 *${getCatalogMessage('TOGGLE', 'autostatus.viewLabel')}:* ${status}\n` +
                    `💫 *${getCatalogMessage('TOGGLE', 'autostatus.reactLabel')}:* ${reactStatus}\n\n` +
                    getCatalogMessage('TOGGLE', 'autostatus.usage')
            });
            return;
        }

        // Handle on/off commands
        const command = String(argWords[0]).toLowerCase();

        if (command === 'on') {
            await toggleStore.setToggle('root', 'autostatus', true);

            await sock.sendMessage(chatId, {
                text: getCatalogMessage('TOGGLE', 'autostatus.viewEnabled')
            });

        } else if (command === 'off') {
            await toggleStore.setToggle('root', 'autostatus', false);

            await sock.sendMessage(chatId, {
                text: getCatalogMessage('TOGGLE', 'autostatus.viewDisabled')
            });

        } else if (command === 'react') {
            // Handle react subcommand
            if (!argWords[1]) {
                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autostatus.reactUsage')
                });
                return;
            }

            const reactCommand = String(argWords[1]).toLowerCase();

            if (reactCommand === 'on') {
                await toggleStore.setToggle('root', 'autostatusReact', true);

                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autostatus.reactEnabled')
                });

            } else if (reactCommand === 'off') {
                await toggleStore.setToggle('root', 'autostatusReact', false);

                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autostatus.reactDisabled')
                });

            } else {
                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('TOGGLE', 'autostatus.invalidReact')
                });
            }

        } else {
            await sock.sendMessage(chatId, {
                text: getCatalogMessage('TOGGLE', 'autostatus.usage')
            });
        }

    } catch (error) {
        console.error('Error in autostatus command:', error);

        await sock.sendMessage(chatId, {
            text: '❌ অটো স্ট্যাটাস চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।'
        });
    }
}

// Function to check if auto status is enabled (HF1-A: store-backed, sync).
function isAutoStatusEnabled() {
    try {
        return toggleStore.resolveToggleSync('root', 'autostatus').value === true;
    } catch (error) {
        console.error('Error checking auto status config:', error);
        return false;
    }
}

// Function to check if status reactions are enabled (HF1-B: store-backed, sync).
function isStatusReactionEnabled() {
    try {
        return toggleStore.resolveToggleSync('root', 'autostatusReact').value === true;
    } catch (error) {
        console.error('Error checking status reaction config:', error);
        return false;
    }
}

// Function to react to status
async function reactToStatus(sock, statusKey) {
    try {
        if (!isStatusReactionEnabled()) {
            return;
        }

        await sock.relayMessage(
            'status@broadcast',
            {
                reactionMessage: {
                    key: {
                        remoteJid: 'status@broadcast',
                        id: statusKey.id,
                        participant: statusKey.participant || statusKey.remoteJid,
                        fromMe: false
                    },
                    text: '💚'
                }
            },
            {
                messageId: statusKey.id,
                statusJidList: [
                    statusKey.remoteJid,
                    statusKey.participant || statusKey.remoteJid
                ]
            }
        );

    } catch (error) {
        console.error('❌ Error reacting to status:', error.message);
    }
}

// Function to handle status updates
async function handleStatusUpdate(sock, status, opts = {}) {
    try {
        if (!isAutoStatusEnabled()) {
            return;
        }

        // HF2 (§1.2) — `.cb off` universal lock: a contact whose DM is
        // disabled gets no auto-view/react on their status either. The
        // predicate comes from main.js (isChatbotReplyAllowed); without
        // it the old behaviour is unchanged (backward compatible).
        const authorJid = status?.messages?.[0]?.key?.participant || status?.key?.participant || '';
        if (authorJid && typeof opts?.canInteract === 'function' && !(await opts.canInteract(authorJid))) {
            return;
        }

        // Add delay to prevent rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        // Handle status from messages.upsert
        if (status.messages && status.messages.length > 0) {
            const msg = status.messages[0];

            if (msg.key && msg.key.remoteJid === 'status@broadcast') {
                try {
                    await sock.readMessages([msg.key]);

                    // React to status if enabled
                    await reactToStatus(sock, msg.key);

                } catch (err) {
                    if (err.message?.includes('rate-overlimit')) {
                        console.log('⚠️ Rate limit hit, waiting before retrying...');

                        await new Promise(resolve => setTimeout(resolve, 2000));
                        await sock.readMessages([msg.key]);
                    } else {
                        throw err;
                    }
                }

                return;
            }
        }

        // Handle direct status updates
        if (status.key && status.key.remoteJid === 'status@broadcast') {
            try {
                await sock.readMessages([status.key]);

                // React to status if enabled
                await reactToStatus(sock, status.key);

            } catch (err) {
                if (err.message?.includes('rate-overlimit')) {
                    console.log('⚠️ Rate limit hit, waiting before retrying...');

                    await new Promise(resolve => setTimeout(resolve, 2000));
                    await sock.readMessages([status.key]);
                } else {
                    throw err;
                }
            }

            return;
        }

        // Handle status in reactions
        if (
            status.reaction &&
            status.reaction.key?.remoteJid === 'status@broadcast'
        ) {
            try {
                await sock.readMessages([status.reaction.key]);

                // React to status if enabled
                await reactToStatus(sock, status.reaction.key);

            } catch (err) {
                if (err.message?.includes('rate-overlimit')) {
                    console.log('⚠️ Rate limit hit, waiting before retrying...');

                    await new Promise(resolve => setTimeout(resolve, 2000));
                    await sock.readMessages([status.reaction.key]);
                } else {
                    throw err;
                }
            }

            return;
        }

    } catch (error) {
        console.error('❌ Error in auto status view:', error.message);
    }
}

module.exports = {
    autoStatusCommand,
    handleStatusUpdate
};
