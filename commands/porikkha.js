'use strict';
/**
 * O2 .porikkha — পরীক্ষার কাউন্টডাউন।
 * `.porikkha set 2027-02-01 দাখিল` / `.porikkha` (দিন বাকি + আজকের পড়ার লক্ষ্য)
 * Per-chat state via lib/origStore.js. Pure helpers exported for .sokal (O21).
 */
const S = require('../lib/origStore');

const NS = 'porikkha';
const USAGE = 'ব্যবহার: `.porikkha set ২০২৭-০২-০১ দাখিল` — পরীক্ষা সেট করুন • `.porikkha` — কাউন্টডাউন দেখুন';

function loadExam(chatId) {
    return S.load(NS, chatId, null);
}

/** Pure: exam state -> countdown lines (Bengali). */
function examLines(exam, today = S.todayKey()) {
    if (!exam || !exam.date) return null;
    const left = S.daysBetween(today, exam.date);
    if (left === null) return null;
    const lines = ['পরীক্ষা: ' + (exam.name || 'পরীক্ষা')];
    if (left > 0) lines.push('আর বাকি: ' + S.bn(left) + ' দিন');
    else if (left === 0) lines.push('আজই পরীক্ষা! শুভকামনা! 🎯');
    else lines.push('পরীক্ষা শেষ হয়েছে ' + S.bn(-left) + ' দিন আগে।');
    return lines;
}

/** Today's study target from .routine state (pending items count). */
function studyTargetLines(chatId) {
    try {
        const routine = require('./routine');
        const items = routine.loadRoutine(chatId);
        const pending = routine.todayItems(items).filter((it) => !it.done);
        if (!items.items.length) return ['আজকের পড়ার রুটিন এখনো সেট হয়নি — `.routine add ০৬:০০ পড়া` দিয়ে যোগ করুন।'];
        if (!pending.length) return ['আজকের সব পড়া শেষ! 🎉'];
        return ['আজকের পড়ার লক্ষ্য: ' + S.bn(pending.length) + 'টি কাজ বাকি — প্রথমটি: ' + pending[0].time + ' ' + pending[0].text];
    } catch {
        return [];
    }
}

async function porikkhaCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'porikkha');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();

    if (sub === 'set') {
        const rest = a.slice(3).trim();
        const m = rest.match(/^(\d{4}-\d{2}-\d{2})\s+([\s\S]*)$/);
        if (!m || !S.parseDateISO(m[1])) {
            return S.reply(sock, chatId, message, S.err('তারিখ সঠিকভাবে দিন (YYYY-MM-DD)। যেমন: `.porikkha set ২০২৭-০২-০১ দাখিল`'));
        }
        const exam = { name: (m[2] || 'পরীক্ষা').trim().slice(0, 60), date: m[1], setBy: S.senderId(message), ts: Date.now() };
        S.save(NS, chatId, exam);
        const left = S.daysBetween(S.todayKey(), m[1]);
        return S.reply(sock, chatId, message, S.ok(exam.name + ' পরীক্ষা সেট হয়েছে — ' + m[1] + ' (' + S.bn(left) + ' দিন বাকি)'));
    }

    const exam = loadExam(chatId);
    if (!exam) return S.reply(sock, chatId, message, S.info('কোনো পরীক্ষা সেট করা নেই।\n' + USAGE));
    const rows = examLines(exam) || [];
    rows.push('');
    rows.push(...studyTargetLines(chatId));
    return S.reply(sock, chatId, message, S.card('📚 পরীক্ষার কাউন্টডাউন', rows));
}

module.exports = porikkhaCommand;
module.exports.loadExam = loadExam;
module.exports.examLines = examLines;
