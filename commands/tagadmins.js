'use strict';
/**
 * Maya M1 — FEE Groups adapt: .tagadmins — গ্রুপের সব অ্যাডমিনকে ট্যাগ করা।
 * FEE উৎস: plugins/Groups/tagadmins.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ব্যবহার: .tagadmins [মেসেজ] — যেমন: .tagadmins সাহায্য দরকার।
 * Tier-2 (যেকোনো মেম্বার অ্যাডমিনদের ডাকতে পারে)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌📢]\s*/u, '');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function tagadminsCommand(sock, chatId, message, argsText) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        const args = getArgs(message, argsText);
        const note = args.join(' ').trim();
        const meta = await sock.groupMetadata(chatId);
        const participants = (meta && meta.participants) || [];
        const mentions = participants
            .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
            .map((p) => (p && (p.phoneNumber || p.id || p.lid)) || '')
            .filter(Boolean);
        if (mentions.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'এই গ্রুপে কোনো অ্যাডমিন পাওয়া যায়নি।'));
            return;
        }
        const lines = mentions.map((id) => '@' + id.split('@')[0]).join('\n');
        await reply(sock, chatId, message, 'অ্যাডমিনদের ডাকা হচ্ছে:\n' + (note ? note + '\n' : '') + lines, { mentions });
    } catch (error) {
        console.error('Error in tagadmins command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('tagadmins')));
    }
}

module.exports = tagadminsCommand;
