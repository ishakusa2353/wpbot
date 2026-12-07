'use strict';
/**
 * Maya M3a — .stt — ভয়েস মেসেজ → লেখা (Groq Whisper, চাবি .env থেকে)।
 * ব্যবহার: ভয়েস মেসেজে reply করে .stt লেখো
 * চাবি না থাকলে পরিষ্কার বার্তা দেখানো হয়। অডিও ডাউনলোডের টেস্ট-সিম:
 * sttCommand._downloadAudio(message) — টেস্টে ওভাররাইড করা যায়।
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: ভয়েস মেসেজে reply করে `.stt` লেখো।';
const NO_KEY = 'Groq চাবি সেট করা নেই — বসকে .env-এ GROQ_API_KEY যোগ করতে বলো, তারপর আবার চেষ্টা করো।';

/** Pure: মেসেজ (নিজের/উদ্ধৃত) থেকে অডিও-মেসেজ বের করা। */
function findAudioMessage(message) {
    if (!message || !message.message) return null;
    const m = message.message;
    if (m.audioMessage) return m.audioMessage;
    const ctx = m.extendedTextMessage && m.extendedTextMessage.contextInfo;
    const quoted = ctx && ctx.quotedMessage;
    if (quoted) {
        if (quoted.audioMessage) return quoted.audioMessage;
        if (quoted.viewOnceMessage && quoted.viewOnceMessage.message && quoted.viewOnceMessage.message.audioMessage) {
            return quoted.viewOnceMessage.message.audioMessage;
        }
        if (quoted.viewOnceMessageV2 && quoted.viewOnceMessageV2.message && quoted.viewOnceMessageV2.message.audioMessage) {
            return quoted.viewOnceMessageV2.message.audioMessage;
        }
    }
    return null;
}

async function defaultDownloadAudio(message) {
    const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
    const audio = findAudioMessage(message);
    if (!audio) return null;
    const stream = await downloadContentFromMessage(audio, 'audio');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

async function transcribeAudio(buffer, apiKey) {
    const FormData = require('form-data'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const tmp = path.join(os.tmpdir(), `maya-stt-${Date.now()}-${Math.floor(Math.random() * 1e6)}.ogg`);
    try {
        fs.writeFileSync(tmp, buffer);
        const form = new FormData();
        form.append('file', fs.createReadStream(tmp), { filename: 'voice.ogg', contentType: 'audio/ogg' });
        form.append('model', 'whisper-large-v3');
        form.append('response_format', 'json');
        const res = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
            headers: { ...form.getHeaders(), Authorization: `Bearer ${apiKey}` },
            timeout: 60000,
            maxContentLength: 25 * 1024 * 1024,
        });
        return (res && res.data && res.data.text) || '';
    } finally {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
}

async function sttCommand(sock, chatId, message) {
    const key = process.env.GROQ_API_KEY;
    if (!key) {
        await S.reply(sock, chatId, message, NO_KEY);
        return;
    }
    const audio = findAudioMessage(message);
    if (!audio) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const buffer = await sttCommand._downloadAudio(message);
        if (!buffer || !buffer.length) {
            await S.reply(sock, chatId, message, 'ভয়েসটি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।');
            return;
        }
        const text = await transcribeAudio(buffer, key);
        if (!text) {
            await S.reply(sock, chatId, message, 'ভয়েস থেকে কোনো লেখা পাওয়া যায়নি।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('🎙️ ভয়েস → লেখা', [text]));
    } catch (e) {
        console.error('[stt] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ভয়েস শুনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

sttCommand._downloadAudio = defaultDownloadAudio;

module.exports = sttCommand;
module.exports.findAudioMessage = findAudioMessage;
module.exports.transcribeAudio = transcribeAudio;
