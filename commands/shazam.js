'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .shazam — গান শুনে চিনে ফেলো (AcrCloud)।
 * XLICON উৎস: plugins/shazam.js — AcrCloud identify; লজিক নেওয়া, শেল নতুন।
 * সুরক্ষা (গুরুত্বপূর্ণ): XLICON-এর ফাইলে AcrCloud চাবি হার্ডকোড করা ছিল —
 * সেই চাবি কখনো ব্যবহার করা হয় না, কোথাও লেখা/প্রিন্ট করা হয় না।
 * চাবি শুধু env থেকে: ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY, ACRCLOUD_ACCESS_SECRET।
 * acrcloud npm প্যাকেজ নেই বলে HMAC-SHA1 সাইন করা POST হাতে লেখা হয়েছে
 * (node:crypto + global fetch)। অডিও সর্বোচ্চ 5MB পাঠানো হয়।
 * ব্যবহার: অডিও/ভিডিওতে রিপ্লাই দিয়ে `.shazam` লেখো।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const crypto = require('node:crypto');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const DEFAULT_HOST = 'identify-eu-west-1.acrcloud.com';
const MAX_SAMPLE_BYTES = 5 * 1024 * 1024;

function computeSignature(secret, method, uri, accessKey, dataType, signatureVersion, timestamp) {
    const stringToSign = [method, uri, accessKey, dataType, signatureVersion, timestamp].join('\n');
    return crypto.createHmac('sha1', String(secret)).update(stringToSign, 'utf8').digest('base64');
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
async function downloadAudio(sock, chatId, quotedContent, mediaType) {
    if (typeof sock.downloadMediaMessage === 'function') {
        const fakeMsg = { key: { remoteJid: chatId, id: 'quoted' }, message: quotedContent };
        return sock.downloadMediaMessage(fakeMsg, 'buffer');
    }
    try {
        const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
        const stream = await downloadContentFromMessage(quotedContent[mediaType + 'Message'], mediaType);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks);
    } catch {
        return null;
    }
}

async function shazamCommand(sock, chatId, message) {
    try {
        const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
        const quotedRaw = ctx.quotedMessage;
        const quoted = quotedRaw?.ephemeralMessage?.message || quotedRaw?.viewOnceMessage?.message || quotedRaw;
        const mediaType = quoted?.audioMessage ? 'audio' : (quoted?.videoMessage ? 'video' : null);
        if (!mediaType) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কোনো অডিও/ভিডিওতে রিপ্লাই দিয়ে `.shazam` লেখো।'));
            return;
        }
        const host = String(process.env.ACRCLOUD_HOST || DEFAULT_HOST).trim();
        const accessKey = String(process.env.ACRCLOUD_ACCESS_KEY || '').trim();
        const accessSecret = String(process.env.ACRCLOUD_ACCESS_SECRET || '').trim();
        if (!accessKey || !accessSecret) {
            await reply(sock, chatId, message, fmt('warn', 'Shazam চাবি সেট করা নেই।\nহোস্টের .env-এ ACRCLOUD_ACCESS_KEY ও ACRCLOUD_ACCESS_SECRET সেট করো (AcrCloud অ্যাকাউন্ট থেকে)।'));
            return;
        }
        const buf = await downloadAudio(sock, chatId, quoted, mediaType);
        if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'অডিও ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const sample = buf.length > MAX_SAMPLE_BYTES ? buf.subarray(0, MAX_SAMPLE_BYTES) : buf;
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const signature = computeSignature(accessSecret, 'POST', '/v1/identify', accessKey, 'audio', '1', timestamp);
        const { body, contentType } = buildMultipart(
            {
                access_key: accessKey,
                sample_bytes: String(sample.length),
                timestamp,
                signature,
                data_type: 'audio',
                signature_version: '1'
            },
            { field: 'sample', filename: 'sample.mp3', contentType: 'audio/mpeg', data: sample }
        );
        const res = await fetch('https://' + host + '/v1/identify', {
            method: 'POST',
            headers: { 'Content-Type': contentType },
            body
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const music = data?.metadata?.music && data.metadata.music[0];
        if (!music) {
            await reply(sock, chatId, message, fmt('warn', 'গানটি চেনা যায়নি — আরেকটু লম্বা/পরিষ্কার অডিও দিয়ে চেষ্টা করো।'));
            return;
        }
        const artists = Array.isArray(music.artists) ? music.artists.map((a) => a.name).filter(Boolean).join(', ') : '';
        const album = music.album && music.album.name ? music.album.name : '—';
        const text = [
            '🎵 *গান চেনা গেছে!*',
            '• নাম: ' + (music.title || '—'),
            '• শিল্পী: ' + (artists || '—'),
            '• অ্যালবাম: ' + album,
            '• মুক্তি: ' + (music.release_date || '—'),
            '• মিল: ' + (music.score != null ? music.score + '%' : '—'),
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('success', text));
    } catch (error) {
        console.error('Error in shazam command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('shazam')));
    }
}

shazamCommand.computeSignature = computeSignature;
shazamCommand.DEFAULT_HOST = DEFAULT_HOST;
module.exports = shazamCommand;
