'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — Inbox anti-spam + closer + memory gate
 * (AUDIT-FIX 2026-12-01, Prime-এর সিনিয়র অডিট directive item 1)।
 *
 * সমস্যা (অডিটে প্রমাণিত): একই মেসেজ বারবার এলে প্রতিবার LLM কল হতো;
 * "ধন্যবাদ/ok"-এ বট থামতো না; স্প্যাম warn ("ভদ্রভাবে কথা বলুন")-এর
 * ১ সেকেন্ড পরেও আবার রিপ্লাই আসতো — কারণ warn-এর পর কোনো cooldown/mute
 * ছিল না; আর পুরোনো টপিক (যেমন "মেসেজ ডিলিটের সমস্যা") নতুন ছোট
 * greeting-এর প্রম্পটেও ঢুকে হ্যালুসিনেশন করতো।
 *
 * নিয়ম:
 *  - একই মেসেজ ৬০ সেকেন্ডে ৩ বার → LLM নয়, এক লাইনের নম্র রেট-লিমিট
 *    বার্তা + ৩ মিনিট হার্ড মিউট (data/chat_antispam.json-এ পারসিস্ট)।
 *    মিউট চলাকালীন চ্যাট সম্পূর্ণ সাইলেন্ট — সতর্কবার্তার ১ সেকেন্ড পরেও
 *    কোনো রিপ্লাই নয়। মিউট শেষ হলে রিপ্লাই আবার চালু।
 *  - ক্লোজার (ধন্যবাদ/thanks/ok/ঠিক আছে/বিদায়): প্রথমবার একবারই —
 *    রিঅ্যাকশন (S19 গেট অনুযায়ী) বা এক লাইনের ছোট উত্তর; ২য়/৩য় বার
 *    একই ক্লোজার → সম্পূর্ণ সাইলেন্ট (রিপ্লাই/রিঅ্যাকশন/LLM — কিছুই নয়)।
 *  - ছোট greeting/closer ইনপুটে প্রম্পট-ইতিহাসে শুধু সাম্প্রতিক ১৫ মিনিটের
 *    টার্ন; সাধারণ ইনপুটে ৬ ঘণ্টার পুরোনো টার্ন শুধু প্রাসঙ্গিক
 *    (শেয়ারড টোকেন) হলে রাখা হয় — stale-topic leak বন্ধ।
 *
 * স্কোপ: শুধু AI/chatbot রিপ্লাই পথ (DM, non-VIP) — ডট-কমান্ড, ওনার,
 * VIP (gf/family) আর গ্রুপ-মডারেশন এই গেটের বাইরে (আগের abuse guard-এর
 * মতোই স্কোপ)। মিউট chat scopeKey + legacy key — দুটোতেই বসে, যাতে
 * wake পথ (main.js, legacy key) থেকেও মিউট মানা হয়।
 *
 * Pure + testable: সব ফাংশন `now` প্যারামিটার নেয়; কোনো sock/LLM
 * ডিপেন্ডেন্সি নেই। শুধু মিউট পারসিস্টেন্সে fs ব্যবহার হয়।
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(process.cwd(), 'data');
const DEFAULT_MUTE_FILE = path.join(DATA_DIR, 'chat_antispam.json');

let muteFilePath = DEFAULT_MUTE_FILE;

// --- টিউনেবল (মিনিট/সেকেন্ডে প্রকাশ করা মান, ms-এ রাখা) ---
const REPEAT_WINDOW_MS = 60 * 1000; // একই মেসেজ গোনার উইন্ডো
const REPEAT_MAX_ALLOWED = 2; // ৩য় একই মেসেজ = স্প্যাম ট্রিগার
const CLOSER_WINDOW_MS = 30 * 60 * 1000; // একই ক্লোজার আবার এলে সাইলেন্ট
const SPAM_MUTE_MS = 3 * 60 * 1000; // হার্ড মিউট: ২–৫ মিনিটের মধ্যে (৩ মিনিট)
const GREETING_RECENT_MS = 15 * 60 * 1000; // greeting-এ শুধু এইটুকু সাম্প্রতিক ইতিহাস
const STALE_TURN_MS = 6 * 60 * 60 * 1000; // সাধারণ ইনপুটে এর চেয়ে পুরোনো = stale

