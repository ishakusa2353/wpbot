'use strict';
/**
 * Maya M4 — XLICON adapt: .tts2 — টেক্সট থেকে ভয়েস (Google Translate TTS)।
 * XLICON উৎস: plugins/tts2.js — google-tts-api + লেখকের ওয়ার্কার ফলব্যাক।
 * Maya-তে google-tts-api প্যাকেজ নেই বলে সরাসরি Google Translate TTS
 * এন্ডপয়েন্ট (translate.google.com/translate_tts, client=tw-ob) ব্যবহার করা
 * হয়েছে; লেখকের ওয়ার্কার ফলব্যাক বাদ দেওয়া হয়েছে। টেক্সট ২০০ অক্ষরের
 * খণ্ডে ভাগ করে একটার পর একটা ফেচ করা হয়, MP3 বাফার জোড়া লাগানো হয়।
 * Shotfix-22: Google ব্যর্থ হলে একবার MSk-র TTS সার্ভার ফলব্যাক
 * (সর্বোচ্চ ১০০০ অক্ষর, অডিও ফাইল হিসেবে পাঠানো হয় — ভয়েস নোট নয়)।
 * ব্যবহার: .tts2 <ভাষা> <টেক্সট>  •  .tts2 <টেক্সট> (ইংরেজি)  •  রিপ্লাই দিয়ে .tts2 [ভাষা]।
 * ভাষা: en, bn, hi, ur, ar, fr, de, es, it, ja, ko, pt, ru, tr, id, ms, th, vi
 * (আরও অনেক — LANGS তালিকা দেখো)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const { synthesizeWithMahiruAI } = require('../lib/mahiruAI');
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
function getQuotedText(message) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const q = ctx.quotedMessage;
    if (!q) return '';
    const inner = q.ephemeralMessage?.message || q.viewOnceMessage?.message || q;
    return inner.conversation || inner.extendedTextMessage?.text || '';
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
const LANGS = [
    'en', 'bn', 'hi', 'ur', 'ar', 'fr', 'de', 'es', 'it', 'ja', 'ko', 'pt', 'ru',
    'tr', 'id', 'ms', 'th', 'vi', 'nl', 'pl', 'uk', 'fa', 'ta', 'te', 'mr', 'gu',
    'pa', 'kn', 'ml', 'ne', 'si', 'my', 'km', 'lo', 'zh-CN', 'zh-TW'
];
const CHUNK_SIZE = 200;
function chunkText(text) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const chunks = [];
    let current = '';
    for (const word of words) {
        const next = current ? current + ' ' + word : word;
        if ([...next].length > CHUNK_SIZE) {
            if (current) chunks.push(current);
            current = word;
        } else {
            current = next;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}
async function fetchTtsChunk(lang, text) {
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&tl=' + encodeURIComponent(lang)
        + '&client=tw-ob&q=' + encodeURIComponent(text);
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://translate.google.com/' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
}

async function tts2Command(sock, chatId, message, argsText) {
    try {
        const raw = getArgs(message, argsText);
        const parts = raw.split(/\s+/).filter(Boolean);
        let lang = 'en';
        let text = '';
        if (parts.length > 0 && LANGS.includes(parts[0].toLowerCase())) {
            lang = parts[0].toLowerCase();
            text = parts.slice(1).join(' ');
        } else {
            text = raw;
        }
        if (!text) text = getQuotedText(message).trim();
        if (!text) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.tts2 <ভাষা> <টেক্সট>`\nউদাহরণ: `.tts2 bn আমি Ishak Ai`\n(ভাষা না দিলে ইংরেজি; ভাষা: ' + LANGS.slice(0, 18).join(', ') + '…)'));
            return;
        }
        if (text.length > 2000) text = text.slice(0, 2000);
        let audio;
        let fallbackMime = null;
        let truncated = false;
        try {
            const chunks = chunkText(text);
            const buffers = [];
            for (const chunk of chunks) {
                buffers.push(await fetchTtsChunk(lang, chunk));
            }
            audio = Buffer.concat(buffers);
        } catch (googleError) {
            // Google TTS ব্যর্থ হলে একবার MSk-র TTS সার্ভার চেষ্টা করো (চাবি লাগে না)।
            // প্রমাণিত গতি: ~৫০০ অক্ষরে ২২ সেকেন্ড — ১০০০ অক্ষর ≈ ৫৫ সেকেন্ড, ১২০ সেকেন্ড
            // টাইমআউটের ভেতরে থাকে; এর বেশি কেটে ফেলা হয় আর নোট দিয়ে জানানো হয়।
            let fallbackText = text;
            if ([...fallbackText].length > 1000) {
                fallbackText = [...fallbackText].slice(0, 1000).join('');
                truncated = true;
            }
            const res = await synthesizeWithMahiruAI(fallbackText);
            audio = res.audio;
            fallbackMime = res.mimeType || 'audio/wav';
        }
        if (!audio || audio.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'ভয়েস তৈরি করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        if (fallbackMime) {
            await sock.sendMessage(chatId, { audio, mimetype: fallbackMime, fileName: 'maya-tts.wav', ptt: false }, { quoted: message });
            if (truncated) {
                await reply(sock, chatId, message, fmt('info', 'ℹ️ লেখা বড় ছিল বলে প্রথম ১০০০ অক্ষরের ভয়েস দেওয়া হয়েছে।'));
            }
        } else {
            await sock.sendMessage(chatId, { audio, mimetype: 'audio/mpeg', ptt: true }, { quoted: message });
        }
    } catch (error) {
        console.error('Error in tts2 command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('tts2')));
    }
}

tts2Command.chunkText = chunkText;
tts2Command.LANGS = LANGS;
module.exports = tts2Command;
