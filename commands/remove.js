'use strict';
/**
 * Maya M1 — FEE Groups adapt: .remove — মেনশন/রিপ্লাই/নম্বর দিয়ে মেম্বার সরানো।
 * FEE উৎস: plugins/Groups/remove.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * Maya-র .kick থেকে পার্থক্য: নম্বর-আর্গ নেয়, আর বট + রুট-ওনারকে সুরক্ষা দেয়।
 * FEE-র হার্ডকোড করা ডেভ-নম্বর সুরক্ষা নেওয়া হয়নি (অন্য বটের নম্বর)।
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
function isBotJid(sock, jid) {
    const target = normalizeDigits(jid);
    if (!target) return false;
    return target === normalizeDigits(sock?.user?.id || '') || target === normalizeDigits(sock?.user?.lid || '');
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
function resolveTarget(message, args) {
    const ctx = getCtx(message);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length > 0) return ctx.mentionedJid[0];
    if (ctx.participant) return ctx.participant;
    const num = normalizeDigits(String((args && args[0]) || ''));
    if (num.length >= 10 && num.length <= 15) return num + '@s.whatsapp.net';
    return '';
}

async function removeCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const target = resolveTarget(message, args);
        if (!target) {
            await reply(sock, chatId, message, fmt('info', MODERATION.usage.noTarget('remove')));
            return;
        }
        const root = normalizeDigits(settings.rootSuperOwner || '');
        if (isBotJid(sock, target) || (root && normalizeDigits(target) === root)) {
            await reply(sock, chatId, message, fmt('warn', 'বটকে বা ওনারকে গ্রুপ থেকে সরানো যাবে না।'));
            return;
        }
        try {
            await sock.groupParticipantsUpdate(chatId, [target], 'remove');
            await reply(sock, chatId, message, fmt('success', '@' + target.split('@')[0] + ' কে গ্রুপ থেকে সরানো হয়েছে।'), { mentions: [target] });
        } catch {
            await reply(sock, chatId, message, fmt('error', 'সরানো যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।'));
        }
    } catch (error) {
        console.error('Error in remove command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('remove')));
    }
}

module.exports = removeCommand;
