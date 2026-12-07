'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .qr — লেখা/লিংক থেকে QR কোড ছবি (qrcode লাইব্রেরি, লোকাল)।
 * ব্যবহার: .qr <লেখা বা লিংক>
 * FEE Utils/qr.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */
const QRCode = require('qrcode');
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.qr <লেখা বা লিংক>` — যেমন `.qr https://example.com`';

async function qrCommand(sock, chatId, message, args) {
    const text = S.getArgs(message, args, 'qr');
    if (!text) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    if (text.length > 1000) {
        await S.reply(sock, chatId, message, 'লেখাটি অনেক বড় — ১০০০ অক্ষরের মধ্যে লিখো।');
        return;
    }
    try {
        const buf = await QRCode.toBuffer(text, { errorCorrectionLevel: 'M', width: 512, margin: 1 });
        await sock.sendMessage(chatId, {
            image: buf,
            caption: `🔳 QR কোড: ${text.slice(0, 200)}\n${BRAND_FOOTER_TEXT}`,
        }, { quoted: message });
    } catch (e) {
        console.error('[qr] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'QR কোড বানাতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = qrCommand;
