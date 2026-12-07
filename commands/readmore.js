'use strict';
/**
 * Maya M4 — XLICON adapt: .readmore — "আরও পড়ুন" লুকানো টেক্সট বানাও।
 * XLICON উৎস: plugins/readmore.js — U+200E (LEFT-TO-RIGHT MARK) 4001 বার
 * বসিয়ে WhatsApp-এর read-more ভাঁজ তৈরি করা হয় (লজিক হুবহু, শেল নতুন)।
 * ফরম্যাট: .readmore <শিরোনাম>,<লুকানো টেক্সট>  অথবা  .readmore <টেক্সট>।
 * মোট দৈর্ঘ্য সীমা: শিরোনাম 200, লুকানো অংশ 4000 অক্ষর।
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
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

const READMORE_FILL = '\u200e'.repeat(4001);

function buildReadMore(title, hidden) {
    const t = String(title || '').slice(0, 200);
    const h = String(hidden || '').slice(0, 4000);
    if (t) return t + '\n' + READMORE_FILL + '\n' + h;
    return READMORE_FILL + '\n' + h;
}

async function readmoreCommand(sock, chatId, message, argsText) {
    try {
        const raw = getArgs(message, argsText);
        if (!raw) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার:\n• `.readmore শিরোনাম,লুকানো টেক্সট`\n• `.readmore লুকানো টেক্সট`'));
            return;
        }
        const comma = raw.indexOf(',');
        let title = '';
        let hidden = raw;
        if (comma !== -1) {
            title = raw.slice(0, comma).trim();
            hidden = raw.slice(comma + 1).trim();
        }
        if (!hidden) {
            await reply(sock, chatId, message, fmt('warn', 'লুকানোর মতো টেক্সট দাও।\nব্যবহার: `.readmore শিরোনাম,লুকানো টেক্সট`'));
            return;
        }
        await reply(sock, chatId, message, buildReadMore(title, hidden));
    } catch (error) {
        console.error('Error in readmore command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('readmore')));
    }
}

readmoreCommand.buildReadMore = buildReadMore;
readmoreCommand.READMORE_FILL = READMORE_FILL;
module.exports = readmoreCommand;
