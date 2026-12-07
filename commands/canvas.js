'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.canvas <শিরোনাম> | <ধরন> | <লেখা> | <ওয়াটারমার্ক>` (FEE Editing/canvas)।
 *
 * ছবিতে রিপ্লাই দিয়ে (বা ছবির URL দিয়ে) Spotify/YouTube-স্টাইলের
 * থিম-কার্ড বানায় — GiftedTech canvas API।
 * কী: env GIFTEDTECH_API_KEY (FEE-র TOXIC_API_KEY পুনঃব্যবহার নয় — ওটা
 * অন্য বটের কী; কী না-থাকলে পরিষ্কার বাংলা বার্তা, কখনো হার্ডকোড নয়)।
 *
 * ব্যবহার (ছবিতে রিপ্লাই দিয়ে):
 *   `.canvas Blinding Lights | spotify | The Weeknd | Maya`
 *   `.canvas My Video | youtube | Subscribe Now`
 *   `.canvas <শিরোনাম> | <ধরন>` + ছবির URL আর্গুমেন্টেও চলে।
 * ধরন না-দিলে spotify; ভুল ধরন দিলে তালিকাসহ জানানো হয়।
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

const { downloadContentFromMessage } = (() => { try { return require('@whiskeysockets/baileys'); } catch { return {}; } })();
const uploadImage = (() => { try { return require('../lib/uploadImage').uploadImage; } catch { return null; } })();

const CANVAS_TYPES = Object.freeze([
    'spotify', 'youtube', 'google', 'tiktok', 'duckduckgo', 'brave', 'applemusic',
    'soundcloud', 'pinterest', 'playstore', 'happymod', 'apkpure', 'unsplash',
    'wallpaper', 'wattpad', 'weather', 'sticker', 'lyrics', 'shazam', 'web', 'image'
]);

const GIFTED_BASE = 'https://api.giftedtech.co.ke/api';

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

async function makeCanvas(imgUrl, title, type, text, watermark) {
    const key = giftedKey();
    const params = new URLSearchParams({ url: imgUrl, title, type: type || 'spotify', text: text || '', watermark: watermark || 'Maya', apikey: key });
    const res = await fetch(`${GIFTED_BASE}/tools/canvas?${params}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('image')) return Buffer.from(await res.arrayBuffer());
    const data = await res.json().catch(() => null);
    const imgRes = extractImgUrl(data);
    if (imgRes) {
        const ir = await fetch(imgRes, { signal: AbortSignal.timeout(20000) });
        if (ir.ok) return Buffer.from(await ir.arrayBuffer());
    }
    throw new Error((data && (data.error || data.message)) || 'ছবি পাওয়া যায়নি');
}

function buildUsage(p) {
    const typesList = CANVAS_TYPES.map((t) => `• ${t}`).join('\n');
    return '✨ *Ishak Ai • Canvas কার্ড*\n\n' +
        'ছবিতে রিপ্লাই দিয়ে ব্যবহার করো।\n\n' +
        `ব্যবহার: \`${p}canvas <শিরোনাম> | <ধরন> | <লেখা> | <ওয়াটারমার্ক>\`\n` +
        `যেমন: \`${p}canvas Blinding Lights | spotify | The Weeknd | Maya\`\n\n` +
        `ধরন (${CANVAS_TYPES.length}টি):\n${typesList}\n\n` +
        BRAND_FOOTER_TEXT;
}

async function canvasCommand(sock, chatId, message, args) {
    const p = prefix();
    const raw = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const key = giftedKey();
    if (!key) {
        await sendText('❌ Canvas API-কী সেট করা নেই। বসকে GIFTEDTECH_API_KEY সেট করতে বলো।');
        return;
    }

    const parts = raw.split('|').map((s) => s.trim());
    const title = parts[0] || 'Unknown Title';
    const rawType = (parts[1] || 'spotify').toLowerCase();
    const text = parts[2] || '';
    const watermark = parts[3] || 'Maya';

    if (parts[1] && !CANVAS_TYPES.includes(rawType)) {
        await sendText(
            `❌ ভুল ধরন: *${parts[1]}*\n\nবৈধ ধরন:\n${CANVAS_TYPES.join(', ')}`
        );
        return;
    }

    // ছবি: রিপ্লাই/নিজের ছবি → আপলোড → URL; না-হলে আর্গুমেন্টের URL।
    let imageUrl = null;
    try {
        const buf = await downloadQuotedOrOwnImage(message);
        if (buf && buf.length && uploadImage) imageUrl = await uploadImage(buf);
    } catch {}
    if (!imageUrl) {
        const urlMatch = raw.match(/https?:\/\/\S+/i);
        if (urlMatch) imageUrl = urlMatch[0];
    }
    if (!imageUrl) {
        await sendText(buildUsage(p));
        return;
    }

    try {
        const cardBuf = await makeCanvas(imageUrl, title, rawType, text, watermark);
        await sock.sendMessage(chatId, {
            image: cardBuf,
            caption: `✨ *Ishak Ai • Canvas কার্ড*\n\nধরন: ${rawType}\nশিরোনাম: ${title}\n\n${BRAND_FOOTER_TEXT}`
        }, { quoted: message });
    } catch (err) {
        console.error('[canvas]', err?.message || err);
        await sendText('❌ Canvas কার্ড বানানো যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = canvasCommand;
module.exports.CANVAS_TYPES = CANVAS_TYPES;
module.exports.buildUsage = buildUsage;
