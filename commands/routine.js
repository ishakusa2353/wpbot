'use strict';
/**
 * O3 .routine — দৈনিক রুটিন পরিকল্পনা।
 * `.routine add 06:00 ফজর নামাজ` / `.routine today` / `.routine done 1`
 * Per-chat state via lib/origStore.js. Pure helpers exported for .sokal (O21).
 */
const S = require('../lib/origStore');

const NS = 'routine';
const USAGE = 'ব্যবহার: `.routine add ০৬:০০ ফজর নামাজ` • `.routine today` — আজকের তালিকা • `.routine done ১` — সম্পন্ন চিহ্ন';

function loadRoutine(chatId) {
    return S.load(NS, chatId, { items: [] }) || { items: [] };
}

/** Today's items: done-flags reset automatically on a new day. */
function todayItems(state, today = S.todayKey()) {
    const items = (state && Array.isArray(state.items) ? state.items : []).map((it) => ({
        time: it.time, text: it.text,
        done: it.doneDate === today ? true : false
    }));
    return items.sort((a, b) => a.time.localeCompare(b.time));
}

/** Pure: routine lines for .sokal. */
function routineLines(chatId) {
    const state = loadRoutine(chatId);
    const items = todayItems(state);
    if (!items.length) return ['আজকের রুটিন সেট করা নেই — `.routine add ০৬:০০ কাজ` দিয়ে যোগ করুন।'];
    const done = items.filter((i) => i.done).length;
    const lines = ['আজকের রুটিন: ' + S.bn(done) + '/' + S.bn(items.length) + ' সম্পন্ন'];
    for (const it of items.slice(0, 6)) {
        lines.push((it.done ? '✅ ' : '⬜ ') + it.time + ' — ' + it.text);
    }
    if (items.length > 6) lines.push('… আরও ' + S.bn(items.length - 6) + 'টি');
    return lines;
}

async function routineCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'routine');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadRoutine(chatId);

    if (sub === 'add') {
        const m = rest.match(/^(\S+)\s+([\s\S]+)$/);
        const t = m ? S.parseTimeHHMM(m[1]) : null;
        if (!t || !m) return S.reply(sock, chatId, message, S.err('সময় HH:MM আকারে দিন। যেমন: `.routine add ০৬:০০ ফজর নামাজ`'));
        const text = m[2].trim().slice(0, 80);
        state.items.push({ time: S.fmtTimeHHMM(t.h, t.m), text, doneDate: '', ts: Date.now() });
        state.items.sort((x, y) => x.time.localeCompare(y.time));
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('রুটিনে যোগ হয়েছে: ' + S.fmtTimeHHMM(t.h, t.m) + ' — ' + text));
    }

    if (sub === 'done') {
        const n = Number(S.enDigits(rest.split(/\s+/)[0] || ''));
        const items = todayItems(state);
        if (!Number.isInteger(n) || n < 1 || n > items.length) {
            return S.reply(sock, chatId, message, S.err('সঠিক নম্বর দিন। `.routine today` দিয়ে তালিকা দেখুন।'));
        }
        const target = items[n - 1];
        const raw = state.items.find((it) => it.time === target.time && it.text === target.text);
        if (raw) raw.doneDate = S.todayKey();
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('সম্পন্ন! ✅ ' + target.time + ' — ' + target.text));
    }

    if (sub === 'today' || sub === '' || sub === 'list') {
        const items = todayItems(state);
        if (!items.length) return S.reply(sock, chatId, message, S.info('আজকের কোনো রুটিন নেই।\n' + USAGE));
        const done = items.filter((i) => i.done).length;
        const rows = ['আজকের রুটিন: ' + S.bn(done) + '/' + S.bn(items.length) + ' সম্পন্ন', ''];
        items.forEach((it, i) => rows.push(S.bn(i + 1) + '. ' + (it.done ? '✅ ' : '⬜ ') + it.time + ' — ' + it.text));
        rows.push('', 'সম্পন্ন করতে: `.routine done নম্বর`');
        return S.reply(sock, chatId, message, S.card('🗓️ আজকের রুটিন', rows));
    }

    if (sub === 'clear') {
        S.save(NS, chatId, { items: [] });
        return S.reply(sock, chatId, message, S.ok('সব রুটিন মুছে ফেলা হয়েছে।'));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = routineCommand;
module.exports.loadRoutine = loadRoutine;
module.exports.todayItems = todayItems;
module.exports.routineLines = routineLines;
