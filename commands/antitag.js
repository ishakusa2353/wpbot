const { setAntitag, getAntitag, removeAntitag } = require('../lib/index');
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

// F7 — legacy-টেক্সটের leading emoji সরানো (formatter নিজে একক
// ফ্রেম-emoji বসায় — F6-প্যাটার্ন); শুধু শুরুর emoji কাটা হয়, শব্দ অপরিবর্তিত।
const LEADING_EMOJI_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}]|©|®|™|\u200D)+/u;
function stripLeadingEmoji(s) {
    return String(s == null ? '' : s).replace(LEADING_EMOJI_RE, '').trimStart();
}
// U3-4 — antitag গেট/enforcement-টেক্সট ক্যাটালগ থেকে
// (lib/messageConfig.js)। টগল-বাক্য ('*_..._*', usage-codeBlock)
// অপরিবর্তিত — টগল-পরিবারের কমিটে ক্যাটালগে যাবে। tagall-সতর্কতা:
// OFF-এ plain ক্যাটালগ-বাক্য, ON-এ fmt.warn() (⚠️); kick-নোটিশ
// আগেই 🚫-ফ্রেমে — ON == OFF (ফ্রেম বদলানো হয় না)।
const ANTITAG_USAGE_INNER = 'ANTITAG SETUP\n\n.antitag on\n.antitag set delete | kick\n.antitag off\n';
// '*_X_*' — OFF-এ আক্ষরিক legacy, ON-এ formatter দিয়ে একই আকার।
function _antitagBi(s) {
    if (!formatterEnabled()) return '*_' + s + '_*';
    return mayaFormatter.bold(mayaFormatter.italic(s));
}
function buildAntitagText(kind, arg) {
    switch (kind) {
        case 'adminOnly': return MODERATION.gate.senderAdmin;
        case 'usage':
            if (!formatterEnabled()) return '```' + ANTITAG_USAGE_INNER + '\n```';
            return mayaFormatter.codeBlock(ANTITAG_USAGE_INNER);
        case 'alreadyOn': return _antitagBi('Antitag is already on');
        case 'turnedOn': return _antitagBi('Antitag has been turned ON');
        case 'turnOnFailed': return _antitagBi('Failed to turn on Antitag');
        case 'turnedOff': return _antitagBi('Antitag has been turned OFF');
        case 'setMissing': return _antitagBi('Please specify an action: .antitag set delete | kick');
        case 'invalidAction': return _antitagBi('Invalid action. Choose delete or kick.');
        case 'actionSet': return _antitagBi('Antitag action set to ' + String(arg == null ? '' : arg));
        case 'setFailed': return _antitagBi('Failed to set Antitag action');
        case 'config': {
            const o = (arg && typeof arg === 'object') ? arg : {};
            return _antitagBi('Antitag Configuration:') +
                '\nStatus: ' + (o.on ? 'ON' : 'OFF') +
                '\nAction: ' + (o.action || 'Not set');
        }
        case 'useUsage': return _antitagBi('Use .antitag for usage.');
        case 'tagallDetected': {
            const legacy = MODERATION.enforce.tagallDetected;
            if (!formatterEnabled()) return legacy;
            return mayaFormatter.warn(stripLeadingEmoji(legacy));
        }
        case 'kickNotice': {
            const names = Array.isArray(arg) ? arg : [];
            return MODERATION.enforce.antitagKick(names);
        }
        default: return _antitagBi('Error processing antitag command');
    }
}

async function handleAntitagCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, userMessage, senderId, isSenderAdmin, message)
    // ছিল — antilink-এর মতোই সবসময় adminOnly ফিরত। senderId message
    // থেকে, isSenderAdmin isAdmin() দিয়ে আর action args থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    try {
        const { isSenderAdmin } = await isAdmin(sock, chatId, senderId);
        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: buildAntitagText('adminOnly') },{quoted :message});
            return;
        }

        const argParts = String(args || '').toLowerCase().trim().split(' ').filter(Boolean);
        const action = argParts[0] || '';

        if (!action) {
            const usage = buildAntitagText('usage');
            await sock.sendMessage(chatId, { text: usage },{quoted :message});
            return;
        }

        switch (action) {
            case 'on':
                const existingConfig = await getAntitag(chatId, 'on');
                if (existingConfig?.enabled) {
                    await sock.sendMessage(chatId, { text: buildAntitagText('alreadyOn') },{quoted :message});
                    return;
                }
                const result = await setAntitag(chatId, 'on', 'delete');
                await sock.sendMessage(chatId, { 
                    text: buildAntitagText(result ? 'turnedOn' : 'turnOnFailed') 
                },{quoted :message});
                break;

            case 'off':
                await removeAntitag(chatId, 'on');
                await sock.sendMessage(chatId, { text: buildAntitagText('turnedOff') },{quoted :message});
                break;

            case 'set':
                if (argParts.length < 2) {
                    await sock.sendMessage(chatId, { 
                        text: buildAntitagText('setMissing') 
                    },{quoted :message});
                    return;
                }
                const setAction = argParts[1];
                if (!['delete', 'kick'].includes(setAction)) {
                    await sock.sendMessage(chatId, { 
                        text: buildAntitagText('invalidAction') 
                    },{quoted :message});
                    return;
                }
                const setResult = await setAntitag(chatId, 'on', setAction);
                await sock.sendMessage(chatId, { 
                    text: buildAntitagText(setResult ? 'actionSet' : 'setFailed', setAction) 
                },{quoted :message});
                break;

            case 'get':
                const status = await getAntitag(chatId, 'on');
                const actionConfig = await getAntitag(chatId, 'on');
                await sock.sendMessage(chatId, { 
                    text: buildAntitagText('config', { on: !!status, action: actionConfig ? actionConfig.action : 'Not set' }) 
                },{quoted :message});
                break;

            default:
                await sock.sendMessage(chatId, { text: buildAntitagText('useUsage') },{quoted :message});
        }
    } catch (error) {
        console.error('Error in antitag command:', error);
        await sock.sendMessage(chatId, { text: buildAntitagText('error') },{quoted :message});
    }
}

