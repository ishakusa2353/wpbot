'use strict';
/**
 * O9 .freefire — Free Fire কাস্টম রুম আয়োজক (canonical trigger .freefire;
 * ছোট alias .ff-এর জন্য main.js SHORT_CMD_ALIASES-এ wiring দরকার — deferred)।
 * `.freefire room` / `.freefire join` / `.freefire result win 12` / `.freefire top`
 * Per-chat state via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'freefire';
const USAGE = 'ব্যবহার: `.freefire room` — রুম খুলুন • `.freefire join` — স্কোয়াডে যোগ দিন • `.freefire result win ১২` — ম্যাচের ফল • `.freefire top` — লিডারবোর্ড';

function loadState(chatId) {
    return S.load(NS, chatId, { room: null, board: {} }) || { room: null, board: {} };
}

function makeRoomId() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

/** Pure: sorted leaderboard rows from board {uid:{wins,kills,matches,name}}. */
function leaderboard(board) {
    return Object.entries(board || {})
        .map(([id, v]) => ({ id, name: v.name || S.shortId(id), wins: v.wins || 0, kills: v.kills || 0, matches: v.matches || 0 }))
        .sort((a, b) => (b.wins - a.wins) || (b.kills - a.kills));
}

async function freefireCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'freefire');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);
    const uid = S.senderId(message);

    if (sub === 'room') {
        const mode = rest || 'Clash Squad';
        state.room = { id: makeRoomId(), mode: mode.slice(0, 40), squad: [], createdBy: S.senderName(message), ts: Date.now() };
        S.save(NS, chatId, state);
        const rows = [
            'রুম আইডি: ' + state.room.id,
            'মোড: ' + state.room.mode,
            'আয়োজক: ' + state.room.createdBy,
            '',
            'যোগ দিতে: `.freefire join`'
        ];
        return S.reply(sock, chatId, message, S.card('🎮 Free Fire কাস্টম রুম', rows));
    }

    if (sub === 'join') {
        if (!state.room) return S.reply(sock, chatId, message, S.err('এখনো কোনো রুম খোলা হয়নি। `.freefire room` দিয়ে রুম খুলুন।'));
        if (!state.room.squad.some((p) => p.id === uid)) {
            state.room.squad.push({ id: uid, name: S.senderName(message) });
            S.save(NS, chatId, state);
        }
        const names = state.room.squad.map((p, i) => S.bn(i + 1) + '. ' + p.name).join('\n');
        return S.reply(sock, chatId, message, S.card('🎮 স্কোয়াড — রুম ' + state.room.id, [names || 'কেউ যোগ দেয়নি এখনো।']));
    }

    if (sub === 'result') {
        const parts = rest.split(/\s+/);
        const outcome = (parts[0] || '').toLowerCase();
        const kills = Number(S.enDigits(parts[1] || '0')) || 0;
        if (outcome !== 'win' && outcome !== 'জয়' && outcome !== 'lose' && outcome !== 'হার') {
            return S.reply(sock, chatId, message, S.err('ফলাফল দিন: `.freefire result win ১২` অথবা `.freefire result lose ৫`'));
        }
        const won = outcome === 'win' || outcome === 'জয়';
        if (!state.board[uid]) state.board[uid] = { name: S.senderName(message), wins: 0, kills: 0, matches: 0 };
        state.board[uid].matches += 1;
        state.board[uid].kills += kills;
        if (won) state.board[uid].wins += 1;
        state.board[uid].name = S.senderName(message);
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok((won ? 'জয়! 🏆 ' : 'হার — পরের ম্যাচে জয় আসবে! ') + S.senderName(message) + ' — ' + S.bn(kills) + ' কিল। মোট জয়: ' + S.bn(state.board[uid].wins)));
    }

    if (sub === 'top') {
        const board = leaderboard(state.board);
        if (!board.length) return S.reply(sock, chatId, message, S.info('লিডারবোর্ড এখনো খালি — ম্যাচ খেলে `.freefire result win কিল` দিয়ে ফল জানান।'));
        const rows = board.slice(0, 10).map((p, i) => S.bn(i + 1) + '. ' + p.name + ' — ' + S.bn(p.wins) + ' জয় • ' + S.bn(p.kills) + ' কিল • ' + S.bn(p.matches) + ' ম্যাচ');
        return S.reply(sock, chatId, message, S.card('🏆 Free Fire লিডারবোর্ড', rows));
    }

    if (sub === 'roominfo' || sub === '') {
        if (!state.room) return S.reply(sock, chatId, message, S.info('কোনো রুম খোলা নেই।\n' + USAGE));
        const rows = ['রুম আইডি: ' + state.room.id, 'মোড: ' + state.room.mode, 'স্কোয়াড: ' + S.bn(state.room.squad.length) + ' জন'];
        return S.reply(sock, chatId, message, S.card('🎮 Free Fire রুম', rows));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = freefireCommand;
module.exports.loadState = loadState;
module.exports.leaderboard = leaderboard;
