const { bots } = require('../lib/antilink');
const { setAntilink, getAntilink, removeAntilink } = require('../lib/index');
const isAdmin = require('../lib/isAdmin');
// U3-4 (F-02/M-01/M-07) — গেট + enforcement-বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে। টগল-বাক্য (on/off/set/get/config) এই
// ধাপে ছোঁয়া হয়নি — সেগুলো টগল-পরিবারের কমিটে ক্যাটালগে যাবে।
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
// U3-4 — antilink গেট/enforcement-টেক্সট ক্যাটালগ থেকে
// (lib/messageConfig.js); টগল-বাক্য ('*_..._*', usage-codeBlock)
// অপরিবর্তিত — টগল-পরিবারের কমিটে ক্যাটালগে যাবে। F7-ফ্রেম বহাল:
// লিংক-সতর্কতা OFF-এ plain ক্যাটালগ-বাক্য, ON-এ fmt.warn (⚠️)।
const ANTILINK_USAGE_INNER = 'ANTILINK SETUP\n\n.antilink on\n.antilink set delete | kick | warn\n.antilink off\n';
// '*_X_*' — OFF-এ আক্ষরিক legacy, ON-এ formatter দিয়ে একই আকার।
function _antilinkBi(s) {
    if (!formatterEnabled()) return '*_' + s + '_*';
    return mayaFormatter.bold(mayaFormatter.italic(s));
}
function buildAntilinkText(kind, arg) {
    switch (kind) {
        case 'adminOnly': return MODERATION.gate.senderAdmin;
        case 'usage':
            if (!formatterEnabled()) return '```' + ANTILINK_USAGE_INNER + '\n```';
            return mayaFormatter.codeBlock(ANTILINK_USAGE_INNER);
        case 'alreadyOn': return _antilinkBi('Antilink is already on');
        case 'turnedOn': return _antilinkBi('Antilink has been turned ON');
        case 'turnOnFailed': return _antilinkBi('Failed to turn on Antilink');
        case 'turnedOff': return _antilinkBi('Antilink has been turned OFF');
        case 'setMissing': return _antilinkBi('Please specify an action: .antilink set delete | kick | warn');
        case 'invalidAction': return _antilinkBi('Invalid action. Choose delete, kick, or warn.');
        case 'actionSet': return _antilinkBi('Antilink action set to ' + String(arg == null ? '' : arg));
        case 'setFailed': return _antilinkBi('Failed to set Antilink action');
        case 'config': {
            const o = (arg && typeof arg === 'object') ? arg : {};
            return _antilinkBi('Antilink Configuration:') +
                '\nStatus: ' + (o.on ? 'ON' : 'OFF') +
                '\nAction: ' + (o.action || 'Not set');
        }
        case 'useUsage': return _antilinkBi('Use .antilink for usage.');
        default: return _antilinkBi('Error processing antilink command');
    }
}
function buildAntilinkWarning(senderId) {
    const legacy = MODERATION.enforce.linkWarning(senderId);
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.warn(legacy);
}

