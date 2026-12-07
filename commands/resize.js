'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .resize — রিপ্লাই করা ছবি নির্দিষ্ট সাইজে ছোট/বড় করো।
 * XLICON উৎস: plugins/resize.js — XLICON `pixcore` ব্যবহার করতো (Maya-তে নেই);
 * Maya-তে package.json-এ থাকা `sharp` দিয়ে করা হয়েছে (fit: cover)।
 * sharp lazy-require করা হয় — লাইব্রেরি না থাকলে ফাইল লোড হবে, শুধু পরিষ্কার
 * বার্তা দেখাবে। Baileys downloadContentFromMessage-এর বদলে sock-এর
 * downloadMediaMessage ব্যবহার করা হয় (টেস্টে মক করা যায়)।
 * ব্যবহার: ছবিতে রিপ্লাই দিয়ে `.resize 800x600` অথবা `.resize 500` (বর্গাকার)।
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
function parseSize(input) {
    const raw = String(input || '').trim().toLowerCase();
    if (!raw) return null;
    const pair = raw.match(/^(\d+)\s*x\s*(\d+)$/);
    if (pair) return { width: Number(pair[1]), height: Number(pair[2]) };
    const single = raw.match(/^(\d+)$/);
    if (single) return { width: Number(single[1]), height: Number(single[1]) };
    return null;
}
function isValidSize(size) {
    if (!size) return false;
    return Number.isInteger(size.width) && Number.isInteger(size.height)
        && size.width >= 16 && size.width <= 4096 && size.height >= 16 && size.height <= 4096;
}
async function downloadImage(sock, chatId, quotedContent) {
    if (typeof sock.downloadMediaMessage === 'function') {
        const fakeMsg = { key: { remoteJid: chatId, id: 'quoted' }, message: quotedContent };
        return sock.downloadMediaMessage(fakeMsg, 'buffer');
    }
    try {
        const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
        const stream = await downloadContentFromMessage(quotedContent.imageMessage, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks);
    } catch {
        return null;
    }
}

async function resizeCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
        const quotedRaw = ctx.quotedMessage;
        const quoted = quotedRaw?.ephemeralMessage?.message || quotedRaw?.viewOnceMessage?.message || quotedRaw;
        if (!quoted || !quoted.imageMessage) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কোনো ছবিতে রিপ্লাই দিয়ে `.resize 800x600` অথবা `.resize 500` লেখো।'));
            return;
        }
        const size = parseSize(args[0]);
        if (!isValidSize(size)) {
            await reply(sock, chatId, message, fmt('warn', 'সাইজ ঠিক নয়।\nব্যবহার: `.resize 800x600` অথবা `.resize 500` (১৬–৪০৯৬)'));
            return;
        }
        let sharp = null;
        try { sharp = require('sharp'); } catch {}
        if (!sharp) {
            await reply(sock, chatId, message, fmt('warn', 'ছবি রিসাইজ করতে sharp লাইব্রেরি লাগবে — হোস্টে ইনস্টল করা নেই।'));
            return;
        }
        const input = await downloadImage(sock, chatId, quoted);
        if (!input || !Buffer.isBuffer(input) || input.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        let output = null;
        try {
            output = await sharp(input).resize(size.width, size.height, { fit: 'cover' }).jpeg({ quality: 85 }).toBuffer();
        } catch (error) {
            console.error('Error resizing image:', error);
            await reply(sock, chatId, message, fmt('error', 'ছবিটি রিসাইজ করা যায়নি — ফরম্যাটটি সমর্থিত কি না দেখো।'));
            return;
        }
        await sock.sendMessage(chatId, {
            image: output,
            caption: '🖼️ রিসাইজ করা হয়েছে: ' + size.width + 'x' + size.height + '\n\n' + BRAND_FOOTER_TEXT
        }, { quoted: message });
    } catch (error) {
        console.error('Error in resize command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('resize')));
    }
}

resizeCommand.parseSize = parseSize;
resizeCommand.isValidSize = isValidSize;
module.exports = resizeCommand;
