'use strict';
/**
 * Maya — .delspk — প্যাক থেকে স্টিকার বাদ দাও / পুরো প্যাক মুছো।
 * ব্যবহার: `.delspk <প্যাক> <নম্বর>` — ১-ভিত্তিক নম্বর;
 * `.delspk <প্যাক> all` — পুরো প্যাক মুছে ফেলে।
 * শুধু প্যাকের মালিক বা বট-ওনার মুছতে পারে।
 * শেয়ার্ড লজিক: lib/mayaStickerPack.js।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const spk = require('../lib/mayaStickerPack');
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
function baseDir() {
    return process.env.MAYA_STICKERPACK_DIR || spk.defaultBaseDir();
}

async function delspkCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const name = String(args[0] || '').toLowerCase();
        const target = String(args[1] || '').toLowerCase();
        if (!name || !target) {
            await reply(sock, chatId, message, fmt('info',
                'ব্যবহার: `.delspk <প্যাক> <নম্বর>` অথবা `.delspk <প্যাক> all`'));
            return;
        }
        const v = spk.validatePackName(name);
        if (!v.ok) {
            await reply(sock, chatId, message, fmt('error', 'প্যাকের নাম ঠিক নয়।'));
            return;
        }
        const sender = getSender(message);
        const found = spk.findPack(baseDir(), sender, v.name);
        if (!found || !found.mine) {
            if (found && !found.mine && !isOwnerSender(message)) {
                await reply(sock, chatId, message, fmt('error', 'এই প্যাক তোমার নয় — শুধু মালিক বা বট-ওনার মুছতে পারে।'));
                return;
            }
            if (!found) {
                await reply(sock, chatId, message, fmt('info', '`' + v.name + '` নামে কোনো প্যাক নেই। প্যাক দেখতে: `.spk`'));
                return;
            }
        }
        const owner = found.mine ? sender : found.pack.owner;
        const res = spk.removeSticker(baseDir(), owner, v.name, target);
        if (!res.ok) {
            const msg = res.error === 'no-pack' ? '`' + v.name + '` নামে কোনো প্যাক নেই।'
                : res.error === 'bad-index' ? 'নম্বরটি ঠিক নয় — প্যাকে ' + ((found.pack.files || []).length) + 'টি স্টিকার আছে।'
                : 'মোছা যায়নি — আবার চেষ্টা করো।';
            await reply(sock, chatId, message, fmt('error', msg));
            return;
        }
        if (res.packDeleted) {
            await reply(sock, chatId, message, fmt('success', '`' + v.name + '` প্যাকটি পুরোপুরি মুছে ফেলা হয়েছে (' + res.removed + 'টি স্টিকার)।'));
        } else {
            await reply(sock, chatId, message, fmt('success', '`' + v.name + '` প্যাক থেকে স্টিকার বাদ দেওয়া হয়েছে — এখন ' + res.total + 'টি আছে।'));
        }
    } catch (error) {
        console.error('Error in delspk command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('delspk')));
    }
}

module.exports = delspkCommand;
module.exports.meta = {
    name: '.delspk',
    aliases: [],
    category: 'sticker',
    descBengali: 'প্যাক থেকে স্টিকার বাদ দাও',
    usage: '.delspk <প্যাক> <নম্বর|all>',
    perm: 'any',
    hidden: false
};
