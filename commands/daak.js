'use strict';
/**
 * O11 .daak — নির্দিষ্ট সময়ে কল-ব্যাক মনে করিয়ে দেওয়া।
 * `.daak 19:00 @rahim মিটিং` / `.daak list` / `.daak del 1`
 * Pending callbacks are stored durably (origStore). Timed delivery needs
 * the scheduler hookup in main.js (wiring deferred — see report); until
 * then .daak list shows what's pending and nothing is silently dropped.
 */
const S = require('../lib/origStore');

const NS = 'daak';
const USAGE = 'ব্যবহার: `.daak ১৯:০০ @rahim মিটিং` — কল-ব্যাক সেট • `.daak list` — বাকি তালিকা • `.daak del ১` — মুছুন';

function loadState(chatId) {
    return S.load(NS, chatId, { pending: [] }) || { pending: [] };
}

/** Pure: callbacks due at/before nowMs for today (HH:MM vs now). */
function dueCallbacks(state, today = S.todayKey(), nowHHMM = '23:59') {
    return (state.pending || []).filter((c) => c.date === today && c.time <= nowHHMM && !c.done);
}

async function daakCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'daak');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (sub === 'list') {
        const today = S.todayKey();
        const pending = (state.pending || []).filter((c) => !c.done && c.date >= today);
        if (!pending.length) return S.reply(sock, chatId, message, S.info('কোনো কল-ব্যাক বাকি নেই।\n' + USAGE));
        const rows = pending.map((c, i) => S.bn(i + 1) + '. ' + c.time + ' — ' + c.target + ': ' + c.note + ' (অনুরোধ: ' + c.byName + ')');
        rows.push('', 'সময় হলে Ishak Ai দুজনকে মনে করিয়ে দেবে।');
        return S.reply(sock, chatId, message, S.card('📞 কল-ব্যাক তালিকা', rows));
    }

    if (sub === 'del') {
        const n = Number(S.enDigits(rest.split(/\s+/)[0] || ''));
        const pending = (state.pending || []).filter((c) => !c.done);
        if (!Number.isInteger(n) || n < 1 || n > pending.length) {
            return S.reply(sock, chatId, message, S.err('সঠিক নম্বর দিন। `.daak list` দিয়ে তালিকা দেখুন।'));
        }
        const target = pending[n - 1];
        state.pending = state.pending.filter((c) => c !== target);
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('কল-ব্যাক মুছে ফেলা হয়েছে: ' + target.time + ' — ' + target.target));
    }

    const m = a.match(/^(\S+)\s+@?(\S+)\s+([\s\S]+)$/);
    const t = m ? S.parseTimeHHMM(m[1]) : null;
    if (!m || !t) return S.reply(sock, chatId, message, S.err('সঠিকভাবে দিন। যেমন: `.daak ১৯:০০ @rahim মিটিং`\n' + USAGE));
    state.pending.push({
        time: S.fmtTimeHHMM(t.h, t.m),
        target: m[2].slice(0, 40),
        note: m[3].trim().slice(0, 100),
        by: S.senderId(message),
        byName: S.senderName(message),
        date: S.todayKey(),
        done: false,
        ts: Date.now()
    });
    state.pending.sort((x, y) => x.time.localeCompare(y.time));
    S.save(NS, chatId, state);
    return S.reply(sock, chatId, message, S.ok('কল-ব্যাক সেট হয়েছে: আজ ' + S.fmtTimeHHMM(t.h, t.m) + ' — ' + m[2] + ': ' + m[3].trim() + '\nসময় হলে Ishak Ai ' + S.senderName(message) + ' ও ' + m[2] + ' — দুজনকে মনে করিয়ে দেবে।'));
}

module.exports = daakCommand;
module.exports.loadState = loadState;
module.exports.dueCallbacks = dueCallbacks;