// স্প্যাম ট্রিগারে একমাত্র বার্তা — ভদ্রভাবে-লাইন এখানে কখনো আসবে না
// (ওই লাইন শুধু অশ্লীল/আক্রমণাত্মক ভাষার জন্য, abuse guard-এ থাকে)।
const RATE_LIMIT_MESSAGE = '⏳ একটু থামুন — অনেকগুলো একই মেসেজ আসছে। ৩ মিনিট পর আবার লিখুন, আমি আছি। 😊';

// --- ইন-মেমোরি স্টেট (রিপিট/ক্লোজার কাউন্টার — স্বল্প উইন্ডোর, মেমোরিতেই যথেষ্ট) ---
const repeatMap = new Map(); // chatKey -> { text, count, windowStart }
const closerMap = new Map(); // chatKey -> { text, count, lastAt }
const muteMap = new Map(); // chatKey -> muteUntilMs (JSON-এ পারসিস্ট হয়)
let mutesLoaded = false;

// ---------------------------------------------------------------------------
// নরম্যালাইজেশন — "ধন্যবাদ!" আর "ধন্যবাদ" একই মেসেজ হিসেবে গোনা হয়
// ---------------------------------------------------------------------------
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu;
const TRAILING_PUNCT_RE = /[!?।.,…\s]+$/u;

function normalizeChatText(text) {
    return String(text || '')
        .toLowerCase()
        .replace(EMOJI_RE, '')
        .replace(/\s+/g, ' ')
        .replace(TRAILING_PUNCT_RE, '')
        .trim();
}

// ---------------------------------------------------------------------------
// ক্লোজার — কথোপকথন শেষ করার মেসেজ (exact match, পুরো মেসেজটাই ক্লোজার হলে)
// ---------------------------------------------------------------------------
const CLOSERS = [
    {
        kind: 'thanks',
        match: /^(ধন্যবাদ|থ্যাংকস|থ্যাঙ্কস|শুকরিয়া|thanks|thank you|thank u|thx|ty)$/,
        reaction: '😊',
        reply: 'স্বাগতম! 😊'
    },
    {
        kind: 'ok',
        match: /^(ok|okay|oke|okh|ঠিক আছে|ঠিকাছে|আচ্ছা|আচ্ছা ঠিক আছে|বুঝেছি|বুঝলাম|হুম ঠিক আছে)$/,
        reaction: '👍',
        reply: 'ঠিক আছে! 👍'
    },
    {
        kind: 'bye',
        match: /^(bye|বিদায়|আল্লাহ হাফেজ|আল্লাহ হাফেয|গুড বাই|good bye|goodbye)$/,
        reaction: '👋',
        reply: 'আল্লাহ হাফেজ! 😊'
    }
];

function matchCloser(normalizedText) {
    const t = String(normalizedText || '').trim();
    if (!t) return null;
    for (const c of CLOSERS) if (c.match.test(t)) return c;
    return null;
}

function isCloserText(text) {
    return matchCloser(normalizeChatText(text)) !== null;
}

// ---------------------------------------------------------------------------
// ছোট greeting — শুধু memory-gate-এর জন্য (LLM প্রম্পটে পুরোনো প্রসঙ্গ নয়)
// ---------------------------------------------------------------------------
const GREETINGS = /^(hi|hii+|hello|hey|হাই|হ্যালো|হেলো|সালাম|আসসালামু আলাইকুম|আসসালামুআলাইকুম|নমস্কার|আদাব|শুভ সকাল|শুভ বিকেল|শুভ সন্ধ্যা|শুভ রাত্রি|good morning|good afternoon|good evening|good night|good day)$/;

