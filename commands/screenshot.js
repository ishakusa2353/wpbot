'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .screenshot — ওয়েবসাইটের স্ক্রিনশট (image.thum.io, keyless)।
 * ব্যবহার: .screenshot <URL>
 * FEE Utils/screenshot.js-র লজিক — Maya-শেল নতুন করে লেখা (SSRF-গার্ড সহ)।
 */
const S = require('../lib/origStore');
const { isSafePublicUrl, normalizeHttpUrl } = require('../lib/mayaUrlGuard');

const USAGE = 'ব্যবহার: `.screenshot <URL>` — যেমন `.screenshot example.com`';

async function screenshotCommand(sock, chatId, message, args) {
    const raw = S.getArgs(message, args, 'screenshot');
    const url = normalizeHttpUrl(raw);
    if (!url || !isSafePublicUrl(url)) {
        await S.reply(sock, chatId, message, USAGE + '\nশুধু সাধারণ পাবলিক ওয়েবসাইটের লিংক দেওয়া যায়।');
        return;
    }
    try {
        const shot = `https://image.thum.io/get/fullpage/${encodeURIComponent(url)}`;
        await sock.sendMessage(chatId, {
            image: { url: shot },
            caption: `📸 স্ক্রিনশট: ${url}\n${BRAND_FOOTER_TEXT}`,
        }, { quoted: message });
    } catch (e) {
        console.error('[screenshot] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'স্ক্রিনশট নিতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = screenshotCommand;
