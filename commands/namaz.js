'use strict';
/**
 * O6 .namaz — বাংলাদেশের নামাজের সময় (keyless aladhan.com API)।
 * `.namaz` / `.namaz গাইবান্ধা` — আজকের ৫ ওয়াক্ত + পরের নামাজের কাউন্টডাউন।
 * API না পৌঁছালে স্পষ্ট বাংলায় জানানো হয় — কখনো বানানো সময় দেওয়া হয় না।
 * Pure helpers exported for .sokal (O21).
 */
const S = require('../lib/origStore');

const API_BASE = 'https://api.aladhan.com/v1/timingsByCity';
const CITY_MAP = {
    'ঢাকা': 'Dhaka', 'dhaka': 'Dhaka',
    'গাইবান্ধা': 'Gaibandha', 'gaibandha': 'Gaibandha',
    'চট্টগ্রাম': 'Chattogram', 'চট্টগ্রাম': 'Chattogram', 'chattogram': 'Chattogram', 'chittagong': 'Chattogram',
    'সিলেট': 'Sylhet', 'sylhet': 'Sylhet',
    'খুলনা': 'Khulna', 'khulna': 'Khulna',
    'রাজশাহী': 'Rajshahi', 'rajshahi': 'Rajshahi',
    'বরিশাল': 'Barishal', 'barishal': 'Barishal',
    'রংপুর': 'Rangpur', 'rangpur': 'Rangpur',
    'ময়মনসিংহ': 'Mymensingh', 'mymensingh': 'Mymensingh',
    'কুমিল্লা': 'Cumilla', 'cumilla': 'Cumilla',
    'দিনাজপুর': 'Dinajpur', 'dinajpur': 'Dinajpur',
    'বগুড়া': 'Bogura', 'bogura': 'Bogura'
};
const PRAYER_BN = [
    ['Fajr', 'ফজর'], ['Dhuhr', 'যোহর'], ['Asr', 'আসর'],
    ['Maghrib', 'মাগরিব'], ['Isha', 'এশা']
];

function resolveCity(input) {
    const key = String(input || '').trim().toLowerCase();
    if (!key) return { bn: 'ঢাকা', en: 'Dhaka' };
    if (CITY_MAP[key]) return { bn: String(input).trim(), en: CITY_MAP[key] };
    return { bn: String(input).trim(), en: String(input).trim() };
}

/** Fetch today's timings from aladhan.com (keyless). Throws on any failure. */
async function fetchPrayerTimes(cityEn) {
    const url = API_BASE + '?city=' + encodeURIComponent(cityEn) +
        '&country=Bangladesh&method=1&timezonestring=Asia/Dhaka';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('aladhan HTTP ' + res.status);
        const json = await res.json();
        const t = json && json.data && json.data.timings;
        if (!t || !t.Fajr) throw new Error('aladhan: timings missing');
        return t;
    } finally {
        clearTimeout(timer);
    }
}

/** "05:12" -> "৫:১২" style Bengali 12-hour time. */
function bnTime(hhmm) {
    const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return String(hhmm || '');
    let h = Number(m[1]);
    const min = m[2];
    const period = h >= 12 ? 'দুপুর/রাত' : 'ভোর/সকাল';
    h = h % 12 || 12;
    return S.bn(h) + ':' + S.bn(min) + ' ' + (Number(m[1]) >= 12 ? (Number(m[1]) >= 18 ? 'রাত' : 'দুপুর') : 'ভোর');
}

/** Pure: next prayer + minutes remaining, given timings and "now" (HH:MM 24h). */
function getNextPrayer(timings, nowHHMM) {
    const now = String(nowHHMM || '00:00');
    for (const [key, bnName] of PRAYER_BN) {
        const t = String(timings[key] || '').slice(0, 5);
        if (t && t >= now) {
            const [h1, m1] = now.split(':').map(Number);
            const [h2, m2] = t.split(':').map(Number);
            const mins = (h2 * 60 + m2) - (h1 * 60 + m1);
            return { key, bnName, time: t, inMinutes: mins };
        }
    }
    const t = String(timings.Fajr || '').slice(0, 5);
    return { key: 'Fajr', bnName: 'ফজর', time: t, inMinutes: null, nextDay: true };
}

/** Pure: card rows from timings. */
function prayerLines(timings, cityBn, nowHHMM) {
    const rows = [];
    for (const [key, bnName] of PRAYER_BN) {
        rows.push(bnName + ': ' + bnTime(timings[key]));
    }
    const next = getNextPrayer(timings, nowHHMM);
    if (next) {
        if (next.nextDay) rows.push('', 'পরের নামাজ: আগামীকাল ফজর ' + bnTime(next.time));
        else rows.push('', 'পরের নামাজ: ' + next.bnName + ' ' + bnTime(next.time) + ' — আর ' + S.bn(next.inMinutes) + ' মিনিট বাকি');
    }
    return rows;
}

function nowHHMMDhaka() {
    try {
        return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch { return '00:00'; }
}

async function namazCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'namaz');
    const city = resolveCity(a.split(/\s+/)[0] || '');
    let timings;
    try {
        timings = await fetchPrayerTimes(city.en);
    } catch (e) {
        return S.reply(sock, chatId, message, S.err('নামাজের সময় এখন আনা যাচ্ছে না — ইন্টারনেট/সার্ভার সমস্যা হতে পারে। একটু পরে আবার চেষ্টা করুন। (সূত্র: aladhan.com)'));
    }
    const isFriday = new Date().getDay() === 5 ||
        new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', weekday: 'long' }).format(new Date()) === 'Friday';
    const rows = prayerLines(timings, city.bn, nowHHMMDhaka());
    if (isFriday) rows.push('', 'আজ শুক্রবার — জুমার নামাজের জন্য আগেভাগে প্রস্তুতি নিন। 🕌');
    return S.reply(sock, chatId, message, S.card('🕌 নামাজের সময় — ' + city.bn, rows));
}

module.exports = namazCommand;
module.exports.resolveCity = resolveCity;
module.exports.fetchPrayerTimes = fetchPrayerTimes;
module.exports.getNextPrayer = getNextPrayer;
module.exports.prayerLines = prayerLines;
module.exports.bnTime = bnTime;
