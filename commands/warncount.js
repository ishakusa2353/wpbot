'use strict';
/**
 * Maya M1 — FEE Groups adapt: .warncount — ইউজারের ওয়ার্নিং-সংখ্যা দেখা।
 * FEE উৎস: plugins/Groups/warncount.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * স্টোর: data/warnings.json (warn.js-র ফরম্যাট) + লিমিট ./setwarncount থেকে।
 * Tier-2 (যেকোনো মেম্বার দেখতে পারে)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const resetwarnCmd = require('./resetwarn');
const setwarncountCmd = require('./setwarncount');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
function resolveTarget(message, args) {
    const ctx = getCtx(message);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length > 0) return ctx.mentionedJid[0];
    if (ctx.participant) return ctx.participant;
    const num = normalizeDigits(String((args && args[0]) || ''));
    if (num.length >= 10 && num.length <= 15) return num + '@s.whatsapp.net';
    return '';
}

async function warncountCommand(sock, chatId, message, argsText) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        const args = getArgs(message, argsText);
        const target = resolveTarget(message, args);
        if (!target) {
            await reply(sock, chatId, message, fmt('info', MODERATION.usage.checkWarnings));
            return;
        }
        const warnings = resetwarnCmd.readWarnings();
        const count = (warnings[chatId] && warnings[chatId][target]) || 0;
        const limit = setwarncountCmd.getWarnLimit(chatId);
        await reply(sock, chatId, message, fmt('info', '@' + target.split('@')[0] + ' এর ওয়ার্নিং: ' + count + '/' + limit + '।'), { mentions: [target] });
    } catch (error) {
        console.error('Error in warncount command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('warncount')));
    }
}

module.exports = warncountCommand;
