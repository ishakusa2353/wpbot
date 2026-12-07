'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.togif <ইমোজি>` (FEE Editing/togif)।
 *
 * নামে "gif" থাকলেও FEE-র togif আসলে GIF বানায় না — ইমোজিকে Twemoji
 * PNG ছবি হিসেবে পাঠায়। Maya-র `.gif` (Giphy সার্চ) থেকে আলাদা কাজ,
 * তাই আলাদা কমান্ড হিসেবে নতুন। keyless (jsDelivr Twemoji CDN)।
 *
 * ব্যবহার: `.togif 😂` / `.togif ❤️`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

// ইমোজি → Twemoji ফাইলনাম: কোডপয়েন্ট hex, variation selector (fe0f) বাদ।
function emojiToTwemojiCode(emoji) {
    const points = [];
    for (const ch of String(emoji || '')) {
        const cp = ch.codePointAt(0);
        if (!cp) continue;
        const hex = cp.toString(16);
        if (hex === 'fe0f') continue;
        points.push(hex);
    }
    return points.join('-');
}
function twemojiUrl(emoji) {
    const code = emojiToTwemojiCode(emoji);
    if (!code) return null;
    return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${code}.png`;
}

async function togifCommand(sock, chatId, message, args) {
    const p = prefix();
    const raw = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const emoji = raw.split(/\s+/)[0] || '';
    if (!emoji) {
        await sendText(
            '✨ *Ishak Ai • ইমোজি ছবি*\n\n' +
            `ব্যবহার: \`${p}togif <ইমোজি>\`\n` +
            `যেমন: \`${p}togif 😂\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const url = twemojiUrl(emoji);
    if (!url) {
        await sendText('❌ বৈধ ইমোজি দাও।');
        return;
    }

    try {
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error('খালি ছবি');
        await sock.sendMessage(chatId, {
            image: buf,
            caption: `✨ *Ishak Ai • ইমোজি ছবি* ${emoji}\n\n${BRAND_FOOTER_TEXT}`
        }, { quoted: message });
    } catch (err) {
        console.error('[togif]', err?.message || err);
        await sendText('❌ এই ইমোজির ছবি পাওয়া যায়নি — অন্য ইমোজি চেষ্টা করো।');
    }
}

module.exports = togifCommand;
module.exports.emojiToTwemojiCode = emojiToTwemojiCode;
module.exports.twemojiUrl = twemojiUrl;
