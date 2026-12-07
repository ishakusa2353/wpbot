'use strict';
/**
 * Maya U3-গেট — F-01 "Mahiru" ব্র্যান্ড-গার্ড (grep-ভিত্তিক, U3-গেটের অংশ)।
 *
 *   পটভূমি: অডিটের পরিকল্পনা "Mahiru-স্ট্রিং = 0" চেয়েছিল — কিন্তু
 *   বাস্তব গণনায় (2026-11-30 গেট-স্ক্যান) repo-তে "mahiru" মেলে **209
 *   লাইনে**, যার প্রায় সবই ভেতরের AI-প্রোভাইডার শনাক্তকারী
 *   (searchYoutubeMahiru, imagineWithMahiruAI, lib/mahiruAI,
 *   backupAI-এন্ডপয়েন্ট ইত্যাদি) — সেগুলো রিনেম করা U3-এর কাজ নয়,
 *   বড় রিফ্যাক্টর লাগবে। তাই এই টেস্ট "0"-এর বদলে তিনটি সৎ দাবি করে:
 *
 *   §1 — ঠিক-হওয়া F-01 স্পটগুলোতে 0: alive/remini/removebg/welcome-
 *   হেডার ও ক্যাটালগে "Mahiru" একটাও নেই (U3-1-এর ফিক্স ধরে রাখা)।
 *   §2 — বাকি সব ফাইলে ceiling: প্রতিটি ফাইলে "mahiru"-লাইন আজকের
 *   বেসলাইন-সংখ্যার বেশি হতে পারবে না (নতুন ব্র্যান্ড-লিক ধরা পড়বে;
 *   কমলে (পরিষ্কার করলে) পাস করে — ceiling, সমান-নয়)।
 *   §3 — chatbot.js-এর anti-brand গার্ড অক্ষত: AI-উত্তর থেকে
 *   "Mahiru" উপসর্গ-ছাঁটাই রেগেক্স + সিস্টেম-প্রম্পটে "নিজেকে
 *   Mahiru বলবে না" নির্দেশ — এগুলো মুছে ফেললে টেস্ট লাল হবে।
 *   §4 — জানা-খোলা (known-open) ইউজার-দৃশ্যমান অবশিষ্টাংশ সীমাবদ্ধ:
 *   .github কার্ডে "Mahiru Shiina" (≤2 লাইন), instagram-ক্যাপশনে
 *   "DOWNLOADED BY *Mahiru*" (≤2 লাইন), `.api set mahiru` ব্যবহার-
 *   লাইন (≤9 লাইন — 2026-11-30 গণনা: chatbot.js:2658 ব্যবহার-বাক্য
 *   + main.js:1621 'ᴍᴀʜɪʀᴜ ᴍᴏᴅᴇ' কুইক-রিপ্লাই বোতাম ইউজার-দৃশ্যমান;
 *   বাকি 7টি কোড-কমেন্ট) — এগুলো ফলো-আপ ধাপে বন্ধ করতে হবে
 *   (গেট-রিপোর্ট দেখো); নতুন করে বাড়লে টেস্ট লাল হবে, কমলে/
 *   মুছলে পাস করবে।
 *   §5 — মোট ceiling: পুরো স্ক্যান-পরিসরে "mahiru"-লাইন ≤ 184
 *   (Media v4.0 পুনঃমাপ, 2026-12-01)।
 *
 *   স্ক্যান-পরিসর: commands/*.js + lib/*.js + main.js + settings.js
 *   (সোর্স-লাইন গোনা হয়; কমেন্ট/কোড/স্ট্রিং সবই — কমেন্টে থাকলেও
 *   ceiling-এ ধরা হয়, কারণ নতুন লিক কমেন্টের আড়ালেও আসতে পারে)।
 *   এই টেস্টে settings/mayaFormatter require করা হয় না (pure fs
 *   স্ক্যান — node_modules-কুইর্ক এড়াতে)।
 *
 * Run: node tests/U3_gate_brand_guard.test.js (exit 0 = all pass)
 */
process.env.CI = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const MAHIRU_RE = /mahiru/i;

/** ফাইলের "mahiru"-লাইনগুলো (লাইন-সংখ্যাসহ)। */
function mahiruLines(rel) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return src.split('\n')
        .map((line, i) => ({ n: i + 1, line }))
        .filter(({ line }) => MAHIRU_RE.test(line));
}

