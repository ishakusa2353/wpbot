'use strict';
/**
 * O15 .shastho — স্বাস্থ্য অভ্যাস: পানি পানের হিসাব + ধারাবাহিকতা।
 * `.shastho pani ২` — গ্লাস যোগ • `.shastho` — আজকের হিসাব + টিপস
 * (ছোট alias .pani-এর জন্য main.js SHORT_CMD_ALIASES wiring দরকার — deferred।)
 * Per-user-per-chat state via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'shastho';
const DAILY_TARGET = 8;
const TIPS = [
    'সকালে ঘুম থেকে উঠে এক গ্লাস পানি খান — শরীর জেগে ওঠে।',
    'খাওয়ার ৩০ মিনিট আগে পানি খেলে হজম ভালো হয়।',
    'গরমে ঘাম বেশি হলে পানির সাথে একটু লবণ-চিনির শরবত খান।',
    'পানির বোতল সবসময় পাশে রাখুন — দেখলেই খাওয়ার কথা মনে পড়বে।',
    'চা-কফি পানির বিকল্প নয় — সাদা পানিই সেরা।',
    'প্রস্রাবের রং হালকা হলুদ থাকা মানে পানি ঠিকমতো খাওয়া হচ্ছে।',
    'ব্যায়ামের আগে ও পরে পানি খেতে ভুলবেন না।',
    'রাতে ঘুমের আগে বেশি পানি না খেয়ে দিনে ছড়িয়ে খান।'
];

function loadState(chatId) {
    return S.load(NS, chatId, { users: {} }) || { users: {} };
}

function userRec(state, uid) {
    if (!state.users[uid]) state.users[uid] = { name: '', water: {} };
    return state.users[uid];
}

/** Pure: consecutive-day streak ending today (days with >=1 glass). */
function waterStreak(water, today = S.todayKey()) {
    let streak = 0;
    let cur = S.parseDateISO(today);
    if (!cur) return 0;
    const has = (d) => {
        const key = d.toISOString().slice(0, 10);
        return (water[key] || 0) > 0;
    };
    if (!has(cur)) {
        cur = new Date(cur.getTime() - 86400000);
        if (!has(cur)) return 0;
    }
    while (has(cur)) {
        streak++;
        cur = new Date(cur.getTime() - 86400000);
    }
    return streak;
}

function tipOfDay(date = new Date()) {
    return TIPS[(S.dayOfYear(date) - 1) % TIPS.length];
}

async function shasthoCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'shastho');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);
    const uid = S.senderId(message);
    const today = S.todayKey();

    if (sub === 'pani') {
        const n = Number(S.enDigits(rest.split(/\s+/)[0] || ''));
        if (!Number.isInteger(n) || n < 1 || n > 30) {
            return S.reply(sock, chatId, message, S.err('গ্লাসের সংখ্যা দিন (১–৩০)। যেমন: `.shastho pani ২`'));
        }
        const rec = userRec(state, uid);
        rec.name = S.senderName(message);
        rec.water[today] = (rec.water[today] || 0) + n;
        S.save(NS, chatId, state);
        const total = rec.water[today];
        const left = Math.max(0, DAILY_TARGET - total);
        return S.reply(sock, chatId, message, S.ok('💧 ' + S.senderName(message) + ' আজ মোট ' + S.bn(total) + ' গ্লাস পানি খেয়েছেন।' +
            (left > 0 ? ' লক্ষ্য ' + S.bn(DAILY_TARGET) + ' গ্লাস — আর ' + S.bn(left) + ' গ্লাস বাকি।' : ' লক্ষ্য পূরণ! 🎉')));
    }

    if (sub === '' || sub === 'আজ' || sub === 'today') {
        const rec = state.users[uid];
        const total = rec ? (rec.water[today] || 0) : 0;
        const streak = rec ? waterStreak(rec.water, today) : 0;
        const rows = [
            'আজকের পানি: ' + S.bn(total) + ' গ্লাস / লক্ষ্য ' + S.bn(DAILY_TARGET) + ' গ্লাস',
            'ধারাবাহিকতা: ' + S.bn(streak) + ' দিন 🔥',
            '',
            '💡 টিপস: ' + tipOfDay(),
            '',
            'যোগ করতে: `.shastho pani ২`'
        ];
        return S.reply(sock, chatId, message, S.card('💧 স্বাস্থ্য — ' + S.senderName(message), rows));
    }

    return S.reply(sock, chatId, message, S.info('ব্যবহার: `.shastho pani ২` — পানি যোগ • `.shastho` — আজকের হিসাব'));
}

module.exports = shasthoCommand;
module.exports.loadState = loadState;
module.exports.waterStreak = waterStreak;
module.exports.tipOfDay = tipOfDay;
module.exports.TIPS = TIPS;
