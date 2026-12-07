'use strict';
/**
 * O13 .caption — ক্যাপশন প্রতিযোগিতা।
 * `.caption start` — দৃশ্য-কার্ড • `.caption <ক্যাপশন>` — জমা • `.caption vote নম্বর` — ভোট • `.caption end` — ফলাফল
 * Scenes are local text cards (no image pack on disk). Reaction-vote tally
 * needs router reaction events — votes go through `.caption vote <n>` instead
 * (see report); the tally itself is real.
 */
const S = require('../lib/origStore');

const NS = 'caption';
const SCENES = [
    'একটি বিড়াল ল্যাপটপের কিবোর্ডের ওপর শুয়ে আছে, আর মালিক হতাশ মুখে তাকিয়ে আছে।',
    'বৃষ্টিতে ভিজে একটি ছাগল ছাতার নিচে দাঁড়িয়ে আছে, পাশে একটি কুকুর হাসছে।',
    'একজন দাদু চশমা পরে মোবাইলে সেলফি তুলছেন, পেছনে নাতি-নাতনিরা হাসছে।',
    'বাজারে একটি মুরগি দোকানদারের টেবিলের ওপর উঠে বসেছে, দোকানদার তাড়া দিচ্ছে।',
    'একটি বাচ্চা আম খাচ্ছে আর মুখে আমের রস লেগে আছে, মা হাসছেন।',
    'রিকশাওয়ালা ভাই বৃষ্টিতে ভিজে গান গাইছেন, যাত্রী ছাতা ধরে আছে।',
    'একটি কুকুর মোটরসাইকেলের পেছনে বসে হাওয়া খাচ্ছে, মালিক হেলমেট পরে আছে।',
    'চায়ের দোকানে সবাই মিলে ক্রিকেট খেলা দেখছে, একজন চা ঢালতে ঢালতে চিৎকার করছে।'
];

function loadState(chatId) {
    return S.load(NS, chatId, { active: null }) || { active: null };
}

function pickScene(date = new Date()) {
    return SCENES[(S.dayOfYear(date) + Math.floor(Math.random() * SCENES.length)) % SCENES.length];
}

/** Pure: winner from submissions [{votes}]. Returns null if none. */
function tallyWinner(subs) {
    if (!subs || !subs.length) return null;
    let best = subs[0];
    for (const s of subs) if ((s.votes || 0) > (best.votes || 0)) best = s;
    return best;
}

async function captionCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'caption');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (sub === 'start') {
        if (state.active) return S.reply(sock, chatId, message, S.err('ইতিমধ্যে একটি প্রতিযোগিতা চলছে — শেষ করতে `.caption end` দিন।'));
        state.active = { scene: pickScene(), subs: [], ts: Date.now() };
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.card('📸 ক্যাপশন প্রতিযোগিতা', [
            'দৃশ্য: ' + state.active.scene,
            '',
            'সেরা ক্যাপশন দিন: `.caption আপনার ক্যাপশন`',
            'ভোট দিন: `.caption vote নম্বর`'
        ]));
    }

    if (sub === 'vote') {
        if (!state.active) return S.reply(sock, chatId, message, S.err('এখন কোনো প্রতিযোগিতা চলছে না।'));
        const n = Number(S.enDigits(rest.split(/\s+/)[0] || ''));
        if (!Number.isInteger(n) || n < 1 || n > state.active.subs.length) {
            return S.reply(sock, chatId, message, S.err('সঠিক নম্বর দিন। ক্যাপশন দেখতে `.caption list` দিন।'));
        }
        const uid = S.senderId(message);
        const sub2 = state.active.subs[n - 1];
        if (!sub2.voters) sub2.voters = [];
        if (sub2.voters.includes(uid)) return S.reply(sock, chatId, message, S.info('এই ক্যাপশনে আপনি আগেই ভোট দিয়েছেন।'));
        sub2.voters.push(uid);
        sub2.votes = sub2.voters.length;
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('ভোট গণনা হয়েছে! "' + sub2.text + '" — মোট ' + S.bn(sub2.votes) + ' ভোট।'));
    }

    if (sub === 'list') {
        if (!state.active || !state.active.subs.length) return S.reply(sock, chatId, message, S.info('এখনো কোনো ক্যাপশন জমা হয়নি।'));
        const rows = state.active.subs.map((s, i) => S.bn(i + 1) + '. "' + s.text + '" — ' + s.by + ' (' + S.bn(s.votes || 0) + ' ভোট)');
        return S.reply(sock, chatId, message, S.card('📸 জমা দেওয়া ক্যাপশন', rows));
    }

    if (sub === 'end') {
        if (!state.active) return S.reply(sock, chatId, message, S.err('শেষ করার মতো কোনো প্রতিযোগিতা চলছে না।'));
        const win = tallyWinner(state.active.subs);
        const scene = state.active.scene;
        state.active = null;
        S.save(NS, chatId, state);
        if (!win) return S.reply(sock, chatId, message, S.info('কোনো ক্যাপশন জমা হয়নি — এবার বিজয়ী নেই।'));
        return S.reply(sock, chatId, message, S.card('🏆 ক্যাপশন প্রতিযোগিতার ফলাফল', [
            'দৃশ্য: ' + scene,
            '',
            'বিজয়ী: ' + win.by + ' 🎉',
            'ক্যাপশন: "' + win.text + '"',
            'ভোট: ' + S.bn(win.votes || 0) + 'টি'
        ]));
    }

    if (a) {
        if (!state.active) return S.reply(sock, chatId, message, S.err('এখন কোনো প্রতিযোগিতা চলছে না — প্রথমে `.caption start` দিন।'));
        state.active.subs.push({ by: S.senderName(message), byId: S.senderId(message), text: a.slice(0, 120), votes: 0, voters: [] });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok('ক্যাপশন জমা হয়েছে (' + S.bn(state.active.subs.length) + ' নম্বর): "' + a.slice(0, 120) + '"'));
    }

    return S.reply(sock, chatId, message, S.info('ব্যবহার: `.caption start` — শুরু • `.caption ক্যাপশন` — জমা • `.caption vote নম্বর` — ভোট • `.caption end` — ফলাফল'));
}

module.exports = captionCommand;
module.exports.SCENES = SCENES;
module.exports.tallyWinner = tallyWinner;
module.exports.loadState = loadState;
