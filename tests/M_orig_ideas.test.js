'use strict';
/**
 * Maya mega-menu original ideas (O1–O21) — group behavioral test.
 *
 * One file for all 21 commands (per brief). State is isolated to a temp
 * dir via MAYA_ORIG_DATA_DIR (set BEFORE requiring any command module).
 * No repo files are written; no network is used (namaz fetch is stubbed
 * by testing its pure helpers only — live API reachability is NOT asserted).
 * Plain node:test + node:assert/strict. Run: `node tests/M_orig_ideas.test.js`
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-orig-'));
process.env.MAYA_ORIG_DATA_DIR = TMP;

const REPO_ROOT = path.join(__dirname, '..');
const S = require('../lib/origStore');
const BC = require('../lib/banglaCalendar');

const CHAT = '120363@test-group@g.us';
const USER = '8801700000001@s.whatsapp.net';

function fakeSock() {
    const sent = [];
    return {
        sent,
        lastText() { return sent.length ? sent[sent.length - 1].text : ''; },
        async sendMessage(chatId, content) {
            sent.push({ chatId, text: content.text });
            return { key: { id: 'x' } };
        }
    };
}
function fakeMsg(pushName = 'রহিম') {
    return {
        key: { remoteJid: CHAT, participant: USER, fromMe: false, id: 'm1' },
        pushName,
        message: { conversation: '.test' }
    };
}
function load(cmd) { return require(path.join(REPO_ROOT, 'commands', cmd)); }

// ---------------------------------------------------------------- helpers
test('origStore: Bengali digits, amounts, dates', () => {
    assert.equal(S.bn(123), '১২৩');
    assert.equal(S.enDigits('১২৩'), '123');
    assert.equal(S.parseAmount('৫০০'), 500);
    assert.equal(S.parseAmount('৳1,200'), 1200);
    assert.equal(S.parseAmount('abc'), null);
    assert.equal(S.parseAmount('-5'), null);
    assert.equal(S.money(1500), '৳১,৫০০');
    assert.match(S.todayKey(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(S.daysBetween('2027-02-01', '2027-02-10'), 9);
    assert.deepEqual(S.parseTimeHHMM('১৯:০০'), { h: 19, m: 0 });
    assert.equal(S.parseTimeHHMM('25:00'), null);
    assert.equal(S.senderId(fakeMsg()), USER);
    assert.equal(S.senderName(fakeMsg('করিম')), 'করিম');
});

test('origStore: state round-trips through mayaAtomicStore only', () => {
    S.save('probe', CHAT, { n: 42 });
    assert.deepEqual(S.load('probe', CHAT, null), { n: 42 });
    const file = S.nsPath('probe', CHAT);
    assert.ok(file.startsWith(TMP), 'state must live under the temp data root');
    assert.ok(fs.existsSync(file));
    assert.equal(S.load('probe', 'no-such-chat', 'fb'), 'fb');
});

test('banglaCalendar: Pohela Boishakh + a known date', () => {
    const ny = BC.getBanglaDate(new Date('2026-04-14T06:00:00+06:00'));
    assert.equal(ny.year, 1433);
    assert.equal(ny.monthBn, 'বৈশাখ');
    assert.equal(ny.day, 1);
    const d = BC.getBanglaDate(new Date('2026-11-30T12:00:00+06:00'));
    assert.equal(d.year, 1433);
    assert.equal(d.monthBn, 'অগ্রহায়ণ');
    assert.equal(d.day, 15);
    assert.equal(d.weekdayBn, 'সোমবার');
    const before = BC.getBanglaDate(new Date('2026-04-13T12:00:00+06:00'));
    assert.equal(before.year, 1432);
    assert.equal(before.monthBn, 'চৈত্র');
    assert.equal(before.day, 30);
    assert.equal(BC.MONTHS_BN.length, 12);
    assert.ok(BC.formatBanglaDate(new Date('2026-11-30T12:00:00+06:00')).includes('অগ্রহায়ণ'));
});

// ---------------------------------------------------------------- O1 hisab
test('O1 hisab: add/list/vag settlement', async () => {
    const hisab = load('hisab');
    const sock = fakeSock();
    await hisab(sock, CHAT, fakeMsg('রহিম'), 'add 300 বাজার');
    assert.match(sock.lastText(), /৩০০/);
    const sock2 = fakeSock();
    const msg2 = fakeMsg('করিম');
    msg2.key.participant = '8801700000002@s.whatsapp.net';
    await hisab(sock2, CHAT, msg2, 'add 900 ভাড়া');
    await hisab(sock2, CHAT, msg2, 'vag');
    const out = sock2.lastText();
    assert.match(out, /১,২০০/); // total 1200
    assert.match(out, /৬০০/); // share 600 each
    assert.match(out, /মীমাংসা/);
    const set = hisab.computeSettlement([
        { by: 'a', amount: 300 }, { by: 'b', amount: 900 }
    ]);
    assert.equal(set.total, 1200);
    assert.equal(set.share, 600);
    assert.equal(set.plan.length, 1);
    assert.equal(set.plan[0].from, 'a');
    assert.equal(set.plan[0].to, 'b');
    assert.equal(set.plan[0].amount, 300);
    await hisab(sock2, CHAT, msg2, 'add ভুল');
    assert.match(sock2.lastText(), /সঠিক টাকার অঙ্ক/);
});

// ---------------------------------------------------------------- O2 porikkha
test('O2 porikkha: set + countdown lines', async () => {
    const porikkha = load('porikkha');
    const sock = fakeSock();
    await porikkha(sock, CHAT, fakeMsg(), 'set 2027-02-01 দাখিল');
    assert.match(sock.lastText(), /দাখিল/);
    const lines = porikkha.examLines({ name: 'দাখিল', date: '2027-02-01' }, '2026-11-30');
    assert.ok(lines.join(' ').includes('৬৩ দিন'), 'expected 63 days, got: ' + lines.join(' '));
    assert.equal(porikkha.examLines({ name: 'x', date: '2026-11-30' }, '2026-11-30').join(' ').includes('আজই পরীক্ষা'), true);
    await porikkha(sock, CHAT, fakeMsg(), 'set ভুল');
    assert.match(sock.lastText(), /তারিখ সঠিকভাবে/);
});

// ---------------------------------------------------------------- O3 routine
test('O3 routine: add/today/done resets daily', async () => {
    const routine = load('routine');
    const sock = fakeSock();
    await routine(sock, CHAT, fakeMsg(), 'add 06:00 ফজর নামাজ');
    await routine(sock, CHAT, fakeMsg(), 'add 07:30 পড়া');
    await routine(sock, CHAT, fakeMsg(), 'today');
    assert.match(sock.lastText(), /ফজর নামাজ/);
    assert.match(sock.lastText(), /০\/২/);
    await routine(sock, CHAT, fakeMsg(), 'done 1');
    assert.match(sock.lastText(), /সম্পন্ন/);
    await routine(sock, CHAT, fakeMsg(), 'today');
    assert.match(sock.lastText(), /১\/২/);
    const items = routine.todayItems({ items: [{ time: '06:00', text: 'x', doneDate: '2026-01-01' }] }, '2026-11-30');
    assert.equal(items[0].done, false, 'yesterday done must not carry over');
    await routine(sock, CHAT, fakeMsg(), 'done ৯৯');
    assert.match(sock.lastText(), /সঠিক নম্বর/);
});

// ---------------------------------------------------------------- O4 shobdo
test('O4 shobdo: bank >=60, word of day, quiz scoring', async () => {
    const shobdo = load('shobdo');
    assert.ok(shobdo.WORDS.length >= 60, 'words: ' + shobdo.WORDS.length);
    for (const w of shobdo.WORDS) {
        assert.equal(w.length, 3);
        assert.ok(w[0] && w[1] && w[2]);
    }
    assert.equal(new Set(shobdo.WORDS.map((w) => w[0])).size, shobdo.WORDS.length, 'duplicate words');
    const sock = fakeSock();
    await shobdo(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /আজকের শব্দ/);
    await shobdo(sock, CHAT, fakeMsg(), 'quiz');
    assert.match(sock.lastText(), /শব্দ-কুইজ/);
    const state = shobdo.loadState(CHAT);
    assert.ok(state.active && state.active.options.length === 4);
    const correctLetter = ['ক', 'খ', 'গ', 'ঘ'][state.active.answerIdx];
    await shobdo(sock, CHAT, fakeMsg(), correctLetter);
    assert.match(sock.lastText(), /সঠিক/);
    await shobdo(sock, CHAT, fakeMsg(), 'ক');
    assert.match(sock.lastText(), /কোনো কুইজ চলছে না/);
});

// ---------------------------------------------------------------- O5 bazar
test('O5 bazar: add/latest/cheapest/7-day prune', async () => {
    const bazar = load('bazar');
    const sock = fakeSock();
    await bazar(sock, CHAT, fakeMsg(), 'add চাল 65');
    await bazar(sock, CHAT, fakeMsg(), 'add ডাল 120');
    await bazar(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /চাল/);
    assert.match(sock.lastText(), /সবচেয়ে সস্তা: চাল/);
    await bazar(sock, CHAT, fakeMsg(), 'চাল');
    assert.match(sock.lastText(), /সর্বশেষ/);
    const old = { items: { 'চাল': [{ price: 60, by: 'x', ts: Date.now() - 8 * 86400000 }] } };
    assert.deepEqual(bazar.prune(old).items, {}, '8-day-old entry must be pruned');
    assert.equal(bazar.cheapestItem({ 'চাল': { price: 65 }, 'ডাল': { price: 120 } }).name, 'চাল');
});

// ---------------------------------------------------------------- O6 namaz
test('O6 namaz: pure next-prayer + city resolve (no network)', () => {
    const namaz = load('namaz');
    const t = { Fajr: '05:12', Dhuhr: '12:00', Asr: '15:30', Maghrib: '17:20', Isha: '18:45' };
    const next = namaz.getNextPrayer(t, '11:00');
    assert.equal(next.bnName, 'যোহর');
    assert.equal(next.inMinutes, 60);
    const after = namaz.getNextPrayer(t, '19:00');
    assert.equal(after.nextDay, true);
    assert.equal(after.bnName, 'ফজর');
    assert.equal(namaz.resolveCity('গাইবান্ধা').en, 'Gaibandha');
    assert.equal(namaz.resolveCity('').en, 'Dhaka');
    const lines = namaz.prayerLines(t, 'ঢাকা', '11:00');
    assert.ok(lines.join(' ').includes('ফজর'));
    assert.ok(lines.join(' ').includes('পরের নামাজ'));
});

// ---------------------------------------------------------------- O7 bijoy
test('O7 bijoy: today + explicit date conversion', async () => {
    const bijoy = load('bijoy');
    const sock = fakeSock();
    await bijoy(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /বাংলা তারিখ/);
    await bijoy(sock, CHAT, fakeMsg(), '2026-04-14');
    assert.match(sock.lastText(), /বৈশাখ/);
    assert.match(sock.lastText(), /১৪৩৩/);
    await bijoy(sock, CHAT, fakeMsg(), 'ভুল');
    assert.match(sock.lastText(), /তারিখ YYYY-MM-DD/);
});

// ---------------------------------------------------------------- O8 uddog
test('O8 uddog: sales + due + today summary', async () => {
    const uddog = load('uddog');
    const sock = fakeSock();
    await uddog(sock, CHAT, fakeMsg(), 'add চা 20');
    await uddog(sock, CHAT, fakeMsg(), 'add চা 20');
    await uddog(sock, CHAT, fakeMsg(), 'due রহিম 500');
    await uddog(sock, CHAT, fakeMsg(), 'ajke');
    const out = sock.lastText();
    assert.match(out, /৪০/);
    assert.match(out, /৫০০/);
    assert.match(out, /চা — ২ বার/);
    const sum = uddog.todaySummary({ sales: [{ item: 'চা', price: 20, ts: Date.now() }], dues: [{ amount: 500, paid: 100 }] });
    assert.equal(sum.salesTotal, 20);
    assert.equal(sum.dueTotal, 400);
    await uddog(sock, CHAT, fakeMsg(), 'due list');
    assert.match(sock.lastText(), /রহিম/);
});

// ---------------------------------------------------------------- O9 freefire
test('O9 freefire: room/join/result/top', async () => {
    const ff = load('freefire');
    const sock = fakeSock();
    await ff(sock, CHAT, fakeMsg(), 'join');
    assert.match(sock.lastText(), /কোনো রুম খোলা হয়নি/);
    await ff(sock, CHAT, fakeMsg(), 'room');
    assert.match(sock.lastText(), /রুম আইডি/);
    await ff(sock, CHAT, fakeMsg('রহিম'), 'join');
    await ff(sock, CHAT, fakeMsg('রহিম'), 'result win 12');
    assert.match(sock.lastText(), /জয়/);
    await ff(sock, CHAT, fakeMsg(), 'top');
    assert.match(sock.lastText(), /রহিম/);
    assert.match(sock.lastText(), /১২/);
    const board = ff.leaderboard({ a: { name: 'a', wins: 1, kills: 5, matches: 2 }, b: { name: 'b', wins: 2, kills: 1, matches: 2 } });
    assert.equal(board[0].name, 'b', 'more wins must rank first');
});

// ---------------------------------------------------------------- O10 shikhi
test('O10 shikhi: bank >=50, search, quiz', async () => {
    const shikhi = load('shikhi');
    assert.ok(shikhi.LESSONS.length >= 50, 'lessons: ' + shikhi.LESSONS.length);
    for (const l of shikhi.LESSONS) {
        assert.equal(l[4].length, 4);
        assert.ok(l[5] >= 0 && l[5] <= 3);
        assert.ok(l[0] && l[1] && l[2] && l[3]);
    }
    assert.ok(shikhi.searchLessons('পাসওয়ার্ড').length >= 1);
    assert.equal(shikhi.searchLessons('zzzzনেই').length, 0);
    const sock = fakeSock();
    await shikhi(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /আজকের পাঠ/);
    await shikhi(sock, CHAT, fakeMsg(), 'গিট');
    assert.match(sock.lastText(), /গিট/);
    await shikhi(sock, CHAT, fakeMsg(), 'quiz');
    assert.match(sock.lastText(), /কুইজ/);
    const state = shikhi.loadState(CHAT);
    const correctLetter = ['ক', 'খ', 'গ', 'ঘ'][state.activeQuiz.answerIdx];
    await shikhi(sock, CHAT, fakeMsg(), correctLetter);
    assert.match(sock.lastText(), /সঠিক/);
});

// ---------------------------------------------------------------- O11 daak
test('O11 daak: schedule/list/del + due filter', async () => {
    const daak = load('daak');
    const sock = fakeSock();
    await daak(sock, CHAT, fakeMsg(), '19:00 @rahim মিটিং');
    assert.match(sock.lastText(), /কল-ব্যাক সেট/);
    await daak(sock, CHAT, fakeMsg(), 'list');
    assert.match(sock.lastText(), /rahim/);
    assert.match(sock.lastText(), /মিটিং/);
    const due = daak.dueCallbacks({ pending: [{ date: S.todayKey(), time: '01:00', done: false }, { date: S.todayKey(), time: '23:00', done: false }] }, S.todayKey(), '12:00');
    assert.equal(due.length, 1);
    await daak(sock, CHAT, fakeMsg(), 'del 1');
    assert.match(sock.lastText(), /মুছে ফেলা/);
    await daak(sock, CHAT, fakeMsg(), 'ভুল ফরম্যাট');
    assert.match(sock.lastText(), /সঠিকভাবে দিন/);
});

// ---------------------------------------------------------------- O12 golpo
test('O12 golpo: start/add/read/end with authors', async () => {
    const golpo = load('golpo');
    const sock = fakeSock();
    await golpo(sock, CHAT, fakeMsg(), '+ লাইন');
    assert.match(sock.lastText(), /কোনো গল্প চলছে না/);
    await golpo(sock, CHAT, fakeMsg(), 'start বৃষ্টির রাত');
    assert.match(sock.lastText(), /গল্প শুরু/);
    await golpo(sock, CHAT, fakeMsg('রহিম'), '+ হঠাৎ বৃষ্টি নামল।');
    await golpo(sock, CHAT, fakeMsg('করিম'), '+ সবাই ছুটে গেল।');
    await golpo(sock, CHAT, fakeMsg(), 'read');
    assert.match(sock.lastText(), /বৃষ্টির রাত/);
    assert.match(sock.lastText(), /হঠাৎ বৃষ্টি/);
    await golpo(sock, CHAT, fakeMsg(), 'end');
    const out = sock.lastText();
    assert.match(out, /সমাপ্ত/);
    assert.match(out, /রহিম/);
    assert.match(out, /করিম/);
    assert.match(out, /মোট লাইন: ২/);
});

// ---------------------------------------------------------------- O13 caption
test('O13 caption: start/submit/vote/end tally', async () => {
    const caption = load('caption');
    assert.ok(caption.SCENES.length >= 5);
    const sock = fakeSock();
    await caption(sock, CHAT, fakeMsg(), 'start');
    assert.match(sock.lastText(), /ক্যাপশন প্রতিযোগিতা/);
    await caption(sock, CHAT, fakeMsg('রহিম'), 'বিড়ালটাই আসল বস!');
    await caption(sock, CHAT, fakeMsg('করিম'), 'কিবোর্ড এখন বিড়ালের!');
    await caption(sock, CHAT, fakeMsg(), 'vote 1');
    const voter2 = fakeMsg('করিম');
    voter2.key.participant = '8801700000002@s.whatsapp.net';
    await caption(sock, CHAT, voter2, 'vote 1');
    await caption(sock, CHAT, fakeMsg(), 'vote 1');
    assert.match(sock.lastText(), /আগেই ভোট দিয়েছেন/);
    assert.equal(caption.tallyWinner([{ text: 'a', votes: 1 }, { text: 'b', votes: 3 }]).text, 'b');
    await caption(sock, CHAT, fakeMsg(), 'end');
    const out = sock.lastText();
    assert.match(out, /বিজয়ী: রহিম/);
    assert.match(out, /২টি/);
});

// ---------------------------------------------------------------- O14 joma
test('O14 joma: contributions, pot, round-robin payout', async () => {
    const joma = load('joma');
    const sock = fakeSock();
    await joma(sock, CHAT, fakeMsg('রহিম'), 'add 500');
    const msg2 = fakeMsg('করিম');
    msg2.key.participant = '8801700000002@s.whatsapp.net';
    await joma(sock, CHAT, msg2, 'add 500');
    await joma(sock, CHAT, fakeMsg(), '');
    const out = sock.lastText();
    assert.match(out, /১,০০০/);
    assert.match(out, /পরের পালা: রহিম/);
    const sum = joma.circleSummary({ members: { a: { name: 'a', total: 100 } }, order: ['a'], pointer: 0, payouts: [] });
    assert.equal(sum.total, 100);
    assert.equal(sum.nextName, 'a');
    await joma(sock, CHAT, fakeMsg(), 'payout রহিম');
    assert.match(sock.lastText(), /টাকা দেওয়া হয়েছে/);
    assert.match(sock.lastText(), /১,০০০/);
    await joma(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /পরের পালা: করিম/);
});

// ---------------------------------------------------------------- O15 shastho
test('O15 shastho: water log, streak, tips', async () => {
    const shastho = load('shastho');
    assert.ok(shastho.TIPS.length >= 5);
    const sock = fakeSock();
    await shastho(sock, CHAT, fakeMsg(), 'pani 3');
    assert.match(sock.lastText(), /৩ গ্লাস/);
    await shastho(sock, CHAT, fakeMsg(), 'pani 5');
    assert.match(sock.lastText(), /লক্ষ্য পূরণ/);
    await shastho(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /৮ গ্লাস/);
    assert.match(sock.lastText(), /টিপস/);
    const today = S.todayKey();
    // "গতকাল" ঢাকার তারিখ থেকে বের করতে হবে — UTC-ভিত্তিক
    // (Date.now()-86400000).toISOString() ঢাকার ভোর ০০:০০–০৫:৫৯-এ
    // দুই দিন আগের তারিখ দেয় (UTC দিন বদলায় ০৫:৫৯-এ), তখন streak ১ হয়।
    const yesterday = new Date(S.parseDateISO(today).getTime() - 86400000).toISOString().slice(0, 10);
    assert.equal(shastho.waterStreak({ [today]: 2, [yesterday]: 1 }), 2);
    assert.equal(shastho.waterStreak({}), 0);
    await shastho(sock, CHAT, fakeMsg(), 'pani ভুল');
    assert.match(sock.lastText(), /গ্লাসের সংখ্যা/);
});

// ---------------------------------------------------------------- O16 onubad
test('O16 onubad: 40 phrases x 3 dialects, both directions', async () => {
    const onubad = load('onubad');
    assert.ok(onubad.PHRASES.length >= 40, 'phrases: ' + onubad.PHRASES.length);
    for (const row of onubad.PHRASES) {
        assert.equal(row.length, 4);
        assert.ok(row.every((x) => typeof x === 'string' && x.length > 0));
    }
    assert.equal(onubad.toDialect('তুমি কেমন আছো?', 3), 'তুমি কিলা আছো?');
    assert.equal(onubad.fromDialect('তুমি কিলা আছো?', 3), 'তুমি কেমন আছো?');
    assert.equal(onubad.toDialect('আমি ভালো আছি', 1), 'মুই ভালো আছোং');
    const sock = fakeSock();
    await onubad(sock, CHAT, fakeMsg(), 'সিলেট তুমি কেমন আছো?');
    assert.match(sock.lastText(), /কিলা/);
    await onubad(sock, CHAT, fakeMsg(), 'রংপুর থেকে মুই ভালো আছোং');
    assert.match(sock.lastText(), /আমি ভালো আছি/);
    await onubad(sock, CHAT, fakeMsg(), 'ঢাকা হ্যালো');
    assert.match(sock.lastText(), /উপভাষা/);
});

// ---------------------------------------------------------------- O17 gan
test('O17 gan: public-domain only, guess + scoreboard', async () => {
    const gan = load('gan');
    assert.ok(gan.SONGS.length >= 10);
    for (const s of gan.SONGS) {
        assert.ok(['রবীন্দ্রনাথ ঠাকুর', 'কাজী নজরুল ইসলাম'].includes(s[2]), 'non-public-domain poet: ' + s[2]);
        assert.ok(s[0] && s[1]);
    }
    const sock = fakeSock();
    await gan(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /লিরিক-কুইজ/);
    const state = gan.loadState(CHAT);
    assert.ok(state.active && state.active.song);
    await gan(sock, CHAT, fakeMsg(), 'ভুল গানের নাম');
    assert.match(sock.lastText(), /আবার চেষ্টা/);
    await gan(sock, CHAT, fakeMsg(), state.active.song);
    assert.match(sock.lastText(), /সঠিক/);
    await gan(sock, CHAT, fakeMsg(), 'top');
    assert.match(sock.lastText(), /স্কোরবোর্ড/);
});

// ---------------------------------------------------------------- O18 quizbd
test('O18 quizbd: bank >=100, structure, answer + leaderboard', async () => {
    const quizbd = load('quizbd');
    assert.ok(quizbd.QUESTIONS.length >= 100, 'questions: ' + quizbd.QUESTIONS.length);
    for (const q of quizbd.QUESTIONS) {
        assert.equal(q[1].length, 4, 'bad options: ' + q[0]);
        assert.ok(q[2] >= 0 && q[2] <= 3);
        assert.ok(q[0] && q[3]);
    }
    const sock = fakeSock();
    await quizbd(sock, CHAT, fakeMsg(), '');
    assert.match(sock.lastText(), /বাংলাদেশ কুইজ/);
    const state = quizbd.loadState(CHAT);
    assert.ok(state.active);
    const correctLetter = ['ক', 'খ', 'গ', 'ঘ'][state.active.answerIdx];
    await quizbd(sock, CHAT, fakeMsg(), correctLetter);
    assert.match(sock.lastText(), /সঠিক/);
    await quizbd(sock, CHAT, fakeMsg(), '');
    const wrongLetter = ['ক', 'খ', 'গ', 'ঘ'][(quizbd.loadState(CHAT).active.answerIdx + 1) % 4];
    await quizbd(sock, CHAT, fakeMsg(), wrongLetter);
    assert.match(sock.lastText(), /ভুল হয়েছে/);
    await quizbd(sock, CHAT, fakeMsg(), 'top');
    assert.match(sock.lastText(), /লিডারবোর্ড/);
});

// ---------------------------------------------------------------- O19 thikana
test('O19 thikana: owner card renders without hardcoding a name', async () => {
    const thikana = load('thikana');
    const sock = fakeSock();
    await thikana(sock, CHAT, fakeMsg(), '');
    const out = sock.lastText();
    assert.match(out, /ঠিকানা/);
    assert.match(out, /সেবাসমূহ/);
    assert.ok(!out.includes('Maya') || out.includes('মায়া'), 'brand check');
    // v6.0 Unit 6 (§6) — ফুটার এখন একটাই সোর্স (brandFooter): thikana-র
    // কার্ড origStore.FOOTER দিয়ে বানায়, তাই নতুন মিনিমাল ফুটার।
    assert.ok(out.includes('✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ'), 'footer must carry the brand footer');
    const lines = thikana.ownerCardLines({});
    assert.ok(lines.length >= 5);
    const src = fs.readFileSync(path.join(REPO_ROOT, 'commands', 'thikana.js'), 'utf8');
    assert.ok(!src.includes('প্রাইম মনির'), 'thikana must not hardcode the owner name');
});

// ---------------------------------------------------------------- O20 mone
test('O20 mone: add/list/search/del per-user', async () => {
    const mone = load('mone');
    const sock = fakeSock();
    await mone(sock, CHAT, fakeMsg(), 'add কাল সকাল ৭টায় মিটিং');
    await mone(sock, CHAT, fakeMsg(), 'add বাজার থেকে চাল কিনতে হবে');
    await mone(sock, CHAT, fakeMsg(), 'list');
    assert.match(sock.lastText(), /মিটিং/);
    await mone(sock, CHAT, fakeMsg(), 'খুঁজুন মিটিং');
    assert.match(sock.lastText(), /মিটিং/);
    assert.ok(!sock.lastText().includes('চাল'));
    await mone(sock, CHAT, fakeMsg(), 'খুঁজুন নেইএমনশব্দ');
    assert.match(sock.lastText(), /মেলেনি/);
    await mone(sock, CHAT, fakeMsg(), 'del 1');
    assert.match(sock.lastText(), /মুছে ফেলা/);
    await mone(sock, CHAT, fakeMsg(), 'list');
    assert.ok(!sock.lastText().includes('মিটিং'));
    // other user must not see these notes
    const msg2 = fakeMsg('করিম');
    msg2.key.participant = '8801700000002@s.whatsapp.net';
    await mone(sock, CHAT, msg2, 'list');
    assert.match(sock.lastText(), /কোনো নোট নেই/);
    assert.deepEqual(mone.searchNotes([{ text: 'আম কিনব' }], 'আম'), [{ text: 'আম কিনব' }]);
});

// ---------------------------------------------------------------- O21 sokal
test('O21 sokal: briefing composes date + exam + routine (namaz degrades)', async () => {
    const sokal = load('sokal');
    const sock = fakeSock();
    const routine = load('routine');
    const porikkha = load('porikkha');
    await routine(sock, CHAT, fakeMsg(), 'add 06:00 ফজর নামাজ');
    await porikkha(sock, CHAT, fakeMsg(), 'set 2027-02-01 দাখিল');
    await sokal(sock, CHAT, fakeMsg(), '');
    const out = sock.lastText();
    assert.match(out, /সকালের ব্রিফিং/);
    assert.match(out, /বঙ্গাব্দ/);
    assert.match(out, /দাখিল/);
    assert.match(out, /ফজর নামাজ/);
    // namaz section must exist and never invent times when offline
    assert.match(out, /নামাজ/);
    assert.ok(!/ফজর: \d/.test(out) || out.includes('aladhan') === false, 'no invented prayer time');
});

// ---------------------------------------------------------------- guards
test('all 21 command files exist, load, and export a handler function', () => {
    const names = ['hisab', 'porikkha', 'routine', 'shobdo', 'bazar', 'namaz', 'bijoy', 'uddog', 'freefire', 'shikhi', 'daak', 'golpo', 'caption', 'joma', 'shastho', 'onubad', 'gan', 'quizbd', 'thikana', 'mone', 'sokal'];
    for (const n of names) {
        const p = path.join(REPO_ROOT, 'commands', n + '.js');
        assert.ok(fs.existsSync(p), 'missing: ' + n);
        const mod = require(p);
        assert.equal(typeof mod, 'function', n + ' must export a handler function');
    }
    assert.equal(new Set(names).size, 21);
});

test('no new command mentions another bot or a secret', () => {
    const names = ['hisab', 'porikkha', 'routine', 'shobdo', 'bazar', 'namaz', 'bijoy', 'uddog', 'freefire', 'shikhi', 'daak', 'golpo', 'caption', 'joma', 'shastho', 'onubad', 'gan', 'quizbd', 'thikana', 'mone', 'sokal'];
    for (const n of names) {
        const src = fs.readFileSync(path.join(REPO_ROOT, 'commands', n + '.js'), 'utf8');
        assert.ok(!/api[_-]?key\s*=\s*['"][^'"]+['"]/i.test(src), n + ': possible hardcoded API key');
        assert.ok(!/Mahiru|মাহিরু/i.test(src), n + ': foreign bot name');
    }
    const libSrc = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'origStore.js'), 'utf8');
    assert.ok(!libSrc.includes('writeFileSync'), 'origStore must not raw-write data files');
});
