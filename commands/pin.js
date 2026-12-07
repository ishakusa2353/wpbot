'use strict';
/**
 * Maya M1 — FEE Groups adapt: .pin — রিপ্লাই করা মেসেজ পিন/আনপিন করা।
 * FEE উৎস: plugins/Groups/pin.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ব্যবহার: মেসেজে রিপ্লাই দিয়ে .pin (২৪ ঘণ্টা) | .pin unpin (আনপিন)।
 * নোট: Maya-র পুরনো .pin/.setpin/.lockpin শুধু ownerAgent-তালিকায় ছিল (dead) —
 * এই কমান্ড .pin-কে প্রথমবারের মতো লাইভ করে।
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

async function pinCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const ctx = getCtx(message);
        const quoted = ctx.quotedMessage || null;
        if (!quoted || !ctx.stanzaId) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: যে মেসেজ পিন করতে চাও, তাতে রিপ্লাই দিয়ে .pin লিখো।\nআনপিন করতে: .pin unpin'));
            return;
        }
        const isUnpin = String(args[0] || '').toLowerCase() === 'unpin';
        const messageKey = {
            id: ctx.stanzaId,
            remoteJid: chatId,
            participant: ctx.participant || undefined,
            fromMe: Boolean(ctx.quotedMessage && message.key && message.key.fromMe)
        };
        try {
            await sock.sendMessage(chatId, { pin: messageKey, type: isUnpin ? 0 : 1, time: isUnpin ? undefined : 86400 });
            await reply(sock, chatId, message, fmt('success', isUnpin ? 'মেসেজ আনপিন করা হয়েছে।' : 'মেসেজ পিন করা হয়েছে (২৪ ঘণ্টা)।'));
        } catch (error) {
            const msg = String((error && error.message) || error || '');
            if (/forbidden|not-authorized|403/i.test(msg)) {
                await reply(sock, chatId, message, fmt('error', 'পিন করা যায়নি — বট অ্যাডমিন কি না দেখো।'));
            } else {
                await reply(sock, chatId, message, fmt('error', 'পিন করা যায়নি — আবার চেষ্টা করো।'));
            }
        }
    } catch (error) {
        console.error('Error in pin command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('pin')));
    }
}

module.exports = pinCommand;
