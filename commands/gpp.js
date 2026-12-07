'use strict';
/**
 * Maya M1 — FEE Groups adapt: .gpp — গ্রুপের প্রোফাইল ছবি বদলানো।
 * FEE উৎস: plugins/Groups/gpp.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ছবিতে রিপ্লাই দিয়ে .gpp লিখো, অথবা ছবিসহ .gpp পাঠাও।
 * Tier-1 (গ্রুপ অ্যাডমিন; ওনার-বাইপাস)। Baileys-শুধু, চাবি লাগে না।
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
async function requireGroupAdmin(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
        return false;
    }
    if (isOwnerSender(message)) return true;
    let r;
    try {
        r = await isAdmin(sock, chatId, getSender(message));
    } catch {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
        return false;
    }
    if (!r || !r.isBotAdmin) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin));
        return false;
    }
    if (!r.isSenderAdmin) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin));
        return false;
    }
    return true;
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

async function gppCommand(sock, chatId, message) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const m = (message && message.message) || {};
        const quoted = getCtx(message).quotedMessage || null;
        const imageMessage = (quoted && (quoted.imageMessage || quoted.stickerMessage)) || m.imageMessage || null;
        if (!imageMessage) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: ছবিতে রিপ্লাই দিয়ে .gpp লিখো, অথবা ছবিসহ .gpp পাঠাও।'));
            return;
        }
        let buf = null;
        try { buf = await downloadImageBuffer(sock, imageMessage); } catch { buf = null; }
        if (!buf || buf.length === 0) {
            await reply(sock, chatId, message, fmt('error', 'ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        await sock.updateProfilePicture(chatId, buf);
        await reply(sock, chatId, message, fmt('success', MODERATION.success.groupPhoto));
    } catch (error) {
        console.error('Error in gpp command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('gpp')));
    }
}

module.exports = gppCommand;