async function handleAntilinkCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, userMessage, senderId, isSenderAdmin, message)
    // ছিল — রাউটার message অবজেক্টকে userMessage-এ, args স্ট্রিংকে
    // senderId-এ বসাত, isSenderAdmin undefined হয়ে সবসময় adminOnly
    // ফিরত। senderId message থেকে, isSenderAdmin isAdmin() দিয়ে আর
    // action args স্ট্রিং থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        const { isSenderAdmin } = await isAdmin(sock, chatId, senderId);
        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: buildAntilinkText('adminOnly') }, { quoted: message });
            return;
        }

        const argParts = String(args || '').toLowerCase().trim().split(' ').filter(Boolean);
        const action = argParts[0] || '';

        if (!action) {
            const usage = buildAntilinkText('usage');
            await sock.sendMessage(chatId, { text: usage }, { quoted: message });
            return;
        }

        switch (action) {
            case 'on':
                const existingConfig = await getAntilink(chatId, 'on');
                if (existingConfig?.enabled) {
                    await sock.sendMessage(chatId, { text: buildAntilinkText('alreadyOn') }, { quoted: message });
                    return;
                }
                const result = await setAntilink(chatId, 'on', 'delete');
                await sock.sendMessage(chatId, { 
                    text: buildAntilinkText(result ? 'turnedOn' : 'turnOnFailed') 
                },{ quoted: message });
                break;

            case 'off':
                await removeAntilink(chatId, 'on');
                await sock.sendMessage(chatId, { text: buildAntilinkText('turnedOff') }, { quoted: message });
                break;

            case 'set':
                if (argParts.length < 2) {
                    await sock.sendMessage(chatId, { 
                        text: buildAntilinkText('setMissing') 
                    }, { quoted: message });
                    return;
                }
                const setAction = argParts[1];
                if (!['delete', 'kick', 'warn'].includes(setAction)) {
                    await sock.sendMessage(chatId, { 
                        text: buildAntilinkText('invalidAction') 
                    }, { quoted: message });
                    return;
                }
                const setResult = await setAntilink(chatId, 'on', setAction);
                await sock.sendMessage(chatId, { 
                    text: buildAntilinkText(setResult ? 'actionSet' : 'setFailed', setAction) 
                }, { quoted: message });
                break;

            case 'get':
                const status = await getAntilink(chatId, 'on');
                const actionConfig = await getAntilink(chatId, 'on');
                await sock.sendMessage(chatId, { 
                    text: buildAntilinkText('config', { on: !!status, action: actionConfig ? actionConfig.action : 'Not set' }) 
                }, { quoted: message });
                break;

            default:
                await sock.sendMessage(chatId, { text: buildAntilinkText('useUsage') });
        }
    } catch (error) {
        console.error('Error in antilink command:', error);
        await sock.sendMessage(chatId, { text: buildAntilinkText('error') });
    }
}

async function handleLinkDetection(sock, chatId, message, userMessage, senderId) {
    const antilinkSetting = getAntilinkSetting(chatId);
    if (antilinkSetting === 'off') return;

    console.log(`Antilink Setting for ${chatId}: ${antilinkSetting}`);
    console.log(`Checking message for links: ${userMessage}`);
    
    // Log the full message object to diagnose message structure
    console.log("Full message object: ", JSON.stringify(message, null, 2));

    let shouldDelete = false;

    const linkPatterns = {
        whatsappGroup: /chat\.whatsapp\.com\/[A-Za-z0-9]{20,}/i,
        whatsappChannel: /wa\.me\/channel\/[A-Za-z0-9]{20,}/i,
        telegram: /t\.me\/[A-Za-z0-9_]+/i,
        // Matches:
        // - Full URLs with protocol (http/https)
        // - URLs starting with www.
        // - Bare domains anywhere in the string, even when attached to text
        //   e.g., "helloinstagram.comworld" or "testhttps://x.com"
        allLinks: /https?:\/\/\S+|www\.\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?/i,
    };

    // Detect WhatsApp Group links
    if (antilinkSetting === 'whatsappGroup') {
        console.log('WhatsApp group link protection is enabled.');
        if (linkPatterns.whatsappGroup.test(userMessage)) {
            console.log('Detected a WhatsApp group link!');
            shouldDelete = true;
        }
    } else if (antilinkSetting === 'whatsappChannel' && linkPatterns.whatsappChannel.test(userMessage)) {
        shouldDelete = true;
    } else if (antilinkSetting === 'telegram' && linkPatterns.telegram.test(userMessage)) {
        shouldDelete = true;
    } else if (antilinkSetting === 'allLinks' && linkPatterns.allLinks.test(userMessage)) {
        shouldDelete = true;
    }

    if (shouldDelete) {
        const quotedMessageId = message.key.id; // Get the message ID to delete
        const quotedParticipant = message.key.participant || senderId; // Get the participant ID

        console.log(`Attempting to delete message with id: ${quotedMessageId} from participant: ${quotedParticipant}`);

        try {
            await sock.sendMessage(chatId, {
                delete: { remoteJid: chatId, fromMe: false, id: quotedMessageId, participant: quotedParticipant },
            });
            console.log(`Message with ID ${quotedMessageId} deleted successfully.`);
        } catch (error) {
            console.error('Failed to delete message:', error);
        }

        const mentionedJidList = [senderId];
        await sock.sendMessage(chatId, { text: buildAntilinkWarning(senderId), mentions: mentionedJidList });
    } else {
        console.log('No link detected or protection not enabled for this type of link.');
    }
}

module.exports = {
    handleAntilinkCommand,
    handleLinkDetection,
    formatterEnabled,
    buildAntilinkText,
    buildAntilinkWarning
};
