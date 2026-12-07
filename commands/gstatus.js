'use strict';
/**
 * Maya M1 — FEE Groups adapt: .gstatus — মিডিয়া/টেক্সট গ্রুপ-স্ট্যাটাস হিসেবে পোস্ট।
 * FEE উৎস: plugins/Groups/gstatus.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * গ্রুপে: সেই গ্রুপেই স্ট্যাটাস পোস্ট হয়। DM-এ: গ্রুপ-লিংক/JID দিতে হয় (ওনার-শুধু)।
 * Tier-1 (গ্রুপে অ্যাডমিন; DM-এ ওনার)। Baileys-শুধু, চাবি লাগে না।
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
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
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
async function downloadBuffer(sock, mediaMessage, type) {
    if (typeof sock.downloadMediaMessage === 'function') {
        try {
            const buf = await sock.downloadMediaMessage({ [type + 'Message']: mediaMessage });
            if (buf && buf.length > 0) return buf;
        } catch {}
    }
    try {
        const baileys = require('@whiskeysockets/baileys');
        if (typeof baileys.downloadContentFromMessage === 'function') {
            const stream = await baileys.downloadContentFromMessage(mediaMessage, type);
            let buf = Buffer.from([]);
            for await (const chunk of stream) buf = Buffer.concat([buf, chunk]);
            if (buf.length > 0) return buf;
        }
    } catch {}
    return null;
}

async function gstatusCommand(sock, chatId, message, argsText) {
    try {
        const isGroup = String(chatId || '').endsWith('@g.us');
        const args = getArgs(message, argsText);
        let target = null;
        if (isGroup) {
            target = chatId;
            if (!isOwnerSender(message)) {
                let r;
                try { r = await isAdmin(sock, chatId, getSender(message)); } catch {
                    await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
                    return;
                }
                if (!r || !r.isBotAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin)); return; }
                if (!r.isSenderAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin)); return; }
            }
        } else {
            if (!isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.dmOwner));
                return;
            }
            const input = args[0] || '';
            if (!input) {
                await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .gstatus <গ্রুপ-লিংক বা JID> — মিডিয়াতে রিপ্লাই দিয়ে পাঠাও।\nযেমন: .gstatus https://chat.whatsapp.com/xxxxx'));
                return;
            }
            if (input.includes('chat.whatsapp.com')) {
                const code = input.split('/').filter(Boolean).pop();
                try {
                    const info = await sock.groupGetInviteInfo(code);
                    target = (info && (info.id || info.groupId || info.gid)) || '';
                    if (!target) throw new Error('no id');
                } catch {
                    await reply(sock, chatId, message, fmt('error', 'ভুল বা মেয়াদোত্তীর্ণ গ্রুপ-লিংক।'));
                    return;
                }
            } else if (input.includes('@g.us')) {
                target = input.trim();
            } else {
                await reply(sock, chatId, message, fmt('info', 'সঠিক গ্রুপ-লিংক বা JID দাও।'));
                return;
            }
        }
        const m = (message && message.message) || {};
        const quoted = getCtx(message).quotedMessage || null;
        let mediaType = null;
        let sourceMsg = null;
        let caption = null;
        const pick = (obj, allowText) => {
            if (!obj || typeof obj !== 'object') return false;
            if (obj.imageMessage) { mediaType = 'image'; sourceMsg = obj.imageMessage; caption = obj.imageMessage.caption || null; return true; }
            if (obj.videoMessage) { mediaType = 'video'; sourceMsg = obj.videoMessage; caption = obj.videoMessage.caption || null; return true; }
            if (obj.audioMessage) { mediaType = 'audio'; sourceMsg = obj.audioMessage; return true; }
            if (!allowText) return false;
            if (obj.conversation) { caption = obj.conversation; return true; }
            if (obj.extendedTextMessage && obj.extendedTextMessage.text) { caption = obj.extendedTextMessage.text; return true; }
            return false;
        };
        // সরাসরি মেসেজ থেকে শুধু মিডিয়া নেওয়া হয় — এর টেক্সটে কমান্ড
        // (.gstatus ...) থাকে, তাই টেক্সট হিসেবে নিলে প্রিফিক্সসহ পোস্ট হতো।
        // টেক্সট আসে args থেকে (নিচে) বা রিপ্লাই করা মেসেজ থেকে।
        if (!pick(m, false)) pick(quoted, true);
        if (!mediaType && !caption) {
            const textArgs = isGroup ? args.join(' ') : args.slice(1).join(' ');
            if (textArgs) caption = textArgs;
        }
        if (!mediaType && !caption) {
            await reply(sock, chatId, message, fmt('info', 'ছবি/ভিডিও/অডিওতে রিপ্লাই দাও, অথবা টেক্সট লিখো।\nযেমন: .gstatus আজকের আপডেট!'));
            return;
        }
        const statusCtx = { contextInfo: { isGroupStatus: true } };
        if (mediaType === 'image') {
            const buf = await downloadBuffer(sock, sourceMsg, 'image');
            if (!buf) { await reply(sock, chatId, message, fmt('error', 'ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।')); return; }
            await sock.sendMessage(target, Object.assign({ image: buf, caption: caption || undefined }, statusCtx));
        } else if (mediaType === 'video') {
            const buf = await downloadBuffer(sock, sourceMsg, 'video');
            if (!buf) { await reply(sock, chatId, message, fmt('error', 'ভিডিও ডাউনলোড করা যায়নি — আবার চেষ্টা করো।')); return; }
            await sock.sendMessage(target, Object.assign({ video: buf, caption: caption || undefined }, statusCtx));
        } else if (mediaType === 'audio') {
            const buf = await downloadBuffer(sock, sourceMsg, 'audio');
            if (!buf) { await reply(sock, chatId, message, fmt('error', 'অডিও ডাউনলোড করা যায়নি — আবার চেষ্টা করো।')); return; }
            await sock.sendMessage(target, Object.assign({ audio: buf, mimetype: 'audio/mp4' }, statusCtx));
        } else {
            await sock.sendMessage(target, Object.assign({ text: caption }, statusCtx));
        }
        if (!isGroup) {
            await reply(sock, chatId, message, fmt('success', 'গ্রুপ-স্ট্যাটাস পোস্ট করা হয়েছে।'));
        }
    } catch (error) {
        console.error('Error in gstatus command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('gstatus')));
    }
}

module.exports = gstatusCommand;
