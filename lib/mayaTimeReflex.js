'use strict';
/**
 * Maya BUGFIX-3 — Asia/Dhaka time/date reflex (live sub-session bug, 2026-11-30).
 *
 * সমস্যা: "কয়টা বাজে" জাতীয় প্রশ্ন LLM-এর কাছে যেত — LLM সময় রাউন্ড করত /
 * বানিয়ে বলত (time hallucination)। এখন থেকে সময়/তারিখের প্রশ্ন LLM-এ যাওয়ার
 * আগেই এই রিফ্লেক্স ধরে সরাসরি সার্ভার ক্লক (Asia/Dhaka) থেকে সঠিক মিনিটসহ
 * উত্তর দেয় — কখনো রাউন্ড নয়, কখনো অনুমান নয়।
 *
 * Pure module: কোনো Maya require নেই (cycle নেই), শুধু Intl ফরম্যাটার।
 * `now` প্যারামিটার শুধু টেস্টের জন্য (mocked clock) — প্রোডাকশনে সবসময়
 * বর্তমান সময় ব্যবহার হয়।
 */

const DHAKA_TZ = 'Asia/Dhaka';

// বাংলা সংখ্যা (০-৯) — উত্তরে সব সংখ্যা বাংলায়।
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(value) {
    return String(value).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

// ঘণ্টা → দিনের ভাগ (mayaCore.getDhakaTimeInfo()-এর সাথে সামঞ্জস্যপূর্ণ)।
function dayPartForHour(h) {
    const hour = Number(h) % 24;
    if (hour >= 4 && hour < 6) return 'ভোর';
    if (hour >= 6 && hour < 12) return 'সকাল';
    if (hour >= 12 && hour < 15) return 'দুপুর';
    if (hour >= 15 && hour < 18) return 'বিকাল';
    if (hour >= 18 && hour < 20) return 'সন্ধ্যা';
    if (hour >= 20 && hour < 23) return 'রাত';
    return 'গভীর রাত';
}

// ১২-ঘণ্টার ঘড়ি (১–১২) — ০ বাজে নয়, ১২ বাজে।
function hour12(h) {
    const n = Number(h) % 12;
    return n === 0 ? 12 : n;
}

const fmtClock = new Intl.DateTimeFormat('en-US', {
    timeZone: DHAKA_TZ, hourCycle: 'h23',
    hour: 'numeric', minute: 'numeric', day: 'numeric', month: 'numeric', year: 'numeric'
});
const fmtDayName = new Intl.DateTimeFormat('bn-BD', { timeZone: DHAKA_TZ, weekday: 'long' });
const fmtMonthName = new Intl.DateTimeFormat('bn-BD', { timeZone: DHAKA_TZ, month: 'long' });

function getDhakaParts(now = new Date()) {
    const d = now instanceof Date ? now : new Date(now);
    const parts = {};
    for (const p of fmtClock.formatToParts(d)) parts[p.type] = p.value;
    return {
        hour24: Number(parts.hour || 0) % 24,
        minute: Number(parts.minute || 0),
        day: Number(parts.day || 1),
        month: Number(parts.month || 1),
        year: Number(parts.year || 1970),
        dayName: fmtDayName.format(d),
        monthName: fmtMonthName.format(d)
    };
}

// সময়ের উত্তর — সঠিক মিনিটসহ, যেমন: "এখন সন্ধ্যা ৬টা ৫১ মিনিট।"
function formatTimeAnswer(now) {
    const t = getDhakaParts(now);
    const mins = t.minute === 0 ? '' : ` ${toBnDigits(t.minute)} মিনিট`;
    return `এখন ${dayPartForHour(t.hour24)} ${toBnDigits(hour12(t.hour24))}টা${mins}।`;
}

// তারিখের উত্তর — যেমন: "আজ ৩০ নভেম্বর ২০২৬, রবিবার।"
function formatDateAnswer(now) {
    const t = getDhakaParts(now);
    return `আজ ${toBnDigits(t.day)} ${t.monthName} ${toBnDigits(t.year)}, ${t.dayName}।`;
}

// সময় + তারিখ একসাথে (দুটোই জিজ্ঞেস করলে)।
function formatTimeAndDateAnswer(now) {
    const t = getDhakaParts(now);
    const mins = t.minute === 0 ? '' : ` ${toBnDigits(t.minute)} মিনিট`;
    return `আজ ${toBnDigits(t.day)} ${t.monthName} ${toBnDigits(t.year)}, ${t.dayName} — এখন ${dayPartForHour(t.hour24)} ${toBnDigits(hour12(t.hour24))}টা${mins}।`;
}

// সময়/তারিখের প্রশ্ন শনাক্তকরণ (বাংলা + ইংরেজি + Banglish)।
// ইচ্ছাকৃতভাবে সংকীর্ণ: শুধু স্পষ্ট সময়/তারিখের প্রশ্ন — "সময় নষ্ট" জাতীয়
// বাক্য ধরা হয় না (সেখানে "সময়" থাকলেও প্রশ্ন নয়)।
// সতর্কতা: \b বাংলা অক্ষরে কাজ করে না (ASCII-only), তাই শেষে বাংলা-সচেতন
// boundary-lookahead — "সময় কতক্ষণ" (কত-র পরে ক্ষ) ধরা হয় না।
const TIME_DATE_BOUNDARY = '(?=[\\s।,?!;:"\'()\\[\\]{}—–-]|$)';
const TIME_QUESTION_RE = new RegExp(`(?:কয়টা\\s*বাজে|কটা\\s*বাজে|এখন\\s*কয়টা|সময়\\s*কত|সময়\\s*কয়টা|কয়টা\\s*বাজল|কয়টা\\s*বাজলো|কটা\\s*বাজলো|কয়টা\\s*বাজতেছে|টাইম\\s*কত|what'?s\\s+the\\s+time|what\\s+is\\s+the\\s+time|what\\s+time\\s+is\\s+it|current\\s+time|time\\s+now|tell\\s+me\\s+the\\s+time|koyta\\s+baje|koita\\s+baje|koyta\\s+bajlo|koita\\s+bajlo|koyta\\s+bajtese|somoy\\s+koto|somoy\\s+koyta|ekhon\\s+koyta|time\\s+koto)${TIME_DATE_BOUNDARY}`, 'i');
const DATE_QUESTION_RE = new RegExp(`(?:আজকে\\s*কয়\\s*তারিখ|আজ\\s*কয়\\s*তারিখ|আজকে\\s*কত\\s*তারিখ|আজ\\s*কত\\s*তারিখ|আজকের\\s*তারিখ\\s*কত|কত\\s*তারিখ\\s*আজকে|কোন\\s*তারিখ|কয়\\s*তারিখ|আজ\\s*কি\\s*বার|আজকে\\s*কি\\s*বার|আজ\\s*কী\\s*বার|আজকে\\s*কী\\s*বার|আজ\\s*কোন\\s*বার|আজকে\\s*কোন\\s*বার|আজ\\s*কোন\\s*দিন|আজকে\\s*কোন\\s*দিন|what'?s\\s+(?:the\\s+)?date|what\\s+is\\s+the\\s+date(?:\\s+today)?|today'?s\\s+date|what\\s+day\\s+is\\s+it(?:\\s+today)?|what\\s+day\\s+is\\s+today|tell\\s+me\\s+the\\s+date|ajke\\s*koy\\s*tarikh|aj\\s*koy\\s*tarikh|ajke\\s*koto\\s*tarikh|aj\\s*koto\\s*tarikh|ajker\\s*tarikh\\s*koto|koto\\s*tarikh\\s*ajke|aj\\s*ki\\s*bar|aj\\s*kon\\s*bar|aj\\s*kon\\s*din)${TIME_DATE_BOUNDARY}`, 'i');

function isTimeQuestion(text = '') {
    return TIME_QUESTION_RE.test(String(text || '').trim());
}

function isDateQuestion(text = '') {
    return DATE_QUESTION_RE.test(String(text || '').trim());
}

function isTimeDateQuestion(text = '') {
    const t = String(text || '').trim();
    return isTimeQuestion(t) || isDateQuestion(t);
}

/**
 * সময়/তারিখের প্রশ্নের রিফ্লেক্স উত্তর।
 * @returns {{ handled: boolean, reply: string }} — প্রশ্ন না হলে handled:false।
 * সময় ও তারিখ দুটোই থাকলে দুটোই দেয়; শুধু তারিখ হলে শুধু তারিখ; নইলে সময়।
 */
function answerTimeDate(text = '', now) {
    const t = String(text || '').trim();
    const wantsTime = isTimeQuestion(t);
    const wantsDate = isDateQuestion(t);
    if (!wantsTime && !wantsDate) return { handled: false, reply: '' };
    if (wantsTime && wantsDate) return { handled: true, reply: formatTimeAndDateAnswer(now) };
    if (wantsDate) return { handled: true, reply: formatDateAnswer(now) };
    return { handled: true, reply: formatTimeAnswer(now) };
}

module.exports = {
    DHAKA_TZ,
    TIME_QUESTION_RE,
    DATE_QUESTION_RE,
    toBnDigits,
    dayPartForHour,
    hour12,
    getDhakaParts,
    formatTimeAnswer,
    formatDateAnswer,
    formatTimeAndDateAnswer,
    isTimeQuestion,
    isDateQuestion,
    isTimeDateQuestion,
    answerTimeDate
};