function isShortGreeting(text) {
    const t = normalizeChatText(text);
    if (!t) return false;
    if (t.split(' ').length > 8) return false;
    return GREETINGS.test(t);
}

function isShortGreetingOrCloser(text) {
    const t = normalizeChatText(text);
    if (!t) return false;
    if (t.split(' ').length > 8) return false;
    return isCloserText(text) || GREETINGS.test(t);
}

// ---------------------------------------------------------------------------
// হার্ড মিউট — data/chat_antispam.json-এ পারসিস্ট (systemControl-ধাঁচে)
// ---------------------------------------------------------------------------
function loadMutes() {
    if (mutesLoaded) return;
    mutesLoaded = true;
    try {
        if (!fs.existsSync(muteFilePath)) return;
        const parsed = JSON.parse(fs.readFileSync(muteFilePath, 'utf8') || '{}');
        const now = Date.now();
        const mutes = parsed && typeof parsed === 'object' ? (parsed.mutes || {}) : {};
        for (const [k, until] of Object.entries(mutes)) {
            if (typeof until === 'number' && until > now) muteMap.set(k, until);
        }
    } catch {}
}

function saveMutes() {
    try {
        fs.mkdirSync(path.dirname(muteFilePath), { recursive: true });
        const mutes = {};
        for (const [k, until] of muteMap.entries()) mutes[k] = until;
        fs.writeFileSync(muteFilePath, JSON.stringify({ mutes }, null, 2), 'utf8');
    } catch {}
}

function isMuted(chatKey, now = Date.now()) {
    if (!chatKey) return false;
    loadMutes();
    const until = muteMap.get(chatKey);
    if (!until) return false;
    if (now >= until) {
        muteMap.delete(chatKey);
        return false;
    }
    return true;
}

function getMuteRemainingMs(chatKey, now = Date.now()) {
    if (!isMuted(chatKey, now)) return 0;
    return Math.max(0, (muteMap.get(chatKey) || 0) - now);
}

function muteChat(chatKey, ms = SPAM_MUTE_MS, now = Date.now()) {
    if (!chatKey) return 0;
    loadMutes();
    const until = now + ms;
    muteMap.set(chatKey, until);
    saveMutes();
    return until;
}

function unmuteChat(chatKey) {
    if (!chatKey) return;
    loadMutes();
    if (muteMap.delete(chatKey)) saveMutes();
}

// ---------------------------------------------------------------------------
// রিপিট + ক্লোজার কাউন্টার
// ---------------------------------------------------------------------------
function recordRepeat(chatKey, normalizedText, now = Date.now()) {
    const prev = repeatMap.get(chatKey);
    if (!prev || prev.text !== normalizedText || (now - prev.windowStart) > REPEAT_WINDOW_MS) {
        repeatMap.set(chatKey, { text: normalizedText, count: 1, windowStart: now });
        return 1;
    }
    prev.count += 1;
    return prev.count;
}

function recordCloser(chatKey, normalizedText, now = Date.now()) {
    const prev = closerMap.get(chatKey);
    if (!prev || prev.text !== normalizedText || (now - prev.lastAt) > CLOSER_WINDOW_MS) {
        closerMap.set(chatKey, { text: normalizedText, count: 1, lastAt: now });
        return 1;
    }
    prev.count += 1;
    prev.lastAt = now;
    return prev.count;
}

