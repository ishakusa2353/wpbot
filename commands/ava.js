'use strict';
/**
 * Maya M7 — .ava — কারো প্রোফাইল ছবি (avatar) দেখানো।
 * ধারণা: neoxr/neoxr-bot (MIT) — ava। sock.profilePictureUrl (character.js-এ
 * প্রমাণিত প্যাটার্ন)। চাবি লাগে না।
 * ব্যবহার: .ava (নিজের) | .ava @কেউ | রিপ্লাই করে .ava | .ava 01XXXXXXXXX
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// রিপ্লাই → মেনশন → আর্গুমেন্ট নম্বর → নিজে। টেস্টে ব্যবহারযোগ্য pure অংশ।
function resolveTargetJid(message, args) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    if (ctx.participant) return String(ctx.participant);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    const num = normalizeDigits(args && args[0] ? args[0] : '');
    if (num) return num + '@s.whatsapp.net';
    return getSender(message);
}

async function avaCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const target = resolveTargetJid(message, args);
        if (!target) {
            await reply(sock, chatId, message, fmt('warn', 'যার ছবি দেখতে চান তাকে রিপ্লাই/মেনশন করুন বা নম্বর দিন: `.ava 01XXXXXXXXX`'));
            return;
        }
        let url = '';
        try {
            url = await sock.profilePictureUrl(target, 'image');
        } catch {
            url = '';
        }
        if (!url) {
            await reply(sock, chatId, message, fmt('warn', 'এই নম্বরের প্রোফাইল ছবি পাওয়া যায়নি (ছবি নেই বা প্রাইভেসি বন্ধ)।'));
            return;
        }
        const num = normalizeDigits(target);
        const caption = num ? `প্রোফাইল ছবি — +${num}` : 'প্রোফাইল ছবি';
        await sock.sendMessage(chatId, { image: { url }, caption }, { quoted: message });
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'প্রোফাইল ছবি আনতে সমস্যা হয়েছে।')); } catch {}
    }
}

avaCommand.meta = {
    name: 'ava',
    aliases: ['avatar', 'pp'],
    category: 'tools',
    descBengali: 'কারো প্রোফাইল ছবি দেখানো (রিপ্লাই/মেনশন/নম্বর)।',
    usage: '.ava | .ava @কেউ | .ava 01XXXXXXXXX',
    perm: 'any'
};
avaCommand.resolveTargetJid = resolveTargetJid;

module.exports = avaCommand;
