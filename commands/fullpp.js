'use strict';
/**
 * Maya — .fullpp — বটের নিজের প্রোফাইল ছবি বদলানো (full-size)।
 * DEAD setpp.js-এর ফাঁক সারায়: setpp লোকাল ফাইল-পাথ `{url: path}` দিয়ে
 * updateProfilePicture ডাকত (Baileys তা ফেচ করতে পারে না) আর tmp ফাইল
 * ফেলে রাখত — তাই কখনো কাজ করেনি। এখানে ছবি Buffer হিসেবে ডাউনলোড করে
 * সরাসরি updateProfilePicture-এ দেওয়া হয় (gpp.js-এর প্রমাণিত প্যাটার্ন)।
 * ছবিতে রিপ্লাই দিয়ে .fullpp লিখো, অথবা ছবিসহ .fullpp পাঠাও।
 * শুধু ওনার। Baileys-শুধু, চাবি লাগে না।
 * Alias: .bot_image (main.js SHORT_CMD_ALIASES)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
function getCtx(message) {
    return (message && message.message && message.message.extendedTextMessage && message.message.extendedTextMessage.contextInfo) || {};
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(getSender(message)) === root;
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
// Baileys-এর sock.user.id-এ ডিভাইস-সাফিক্স (:12@...) থাকতে পারে —
// প্রোফাইল-ছবির JID-এ তা বাদ দিতে হয়।
function normalizeSelfJid(sock) {
    const id = String((sock && sock.user && sock.user.id) || '');
    if (!id) return '';
    return id.replace(/:\d+(?=@)/, '');
}
// মিডিয়া ডাউনলোড: প্রথমে sock-এর হেল্পার (টেস্ট-ডাবল), তারপর Baileys (lazy)।
async function downloadImageBuffer(sock, imageMessage) {
    if (typeof sock.downloadMediaMessage === 'function') {
        try {
            const buf = await sock.downloadMediaMessage({ imageMessage });
            if (buf && buf.length > 0) return buf;
        } catch {}
    }
    try {
        const baileys = require('@whiskeysockets/baileys');
        if (typeof baileys.downloadContentFromMessage === 'function') {
            const stream = await baileys.downloadContentFromMessage(imageMessage, 'image');
            let buf = Buffer.from([]);
            for await (const chunk of stream) buf = Buffer.concat([buf, chunk]);
            if (buf.length > 0) return buf;
        }
    } catch {}
    return null;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

async function fullppCommand(sock, chatId, message) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }
        const m = (message && message.message) || {};
        const quoted = getCtx(message).quotedMessage || null;
        const imageMessage = (quoted && (quoted.imageMessage || quoted.stickerMessage)) || m.imageMessage || null;
        if (!imageMessage) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: ছবিতে রিপ্লাই দিয়ে .fullpp লিখো, অথবা ছবিসহ .fullpp পাঠাও।'));
            return;
        }
        let buf = null;
        try { buf = await downloadImageBuffer(sock, imageMessage); } catch { buf = null; }
        if (!buf || buf.length === 0) {
            await reply(sock, chatId, message, fmt('error', 'ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        if (buf.length > MAX_IMAGE_BYTES) {
            await reply(sock, chatId, message, fmt('error', 'ছবিটি অনেক বড় (৫MB-এর বেশি) — ছোট ছবি দাও।'));
            return;
        }
        const selfJid = normalizeSelfJid(sock);
        if (!selfJid || typeof sock.updateProfilePicture !== 'function') {
            await reply(sock, chatId, message, fmt('error', 'এই WhatsApp সংস্করণে প্রোফাইল ছবি বদলানো যায় না।'));
            return;
        }
        await sock.updateProfilePicture(selfJid, buf);
        await reply(sock, chatId, message, fmt('success', 'বটের প্রোফাইল ছবি বদলে গেছে।\n\nনোট: WhatsApp ছবিটিকে বর্গাকারে দেখায় — পুরো ছবি প্রোফাইলে গেলেও ডিসপ্লেতে মাঝখানটুকুই দেখাবে।'));
    } catch (error) {
        console.error('Error in fullpp command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('fullpp')));
    }
}

fullppCommand.normalizeSelfJid = normalizeSelfJid;
fullppCommand.MAX_IMAGE_BYTES = MAX_IMAGE_BYTES;
module.exports = fullppCommand;
module.exports.meta = {
    name: '.fullpp',
    aliases: ['.bot_image'],
    category: 'owner',
    descBengali: 'বটের প্রোফাইল ছবি বদলাও',
    usage: '.fullpp <ছবিতে রিপ্লাই>',
    perm: 'owner',
    hidden: false
};