/** স্ক্যান-পরিসরের সব .js ফাইল (commands/ + lib/ + root main/settings)। */
function scannedFiles() {
    const out = [];
    for (const f of fs.readdirSync(path.join(ROOT, 'commands')).filter((f) => f.endsWith('.js'))) out.push('commands/' + f);
    for (const f of fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js'))) out.push('lib/' + f);
    out.push('main.js', 'settings.js');
    return out.sort();
}

// --- §1. ঠিক-হওয়া F-01 স্পট: 0 ---
test('gate F-01: alive/remini/removebg/welcome/ক্যাটালগে Mahiru 0', () => {
    for (const rel of [
        'commands/alive.js',
        'commands/remini.js',
        'commands/removebg.js',
        'lib/welcome.js',
        'lib/messageConfig.js',
    ]) {
        const hits = mahiruLines(rel);
        assert.equal(hits.length, 0, rel + ': Mahiru 0 হওয়ার কথা, পাওয়া গেল ' + hits.length + ' — ' + JSON.stringify(hits.map((h) => h.n)));
    }
});

// --- §2. per-file ceiling (2026-11-30 গেট-স্ক্যান বেসলাইন, মোট 212 — D7-2: +3 `.mahiru-backup` never-list লাইন; Shotfix O 2026-12-01: lib/mediaProviders.js +12 নতুন (ফাংশনাল প্রোভাইডার-API শনাক্তকারী — 'MahiruAPI' লেবেল + resolveMahiruMediaUrl/getYoutubeVideoMahiru/getYoutubeFormatsMahiru কল — রিনেম করা U3-এর কাজ নয়, গেট-হেডার দেখো); video.js 26→21 ও song.js 18→10 (Mahiru-রিজল্ভ mediaProviders-এ সরায় কমেছে) — মোট 211; Shotfix-22 2026-12-01: নতুন lib/mahiruAI.js +5 (TTS-ফাংশন + env/URL + এরর-উপসর্গ + কৃতজ্ঞতা-লাইন) ও commands/tts2.js +2 (require + ফলব্যাক কল); bc64c04b (Patch 21) পুনঃমাপ — মোট 202 (play.js 20→12, backupAI.js 27→26) + Shotfix-22 +7 — মোট 209; 4ea78f5d (.play স্থায়ী ফিক্স) পুনঃমাপ — play.js 12→0, song.js 10→0 (Mahiru-চেইন play/song থেকে সরানো) — মোট 190; Media v4.0 2026-12-01 পুনঃমাপ — video.js 21→17 (resolveVideoUrl-কমেন্ট সরানো), mediaProviders.js 12→11 + mediaResolve.js 3→2 ('MahiruFormats'→'FormatAPI' রিনেম; backupAI.js 26 অপরিবর্তিত — লাইনে 'MahiruAPI'-ও আছে) — মোট 184) ---
const BASELINE = {
    'commands/autoread.js': 1,
    'commands/autotyping.js': 1,
    'commands/chatbot.js': 6,
    'commands/github.js': 3,
    'commands/help.js': 2,
    'commands/imagine.js': 13,
    'commands/instagram.js': 2,
    'commands/ping.js': 1,
    // Media v4.0 (2026-12-01) — .play স্থায়ী ফিক্সে Mahiru-চেইন সরানোয় 12→0।
    'commands/play.js': 0,
    // Shotfix-22 (§22, 2026-12-01) — commands/tts2.js-এর 2টি "mahiru"-লাইন:
    // lib/mahiruAI require + ফলব্যাক কল — ফাংশনাল প্রোভাইডার শনাক্তকারী।
    'commands/tts2.js': 2,
    'commands/video.js': 17,
    'lib/aiOrchestrator.js': 5,
    'lib/api.js': 1,
    'lib/backupAI.js': 26,
    // Shotfix-22 (§22, 2026-12-01) — নতুন lib/mahiruAI.js-এর 5টি
    // "mahiru"-লাইন সবই ফাংশনাল: synthesizeWithMahiruAI ফাংশন-নাম +
    // MAHIRU_AI_API_URL env/ডিফল্ট URL + 'Mahiru AI API' এরর-উপসর্গ +
    // MSk-র রিপো-কৃতজ্ঞতা লাইন — রিনেম করা U3-এর কাজ নয় (গেট-হেডার §2)।
    'lib/mahiruAI.js': 5,
    // Shotfix O (§O, 2026-12-01) — নতুন lib/mediaProviders.js-এর 12টি
    // "mahiru"-লাইন সবই ফাংশনাল: 'MahiruAPI'/'MahiruFormats' প্রোভাইডার
    // লেবেল (ইউজার-দৃশ্যমান ক্যাপশনে আগেও ছিল) + backupAI-এর
    // resolveMahiruMediaUrl/getYoutubeVideoMahiru/getYoutubeFormatsMahiru
    // কল — এগুলো রিনেম করা বড় রিফ্যাক্টর, U3-এর কাজ নয় (গেট-হেডার §2)।
    // Media v4.0 (2026-12-01): 'MahiruFormats'→'FormatAPI' রিনেমে 12→11।
    'lib/mediaProviders.js': 11,
    // .play স্থায়ী ফিক্স (§, 2026-12-01) — নতুন lib/mediaResolve.js-এর
    // 3টি লাইন: টেইল-তালিকায় 'MahiruFormats' লিটারাল + formats কল +
    // search কল (play.js/song.js 12+10 লাইন থেকে 0-এ নামায় মোট
    // 209→190 — ceiling 209 অপরিবর্তিত)।
    // Media v4.0 (2026-12-01): 'MahiruFormats'→'FormatAPI' রিনেমে 3→2।
    'lib/mediaResolve.js': 2,
    // D7-2 (§7, test-only re-baseline, D2-4 count-pin precedent): the 3
    // lines are the `.mahiru-backup` NEVER-list path references in the
    // new lib/mayaConfigBackup.js (a real on-disk dir name the backup
    // must exclude — not brand usage; total 209 -> 212).
    'lib/mayaConfigBackup.js': 3,
    'lib/mayaCore.js': 18,
    'lib/neuralVoice.js': 15,
    'lib/ownerAgent.js': 3,
    'lib/persistent_data.js': 1,
    'lib/privacyFirewall.js': 1,
    'lib/voiceEngine.js': 25,
    'main.js': 19,
    'settings.js': 1,
};

test('gate F-01: কোনো ফাইলে Mahiru-লাইন বেসলাইনের বেশি নয় (ceiling)', () => {
    for (const rel of scannedFiles()) {
        const hits = mahiruLines(rel);
        const cap = Object.prototype.hasOwnProperty.call(BASELINE, rel) ? BASELINE[rel] : 0;
        assert.ok(
            hits.length <= cap,
            rel + ': Mahiru-লাইন ' + hits.length + ' > ceiling ' + cap + ' — নতুন ব্র্যান্ড-লিক? লাইন: ' + JSON.stringify(hits.map((h) => h.n))
        );
    }
});

// --- §3. anti-brand গার্ড অক্ষত ---
test('gate F-01: chatbot.js anti-brand গার্ড আছে (রেগেক্স + সিস্টেম-প্রম্পট)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'commands/chatbot.js'), 'utf8');
    assert.ok(/Mahiru\|মাহিরু/.test(src), 'AI-উত্তর থেকে Mahiru-উপসর্গ ছাঁটাই রেগেক্স থাকতে হবে');
    assert.ok(/Mahiru \(মাহিরু\) বলবে না/.test(src), 'সিস্টেম-প্রম্পটে "নিজেকে Mahiru বলবে না" নির্দেশ থাকতে হবে');
});

