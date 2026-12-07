'use strict';
/**
 * Maya M1 — FEE Groups adapt: .setwarncount — গ্রুপের ওয়ার্ন-লিমিট সেট করা।
 * FEE উৎস: plugins/Groups/setwarncount.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * স্টোর: lib/index userGroupData.json-এর `warnLimits` কী (gitignored, .bak-সহ)।
 * ডিফল্ট ৩ (commands/warn.js-র হার্ডকোড করা ৩-এর সমান)।
 * নোট: warn.js-কে এই লিমিট পড়তে শেখানো ওয়্যারিংয়ের কাজ (M1-বাইরে)।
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

const DEFAULT_WARN_LIMIT = 3;
const MIN_WARN_LIMIT = 1;
const MAX_WARN_LIMIT = 10;
// lib/index লোড না হলে (টেস্ট-বিচ্ছিন্নতা) মেমরি-ফলব্যাক।
const memoryFallback = new Map();
function loadStore() {
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}
function getWarnLimit(chatId) {
    const store = loadStore();
    if (store) {
        const map = store.data && store.data.warnLimits;
        const v = map ? map[chatId] : undefined;
        const n = parseInt(v, 10);
        return Number.isInteger(n) && n >= MIN_WARN_LIMIT && n <= MAX_WARN_LIMIT ? n : DEFAULT_WARN_LIMIT;
    }
    const v = memoryFallback.get(chatId);
    return Number.isInteger(v) ? v : DEFAULT_WARN_LIMIT;
}
function setWarnLimit(chatId, limit) {
    const n = parseInt(limit, 10);
    if (!Number.isInteger(n) || n < MIN_WARN_LIMIT || n > MAX_WARN_LIMIT) return false;
    const store = loadStore();
    if (store) {
        if (!store.data.warnLimits || typeof store.data.warnLimits !== 'object') store.data.warnLimits = {};
        store.data.warnLimits[chatId] = n;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(chatId, n);
    return true;
}

async function setwarncountCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const current = getWarnLimit(chatId);
        const raw = String(args[0] || '').replace(/\D/g, '');
        if (!raw) {
            await reply(sock, chatId, message, fmt('info', 'এই গ্রুপের বর্তমান ওয়ার্ন-লিমিট: ' + current + '\n\nব্যবহার: .setwarncount <সংখ্যা>\nযেমন: .setwarncount 5\nলিমিটে পৌঁছালে মেম্বার অটো-কিক হয়। (১–১০)'));
            return;
        }
        const num = parseInt(raw, 10);
        if (!Number.isInteger(num) || num < MIN_WARN_LIMIT || num > MAX_WARN_LIMIT) {
            await reply(sock, chatId, message, fmt('error', '১ থেকে ১০-এর মধ্যে একটি সংখ্যা দাও।'));
            return;
        }
        if (num === current) {
            await reply(sock, chatId, message, fmt('info', 'ওয়ার্ন-লিমিট ইতিমধ্যে ' + current + ' আছে।'));
            return;
        }
        setWarnLimit(chatId, num);
        await reply(sock, chatId, message, fmt('success', 'ওয়ার্ন-লিমিট ' + num + ' করা হয়েছে। এখন ' + num + 'টি ওয়ার্নিং পেলেই মেম্বার অটো-কিক হবে।'));
    } catch (error) {
        console.error('Error in setwarncount command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('setwarncount')));
    }
}

setwarncountCommand.getWarnLimit = getWarnLimit;
setwarncountCommand.setWarnLimit = setWarnLimit;
setwarncountCommand.DEFAULT_WARN_LIMIT = DEFAULT_WARN_LIMIT;
module.exports = setwarncountCommand;
