'use strict';
/**
 * Maya M1 — FEE Groups adapt: .approve-all — সব পেন্ডিং জয়েন-রিকোয়েস্ট অনুমোদন।
 * FEE উৎস: plugins/Groups/approve-all.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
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

async function approveAllCommand(sock, chatId, message) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const pending = await sock.groupRequestParticipantsList(chatId);
        const list = Array.isArray(pending) ? pending : [];
        if (list.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'কোনো পেন্ডিং জয়েন-রিকোয়েস্ট নেই।'));
            return;
        }
        let approved = 0;
        const failed = [];
        for (const p of list) {
            const jid = (p && (p.jid || p.id)) || '';
            if (!jid) continue;
            try {
                await sock.groupRequestParticipantsUpdate(chatId, [jid], 'approve');
                approved += 1;
            } catch { failed.push(jid); }
        }
        if (approved > 0) {
            await reply(sock, chatId, message, fmt('success', approved + 'টি জয়েন-রিকোয়েস্ট অনুমোদন করা হয়েছে।'));
        }
        if (failed.length > 0) {
            await reply(sock, chatId, message, fmt('error', failed.length + 'টি রিকোয়েস্ট অনুমোদন করা যায়নি — আবার চেষ্টা করো।'));
        }
    } catch (error) {
        console.error('Error in approve-all command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('approve-all')));
    }
}

module.exports = approveAllCommand;
