'use strict';
/**
 * Maya M4 — XLICON adapt: .ocr — ছবির লেখা পড়ে টেক্সট বের করো।
 * XLICON উৎস: plugins/ocr.js — OCR.space API; লজিক নেওয়া, শেল নতুন।
 * গুরুত্বপূর্ণ: XLICON-এর কমেন্টে লেখা ডেমো চাবি কখনো ব্যবহার করা হয় না —
 * চাবি শুধু OCR_API_KEY env থেকে নেওয়া হয়; চাবি না থাকলে পরিষ্কার বার্তা।
 * gifted-btns ইন্টার‌্যাক্টিভ মেসেজ বাদ — সাধারণ টেক্সট রিপ্লাই।
 * multipart বডি হাতে বানানো হয় (form-data নির্ভরতা ছাড়া)।
 * ব্যবহার: ছবিতে রিপ্লাই দিয়ে `.ocr` অথবা `.ocr ban` (বাংলা)।
 * চাবি: OCR_API_KEY (ocr.space)। চাবি কখনো প্রিন্ট/লগ করা হয় না।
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
function buildMultipart(fields, file) {
    const boundary = '----MayaForm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const parts = [];
    for (const [k, v] of Object.entries(fields)) {
        parts.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + String(v) + '\r\n', 'utf8'));
    }
    if (file) {
        parts.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + file.field + '"; filename="' + file.filename + '"\r\nContent-Type: ' + file.contentType + '\r\n\r\n', 'utf8'));
        parts.push(file.data);
        parts.push(Buffer.from('\r\n', 'utf8'));
    }
    parts.push(Buffer.from('--' + boundary + '--\r\n', 'utf8'));
    return { body: Buffer.concat(parts), contentType: 'multipart/form-data; boundary=' + boundary };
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

async function ocrCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
        const quotedRaw = ctx.quotedMessage;
        const quoted = quotedRaw?.ephemeralMessage?.message || quotedRaw?.viewOnceMessage?.message || quotedRaw;
        if (!quoted || !quoted.imageMessage) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কোনো ছবিতে রিপ্লাই দিয়ে `.ocr` লেখো।\nবাংলা লেখার জন্য: `.ocr ban`'));
            return;
        }
        const apiKey = String(process.env.OCR_API_KEY || '').trim();
        if (!apiKey) {
            await reply(sock, chatId, message, fmt('warn', 'OCR চাবি সেট করা নেই।\nহোস্টের .env-এ OCR_API_KEY সেট করো (ocr.space থেকে ফ্রি চাবি পাওয়া যায়)।'));
            return;
        }
        const lang = String(args[0] || 'eng').toLowerCase() === 'ban' ? 'ben' : 'eng';
        const buf = await downloadImage(sock, chatId, quoted);
        if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const { body, contentType } = buildMultipart(
            { apikey: apiKey, language: lang, isOverlayRequired: 'false', scale: 'true', OCREngine: '2' },
            { field: 'file', filename: 'image.jpg', contentType: 'image/jpeg', data: buf }
        );
        const res = await fetch('https://api.ocr.space/parse/image', {
            method: 'POST',
            headers: { 'Content-Type': contentType },
            body
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const parsed = data?.ParsedResults && data.ParsedResults[0];
        const text = String(parsed?.ParsedText || '').trim();
        if (!text) {
            await reply(sock, chatId, message, fmt('warn', 'ছবিতে কোনো লেখা পাওয়া যায়নি।' + (data?.ErrorMessage ? '\n(' + String(data.ErrorMessage).slice(0, 120) + ')' : '')));
            return;
        }
        await reply(sock, chatId, message, fmt('success', '🔍 *ছবির লেখা:*\n\n' + text.slice(0, 3500)));
    } catch (error) {
        console.error('Error in ocr command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('ocr')));
    }
}

ocrCommand.buildMultipart = buildMultipart;
module.exports = ocrCommand;