// ---------------------------------------------------------------------------
// একক এন্ট্রি পয়েন্ট — chatbot.js runChatProcessing থেকে ডাকা হয়
// ---------------------------------------------------------------------------
function checkInbound(chatKey, text, now = Date.now()) {
    const clean = normalizeChatText(text);
    if (!clean || !chatKey) return { action: 'allow' };

    // (১) হার্ড মিউট চললে সম্পূর্ণ সাইলেন্ট — কোনো রিপ্লাই, রিঅ্যাকশন, LLM নয়।
    if (isMuted(chatKey, now)) return { action: 'muted-silent' };

    // (২) ক্লোজার: প্রথমবার একবারই (রিঅ্যাকশন বা ছোট লাইন); ২য়/৩য় বার সাইলেন্ট।
    const closer = matchCloser(clean);
    if (closer) {
        const count = recordCloser(chatKey, clean, now);
        if (count >= 2) return { action: 'closer-silent' };
        return { action: 'closer-once', reaction: closer.reaction, reply: closer.reply, kind: closer.kind };
    }

    // (৩) একই মেসেজ ৬০ সেকেন্ডে ৩ বার → নম্র রেট-লিমিট বার্তা (একবার) + হার্ড মিউট।
    const count = recordRepeat(chatKey, clean, now);
    if (count > REPEAT_MAX_ALLOWED) {
        muteChat(chatKey, SPAM_MUTE_MS, now);
        return { action: 'spam-warn-mute', reply: RATE_LIMIT_MESSAGE };
    }

    return { action: 'allow' };
}

// ---------------------------------------------------------------------------
// Memory gate — প্রম্পট-ইতিহাসে stale টপিক ঢুকতে না দেওয়া
// ---------------------------------------------------------------------------
const STOPWORDS = new Set([
    'আমি', 'তুমি', 'আপনি', 'এটা', 'ওটা', 'সেটা', 'এই', 'ওই', 'সেই', 'কি', 'কী',
    'যে', 'আর', 'এবং', 'করে', 'করো', 'করুন', 'আছে', 'ছিল', 'হবে', 'নিয়ে', 'থেকে',
    'the', 'and', 'for', 'with', 'you', 'your', 'are', 'this', 'that', 'have', 'has',
    'what', 'when', 'then', 'than', 'but', 'not', 'can', 'could', 'will', 'would'
]);

function contentTokens(text) {
    return String(text || '')
        .toLowerCase()
        .split(/[\s,।!?.;:'"()[\]{}<>|/\\\-_+=~`@#$%^&*]+/u)
        .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function gatePromptHistory(turns, currentText, now = Date.now()) {
    const list = Array.isArray(turns) ? turns : [];
    if (!list.length) return list;

    // ছোট greeting/closer: শুধু সাম্প্রতিক ১৫ মিনিটের টার্ন — পুরোনো থ্রেড নয়।
    if (isShortGreetingOrCloser(currentText)) {
        return list.filter((t) => {
            const ts = Number(t?.ts || 0);
            return ts > 0 && (now - ts) <= GREETING_RECENT_MS;
        });
    }

    // সাধারণ ইনপুট: ৬ ঘণ্টার ভেতরের টার্ন সব; পুরোনোটা শুধু প্রাসঙ্গিক হলে।
    const tokens = new Set(contentTokens(currentText));
    return list.filter((t) => {
        const ts = Number(t?.ts || 0);
        if (ts > 0 && (now - ts) <= STALE_TURN_MS) return true;
        if (!tokens.size) return false;
        const turnTokens = new Set(contentTokens(t?.text || ''));
        for (const tok of tokens) if (turnTokens.has(tok)) return true;
        return false;
    });
}

// --- টেস্ট হুক ---
function _resetForTests() {
    repeatMap.clear();
    closerMap.clear();
    muteMap.clear();
    mutesLoaded = false;
}

function _setMuteFilePath(p) {
    muteFilePath = p;
    mutesLoaded = false;
    muteMap.clear();
}

module.exports = {
    REPEAT_WINDOW_MS,
    REPEAT_MAX_ALLOWED,
    CLOSER_WINDOW_MS,
    SPAM_MUTE_MS,
    GREETING_RECENT_MS,
    STALE_TURN_MS,
    RATE_LIMIT_MESSAGE,
    normalizeChatText,
    matchCloser,
    isCloserText,
    isShortGreeting,
    isShortGreetingOrCloser,
    isMuted,
    getMuteRemainingMs,
    muteChat,
    unmuteChat,
    recordRepeat,
    recordCloser,
    checkInbound,
    contentTokens,
    gatePromptHistory,
    _resetForTests,
    _setMuteFilePath
};
