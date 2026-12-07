'use strict';
/**
 * Maya M1 — FEE Groups adapt: .retrieve — রিপ্লাই করা view-once মিডিয়া উদ্ধার।
 * FEE উৎস: plugins/Groups/retrieve.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * পার্থক্য: FEE উদ্ধার করা মিডিয়া বটের নিজের DM-এ পাঠাত; Maya একই চ্যাটেই
 * ফেরত দেয় (বেশি উপযোগী, কম গোপন-পথ)।
 * সতর্কতা: অন্যের view-once মিডিয়া — তাই Tier-1 (গ্রুপ অ্যাডমিন; ওনার-বাইপাস)।
 * Baileys-শুধু, চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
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
    const clean = t.replace(/^[✅❌⚠️ℹ️📌👁️]\s*/u, '');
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
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.dmOwner));
            return false;
        }
        return true;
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
// view-once wrapper খোলা (viewOnceMessageV2Extension/V2/V1 → ভেতরের মেসেজ)।
function unwrapViewOnce(msg) {
    if (!msg || typeof msg !== 'object') return null;
    let cur = msg;
    for (let i = 0; i < 3; i++) {
        if (cur.viewOnceMessageV2Extension && cur.viewOnceMessageV2Extension.message) { cur = cur.viewOnceMessageV2Extension.message; continue; }
        if (cur.viewOnceMessageV2 && cur.viewOnceMessageV2.message) { cur = cur.viewOnceMessageV2.message; continue; }
        if (cur.viewOnceMessage && cur.viewOnceMessage.message) { cur = cur.viewOnceMessage.message; continue; }
        break;
    }
    return cur;
}
async function downloadBuffer(sock, mediaMessage, type) {
    if (typeof sock.downloadMediaMessage === 'function') {
        try {
            const buf = await sock.downloadMediaMessage(mediaMessage);
            if (buf && buf.length > 0) return buf;
        } catch {}
    }
    try {
        const baileys = require('@whiskeysockets/baileys');
        if (typeof baileys.downloadMediaMessage === 'function') {
            const buf = await baileys.downloadMediaMessage(mediaMessage);
            if (buf && buf.length > 0) return buf;
        }
        if (typeof baileys.downloadContentFromMessage === 'function') {
            const inner = mediaMessage.imageMessage || mediaMessage.videoMessage || mediaMessage.audioMessage;
            if (inner) {
                const stream = await baileys.downloadContentFromMessage(inner, type);
                let buf = Buffer.from([]);
                for await (const chunk of stream) buf = Buffer.concat([buf, chunk]);
                if (buf.length > 0) return buf;
            }
        }
    } catch {}
    return null;
}

async function retrieveCommand(sock, chatId, message) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const ctx = getCtx(message);
        const quoted = ctx.quotedMessage || null;
        if (!quoted) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: view-once মেসেজে রিপ্লাই দিয়ে .retrieve লিখো।'));
            return;
        }
        const inner = unwrapViewOnce(quoted);
        const imageMsg = inner && inner.imageMessage;
        const videoMsg = inner && inner.videoMessage;
        const audioMsg = inner && inner.audioMessage;
        if (!imageMsg && !videoMsg && !audioMsg) {
            await reply(sock, chatId, message, fmt('info', 'এটা view-once মেসেজ নয়।'));
            return;
        }
        const type = imageMsg ? 'image' : videoMsg ? 'video' : 'audio';
        const mediaMsg = imageMsg || videoMsg || audioMsg;
        const buf = await downloadBuffer(sock, { [type + 'Message']: mediaMsg }, type);
        if (!buf || buf.length === 0) {
            await reply(sock, chatId, message, fmt('error', 'ডাউনলোড করা যায়নি — WhatsApp ইতিমধ্যে মিডিয়াটি মুছে ফেলেছে।'));
            return;
        }
        const senderNum = String(ctx.participant || '').split('@')[0].split(':')[0] || 'অজানা';
        const caption = 'উদ্ধার করা view-once মিডিয়া\nপাঠিয়েছে: @' + senderNum;
        const mentions = ctx.participant ? [ctx.participant] : [];
        if (imageMsg) {
            await sock.sendMessage(chatId, { image: buf, caption, mentions }, { quoted: message });
        } else if (videoMsg) {
            await sock.sendMessage(chatId, { video: buf, caption, mentions }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { audio: buf, ptt: mediaMsg.ptt !== false, mimetype: mediaMsg.mimetype || 'audio/ogg; codecs=opus' }, { quoted: message });
            await sock.sendMessage(chatId, { text: caption, mentions }, { quoted: message });
        }
    } catch (error) {
        console.error('Error in retrieve command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('retrieve')));
    }
}

retrieveCommand.unwrapViewOnce = unwrapViewOnce;
module.exports = retrieveCommand;
