'use strict';
/**
 * O7 .bijoy — বাংলা ক্যালেন্ডার কনভার্টার (pure local math, no API)।
 * `.bijoy` — আজকের বাংলা তারিখ • `.bijoy 2026-11-30` — যেকোনো তারিখের রূপান্তর।
 * Math lives in lib/banglaCalendar.js (shared with .sokal).
 */
const S = require('../lib/origStore');
const BC = require('../lib/banglaCalendar');

const USAGE = 'ব্যবহার: `.bijoy` — আজকের বাংলা তারিখ • `.bijoy ২০২৬-১১-৩০` — যেকোনো তারিখ';

function dateLines(date, label) {
    const b = BC.getBanglaDate(date);
    const greg = new Intl.DateTimeFormat('bn-BD', { timeZone: 'Asia/Dhaka', year: 'numeric', month: 'long', day: 'numeric' }).format(date);
    return [
        label + ': ' + greg,
        'বাংলা তারিখ: ' + S.bn(b.day) + ' ' + b.monthBn + ' ' + S.bn(b.year) + ' বঙ্গাব্দ',
        'বার: ' + b.weekdayBn
    ];
}

async function bijoyCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'bijoy').trim();
    if (!a) {
        return S.reply(sock, chatId, message, S.card('📅 আজকের বাংলা তারিখ', dateLines(new Date(), 'আজ')));
    }
    const d = S.parseDateISO(S.enDigits(a));
    if (!d) return S.reply(sock, chatId, message, S.err('তারিখ YYYY-MM-DD আকারে দিন। যেমন: `.bijoy ২০২৬-১১-৩০`\n' + USAGE));
    // parseDateISO returns UTC midnight; interpret in Dhaka for conversion.
    const dhakaDate = new Date(d.getTime() + 6 * 60 * 60 * 1000);
    return S.reply(sock, chatId, message, S.card('📅 বাংলা তারিখ', dateLines(dhakaDate, a)));
}

module.exports = bijoyCommand;
module.exports.dateLines = dateLines;
