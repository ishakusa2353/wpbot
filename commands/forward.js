'use strict';
/**
 * Maya M4 — XLICON adapt: .forward — রিপ্লাই করা মেসেজ অন্য চ্যাটে / এই চ্যাটে ফরওয়ার্ড করো।
 * XLICON উৎস: plugins/forward.js — sock.relayMessage দিয়ে মূল মেসেজের কনটেন্ট
 * (quotedMessage + stanzaId) অন্য JID-তে পাঠানো হয়; লজিক নেওয়া, শেল নতুন।
 * ব্যবহার: .forward <নম্বর/JID> (অন্য চ্যাটে)  •  .forward (এই চ্যাটেই আবার)।
 * Tier-0 (শুধু ওনার — বট দিয়ে অন্য নম্বরে মেসেজ পাঠানো স্প্যামের ঝুঁকি)।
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
function resolveTargetJid(arg) {
    const raw = String(arg || '').trim();
    if (!raw) return null;
    if (raw.includes('@')) return raw;
    const digits = normalizeDigits(raw);
    if (!digits) return null;
    return digits + '@s.whatsapp.net';
}

async function forwardCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.forward` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
        const quoted = ctx.quotedMessage;
        if (!quoted) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কোনো মেসেজে রিপ্লাই দিয়ে `.forward <নম্বর>` লেখো — অথবা শুধু `.forward` (এই চ্যাটেই আবার পাঠাবে)।'));
            return;
        }
        if (typeof sock.relayMessage !== 'function') {
            await reply(sock, chatId, message, fmt('warn', 'এই WhatsApp সংস্করণে ফরওয়ার্ড করা যায় না।'));
            return;
        }
        const args = getArgs(message, argsText);
        const target = resolveTargetJid(args[0]) || chatId;
        await sock.relayMessage(target, quoted, { messageId: ctx.stanzaId || message.key?.id });
        if (target !== chatId) {
            await reply(sock, chatId, message, fmt('success', 'মেসেজটি ফরওয়ার্ড করা হয়েছে: ' + target));
        }
    } catch (error) {
        console.error('Error in forward command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('forward')));
    }
}

forwardCommand.resolveTargetJid = resolveTargetJid;
module.exports = forwardCommand;
