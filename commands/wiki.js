'use strict';
/**
 * Maya M3a — .wiki — উইকিপিডিয়া সারসংক্ষেপ (keyless)।
 * ব্যবহার: .wiki <বিষয়> — বাংলা লিখলে বাংলা উইকিপিডিয়া থেকে আসবে।
 * FEE Search/wiki.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.wiki <বিষয়>` — যেমন `.wiki বাংলাদেশ`';

function hasBengali(s) {
    return /[\u0980-\u09FF]/.test(String(s || ''));
}

/** Pure: Wikipedia summary → কার্ড-সারি। */
function formatSummary(d) {
    const rows = [];
    if (d && d.title) rows.push(`*${d.title}*`);
    if (d && d.description) rows.push(d.description);
    const extract = d && d.extract ? String(d.extract).slice(0, 800) : '';
    if (extract) rows.push(extract);
    if (d && d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) {
        rows.push(`আরও: ${d.content_urls.desktop.page}`);
    }
    return rows;
}

async function wikiCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'wiki');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    const host = hasBengali(query) ? 'bn.wikipedia.org' : 'en.wikipedia.org';
    try {
        const res = await axios.get(
            `https://${host}/api/rest_v1/page/summary/${encodeURIComponent(query)}`,
            { timeout: 8000, headers: { 'User-Agent': 'Maya-Bot/1.0 (WhatsApp)' } }
        );
        const rows = formatSummary(res && res.data);
        if (!rows.length) {
            await S.reply(sock, chatId, message, `“${query}” নিয়ে উইকিপিডিয়ায় কিছু পাওয়া যায়নি।`);
            return;
        }
        await S.reply(sock, chatId, message, S.card('📚 উইকিপিডিয়া', rows));
    } catch (e) {
        if (e && e.response && e.response.status === 404) {
            await S.reply(sock, chatId, message, `“${query}” নিয়ে উইকিপিডিয়ায় কিছু পাওয়া যায়নি — বানান দেখে আবার চেষ্টা করো।`);
            return;
        }
        console.error('[wiki] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'উইকিপিডিয়া থেকে তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = wikiCommand;
module.exports.formatSummary = formatSummary;
module.exports.hasBengali = hasBengali;
