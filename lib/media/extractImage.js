'use strict';
/**
 * PRIME MONIR • Maya v5.0 §4 — Unified image extractor
 * (lib/media/extractImage.js).
 *
 * আগে: commands/remini.js:109-126 ও commands/removebg.js:125-145-এ একই
 * দুই-শাখার getQuotedOrOwnImageUrl ডুপ্লিকেট ছিল (quoted imageMessage /
 * নিজের imageMessage, downloadContentFromMessage + qu.ax/telegra.ph-এ
 * round-trip)। দুটোতেই একই ফাঁক ছিল:
 *   - ephemeralMessage / viewOnceMessageV2 / documentWithCaptionMessage
 *     unwrap হতো না (ফলে ওই রিপ্লাইগুলো usage-কার্ডে পড়ত);
 *   - stickerMessage ও image-as-documentMessage ধরা হতো না;
 *   - reuploadRequest ছিল না (পুরোনো quoted ছবির expired directPath
 *     → generic fail)।
 * এখন: একটাই extractor — lib/mayaUnwrap.js (canonical unwrapper)
 * দিয়ে খোলে, quoted/own/sticker/document সব ধরে, downloadMediaMessage
 * + reuploadRequest: sock.updateMediaMessage (commands/sticker.js-এর
 * প্রিসিডেন্ট) দিয়ে বাফার নামায়। প্রোভাইডার বাইট নিলে আর qu.ax/
 * telegra.ph round-trip হয় না; শুধু URL-ভিত্তিক প্রোভাইডারের জন্য
 * uploadImage রাখা হয়।
 *
 * রিটার্ন:
 *   - { buffer, mime, source } — source: 'quoted' | 'own' | 'url' |
 *     'sticker' | 'document'
 *   - null — কোনো ছবি পাওয়া যায়নি (কলার usage-কার্ড দেখাবে)
 *   - { error: 'invalid-arg' } — argText আছে কিন্তু strict-https URL নয়
 *   - fetchImageUrl ছুড়ে: err.code 'invalid-image' (URL-টা ছবি নয় /
 *     খালি) বা axios-এর নেটওয়ার্ক/HTTP এরর।
 *
 * Test-seam: opts.downloadMediaMessage / opts.httpGet দিলে আসল
 * baileys/axios-এর বদলে সেটাই ব্যবহৃত হয় (রাউটার কখনো deps দেয় না)।
 */

const axios = require('axios');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { unwrapMessage } = require('../mayaUnwrap');

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp)$/i;
const MAX_URL_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB
const URL_FETCH_TIMEOUT_MS = 20000;
const MEDIA_DOWNLOAD_TIMEOUT_MS = 30000;

// v5.0 §4 (Railway 2026-12-02 07:05) — TLS/SNI ব্যর্থতা চেনা:
// `.remini` 23:48:32-এ Prince-হোস্টের বিরুদ্ধে `write EPROTO ...
// tlsv1 unrecognized name ... SSL alert number 112` দিয়েছিল —
// প্রোভাইডার TLS-স্তরেই মৃত (SNI-নাম চেনে না)। এটা নেটওয়ার্ক-শ্রেণি,
// কখনো invalidImage নয় (ইউজারের ছবি/লিংক ঠিক আছে)।
const TLS_ERROR_CODES = new Set([
    'EPROTO', 'CERT_HAS_EXPIRED', 'CERT_UNTRUSTED',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID',
    'DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_ALTNAME_INVALID'
]);
const TLS_MESSAGE_RE = /EPROTO|TLS|SSL|CERT|unrecognized name|alert number|handshake/i;
function isTlsError(error) {
    if (!error) return false;
    if (TLS_ERROR_CODES.has(String(error.code || ''))) return true;
    return TLS_MESSAGE_RE.test(String(error.message || ''));
}

/** Strict URL: শুধু https: + hostname (আগের `new URL()` যেকোনো স্কিম নিত)। */
function isValidUrl(s) {
    try {
        const u = new URL(String(s || '').trim());
        return u.protocol === 'https:' && Boolean(u.hostname);
    } catch {
        return false;
    }
}

/**
 * removebg.js-এর extractArgs-এর মতো: args স্ট্রিং/অ্যারে দুটোই নেয়
 * (রাউটার স্ট্রিং দেয় — main.js:2922-2961; remini.js:140-এর
 * args.join বাগের মূল কারণ এটাই ছিল), না-থাকলে মেসেজ-টেক্সট থেকে
 * প্রথম শব্দ (কমান্ড) কেটে বাকিটা নেয় (sora.js-প্যাটার্ন)।
 */
function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function argsToText(message, args) {
    const fromArgs = argsToString(args).trim();
    if (fromArgs) return fromArgs;
    const raw = message?.message?.conversation
        || message?.message?.extendedTextMessage?.text
        || message?.message?.imageMessage?.caption
        || '';
    const first = String(raw).split(/\s+/)[0] || '';
    return String(raw).slice(first.length).trim();
}

/**
 * URL থেকে ছবির বাইট নামানো — content-type image/* হতে হবে, না-থাকলে
 * image-এক্সটেনশন; দুটোই না-মিললে 'invalid-image'।
 */
