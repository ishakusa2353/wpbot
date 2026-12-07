'use strict';
/**
 * Maya M1 — FEE Groups adapt: .disappearing — গ্রুপে ডিসঅ্যাপিয়ারিং মেসেজ টাইমার।
 * FEE উৎস: plugins/Groups/gctools.js ('disappearing' আইটেম) (ESM) — লজিক নেওয়া,
 * Maya শেল নতুন (CJS)। .gctools disappearing সাব-কমান্ড এখানেই ডেলিগেট করে।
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
    const clean = t.replace(/^[✅❌⚠️ℹ️📌⏰]\s*/u, '');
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

const DURATION_MAP = {
    off: 0, '0': 0, no: 0, none: 0, disable: 0, bondho: 0,
    '24h': 86400, '24': 86400, '1d': 86400, day: 86400,
    '7d': 604800, '7': 604800, week: 604800, '1w': 604800,
    '90d': 7776000, '90': 7776000, '3m': 7776000, month: 7776000
};
const DURATION_LABEL = { 0: 'বন্ধ', 86400: '২৪ ঘণ্টা', 604800: '৭ দিন', 7776000: '৯০ দিন' };
function usageText() {
    return 'ডিসঅ্যাপিয়ারিং মেসেজ — সময় বেছে নাও:\n\n• .disappearing off — বন্ধ\n• .disappearing 24h — ২৪ ঘণ্টা পর মুছে যাবে\n• .disappearing 7d — ৭ দিন পর মুছে যাবে\n• .disappearing 90d — ৯০ দিন পর মুছে যাবে';
}
async function setDisappearing(sock, chatId, message, arg) {
    const key = String(arg || '').trim().toLowerCase();
    if (!(key in DURATION_MAP)) {
        await reply(sock, chatId, message, fmt('info', usageText()));
        return false;
    }
    const seconds = DURATION_MAP[key];
    await sock.groupToggleEphemeral(chatId, seconds);
    await reply(sock, chatId, message, fmt('success', 'ডিসঅ্যাপিয়ারিং মেসেজ সেট করা হয়েছে: ' + DURATION_LABEL[seconds] + '।'));
    return true;
}

async function disappearingCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        await setDisappearing(sock, chatId, message, args[0]);
    } catch (error) {
        console.error('Error in disappearing command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('disappearing')));
    }
}

disappearingCommand.setDisappearing = setDisappearing;
disappearingCommand.DURATION_MAP = DURATION_MAP;
disappearingCommand.usageText = usageText;
module.exports = disappearingCommand;
