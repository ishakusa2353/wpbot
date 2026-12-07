'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .bratvid — লেখা থেকে Brat-স্টাইল ভিডিও (nexray API, keyless)।
 * ব্যবহার: .bratvid <লেখা>
 * FEE Utils/bratvid.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.bratvid <লেখা>` — যেমন `.bratvid hello maya`';

async function bratvidCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const text = S.getArgs(message, args, 'bratvid');
    if (!text) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get('https://api.nexray.web.id/maker/bratvid', {
            params: { text },
            responseType: 'arraybuffer',
            timeout: 15000,
        });
        const buf = Buffer.from(res.data);
        if (!buf.length) throw new Error('empty video');
        await sock.sendMessage(chatId, {
            video: buf,
            mimetype: 'video/mp4',
            caption: `🎬 ${text} — ${BRAND_FOOTER_TEXT}`,
        }, { quoted: message });
    } catch (e) {
        console.error('[bratvid] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ভিডিও বানাতে পারিনি — সার্ভার থেকে ভিডিও আসেনি, একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = bratvidCommand;
