'use strict';
/**
 * Maya M3a — .technews — সর্বশেষ প্রযুক্তি-খবর (TechCrunch WP API, keyless)।
 * ব্যবহার: .technews
 * FEE General/technews.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

function decodeEntities(s) {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&#8217;/g, "'")
        .replace(/&#8220;/g, '"')
        .replace(/&#8221;/g, '"')
        .replace(/&#8211;/g, '-')
        .replace(/&#8230;/g, '…');
}

function stripTags(s) {
    return String(s || '').replace(/<[^>]*>/g, '');
}

/** Pure: WP-API পোস্ট → কার্ড-সারি (শিরোনাম + লিংক)। */
function formatPosts(posts) {
    const rows = [];
    (posts || []).slice(0, 5).forEach((p, i) => {
        const title = decodeEntities(stripTags(p && p.title && p.title.rendered)).trim();
        if (!title) return;
        rows.push(`${i + 1}. ${title}`);
        if (p.link) rows.push(`   ${p.link}`);
    });
    return rows;
}

async function technewsCommand(sock, chatId, message) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    try {
        const res = await axios.get(
            'https://techcrunch.com/wp-json/wp/v2/posts?per_page=5&_fields=title,link,date',
            { timeout: 10000 }
        );
        const rows = formatPosts(res && res.data);
        if (!rows.length) {
            await S.reply(sock, chatId, message, 'এই মুহূর্তে প্রযুক্তি-খবর পাওয়া যায়নি — একটু পরে আবার চেষ্টা করো।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('📰 প্রযুক্তি-খবর', rows));
    } catch (e) {
        console.error('[technews] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'প্রযুক্তি-খবর আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = technewsCommand;
module.exports.formatPosts = formatPosts;
module.exports.decodeEntities = decodeEntities;
