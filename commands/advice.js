'use strict';
/**
 * Maya M3a — .advice — এলোমেলো জীবন-উপদেশ (adviceslip, keyless)।
 * ব্যবহার: .advice
 * FEE General/advice.js-র লজিক (adviceslip API) — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.advice` — এলোমেলো একটি উপদেশ দেবে।';

async function adviceCommand(sock, chatId, message) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    try {
        const res = await axios.get('https://api.adviceslip.com/advice', { timeout: 8000 });
        const advice = res && res.data && res.data.slip && res.data.slip.advice;
        if (!advice) {
            await S.reply(sock, chatId, message, 'আজ উপদেশ আসেনি — একটু পরে আবার চেষ্টা করো।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('💡 উপদেশ', [String(advice)]));
    } catch (e) {
        console.error('[advice] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'উপদেশ আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = adviceCommand;
