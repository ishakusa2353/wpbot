'use strict';
/**
 * Maya M1 — FEE Groups adapt: .promoteall — সব সাধারণ মেম্বারকে অ্যাডমিন করা।
 * FEE উৎস: plugins/Groups/promoteall.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ব্যাচ: ৫ জন করে। সতর্কতা: পুরো গ্রুপ অ্যাডমিন হয়ে যায় — অ্যাডমিনই দায়ী।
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
function participantJid(p) {
    return (p && (p.id || p.phoneNumber || p.lid)) || '';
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function promoteAllCommand(sock, chatId, message) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const meta = await sock.groupMetadata(chatId);
        const participants = (meta && meta.participants) || [];
        const targets = participants
            .filter((p) => p.admin !== 'admin' && p.admin !== 'superadmin')
            .map((p) => participantJid(p))
            .filter(Boolean);
        if (targets.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'সবাই ইতিমধ্যে অ্যাডমিন — প্রমোট করার মতো কেউ নেই।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', targets.length + ' জন মেম্বারকে প্রমোট করা হচ্ছে…'));
        let promoted = 0;
        for (let i = 0; i < targets.length; i += 5) {
            const batch = targets.slice(i, i + 5);
            try {
                await sock.groupParticipantsUpdate(chatId, batch, 'promote');
                promoted += batch.length;
            } catch {}
            if (i + 5 < targets.length) await sleep(1500);
        }
        await reply(sock, chatId, message, fmt('success', promoted + ' জন মেম্বারকে অ্যাডমিন করা হয়েছে।'));
    } catch (error) {
        console.error('Error in promoteall command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('promoteall')));
    }
}

module.exports = promoteAllCommand;
