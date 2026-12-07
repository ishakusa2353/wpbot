'use strict';
/**
 * Maya — .spk — স্টিকার প্যাক দেখো / পাঠাও।
 * `.spk` — তোমার প্যাকের তালিকা; `.spk <প্যাক>` — পুরো প্যাক পাঠায়
 * (সর্বোচ্চ ১০টি, একটার পর একটা); `.spk <প্যাক> <নম্বর>` — একটি স্টিকার।
 * অন্যের প্যাক নাম দিয়ে চাইলে সেটাও পাঠানো যায় (প্যাক পাবলিক-পড়া)।
 * শেয়ার্ড লজিক: lib/mayaStickerPack.js।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const spk = require('../lib/mayaStickerPack');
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
function baseDir() {
    return process.env.MAYA_STICKERPACK_DIR || spk.defaultBaseDir();
}

async function spkCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sender = getSender(message);
        const name = String(args[0] || '').toLowerCase();
        if (!name) {
            const packs = spk.listPacks(baseDir(), sender);
            if (packs.length === 0) {
                await reply(sock, chatId, message, fmt('info',
                    'তোমার কোনো স্টিকার প্যাক নেই।\n\nবানাতে: স্টিকারে রিপ্লাই দিয়ে `.addspk <প্যাকের নাম>`'));
                return;
            }
            const lines = packs.map((p, i) => (i + 1) + '. `' + p.name + '` — ' + p.count + 'টি স্টিকার');
            await reply(sock, chatId, message, fmt('info',
                '📦 *তোমার স্টিকার প্যাক* (' + packs.length + 'টি)\n\n' + lines.join('\n')
                + '\n\nপাঠাতে: `.spk <প্যাকের নাম>`\nমুছতে: `.delspk <প্যাক> <নম্বর|all>`'));
            return;
        }
        const v = spk.validatePackName(name);
        if (!v.ok) {
            await reply(sock, chatId, message, fmt('error', 'প্যাকের নাম ঠিক নয় — ১–২০ অক্ষর, শুধু a-z 0-9 _ - দাও।'));
            return;
        }
        const found = spk.findPack(baseDir(), sender, v.name);
        if (!found) {
            await reply(sock, chatId, message, fmt('info', '`' + v.name + '` নামে কোনো প্যাক নেই। তালিকা দেখতে: `.spk`'));
            return;
        }
        const pack = found.pack;
        const total = (pack.files || []).length;
        if (total === 0) {
            await reply(sock, chatId, message, fmt('info', '`' + v.name + '` প্যাকটি খালি।'));
            return;
        }
        const onlyArg = String(args[1] || '');
        let indices = [];
        if (onlyArg) {
            const n = Number(onlyArg);
            if (!Number.isInteger(n) || n < 1 || n > total) {
                await reply(sock, chatId, message, fmt('error', 'নম্বরটি ঠিক নয় — প্যাকে ' + total + 'টি স্টিকার আছে।'));
                return;
            }
            indices = [n];
        } else {
            indices = pack.files.map((_, i) => i + 1);
        }
        let sent = 0;
        for (const i of indices) {
            const buf = spk.getStickerBuffer(baseDir(), pack, i);
            if (!buf) continue;
            try {
                await sock.sendMessage(chatId, { sticker: buf }, { quoted: message });
                sent++;
            } catch (error) {
                console.error('[spk] send failed:', error && error.message);
                break;
            }
        }
        if (sent === 0) {
            await reply(sock, chatId, message, fmt('error', 'স্টিকার পাঠানো যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        if (indices.length > 1) {
            await reply(sock, chatId, message, fmt('success', '`' + v.name + '` প্যাক থেকে ' + sent + 'টি স্টিকার পাঠানো হয়েছে।'));
        }
    } catch (error) {
        console.error('Error in spk command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('spk')));
    }
}

module.exports = spkCommand;
module.exports.meta = {
    name: '.spk',
    aliases: [],
    category: 'sticker',
    descBengali: 'স্টিকার প্যাক দেখো ও পাঠাও',
    usage: '.spk [প্যাক] [নম্বর]',
    perm: 'any',
    hidden: false
};
