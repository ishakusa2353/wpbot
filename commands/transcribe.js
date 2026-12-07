'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.transcribe` (FEE AI/transcribe)।
 *
 * অডিও/ভিডিও মেসেজের কথা লেখায় রূপান্তর করে (speech-to-text)।
 *
 * নিরাপত্তা-নোট: FEE-র transcribe talknotes.io ডাকত একটি হার্ডকোড
 * HMAC সিক্রেট দিয়ে — ওই সিক্রেট এখানে কপি করা হয়নি (অন্যের সিক্রেট,
 * পুনঃব্যবহার নিষেধ)। বদলে Groq Whisper (whisper-large-v3) ব্যবহৃত
 * হয় — env GROQ_KEY_1 / GROQ_API_KEY; কী না-থাকলে পরিষ্কার বার্তা।
 *
 * ব্যবহার (অডিও/ভিডিওতে রিপ্লাই দিয়ে): `.transcribe`
 * সীমা: ফাইল ≤ 5 MB।
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { downloadContentFromMessage } = (() => { try { return require('@whiskeysockets/baileys'); } catch { return {}; } })();

const MAX_BYTES = 5 * 1024 * 1024;

function prefix() {
    return (settings && settings.prefix) || '.';
}
function groqKey() {
    return String(process.env.GROQ_KEY_1 || process.env.GROQ_API_KEY || '').trim();
}

async function downloadQuotedOrOwnAudio(message) {
    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const audioMsg = quoted?.audioMessage || quoted?.videoMessage
        || message.message?.audioMessage || message.message?.videoMessage;
    if (!audioMsg || typeof downloadContentFromMessage !== 'function') return null;
    const type = quoted?.audioMessage || message.message?.audioMessage ? 'audio' : 'video';
    const stream = await downloadContentFromMessage(audioMsg, type);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return { buffer: Buffer.concat(chunks), mimeType: audioMsg.mimetype || (type === 'audio' ? 'audio/ogg' : 'video/mp4') };
}

async function transcribeCommand(sock, chatId, message) {
    const p = prefix();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const key = groqKey();
    if (!key) {
        await sendText('❌ Transcribe-এর জন্য Groq কী সেট করা নেই। বসকে GROQ_API_KEY সেট করতে বলো।');
        return;
    }

    const media = await downloadQuotedOrOwnAudio(message).catch(() => null);
    if (!media || !media.buffer || !media.buffer.length) {
        await sendText(
            '✨ *Ishak Ai • Transcribe*\n\n' +
            'অডিও/ভিডিও মেসেজে রিপ্লাই দিয়ে ব্যবহার করো।\n\n' +
            `ব্যবহার: \`${p}transcribe\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }
    if (media.buffer.length > MAX_BYTES) {
        await sendText('❌ ফাইল সর্বোচ্চ 5 MB হতে পারবে।');
        return;
    }

    try {
        const form = new FormData();
        const ext = (media.mimeType || '').includes('video') ? 'mp4' : 'ogg';
        form.append('file', new Blob([media.buffer], { type: media.mimeType }), `audio.${ext}`);
        form.append('model', 'whisper-large-v3');
        const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${key}` },
            body: form,
            signal: AbortSignal.timeout(60000)
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
        const text = (data && data.text || '').trim();
        if (!text) throw new Error('লেখা পাওয়া যায়নি');
        await sendText(`✨ *Ishak Ai • Transcription*\n\n${text}`);
    } catch (err) {
        console.error('[transcribe]', err?.message || err);
        await sendText('❌ Transcribe করা যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = transcribeCommand;
