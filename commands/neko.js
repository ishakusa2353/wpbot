'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .neko — র‍্যান্ডম অ্যানিমে নেকো (বিড়াল-মেয়ে) ছবি।
 * XLICON উৎস: plugins/neko.js — nekos.best API; লজিক নেওয়া, শেল নতুন।
 * node-fetch-এর বদলে lib/mayaFetch.js (built-in global fetch) ব্যবহার করা হয়।
 * চাবি লাগে না। সবাই ব্যবহার করতে পারে।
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function nekoCommand(sock, chatId, message) {
    try {
        let data = null;
        try {
            data = await fetchJson('https://nekos.best/api/v2/neko');
        } catch (error) {
            console.error('Error fetching neko image:', error);
            await reply(sock, chatId, message, fmt('error', 'নেকো ছবি আনা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const url = data?.results && data.results[0] && data.results[0].url;
        if (!url) {
            await reply(sock, chatId, message, fmt('warn', 'নেকো ছবি পাওয়া যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        await sock.sendMessage(chatId, {
            image: { url },
            caption: '🐱 নেকো, এই নাও!\n\n' + BRAND_FOOTER_TEXT
        }, { quoted: message });
    } catch (error) {
        console.error('Error in neko command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('neko')));
    }
}

module.exports = nekoCommand;
