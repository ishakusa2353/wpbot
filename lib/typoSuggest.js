'use strict';
/**
 * Shotfix O — টাইপো-সাজেশন র‍্যাঙ্কিং (lib/typoSuggest.js)।
 *
 * বাগ (2026-12-01 12:21, স্ক্রিনশট-প্রমাণিত): `.ve 360p ...` লিখলে বট
 * উত্তর দিত "তুমি কি .vv বোঝাতে চেয়েছো?" — .ve আসলে .video/.vd-এর
 * টাইপো, .vv (view-once) নয়।
 *
 * মূল কারণ (main.js findClosestCommand): লুপ প্রথম distance-1 প্রার্থী
 * পেলেই `break` করত, আর পুলে .vd ছিলই না (.vd শুধু SHORT_CMD_ALIASES-এ
 * আছে — KNOWN_BUILTIN_CMDS / discoveredCommands / pluginAliasMap-এ নয়)।
 * .ve → .vv দূরত্ব 1, .ve → .video দূরত্ব 4 (bounded 99) — তাই .vv জিতত।
 *
 * ফিক্স: সব প্রার্থী সংগ্রহ করে র‍্যাঙ্ক করা হয় —
 *   1. ছোট Levenshtein দূরত্ব আগে;
 *   2. সমান দূরত্বে ডাউনলোডার কমান্ড (.video/.vd/.play/...) আগে;
 *   3. তারপর পুলের ক্রম (stable sort — পুরনো "প্রথমে পাওয়া প্রার্থী
 *      জেতে" আচরণ অটুট থাকে; U1/4-এর `.speed` → `.sleep` পিন ভাঙে না)।
 * main.js-এ শুধু এই মডিউল কল করা হয় + SHORT_CMD_ALIASES-এর কীগুলো
 * পুলে যোগ করা হয় — সাজেশনের বাইরে main.js-এ আর কিছু বদলানো হয়নি।
 */

// ডাউনলোডার/মিডিয়া কমান্ড — টাইপো-টাইয়ে এদের অগ্রাধিকার দেওয়া হয়।
const DOWNLOADER_COMMANDS = Object.freeze(new Set([
    '.video', '.vd', '.yt', '.ytmp4', '.ytv', '.ytvid',
    '.play', '.pl', '.sg', '.sgit', '.song', '.mp3', '.ytmp3', '.movie',
    '.dl', '.download', '.tiktok', '.tt',
    '.facebook', '.fb', '.instagram', '.ig', '.insta',
    '.twitter', '.spotify', '.mediafire', '.mf',
    '.apk', '.gdrive', '.autodl', '.tomp3', '.tovideo', '.tomp4'
]));

function levenshteinBounded(a = '', b = '') {
    if (a === b) return 0;
    const al = a.length, bl = b.length;
    if (Math.abs(al - bl) > 2) return 99;
    const prev = new Array(bl + 1);
    const curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;
    for (let i = 1; i <= al; i++) {
        curr[0] = i;
        let rowMin = i;
        for (let j = 1; j <= bl; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            if (curr[j] < rowMin) rowMin = curr[j];
        }
        if (rowMin > 2) return 99;
        for (let j = 0; j <= bl; j++) prev[j] = curr[j];
    }
    return prev[bl];
}

// v8.0 U16 A4 — HIDDEN commands: never suggested as a typo fix, so a
// mistyped public command can never leak their existence
// (".x" → ".xh" would advertise the feature). The gate in xh.js is
// silent too; this closes the suggestion side.
const HIDDEN_COMMANDS = Object.freeze(new Set([
    '.xh', '.xn', '.xadd', '.xdel', '.xlist',
]));

function isDownloaderCommand(cmd = '') {
    return DOWNLOADER_COMMANDS.has(String(cmd || '').toLowerCase());
}

function isHiddenCommand(cmd = '') {
    return HIDDEN_COMMANDS.has(String(cmd || '').toLowerCase());
}

/**
 * rankClosestCommand(clean, candidates) → সেরা সাজেশন বা ''।
 * clean: '.ve'-এর মতো ছোট হাতের টাইপো (ডট-সহ); candidates: iterable
 *   (ডট-সহ কমান্ড নাম)। দূরত্ব > 2 হলে সাজেশন নেই।
 */
function rankClosestCommand(clean = '', candidates = []) {
    const target = String(clean || '').toLowerCase();
    if (!target.startsWith('.') || target.length < 3 || target.length > 20) return '';
    if (!/^\.[a-z0-9_-]+$/.test(target)) return '';

    const scored = [];
    for (const raw of candidates) {
        const cand = String(raw || '').toLowerCase();
        // আসল কমান্ড হলে সাজেশন নেই (আগের findClosestCommand-এর আচরণ)।
        if (cand === target) return '';
        if (!cand) continue;
        // v8.0 U16 A4 — hidden commands are never suggested.
        if (isHiddenCommand(cand)) continue;
        const d = levenshteinBounded(target, cand);
        if (d > 2) continue;
        scored.push({
            cmd: cand,
            dist: d,
            downloader: isDownloaderCommand(cand) ? 0 : 1
        });
    }
    if (!scored.length) return '';
    // Stable sort: শুধু (দূরত্ব, ডাউনলোডার) দিয়ে সাজানো হয় — সমান হলে
    // পুলের মূল ক্রমই থাকে (আগের first-match আচরণের সাথে সামঞ্জস্য)।
    scored.sort((a, b) =>
        (a.dist - b.dist) ||
        (a.downloader - b.downloader));
    return scored[0].cmd;
}

module.exports = {
    DOWNLOADER_COMMANDS,
    HIDDEN_COMMANDS,
    isDownloaderCommand,
    isHiddenCommand,
    levenshteinBounded,
    rankClosestCommand
};
