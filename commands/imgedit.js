'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.imgedit <প্রম্পট>` (FEE Editing/imgedit)।
 *
 * ছবিতে রিপ্লাই দিয়ে (বা ছবির URL + প্রম্পট দিয়ে) AI দিয়ে ছবি
 * এডিট করে — GiftedTech photoeditor এন্ডপয়েন্ট-চেইন (photoeditor →
 * photoeditorv2 → photoeditorv3 → imageeditor → nanobanana → nanobanana v2)।
 * কী: env GIFTEDTECH_API_KEY (FEE-র TOXIC_API_KEY পুনঃব্যবহার নয় — ওটা
 * অন্য বটের কী; কী না-থাকলে পরিষ্কার বাংলা বার্তা, কখনো হার্ডকোড নয়)।
 *
 * ব্যবহার (ছবিতে রিপ্লাই দিয়ে):
 *   `.imgedit make it look like night`
 *   `.imgedit https://example.com/img.jpg রাতের মতো করে দাও`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

const { downloadContentFromMessage } = (() => { try { return require('@whiskeysockets/baileys'); } catch { return {}; } })();
const uploadImage = (() => { try { return require('../lib/uploadImage').uploadImage; } catch { return null; } })();

const GIFTED_BASE = 'https://api.giftedtech.co.ke/api';
const EDIT_ENDPOINTS = Object.freeze([
    { ep: 'photoeditor', extra: {} },
    { ep: 'photoeditorv2', extra: {} },
    { ep: 'photoeditorv3', extra: {} },
    { ep: 'imageeditor', extra: {} },
    { ep: 'nanobanana', extra: {} },
    { ep: 'nanobanana', extra: { model: 'v2' } }
]);

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}
function giftedKey() {
    return String(process.env.GIFTEDTECH_API_KEY || '').trim();
}
function extractImgUrl(data) {
    if (!data || typeof data !== 'object') return null;
    const r = data.result;
    if (typeof r === 'string') return r;
    if (r && typeof r === 'object') {
        if (typeof r.url === 'string') return r.url;
        if (Array.isArray(r.all_outputs) && r.all_outputs[0]) return r.all_outputs[0];
    }
    if (typeof data.url === 'string') return data.url;
    if (typeof data.image === 'string') return data.image;
    return null;
}

async function downloadQuotedOrOwnImage(message) {
    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const imgMsg = quoted?.imageMessage || message.message?.imageMessage;
    if (!imgMsg || typeof downloadContentFromMessage !== 'function') return null;
    const stream = await downloadContentFromMessage(imgMsg, 'image');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

async function makePhotoEdit(imageUrl, prompt) {
    const key = giftedKey();
    let lastErr = null;
    for (const { ep, extra } of EDIT_ENDPOINTS) {
        try {
            const params = new URLSearchParams({ url: imageUrl, prompt, apikey: key, ...extra });
            const res = await fetch(`${GIFTED_BASE}/tools/${ep}?${params}`, { signal: AbortSignal.timeout(60000) });
            if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue; }
            const data = await res.json().catch(() => null);
            const imgUrl = extractImgUrl(data);
            if (!imgUrl) { lastErr = new Error((data && (data.error || data.message)) || 'no output url'); continue; }
            return imgUrl;
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('ছবি এডিট ব্যর্থ হয়েছে');
}

async function imgeditCommand(sock, chatId, message, args) {
    const p = prefix();
    const raw = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const key = giftedKey();
    if (!key) {
        await sendText('❌ ছবি-এডিট API-কী সেট করা নেই। বসকে GIFTEDTECH_API_KEY সেট করতে বলো।');
        return;
    }

    // প্রম্পট: URL থাকলে URL বাদে বাকিটা; না-থাকলে পুরো আর্গুমেন্ট।
    const urlMatch = raw.match(/https?:\/\/\S+/i);
    const prompt = (urlMatch ? raw.replace(urlMatch[0], '') : raw).trim();
    if (!prompt) {
        await sendText(
            '✨ *Ishak Ai • AI ছবি-এডিট*\n\n' +
            'ছবিতে রিপ্লাই দিয়ে প্রম্পট লেখো।\n\n' +
            `ব্যবহার: \`${p}imgedit <প্রম্পট>\`\n` +
            `যেমন: \`${p}imgedit make it look like night\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    // ছবি: রিপ্লাই/নিজের ছবি → আপলোড → URL; না-হলে আর্গুমেন্টের URL।
    let imageUrl = urlMatch ? urlMatch[0] : null;
    if (!imageUrl) {
        try {
            const buf = await downloadQuotedOrOwnImage(message);
            if (buf && buf.length && uploadImage) imageUrl = await uploadImage(buf);
        } catch {}
    }
    if (!imageUrl) {
        await sendText(
            '❌ কোনো ছবি পাওয়া যায়নি — ছবিতে রিপ্লাই দিয়ে আবার চেষ্টা করো, বা ছবির লিংক দাও।\n\n' +
            `ব্যবহার: \`${p}imgedit <প্রম্পট>\``
        );
        return;
    }

    try {
        const resultUrl = await makePhotoEdit(imageUrl, prompt);
        await sock.sendMessage(chatId, {
            image: { url: resultUrl },
            caption: `✨ *Ishak Ai • AI ছবি-এডিট*\n\nপ্রম্পট: ${prompt}\n\n${BRAND_FOOTER_TEXT}`
        }, { quoted: message });
    } catch (err) {
        console.error('[imgedit]', err?.message || err);
        await sendText('❌ ছবি এডিট করা যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = imgeditCommand;
module.exports.EDIT_ENDPOINTS = EDIT_ENDPOINTS;
