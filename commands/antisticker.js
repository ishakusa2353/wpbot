'use strict';
/**
 * Maya — .antisticker — গ্রুপে স্টিকার পাঠালে মুছে দাও।
 * মোড per-group userGroupData.json-এ `antisticker` কী-তে থাকে (antigst
 * প্যাটার্ন)। Enforcement: main.js handleSingleMessage-এর ব্যাকগ্রাউন্ড
 * প্রোটেকশন ব্লক → handleStickerMessage। শুধু স্টিকার-মেসেজ ধরে —
 * ছবি/ভিডিও এর আওতায় নয় (.antimedia দেখো)।
 * নিয়ম: কমান্ড-ক্যাপশনযুক্ত মেসেজ (`.` দিয়ে শুরু) মোছা হয় না;
 * ওনার/অ্যাডমিনের স্টিকার মোছা হয় না; বট অ্যাডমিন না হলে মোছা যায় না;
 * মুছে ফেলা নীরবে হয় (প্রতি মেসেজে ওয়ার্নিং-স্প্যাম নয়)।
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

const VALID_MODES = ['on', 'off'];
const MODE_DESC = {
    on: 'স্টিকার পাঠালে মুছে দেওয়া হবে (অ্যাডমিন ও ওনার বাদে)।',
    off: 'স্টিকার পাঠানো যাবে।'
};
const memoryFallback = new Map();
function loadStore() {
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}
function getMode(chatId) {
    const store = loadStore();
    if (store) {
        const map = store.data && store.data.antisticker;
        const v = map ? String(map[chatId] || 'off').toLowerCase() : 'off';
        return VALID_MODES.includes(v) ? v : 'off';
    }
    const v = memoryFallback.get(chatId);
    return VALID_MODES.includes(v) ? v : 'off';
}
function setMode(chatId, mode) {
    if (!VALID_MODES.includes(mode)) return false;
    const store = loadStore();
    if (store) {
        if (!store.data.antisticker || typeof store.data.antisticker !== 'object') store.data.antisticker = {};
        store.data.antisticker[chatId] = mode;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(chatId, mode);
    return true;
}
function isEnabled(chatId) {
    return getMode(chatId) === 'on';
}

function hasTargetSticker(message) {
    const m = (message && message.message) || {};
    return Boolean(m.stickerMessage);
}
function isCommandText(message) {
    return getText(message).trim().startsWith('.');
}
function sameJid(a, b) {
    const na = String(a || '').replace(/:\d+(?=@)/, '').toLowerCase();
    const nb = String(b || '').replace(/:\d+(?=@)/, '').toLowerCase();
    if (na && na === nb) return true;
    const da = normalizeDigits(a);
    const db = normalizeDigits(b);
    return Boolean(da && db && da === db);
}
// Pure সিদ্ধান্ত (টেস্টের জন্য): এই স্টিকার-মেসেজ মুছবে কি না।
function shouldDelete({ enabled, isOwner, isSenderAdmin, isBotAdmin, hasSticker, isCommand }) {
    if (!enabled) return false;
    if (!hasSticker) return false;
    if (isCommand) return false;
    if (isOwner) return false;
    if (isSenderAdmin) return false;
    if (!isBotAdmin) return false;
    return true;
}

// main.js ব্যাকগ্রাউন্ড প্রোটেকশন ব্লক থেকে ডাকা হয়। মুছলে true।
async function handleStickerMessage(sock, chatId, message, senderId) {
    try {
        if (!isEnabled(chatId)) return false;
        if (!sock || typeof sock.sendMessage !== 'function') return false;
        if (!message || !message.key || !message.key.id) return false;
        if (message.key.fromMe) return false;
        const hasSticker = hasTargetSticker(message);
        if (!hasSticker) return false;
        if (isCommandText(message)) return false;
        if (isOwnerSender(message)) return false;
        let meta = null;
        try { meta = await sock.groupMetadata(chatId); } catch { meta = null; }
        const list = Array.isArray(meta?.participants) ? meta.participants : [];
        const sender = senderId || getSender(message);
        const selfJid = String((sock.user && sock.user.id) || '');
        const findEntry = (jid) => list.find((p) => sameJid(typeof p === 'string' ? p : p?.id, jid));
        const senderEntry = findEntry(sender);
        const botEntry = findEntry(selfJid);
        const isSenderAdmin = senderEntry && typeof senderEntry === 'object'
            ? (senderEntry.admin === 'admin' || senderEntry.admin === 'superadmin') : false;
        const isBotAdmin = botEntry && typeof botEntry === 'object'
            ? (botEntry.admin === 'admin' || botEntry.admin === 'superadmin') : false;
        if (!shouldDelete({ enabled: true, isOwner: false, isSenderAdmin, isBotAdmin, hasSticker: true, isCommand: false })) return false;
        await sock.sendMessage(chatId, { delete: message.key });
        return true;
    } catch (error) {
        console.error('[antisticker] delete failed:', error && error.message);
        return false;
    }
}

async function antistickerCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = getMode(chatId);
        if (VALID_MODES.includes(value)) {
            if (value === current) {
                await reply(sock, chatId, message, fmt('info', 'অ্যান্টি-স্টিকার ইতিমধ্যে ' + value.toUpperCase() + ' আছে।'));
                return;
            }
            setMode(chatId, value);
            await reply(sock, chatId, message, fmt('success', 'অ্যান্টি-স্টিকার ' + value.toUpperCase() + ' করা হয়েছে।\n' + MODE_DESC[value]));
            return;
        }
        await reply(sock, chatId, message, fmt('info', 'বর্তমান মোড: ' + current.toUpperCase() + '\n\nব্যবহার:\n• `.antisticker on` — স্টিকার মুছে দাও\n• `.antisticker off` — অনুমতি দাও'));
    } catch (error) {
        console.error('Error in antisticker command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('antisticker')));
    }
}

antistickerCommand.getMode = getMode;
antistickerCommand.setMode = setMode;
antistickerCommand.isEnabled = isEnabled;
antistickerCommand.shouldDelete = shouldDelete;
antistickerCommand.hasTargetSticker = hasTargetSticker;
antistickerCommand.handleStickerMessage = handleStickerMessage;
antistickerCommand.VALID_MODES = VALID_MODES;
module.exports = antistickerCommand;
module.exports.meta = {
    name: '.antisticker',
    aliases: [],
    category: 'group',
    descBengali: 'গ্রুপে স্টিকার পাঠানো বন্ধ করো',
    usage: '.antisticker on|off',
    perm: 'admin',
    hidden: false
};
