'use strict';
/**
 * Maya M3a — .country — দেশের তথ্য (restcountries.com, keyless)।
 * ব্যবহার: .country <দেশের নাম> — যেমন .country Bangladesh
 * FEE General/country.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.country <দেশের নাম>` — যেমন `.country Bangladesh`';

/** Pure: restcountries রেকর্ড → কার্ড-সারি। */
function formatCountry(c) {
    const name = (c && c.name && (c.name.common || c.name.official)) || 'অজানা';
    const rows = [`*${name}*`];
    if (c && c.capital && c.capital.length) rows.push(`রাজধানী: ${c.capital.join(', ')}`);
    if (c && c.region) rows.push(`অঞ্চল: ${c.region}${c.subregion ? ' — ' + c.subregion : ''}`);
    if (typeof c.population === 'number') rows.push(`জনসংখ্যা: ${c.population.toLocaleString('en-US')}`);
    if (c && c.languages) rows.push(`ভাষা: ${Object.values(c.languages).join(', ')}`);
    if (c && c.currencies) {
        const cur = Object.values(c.currencies)
            .map((x) => `${x.name || ''}${x.symbol ? ' (' + x.symbol + ')' : ''}`.trim())
            .filter(Boolean);
        if (cur.length) rows.push(`মুদ্রা: ${cur.join(', ')}`);
    }
    if (c && c.timezones && c.timezones.length) rows.push(`সময় অঞ্চল: ${c.timezones.slice(0, 3).join(', ')}`);
    if (c && c.maps && c.maps.googleMaps) rows.push(`মানচিত্র: ${c.maps.googleMaps}`);
    return rows;
}

async function countryCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'country');
    if (!query) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        let res;
        try {
            res = await axios.get(
                `https://restcountries.com/v3.1/name/${encodeURIComponent(query)}?fullText=true`,
                { timeout: 8000 }
            );
        } catch (e) {
            if (e && e.response && e.response.status === 404) {
                res = await axios.get(
                    `https://restcountries.com/v3.1/name/${encodeURIComponent(query)}`,
                    { timeout: 8000 }
                );
            } else {
                throw e;
            }
        }
        const list = res && res.data;
        if (!Array.isArray(list) || !list.length) {
            await S.reply(sock, chatId, message, `“${query}” নামে কোনো দেশ পাওয়া যায়নি। বানান দেখে আবার চেষ্টা করো।`);
            return;
        }
        await S.reply(sock, chatId, message, S.card('🌍 দেশের তথ্য', formatCountry(list[0])));
    } catch (e) {
        console.error('[country] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'দেশের তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = countryCommand;
module.exports.formatCountry = formatCountry;
