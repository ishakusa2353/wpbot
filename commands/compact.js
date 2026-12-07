'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .compact — এই চ্যাটের হিস্ট্রি গুটাও।
 * ধারণা: nanobot `agent/memory.py` (context compaction)।
 * `.compact` → data/chatbot_memory.json থেকে এই চ্যাটের টার্ন তুলে
 * সাম্প্রতিক ২০ টা রেখে বাকিটা সারাংশ + তথ্যে গুটিয়ে
 * data/compacted/<chat>.json-এ সংরক্ষণ করে; গুটিয়ে নেওয়া টার্ন
 * মূল হিস্ট্রি থেকে মুছে ফেলা হয় না (non-destructive)।
 * ওনার-শুধু কমান্ড। ব্র্যান্ড: শুধু Maya/মায়া।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const fs = require('fs');
const path = require('path');
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const dream = require('../lib/mayaDream');
const { atomicWriteJson } = require('../lib/mayaAtomicStore');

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

module.exports = async function (sock, chatId, message) {
    if (!isOwnerSender(message)) {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
        return;
    }
    const all = dream.loadTurnsFromMemoryFile();
    const mine = all.filter((t) => !t.chatId || t.chatId === chatId);
    if (!mine.length) {
        await reply(sock, chatId, message, fmt('warn', 'এই চ্যাটের কোনো হিস্ট্রি পাওয়া যায়নি — গুটানোর মতো কিছু নেই।'));
        return;
    }
    const res = dream.compactTurns(mine, { keepRecent: 20 });
    if (!res.summary) {
        await reply(sock, chatId, message, fmt('info', 'হিস্ট্রি ছোটই আছে (' + res.before + ' টা বার্তা) — গুটানোর দরকার নেই।'));
        return;
    }
    const dir = path.join(dream.resolveDataDir(), 'compacted');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    const safe = String(chatId || 'chat').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const file = path.join(dir, safe + '.json');
    const ok = atomicWriteJson(file, {
        chatId,
        compactedAt: Date.now(),
        before: res.before,
        after: res.after,
        summary: res.summary,
        recent: res.recent
    }, { envelope: true });
    if (!ok) {
        await reply(sock, chatId, message, fmt('error', 'কমপ্যাক্ট ফল সংরক্ষণ করা যায়নি — আবার চেষ্টা করো।'));
        return;
    }
    await reply(sock, chatId, message, fmt('success', '📦 হিস্ট্রি গুটানো হয়েছে।')
        + '\nআগে: ' + res.before + ' টা বার্তা → এখন: ' + res.after + ' টা (সারাংশ + সাম্প্রতিক ' + res.recent.length + ' টা)'
        + '\n' + res.summary.text);
};

module.exports.meta = {
    name: '.compact',
    aliases: [],
    category: 'smart',
    descBengali: 'এই চ্যাটের হিস্ট্রি এখনই গুটাও',
    usage: '.compact',
    perm: 'owner'
};
