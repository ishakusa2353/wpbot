'use strict';
/**
 * Maya M3a — .inspectweb — ওয়েবসাইটের শিরোনাম/মেটা তথ্য দেখা (SSRF-গার্ড সহ)।
 * ব্যবহার: .inspectweb <URL>
 * FEE Utils/inspectweb.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */


const S = require('../lib/origStore');
const { isSafePublicUrl, normalizeHttpUrl } = require('../lib/mayaUrlGuard');

const USAGE = 'ব্যবহার: `.inspectweb <URL>` — যেমন `.inspectweb example.com`';

/** Pure: HTML → {title, description, h1Count, linkCount}। */
function parsePage(html) {
    const cheerio = require('cheerio'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const $ = cheerio.load(String(html || ''));
    return {
        title: ($('title').first().text() || '').trim(),
        description: ($('meta[name="description"]').attr('content') || '').trim(),
        h1Count: $('h1').length,
        linkCount: $('a[href]').length,
    };
}

async function inspectwebCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const raw = S.getArgs(message, args, 'inspectweb');
    const url = normalizeHttpUrl(raw);
    if (!url || !isSafePublicUrl(url)) {
        await S.reply(sock, chatId, message, USAGE + '\nশুধু সাধারণ পাবলিক ওয়েবসাইটের লিংক দেওয়া যায়।');
        return;
    }
    try {
        const res = await axios.get(url, {
            timeout: 10000,
            maxContentLength: 2 * 1024 * 1024,
            headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
        });
        const info = parsePage(res.data);
        const rows = [`URL: ${url}`, `স্ট্যাটাস: ${res.status}`];
        if (info.title) rows.push(`শিরোনাম: ${info.title}`);
        if (info.description) rows.push(`বিবরণ: ${info.description.slice(0, 300)}`);
        rows.push(`H1: ${info.h1Count}টি, লিংক: ${info.linkCount}টি`);
        await S.reply(sock, chatId, message, S.card('🔎 ওয়েবসাইট তথ্য', rows));
    } catch (e) {
        console.error('[inspectweb] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ওয়েবসাইটটি দেখা যায়নি — লিংক ঠিক আছে কি না দেখো।');
    }
}

module.exports = inspectwebCommand;
module.exports.parsePage = parsePage;
