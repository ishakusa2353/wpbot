const { handleAntiBadwordCommand } = require('../lib/antibadword');
const isAdminHelper = require('../lib/isAdmin');
// U3-4 (F-02/M-01/M-07) — অ্যাডমিন-গেট বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে। টগল-বাক্য (lib/antibadword.js-এর
// on/off/set) এই ধাপে ছোঁয়া হয়নি — টগল-পরিবারের কমিটে যাবে।
const { MODERATION } = require('../lib/messageConfig');

async function antibadwordCommand(sock, chatId, message, senderId, isSenderAdmin) {
    try {
        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.senderAdmin }, { quoted: message });
            return;
        }

        // Extract match from message
        const text = message.message?.conversation || 
                    message.message?.extendedTextMessage?.text || '';
        const match = text.split(' ').slice(1).join(' ');

        await handleAntiBadwordCommand(sock, chatId, message, match);
    } catch (error) {
        console.error('Error in antibadword command:', error);
        await sock.sendMessage(chatId, { text: '*Error processing antibadword command*' }, { quoted: message });
    }
}

module.exports = antibadwordCommand; 