'use strict';
/**
 * Maya — .greact — গ্রুপ মেসেজে অটো-রিঅ্যাকশন।
 * ডিফল্ট OFF। চালু হলে গ্রুপের প্রতিটি সাধারণ মেসেজে (কমান্ড বাদে)
 * সেট করা ইমোজি দিয়ে রিঅ্যাক্ট করে — তবে প্রতি চ্যাটে সর্বোচ্চ
 * ১টি রিঅ্যাকশন / ৫ সেকেন্ড (স্প্যাম-গার্ড)। মোড per-group
 * userGroupData.json-এ `greact` কী-তে থাকে (chatId → ইমোজি; খালি = OFF)।
 * Enforcement: main.js handleSingleMessage-এর ব্যাকগ্রাউন্ড প্রোটেকশন
 * ব্লক → maybeReact (শুধু গ্রুপে ওয়্যার করা)।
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

const DEFAULT_EMOJI = '❤️';
const MIN_INTERVAL_MS = 5000;
const memoryFallback = new Map();
const lastReactAt = new Map();

function loadStore() {
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}
function getEmoji(chatId) {
    const store = loadStore();
    if (store) {
        const map = store.data && store.data.greact;
        const v = map ? String(map[chatId] || '') : '';
        return v || '';
    }
    return memoryFallback.get(chatId) || '';
}
function setEmoji(chatId, emoji) {
    const store = loadStore();
    if (store) {
        if (!store.data.greact || typeof store.data.greact !== 'object') store.data.greact = {};
        if (emoji) store.data.greact[chatId] = emoji;
        else delete store.data.greact[chatId];
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    if (emoji) memoryFallback.set(chatId, emoji);
    else memoryFallback.delete(chatId);
    return true;
}
function isEnabled(chatId) {
    return Boolean(getEmoji(chatId));
}
function isValidEmoji(raw) {
    if (typeof raw !== 'string') return false;
    const chars = [...raw];
    if (chars.length < 1 || chars.length > 4) return false;
    return /\p{Extended_Pictographic}/u.test(raw);
}

// Pure থ্রটল-সিদ্ধান্ত (টেস্টের জন্য): এই চ্যাটে এখন রিঅ্যাক্ট করবে কি না।
function shouldReactNow(chatId, nowMs) {
    const last = lastReactAt.get(chatId) || 0;
    return (nowMs - last) >= MIN_INTERVAL_MS;
}

// main.js ব্যাকগ্রাউন্ড প্রোটেকশন ব্লক থেকে ডাকা হয়। রিঅ্যাক্ট করলে true।
async function maybeReact(sock, chatId, message) {
    try {
        if (!sock || typeof sock.sendMessage !== 'function') return false;
        if (!message || !message.key || !message.key.id) return false;
        if (message.key.fromMe) return false;
        if (getText(message).trim().startsWith('.')) return false;
        const emoji = getEmoji(chatId);
        if (!emoji) return false;
        const now = Date.now();
        if (!shouldReactNow(chatId, now)) return false;
        lastReactAt.set(chatId, now);
        await sock.sendMessage(chatId, { react: { text: emoji, key: message.key } });
        return true;
    } catch (error) {
        console.error('[greact] react failed:', error && error.message);
        return false;
    }
}

async function greactCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = getEmoji(chatId);
        if (value === 'off') {
            if (!current) {
                await reply(sock, chatId, message, fmt('info', 'অটো-রিঅ্যাকশন ইতিমধ্যে OFF আছে।'));
                return;
            }
            setEmoji(chatId, '');
            await reply(sock, chatId, message, fmt('success', 'অটো-রিঅ্যাকশন OFF করা হয়েছে।'));
            return;
        }
        if (value === 'on') {
            const emoji = String(args[1] || DEFAULT_EMOJI);
            if (!isValidEmoji(emoji)) {
                await reply(sock, chatId, message, fmt('error', 'ইমোজিটি ঠিক নয় — একটি ইমোজি দাও (যেমন ❤️)।'));
                return;
            }
            setEmoji(chatId, emoji);
            await reply(sock, chatId, message, fmt('success',
                'অটো-রিঅ্যাকশন ON — ইমোজি: ' + emoji + '\n(প্রতি চ্যাটে সর্বোচ্চ ১টি রিঅ্যাকশন / ৫ সেকেন্ড)'));
            return;
        }
        await reply(sock, chatId, message, fmt('info',
            'বর্তমান: ' + (current ? 'ON (' + current + ')' : 'OFF')
            + '\n\nব্যবহার:\n• `.greact on [ইমোজি]` — চালু করো (ডিফল্ট ❤️)\n• `.greact off` — বন্ধ করো'));
    } catch (error) {
        console.error('Error in greact command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('greact')));
    }
}

greactCommand.getEmoji = getEmoji;
greactCommand.setEmoji = setEmoji;
greactCommand.isEnabled = isEnabled;
greactCommand.isValidEmoji = isValidEmoji;
greactCommand.shouldReactNow = shouldReactNow;
greactCommand.maybeReact = maybeReact;
greactCommand.MIN_INTERVAL_MS = MIN_INTERVAL_MS;
greactCommand.DEFAULT_EMOJI = DEFAULT_EMOJI;
greactCommand._resetThrottle = () => lastReactAt.clear();
module.exports = greactCommand;
module.exports.meta = {
    name: '.greact',
    aliases: [],
    category: 'group',
    descBengali: 'গ্রুপ মেসেজে অটো-রিঅ্যাকশন',
    usage: '.greact on [ইমোজি]|off',
    perm: 'admin',
    hidden: false
};
