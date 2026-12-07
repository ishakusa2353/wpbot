'use strict';
/**
 * Maya M7 — .wame — কারো WhatsApp চ্যাট লিংক (wa.me) বানানো।
 * ধারণা: neoxr/neoxr-bot (MIT) — wame। শুধু স্ট্রিং তৈরি, চাবি লাগে না।
 * ব্যবহার: .wame (নিজের) | .wame @কেউ | রিপ্লাই করে .wame | .wame 01XXXXXXXXX [মেসেজ]
 * LID টার্গেট হলে lidMapping দিয়ে নম্বর বের করার চেষ্টা করা হয়; না পারলে
 * সত্যিটা জানিয়ে দেওয়া হয় (বানানো লিংক দেওয়া হয় না)।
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
function resolveTargetJid(message, args) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    if (ctx.participant) return String(ctx.participant);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    const num = normalizeDigits(args && args[0] ? args[0] : '');
    if (num) return num + '@s.whatsapp.net';
    return getSender(message);
}
function withTimeout(promise, ms, fallback = null) {
    let timer = null;
    const t = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise).catch(() => fallback), t])
        .finally(() => { if (timer) clearTimeout(timer); });
}
// LID → ফোন নম্বর (isOwner.js:575 প্যাটার্ন)। না পারলে ''।
async function resolveLidToPhone(sock, lid) {
    try {
        const mapping = sock?.signalRepository?.lidMapping;
        if (mapping && typeof mapping.getPNForLID === 'function') {
            const pn = await withTimeout(mapping.getPNForLID(lid), 4000, '');
            return normalizeDigits(String(pn || ''));
        }
    } catch {}
    return '';
}
function buildWaMeLink(digits, prefilledText) {
    const num = normalizeDigits(digits);
    if (!num) return '';
    let link = `https://wa.me/${num}`;
    const txt = String(prefilledText || '').trim();
    if (txt) link += `?text=${encodeURIComponent(txt)}`;
    return link;
}

async function wameCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const target = resolveTargetJid(message, args);
        if (!target) {
            await reply(sock, chatId, message, fmt('warn', 'যার লিংক চান তাকে রিপ্লাই/মেনশন করুন বা নম্বর দিন: `.wame 01XXXXXXXXX`'));
            return;
        }
        let digits = normalizeDigits(target);
        if (!digits && String(target).toLowerCase().includes('@lid')) {
            digits = await resolveLidToPhone(sock, target);
        }
        if (!digits) {
            await reply(sock, chatId, message, fmt('warn', 'এই পরিচয় থেকে ফোন নম্বর বের করা যায়নি, তাই wa.me লিংক বানানো যাচ্ছে না।'));
            return;
        }
        // আর্গুমেন্টে নম্বর থাকলে বাকিটুকু প্রিফিল মেসেজ; নম্বর না থাকলে সবটুকু।
        const numArg = normalizeDigits(args[0] || '') ? 1 : 0;
        const prefilled = args.slice(numArg).join(' ');
        const link = buildWaMeLink(digits, prefilled);
        await reply(sock, chatId, message, fmt('info', `WhatsApp লিংক — +${digits}\n${link}`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'লিংক বানাতে সমস্যা হয়েছে।')); } catch {}
    }
}

wameCommand.meta = {
    name: 'wame',
    aliases: ['wa'],
    category: 'tools',
    descBengali: 'কারো WhatsApp চ্যাট লিংক (wa.me) বানানো।',
    usage: '.wame | .wame @কেউ | .wame 01XXXXXXXXX [মেসেজ]',
    perm: 'any'
};
wameCommand.resolveTargetJid = resolveTargetJid;
wameCommand.buildWaMeLink = buildWaMeLink;

module.exports = wameCommand;