async function handleTagDetection(sock, chatId, message, senderId) {
    try {
        const antitagSetting = await getAntitag(chatId, 'on');
        if (!antitagSetting || !antitagSetting.enabled) return;

        // Get mentioned JIDs from contextInfo (proper mentions)
        const mentionedJids = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        
        // Extract text from all possible message types
        const messageText = (
            message.message?.conversation ||
            message.message?.extendedTextMessage?.text ||
            message.message?.imageMessage?.caption ||
            message.message?.videoMessage?.caption ||
            ''
        );

        // Find all @mentions in text using improved regex
        // Matches: @123456789, @⁨+91 70239 51514⁩, @~.., @217875470114951, etc.
        const textMentions = messageText.match(/@[\d+\s\-()~.]+/g) || [];
        
        // Also match numeric-only mentions (like @217875470114951)
        const numericMentions = messageText.match(/@\d{10,}/g) || [];
        
        // Combine all mentions and remove duplicates
        const allMentions = [...new Set([...mentionedJids, ...textMentions, ...numericMentions])];
        
        // Count unique numeric mentions (bot tagall patterns)
        const uniqueNumericMentions = new Set();
        numericMentions.forEach(mention => {
            const numMatch = mention.match(/@(\d+)/);
            if (numMatch) uniqueNumericMentions.add(numMatch[1]);
        });
        
        // Count mentions from mentionedJid array (proper WhatsApp mentions)
        const mentionedJidCount = mentionedJids.length;
        
        // Count unique numeric mentions found in text (bot tagall pattern)
        const numericMentionCount = uniqueNumericMentions.size;
        
        // Use the higher count (either proper mentions or text-based mentions)
        // This ensures we catch both standard mentions and bot tagall patterns
        const totalMentions = Math.max(mentionedJidCount, numericMentionCount);

        // Check if it's a group message and has multiple mentions
        if (totalMentions >= 3) {
            // Get group participants to check if it's tagging most/all members
            const groupMetadata = await sock.groupMetadata(chatId);
            const participants = groupMetadata.participants || [];
            
            // If mentions are more than 50% of group members, consider it as tagall
            const mentionThreshold = Math.ceil(participants.length * 0.5);
            
            // Also check if there are many numeric mentions in the text (bot tagall pattern)
            // This catches bots that use numeric IDs instead of proper mentions
            const hasManyNumericMentions = numericMentionCount >= 10 || 
                                          (numericMentionCount >= 5 && numericMentionCount >= mentionThreshold);
            
            // Trigger if: standard mentions exceed threshold OR many numeric mentions detected
            if (totalMentions >= mentionThreshold || hasManyNumericMentions) {
                
                const action = antitagSetting.action || 'delete';
                
                if (action === 'delete') {
                    // Delete the message
                    await sock.sendMessage(chatId, {
                        delete: {
                            remoteJid: chatId,
                            fromMe: false,
                            id: message.key.id,
                            participant: senderId
                        }
                    });
                    
                    // Send warning
                    await sock.sendMessage(chatId, {
                        text: buildAntitagText('tagallDetected')
                    }, { quoted: message });
                    
                } else if (action === 'kick') {
                    // First delete the message
                    await sock.sendMessage(chatId, {
                        delete: {
                            remoteJid: chatId,
                            fromMe: false,
                            id: message.key.id,
                            participant: senderId
                        }
                    });

                    // Then kick the user
                    await sock.groupParticipantsUpdate(chatId, [senderId], "remove");

                    // Send notification
                    const usernames = [`@${senderId.split('@')[0]}`];
                    await sock.sendMessage(chatId, {
                        text: buildAntitagText('kickNotice', usernames),
                        mentions: [senderId]
                    }, { quoted: message });
                }
            }
        }
    } catch (error) {
        console.error('Error in tag detection:', error);
    }
}

module.exports = {
    handleAntitagCommand,
    handleTagDetection,
    formatterEnabled,
    buildAntitagText
};

