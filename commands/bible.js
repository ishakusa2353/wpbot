'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .bible — বাইবেলের পদ খুঁজে দেখাও।
 * XLICON উৎস: plugins/bible.js — bible-api.com (KJV); লজিক নেওয়া, শেল নতুন।
 * node-fetch-এর বদলে lib/mayaFetch.js (built-in global fetch) ব্যবহার করা হয়।
 * ব্যবহার: .bible <রেফারেন্স> — যেমন `.bible John 3:16`।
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
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function bibleCommand(sock, chatId, message, argsText) {
    try {
        const ref = getArgs(message, argsText);
        if (!ref) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.bible <রেফারেন্স>`\nউদাহরণ: `.bible John 3:16`'));
            return;
        }
        let data = null;
        try {
            data = await fetchJson('https://bible-api.com/' + encodeURIComponent(ref) + '?translation=kjv');
        } catch (error) {
            console.error('Error fetching bible verse:', error);
            await reply(sock, chatId, message, fmt('warn', 'পদটি পাওয়া যায়নি — রেফারেন্স ঠিক আছে কি না দেখো।\nউদাহরণ: `.bible John 3:16`'));
            return;
        }
        const verse = String(data?.text || '').trim();
        if (!verse) {
            await reply(sock, chatId, message, fmt('warn', 'পদটি পাওয়া যায়নি — রেফারেন্স ঠিক আছে কি না দেখো।'));
            return;
        }
        const text = [
            '📖 *' + (data.reference || ref) + '*',
            '',
            verse,
            '',
            '— ' + (data.translation_name || 'KJV'),
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in bible command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('bible')));
    }
}

module.exports = bibleCommand;
