'use strict';
/**
 * Maya M3a — .npm — npm প্যাকেজ খোঁজা (registry.npmjs.org, keyless)।
 * ব্যবহার: .npm <প্যাকেজের নাম>
 * FEE Search/npm.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.npm <প্যাকেজের নাম>` — যেমন `.npm axios`';

/** Pure: npm search ফলাফল → কার্ড-সারি (সর্বোচ্চ ৫টি)। */
function formatSearch(data) {
    const objs = (data && data.objects) || [];
    const rows = [];
    objs.slice(0, 5).forEach((o, i) => {
        const p = (o && o.package) || {};
        if (!p.name) return;
        rows.push(`${i + 1}. ${p.name}@${p.version || '?'}`);
        if (p.description) rows.push(`   ${String(p.description).slice(0, 140)}`);
        if (p.links && p.links.npm) rows.push(`   ${p.links.npm}`);
    });
    return rows;
}

async function npmCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'npm');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get('https://registry.npmjs.org/-/v1/search', {
            params: { text: query, size: 5 },
            timeout: 8000,
        });
        const rows = formatSearch(res && res.data);
        if (!rows.length) {
            await S.reply(sock, chatId, message, `“${query}” নামে কোনো npm প্যাকেজ পাওয়া যায়নি।`);
            return;
        }
        await S.reply(sock, chatId, message, S.card('📦 npm প্যাকেজ', rows));
    } catch (e) {
        console.error('[npm] search failed:', e && e.message);
        await S.reply(sock, chatId, message, 'npm খুঁজতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = npmCommand;
module.exports.formatSearch = formatSearch;
