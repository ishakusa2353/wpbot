'use strict';
/**
 * Maya — .addspk — স্টিকার প্যাকে স্টিকার যোগ করো।
 * স্টিকারে রিপ্লাই দিয়ে `.addspk <প্যাক>` লিখো, অথবা ছবি/ভিডিওতে
 * রিপ্লাই দিয়ে (ffmpeg দিয়ে WebP স্টিকারে রূপান্তর হয়)।
 * প্যাক প্রতি ইউজারে নিজের হয়; নাম ১–২০ অক্ষর [a-z0-9_-]।
 * সীমা: প্রতি ইউজারে ৫ প্যাক, প্রতি প্যাকে ১০ স্টিকার।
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

async function addspkCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const name = String(args[0] || '').toLowerCase();
        if (!name) {
            await reply(sock, chatId, message, fmt('info',
                'ব্যবহার: স্টিকার/ছবিতে রিপ্লাই দিয়ে `.addspk <প্যাকের নাম>`\nপ্যাকের নাম: ১–২০ অক্ষর, a-z 0-9 _ -\nদেখতে: `.spk`'));
            return;
        }
        const v = spk.validatePackName(name);
        if (!v.ok) {
            await reply(sock, chatId, message, fmt('error', 'প্যাকের নাম ঠিক নয় — ১–২০ অক্ষর, শুধু a-z 0-9 _ - দাও।'));
            return;
        }
        const media = await spk.downloadMessageMedia(sock, chatId, message);
        if (!media) {
            await reply(sock, chatId, message, fmt('info', 'স্টিকার/ছবি/ভিডিওতে রিপ্লাই দিয়ে `.addspk ' + v.name + '` লিখো।'));
            return;
        }
        let webp = null;
        if (media.kind === 'sticker' && spk.isWebp(media.buffer)) {
            webp = media.buffer;
        } else if (media.kind === 'image' || media.kind === 'video' || media.kind === 'document') {
            try {
                webp = await spk.convertToStickerBuffer(media.buffer, { animated: media.animated });
            } catch (error) {
                console.error('[addspk] convert failed:', error && error.message);
                await reply(sock, chatId, message, fmt('error', 'স্টিকার বানানো যায়নি — অন্য ছবি/ভিডিও দিয়ে চেষ্টা করো।'));
                return;
            }
        } else {
            await reply(sock, chatId, message, fmt('info', 'স্টিকার/ছবি/ভিডিওতে রিপ্লাই দিয়ে `.addspk ' + v.name + '` লিখো।'));
            return;
        }
        const owner = getSender(message);
        const res = spk.addSticker(baseDir(), owner, v.name, webp);
        if (!res.ok) {
            const msg = res.error === 'pack-limit' ? 'তোমার সর্বোচ্চ ' + spk.MAX_PACKS_PER_USER + 'টি প্যাক হয়ে গেছে।'
                : res.error === 'sticker-limit' ? 'এই প্যাকে সর্বোচ্চ ' + spk.MAX_STICKERS_PER_PACK + 'টি স্টিকার রাখা যায়।'
                : res.error === 'too-big' ? 'স্টিকারটি অনেক বড় (৫১২KB-এর বেশি)।'
                : 'স্টিকার জমা করা যায়নি — আবার চেষ্টা করো।';
            await reply(sock, chatId, message, fmt('error', msg));
            return;
        }
        await reply(sock, chatId, message, fmt('success',
            '✅ `' + res.pack + '` প্যাকে স্টিকার যোগ হয়েছে (' + res.index + '/' + spk.MAX_STICKERS_PER_PACK + ')।\nপ্যাক পাঠাতে: `.spk ' + res.pack + '`'));
    } catch (error) {
        console.error('Error in addspk command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('addspk')));
    }
}

module.exports = addspkCommand;
module.exports.meta = {
    name: '.addspk',
    aliases: [],
    category: 'sticker',
    descBengali: 'স্টিকার প্যাকে স্টিকার যোগ করো',
    usage: '.addspk <প্যাক> (স্টিকারে রিপ্লাই)',
    perm: 'any',
    hidden: false
};
