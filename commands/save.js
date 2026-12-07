'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .save — রিপ্লাই করা মিডিয়া নিজের কাছে সংরক্ষণ করো।
 * XLICON উৎস: plugins/save.js — ephemeral/viewOnce মোড়ক খুলে মিডিয়া ডাউনলোড
 * করে ওনারকে আবার পাঠায় (সার্ভারের ডিস্কে নয়, ওনারের চ্যাটে)।
 * savestatus.js-এর সাথে পার্থক্য: সেটা স্ট্যাটাস অটো-সেভ করে; .save যেকোনো
 * রিপ্লাই করা মিডিয়া (ছবি/ভিডিও/অডিও/ডকুমেন্ট/স্টিকার) ওনারের কাছে পাঠায়।
 * Tier-0 (শুধু ওনার — অন্যের মিডিয়া সংরক্ষণ সংবেদনশীল)।
 * Baileys-শুধু, চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
 */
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
function unwrapQuoted(quoted) {
    let m = quoted || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    return m;
}
function detectMedia(content) {
    if (!content || typeof content !== 'object') return null;
    if (content.imageMessage) return { type: 'image', content: content.imageMessage };
    if (content.videoMessage) return { type: 'video', content: content.videoMessage };
    if (content.audioMessage) return { type: 'audio', content: content.audioMessage };
    if (content.documentMessage) return { type: 'document', content: content.documentMessage };
    if (content.stickerMessage) return { type: 'sticker', content: content.stickerMessage };
    return null;
}
async function downloadMedia(sock, chatId, quotedContent, mediaType) {
    if (typeof sock.downloadMediaMessage === 'function') {
        const fakeMsg = { key: { remoteJid: chatId, id: 'quoted' }, message: quotedContent };
        return sock.downloadMediaMessage(fakeMsg, 'buffer');
    }
    try {
        const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
        const stream = await downloadContentFromMessage(mediaType === 'image' ? quotedContent.imageMessage : quotedContent[mediaType + 'Message'], mediaType);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks);
    } catch {
        return null;
    }
}

async function saveCommand(sock, chatId, message) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.save` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
        const quotedRaw = ctx.quotedMessage;
        if (!quotedRaw) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কোনো মিডিয়া (ছবি/ভিডিও/অডিও/ডকুমেন্ট/স্টিকার)-তে রিপ্লাই দিয়ে `.save` লেখো।'));
            return;
        }
        const content = unwrapQuoted(quotedRaw);
        const media = detectMedia(content);
        if (!media) {
            await reply(sock, chatId, message, fmt('warn', 'রিপ্লাই করা মেসেজে সংরক্ষণযোগ্য মিডিয়া পাওয়া যায়নি।'));
            return;
        }
        const buf = await downloadMedia(sock, chatId, content, media.type);
        if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'মিডিয়া ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const ownerJid = getSender(message);
        const caption = '💾 সংরক্ষিত মিডিয়া\n\n' + BRAND_FOOTER_TEXT;
        if (media.type === 'image') await sock.sendMessage(ownerJid, { image: buf, caption });
        else if (media.type === 'video') await sock.sendMessage(ownerJid, { video: buf, caption });
        else if (media.type === 'audio') await sock.sendMessage(ownerJid, { audio: buf, mimetype: media.content.mimetype || 'audio/mpeg', ptt: Boolean(media.content.ptt) });
        else if (media.type === 'document') await sock.sendMessage(ownerJid, { document: buf, fileName: media.content.fileName || 'saved-file', mimetype: media.content.mimetype || 'application/octet-stream', caption });
        else if (media.type === 'sticker') await sock.sendMessage(ownerJid, { sticker: buf });
        await reply(sock, chatId, message, fmt('success', 'মিডিয়া সংরক্ষণ করা হয়েছে — তোমার চ্যাটে পাঠিয়ে দিয়েছি।'));
    } catch (error) {
        console.error('Error in save command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('save')));
    }
}

saveCommand.unwrapQuoted = unwrapQuoted;
saveCommand.detectMedia = detectMedia;
module.exports = saveCommand;
