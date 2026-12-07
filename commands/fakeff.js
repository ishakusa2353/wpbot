'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .fakeff — নকল Free Fire প্রোফাইল কার্ড (শুধু মজার জন্য)।
 * সম্পূর্ণ লোকাল — কোনো নেটওয়ার্ক, কোনো আসল ডেটা নয়। একই নাম + একই
 * দিনে একই কার্ড আসে (নাম+তারিখ দিয়ে seed করা random), তাই বন্ধুদের
 * সাথে মজা করতে স্থির থাকে। কার্ডের ওপরে-নিচে দুই জায়গায় স্পষ্ট
 * "FAKE / মজার জন্য" ওয়াটারমার্ক — কখনো আসল প্রোফাইল বলে চালানো নয়।
 * ব্যবহার: .fakeff [নাম]
 * সবাই ব্যবহার করতে পারে।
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

const BR_RANKS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Heroic', 'Grandmaster'];
const CS_RANKS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Heroic', 'Master'];

// ছোট string-hash → mulberry32 PRNG (seeded, deterministic)।
function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function pick(rnd, arr) {
    return arr[Math.floor(rnd() * arr.length)];
}
function buildFakeCard(name, date) {
    const d = date instanceof Date ? date : new Date(date);
    const dayKey = Number.isFinite(d.getTime())
        ? d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate()
        : '1970-1-1';
    const rnd = mulberry32(hashSeed(String(name || 'Player') + '|' + dayKey));
    const level = 30 + Math.floor(rnd() * 61); // 30–90
    const likes = 1000 + Math.floor(rnd() * 49001); // 1,000–50,000
    const brRank = pick(rnd, BR_RANKS);
    const csRank = pick(rnd, CS_RANKS);
    const wins = 50 + Math.floor(rnd() * 1951); // 50–2000
    const kd = (1.5 + rnd() * 4.5).toFixed(2); // 1.50–6.00
    const matches = wins + 100 + Math.floor(rnd() * 3000);
    const headshot = (20 + rnd() * 55).toFixed(1); // 20–75%
    return [
        '⚠️ *FAKE / মজার জন্য — এটি আসল Free Fire প্রোফাইল নয়* ⚠️',
        '',
        '🎮 *FREE FIRE — ' + String(name || 'Player') + '*',
        '━━━━━━━━━━━━━━',
        '🆔 লেভেল: ' + level,
        '❤️ লাইক: ' + likes.toLocaleString('en-US'),
        '🏆 BR র‍্যাংক: ' + brRank,
        '⚔️ CS র‍্যাংক: ' + csRank,
        '🎯 ম্যাচ: ' + matches.toLocaleString('en-US'),
        '👑 জয় (Booyah!): ' + wins.toLocaleString('en-US'),
        '💥 K/D: ' + kd,
        '🎯 হেডশট: ' + headshot + '%',
        '━━━━━━━━━━━━━━',
        '⚠️ *FAKE — আসল নয়, শুধু মজার জন্য বানানো*',
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

async function fakeffCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        let name = args.join(' ').trim().slice(0, 30);
        if (!name) {
            const sender = getSender(message);
            name = sender ? sender.split('@')[0].split(':')[0] : 'Player';
        }
        await reply(sock, chatId, message, fmt('info', buildFakeCard(name, new Date())));
    } catch (error) {
        console.error('Error in fakeff command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('fakeff')));
    }
}

fakeffCommand.buildFakeCard = buildFakeCard;
fakeffCommand.hashSeed = hashSeed;
module.exports = fakeffCommand;
module.exports.meta = {
    name: '.fakeff',
    aliases: [],
    category: 'games',
    descBengali: 'নকল FF প্রোফাইল কার্ড (মজার জন্য)',
    usage: '.fakeff [নাম]',
    perm: 'any',
    hidden: false
};
