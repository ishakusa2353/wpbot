'use strict';
/**
 * Maya M4 — XLICON adapt: .retag — মেনশন করা / রিপ্লাই করা ইউজারকে আবার ট্যাগ করো।
 * XLICON উৎস: plugins/retag.js — লজিক নেওয়া, শেল নতুন।
 * টার্গেট: মেনশন > রিপ্লাই করা মেসেজের পাঠানোকারী। ট্যাগ শুধু গ্রুপেই কাজ করে।
 * Baileys-শুধু, চাবি লাগে না। গ্রুপের যেকোনো সদস্য ব্যবহার করতে পারে।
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
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function resolveTarget(message) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    if (ctx.participant) return String(ctx.participant);
    return null;
}

async function retagCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        const target = resolveTarget(message);
        if (!target) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.retag @ইউজার` — অথবা কারো মেসেজে রিপ্লাই দিয়ে `.retag`'));
            return;
        }
        const digits = normalizeDigits(target);
        await sock.sendMessage(chatId, {
            text: '@' + digits,
            mentions: [target]
        }, { quoted: message });
    } catch (error) {
        console.error('Error in retag command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('retag')));
    }
}

retagCommand.resolveTarget = resolveTarget;
module.exports = retagCommand;
