'use strict';
/**
 * Maya M7 — .sider — সবচেয়ে কম সক্রিয় সদস্যদের তালিকা।
 * ধারণা: neoxr/neoxr-bot (MIT) — sider। topmembers.js যে
 * data/messageCount.json ফাইল পড়ে (main.js:3158 হুক বাড়ায়), এটাও সেই
 * একই ফাইল পড়ে — নতুন ট্র্যাকিং নেই।
 * সীমা: শুধু মেসেজ পাঠানো সদস্যদেরই গোনা হয়; একদম ০ মেসেজের সদস্য
 * এই ফাইলে থাকে না, তাই তাদের নাম ধরা যায় না — সেটা উত্তরে স্পষ্ট লেখা।
 * ব্যবহার: .sider [সংখ্যা] (ডিফল্ট ১০)
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const path = require('path');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

let dataFileOverride = null;
function dataFilePath() {
    return dataFileOverride || path.join(__dirname, '..', 'data', 'messageCount.json');
}
function loadCounts() {
    try {
        const raw = fs.readFileSync(dataFilePath(), 'utf8');
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
}
function phoneOf(jid) {
    const d = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 13 && d.startsWith('880')) return '+' + d;
    if (d.length === 11 && d.startsWith('01')) return '+88' + d;
    return d ? '+' + d : String(jid || '');
}
// { jid: count } → সবচেয়ে কম count-এর N জন (count > 0)।
function leastActive(groupCounts, limit) {
    return Object.entries(groupCounts || {})
        .filter(([, c]) => Number(c) > 0)
        .map(([jid, count]) => ({ jid, count: Number(count) }))
        .sort((a, b) => a.count - b.count || String(a.jid).localeCompare(String(b.jid)))
        .slice(0, Math.max(1, Math.min(limit || 10, 30)));
}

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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function siderCommand(sock, chatId, message, argsText) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            return reply(sock, chatId, message, fmt('warn', 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যায়।'));
        }
        const args = getArgs(message, argsText);
        const limit = Math.max(1, Math.min(parseInt(args[0], 10) || 10, 30));
        const counts = loadCounts();
        const groupCounts = counts[chatId] || {};
        const bottom = leastActive(groupCounts, limit);
        if (!bottom.length) {
            return reply(sock, chatId, message, fmt('info', 'এই গ্রুপে এখনো মেসেজ-গণনার তথ্য নেই। কেউ মেসেজ পাঠালে তালিকা তৈরি হবে।'));
        }
        let names = {};
        try {
            const meta = await sock.groupMetadata(chatId);
            for (const p of (meta && meta.participants) || []) {
                names[p.id] = p.notify || p.name || '';
            }
        } catch {}
        const lines = bottom.map((e, i) => `${i + 1}. ${names[e.jid] || phoneOf(e.jid)} — ${e.count}টি মেসেজ`);
        const text = [
            fmt('info', `সবচেয়ে কম সক্রিয় সদস্য (শেষ ${limit} জন)`),
            '',
            ...lines,
            '',
            'নোট: একদম ০ মেসেজ পাঠানো সদস্যদের এই তালিকায় ধরা যায় না — তাদের গণনা সংরক্ষিত হয় না।'
        ].join('\n');
        return reply(sock, chatId, message, text);
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'সাইডার তালিকা বের করা যায়নি।')); } catch {}
    }
}

siderCommand.meta = {
    name: 'sider',
    aliases: ['leastactive'],
    category: 'group',
    descBengali: 'গ্রুপে সবচেয়ে কম সক্রিয় সদস্যদের তালিকা দেখানো।',
    usage: '.sider [সংখ্যা]',
    perm: 'any'
};
siderCommand.leastActive = leastActive;
siderCommand.setDataFile = (p) => { dataFileOverride = p; };

module.exports = siderCommand;
