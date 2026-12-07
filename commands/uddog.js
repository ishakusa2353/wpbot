'use strict';
/**
 * O8 .uddog — ছোট দোকানের বিক্রি ও বাকি (due) হিসাব।
 * `.uddog add চা ২০` / `.uddog due রহিম ৫০০` / `.uddog ajke` / `.uddog due list`
 * Per-chat state via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'uddog';
const USAGE = 'ব্যবহার: `.uddog add পণ্য দাম` — বিক্রি • `.uddog due নাম টাকা` — বাকি • `.uddog ajke` — আজকের হিসাব • `.uddog due list` — বাকির তালিকা';

function loadState(chatId) {
    return S.load(NS, chatId, { sales: [], dues: [] }) || { sales: [], dues: [] };
}

/** Pure: today's summary { salesTotal, salesCount, dueTotal, topItems }. */
function todaySummary(state, today = S.todayKey()) {
    const sales = (state.sales || []).filter((s) => S.todayKey(new Date(s.ts)) === today);
    const salesTotal = sales.reduce((a, s) => a + (Number(s.price) || 0), 0);
    const counts = {};
    for (const s of sales) counts[s.item] = (counts[s.item] || 0) + 1;
    const topItems = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const dueTotal = (state.dues || []).reduce((a, d) => a + Math.max(0, (Number(d.amount) || 0) - (Number(d.paid) || 0)), 0);
    return { salesTotal, salesCount: sales.length, dueTotal, topItems };
}

async function uddogCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'uddog');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (sub === 'add') {
        const m = rest.match(/^(.+?)\s+(\S+)$/);
        const price = m ? S.parseAmount(m[2]) : null;
        if (!m || !price) return S.reply(sock, chatId, message, S.err('সঠিকভাবে দিন। যেমন: `.uddog add চা ২০`'));
        state.sales.push({ item: m[1].trim().slice(0, 40), price, by: S.senderName(message), ts: Date.now() });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('বিক্রি যোগ হয়েছে: ' + m[1].trim() + ' — ' + S.money(price)));
    }

    if (sub === 'due') {
        if (rest.toLowerCase() === 'list') {
            const open = (state.dues || []).filter((d) => (Number(d.amount) || 0) > (Number(d.paid) || 0));
            if (!open.length) return S.reply(sock, chatId, message, S.info('কারো কাছে কোনো বাকি নেই। 🎉'));
            const rows = open.map((d, i) => S.bn(i + 1) + '. ' + d.name + ' — বাকি ' + S.money(d.amount - d.paid) + ' (মোট ' + S.money(d.amount) + ')');
            rows.push('', 'মোট বাকি: ' + S.money(open.reduce((x, d) => x + (d.amount - d.paid), 0)));
            return S.reply(sock, chatId, message, S.card('📒 উদ্যোগ — বাকির তালিকা', rows));
        }
        const m = rest.match(/^(.+?)\s+(\S+)$/);
        const amount = m ? S.parseAmount(m[2]) : null;
        if (!m || !amount) return S.reply(sock, chatId, message, S.err('সঠিকভাবে দিন। যেমন: `.uddog due রহিম ৫০০`'));
        state.dues.push({ name: m[1].trim().slice(0, 40), amount, paid: 0, ts: Date.now() });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok(m[1].trim() + ' — ' + S.money(amount) + ' বাকি হিসেবে লেখা হয়েছে।'));
    }

    if (sub === 'ajke' || sub === '' || sub === 'today') {
        const sum = todaySummary(state);
        const rows = [
            'আজকের বিক্রি: ' + S.money(sum.salesTotal) + ' (' + S.bn(sum.salesCount) + 'টি)',
            'মোট বাকি: ' + S.money(sum.dueTotal),
            ''
        ];
        if (sum.topItems.length) {
            rows.push('*সবচেয়ে বেশি বিক্রি:*');
            for (const [item, n] of sum.topItems) rows.push(item + ' — ' + S.bn(n) + ' বার');
        } else rows.push('আজ এখনো কোনো বিক্রি হয়নি।');
        return S.reply(sock, chatId, message, S.card('🏪 উদ্যোগ — আজকের হিসাব', rows));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = uddogCommand;
module.exports.loadState = loadState;
module.exports.todaySummary = todaySummary;
