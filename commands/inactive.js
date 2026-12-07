'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .inactive — গ্রুপে নিষ্ক্রিয় (মেসেজ-না-পাঠানো) মেম্বার দেখো।
 * ফিড: topmembers মেসেজ-কাউন্ট — main.js:3507-3508 প্রতিটি গ্রুপ-মেসেজে
 * incrementMessageCount ডাকে (ফিড ওয়্যার করা আছে — MANIFEST-এর
 * "DEAD" ধারণা ভুল: topMembers কমান্ড-ফাংশনটি ডিসপ্যাচ হয় না, কিন্তু
 * কাউন্ট-ফিড লাইভ)। কাউন্ট data/messageCount.json-এ জমে।
 * সততা-নোট: কাউন্টে টাইমস্ট্যাম্প নেই, তাই "N দিন ধরে নিষ্ক্রিয়"
 * বলা যায় না — শুধু "গোনা শুরু হওয়ার পর থেকে একটাও মেসেজ পাঠায়নি"
 * বলা হয়, সাথে গোনা শুরুর তারিখ (ফাইলের mtime) দেখানো হয়।
 * শুধু গ্রুপে কাজ করে; যেকোনো মেম্বার দেখতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const path = require('path');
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
function getCountFilePath() {
    if (process.env.MAYA_MESSAGE_COUNT_FILE) return process.env.MAYA_MESSAGE_COUNT_FILE;
    return path.join(__dirname, '..', 'data', 'messageCount.json');
}
// { counts: {jid: n}, sinceMs } — ফাইল না থাকলে/ভাঙা থাকলে খালি।
function loadCounts(chatId) {
    try {
        const fp = getCountFilePath();
        const st = fs.statSync(fp);
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        const groupCounts = (parsed && typeof parsed === 'object' && parsed[chatId]) || {};
        const counts = {};
        for (const [jid, n] of Object.entries(groupCounts)) {
            const num = Number(n);
            if (Number.isFinite(num) && num > 0) counts[jid] = num;
        }
        return { counts, sinceMs: st.mtimeMs };
    } catch {
        return { counts: {}, sinceMs: 0 };
    }
}
function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}
function participantJid(p) {
    if (typeof p === 'string') return normalizeJid(p);
    return normalizeJid(p?.id || p?.jid || '');
}
function phoneOf(jid) {
    return String(jid || '').split('@')[0].split(':')[0];
}
function formatDhaka(ms) {
    if (!ms) return '';
    try {
        return new Date(ms).toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', year: 'numeric' });
    } catch { return ''; }
}
const MAX_LISTED = 20;

async function inactiveCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        let meta = null;
        try { meta = await sock.groupMetadata(chatId); } catch { meta = null; }
        const participants = Array.isArray(meta?.participants) ? meta.participants : [];
        if (participants.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'গ্রুপের মেম্বার-তালিকা পাওয়া যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const { counts, sinceMs } = loadCounts(chatId);
        const totalCounted = Object.keys(counts).length;
        if (totalCounted === 0) {
            await reply(sock, chatId, message, fmt('info',
                'এখনো কোনো মেসেজ গোনা হয়নি — এই গ্রুপে কাউন্ট শুরু হলেই নিষ্ক্রিয় মেম্বার দেখাবে।'));
            return;
        }
        const selfJid = normalizeJid(String((sock && sock.user && sock.user.id) || ''));
        const inactive = [];
        let active = 0;
        for (const p of participants) {
            const jid = participantJid(p);
            if (!jid) continue;
            if (jid === selfJid) continue; // বট নিজে তালিকায় নয়
            if ((counts[jid] || 0) > 0) active++;
            else inactive.push(jid);
        }
        const since = formatDhaka(sinceMs);
        const head = '😴 *নিষ্ক্রিয় মেম্বার* (' + inactive.length + ' জন)\n'
            + 'গোনা শুরু: ' + (since || '—') + ' থেকে\n'
            + 'সক্রিয়: ' + active + ' জন • মোট: ' + participants.length + ' জন\n';
        if (inactive.length === 0) {
            await reply(sock, chatId, message, fmt('info', head + '\nসবাই মেসেজ পাঠিয়েছে — কেউ নিষ্ক্রিয় নয়।\n\n' + BRAND_FOOTER_TEXT));
            return;
        }
        const shown = inactive.slice(0, MAX_LISTED);
        const lines = shown.map((jid, i) => (i + 1) + '. @' + phoneOf(jid));
        let text = head + '\n' + lines.join('\n');
        if (inactive.length > MAX_LISTED) text += '\n…আরও ' + (inactive.length - MAX_LISTED) + ' জন';
        text += '\n\n⚠️ এই তালিকা শুধু মেসেজ-কাউন্টের ভিত্তিতে — কেউ পড়ে কিন্তু লেখে না, সেও নিষ্ক্রিয় দেখাবে।\n\n' + BRAND_FOOTER_TEXT;
        await reply(sock, chatId, message, fmt('info', text), { mentions: shown });
    } catch (error) {
        console.error('Error in inactive command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('inactive')));
    }
}

inactiveCommand.loadCounts = loadCounts;
inactiveCommand.getCountFilePath = getCountFilePath;
inactiveCommand.MAX_LISTED = MAX_LISTED;
module.exports = inactiveCommand;
module.exports.meta = {
    name: '.inactive',
    aliases: [],
    category: 'group',
    descBengali: 'নিষ্ক্রিয় মেম্বারদের তালিকা দেখো',
    usage: '.inactive',
    perm: 'any',
    hidden: false
};
