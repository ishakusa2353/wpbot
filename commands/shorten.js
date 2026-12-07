'use strict';
/**
 * Maya M3a — .shorten — লিংক ছোট করা (tinyurl.com, keyless)।
 * ব্যবহার: .shorten <URL>
 * FEE Utils/shorten.js + tinyurl.js — একই ব্যাকএন্ড, তাই একটাই ফাইল।
 */

const S = require('../lib/origStore');
const { isSafePublicUrl, normalizeHttpUrl } = require('../lib/mayaUrlGuard');

const USAGE = 'ব্যবহার: `.shorten <URL>` — যেমন `.shorten https://example.com/very/long/link`';

async function shortenCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const raw = S.getArgs(message, args, 'shorten');
    const url = normalizeHttpUrl(raw);
    if (!url || !isSafePublicUrl(url)) {
        await S.reply(sock, chatId, message, USAGE + '\nশুধু সাধারণ পাবলিক ওয়েবসাইটের লিংক দেওয়া যায়।');
        return;
    }
    try {
        const res = await axios.get('https://tinyurl.com/api-create.php', {
            params: { url },
            timeout: 10000,
        });
        const short = String(res && res.data || '').trim();
        if (!short.startsWith('http')) throw new Error('bad short url');
        await S.reply(sock, chatId, message, S.card('🔗 ছোট লিংক', [`আসল: ${url}`, `ছোট: ${short}`]));
    } catch (e) {
        console.error('[shorten] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'লিংক ছোট করা যায়নি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = shortenCommand;
