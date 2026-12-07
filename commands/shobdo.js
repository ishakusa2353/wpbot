'use strict';
/**
 * O4 .shobdo — বাংলা শব্দ-ভাণ্ডার: প্রতিদিনের শব্দ + কুইজ।
 * `.shobdo` — আজকের শব্দ • `.shobdo quiz` — কুইজ • `.shobdo ক/খ/গ/ঘ` — উত্তর
 * Seed bank: 60 real entries [শব্দ, অর্থ, উদাহরণ-বাক্য]।
 * Per-chat quiz state + per-user score/streak via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'shobdo';
const WORDS = [
    ['অভিলাষ', 'ইচ্ছা, আকাঙ্ক্ষা', 'তার অভিলাষ একজন ভালো ডাক্তার হওয়া।'],
    ['প্রত্যয়', 'বিশ্বাস, আস্থা', 'সততার ওপর তার গভীর প্রত্যয় আছে।'],
    ['নিরবধি', 'অবিরাম, সবসময়', 'নদী নিরবধি বয়ে চলেছে।'],
    ['সৌহার্দ্য', 'বন্ধুত্বপূর্ণ সম্পর্ক', 'দুই গ্রামের মধ্যে সৌহার্দ্য বজায় আছে।'],
    ['উদ্ভাবন', 'নতুন কিছু আবিষ্কার', 'তার উদ্ভাবনটি গ্রামের মানুষের কাজে লাগল।'],
    ['পরিশ্রম', 'কঠোর পরিশ্রম, মেহনত', 'পরিশ্রম ছাড়া সাফল্য আসে না।'],
    ['সাহস', 'ভয় না পাওয়ার শক্তি', 'সাহস নিয়ে সে অন্ধকার পথে এগিয়ে গেল।'],
    ['ধৈর্য', 'সহ্য করার ক্ষমতা', 'ধৈর্য ধরলে ভালো ফল আসবেই।'],
    ['বিনয়', 'নম্রতা', 'তার বিনয় সবাইকে মুগ্ধ করেছে।'],
    ['জ্ঞান', 'জানা, শিক্ষা', 'জ্ঞানই মানুষের আসল সম্পদ।'],
    ['সততা', 'সত্য কথা বলা ও সৎ থাকা', 'সততা মানুষের সবচেয়ে বড় গুণ।'],
    ['মমতা', 'স্নেহ, ভালোবাসা', 'মায়ের মমতা অতুলনীয়।'],
    ['উৎসাহ', 'আগ্রহ, অনুপ্রেরণা', 'শিক্ষকের উৎসাহে সে আবার চেষ্টা করল।'],
    ['বিবেক', 'ভালো-মন্দ বিচার করার শক্তি', 'বিবেকের ডাকে সে সত্য বলল।'],
    ['শান্তি', 'অশান্তির অভাব, প্রশান্তি', 'গ্রামে শান্তি বিরাজ করছে।'],
    ['আনন্দ', 'খুশি, সুখ', 'পরীক্ষায় ভালো করে তার আনন্দের সীমা নেই।'],
    ['কৃতজ্ঞতা', 'উপকারের জন্য ধন্যবাদ-ভাব', 'তার সাহায্যের জন্য আমি কৃতজ্ঞ।'],
    ['নিষ্ঠা', 'আন্তরিকতা, একাগ্রতা', 'নিষ্ঠা নিয়ে কাজ করলে ফল ভালো হয়।'],
    ['স্বপ্ন', 'মনে পোষা আশা', 'তার স্বপ্ন একদিন বড় ইঞ্জিনিয়ার হওয়া।'],
    ['প্রচেষ্টা', 'চেষ্টা, উদ্যোগ', 'প্রচেষ্টা চালিয়ে যাও, হার মেনো না।'],
    ['বন্ধুত্ব', 'বন্ধুর সম্পর্ক', 'তাদের বন্ধুত্ব ছোটবেলা থেকে।'],
    ['আস্থা', 'বিশ্বাস', 'তার ওপর আমার পূর্ণ আস্থা আছে।'],
    ['সাহিত্য', 'লেখালেখির শিল্প', 'বাংলা সাহিত্য খুব সমৃদ্ধ।'],
    ['প্রকৃতি', 'প্রাকৃতিক জগৎ', 'বাংলাদেশের প্রকৃতি অপূর্ব সুন্দর।'],
    ['সংস্কৃতি', 'সমাজের আচার-ঐতিহ্য', 'আমাদের সংস্কৃতি আমাদের গর্ব।'],
    ['ঐতিহ্য', 'পূর্বপুরুষ থেকে পাওয়া রীতি', 'পহেলা বৈশাখ আমাদের ঐতিহ্য।'],
    ['স্বাধীনতা', 'মুক্ত থাকা', 'স্বাধীনতা আমাদের অমূল্য সম্পদ।'],
    ['দেশপ্রেম', 'দেশের প্রতি ভালোবাসা', 'দেশপ্রেম প্রতিটি নাগরিকের কর্তব্য।'],
    ['মানবতা', 'মানুষের প্রতি দয়া', 'মানবতাই ধর্মের মূল।'],
    ['সহযোগিতা', 'একে অপরকে সাহায্য', 'সহযোগিতা ছাড়া বড় কাজ হয় না।'],
    ['উন্নতি', 'এগিয়ে যাওয়া', 'তার পড়াশোনায় অনেক উন্নতি হয়েছে।'],
    ['অধ্যবসায়', 'লেগে থাকা, অধ্যবসায়', 'অধ্যবসায় সাফল্যের চাবিকাঠি।'],
    ['মেধা', 'বুদ্ধি, প্রতিভা', 'তার মেধা সবাইকে অবাক করেছে।'],
    ['সৃজনশীলতা', 'নতুন কিছু বানানোর ক্ষমতা', 'সৃজনশীলতা শিশুদের মনে জাগিয়ে তুলুন।'],
    ['দায়িত্ব', 'কর্তব্য', 'নিজের দায়িত্ব নিজে পালন করো।'],
    ['সচেতনতা', 'জানা ও সতর্ক থাকা', 'স্বাস্থ্য নিয়ে সচেতনতা দরকার।'],
    ['নিরাপত্তা', 'নিরাপদ থাকা', 'রাস্তায় নিরাপত্তা মেনে চলো।'],
    ['পরিচ্ছন্নতা', 'পরিষ্কার থাকা', 'পরিচ্ছন্নতা সুস্থতার মূল।'],
    ['সম্মান', 'শ্রদ্ধা', 'বড়দের সম্মান করা উচিত।'],
    ['ভালোবাসা', 'গভীর স্নেহ', 'ভালোবাসা দিয়ে সব জয় করা যায়।'],
    ['আশা', 'প্রত্যাশা', 'আশা নিয়েই মানুষ বাঁচে।'],
    ['বিশ্বাস', 'আস্থা, ভরসা', 'নিজের ওপর বিশ্বাস রাখো।'],
    ['শৃঙ্খলা', 'নিয়ম মেনে চলা', 'শৃঙ্খলা ছাড়া জীবনে সাফল্য নেই।'],
    ['সাহসিকতা', 'সাহসের কাজ', 'তার সাহসিকতা সবাইকে অনুপ্রাণিত করেছে।'],
    ['পরোপকার', 'অন্যের উপকার করা', 'পরোপকার মানবতার বড় গুণ।'],
    ['সহনশীলতা', 'সহ্য করার গুণ', 'সহনশীলতা সমাজে শান্তি আনে।'],
    ['উদারতা', 'দানশীলতা, বড় মন', 'তার উদারতার কথা সবাই জানে।'],
    ['নম্রতা', 'বিনয়, কোমল স্বভাব', 'নম্রতা মানুষকে বড় করে।'],
    ['প্রেরণা', 'অনুপ্রেরণা', 'মায়ের কথাই তার জীবনের প্রেরণা।'],
    ['লক্ষ্য', 'উদ্দেশ্য', 'লক্ষ্য ঠিক করো, তারপর এগিয়ে যাও।'],
    ['সাফল্য', 'সফলতা', 'কঠোর পরিশ্রমেই সাফল্য আসে।'],
    ['ব্যর্থতা', 'সফল না হওয়া', 'ব্যর্থতা সাফল্যের সিঁড়ি।'],
    ['অভিজ্ঞতা', 'কাজ করে শেখা জ্ঞান', 'অভিজ্ঞতাই সেরা শিক্ষক।'],
    ['কল্পনা', 'মনে ছবি আঁকা', 'কল্পনা ছাড়া সৃষ্টি হয় না।'],
    ['অনুভূতি', 'মনের ভাব', 'তার অনুভূতি কথায় প্রকাশ পেল।'],
    ['স্মৃতি', 'মনে রাখা অতীত', 'শৈশবের স্মৃতি ভোলা যায় না।'],
    ['আত্মবিশ্বাস', 'নিজের ওপর ভরসা', 'আত্মবিশ্বাস থাকলে কোনো কাজই কঠিন নয়।'],
    ['দৃঢ়তা', 'অটল থাকা', 'দৃঢ়তা নিয়ে সে লক্ষ্যে এগিয়ে গেল।'],
    ['কৌতূহল', 'জানার আগ্রহ', 'কৌতূহল থেকেই বিজ্ঞান জন্ম নেয়।'],
    ['অনুশীলন', 'বারবার চর্চা', 'অনুশীলন ছাড়া দক্ষতা আসে না।']
];

const OPTION_LETTERS = ['ক', 'খ', 'গ', 'ঘ'];

function wordOfDay(date = new Date()) {
    return WORDS[(S.dayOfYear(date) - 1) % WORDS.length];
}

function loadState(chatId) {
    return S.load(NS, chatId, { active: null, scores: {} }) || { active: null, scores: {} };
}

function buildQuiz() {
    const word = WORDS[Math.floor(Math.random() * WORDS.length)];
    const distractors = [];
    const pool = WORDS.filter((w) => w[0] !== word[0]);
    while (distractors.length < 3) {
        const pick = pool[Math.floor(Math.random() * pool.length)][1];
        if (!distractors.includes(pick)) distractors.push(pick);
    }
    const options = [...distractors, word[1]].sort(() => Math.random() - 0.5);
    return { word: word[0], correct: word[1], example: word[2], options, answerIdx: options.indexOf(word[1]) };
}

async function shobdoCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'shobdo').trim();
    const state = loadState(chatId);

    if (!a) {
        const [w, meaning, example] = wordOfDay();
        return S.reply(sock, chatId, message, S.card('📖 আজকের শব্দ', [
            'শব্দ: *' + w + '*',
            'অর্থ: ' + meaning,
            'উদাহরণ: ' + example,
            '',
            'কুইজ খেলতে: `.shobdo quiz`'
        ]));
    }

    if (a === 'quiz') {
        const q = buildQuiz();
        state.active = q;
        S.save(NS, chatId, state);
        const rows = ['*' + q.word + '* — এর সঠিক অর্থ কোনটি?'];
        q.options.forEach((o, i) => rows.push(OPTION_LETTERS[i] + '. ' + o));
        rows.push('', 'উত্তর দিতে: `.shobdo ক` / `.shobdo খ` / `.shobdo গ` / `.shobdo ঘ`');
        return S.reply(sock, chatId, message, S.card('📖 শব্দ-কুইজ', rows));
    }

    const letterIdx = OPTION_LETTERS.indexOf(a);
    if (letterIdx !== -1 || ['a', 'b', 'c', 'd'].includes(a.toLowerCase())) {
        if (!state.active) return S.reply(sock, chatId, message, S.err('এখন কোনো কুইজ চলছে না — প্রথমে `.shobdo quiz` দিন।'));
        const idx = letterIdx !== -1 ? letterIdx : 'abcd'.indexOf(a.toLowerCase());
        const uid = S.senderId(message);
        if (!state.scores[uid]) state.scores[uid] = { name: S.senderName(message), score: 0, streak: 0 };
        const sc = state.scores[uid];
        const correct = idx === state.active.answerIdx;
        if (correct) { sc.score += 1; sc.streak += 1; } else { sc.streak = 0; }
        const word = state.active.word;
        const correctMeaning = state.active.correct;
        state.active = null;
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, correct
            ? S.ok('সঠিক! 🎉 *' + word + '* = ' + correctMeaning + ' — তোমার স্কোর: ' + S.bn(sc.score) + ' • ধারাবাহিক: ' + S.bn(sc.streak))
            : S.err('ভুল হয়েছে। *' + word + '* = ' + correctMeaning + ' — তোমার স্কোর: ' + S.bn(sc.score)));
    }

    if (a === 'top' || a === 'score') {
        const scores = Object.values(state.scores).sort((x, y) => y.score - x.score);
        if (!scores.length) return S.reply(sock, chatId, message, S.info('এখনো কেউ কুইজ খেলেনি। `.shobdo quiz` দিয়ে শুরু করুন।'));
        const rows = scores.slice(0, 10).map((s, i) => S.bn(i + 1) + '. ' + s.name + ' — ' + S.bn(s.score) + ' পয়েন্ট • ধারা ' + S.bn(s.streak));
        return S.reply(sock, chatId, message, S.card('🏆 শব্দ-কুইজ স্কোর', rows));
    }

    return S.reply(sock, chatId, message, S.info('ব্যবহার: `.shobdo` — আজকের শব্দ • `.shobdo quiz` — কুইজ • `.shobdo top` — স্কোর'));
}

module.exports = shobdoCommand;
module.exports.WORDS = WORDS;
module.exports.wordOfDay = wordOfDay;
module.exports.buildQuiz = buildQuiz;
module.exports.loadState = loadState;
