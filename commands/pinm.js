'use strict';
/**
 * Maya M1 — FEE Groups adapt: .pinm — সময়সীমাসহ মেসেজ পিন করা।
 * FEE উৎস: plugins/Groups/pinm.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ব্যবহার: মেসেজে রিপ্লাই দিয়ে .pinm 24h | 7d | 30d (আর্গ ছাড়া সময়ের তালিকা আসে)।
 * FEE-র interactive single_select বাটনের বদলে M1-এ plain-টেক্সট তালিকা
 * (button-পিকার ওয়্যারিং M1-বাইরে)।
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
    const clean = t.replace(/^[✅❌⚠️ℹ️📌⏱️]\s*/u, '');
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
function parseDuration(input) {
    const s = String(input || '').trim().toLowerCase();
    const m = s.match(/^(\d+)\s*(s|m|h|d)$/);
    if (!m) {
        if (/^\d+$/.test(s)) {
            const n = parseInt(s, 10);
            return n >= 30 && n <= 30 * 86400 ? n : null;
        }
        return null;
    }
    const n = parseInt(m[1], 10);
    const secs = m[2] === 's' ? n : m[2] === 'm' ? n * 60 : m[2] === 'h' ? n * 3600 : n * 86400;
    if (secs < 30 || secs > 30 * 86400) return null;
    return secs;
}
function durationLabel(secs) {
    if (secs >= 86400 && secs % 86400 === 0) return (secs / 86400) + ' দিন';
    if (secs >= 3600 && secs % 3600 === 0) return (secs / 3600) + ' ঘণ্টা';
    if (secs >= 60 && secs % 60 === 0) return (secs / 60) + ' মিনিট';
    return secs + ' সেকেন্ড';
}
if (!global.__MAYA_PIN_PENDING__) global.__MAYA_PIN_PENDING__ = new Map();
const pendingPins = global.__MAYA_PIN_PENDING__;
function pickerText() {
    return 'মেসেজ কতক্ষণ পিন থাকবে?\n\n• .pinm 24h — ১ দিন\n• .pinm 7d — ১ সপ্তাহ\n• .pinm 30d — ১ মাস';
}

async function pinmCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const ctx = getCtx(message);
        const quoted = ctx.quotedMessage || null;
        if (quoted && ctx.stanzaId) {
            pendingPins.set(chatId, {
                key: { id: ctx.stanzaId, remoteJid: chatId, participant: ctx.participant || undefined },
                ts: Date.now()
            });
            const timer = setTimeout(() => {
                const p = pendingPins.get(chatId);
                if (p && Date.now() - p.ts > 5 * 60 * 1000) pendingPins.delete(chatId);
            }, 5 * 60 * 1000);
            if (timer && typeof timer.unref === 'function') timer.unref();
        }
        const time = parseDuration(args[0]);
        if (!time) {
            await reply(sock, chatId, message, fmt('info', pickerText()));
            return;
        }
        const pending = pendingPins.get(chatId);
        const messageKey = (pending && pending.key) || (quoted && ctx.stanzaId
            ? { id: ctx.stanzaId, remoteJid: chatId, participant: ctx.participant || undefined }
            : null);
        if (!messageKey) {
            await reply(sock, chatId, message, fmt('info', 'প্রথমে যে মেসেজ পিন করতে চাও, তাতে রিপ্লাই দিয়ে .pinm লিখো।'));
            return;
        }
        try {
            await sock.sendMessage(chatId, { pin: messageKey, type: 1, time });
            pendingPins.delete(chatId);
            await reply(sock, chatId, message, fmt('success', 'মেসেজ পিন করা হয়েছে — সময়: ' + durationLabel(time) + '।'));
        } catch (error) {
            const msg = String((error && error.message) || error || '');
            if (/forbidden|not-authorized|403/i.test(msg)) {
                await reply(sock, chatId, message, fmt('error', 'পিন করা যায়নি — বট অ্যাডমিন কি না দেখো।'));
            } else {
                await reply(sock, chatId, message, fmt('error', 'পিন করা যায়নি — আবার চেষ্টা করো।'));
            }
        }
    } catch (error) {
        console.error('Error in pinm command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('pinm')));
    }
}

pinmCommand.parseDuration = parseDuration;
pinmCommand.durationLabel = durationLabel;
module.exports = pinmCommand;
