'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .guessgender — নাম দেখে লিঙ্গ অনুমান করো।
 * XLICON উৎস: plugins/guessgender.js — api.genderize.io; লজিক নেওয়া, শেল নতুন।
 * (genderize.io ফ্রি টিয়ার: প্রতিদিন সীমিত অনুরোধ — সীমা ছাড়ালে API ত্রুটি দেবে।)
 * ব্যবহার: .guessgender <নাম> — যেমন `.guessgender Monir`।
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
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function guessgenderCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const name = String(args[0] || '').trim();
        if (!name) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.guessgender <নাম>`\nউদাহরণ: `.guessgender Monir`'));
            return;
        }
        let data = null;
        try {
            data = await fetchJson('https://api.genderize.io/?name=' + encodeURIComponent(name));
        } catch (error) {
            console.error('Error fetching gender guess:', error);
            await reply(sock, chatId, message, fmt('error', 'অনুমান করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const gender = data?.gender;
        if (!gender) {
            await reply(sock, chatId, message, fmt('info', '🤷 "' + name + '" নামটির লিঙ্গ অনুমান করা যায়নি।'));
            return;
        }
        const label = gender === 'male' ? 'ছেলে' : (gender === 'female' ? 'মেয়ে' : gender);
        const prob = data.probability != null ? Math.round(Number(data.probability) * 100) : null;
        const text = [
            '🔮 *নামের লিঙ্গ অনুমান*',
            '• নাম: ' + (data.name || name),
            '• সম্ভাব্য লিঙ্গ: ' + label + (prob != null ? ' (' + prob + '% নিশ্চিত)' : ''),
            '• তথ্য ভিত্তি: ' + (data.count != null ? Number(data.count).toLocaleString('en-US') + 'টি নাম' : '—'),
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in guessgender command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('guessgender')));
    }
}

module.exports = guessgenderCommand;
