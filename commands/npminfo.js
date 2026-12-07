'use strict';
/**
 * Maya M3a — .npminfo — npm প্যাকেজের বিস্তারিত (registry.npmjs.org, keyless)।
 * ব্যবহার: .npminfo <প্যাকেজের নাম> — যেমন .npminfo axios
 * FEE Utils/npminfo.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.npminfo <প্যাকেজের নাম>` — যেমন `.npminfo axios`';

/** Pure: registry মেটাডেটা → কার্ড-সারি। */
function formatInfo(d) {
    const rows = [];
    if (!d) return rows;
    const latest = d['dist-tags'] && d['dist-tags'].latest;
    const ver = latest && d.versions && d.versions[latest];
    rows.push(`*${d.name || ''}@${latest || '?'}*`);
    if (ver && ver.description) rows.push(String(ver.description).slice(0, 300));
    if (d.license) rows.push(`লাইসেন্স: ${d.license}`);
    if (ver && ver.author) rows.push(`লেখক: ${typeof ver.author === 'string' ? ver.author : (ver.author.name || '')}`);
    if (ver && ver.dependencies) rows.push(`নির্ভরতা: ${Object.keys(ver.dependencies).length}টি`);
    if (ver && ver.homepage) rows.push(`হোমপেজ: ${ver.homepage}`);
    if (d.time && d.time.created) rows.push(`তৈরি: ${String(d.time.created).slice(0, 10)}`);
    return rows;
}

async function npminfoCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const name = S.getArgs(message, args, 'npminfo');
    if (!name || !/^[a-z0-9@][a-z0-9@/._-]*$/i.test(name)) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get(`https://registry.npmjs.org/${encodeURIComponent(name)}`, { timeout: 8000 });
        const rows = formatInfo(res && res.data);
        if (!rows.length) {
            await S.reply(sock, chatId, message, `“${name}” নামে কোনো প্যাকেজ পাওয়া যায়নি।`);
            return;
        }
        await S.reply(sock, chatId, message, S.card('📦 npm তথ্য', rows));
    } catch (e) {
        if (e && e.response && e.response.status === 404) {
            await S.reply(sock, chatId, message, `“${name}” নামে কোনো প্যাকেজ পাওয়া যায়নি।`);
            return;
        }
        console.error('[npminfo] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'প্যাকেজের তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = npminfoCommand;
module.exports.formatInfo = formatInfo;
