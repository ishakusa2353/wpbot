'use strict';
/**
 * Maya M4 — XLICON adapt: .antigst — গ্রুপ-স্ট্যাটাস (groupStatusMessageV2) সুরক্ষা মোড।
 * XLICON উৎস: plugins/antigst.js — XLICON-এ in-memory Map-এ per-chat অন/অফ রাখা
 * হতো (রিস্টার্টে মুছে যেত); Maya-তে lib/index userGroupData.json-এর `antigst`
 * কী-তে per-group স্থায়ীভাবে সংরক্ষিত হয়।
 * মোড: on (স্ট্যাটাস-মেসেজ ধরা হবে) | off (অনুমতি)।
 * নোট: মেসেজ ধরা/মোছার enforcement-হুক main.js-ওয়্যারিংয়ের কাজ (M4-বাইরে);
 * এই কমান্ড শুধু মোড সেট/দেখায় (M1 antistatusmention প্যাটার্ন)।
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
    on: 'গ্রুপ-স্ট্যাটাস মেসেজ ধরা হবে (মোছা/ব্লক — হুক চালু হলে)।',
    off: 'গ্রুপ-স্ট্যাটাস মেসেজ অনুমোদিত।'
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
        const map = store.data && store.data.antigst;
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
        if (!store.data.antigst || typeof store.data.antigst !== 'object') store.data.antigst = {};
        store.data.antigst[chatId] = mode;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(chatId, mode);
    return true;
}
function isEnabled(chatId) {
    return getMode(chatId) === 'on';
}

async function antigstCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = getMode(chatId);
        if (VALID_MODES.includes(value)) {
            if (value === current) {
                await reply(sock, chatId, message, fmt('info', 'অ্যান্টি-গ্রুপ-স্ট্যাটাস ইতিমধ্যে ' + value.toUpperCase() + ' আছে।'));
                return;
            }
            setMode(chatId, value);
            await reply(sock, chatId, message, fmt('success', 'অ্যান্টি-গ্রুপ-স্ট্যাটাস ' + value.toUpperCase() + ' করা হয়েছে।\n' + MODE_DESC[value]));
            return;
        }
        await reply(sock, chatId, message, fmt('info', 'বর্তমান মোড: ' + current.toUpperCase() + '\n\nব্যবহার:\n• `.antigst on` — গ্রুপ-স্ট্যাটাস মেসেজ ধরা হবে\n• `.antigst off` — অনুমতি দাও'));
    } catch (error) {
        console.error('Error in antigst command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('antigst')));
    }
}

antigstCommand.getMode = getMode;
antigstCommand.setMode = setMode;
antigstCommand.isEnabled = isEnabled;
antigstCommand.VALID_MODES = VALID_MODES;
module.exports = antigstCommand;
