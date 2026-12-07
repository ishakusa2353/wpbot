'use strict';
/**
 * Maya mega-menu original ideas — pure Bangla calendar (O7 .bijoy, O21 .sokal).
 *
 * Standard Bangladesh revised Bangla calendar (2019):
 *   - Pohela Boishakh = 14 April (Gregorian).
 *   - Boishakh–Ashwin: 31 days each (first six months); Kartik–Magh
 *     and Chaitra: 30 days each; Falgun: 29 days, 30 in Gregorian leap
 *     years (the February in which Falgun falls).
 *   - Bangla year = Gregorian year - 593 on/after 14 April, else - 594.
 * Pure math — no API, no I/O. Never throws.
 */
const MONTHS_BN = ['বৈশাখ', 'জ্যৈষ্ঠ', 'আষাঢ়', 'শ্রাবণ', 'ভাদ্র', 'আশ্বিন', 'কার্তিক', 'অগ্রহায়ণ', 'পৌষ', 'মাঘ', 'ফাল্গুন', 'চৈত্র'];
const MONTHS_EN = ['Boishakh', 'Joishtho', 'Ashar', 'Shrabon', 'Bhadro', 'Ashwin', 'Kartik', 'Agrahayan', 'Poush', 'Magh', 'Falgun', 'Chaitra'];
const WEEKDAYS_BN = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];

function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

function monthLengths(gregYear) {
    // Falgun length depends on whether the *following* Feb has 29 days:
    // Bangla year starting 14 Apr Y runs into Feb (Y+1).
    return [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, isLeapYear(gregYear + 1) ? 30 : 29, 30];
}

/**
 * Convert a Date (interpreted in Asia/Dhaka) to Bangla date.
 * Returns { year, monthIndex, monthBn, monthEn, day, weekdayBn, weekdayIndex }.
 */
function getBanglaDate(date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'
        }).formatToParts(date);
        const get = (t) => Number(parts.find((p) => p.type === t).value);
        const gy = get('year');
        const gm = get('month');
        const gd = get('day');
        const wdShort = parts.find((p) => p.type === 'weekday').value;
        const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        const weekdayIndex = wdMap[wdShort] ?? new Date(date).getDay();

        const afterNewYear = (gm > 4) || (gm === 4 && gd >= 14);
        const banglaYear = afterNewYear ? gy - 593 : gy - 594;
        // Days since 14 April of the Bangla year's starting Gregorian year.
        const startYear = afterNewYear ? gy : gy - 1;
        const start = Date.UTC(startYear, 3, 14); // 14 April
        const cur = Date.UTC(gy, gm - 1, gd);
        let remaining = Math.round((cur - start) / 86400000);
        const lens = monthLengths(startYear);
        let mi = 0;
        while (mi < 11 && remaining >= lens[mi]) {
            remaining -= lens[mi];
            mi++;
        }
        return {
            year: banglaYear,
            monthIndex: mi,
            monthBn: MONTHS_BN[mi],
            monthEn: MONTHS_EN[mi],
            day: remaining + 1,
            weekdayBn: WEEKDAYS_BN[weekdayIndex],
            weekdayIndex
        };
    } catch {
        return { year: 0, monthIndex: 0, monthBn: 'বৈশাখ', monthEn: 'Boishakh', day: 1, weekdayBn: '', weekdayIndex: 0 };
    }
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function bn(n) {
    return String(n).replace(/\d/g, (ch) => BN_DIGITS[Number(ch)]);
}

/** "১৪ বৈশাখ ১৪৩৩, শুক্রবার" style string. */
function formatBanglaDate(date = new Date()) {
    const b = getBanglaDate(date);
    return bn(b.day) + ' ' + b.monthBn + ' ' + bn(b.year) + ' বঙ্গাব্দ' + (b.weekdayBn ? ', ' + b.weekdayBn : '');
}

/** One-line summary for .sokal: "আজ ১৭ বৈশাখ ১৪৩৩ বঙ্গাব্দ, শুক্রবার". */
function getBanglaDateSummary(date = new Date()) {
    const b = getBanglaDate(date);
    return 'আজ ' + bn(b.day) + ' ' + b.monthBn + ' ' + bn(b.year) + ' বঙ্গাব্দ' + (b.weekdayBn ? ', ' + b.weekdayBn : '');
}

module.exports = {
    MONTHS_BN, MONTHS_EN, WEEKDAYS_BN,
    isLeapYear, monthLengths, getBanglaDate, formatBanglaDate, getBanglaDateSummary
};
