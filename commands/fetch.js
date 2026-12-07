'use strict';
/**
 * Maya M3a — .fetch — পাবলিক URL থেকে লেখা আনা (SSRF-গার্ড + 50KB সীমা)।
 * ব্যবহার: .fetch <URL>
 * FEE General/fetch.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');
const { isSafePublicUrl, normalizeHttpUrl } = require('../lib/mayaUrlGuard');

const USAGE = 'ব্যবহার: `.fetch <URL>` — যেমন `.fetch example.com`';
const MAX_BYTES = 50 * 1024;

async function fetchCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const raw = S.getArgs(message, args, 'fetch');
    const url = normalizeHttpUrl(raw);
    if (!url || !isSafePublicUrl(url)) {
        await S.reply(sock, chatId, message, USAGE + '\nশুধু সাধারণ পাবলিক ওয়েবসাইটের লিংক দেওয়া যায়।');
        return;
    }
    try {
        const res = await axios.get(url, {
            timeout: 10000,
            maxContentLength: MAX_BYTES,
            responseType: 'text',
            headers: { 'User-Agent': 'Maya-Bot/1.0 (WhatsApp)' },
        });
        let body = String(res.data || '');
        // HTML হলে ট্যাগ সরিয়ে শুধু লেখা দেখানো হয়।
        const ctype = String((res.headers && res.headers['content-type']) || '');
        if (ctype.includes('html') || /<\s*html/i.test(body)) {
            body = body.replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/&nbsp;/g, ' ')
                .replace(/&amp;/g, '&');
        }
        body = body.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 1500);
        if (!body) {
            await S.reply(sock, chatId, message, 'পেজটি খালি — কোনো লেখা পাওয়া যায়নি।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('🌐 ফেচ ফলাফল', [`URL: ${url}`, body]));
    } catch (e) {
        console.error('[fetch] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'URLটি আনা যায়নি — লিংক ঠিক আছে কি না দেখো।');
    }
}

module.exports = fetchCommand;
