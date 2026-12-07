'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .waifu — র‍্যান্ডম SFW অ্যানিমে waifu ছবি।
 * সোর্স: nekos.best v2 (চাবি লাগে না) — শুধু SFW ক্যাটাগরি:
 * waifu / neko / kitsune (সবগুলো PNG, SFW — /api/v2/endpoints দিয়ে
 * যাচাই করা)। NSFW কিছু কখনো চাওয়া হয় না; WAIFU2 ইচ্ছাকৃতভাবে
 * বাদ (MANIFEST J-REJECT)।
 * ব্যবহার: .waifu — র‍্যান্ডম waifu; .waifu neko | kitsune।
 * সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { fetchJson } = require('../lib/mayaFetch');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// শুধু SFW — এর বাইরে কিছু চাওয়া হয় না।
const SFW_CATEGORIES = Object.freeze({
    waifu: 'ওয়াইফু',
    neko: 'নেকো',
    kitsune: 'কিটসুনে'
});

async function waifuCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const asked = String(args[0] || 'waifu').toLowerCase();
        const category = Object.prototype.hasOwnProperty.call(SFW_CATEGORIES, asked) ? asked : null;
        if (!category) {
            await reply(sock, chatId, message, fmt('info',
                'ব্যবহার: `.waifu` অথবা `.waifu neko | kitsune`\nশুধু SFW ছবি দেওয়া হয়।'));
            return;
        }
        let data = null;
        try {
            data = await fetchJson('https://nekos.best/api/v2/' + category);
        } catch (error) {
            console.error('Error fetching waifu image:', error);
            await reply(sock, chatId, message, fmt('error', 'ওয়াইফু ছবি আনা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const result = data && Array.isArray(data.results) ? data.results[0] : null;
        const url = result && result.url;
        if (!url) {
            await reply(sock, chatId, message, fmt('warn', 'ওয়াইফু ছবি পাওয়া যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        let caption = '🌸 ' + SFW_CATEGORIES[category] + ', এই নাও!';
        if (result.anime_name) caption += '\n🎬 ' + result.anime_name;
        if (result.artist_name) caption += '\n🎨 ' + result.artist_name;
        caption += '\n\n' + BRAND_FOOTER_TEXT;
        await sock.sendMessage(chatId, {
            image: { url },
            caption
        }, { quoted: message });
    } catch (error) {
        console.error('Error in waifu command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('waifu')));
    }
}

waifuCommand.SFW_CATEGORIES = SFW_CATEGORIES;
module.exports = waifuCommand;
module.exports.meta = {
    name: '.waifu',
    aliases: [],
    category: 'anime',
    descBengali: 'র‍্যান্ডম SFW ওয়াইফু ছবি',
    usage: '.waifu [neko|kitsune]',
    perm: 'any',
    hidden: false
};
