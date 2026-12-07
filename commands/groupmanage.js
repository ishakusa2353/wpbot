const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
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
// U3-4 — গ্রুপ-পরিচালনা টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: সাফল্য/ব্যর্থতায়
// '✅ '/'❌ ' প্রিফিক্স ক্যাটালগেই থাকে — U3-4-আগের UX ফিরে আসে);
// ON: গেট → fmt.warn (⚠️), ব্যবহার-ইঙ্গিত → fmt.info (ℹ️),
// সাফল্য/ব্যর্থতা → strip করে fmt.success()/fmt.error() (একক ফ্রেম)।
function buildGroupManageText(kind) {
    const legacyMap = {
        notGroup: MODERATION.gate.groupOnly,
        botAdmin: MODERATION.gate.botAdmin,
        senderAdmin: MODERATION.gate.senderAdmin,
        usageDesc: MODERATION.usage.setDesc,
        usageName: MODERATION.usage.setName,
        usagePhoto: MODERATION.usage.setPhoto,
        successDesc: MODERATION.success.groupDesc,
        successName: MODERATION.success.groupName,
        successPhoto: MODERATION.success.groupPhoto,
        failDesc: MODERATION.fail.action('groupDesc'),
        failName: MODERATION.fail.action('groupName'),
        failPhoto: MODERATION.fail.action('groupPhoto')
    };
    const legacy = legacyMap[kind] || legacyMap.failDesc;
    if (!formatterEnabled()) return legacy;
    if (kind === 'notGroup' || kind === 'botAdmin' || kind === 'senderAdmin') return mayaFormatter.warn(legacy);
    if (kind === 'usageDesc' || kind === 'usageName' || kind === 'usagePhoto') return mayaFormatter.info(legacy);
    if (kind === 'successDesc' || kind === 'successName' || kind === 'successPhoto') return mayaFormatter.success(stripLeadingEmoji(legacy));
    return mayaFormatter.error(stripLeadingEmoji(legacy));
}

async function ensureGroupAndAdmin(sock, chatId, senderId) {
    const isGroup = chatId.endsWith('@g.us');
    if (!isGroup) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('notGroup') });
        return { ok: false };
    }
    // Check admin status of sender and bot
    const isAdmin = require('../lib/isAdmin');
    const adminStatus = await isAdmin(sock, chatId, senderId);
    if (!adminStatus.isBotAdmin) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('botAdmin') });
        return { ok: false };
    }
    if (!adminStatus.isSenderAdmin) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('senderAdmin') });
        return { ok: false };
    }
    return { ok: true };
}

async function setGroupDescription(sock, chatId, senderId, text, message) {
    const check = await ensureGroupAndAdmin(sock, chatId, senderId);
    if (!check.ok) return;
    const desc = (text || '').trim();
    if (!desc) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('usageDesc') }, { quoted: message });
        return;
    }
    try {
        await sock.groupUpdateDescription(chatId, desc);
        await sock.sendMessage(chatId, { text: buildGroupManageText('successDesc') }, { quoted: message });
    } catch (e) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('failDesc') }, { quoted: message });
    }
}

async function setGroupName(sock, chatId, senderId, text, message) {
    const check = await ensureGroupAndAdmin(sock, chatId, senderId);
    if (!check.ok) return;
    const name = (text || '').trim();
    if (!name) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('usageName') }, { quoted: message });
        return;
    }
    try {
        await sock.groupUpdateSubject(chatId, name);
        await sock.sendMessage(chatId, { text: buildGroupManageText('successName') }, { quoted: message });
    } catch (e) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('failName') }, { quoted: message });
    }
}

async function setGroupPhoto(sock, chatId, senderId, message) {
    const check = await ensureGroupAndAdmin(sock, chatId, senderId);
    if (!check.ok) return;

    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const imageMessage = quoted?.imageMessage || quoted?.stickerMessage;
    if (!imageMessage) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('usagePhoto') }, { quoted: message });
        return;
    }
    try {
        const tmpDir = path.join(process.cwd(), 'tmp');
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

        const stream = await downloadContentFromMessage(imageMessage, 'image');
        let buffer = Buffer.from([]);
        for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);

        const imgPath = path.join(tmpDir, `gpp_${Date.now()}.jpg`);
        fs.writeFileSync(imgPath, buffer);

        await sock.updateProfilePicture(chatId, { url: imgPath });
        try { fs.unlinkSync(imgPath); } catch (_) {}
        await sock.sendMessage(chatId, { text: buildGroupManageText('successPhoto') }, { quoted: message });
    } catch (e) {
        await sock.sendMessage(chatId, { text: buildGroupManageText('failPhoto') }, { quoted: message });
    }
}

module.exports = {
    setGroupDescription,
    setGroupName,
    setGroupPhoto,
    formatterEnabled,
    buildGroupManageText
};