async function fetchImageUrl(url, { httpGet } = {}) {
    const get = httpGet || axios.get;
    const res = await get(url, {
        responseType: 'arraybuffer',
        timeout: URL_FETCH_TIMEOUT_MS,
        maxContentLength: MAX_URL_IMAGE_BYTES,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    const buf = Buffer.from(res.data || []);
    const ct = String(res.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!buf.length) {
        const err = new Error('empty image response');
        err.code = 'invalid-image';
        throw err;
    }
    if (ct) {
        if (!ct.startsWith('image/')) {
            const err = new Error('URL is not an image (content-type: ' + ct + ')');
            err.code = 'invalid-image';
            throw err;
        }
        return { buffer: buf, mime: ct };
    }
    let ext = '';
    try { ext = new URL(url).pathname; } catch {}
    if (!IMAGE_EXT_RE.test(ext)) {
        const err = new Error('URL is not an image (no image content-type or extension)');
        err.code = 'invalid-image';
        throw err;
    }
    return { buffer: buf, mime: 'image/jpeg' };
}

/** Unwrapped কনটেন্ট থেকে ছবি-নোড খোঁজা (image / sticker / image-document)। */
function findImageNode(content) {
    if (!content || typeof content !== 'object') return null;
    if (content.imageMessage) return { node: content.imageMessage, kind: 'image', key: 'imageMessage' };
    if (content.stickerMessage) return { node: content.stickerMessage, kind: 'sticker', key: 'stickerMessage' };
    const doc = content.documentMessage;
    if (doc && String(doc.mimetype || '').startsWith('image/')) {
        return { node: doc, kind: 'document', key: 'documentMessage' };
    }
    return null;
}

function contextInfoOf(unwrapped) {
    if (!unwrapped || typeof unwrapped !== 'object') return null;
    return unwrapped.extendedTextMessage?.contextInfo
        || unwrapped.imageMessage?.contextInfo
        || unwrapped.videoMessage?.contextInfo
        || unwrapped.documentMessage?.contextInfo
        || null;
}

/**
 * ছবি বের করা। argText থাকলে সেটাই প্রাধান্য পায় (URL-পথ); না-থাকলে
 * নিজের মেসেজ → quoted মেসেজ।
 */
async function extractImage(sock, message, argText, opts = {}) {
    const arg = String(argText || '').trim();
    if (arg) {
        if (!isValidUrl(arg)) {
            console.log('[extractImage] result=invalid-arg (not a strict https URL)');
            return { error: 'invalid-arg' };
        }
        console.log('[extractImage] fetching image URL (host=' + (() => { try { return new URL(arg).hostname; } catch { return '?'; } })() + ')');
        const fetched = await fetchImageUrl(arg, opts);
        console.log('[extractImage] result=ok source=url bytes=' + fetched.buffer.length);
        return { buffer: fetched.buffer, mime: fetched.mime, source: 'url' };
    }

    const downloadFn = opts.downloadMediaMessage || downloadMediaMessage;
    const chatId = opts.chatId || message?.key?.remoteJid || '';
    const unwrapped = unwrapMessage(message?.message);

    // ১) নিজের মেসেজের ছবি (caption-সহ `.removebg` লিখে ছবি পাঠানো)।
    let found = findImageNode(unwrapped);
    let dlKey = message?.key || null;
    let source = 'own';
    if (found && found.kind === 'sticker') source = 'sticker';
    else if (found && found.kind === 'document') source = 'document';

    // ২) quoted মেসেজের ছবি (reply)।
    if (!found) {
        const ctx = contextInfoOf(unwrapped);
        const quoted = ctx?.quotedMessage;
        if (quoted) {
            const qUnwrapped = unwrapMessage(quoted);
            found = findImageNode(qUnwrapped);
            if (found) {
                source = 'quoted';
                dlKey = {
                    remoteJid: chatId,
                    id: ctx.stanzaId,
                    participant: ctx.participant
                };
            }
        }
    }

    if (!found) {
        // v5.0 §4 — outcome-লগ: আগের কোডে no-image পথ (usage-কার্ড)
        // কিছুই লগ করত না — Railway-লগে 3টি .removebg চেষ্টার কোনো
        // outcome-লাইন না-থাকার একটা কারণ এটাই (ephemeral/view-once/
        // document-রিপ্লাই এখানে পড়ত)।
        console.log('[extractImage] result=none (no image in own/quoted message)');
        return null;
    }

    // downloadMediaMessage-কে unwrapped কনটেন্ট + সঠিক key দিতে হয়
    // (sticker.js:48-61-এর প্যাটার্ন); reuploadRequest থাকলে পুরোনো
    // quoted ছবির expired directPath-ও ফেরত পাওয়া যায়।
    // v5.0 §4 — 30s টাইমআউট: আগের downloadContentFromMessage +
    // uploadImage-এ কোনো টাইমআউট ছিল না — আটকে গেলে চিরকাল নীরব
    // থাকত (Railway-নীরবতার দ্বিতীয় সম্ভাব্য কারণ)।
    const dlMsg = { key: dlKey, message: { [found.key]: found.node } };
    console.log('[extractImage] result=found source=' + source + ' kind=' + found.kind + ' — downloading');
    const attempt = downloadFn(dlMsg, 'buffer', {}, {
        logger: undefined,
        reuploadRequest: sock?.updateMediaMessage
    });
    const timeout = new Promise((_, reject) => setTimeout(() => {
        const err = new Error('media download timed out');
        err.code = 'ETIMEDOUT';
        reject(err);
    }, MEDIA_DOWNLOAD_TIMEOUT_MS));
    const buffer = await Promise.race([attempt, timeout]);
    if (!buffer || !buffer.length) {
        console.log('[extractImage] result=empty (download returned no bytes)');
        return null;
    }
    console.log('[extractImage] result=ok source=' + source + ' bytes=' + buffer.length);
    return {
        buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
        mime: String(found.node.mimetype || 'image/jpeg'),
        source
    };
}

module.exports = {
    extractImage,
    fetchImageUrl,
    argsToText,
    argsToString,
    isValidUrl,
    isTlsError,
    findImageNode,
    MAX_URL_IMAGE_BYTES,
    MEDIA_DOWNLOAD_TIMEOUT_MS
};
