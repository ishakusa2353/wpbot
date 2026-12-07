const isAdmin = require('../lib/isAdmin');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const fs = require('fs');
const path = require('path');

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
// F7 — hidetag-গেট টেক্সট (behavioral-টেস্টের জন্য exported)।
// legacy-টেক্সট (OFF-এ byte-identical); ON: গেট → fmt.warn (⚠️)।
// defaultFallback ('Tagged members (excluding admins).') ইউজার-দৃশ্যমান
// কনটেন্ট — ফ্রেম নয় — তাই ON == OFF (বদলানো হয় না); reply-ফরওয়ার্ড
// করা ইউজার-কনটেন্টও (text/caption) কখনো ছোঁয়া হয় না।
function buildHidetagText(kind) {
    const legacy = kind === 'senderAdmin'
        ? 'Only admins can use the .hidetag command.'
        : kind === 'defaultFallback'
            ? 'Tagged members (excluding admins).'
            : 'Please make the bot an admin first.';
    if (!formatterEnabled() || kind === 'defaultFallback') return legacy;
    return mayaFormatter.warn(legacy);
}

async function downloadMediaMessage(message, mediaType) {
    const stream = await downloadContentFromMessage(message, mediaType);
    let buffer = Buffer.from([]);
    for await (const chunk of stream) {
        buffer = Buffer.concat([buffer, chunk]);
    }
    const filePath = path.join(__dirname, '../temp/', `${Date.now()}.${mediaType}`);
    fs.writeFileSync(filePath, buffer);
    return filePath;
}

async function hideTagCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, senderId, messageText, replyMessage, message)
    // ছিল — tag.js-এর মতোই উল্টে যেত। senderId, messageText (args) ও
    // replyMessage (quotedMessage) এখন message অবজেক্ট থেকে নেওয়া হয়।
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    const messageText = String(args || '').trim();
    const replyMessage = message?.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
    const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

    if (!isBotAdmin) {
        await sock.sendMessage(chatId, { text: buildHidetagText('botAdmin') }, { quoted: message });
        return;
    }

    if (!isSenderAdmin) {
        await sock.sendMessage(chatId, { text: buildHidetagText('senderAdmin') }, { quoted: message });
        return;
    }

    const groupMetadata = await sock.groupMetadata(chatId);
    const participants = groupMetadata.participants || [];
    const nonAdmins = participants.filter(p => !p.admin).map(p => p.id);

    if (replyMessage) {
        let content = {};
        if (replyMessage.imageMessage) {
            const filePath = await downloadMediaMessage(replyMessage.imageMessage, 'image');
            content = { image: { url: filePath }, caption: messageText || replyMessage.imageMessage.caption || '', mentions: nonAdmins };
        } else if (replyMessage.videoMessage) {
            const filePath = await downloadMediaMessage(replyMessage.videoMessage, 'video');
            content = { video: { url: filePath }, caption: messageText || replyMessage.videoMessage.caption || '', mentions: nonAdmins };
        } else if (replyMessage.conversation || replyMessage.extendedTextMessage) {
            content = { text: replyMessage.conversation || replyMessage.extendedTextMessage.text, mentions: nonAdmins };
        } else if (replyMessage.documentMessage) {
            const filePath = await downloadMediaMessage(replyMessage.documentMessage, 'document');
            content = { document: { url: filePath }, fileName: replyMessage.documentMessage.fileName, caption: messageText || '', mentions: nonAdmins };
        }

        if (Object.keys(content).length > 0) {
            await sock.sendMessage(chatId, content);
        }
    } else {
        await sock.sendMessage(chatId, { text: messageText || buildHidetagText('defaultFallback'), mentions: nonAdmins });
    }
}

hideTagCommand.formatterEnabled = formatterEnabled;
hideTagCommand.buildHidetagText = buildHidetagText;
module.exports = hideTagCommand;


