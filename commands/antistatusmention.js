'use strict';
/**
 * Maya M1 — FEE Groups adapt: .antistatusmention — স্ট্যাটাস-মেনশন সুরক্ষা মোড।
 * FEE উৎস: plugins/Groups/antistatusmention.js + features/antistatusmention.js
 * (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * মোড: off (অনুমতি) | warn (মুছে + ওয়ার্ন) | kick (মুছে + সাথে সাথে কিক)।
 * স্টোর: lib/index userGroupData.json-এর `antistatusmention` কী (gitignored, .bak-সহ)।
 * নোট: মেসেজ ধরা/মোছার enforcement-হুক main.js-ওয়্যারিংয়ের কাজ (M1-বাইরে);
 * এই কমান্ড শুধু মোড সেট/দেখায়। warn-মোডে ওয়ার্ন-লিমিট .setwarncount-এর।
 * Tier-1 (গ্রুপ অ্যাডমিন; ওনার-বাইপাস)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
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

const VALID_MODES = ['off', 'warn', 'kick'];
const MODE_DESC = {
    off: 'স্ট্যাটাস-মেনশন অনুমোদিত।',
    warn: 'স্ট্যাটাস-মেনশন মুছে ফেলা হবে + ইউজারকে ওয়ার্ন দেওয়া হবে। লিমিটে পৌঁছালে অটো-কিক।',
    kick: 'স্ট্যাটাস-মেনশন দিলেই সাথে সাথে কিক।'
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
        const map = store.data && store.data.antistatusmention;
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
        if (!store.data.antistatusmention || typeof store.data.antistatusmention !== 'object') store.data.antistatusmention = {};
        store.data.antistatusmention[chatId] = mode;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(chatId, mode);
    return true;
}

async function antistatusmentionCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = getMode(chatId);
        if (VALID_MODES.includes(value)) {
            if (value === current) {
                await reply(sock, chatId, message, fmt('info', 'অ্যান্টি-স্ট্যাটাস-মেনশন ইতিমধ্যে ' + value.toUpperCase() + ' আছে।'));
                return;
            }
            setMode(chatId, value);
            await reply(sock, chatId, message, fmt('success', 'অ্যান্টি-স্ট্যাটাস-মেনশন ' + value.toUpperCase() + ' করা হয়েছে।\n' + MODE_DESC[value]));
            return;
        }
        const limit = setwarncountCmd.getWarnLimit(chatId);
        await reply(sock, chatId, message, fmt('info', 'বর্তমান মোড: ' + current.toUpperCase() + '\nওয়ার্ন-লিমিট: ' + limit + ' (.setwarncount দিয়ে বদলাও)\n\nব্যবহার:\n• .antistatusmention off — অনুমতি দাও\n• .antistatusmention warn — মুছে + ওয়ার্ন দাও\n• .antistatusmention kick — মুছে + সাথে সাথে কিক'));
    } catch (error) {
        console.error('Error in antistatusmention command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('antistatusmention')));
    }
}

antistatusmentionCommand.getMode = getMode;
antistatusmentionCommand.setMode = setMode;
antistatusmentionCommand.VALID_MODES = VALID_MODES;
module.exports = antistatusmentionCommand;
