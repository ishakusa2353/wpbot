'use strict';
/**
 * Maya M3a — .tempinbox — অস্থায়ী ইমেইলের ইনবক্স (nekolabs, keyless)।
 * ব্যবহার: .tempinbox <sessionId>
 * FEE General/tempinbox.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.tempinbox <sessionId>`\nসেশন ID পেতে প্রথমে `.tempmail` চালাও।';

/** Pure: ইনবক্স-ডেটা → কার্ড-সারি (সর্বোচ্চ ৫টি মেইল)। */
function formatInbox(d) {
    const emails = (d && (d.emails || (d.result && d.result.emails))) || [];
    const total = (d && (typeof d.totalEmails === 'number' ? d.totalEmails : (d.result && d.result.totalEmails))) ?? emails.length;
    if (!emails.length) return { total, rows: [] };
    const rows = [`মোট মেইল: ${total}টি`];
    emails.slice(0, 5).forEach((m, i) => {
        rows.push(`— ${i + 1}. ${m.subject || '(বিষয় নেই)'}`);
        if (m.from) rows.push(`   প্রেরক: ${m.from}`);
        const body = String(m.text || m.body || '').replace(/\s+/g, ' ').trim().slice(0, 150);
        if (body) rows.push(`   ${body}`);
        if (m.downloadUrl) rows.push(`   সংযুক্তি: ${m.downloadUrl}`);
    });
    return { total, rows };
}

async function tempinboxCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const sessionId = S.getArgs(message, args, 'tempinbox');
    if (!sessionId) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const res = await axios.get(
            `https://tempmail.nekolabs.web.id/api/inbox?id=${encodeURIComponent(sessionId)}`,
            { timeout: 15000 }
        );
        const { total, rows } = formatInbox(res && res.data);
        if (!rows.length) {
            await S.reply(sock, chatId, message, 'ইনবক্স খালি — এখনো কোনো মেইল আসেনি।');
            return;
        }
        await S.reply(sock, chatId, message, S.card('📥 অস্থায়ী ইনবক্স', rows));
    } catch (e) {
        console.error('[tempinbox] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'ইনবক্স দেখতে পারিনি — সেশন ID ঠিক আছে কি না দেখো, বা একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = tempinboxCommand;
module.exports.formatInbox = formatInbox;
