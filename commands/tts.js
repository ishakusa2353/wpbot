const gTTS = require('gtts');
const fs = require('fs');
const path = require('path');

async function ttsCommand(sock, chatId, message, args, language = 'en') {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, text, message, language) ছিল — রাউটার
    // message অবজেক্টকে text-এ আর args স্ট্রিংকে message-এ বসাত,
    // ফলে gTTS অবজেক্ট পেত আর quoted স্ট্রিং Baileys-এ crash করত।
    // text এখন args থেকে, quoted শুধু আসল message অবজেক্টে।
    const text = String(args || '').trim();
    const quotedOpt = message && message.key ? { quoted: message } : {};
    if (!text) {
        await sock.sendMessage(chatId, { text: 'Please provide the text for TTS conversion.' });
        return;
    }

    const fileName = `tts-${Date.now()}.mp3`;
    const filePath = path.join(__dirname, '..', 'assets', fileName);

    const gtts = new gTTS(text, language);
    gtts.save(filePath, async function (err) {
        if (err) {
            await sock.sendMessage(chatId, { text: 'Error generating TTS audio.' });
            return;
        }

        await sock.sendMessage(chatId, {
            audio: { url: filePath },
            mimetype: 'audio/mpeg'
        }, quotedOpt);

        fs.unlinkSync(filePath);
    });
}

module.exports = ttsCommand;
