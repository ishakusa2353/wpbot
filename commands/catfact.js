'use strict';
/**
 * Maya M3a — .catfact — এলোমেলো বিড়াল-তথ্য (catfact.ninja, keyless)।
 * ব্যবহার: .catfact
 * FEE General/catfact.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

async function catfactCommand(sock, chatId, message) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    try {
        const res = await axios.get('https://catfact.ninja/fact', { timeout: 8000 });
        const fact = res && res.data && res.data.fact;
        if (!fact) {
            await S.reply(sock, chatId, message, 'আজ বিড়ালের তথ্য আসেনি — একটু পরে আবার চেষ্টা করো।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('🐱 বিড়ালের তথ্য', [String(fact)]));
    } catch (e) {
        console.error('[catfact] fetch failed:', e && e.message);
        await S.reply(sock, chatId, message, 'বিড়ালের তথ্য আনতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = catfactCommand;