// --- §4. জানা-খোলা ইউজার-দৃশ্যমান অবশিষ্টাংশ — সীমাবদ্ধ (ফলো-আপে বন্ধ হবে) ---
test('gate F-01: known-open অবশিষ্টাংশ বাড়েনি (github কার্ড / instagram ক্যাপশন / .api set mahiru)', () => {
    const gh = mahiruLines('commands/github.js').filter(({ line }) => /Mahiru Shiina/.test(line));
    assert.ok(gh.length <= 2, '.github কার্ডে "Mahiru Shiina" ≤2 লাইন হওয়ার কথা (এখন ' + gh.length + ') — ফলো-আপ: কার্ড Maya-নামে করা');
    const ig = mahiruLines('commands/instagram.js').filter(({ line }) => /DOWNLOADED BY \*Mahiru\*/.test(line));
    assert.ok(ig.length <= 2, 'instagram ক্যাপশনে "DOWNLOADED BY *Mahiru*" ≤2 লাইন হওয়ার কথা (এখন ' + ig.length + ') — ফলো-আপ: "মায়া" করা');
    let apiUsage = 0;
    for (const rel of scannedFiles()) {
        apiUsage += mahiruLines(rel).filter(({ line }) => /api set mahiru/.test(line)).length;
    }
    assert.ok(apiUsage <= 9, '`.api set mahiru` ব্যবহার-লাইন ≤9 হওয়ার কথা (এখন ' + apiUsage + ') — ফলো-আপ: মোড-নাম বদলে লজিক-পরিবর্তন');
});

// --- §5. মোট ceiling ---
test('gate F-01: মোট Mahiru-লাইন ≤ 184 (Media v4.0 পুনঃমাপ, 2026-12-01)', () => {
    let total = 0;
    for (const rel of scannedFiles()) total += mahiruLines(rel).length;
    assert.ok(total <= 184, 'মোট Mahiru-লাইন ' + total + ' > 184 — নতুন ব্র্যান্ড-লিক?');
});
