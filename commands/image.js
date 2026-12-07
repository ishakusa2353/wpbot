'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .image — ছবি খোঁজা ও পাঠানো (Openverse, keyless)।
 * ব্যবহার: .image <খোঁজ> — যেমন .image cat
 * FEE Downloads/image.js Google CSE + চাবি চাইত — এখানে চাবি ছাড়া Openverse।
 * (Maya-র simage.js স্টিকার→ছবি কনভার্টার — আলাদা ফিচার, এটি সার্চ।)
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.image <খোঁজ>` — যেমন `.image cat`';

/** Pure: Openverse ফলাফল → প্রথম ছবি {url, title, source} বা null। */
function pickImage(data) {
    const results = (data && data.results) || [];
    const first = results.find((r) => r && r.url);
    if (!first) return null;
    return {
        url: first.url,
        title: first.title || 'ছবি',
        source: first.foreign_landing_url || '',
    };
}

async function imageCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'image');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get('https://api.openverse.org/v1/images/', {
            params: { q: query, page_size: 1, license_type: 'all' },
            timeout: 10000,
        });
        const img = pickImage(res && res.data);
        if (!img) {
            await S.reply(sock, chatId, message, `“${query}” — কোনো ছবি পাওয়া যায়নি। অন্য শব্দে খুঁজে দেখো।`);
            return;
        }
        const caption = `🖼️ ${img.title}${img.source ? '\nউৎস: ' + img.source : ''}\n${BRAND_FOOTER_TEXT}`;
        await sock.sendMessage(chatId, { image: { url: img.url }, caption }, { quoted: message });
    } catch (e) {
        console.error('[image] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ছবি আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = imageCommand;
module.exports.pickImage = pickImage;
