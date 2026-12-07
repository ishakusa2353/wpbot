'use strict';
/**
 * Maya M1 — FEE Groups adapt: .gctools — গ্রুপ-টুলবক্স ডিসপ্যাচার।
 * FEE উৎস: plugins/Groups/gctools.js (ESM, ৪ আইটেমের অ্যারে) — লজিক নেওয়া,
 * Maya শেল নতুন (CJS)। সাব-কমান্ড: ngc | wabot | disappearing।
 * নোট (ডিডাপ): FEE-র ৪র্থ আইটেম ginfo স্কিপ — Maya-র লাইভ .groupinfo-র
 * হুবহু ডুপ্লিকেট। disappearing সাব-কমান্ড ./disappearing-এ ডেলিগেট করে।
 * ngc/wabot Tier-0 (ওনার-শুধু); disappearing Tier-1 (গ্রুপ অ্যাডমিন)।
 * Baileys-শুধু, চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const disappearingCmd = require('./disappearing');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
function usageText() {
    return 'গ্রুপ টুলবক্স:\n\n• .gctools ngc <নাম> [@মেম্বার] — নতুন গ্রুপ বানানো (ওনার-শুধু)\n• .gctools wabot — WhatsApp AI বটকে গ্রুপে যোগ করা (ওনার-শুধু)\n• .gctools disappearing <off|24h|7d|90d> — ডিসঅ্যাপিয়ারিং টাইমার\n\nগ্রুপের তথ্য দেখতে: .groupinfo';
}

async function gctoolsCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        if (!sub) {
            await reply(sock, chatId, message, fmt('info', usageText()));
            return;
        }
        if (sub === 'ngc') {
            if (!isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.owner));
                return;
            }
            const name = args.slice(1).join(' ').trim();
            if (!name) {
                await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .gctools ngc <গ্রুপের নাম> [@মেম্বার]'));
                return;
            }
            const ctx = getCtx(message);
            const mentioned = (Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : []).filter((j) => j !== sock?.user?.id);
            const group = await sock.groupCreate(name, mentioned);
            const gid = (group && (group.id || group.gid)) || '';
            let link = '';
            if (gid) {
                try {
                    const code = await sock.groupInviteCode(gid);
                    if (code) link = 'https://chat.whatsapp.com/' + code;
                } catch {}
            }
            await reply(sock, chatId, message, fmt('success', 'গ্রুপ বানানো হয়েছে: ' + name + '\nসদস্য যোগ হয়েছে: ' + mentioned.length + (link ? '\nলিংক: ' + link : '')));
            return;
        }
        if (sub === 'wabot') {
            if (!isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.owner));
                return;
            }
            if (!String(chatId || '').endsWith('@g.us')) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
                return;
            }
            if (typeof sock.aiGroupAddBot !== 'function') {
                await reply(sock, chatId, message, fmt('info', 'WhatsApp AI বট যোগ করার ফিচার এই Baileys-সংস্করণে নেই।'));
                return;
            }
            await sock.aiGroupAddBot(chatId);
            await reply(sock, chatId, message, fmt('success', 'WhatsApp AI বটকে গ্রুপে যোগ করা হয়েছে।'));
            return;
        }
        if (sub === 'disappearing') {
            // Tier-1 গেটসহ disappearing-কমান্ডেই ডেলিগেট।
            await disappearingCmd(sock, chatId, message, args.slice(1).join(' '));
            return;
        }
        await reply(sock, chatId, message, fmt('info', usageText()));
    } catch (error) {
        console.error('Error in gctools command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('gctools')));
    }
}

module.exports = gctoolsCommand;
