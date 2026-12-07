'use strict';
/**
 * Maya M3a — .google — ওয়েব সার্চ (DuckDuckGo HTML, keyless)।
 * ব্যবহার: .google <খোঁজ>
 * FEE Search/google.js Google Custom Search + চাবি চাইত — এখানে চাবি ছাড়া DDG।
 */


const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.google <খোঁজ>` — যেমন `.google ঢাকা আবহাওয়া`';

/** Pure: DDG HTML → ফলাফল [{title, url, snippet}] (সর্বোচ্চ ৫টি)। */
function parseResults(html) {
    const cheerio = require('cheerio'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const $ = cheerio.load(String(html || ''));
    const out = [];
    $('a.result__a').each((_, el) => {
        if (out.length >= 5) return false;
        const title = $(el).text().trim();
        let url = $(el).attr('href') || '';
        // DDG রিডাইরেক্ট (uddg=) থেকে আসল URL বের করা।
        const m = url.match(/[?&]uddg=([^&]+)/);
        if (m) {
            try { url = decodeURIComponent(m[1]); } catch { /* keep */ }
        }
        if (!title || !url) return;
        const snippet = $(el).closest('.result').find('.result__snippet').text().trim().slice(0, 160);
        out.push({ title, url, snippet });
        return true;
    });
    return out;
}

async function googleCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'google');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get('https://html.duckduckgo.com/html/', {
            params: { q: query },
            headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
            timeout: 10000,
        });
        const results = parseResults(res && res.data);
        if (!results.length) {
            await S.reply(sock, chatId, message, `“${query}” — কিছু পাওয়া যায়নি। অন্য শব্দে খুঁজে দেখো।`);
            return;
        }
        const rows = [];
        results.forEach((r, i) => {
            rows.push(`${i + 1}. ${r.title}`);
            if (r.snippet) rows.push(`   ${r.snippet}`);
            rows.push(`   ${r.url}`);
        });
        await S.reply(sock, chatId, message, S.card('🔍 সার্চ ফলাফল', rows));
    } catch (e) {
        console.error('[google] search failed:', e && e.message);
        await S.reply(sock, chatId, message, 'সার্চ করা যায়নি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = googleCommand;
module.exports.parseResults = parseResults;
