'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya FOLD (merged) — `.brat <লেখা>` — brat-স্টাইলের ছবি/স্টিকার।
 *
 * MERGE of M3b (FEE/nexray API) + M7 (neoxr, local SVG) — fold 2026-11-30.
 * দুটো ব্যাকএন্ডই রাখা হয়েছে, এই ক্রমে:
 *   1. ইনজেক্ট করা renderFn থাকলে সেটা (M7 টেস্ট-পথ)।
 *   2. nexray API (M3b) — আসল brat স্টিকার; keyless; sharp/webpmux
 *      থাকলে স্টিকার, না-থাকলে PNG ছবি।
 *   3. API ব্যর্থ হলে লোকাল SVG→PNG রেন্ডার (M7, sharp) — অফলাইনেও চলে।
 * সীমা: লেখা ≤ 100 অক্ষর (M3b চুক্তি — M7-এর 120 নয়; M3b টেস্ট
 * `100 অক্ষরের মধ্যে` বার্তা চায়)। চাবি লাগে না।
 * sharp / node-webpmux লেজি-লোড (ফাংশনের ভেতরে require) — 4GB RAM সিদ্ধান্ত।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const crypto = require('crypto');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

const MAX_TEXT = 100;

let renderFn = null;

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
function getRawArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    if (Array.isArray(argsText)) { const j = argsText.join(' ').trim(); if (j) return j; }
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

// --- M7 local SVG renderer ---
function escapeXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function wrapText(text, maxChars) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
        if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; }
        else cur = (cur + ' ' + w).trim();
    }
    if (cur) lines.push(cur);
    return lines;
}
function buildBratSvg(text) {
    const lines = wrapText(text, 16).slice(0, 6);
    const fontSize = lines.length > 3 ? 52 : 64;
    const lineHeight = fontSize * 1.15;
    const totalH = lines.length * lineHeight;
    const startY = 256 - totalH / 2 + fontSize * 0.8;
    const tspans = lines.map((l, i) =>
        `<text x="256" y="${(startY + i * lineHeight).toFixed(1)}" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="bold" fill="#000000" text-anchor="middle">${escapeXml(l)}</text>`
    ).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#8ACE00"/>${tspans}</svg>`;
}
async function renderBrat(text, renderImpl) {
    const svg = buildBratSvg(text);
    if (renderImpl) return renderImpl(svg);
    const sharp = require('sharp'); // lazy — heavy dep, only on use
    return sharp(Buffer.from(svg)).png().toBuffer();
}

// --- M3b sticker path (nexray PNG → webp sticker) ---
async function toSticker(pngBuffer) {
    let sharp, webp;
    try { sharp = require('sharp'); } catch { return null; } // lazy — heavy dep
    try { webp = require('node-webpmux'); } catch { return null; }
    const webpBuffer = await sharp(pngBuffer).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 90 }).toBuffer();
    const img = new webp.Image();
    await img.load(webpBuffer);
    const json = {
        'sticker-pack-id': crypto.randomBytes(32).toString('hex'),
        'sticker-pack-name': settings.packname || 'Ishak Ai',
        'emojis': ['✨']
    };
    const exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
    const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
    const exif = Buffer.concat([exifAttr, jsonBuffer]);
    exif.writeUIntLE(jsonBuffer.length, 14, 4);
    img.exif = exif;
    return img.save(null);
}

async function bratCommand(sock, chatId, message, argsText) {
    const p = prefix();
    const text = getRawArgs(message, argsText);
    if (!text) {
        await reply(sock, chatId, message, fmt('warn',
            '✨ *Ishak Ai • Brat স্টিকার*\n\n' +
            `ব্যবহার: \`${p}brat <লেখা>\`\n` +
            `যেমন: \`${p}brat hello world\`\n\n` +
            BRAND_FOOTER_TEXT));
        return;
    }
    if (text.length > MAX_TEXT) {
        await reply(sock, chatId, message, fmt('warn', `❌ লেখা ${MAX_TEXT} অক্ষরের মধ্যে রাখো।`));
        return;
    }
    // 1) injected renderer (M7 test path / custom render)
    if (renderFn) {
        try {
            const png = await renderBrat(text, renderFn);
            if (png && png.length) {
                await sock.sendMessage(chatId, { image: png, caption: '' }, { quoted: message });
                return;
            }
        } catch (err) { console.error('[brat:render]', err?.message || err); }
    }
    // 2) nexray API → sticker (M3b path; keyless)
    try {
        const url = `https://api.nexray.web.id/maker/brat?text=${encodeURIComponent(text)}`;
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const pngBuffer = Buffer.from(await res.arrayBuffer());
        if (!pngBuffer.length) throw new Error('খালি ছবি');
        const sticker = await toSticker(pngBuffer).catch(() => null);
        if (sticker) {
            await sock.sendMessage(chatId, { sticker }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { image: pngBuffer, caption: '✨ *Ishak Ai • Brat*\n\n' + BRAND_FOOTER_TEXT }, { quoted: message });
        }
        return;
    } catch (err) {
        console.error('[brat:api]', err?.message || err);
    }
    // 3) local SVG fallback (M7 path — works offline)
    try {
        const png = await renderBrat(text, null);
        if (png && png.length) {
            await sock.sendMessage(chatId, { image: png, caption: '' }, { quoted: message });
            return;
        }
    } catch (err) { console.error('[brat:local]', err?.message || err); }
    await reply(sock, chatId, message, fmt('error', '❌ Brat বানানো যায়নি — একটু পর আবার চেষ্টা করো।'));
}

bratCommand.meta = {
    name: 'brat',
    aliases: [],
    category: 'smart',
    descBengali: 'brat-স্টাইলের সবুজ ব্যাকগ্রাউন্ডের ছবি/স্টিকার বানানো।',
    usage: '.brat <লেখা>',
    perm: 'any'
};
bratCommand.buildBratSvg = buildBratSvg;
bratCommand.wrapText = wrapText;
bratCommand.renderBrat = renderBrat;
bratCommand.setRender = (fn) => { renderFn = fn; };

module.exports = bratCommand;
