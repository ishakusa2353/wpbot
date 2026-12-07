'use strict';
/**
 * Maya M3a — .tempmail — অস্থায়ী ইমেইল ঠিকানা (nekolabs, keyless)।
 * ব্যবহার: .tempmail
 * ইনবক্স দেখতে: .tempinbox <sessionId>
 * FEE General/tempmail.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const CREATE_URL = 'https://tempmail.nekolabs.web.id/api/create';

async function tempmailCommand(sock, chatId, message) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    try {
        const res = await axios.get(CREATE_URL, { timeout: 15000 });
        const d = res && res.data;
        const email = d && (d.email || (d.result && d.result.email));
        const sessionId = d && (d.sessionId || (d.result && d.result.sessionId));
        if (!email) {
            await S.reply(sock, chatId, message, 'অস্থায়ী ইমেইল বানানো যায়নি — একটু পরে আবার চেষ্টা করো।');
            return;
        }
        const rows = [`ইমেইল: ${email}`];
        if (sessionId) {
            rows.push(`সেশন: ${sessionId}`);
            rows.push(`ইনবক্স দেখতে: .tempinbox ${sessionId}`);
        }
        if (d && (d.expiresAt || (d.result && d.result.expiresAt))) {
            rows.push(`মেয়াদ: ${d.expiresAt || d.result.expiresAt}`);
        }
        rows.push('নোট: এই ইমেইল অস্থায়ী — গুরুত্বপূর্ণ কাজে ব্যবহার করো না।');
        await S.reply(sock, chatId, message, S.card('📧 অস্থায়ী ইমেইল', rows));
    } catch (e) {
        console.error('[tempmail] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'অস্থায়ী ইমেইল বানানো যায়নি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = tempmailCommand;
