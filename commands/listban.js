'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .listban — ব্যান-তালিকা দেখো (data/banned.json)।
 * ban.js যে ফাইলে লেখে, এখানে সেই ফাইলই পড়া হয় — স্কিমা: JID স্ট্রিংয়ের
 * অ্যারে (isBanned.js / ban.js-এর সাথে অভিন্ন)। শুধু পড়া হয়, কখনো লেখা নয়।
 * গেট: ওনার (DM-তে sudo/ওনার) অথবা গ্রুপ অ্যাডমিন — ban.js-এর গেটের আয়না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const path = require('path');
const isAdmin = require('../lib/isAdmin');
const { isSudo } = require('../lib/index');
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
function getBannedFilePath() {
    if (process.env.MAYA_BANNED_FILE) return process.env.MAYA_BANNED_FILE;
    return path.join(__dirname, '..', 'data', 'banned.json');
}
// data/banned.json: JID স্ট্রিংয়ের অ্যারে। অন্য আকৃতি পেলে খালি ধরা হয়
// (কখনো ক্র্যাশ নয় — ফাইল ভাঙা থাকলে তালিকা খালি দেখাবে)।
function loadBannedList() {
    try {
        const raw = fs.readFileSync(getBannedFilePath(), 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
    } catch {
        return [];
    }
}
function phoneOf(jid) {
    const s = String(jid || '').split('@')[0].split(':')[0];
    return s || String(jid || '');
}

async function listbanCommand(sock, chatId, message) {
    try {
        const isGroup = String(chatId || '').endsWith('@g.us');
        if (isGroup) {
            const senderId = getSender(message);
            let r = null;
            try { r = await isAdmin(sock, chatId, senderId); } catch { r = null; }
            if (!r || !r.isBotAdmin) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin));
                return;
            }
            if (!r.isSenderAdmin && !isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin));
                return;
            }
        } else {
            let sudo = false;
            try { sudo = await isSudo(getSender(message)); } catch { sudo = false; }
            if (!message.key.fromMe && !sudo && !isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('warn', MODERATION.gate.dmOwner));
                return;
            }
        }

        const list = loadBannedList();
        if (list.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'ব্যান তালিকা খালি — কেউ ব্যান নেই।'));
            return;
        }
        const lines = list.map((jid, i) => (i + 1) + '. @' + phoneOf(jid));
        const text = '🚫 *ব্যান তালিকা* (' + list.length + ' জন)\n\n' + lines.join('\n')
            + '\n\nআনব্যান করতে: `.unban @নম্বর`\n\n' + BRAND_FOOTER_TEXT;
        await reply(sock, chatId, message, fmt('info', text), { mentions: list });
    } catch (error) {
        console.error('Error in listban command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('listban')));
    }
}

listbanCommand.loadBannedList = loadBannedList;
listbanCommand.getBannedFilePath = getBannedFilePath;
module.exports = listbanCommand;
module.exports.meta = {
    name: '.listban',
    aliases: [],
    category: 'group',
    descBengali: 'ব্যান করা ইউজারের তালিকা দেখো',
    usage: '.listban',
    perm: 'admin',
    hidden: false
};
