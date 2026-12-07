const fs = require('fs');
const isAdmin = require('../lib/isAdmin');
const { isSudo } = require('../lib/index');
// U3-4 (F-02/M-01/M-07) — গেট/usage/সাফল্য-বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে; গেট-লজিক (কে পারবে) অপরিবর্তিত।
const { MODERATION } = require('../lib/messageConfig');

async function banCommand(sock, chatId, message) {
    const isGroup = chatId.endsWith('@g.us');

    if (isGroup) {
        const senderId = message.key.participant || message.key.remoteJid;
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, {
                text: MODERATION.gate.botAdmin
            }, { quoted: message });
            return;
        }

        if (!isSenderAdmin && !message.key.fromMe) {
            await sock.sendMessage(chatId, {
                text: MODERATION.gate.senderAdmin
            }, { quoted: message });
            return;
        }
    } else {
        const senderId = message.key.participant || message.key.remoteJid;
        const senderIsSudo = await isSudo(senderId);

        if (!message.key.fromMe && !senderIsSudo) {
            await sock.sendMessage(chatId, {
                text: MODERATION.gate.dmOwner
            }, { quoted: message });
            return;
        }
    }

    let userToBan;

    if (message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.length > 0) {
        userToBan = message.message.extendedTextMessage.contextInfo.mentionedJid[0];
    } else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        userToBan = message.message.extendedTextMessage.contextInfo.participant;
    }

    if (!userToBan) {
        await sock.sendMessage(chatId, {
            text: MODERATION.usage.noTarget('ban')
        }, { quoted: message });
        return;
    }

    try {
        const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';

        if (
            userToBan === botId ||
            userToBan === botId.replace('@s.whatsapp.net', '@lid')
        ) {
            await sock.sendMessage(chatId, {
                text: MODERATION.fail.cannotBanBot
            }, { quoted: message });
            return;
        }
    } catch {}

    try {
        const bannedUsers = JSON.parse(fs.readFileSync('./data/banned.json', 'utf8'));

        if (!bannedUsers.includes(userToBan)) {
            bannedUsers.push(userToBan);

            fs.writeFileSync(
                './data/banned.json',
                JSON.stringify(bannedUsers, null, 2)
            );

            await sock.sendMessage(chatId, {
                text: MODERATION.success.banned(userToBan),
                mentions: [userToBan]
            }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, {
                text: MODERATION.success.alreadyBanned(userToBan),
                mentions: [userToBan]
            }, { quoted: message });
        }
    } catch (error) {
        console.error('Error in ban command:', error);

        await sock.sendMessage(chatId, {
            text: MODERATION.fail.action('ban')
        }, { quoted: message });
    }
}

module.exports = banCommand;
