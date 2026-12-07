'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .wallpaper — ওয়ালপেপার ছবি (Openverse, keyless)।
 * ব্যবহার: .wallpaper <খোঁজ> — যেমন .wallpaper mountain
 * FEE Search/wallpaper.js uhdpaper.com স্ক্র্যাপ করত (ভঙ্গুর) — এখানে Openverse API।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.wallpaper <খোঁজ>` — যেমন `.wallpaper mountain`';

/** Pure: Openverse ফলাফল → [{url, title, source}] (সর্বোচ্চ ৩টি)। */
function pickImages(data) {
    const results = (data && data.results) || [];
    return results.slice(0, 3)
        .map((r) => ({
            url: r && r.url,
            title: (r && r.title) || 'ওয়ালপেপার',
            source: (r && r.foreign_landing_url) || '',
        }))
        .filter((x) => x.url);
}

async function wallpaperCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'wallpaper');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get('https://api.openverse.org/v1/images/', {
            params: { q: query, page_size: 3, license_type: 'all' },
            timeout: 10000,
        });
        const images = pickImages(res && res.data);
        if (!images.length) {
            await S.reply(sock, chatId, message, `“${query}” — কোনো ছবি পাওয়া যায়নি। অন্য শব্দে খুঁজে দেখো।`);
            return;
        }
        for (const img of images) {
            const caption = `🖼️ ${img.title}${img.source ? '\nউৎস: ' + img.source : ''}\n${BRAND_FOOTER_TEXT}`;
            await sock.sendMessage(chatId, { image: { url: img.url }, caption }, { quoted: message });
        }
    } catch (e) {
        console.error('[wallpaper] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ওয়ালপেপার আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = wallpaperCommand;
module.exports.pickImages = pickImages;
