'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .pp / .profilepic — কারো প্রোফাইল ছবি দেখাও।
 * XLICON উৎস: plugins/pp.js — লজিক নেওয়া, শেল নতুন। XLICON-এর forwarded-
 * newsletter কনটেক্সট (120363230794474148@newsletter) বাদ দেওয়া হয়েছে।
 * setpp.js-এর সাথে গুলিয়ে ফেলো না: setpp বটের নিজের ছবি বদলায়, .pp অন্যের
 * (বা নিজের) ছবি এনে দেখায় — আলাদা কাজ।
 * টার্গেট: রিপ্লাই করা মেসেজ > মেনশন > নম্বর আর্গুমেন্ট > নিজে।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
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
function resolveTarget(message, args) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    if (ctx.participant) return String(ctx.participant);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    const digits = normalizeDigits(args[0] || '');
    if (digits) return digits + '@s.whatsapp.net';
    return getSender(message);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function ppCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const target = resolveTarget(message, args);
        if (!target || !String(target).includes('@')) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.pp` (নিজের) / `.pp @ইউজার` / `.pp 01XXXXXXXXX` — অথবা কারো মেসেজে রিপ্লাই দিয়ে `.pp`'));
            return;
        }
        let url = null;
        try {
            url = await sock.profilePictureUrl(target, 'image');
        } catch {}
        if (!url) {
            try { url = await sock.profilePictureUrl(target, 'preview'); } catch {}
        }
        if (!url) {
            await reply(sock, chatId, message, fmt('warn', 'এই ইউজারের প্রোফাইল ছবি পাওয়া যায়নি (ছবি নেই বা প্রাইভেসি সেটিংস)।'));
            return;
        }
        const digits = normalizeDigits(target);
        await sock.sendMessage(chatId, {
            image: { url },
            caption: '👤 @' + digits + '-এর প্রোফাইল ছবি\n\n' + BRAND_FOOTER_TEXT,
            mentions: [target]
        }, { quoted: message });
    } catch (error) {
        console.error('Error in pp command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('pp')));
    }
}

ppCommand.resolveTarget = resolveTarget;
module.exports = ppCommand;
