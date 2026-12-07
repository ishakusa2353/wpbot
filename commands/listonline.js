'use strict';
/**
 * Maya M1 — FEE Groups adapt: .listonline — গ্রুপে এখন কারা অনলাইন আছে দেখা।
 * FEE উৎস: plugins/Groups/listonline.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * সীমা: WhatsApp শুধু সাবস্ক্রাইব করা কন্ট্যাক্টের presence জানায়; Maya-তে
 * presence-ফিড (main.js হুক → global map) এখনো ওয়্যার করা হয়নি — ফিড না
 * থাকলে সৎভাবে "তথ্য নেই" জানানো হয়, ভুয়া তালিকা বানানো হয় না।
 * Tier-2 (যেকোনো মেম্বার)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readPresence(jid) {
    // ১) ভবিষ্যৎ main.js হুকের ফিড (global map) ২) Baileys in-memory store।
    try {
        const map = global.__MAYA_PRESENCE_MAP__;
        if (map && typeof map.get === 'function') {
            const d = map.get(jid);
            if (d) return d;
        }
    } catch {}
    return null;
}
function isOnlinePresence(d) {
    if (!d || typeof d !== 'object') return false;
    const presence = d.lastKnownPresence || d.presence || '';
    if (presence !== 'available' && presence !== 'composing' && presence !== 'recording') return false;
    const ts = d.timestamp || d.updatedAt || 0;
    if (!ts) return true;
    return (Date.now() - ts) < 120000;
}

async function listonlineCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        const meta = await sock.groupMetadata(chatId);
        const participants = (meta && meta.participants) || [];
        const jids = participants
            .slice(0, 25)
            .map((p) => (p && (p.phoneNumber || p.id)) || '')
            .filter((j) => j && !j.endsWith('@lid'));
        for (const jid of jids) {
            try { if (typeof sock.presenceSubscribe === 'function') await sock.presenceSubscribe(jid); } catch {}
        }
        await sleep(listonlineCommand.waitMs);
        const online = jids.filter((jid) => isOnlinePresence(readPresence(jid)));
        const hasFeed = Boolean(global.__MAYA_PRESENCE_MAP__) || Boolean(sock?.store?.presences);
        if (!hasFeed) {
            await reply(sock, chatId, message, fmt('info', 'অনলাইন-তথ্য এখন পাওয়া যাচ্ছে না — presence-ফিড এখনো চালু হয়নি। পরে আবার চেষ্টা করো।'));
            return;
        }
        if (online.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'এখন কেউ অনলাইন আছে বলে মনে হচ্ছে না।'));
            return;
        }
        const lines = online.map((jid, i) => '[' + (i + 1) + '] @' + jid.split('@')[0]).join('\n');
        await reply(sock, chatId, message, fmt('info', 'অনলাইন মেম্বার (' + online.length + ' জন):\n' + lines), { mentions: online });
    } catch (error) {
        console.error('Error in listonline command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('listonline')));
    }
}

listonlineCommand.waitMs = 2000;
module.exports = listonlineCommand;
