'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .chinfo — WhatsApp চ্যানেলের বিস্তারিত তথ্য।
 * channelid.js-এর চেয়ে বেশি ফিল্ড: নাম, ID, সাবস্ক্রাইবার, বিবরণ,
 * তৈরির তারিখ (ঢাকা সময়), যাচাই-ব্যাজ (যদি থাকে)। ইনপুট: চ্যানেল
 * লিংক/কোড অথবা সরাসরি @newsletter JID।
 * Baileys-শুধু (sock.newsletterMetadata), চাবি লাগে না।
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// ইনপুট → { type: 'invite'|'jid', key } অথবা null।
function parseChannelInput(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^\d+@newsletter$/.test(raw)) return { type: 'jid', key: raw };
    const linkMatch = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/);
    if (linkMatch) return { type: 'invite', key: linkMatch[1] };
    if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return { type: 'invite', key: raw };
    return null;
}
function formatDhaka(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const ms = n < 1e12 ? n * 1000 : n;
    try {
        return new Date(ms).toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', year: 'numeric' });
    } catch { return ''; }
}
function buildChannelInfoText(meta) {
    const lines = ['📢 *চ্যানেল তথ্য*', ''];
    lines.push('• নাম: ' + (meta.name || '—'));
    lines.push('• ID: ' + (meta.id || '—'));
    lines.push('• সাবস্ক্রাইবার: ' + (meta.subscribers != null ? String(meta.subscribers) : '—'));
    if (meta.verification && meta.verification.verified) lines.push('• যাচাই: ✅ ভেরিফায়েড');
    const created = formatDhaka(meta.creation_time);
    if (created) lines.push('• তৈরি: ' + created);
    if (meta.description) {
        const desc = String(meta.description).slice(0, 200);
        lines.push('• বিবরণ: ' + desc);
    }
    if (meta.invite) lines.push('• লিংক: https://whatsapp.com/channel/' + meta.invite);
    lines.push('', BRAND_FOOTER_TEXT);
    return lines.join('\n');
}

async function chinfoCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const parsed = parseChannelInput(args[0]);
        if (!parsed) {
            await reply(sock, chatId, message, fmt('warn',
                'ব্যবহার: `.chinfo <চ্যানেল লিংক, কোড বা @newsletter JID>`\nউদাহরণ: `.chinfo https://whatsapp.com/channel/0029VaXXXX`'));
            return;
        }
        if (typeof sock.newsletterMetadata !== 'function') {
            await reply(sock, chatId, message, fmt('warn', 'এই WhatsApp সংস্করণে চ্যানেল তথ্য পড়া যায় না।'));
            return;
        }
        let meta = null;
        try {
            meta = await sock.newsletterMetadata(parsed.type, parsed.key);
        } catch (error) {
            console.error('Error fetching channel metadata:', error);
        }
        if (!meta || !meta.id) {
            await reply(sock, chatId, message, fmt('warn', 'চ্যানেলটি পাওয়া যায়নি — লিংক/কোড ঠিক আছে কি না দেখো।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', buildChannelInfoText(meta)));
    } catch (error) {
        console.error('Error in chinfo command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('chinfo')));
    }
}

chinfoCommand.parseChannelInput = parseChannelInput;
chinfoCommand.buildChannelInfoText = buildChannelInfoText;
chinfoCommand.formatDhaka = formatDhaka;
module.exports = chinfoCommand;
module.exports.meta = {
    name: '.chinfo',
    aliases: [],
    category: 'tools',
    descBengali: 'চ্যানেলের বিস্তারিত তথ্য দেখো',
    usage: '.chinfo <লিংক/কোড/JID>',
    perm: 'any',
    hidden: false
};
