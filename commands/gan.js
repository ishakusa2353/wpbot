'use strict';
/**
 * O17 .gan — বাংলা গানের লিরিক-কুইজ — শুধু পাবলিক-ডোমেইন গান
 * (রবীন্দ্রসঙ্গীত ও নজরুলগীতি — আধুনিক কপিরাইটযুক্ত গানের লাইন কখনো নয়)।
 * `.gan` — লাইন দেখুন • `.gan গানের নাম` — অনুমান • `.gan top` — স্কোরবোর্ড
 * Per-chat quiz state + scoreboard via lib/origStore.js.
 */
const S = require('../lib/origStore');

const NS = 'gan';
// [লিরিকের লাইন, গানের নাম, কবি] — শুধু রবীন্দ্রনাথ ঠাকুর ও কাজী নজরুল ইসলামের গান।
const SONGS = [
    ['আমার সোনার বাংলা, আমি তোমায় ভালোবাসি', 'আমার সোনার বাংলা', 'রবীন্দ্রনাথ ঠাকুর'],
    ['যদি তোর ডাক শুনে কেউ না আসে তবে একলা চলো রে', 'একলা চলো রে', 'রবীন্দ্রনাথ ঠাকুর'],
    ['আমার পরান যাহা চায় তুমি তাই, তুমি তাই গো', 'আমার পরান যাহা চায়', 'রবীন্দ্রনাথ ঠাকুর'],
    ['আগুনের পরশমণি ছোঁয়াও প্রাণে', 'আগুনের পরশমণি', 'রবীন্দ্রনাথ ঠাকুর'],
    ['তুমি রবে নীরবে হৃদয়ে মম', 'তুমি রবে নীরবে', 'রবীন্দ্রনাথ ঠাকুর'],
    ['আজি ঝরো ঝরো মুখর বাদর দিনে', 'আজি ঝরো ঝরো মুখর বাদর দিনে', 'রবীন্দ্রনাথ ঠাকুর'],
    ['আমার হিয়ার মাঝে লুকিয়ে ছিলে', 'আমার হিয়ার মাঝে লুকিয়ে ছিলে', 'রবীন্দ্রনাথ ঠাকুর'],
    ['ভালোবেসে সখী নিভৃতে যতনে', 'ভালোবেসে সখী নিভৃতে যতনে', 'রবীন্দ্রনাথ ঠাকুর'],
    ['চল চল চল ঊর্ধ্ব গগনে বাজে মাদল', 'চল চল চল', 'কাজী নজরুল ইসলাম'],
    ['মোরা ঝঞ্ঝার মত উদ্দাম', 'ঝঞ্ঝার মত উদ্দাম', 'কাজী নজরুল ইসলাম'],
    ['বিদ্রোহী আমি রণক্লান্ত', 'বিদ্রোহী', 'কাজী নজরুল ইসলাম'],
    ['কারার ঐ লৌহকপাট ভেঙে ফেল কর রে লোপাট', 'কারার ঐ লৌহকপাট', 'কাজী নজরুল ইসলাম'],
    ['আমি চিরতরে দূরে চলে যাব', 'আমি চিরতরে দূরে চলে যাব', 'কাজী নজরুল ইসলাম'],
    ['শাওন রাতে যদি স্মরণে আসে মোরে', 'শাওন রাতে যদি', 'কাজী নজরুল ইসলাম'],
    ['মোর প্রিয়া হবে এসো রানী', 'মোর প্রিয়া হবে এসো রানী', 'কাজী নজরুল ইসলাম'],
    ['দুর্গম গিরি কান্তার মরু দুস্তর পারাবার', 'দুর্গম গিরি কান্তার মরু', 'কাজী নজরুল ইসলাম']
];

function loadState(chatId) {
    return S.load(NS, chatId, { active: null, scores: {} }) || { active: null, scores: {} };
}

function pickSong() {
    return SONGS[Math.floor(Math.random() * SONGS.length)];
}

/** Pure: normalize a guess for comparison (strip spaces/punctuation). */
function norm(s) {
    return String(s || '').replace(/[\s।,.!?\-_]+/g, '').toLowerCase();
}

async function ganCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'gan').trim();
    const state = loadState(chatId);

    if (!a) {
        const song = pickSong();
        state.active = { line: song[0], song: song[1], poet: song[2] };
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.card('🎵 গানের লিরিক-কুইজ', [
            '"' + song[0] + '"',
            '',
            'এই লাইনটি কোন গানের? অনুমান করুন: `.gan গানের নাম`'
        ]));
    }

    if (a === 'top') {
        const scores = Object.values(state.scores).sort((x, y) => y.score - x.score);
        if (!scores.length) return S.reply(sock, chatId, message, S.info('এখনো কেউ সঠিক অনুমান করেনি। `.gan` দিয়ে শুরু করুন।'));
        const rows = scores.slice(0, 10).map((s, i) => S.bn(i + 1) + '. ' + s.name + ' — ' + S.bn(s.score) + ' পয়েন্ট');
        return S.reply(sock, chatId, message, S.card('🏆 গান-কুইজ স্কোরবোর্ড', rows));
    }

    if (!state.active) return S.reply(sock, chatId, message, S.err('এখন কোনো গান চলছে না — প্রথমে `.gan` দিন।'));
    const guess = norm(a);
    const answer = norm(state.active.song);
    const uid = S.senderId(message);
    if (!state.scores[uid]) state.scores[uid] = { name: S.senderName(message), score: 0 };
    if (guess === answer || answer.includes(guess) && guess.length >= 4) {
        state.scores[uid].score += 1;
        const song = state.active.song;
        const poet = state.active.poet;
        state.active = null;
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('সঠিক! 🎉 "' + song + '" — ' + poet + ' • তোমার স্কোর: ' + S.bn(state.scores[uid].score) + '\nআরেকটি: `.gan`'));
    }
    S.save(NS, chatId, state);
    return S.reply(sock, chatId, message, S.info('হয়নি — আবার চেষ্টা করুন! ইঙ্গিত: কবি — ' + state.active.poet));
}

module.exports = ganCommand;
module.exports.SONGS = SONGS;
module.exports.norm = norm;
module.exports.loadState = loadState;
