'use strict';
/**
 * O20 .mone — ব্যক্তিগত নোট সংরক্ষণ (per-user, private to the chat).
 * `.mone add <লেখা>` / `.mone list` / `.mone খুঁজুন <শব্দ>` / `.mone del <নম্বর>`
 * Per-user state via lib/origStore.js (mayaAtomicStore write path).
 */
const S = require('../lib/origStore');

const NS = 'mone';
const USAGE = 'ব্যবহার: `.mone add মনে রাখার কথা` • `.mone list` — তালিকা • `.mone খুঁজুন শব্দ` — খুঁজুন • `.mone del ১` — মুছুন';
const MAX_NOTES = 50;

function loadState(chatId) {
    return S.load(NS, chatId, { users: {} }) || { users: {} };
}

function userNotes(state, uid) {
    if (!state.users[uid]) state.users[uid] = { name: '', notes: [] };
    return state.users[uid].notes;
}

/** Pure: case-insensitive substring search over notes. */
function searchNotes(notes, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    return notes.filter((n) => n.text.toLowerCase().includes(q));
}

async function moneCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'mone');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);
    const uid = S.senderId(message);
    const notes = userNotes(state, uid);
    state.users[uid].name = S.senderName(message);

    if (sub === 'add') {
        if (!rest) return S.reply(sock, chatId, message, S.err('নোটের লেখাটি দিন। যেমন: `.mone add কাল সকাল ৭টায় মিটিং`'));
        if (notes.length >= MAX_NOTES) return S.reply(sock, chatId, message, S.err('নোটের সীমা (' + S.bn(MAX_NOTES) + 'টি) পূর্ণ — পুরোনো কিছু মুছে নিন (`.mone del নম্বর`)।'));
        notes.push({ text: rest.slice(0, 300), ts: Date.now() });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('নোট সংরক্ষণ হয়েছে (' + S.bn(notes.length) + ' নম্বর): ' + rest.slice(0, 100)));
    }

    if (sub === 'list' || sub === '' || sub === 'তালিকা') {
        if (!notes.length) return S.reply(sock, chatId, message, S.info('তোমার কোনো নোট নেই এখনো।\n' + USAGE));
        const rows = notes.slice(-12).map((n, i) => S.bn(i + 1) + '. ' + n.text);
        if (notes.length > 12) rows.push('… আরও ' + S.bn(notes.length - 12) + 'টি');
        return S.reply(sock, chatId, message, S.card('📝 আমার নোট (' + S.bn(notes.length) + 'টি)', rows));
    }

    if (sub === 'খুঁজুন' || sub === 'search' || sub === 'খুঁজো') {
        if (!rest) return S.reply(sock, chatId, message, S.err('খোঁজার শব্দ দিন। যেমন: `.mone খুঁজুন মিটিং`'));
        const hits = searchNotes(notes, rest);
        if (!hits.length) return S.reply(sock, chatId, message, S.info('"' + rest + '" — কোনো নোটে মেলেনি।'));
        const rows = hits.map((n, i) => S.bn(i + 1) + '. ' + n.text);
        return S.reply(sock, chatId, message, S.card('🔍 নোট খুঁজুন — "' + rest + '"', rows));
    }

    if (sub === 'del' || sub === 'মুছুন') {
        const n = Number(S.enDigits(rest.split(/\s+/)[0] || ''));
        if (!Number.isInteger(n) || n < 1 || n > notes.length) {
            return S.reply(sock, chatId, message, S.err('সঠিক নম্বর দিন। `.mone list` দিয়ে তালিকা দেখুন।'));
        }
        const removed = notes.splice(n - 1, 1)[0];
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('নোট মুছে ফেলা হয়েছে: ' + removed.text.slice(0, 100)));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = moneCommand;
module.exports.loadState = loadState;
module.exports.searchNotes = searchNotes;
module.exports.MAX_NOTES = MAX_NOTES;
