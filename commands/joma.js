'use strict';
/**
 * O14 .joma — সঞ্চয় বৃত্ত (সমিতি) ট্র্যাকার।
 * `.joma add ৫০০` / `.joma` — হিসাব • `.joma payout @user` — টাকা দেওয়া
 * Per-chat state via lib/origStore.js. Round-robin payout order = first
 * contribution order; pointer advances after each payout.
 */
const S = require('../lib/origStore');

const NS = 'joma';
const USAGE = 'ব্যবহার: `.joma add ৫০০` — জমা দিন • `.joma` — হিসাব দেখুন • `.joma payout নাম` — টাকা দেওয়া';

function loadState(chatId) {
    return S.load(NS, chatId, { members: {}, order: [], pointer: 0, payouts: [] }) || { members: {}, order: [], pointer: 0, payouts: [] };
}

/** Pure: pot total + per-member totals + next payout member id. */
function circleSummary(state) {
    const members = state.members || {};
    const total = Object.values(members).reduce((a, m) => a + (Number(m.total) || 0), 0);
    const order = state.order || [];
    const nextId = order.length ? order[(state.pointer || 0) % order.length] : null;
    return { total, members, order, nextId, nextName: nextId ? (members[nextId] && members[nextId].name) || S.shortId(nextId) : null };
}

async function jomaCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'joma');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (sub === 'add') {
        const amount = S.parseAmount(rest.split(/\s+/)[0]);
        if (!amount) return S.reply(sock, chatId, message, S.err('সঠিক টাকার অঙ্ক দিন। যেমন: `.joma add ৫০০`'));
        const uid = S.senderId(message);
        if (!state.members[uid]) {
            state.members[uid] = { name: S.senderName(message), total: 0 };
            state.order.push(uid);
        }
        state.members[uid].total += amount;
        state.members[uid].name = S.senderName(message);
        S.save(NS, chatId, state);
        const sum = circleSummary(state);
        return S.reply(sock, chatId, message, S.ok(S.senderName(message) + ' ' + S.money(amount) + ' জমা দিলেন — মোট জমা: ' + S.money(state.members[uid].total) + ' • ভাণ্ডার: ' + S.money(sum.total)));
    }

    if (sub === 'payout') {
        const name = rest.replace(/^@/, '').trim();
        if (!name) return S.reply(sock, chatId, message, S.err('কাকে টাকা দেবেন, নাম দিন। যেমন: `.joma payout রহিম`'));
        const sum = circleSummary(state);
        const target = state.order.map((id) => ({ id, name: state.members[id].name }))
            .find((m) => m.name.toLowerCase().includes(name.toLowerCase()) || S.shortId(m.id) === name);
        if (!target) return S.reply(sock, chatId, message, S.err('"' + name + '" সদস্য তালিকায় নেই।'));
        const amount = sum.total;
        state.payouts.push({ to: target.id, toName: target.name, amount, ts: Date.now() });
        for (const id of state.order) state.members[id].total = 0;
        state.pointer = (state.order.indexOf(target.id) + 1) % Math.max(1, state.order.length);
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('টাকা দেওয়া হয়েছে! 💰 ' + target.name + ' পেলেন ' + S.money(amount) + ' — নতুন চক্র শুরু।'));
    }

    if (sub === '' || sub === 'list' || sub === 'হিসাব') {
        const sum = circleSummary(state);
        if (!sum.order.length) return S.reply(sock, chatId, message, S.info('সমিতি এখনো খালি। প্রথম জমা দিতে: `.joma add ৫০০`\n' + USAGE));
        const rows = ['ভাণ্ডার: ' + S.money(sum.total), ''];
        for (const id of sum.order) {
            rows.push('• ' + sum.members[id].name + ' — ' + S.money(sum.members[id].total));
        }
        rows.push('', 'পরের পালা: ' + (sum.nextName || '—'));
        if (state.payouts.length) {
            const last = state.payouts[state.payouts.length - 1];
            rows.push('শেষ টাকা দেওয়া: ' + last.toName + ' — ' + S.money(last.amount));
        }
        return S.reply(sock, chatId, message, S.card('🤝 জমা — সঞ্চয় বৃত্ত', rows));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = jomaCommand;
module.exports.loadState = loadState;
module.exports.circleSummary = circleSummary;
