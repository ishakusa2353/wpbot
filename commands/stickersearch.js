'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .stickersearch — Tenor GIF খোঁজা (চাবি .env থেকে)।
 * ব্যবহার: .stickersearch <খোঁজ> — যেমন .stickersearch happy
 * FEE Search/stickersearch.js-তে হার্ডকোড করা Tenor চাবি ছিল — তা কখনো
 * ব্যবহার করা হবে না। চাবি না থাকলে পরিষ্কার বার্তা দেখানো হয়।
 * GIF গুলো ছবি হিসেবে পাঠানো হয় (WhatsApp অ্যানিমেটেড GIF দেখায়)।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.stickersearch <খোঁজ>` — যেমন `.stickersearch happy`';
const NO_KEY = 'Tenor চাবি সেট করা নেই — বসকে .env-এ TENOR_API_KEY যোগ করতে বলো, তারপর আবার চেষ্টা করো।';

/** Pure: Tenor ফলাফল → GIF URL তালিকা (সর্বোচ্চ ৩টি)। */
function pickGifs(data) {
    const results = (data && data.results) || [];
    const out = [];
    for (const r of results) {
        const gif = r && r.media_formats && r.media_formats.gif;
        if (gif && gif.url) out.push(gif.url);
        if (out.length >= 3) break;
    }
    return out;
}

async function stickersearchCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'stickersearch');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    const key = process.env.TENOR_API_KEY;
    if (!key) {
        await S.reply(sock, chatId, message, NO_KEY);
        return;
    }
    try {
        const res = await axios.get('https://tenor.googleapis.com/v2/search', {
            params: { q: query, key, client_key: 'maya', limit: 4, media_filter: 'gif' },
            timeout: 10000,
        });
        const gifs = pickGifs(res && res.data);
        if (!gifs.length) {
            await S.reply(sock, chatId, message, `“${query}” — কোনো GIF পাওয়া যায়নি।`);
            return;
        }
        for (const url of gifs) {
            await sock.sendMessage(chatId, { image: { url }, caption: `🎞️ ${query} — ${BRAND_FOOTER_TEXT}` }, { quoted: message });
        }
    } catch (e) {
        console.error('[stickersearch] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'GIF খুঁজতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = stickersearchCommand;
module.exports.pickGifs = pickGifs;
