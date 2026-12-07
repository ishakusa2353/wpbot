'use strict';
/**
 * O12 .golpo — দলগত গল্প লেখা।
 * `.golpo start শিরোনাম` / `.golpo + এক লাইন` / `.golpo read` / `.golpo end`
 * Per-chat state via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'golpo';
const USAGE = 'ব্যবহার: `.golpo start শিরোনাম` — গল্প শুরু • `.golpo + লাইন` — লাইন যোগ • `.golpo read` — পড়ুন • `.golpo end` — শেষ করুন';

function loadState(chatId) {
    return S.load(NS, chatId, { active: null, finished: [] }) || { active: null, finished: [] };
}

async function golpoCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'golpo');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (sub === 'start') {
        if (state.active) return S.reply(sock, chatId, message, S.err('ইতিমধ্যে একটি গল্প চলছে: "' + state.active.title + '" — শেষ করতে `.golpo end` দিন।'));
        if (!rest) return S.reply(sock, chatId, message, S.err('গল্পের শিরোনাম দিন। যেমন: `.golpo start বৃষ্টির রাত`'));
        state.active = { title: rest.slice(0, 80), lines: [], authors: [], startedBy: S.senderName(message), ts: Date.now() };
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('গল্প শুরু! 📖 "' + state.active.title + '"\nসবাই এক লাইন করে যোগ করুন: `.golpo + আপনার লাইন`'));
    }

    if (sub === '+' || a.startsWith('+')) {
        if (!state.active) return S.reply(sock, chatId, message, S.err('এখন কোনো গল্প চলছে না — প্রথমে `.golpo start শিরোনাম` দিন।'));
        const line = (sub === '+' ? rest : a.slice(1).trim());
        if (!line) return S.reply(sock, chatId, message, S.err('লাইনটি লিখুন। যেমন: `.golpo + হঠাৎ বৃষ্টি নামল`'));
        const name = S.senderName(message);
        state.active.lines.push({ by: name, text: line.slice(0, 200) });
        if (!state.active.authors.includes(name)) state.active.authors.push(name);
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok(name + ' লাইন যোগ করলেন — মোট ' + S.bn(state.active.lines.length) + ' লাইন। পড়তে: `.golpo read`'));
    }

    if (sub === 'read') {
        if (!state.active) return S.reply(sock, chatId, message, S.info('এখন কোনো গল্প চলছে না।\n' + USAGE));
        if (!state.active.lines.length) return S.reply(sock, chatId, message, S.info('গল্প "' + state.active.title + '" শুরু হয়েছে, কিন্তু এখনো কোনো লাইন যোগ হয়নি।'));
        const rows = ['*' + state.active.title + '*', ''];
        state.active.lines.forEach((l, i) => rows.push(S.bn(i + 1) + '. ' + l.text + ' — _' + l.by + '_'));
        return S.reply(sock, chatId, message, S.card('📖 গল্প — ' + state.active.title, rows));
    }

    if (sub === 'end') {
        if (!state.active) return S.reply(sock, chatId, message, S.err('শেষ করার মতো কোনো গল্প চলছে না।'));
        const done = state.active;
        state.finished.push({ title: done.title, lines: done.lines, authors: done.authors, ts: Date.now() });
        state.active = null;
        S.save(NS, chatId, state);
        const rows = ['*' + done.title + '* — সমাপ্ত! 🎉', ''];
        done.lines.forEach((l, i) => rows.push(S.bn(i + 1) + '. ' + l.text + ' — _' + l.by + '_'));
        rows.push('', 'লেখক: ' + (done.authors.join(', ') || '—'));
        rows.push('মোট লাইন: ' + S.bn(done.lines.length));
        return S.reply(sock, chatId, message, S.card('📖 গল্প সমাপ্ত', rows));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = golpoCommand;
module.exports.loadState = loadState;
