'use strict';
/**
 * Maya Shotfix-22 — TTS ফলব্যাক (TTS-only)।
 * MSk-র বটের TTS ক্লায়েন্টের Maya-অভিযোজন — কৃতজ্ঞতা: sahariya13-coder/Mahiru-whatsappBot।
 * শুধু /api/tts — চ্যাট/ভিশন/STT ইচ্ছে করেই নেই (Maya-র নিজের Gemini + Groq Whisper আছে)।
 * বেস URL env থেকে নেওয়া হয়, না থাকলে MSk-র Vercel ডেপ্লয়মেন্ট; চাবি লাগে না।
 * .tts2-র Google TTS ব্যর্থ হলে একবার ফলব্যাক হিসেবে ডাকা হয় — সরাসরি নয়।
 * টেক্সট কখনো লগ করা হয় না, URL-এও পাঠানো হয় না (শুধু POST বডিতে)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { getFetch } = require('./mayaFetch');

const API_NAME = 'Mahiru AI API';
const TIMEOUT_MS = 120000;

function errorToText(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (value instanceof Error) return value.message || value.name;
    if (typeof value === 'object') {
        const direct = value.message || value.error_description || value.detail || value.reason;
        if (direct) return errorToText(direct);
        if (value.error) return errorToText(value.error);
        try { return JSON.stringify(value); } catch (_) { return '[Unserializable API error object]'; }
    }
    return String(value);
}

function getApiBase() {
    return String(process.env.MAHIRU_AI_API_URL || 'https://mahiru-shiina-ai.vercel.app').replace(/\/+$/, '');
}

async function synthesizeWithMahiruAI(text, voice = 'Aoede') {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('Missing text');
    const fn = getFetch();
    if (typeof fn !== 'function') throw new Error(API_NAME + ' network error at /api/tts: fetch is not available');
    let response;
    try {
        response = await fn(getApiBase() + '/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
            body: JSON.stringify({ text: clean, voice }),
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    } catch (error) {
        throw new Error(API_NAME + ' network error at /api/tts: ' + errorToText(error));
    }
    if (!response.ok) {
        const raw = await response.text().catch(() => '');
        let data = {};
        if (raw) {
            try { data = JSON.parse(raw); } catch (_) { data = { error: raw.slice(0, 1200) }; }
        }
        const detail = errorToText(data.error || data.message || data.details);
        throw new Error(API_NAME + ' /api/tts failed (HTTP ' + response.status + ')'
            + (detail ? ': ' + detail : ': ' + (raw.slice(0, 500) || 'Empty response')));
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length) throw new Error(API_NAME + ' /api/tts returned empty audio');
    const mimeType = (response.headers && typeof response.headers.get === 'function')
        ? (response.headers.get('content-type') || 'audio/wav')
        : 'audio/wav';
    return { audio, mimeType };
}

module.exports = { synthesizeWithMahiruAI, getApiBase };
