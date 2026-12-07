'use strict';
/**
 * Maya — .antipromote — গ্রুপে কাউকে প্রমোট করলে আবার ডিমোট করে দাও।
 * মোড per-group userGroupData.json-এ `antipromote` কী-তে থাকে (antigst
 * প্যাটার্ন)। Enforcement: main.js handleGroupParticipantUpdate-এর
 * 'promote' শাখা → handlePromoteEvent (index.js group-participants.update
 * থেকে আসে)।
 * নিয়ম: ওনার প্রমোট করলে কিছু করা হয় না (ওনারের সিদ্ধান্তই চূড়ান্ত);
 * বট অ্যাডমিন না হলে কিছু করা যায় না; বট নিজে প্রমোট হলে নিজেকে
 * ডিমোট করা হয় না (নিজের অ্যাডমিনশিপ রক্ষা পায়)।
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
function isOwnerJid(jid) {
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(jid) === root;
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
    on: 'কাউকে প্রমোট করলে বট আবার ডিমোট করে দেবে।',
    off: 'প্রমোট করা যাবে (বট কিছু করবে না)।'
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
        const map = store.data && store.data.antipromote;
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
        if (!store.data.antipromote || typeof store.data.antipromote !== 'object') store.data.antipromote = {};
        store.data.antipromote[chatId] = mode;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(chatId, mode);
    return true;
}
function isEnabled(chatId) {
    return getMode(chatId) === 'on';
}

// Pure সিদ্ধান্ত (টেস্টের জন্য): এই ইউজারকে আবার ডিমোট করবে কি না।
function shouldRedemote({ enabled, isBotAdmin, isAuthorOwner, isSelf }) {
    if (!enabled) return false;
    if (!isBotAdmin) return false;
    if (isAuthorOwner) return false;
    if (isSelf) return false;
    return true;
}
function sameJid(a, b) {
    const na = String(a || '').replace(/:\d+(?=@)/, '').toLowerCase();
    const nb = String(b || '').replace(/:\d+(?=@)/, '').toLowerCase();
    if (na && na === nb) return true;
    const da = normalizeDigits(a);
    const db = normalizeDigits(b);
    return Boolean(da && db && da === db);
}

// main.js handleGroupParticipantUpdate ('promote') থেকে ডাকা হয়।
async function handlePromoteEvent(sock, groupId, participants, author) {
    try {
        if (!isEnabled(groupId)) return 0;
        if (!sock || typeof sock.groupParticipantsUpdate !== 'function') return 0;
        if (!Array.isArray(participants) || participants.length === 0) return 0;
        let meta = null;
        try { meta = await sock.groupMetadata(groupId); } catch { meta = null; }
        const list = Array.isArray(meta?.participants) ? meta.participants : [];
        const selfJid = String((sock.user && sock.user.id) || '');
        const botEntry = list.find((p) => sameJid(typeof p === 'string' ? p : p?.id, selfJid));
        const botAdmin = botEntry && typeof botEntry === 'object' ? (botEntry.admin === 'admin' || botEntry.admin === 'superadmin') : false;
        const authorOwner = Boolean(author) && isOwnerJid(author);
        let handled = 0;
        for (const raw of participants) {
            const jid = typeof raw === 'string' ? raw : (raw?.id || raw?.jid || '');
            if (!jid) continue;
            if (!shouldRedemote({ enabled: true, isBotAdmin: botAdmin, isAuthorOwner: authorOwner, isSelf: sameJid(jid, selfJid) })) continue;
            try {
                await sock.groupParticipantsUpdate(groupId, [jid], 'demote');
                handled++;
            } catch (error) {
                console.error('[antipromote] redemote failed:', jid, error && error.message);
            }
        }
        return handled;
    } catch (error) {
        console.error('[antipromote] handlePromoteEvent failed:', error && error.message);
        return 0;
    }
}

async function antipromoteCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = getMode(chatId);
        if (VALID_MODES.includes(value)) {
            if (value === current) {
                await reply(sock, chatId, message, fmt('info', 'অ্যান্টি-প্রমোট ইতিমধ্যে ' + value.toUpperCase() + ' আছে।'));
                return;
            }
            setMode(chatId, value);
            await reply(sock, chatId, message, fmt('success', 'অ্যান্টি-প্রমোট ' + value.toUpperCase() + ' করা হয়েছে।\n' + MODE_DESC[value]));
            return;
        }
        await reply(sock, chatId, message, fmt('info', 'বর্তমান মোড: ' + current.toUpperCase() + '\n\nব্যবহার:\n• `.antipromote on` — প্রমোট হলে আবার ডিমোট\n• `.antipromote off` — বন্ধ'));
    } catch (error) {
        console.error('Error in antipromote command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('antipromote')));
    }
}

antipromoteCommand.getMode = getMode;
antipromoteCommand.setMode = setMode;
antipromoteCommand.isEnabled = isEnabled;
antipromoteCommand.shouldRedemote = shouldRedemote;
antipromoteCommand.handlePromoteEvent = handlePromoteEvent;
antipromoteCommand.VALID_MODES = VALID_MODES;
module.exports = antipromoteCommand;
module.exports.meta = {
    name: '.antipromote',
    aliases: [],
    category: 'group',
    descBengali: 'প্রমোট হলে আবার ডিমোট করো',
    usage: '.antipromote on|off',
    perm: 'admin',
    hidden: false
};
