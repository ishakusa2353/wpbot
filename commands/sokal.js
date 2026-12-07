'use strict';
/**
 * O21 .sokal — সকালের ব্রিফিং কার্ড: O7 বাংলা তারিখ + O6 নামাজের সময়
 * + O2 পরীক্ষার কাউন্টডাউন + O3 আজকের রুটিন — একটিমাত্র প্রিমিয়াম কার্ড।
 * Shared helpers are FACTORED OUT of the O6/O7/O2/O3 modules and required
 * here — logic is never duplicated.
 * Namaz API unreachable -> that section says so plainly (never fake times).
 */
const S = require('../lib/origStore');
const BC = require('../lib/banglaCalendar');
const namaz = require('./namaz');
const porikkha = require('./porikkha');
const routine = require('./routine');

async function sokalCommand(sock, chatId, message, args) {
    const sections = [];

    // O7 — বাংলা তারিখ
    sections.push('📅 ' + BC.getBanglaDateSummary());

    // O6 — নামাজের সময় (API fail -> plain message, never invented)
    try {
        const timings = await namaz.fetchPrayerTimes('Dhaka');
        const nowHHMM = (() => {
            try {
                return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
            } catch { return '00:00'; }
        })();
        const lines = namaz.prayerLines(timings, 'ঢাকা', nowHHMM);
        sections.push('🕌 নামাজ — ' + lines.slice(0, 5).join(' • '));
        if (lines.length > 5) sections.push(lines.slice(5).join(' '));
    } catch {
        sections.push('🕌 নামাজের সময় এখন আনা যায়নি (aladhan.com-এ পৌঁছানো যাচ্ছে না) — `.namaz` দিয়ে আবার চেষ্টা করুন।');
    }

    // O2 — পরীক্ষার কাউন্টডাউন
    const exam = porikkha.loadExam(chatId);
    const examLinesOut = porikkha.examLines(exam);
    if (examLinesOut) sections.push('📚 ' + examLinesOut.join(' • '));
    else sections.push('📚 কোনো পরীক্ষা সেট করা নেই — `.porikkha set ২০২৭-০২-০১ নাম` দিয়ে সেট করুন।');

    // O3 — আজকের রুটিন
    sections.push('🗓️ ' + routine.routineLines(chatId).join('\n'));

    sections.push('', 'শুভ সকাল! ☀️ দিনটি সুন্দর হোক।');
    return S.reply(sock, chatId, message, S.card('🌅 সকালের ব্রিফিং — Ishak Ai', sections));
}

module.exports = sokalCommand;
