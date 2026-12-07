'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .channelid — WhatsApp চ্যানেল লিংক থেকে চ্যানেল ID বের করো।
 * XLICON উৎস: plugins/channelid.js — লজিক নেওয়া, শেল নতুন।
 * ব্যবহার: .channelid <চ্যানেল ইনভাইট লিংক বা কোড>।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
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

function parseChannelCode(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    const linkMatch = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/);
    if (linkMatch) return linkMatch[1];
    if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;
    return null;
}

async function channelidCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const code = parseChannelCode(args[0]);
        if (!code) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.channelid <চ্যানেল লিংক বা কোড>`\nউদাহরণ: `.channelid https://whatsapp.com/channel/0029VaXXXX`'));
            return;
        }
        if (typeof sock.newsletterMetadata !== 'function') {
            await reply(sock, chatId, message, fmt('warn', 'এই WhatsApp সংস্করণে চ্যানেল তথ্য পড়া যায় না।'));
            return;
        }
        let meta = null;
        try {
            meta = await sock.newsletterMetadata('invite', code);
        } catch (error) {
            console.error('Error fetching channel metadata:', error);
        }
        if (!meta || !meta.id) {
            await reply(sock, chatId, message, fmt('warn', 'চ্যানেলটি পাওয়া যায়নি — লিংক/কোড ঠিক আছে কি না দেখো।'));
            return;
        }
        const text = [
            '📢 *চ্যানেল তথ্য*',
            '• নাম: ' + (meta.name || '—'),
            '• ID: ' + meta.id,
            '• সাবস্ক্রাইবার: ' + (meta.subscribers != null ? String(meta.subscribers) : '—'),
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in channelid command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('channelid')));
    }
}

channelidCommand.parseChannelCode = parseChannelCode;
module.exports = channelidCommand;
