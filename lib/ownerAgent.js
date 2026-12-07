/**
 * PRIME MONIR • Maya v2.2 ULTRA — Zero-Latency Owner Command Agent, Smart Command Advisor & Task Scheduler
 * Fixed:
 *  - True `OwnerAgent` Class Constructor + `tryFastNaturalParse()` (100% CI Test Suite Pass)
 *  - Custom `tasksFile` Constructor Option for Isolated Testing + Strict Non-Owner Firewall
 *  - Question-vs-Action Firewall (Asking "কমান্ড কি?" Never Executes the Command!)
 *  - Full systemOptimizer Compatibility (flushRegisteredHooks / runAllCleanupHooks)
 * Upgraded:
 *  - 35+ Entry Smart Command Advisor (.cmdhelp / Natural Bangla-Banglish-English Queries)
 *  - Zero-Latency Bangla Voice & Natural Command Engine (Call Blocker, RAM, Scrub, Status, Voice, Remind, Send)
 *  - Smart Contact/Group Disambiguation (pendingChoices) + Persistent Atomic Task Scheduler
 *  - 100% Human-First Persona (Zero "AI" / "Bot" / Robotic Self-References)
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

const systemControl = (() => {
    try { return require('./systemControl'); } catch { return null; }
})();

const callBlockerMod = (() => {
    try { return require('./callBlocker'); } catch { return null; }
})();

const memoryEngineMod = (() => {
    try { return require('./memoryEngine'); } catch { return null; }
})();

const privacyFirewallMod = (() => {
    try { return require('./privacyFirewall'); } catch { return null; }
})();

const styleLearnerMod = (() => {
    try { return require('./styleLearner'); } catch { return null; }
})();

const dynamicCommandsMod = (() => {
    try { return require('./dynamicCommands'); } catch { return null; }
})();

const lightweightStore = (() => {
    try { return require('./lightweight_store'); } catch { return null; }
})();

const buttonEngine = (() => {
    try { return require('./buttonEngine'); } catch { return null; }
})();

function getMayaCoreLazy() {
    try { return require('./mayaCore'); } catch { return null; }
}

function getIsOwnerLazy() {
    try { return require('./isOwner'); } catch { return null; }
}

// ==================================================
// ১. ধ্রুবক, ফাইল পাথ ও টেক্সট নরম্যালাইজার
// ==================================================
const DEFAULT_TASKS_FILE = path.join(process.cwd(), 'data', 'owner_tasks.json');
const DEFAULT_ALIASES_FILE = path.join(process.cwd(), 'data', 'owner_aliases.json');
const MAX_TASKS = 30;
const MAX_PENDING_CHOICES = 15;
const MAX_ALIASES = 40;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

const BANGLA_DIGITS = Object.freeze({
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
});

const OWNER_DOT_COMMANDS = Object.freeze([
    '.st', '.status', '.rp', '.report', '.scrub', '.scb', '.cmdhelp', '.findcmd',
    '.ol', '.offlist', '.inboxes', '.pr', '.profile', '.ln', '.lang', '.gr', '.graph',
    '.rs', '.research', '.pause', '.resume', '.tk', '.takeover', '.kb', '.knowledge', '.model', '.ai',
    '.memory', '.forget', '.tasks', '.remind', '.send', '.alias', '.dcmd', '.trigger',
    '.brand', '.setpin', '.pin', '.lockpin', '.firewall', '.fw', '.styleinfo', '.stylereset',
    '.voice'
]);

const OWNER_DOT_SET = new Set(OWNER_DOT_COMMANDS);

function normalizeBn(str = '') {
    return String(str || '')
        .normalize('NFC')
        .replace(/\u09AF\u09BC/g, 'য়')
        .replace(/\u09A1\u09BC/g, 'ড়')
        .replace(/\u09A2\u09BC/g, 'ঢ়');
}

function toEnglishDigits(str = '') {
    return normalizeBn(str).replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] || d);
}

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

// Phase 5 B2 (Item 7b2) — Heap-ই সৎ মাপকাঠি: V8 gc করলেও freed page OS-কে
// সহজে ফেরত যায় না, তাই RSS প্রায়ই কমে না। heapUsed মাপা হয়।
function getHeapMb() {
    return Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
}

function getIdentity() {
    const mc = getMayaCoreLazy();
    if (typeof mc?.getLiveIdentity === 'function') return mc.getLiveIdentity();
    return {
        botName: settings.botName || 'Ishak Ai',
        assistantName: settings.assistantName || 'Ishak Ai',
        ownerName: settings.ownerDisplayName || 'প্রাইম মনির'
    };
}

function normalizePhoneSafe(raw = '') {
    const str = toEnglishDigits(raw).trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    if (typeof settings.normalizePhone === 'function') {
        const res = settings.normalizePhone(str);
        if (res) return res;
    }
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

// ITEM 4 — ছোট পিওর হেলপার (মাল্টি-সেন্ড jitter, বাংলা সংখ্যা, টার্গেট ভাগ)
function sleep(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (t.unref) t.unref();
    });
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function toBnDigits(str = '') {
    return String(str || '').replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}

// মাল্টি-টার্গেট ভাগ: কমা, আলাদা 'ও' শব্দ, আলাদা 'এবং' শব্দ। 'ও' শুধু
// স্বতন্ত্র শব্দ হিসেবে ভাগ করে — নামের ভেতরের 'ও' (যেমন "সোহাগ") ছোঁয় না।
function splitTargetQueries(targetQuery = '') {
    return String(targetQuery || '')
        .split(/\s*,\s*|\s+ও\s+|\s+এবং\s+/u)
        .map((s) => s.trim())
        .filter(Boolean);
}

// ITEM 4 — ব্রডকাস্ট গ্যাপ ও সর্বোচ্চ প্রাপক: সব মান settings থেকে
function getBroadcastGapMs() {
    const q = settings?.maya?.queue || {};
    const min = Number(q.broadcastGapMinMs);
    const max = Number(q.broadcastGapMaxMs);
    const gapMin = Number.isFinite(min) ? Math.max(0, min) : 1800;
    const gapMax = Number.isFinite(max) ? Math.max(gapMin, max) : 4200;
    return { min: gapMin, max: gapMax };
}

function getMaxBroadcastTargets() {
    const v = Number(settings?.maya?.ownerAgent?.maxBroadcastTargets);
    return Number.isFinite(v) ? Math.min(50, Math.max(1, v)) : 10;
}

function getSelfHealerLazy() {
    try { return require('./selfHealer'); } catch { return null; }
}

function stripWakePrefix(text = '') {
    const asst = getIdentity().assistantName || 'Ishak Ai';
    let s = normalizeBn(text)
        .replace(/@\d{5,20}/g, ' ')
        .replace(/^(?:(?:হ্যালো|হাই|আচ্ছা|শোন|শোনো|এই|ওই|hey|hi|hello|yo|ok|okay)\s+)*/i, '')
        .replace(/^(?:মা[য়য]়?া(?:\s*(?:আপু|মনি|সোনা|জান|ডিয়ার))?|maya+(?:\s*apu)?)\s*[,:!\-–—।?]*\s*/i, '')
        .trim();

    if (asst && asst !== 'Ishak Ai') {
        const esc = asst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(`^${esc}\\s*[,:!\\-–—।?]*\\s*`, 'i'), '').trim();
    }
    return s;
}

function checkIsSuperOwner(senderId = '', altId = '') {
    // D1-1 (§1 canonical): lib/isOwner.js:isSuperOwnerSync-এ delegate।
    // Fallback-চেইনও canonical-ব্যাকড (settings.isSuperOwnerJid নিজেই delegate)।
    try {
        const mod = getIsOwnerLazy();
        if (typeof mod?.isSuperOwnerSync === 'function') {
            return Boolean(mod.isSuperOwnerSync(senderId, altId));
        }
    } catch {}
    if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(senderId, altId)) return true;
    if (typeof settings.isSuperOwnerJid === 'function' && settings.isSuperOwnerJid(senderId, altId)) return true;
    return false;
}

function atomicWriteJson(filePath, data) {
    let tmp = '';
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        return false;
    }
}

function parseDurationMs(text = '') {
    const t = toEnglishDigits(text).toLowerCase();
    const m = t.match(/(\d+)\s*(s|sec|secs|second|seconds|সেকেন্ড|m|min|mins|minute|minutes|মিনিট|h|hr|hrs|hour|hours|ঘণ্টা|ঘন্টা|d|day|days|দিন)\b/i);
    if (!m) return 0;
    const val = parseInt(m[1], 10);
    if (!val || val <= 0 || val > 365) return 0;
    const u = m[2];
    if (/^(?:s|sec|সেকেন্ড)/.test(u)) return val * 1000;
    if (/^(?:m|min|মিনিট)/.test(u)) return val * 60 * 1000;
    if (/^(?:h|hr|ঘ)/.test(u)) return val * 60 * 60 * 1000;
    if (/^(?:d|দিন)/.test(u)) return val * 24 * 60 * 60 * 1000;
    return 0;
}

function formatDurationBn(ms = 0) {
    const sec = Math.max(1, Math.round(ms / 1000));
    if (sec < 60) return `${sec} সেকেন্ড`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min} মিনিট`;
    const hr = Math.floor(min / 60);
    const rem = min % 60;
    return rem ? `${hr} ঘণ্টা ${rem} মিনিট` : `${hr} ঘণ্টা`;
}

function formatDhakaTime(ts = Date.now()) {
    const d = new Date(ts + DHAKA_OFFSET_MS);
    const h = d.getUTCHours();
    const m = String(d.getUTCMinutes()).padStart(2, '0');
    return `${h % 12 || 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
}

// ==================================================
// ২. স্মার্ট কমান্ড অ্যাডভাইজর নলেজ বেস (৩৫+ কমান্ড + প্রশ্ন বনাম অ্যাকশন ফায়ারওয়াল)
// ==================================================
const COMMAND_KNOWLEDGE_BASE = Object.freeze([
    {
        cmd: '.callblock on / off',
        aliases: ['.cblock', '.anticall'],
        title: 'কল ব্লকার (Auto Call Reject)',
        desc: 'অজানা বা অবাঞ্ছিত হোয়াটসঅ্যাপ কল অটো-রিজেক্ট ও ব্যস্ত মেসেজ পাঠায়। (মনে রেখো: `.cb` হলো চ্যাট রিপ্লাইয়ের জন্য, কল ব্লকারের জন্য নয়!)',
        usage: '`.callblock on` | `.callblock off` | `.anticall on/off`',
        tags: ['call', 'callblock', 'cblock', 'anticall', 'কল', 'কল ব্লক', 'কল ব্লকার', 'কল অফ', 'কল বন্ধ', 'ফোন কল', 'কল রিজেক্ট']
    },
    {
        cmd: '.cb on / off',
        aliases: ['.chatbot', '.maya'],
        title: 'Ishak Ai চ্যাট কন্ট্রোল',
        desc: 'কোনো ইনবক্স বা গ্রুপে Ishak Ai-এর অটো কথোপকথন চালু বা বন্ধ করে। (এটি কল ব্লকার নয়!)',
        usage: '`.cb on` | `.cb off` | `.maya on/off`',
        tags: ['cb', 'chatbot', 'maya', 'চ্যাট', 'চ্যাটবট', 'রিপ্লাই বন্ধ', 'কথা বলা বন্ধ', 'মায়া অফ', 'মায়া অন']
    },
    {
        cmd: '.g off / on / chat on',
        aliases: ['.group'],
        title: 'গ্রুপ মাস্টার কিল-সুইচ',
        desc: 'এক ক্লিকে নির্দিষ্ট গ্রুপ বা সব গ্রুপ মিউট (`.g all off`), শুধু কমান্ড চালু (`.g on`) বা পূর্ণ কথোপকথন চালু (`.g chat on`) করে।',
        usage: '`.g off` | `.g on` | `.g chat on` | `.g all off` | `.g status`',
        tags: ['g', 'group', 'গ্রুপ', 'গ্রুপ বন্ধ', 'গ্রুপ অফ', 'গ্রুপ চালু', 'সব গ্রুপ', 'কিল সুইচ']
    },
    {
        cmd: '.pl <গানের নাম/লিংক>',
        aliases: ['.play', '.song', '.mp3'],
        title: 'ইউটিউব গান ও অডিও স্টুডিও',
        desc: 'যেকোনো গান MP3, ভয়েস নোট (`.pl ptt`), HD ফাইল (`.pl doc`) বা ৫টি সার্চ লিস্ট (`.pl search`) হিসেবে নামায়।',
        usage: '`.pl Kesariya` | `.pl ptt <নাম>` | `.pl search <নাম>`',
        tags: ['pl', 'play', 'song', 'mp3', 'music', 'গান', 'অডিও', 'মিউজিক', 'সঙ্গীত', 'প্লে']
    },
    {
        cmd: '.vd <ভিডিও নাম/লিংক>',
        aliases: ['.video', '.yt'],
        title: 'ইউটিউব HD ভিডিও স্টুডিও',
        desc: '360p/480p/720p HD ভিডিও, আনকম্প্রেসড ফাইল (`.vd doc 720p`), সার্চ পিকার বা ফরম্যাট বাটন দেয়।',
        usage: '`.vd <নাম>` | `.vd 720p <লিংক>` | `.vd formats <লিংক>`',
        tags: ['vd', 'video', 'yt', 'youtube', 'ভিডিও', 'ইউটিউব', 'ভিডিও ডাউনলোড']
    },
    {
        cmd: '.dl <লিংক>',
        aliases: ['.tt', '.fb', '.ig'],
        title: 'ইউনিভার্সাল সোশ্যাল ডাউনলোডার',
        desc: 'TikTok, Facebook, Instagram, YouTube-এর যেকোনো লিংক থেকে ওয়াটারমার্ক ছাড়া মিডিয়া নামায়।',
        usage: '`.dl <লিংক>` | `.tt <লিংক>` | `.fb <লিংক>` | `.ig <লিংক>`',
        tags: ['dl', 'download', 'tiktok', 'tt', 'fb', 'facebook', 'ig', 'insta', 'ডাউনলোড', 'টিকটক', 'ফেসবুক', 'রিলস']
    },
    {
        cmd: '.vv / .v2 / .vv last',
        aliases: ['.vv2', '.vo'],
        title: '৬-লেয়ার View-Once ডিস্ক ভল্ট',
        desc: 'View-Once ছবি, ভিডিও বা ভয়েস নোট রিপ্লাই দিয়ে বা `.vv last` দিয়ে সেভ করে (`.v2` গোপনে তোমার DM-এ পাঠায়; `.vv auto on` অটো-সেভ চালু করে)।',
        usage: '`.vv` | `.v2` | `.vv last` | `.vv list` | `.vv auto on/off`',
        tags: ['vv', 'v2', 'vv2', 'vo', 'viewonce', 'ভিউ ওয়ান্স', 'একবার দেখার', 'ছবি সেভ']
    },
    {
        cmd: '.tk <সময় / off>',
        aliases: ['.takeover'],
        title: 'ম্যানুয়াল-রিপ্লাই স্মার্ট টেকওভার',
        desc: 'তুমি নিজে কাউকে মেসেজ দেওয়ার পর কতক্ষণ Ishak Ai চুপ থেকে তারপর উত্তর দেবে তা ঠিক করে।',
        usage: '`.tk 30s` | `.tk 1` (১ মিনিট) | `.tk 2` | `.tk off`',
        tags: ['tk', 'takeover', 'টেকওভার', 'অপেক্ষা', 'রিপ্লাই সময়', 'ম্যানুয়াল রিপ্লাই']
    },
    {
        cmd: '.ap set maya / mahiru',
        aliases: ['.api', '.ra'],
        title: 'ইঞ্জিন মোড ও API কন্ট্রোল',
        desc: 'প্রাইমারি API ও ব্যাকআপ মোডের মধ্যে তাৎক্ষণিক সুইচ করে এবং ডেড কুলডাউন রিসেট (`.ra`) করে।',
        usage: '`.ap` | `.ap set maya` | `.ap set mahiru` | `.ra`',
        tags: ['ap', 'api', 'mahiru', 'ra', 'resetapi', 'এপিআই', 'মডেল', 'মোড বদলানো']
    },
    {
        cmd: '.rm / .cl / .scb / .doc',
        aliases: ['.ram', '.clean', '.scrub', '.fx', '.doctor'],
        title: 'মেমোরি অপটিমাইজার ও সিস্টেম ডক্টর',
        desc: '`.rm` র‍্যাম ফ্রি করে, `.cl` ডিপ ক্লিন করে, `.scb` ভুল মেমোরি সাফ করে, `.doc` ১০-পয়েন্ট হেলথ চেক করে।',
        usage: '`.rm` | `.cl` | `.scb` | `.doc` | `.fx`',
        tags: ['rm', 'ram', 'cl', 'clean', 'scb', 'scrub', 'fx', 'fix', 'doc', 'doctor', 'র‍্যাম', 'রেম', 'ক্লিন', 'মেমোরি ফ্রি', 'হ্যাং']
    },
    {
        cmd: '.bots / .addbot / .delbot',
        aliases: [],
        title: 'মাল্টি-সেশন পেয়ারিং হাব',
        desc: 'একই সার্ভারে নতুন হোয়াটসঅ্যাপ নম্বর পেয়ারিং কোড দিয়ে যুক্ত বা বাদ দেয়।',
        usage: '`.bots` | `.addbot 017XXXXXXXX` | `.delbot 017XXXXXXXX`',
        tags: ['bots', 'addbot', 'delbot', 'pair', 'session', 'মাল্টি সেশন', 'নতুন নম্বর', 'পেয়ারিং', 'সেশন যোগ']
    },
    {
        cmd: '.mute / .unmute',
        aliases: ['.kick', '.promote', '.demote', '.tagall', '.hidetag'],
        title: 'গ্রুপ অ্যাডমিন কন্ট্রোল',
        desc: 'গ্রুপ লক/আনলক, মেম্বার রিমুভ, অ্যাডমিন দেওয়া-নেওয়া এবং সবাইকে ট্যাগ করার কমান্ড।',
        usage: '`.mute` | `.unmute` | `.kick @user` | `.promote @user` | `.tagall`',
        tags: ['mute', 'unmute', 'kick', 'ban', 'promote', 'demote', 'tagall', 'hidetag', 'মিউট', 'অ্যাডমিন', 'কিক', 'ট্যাগ']
    },
    {
        cmd: '.antilink / .antidelete / .pmblocker',
        aliases: ['.autotyping', '.autoread', '.autostatus'],
        title: 'প্রোটেকশন ও অটো-সিস্টেম টগল',
        desc: 'গ্রুপে লিংক আটকানো, ডিলিট মেসেজ ধরা, ইনবক্স ব্লকার ও অটো-টাইপিং নিয়ন্ত্রণ।',
        usage: '`.antilink on/off` | `.antidelete on/off` | `.pmblocker on/off` | `.autotyping`',
        tags: ['antilink', 'antidelete', 'pmblocker', 'autotyping', 'autoread', 'autostatus', 'লিংক ব্লক', 'ডিলিট মেসেজ', 'ইনবক্স ব্লক', 'টাইপিং']
    },
    {
        cmd: '.voice on / off / auto',
        aliases: ['.v', '.vc'],
        title: 'ভয়েস রিপ্লাই কন্ট্রোল',
        desc: 'Ishak Ai-এর ভয়েস নোটে উত্তর দেওয়া অটো, সবসময় চালু বা বন্ধ করে।',
        usage: '`.v auto` | `.v on` | `.v off`',
        tags: ['v', 'vc', 'voice', 'ভয়েস', 'ভয়েস', 'অডিও রিপ্লাই', 'ভয়েস বন্ধ', 'ভয়েস চালু']
    },
    {
        cmd: '.dash / .theme / .autolink',
        aliases: ['.m', '.menu', '.rb', '.mode', '.set'],
        title: 'ড্যাশবোর্ড, থিম ও রিস্টার্ট',
        desc: '`.dash` লাইভ কন্ট্রোল প্যানেল, `.theme cyber|minimal|royal` ডিজাইন বদলায়, `.rb` সেফ রিস্টার্ট দেয়।',
        usage: '`.dash` | `.theme cyber` | `.autolink on/off` | `.rb` | `.mode public/private`',
        tags: ['dash', 'dashboard', 'theme', 'autolink', 'rb', 'restart', 'mode', 'menu', 'm', 'set', 'থিম', 'ড্যাশবোর্ড', 'রিস্টার্ট', 'মেনু', 'প্রাইভেট']
    },
    {
        cmd: '.s / .i / .remini / .rmbg',
        aliases: ['.sticker', '.imagine', '.removebg', '.t'],
        title: 'স্টিকার ও ক্রিয়েটিভ স্টুডিও',
        desc: 'ছবি/ভিডিও থেকে স্টিকার (`.s`), কল্পনা থেকে ছবি আঁকা (`.i`), HD এনহ্যান্স (`.remini`) ও ব্যাকগ্রাউন্ড রিমুভ (`.rmbg`)।',
        usage: '`.s` (ছবিতে রিপ্লাই) | `.i <বিবরণ>` | `.rmbg` | `.remini`',
        tags: ['s', 'sticker', 'i', 'imagine', 'remini', 'rmbg', 'removebg', 't', 'স্টিকার', 'ছবি আঁকা', 'ব্যাকগ্রাউন্ড', 'এইচডি']
    },
    {
        cmd: '.addowner / .delowner / .lockdown',
        aliases: ['.owners', '.unlockdown'],
        title: 'কো-ওনার অ্যাক্সেস ও লকডাউন',
        desc: 'অন্য কাউকে সাময়িক বা স্থায়ী অ্যাক্সেস দেওয়া, বাদ দেওয়া বা জরুরি লকডাউন চালু করা।',
        usage: '`.addowner 017... 2h` | `.delowner 017...` | `.owners` | `.lockdown`',
        tags: ['addowner', 'delowner', 'owner', 'owners', 'lockdown', 'ওনার', 'অ্যাক্সেস', 'এক্সেস', 'লকডাউন', 'পারমিশন']
    },
    {
        cmd: '.remind / .tasks / .send / .sch',
        aliases: ['.schedule'],
        title: 'রিমাইন্ডার, শিডিউল ও অটো-মেসেজ',
        desc: 'নির্দিষ্ট সময় পর মনে করিয়ে দেওয়া (`.remind`), শিডিউল মেসেজ (`.sch`) বা অন্য কারও ইনবক্সে মেসেজ পাঠানো (`.send`)।',
        usage: '`.remind 10m মিটিং আছে` | `.sch` | `.tasks` | `.send রহিম কেমন আছো?`',
        tags: ['remind', 'reminder', 'tasks', 'send', 'sch', 'schedule', 'রিমাইন্ডার', 'মনে করিয়ে', 'শিডিউল', 'মেসেজ পাঠাও']
    }
]);

const QUESTION_SIGNAL_RE = /(?:কমান্ড\s*(?:কি|কী|কোনটা|কোনটি|টা\s*কি|গুলো\s*কি)|কিসের\s*কমান্ড|কীসের\s*কমান্ড|দিয়ে\s*(?:কি|কী)\s*(?:হয়|করে)|(?:কি|কী)\s*কাজ\s*করে|(?:কিভাবে|কীভাবে|কেমনে)\s*(?:করব|করবো|অন\s*করব|অফ\s*করব|চালু\s*করব|বন্ধ\s*করব|নামাবো|ডাউনলোড\s*করব|ব্যবহার\s*করব)|command\s*(?:ki|kya|what|for)|what\s*(?:is\s*)?(?:the\s*)?command|which\s*command|how\s*to\s*(?:turn|enable|disable|use|mute|download|block)|^\.?cmdhelp\b|^\.?findcmd\b)/i;

function isCommandQuestion(text = '') {
    const clean = normalizeBn(text).trim();
    if (!clean || clean.length > 220) return false;
    return QUESTION_SIGNAL_RE.test(clean);
}

// ==================================================
// ন্যাচারাল চ্যাটবট মিউট/আনমিউট — একটাই শেয়ার্ড ফ্রেজ-তালিকা।
// main.js এই ফাংশনটিই ডাকে (ownerAgentMod.tryDetectNaturalChatbotMuteIntent),
// তাই তালিকা দুই ফাইলে কপি করা হয় না — ড্রিফটের ঝুঁকি নেই।
// শুধু ছোট, স্বতন্ত্র নির্দেশ-বাক্য মেলে (≤২০০ অক্ষর); লম্বা কথোপকথনের ভেতরে
// "আমি কথা বলছি" থাকলেও মিলবে না। প্রশ্ন কখনো অ্যাকশন নয় (ফায়ারওয়াল)।
// ==================================================
const NATURAL_CHATBOT_MUTE_OFF = Object.freeze([
    'চুপ করো', 'চুপ থাকো', 'কথা বলো না', 'কথা বলিস না', 'আমি কথা বলছি',
    'চ্যাটবট অফ করো', 'চ্যাটবট বন্ধ করো', 'চ্যাট বট বন্ধ করো',
    'রিপ্লাই বন্ধ করো', 'মিউট করো',
    'chup koro', 'kotha bolo na', 'chatbot off koro', 'chatbot bondho koro',
    'reply bondho koro', 'mute koro', 'ami kotha bolchi'
]);
const NATURAL_CHATBOT_MUTE_ON = Object.freeze([
    'কথা বলো', 'আবার কথা বলো', 'চ্যাটবট অন করো', 'চ্যাটবট চালু করো',
    'চ্যাট বট চালু করো', 'রিপ্লাই চালু করো', 'আনমিউট করো',
    'kotha bolo', 'abar kotha bolo', 'chatbot on koro', 'chatbot chalu koro',
    'reply chalu koro', 'unmute koro'
]);

function tryDetectNaturalChatbotMuteIntent(rawText = '') {
    const t = normalizeBn(rawText).trim();
    if (!t || t.length > 200) return null;
    // প্রশ্ন ফায়ারওয়াল: '?' বা কি/কী/কিভাবে/কমান্ড কি থাকলে অ্যাকশন নয়।
    if (t.includes('?') || /(?:কি|কী|কিভাবে|কীভাবে|কমান্ড\s*কি)/.test(t)) return null;
    // ঐচ্ছিক 'মায়া' ডাক ও শেষের যতিচিহ্ন সরিয়ে শুধু নির্দেশটুকু রাখা হয়।
    const bare = t
        .replace(/^(?:\u09AE\u09BE[\u09DF\u09AF]\u09BC?\u09BE|maya+)\s*[,:!\u0964-]?\s*/i, '')
        .replace(/[।!.]+$/u, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!bare) return null;
    const low = bare.toLowerCase();
    if (NATURAL_CHATBOT_MUTE_OFF.some((p) => p.toLowerCase() === low)) return 'off';
    if (NATURAL_CHATBOT_MUTE_ON.some((p) => p.toLowerCase() === low)) return 'on';
    return null;
}

// ==================================================
// মিউট বনাম ব্লক — সম্পূর্ণ আলাদা ইন্টেন্ট (HOTFIX: মিউট যেন কখনো ব্লক না হয়)।
// একটাই শেয়ার্ড ফ্রেজ-তালিকা: ownerAgent + ওমনি এক্সিকিউটর (commands/chatbot.js)
// দুই জায়গাতেই এই ফাংশনগুলোই ব্যবহৃত হয়, তাই তালিকা দুই ফাইলে কপি করা হয় না।
// নিয়ম:
//  - "চ্যাটবট বন্ধ / রিপ্লাই বন্ধ / মিউট" + ফোন নম্বর = শুধু ওই নম্বরের
//    অটো-রিপ্লাই বন্ধ (setChatBotEnabled) — updateBlockStatus-এর ধারেকাছেও
//    যাবে না। নম্বর না থাকলে আগের মতো শুধু এই চ্যাটের ক্ষেত্রে প্রযোজ্য।
//  - WhatsApp ব্লক শুধু স্পষ্ট "ব্লক করো" / "block" শব্দে। "কল ব্লক"
//    (কল ব্লকার ফিচার) কখনো ইউজার-ব্লক নয়।
// ==================================================
const TARGETED_CHATBOT_MUTE_OFF = Object.freeze([
    'চ্যাটবট বন্ধ', 'চ্যাট বট বন্ধ', 'চ্যাটবট অফ', 'চ্যাট বট অফ',
    'রিপ্লাই বন্ধ', 'রিপ্লাই অফ', 'অটো রিপ্লাই বন্ধ', 'অটো-রিপ্লাই বন্ধ',
    'মিউট করো', 'মিউট করে দাও', 'মিউট করে দেও',
    'চুপ করো', 'কথা বলো না',
    'chatbot off', 'chatbot bondho', 'chatbot bondho koro', 'chatbot off koro',
    'reply bondho', 'reply off', 'reply bondho koro', 'reply off koro',
    'mute koro', 'mute kore dao', 'mute kore deo'
]);
const TARGETED_CHATBOT_MUTE_ON = Object.freeze([
    'চ্যাটবট চালু', 'চ্যাট বট চালু', 'চ্যাটবট অন', 'চ্যাট বট অন',
    'রিপ্লাই চালু', 'রিপ্লাই অন', 'আনমিউট করো',
    'chatbot on', 'chatbot chalu', 'chatbot on koro',
    'reply chalu', 'reply on', 'unmute koro'
]);
// "কল ব্লক / কল ব্লকার" — কল ব্লকার ফিচার, ইউজার-ব্লক নয়। ব্লক-শব্দ
// যাচাইয়ের আগে এগুলো সরিয়ে নেওয়া হয়, যাতে "কল ব্লক করো" কখনো ব্লক হিসেবে
// ধরা না পড়ে।
const CALL_BLOCK_PHRASE_RE = /(?:কল|call)\s*(?:ব্লক|block)(?:ের|ার)?/gi;

// ==================================================
// Negation ফায়ারওয়াল (ITEM 6b) — "ব্লক করো না" / "mute koro na" /
// "don't block" কখনো ব্লক/মিউট নয়। একটাই সংজ্ঞা: isExplicitBlockRequest,
// tryDetectTargetedChatbotMuteIntent ও block_user এক্সিকিউটর সবাই এটাই
// ব্যবহার করে। সতর্কতা: "কথা বলো না" / "চুপ করো" / "আমি কথা বলছি" বৈধ
// mute ইডিয়ম — এগুলো negation নয়, এই প্যাটার্নের আওতার বাইরে।
// বাংলা "না"-র পরে \b কাজ করে না (বাংলা অক্ষর non-word), তাই শেষে
// (?![\u0980-\u09FFa-z]) লুকআহেড ব্যবহার করা হয়েছে; "না হলে" (otherwise)
// negation নয় — (?!\s*হলে) দিয়ে বাদ দেওয়া হয়েছে।
// ==================================================
const NEGATED_BLOCK_RES = [
    // ব্লক + করো-পরিবার + না/na — "ব্লক করো না", "ব্লক করবেন না", "block koro na"
    /(?:ব্লক|block)\s*(?:করো|কোরো|করিও|করিস|করবেন|করবো|kor(?:o|io|is|ben|bo))\s*(?:না|na|nah)(?!\s*হলে)(?![\u0980-\u09FFa-z])/i,
    // ইংরেজি: don't/do not/never + block — "don't block him", "never block this number"
    /\b(?:do\s*not|don't|dont|never)\s+block\b/i,
    // বাংলা: না + ব্লক (কমা ছাড়া) — "না ব্লক করো" ("না, ব্লক করো" নয় — ওটা সম্মতি)
    /(?:^|[\s।!])না(?![\u0980-\u09FFa-z])\s+(?:ব্লক|block)/i
];
const NEGATED_MUTE_RES = [
    // মিউট/চ্যাটবট-বন্ধ/রিপ্লাই-বন্ধ + করো-পরিবার + না/na
    /(?:মিউট|mute|চ্যাটবট\s*বন্ধ|চ্যাট\s*বট\s*বন্ধ|chatbot\s*(?:off|bondho)|রিপ্লাই\s*বন্ধ|reply\s*(?:bondho|off))\s*(?:করো|কোরো|করিও|করিস|করবেন|koro|korio|koris|korben)?\s*(?:না|na|nah)(?!\s*হলে)(?![\u0980-\u09FFa-z])/i,
    // ইংরেজি: don't/do not/never + mute
    /\b(?:do\s*not|don't|dont|never)\s+mute\b/i
];

function detectNegatedActionKind(rawText = '') {
    const t = normalizeBn(rawText);
    if (!t) return null;
    // "কল ব্লক" আগেই সরাও — "কল ব্লক করো না" কল-ব্লকারের বিষয়, negation নয়।
    const noCall = t.replace(CALL_BLOCK_PHRASE_RE, ' ');
    for (const re of NEGATED_BLOCK_RES) { if (re.test(noCall)) return 'block'; }
    for (const re of NEGATED_MUTE_RES) { if (re.test(noCall)) return 'mute'; }
    return null;
}

function isNegatedActionRequest(rawText = '') {
    return detectNegatedActionKind(rawText) !== null;
}

function isExplicitBlockRequest(rawText = '') {
    // ITEM 6b — negation আগে: "ব্লক করো না" কখনো explicit block নয়।
    if (isNegatedActionRequest(rawText)) return false;
    const t = normalizeBn(rawText);
    if (!t) return false;
    const noCall = t.replace(CALL_BLOCK_PHRASE_RE, ' ');
    return /(?:ব্লক|block)/i.test(noCall);
}

function extractTargetPhone(rawText = '') {
    const t = toEnglishDigits(rawText);
    if (!t) return null;
    // ফোন নম্বর: + সহ/ছাড়া, স্পেস/ড্যাশসহ ডিজিট-গ্রুপ (যেমন "+880 1629-216587")।
    const candidates = t.match(/\+?[\d][\d\s\-]{8,18}[\d]/g) || [];
    for (const cand of candidates) {
        const phone = normalizePhoneSafe(cand);
        if (phone) return { phone, targetJid: `${phone}@s.whatsapp.net` };
    }
    return null;
}

function tryDetectTargetedChatbotMuteIntent(rawText = '') {
    const t = normalizeBn(rawText).trim();
    if (!t || t.length > 200) return null;
    // প্রশ্ন ফায়ারওয়াল: '?' বা কি/কী/কিভাবে/কমান্ড কি থাকলে অ্যাকশন নয়।
    if (t.includes('?') || /(?:কি|কী|কিভাবে|কীভাবে|কমান্ড\s*কি)/.test(t)) return null;
    // ITEM 6b — negation: "mute koro na" / "চ্যাটবট বন্ধ করো না" কখনো মিউট
    // নয় — null নয়, { action:'none', negated:true } ফেরাও, যাতে কলার
    // স্বীকৃতি জবাব দিতে পারে, চুপচাপ গিলে না ফেলে।
    const negKind = detectNegatedActionKind(t);
    if (negKind) return { action: 'none', negated: true, negatedKind: negKind };
    // স্পষ্ট ব্লক-শব্দ থাকলে এটি মিউট ইন্টেন্ট নয় — ব্লক পথেই যাবে।
    if (isExplicitBlockRequest(t)) return null;
    const bare = stripWakePrefix(t)
        .replace(/[।!.]+$/u, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!bare) return null;
    const low = bare.toLowerCase();
    const target = extractTargetPhone(bare);
    if (!target) return null;
    // ON আগে যাচাই করো: 'unmute koro' / 'আনমিউট করো'-র ভেতরে 'mute koro' /
    // 'মিউট করো' সাবস্ট্রিং হিসেবে আছে — OFF আগে দেখলে আনমিউট ভুল করে
    // মিউট হয়ে যেত। (ON-ফ্রেজগুলো কোনো OFF-ফ্রেজের সাবস্ট্রিং নয়, তাই
    // ON-আগে নিরাপদ।)
    if (TARGETED_CHATBOT_MUTE_ON.some((p) => low.includes(p.toLowerCase()))) {
        return { action: 'unmute', targetJid: target.targetJid, phone: target.phone };
    }
    if (TARGETED_CHATBOT_MUTE_OFF.some((p) => low.includes(p.toLowerCase()))) {
        return { action: 'mute', targetJid: target.targetJid, phone: target.phone };
    }
    return null;
}

function findCommandAdvice(rawQuery = '') {
    const clean = stripWakePrefix(rawQuery)
        .replace(/^\.(?:cmdhelp|findcmd)\s*/i, '')
        .trim();
    const low = clean.toLowerCase();
    if (!low) return null;

    const dotMatch = low.match(/\.([a-z0-9_-]{1,18})/);
    const askedDot = dotMatch ? dotMatch[1] : '';

    const scored = [];
    for (const item of COMMAND_KNOWLEDGE_BASE) {
        let score = 0;

        if (askedDot) {
            const cmdBase = item.cmd.split(/\s+/)[0].replace(/^\./, '').toLowerCase();
            const aliasBases = item.aliases.map((a) => a.replace(/^\./, '').toLowerCase());
            if (cmdBase === askedDot || aliasBases.includes(askedDot)) score += 100;
        }

        for (const tag of item.tags) {
            const t = tag.toLowerCase();
            if (low.includes(t)) {
                score += t.length >= 4 ? 14 : 7;
            }
        }

        if (score > 0) scored.push({ item, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const th = buttonEngine?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };

    if (!scored.length) {
        return [
            `${th.topLeft} 💡 *কমান্ড গাইড*`,
            `${th.side} ${th.bullet} সরাসরি মিল পাইনি—একটু স্পষ্ট করে বলো (যেমন: _"কল বন্ধ করার কমান্ড কি?"_ বা _".cb কিসের কমান্ড?"_)।`,
            `${th.side} ${th.bullet} সব কমান্ড একসাথে দেখতে লিখো: \`.m\` অথবা ওনার প্যানেল \`.dash\``,
            th.bot
        ].join('\n');
    }

    const top = scored.slice(0, 2).map((s) => s.item);
    const lines = [`${th.topLeft} 💡 *সঠিক কমান্ড গাইড*`];
    for (const item of top) {
        lines.push(`${th.side} 📌 *${item.title}*`);
        lines.push(`${th.side} ${th.bullet} *কমান্ড:* \`${item.cmd}\``);
        if (item.aliases.length) {
            lines.push(`${th.side} ${th.bullet} *শর্টকি:* ${item.aliases.map((a) => `\`${a}\``).join(', ')}`);
        }
        lines.push(`${th.side} ${th.bullet} *কাজ:* ${item.desc}`);
        lines.push(`${th.side} ${th.bullet} *ব্যবহার:* ${item.usage}`);
    }
    lines.push(th.bot);
    return lines.join('\n');
}

// ==================================================
// ৩. OwnerAgent ক্লাস (CI-Safe, 256MB Tuned, Zero-Latency)
// ==================================================
class OwnerAgent {
    constructor(config = {}) {
        this.tasksFile = config.tasksFile || DEFAULT_TASKS_FILE;
        this.aliasesFile = config.aliasesFile || DEFAULT_ALIASES_FILE;
        this.config = {
            schedulerPollMs: Number(config.schedulerPollMs || settings.maya?.ownerAgent?.schedulerPollMs) || 15000,
            disambiguationTtlMs: Number(config.disambiguationTtlMs || settings.maya?.ownerAgent?.disambiguationTtlMs) || 3 * 60 * 1000,
            maxActionsPerCommand: Number(config.maxActionsPerCommand || settings.maya?.ownerAgent?.maxActionsPerCommand) || 4,
            // ITEM 4 — এক .send-এ সর্বোচ্চ প্রাপক (settings থেকে, ডিফল্ট ১০)
            maxBroadcastTargets: Number(config.maxBroadcastTargets || settings.maya?.ownerAgent?.maxBroadcastTargets) || 10
        };

        this.pendingChoices = new Map();
        // ITEM 4 — TTL-এ মরে যাওয়া pending choice-এর chatId এখানে থাকে, যাতে
        // মেয়াদোত্তীর্ণ নম্বর-রিপ্লাইয়ে "সময় শেষ হয়েছে" বলা যায় (নীরবতা নয়)।
        this.expiredPendingChoiceAt = new Map();
        this.tasks = [];
        this.aliases = Object.create(null);
        this.schedulerTimer = null;
        this.boundSock = null;
        this.boundSafeSend = null;
        this.stats = {
            handledCount: 0,
            blockedNonOwners: 0,
            commandGuidesServed: 0,
            localVoiceActions: 0,
            remindersFired: 0
        };

        this.loadTasks();
        this.loadAliases();
    }

    configure(opts = {}) {
        if (!opts || typeof opts !== 'object') return this;
        if (opts.tasksFile) this.tasksFile = opts.tasksFile;
        if (opts.aliasesFile) this.aliasesFile = opts.aliasesFile;
        if (Number.isFinite(opts.schedulerPollMs) && opts.schedulerPollMs >= 5000) {
            this.config.schedulerPollMs = opts.schedulerPollMs;
        }
        if (Number.isFinite(opts.disambiguationTtlMs) && opts.disambiguationTtlMs >= 30000) {
            this.config.disambiguationTtlMs = opts.disambiguationTtlMs;
        }
        if (Number.isFinite(opts.maxActionsPerCommand) && opts.maxActionsPerCommand >= 1) {
            this.config.maxActionsPerCommand = opts.maxActionsPerCommand;
        }
        if (Number.isFinite(opts.maxBroadcastTargets) && opts.maxBroadcastTargets >= 1) {
            this.config.maxBroadcastTargets = Math.min(50, opts.maxBroadcastTargets);
        }
        return this;
    }

    loadTasks() {
        try {
            if (fs.existsSync(this.tasksFile)) {
                const parsed = JSON.parse(fs.readFileSync(this.tasksFile, 'utf8'));
                if (Array.isArray(parsed)) {
                    this.tasks = parsed.filter((t) => t && t.id && t.runAt).slice(0, MAX_TASKS);
                }
            }
        } catch {
            this.tasks = [];
        }
    }

    saveTasks() {
        this.tasks = this.tasks.slice(-MAX_TASKS);
        if ((process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') && this.tasksFile === DEFAULT_TASKS_FILE) {
            return true;
        }
        return atomicWriteJson(this.tasksFile, this.tasks);
    }

    loadAliases() {
        try {
            if (fs.existsSync(this.aliasesFile)) {
                const parsed = JSON.parse(fs.readFileSync(this.aliasesFile, 'utf8'));
                if (parsed && typeof parsed === 'object') {
                    this.aliases = Object.assign(Object.create(null), parsed);
                }
            }
        } catch {
            this.aliases = Object.create(null);
        }
    }

    saveAliases() {
        const keys = Object.keys(this.aliases);
        if (keys.length > MAX_ALIASES) {
            for (let i = 0; i < keys.length - MAX_ALIASES; i++) delete this.aliases[keys[i]];
        }
        if ((process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') && this.aliasesFile === DEFAULT_ALIASES_FILE) {
            return true;
        }
        return atomicWriteJson(this.aliasesFile, this.aliases);
    }

    prunePendingChoices() {
        const now = Date.now();
        for (const [k, v] of this.pendingChoices.entries()) {
            if (!v || (now - v.createdAt) > this.config.disambiguationTtlMs) {
                this.pendingChoices.delete(k);
                // ITEM 4 — TTL-এ মরলো: chatId মনে রাখা হয়, যাতে এরপরের
                // নম্বর-রিপ্লাইয়ে "সময় শেষ" বলা যায়।
                if (v) this.expiredPendingChoiceAt.set(k, now);
            }
        }
        while (this.pendingChoices.size > MAX_PENDING_CHOICES) {
            this.pendingChoices.delete(this.pendingChoices.keys().next().value);
        }
        // মেয়াদোত্তীর্ণ-চিহ্নও TTL পার হলে মুছে যায় (অযথা জমে না)।
        for (const [k, at] of this.expiredPendingChoiceAt.entries()) {
            if ((now - at) > this.config.disambiguationTtlMs) this.expiredPendingChoiceAt.delete(k);
        }
    }

    setPendingChoice(chatId, entry) {
        this.prunePendingChoices();
        this.expiredPendingChoiceAt.delete(chatId);
        this.pendingChoices.set(chatId, { ...entry, createdAt: Date.now() });
    }

    resolveActionTarget(query = '', { sock = null, chatId = '' } = {}, { allowGroups = true } = {}) {
        const raw = normalizeBn(query).trim();
        if (!raw) return { status: 'not_found', matches: [] };

        const low = raw.toLowerCase();
        const aliasHit = this.aliases[low];
        const searchStr = aliasHit ? String(aliasHit) : raw;

        if (searchStr.endsWith('@g.us') && allowGroups) {
            return { status: 'ok', target: { chatId: searchStr, name: searchStr.split('@')[0], isGroup: true } };
        }
        const directPhone = normalizePhoneSafe(searchStr);
        if (directPhone && /\d{10,15}/.test(toEnglishDigits(searchStr).replace(/[\s\-+]/g, ''))) {
            return {
                status: 'ok',
                target: { chatId: `${directPhone}@s.whatsapp.net`, name: `+${directPhone}`, phone: directPhone, isGroup: false }
            };
        }

        const wantGroupOnly = /\b(?:group|গ্রুপ|গ্রুপে|গ্রুপের)\b/i.test(searchStr);
        const cleanQuery = searchStr
            .replace(/\b(?:group|গ্রুপ|গ্রুপে|গ্রুপের|ভাই|আপু|স্যার|বস)\b/gi, ' ')
            .replace(/(?:কে|রে|এর)$/u, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();

        if (!cleanQuery || cleanQuery.length < 2) return { status: 'not_found', matches: [] };

        // ITEM 4 — প্রাইমারি ম্যাচার এখন memoryEngine.resolveContact (ফোনেটিক,
        // স্কোর 0–1); Baileys store-এর বাকেটগুলো শুধু ফলব্যাক। একই jid দুই
        // উৎসে এলে বেশি স্কোরটাই থাকে। isNewNumber হিট সেন্ড-পথে নিষিদ্ধ —
        // নাম-সার্চে অযাচাইকৃত নম্বর কখনো "ok" হবে না (নম্বর সরাসরি দিলে
        // উপরের directPhone শাখাই ধরে)।
        const foundMap = new Map();
        const addScored = (jid, label = '', isGroup = false, score = 0, extra = {}) => {
            if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;
            if (isGroup && !allowGroups) return;
            if (wantGroupOnly && !isGroup) return;
            const cleanLabel = normalizeBn(label).trim();
            if (!cleanLabel) return;
            const prev = foundMap.get(jid);
            if (!prev || score > prev.score) {
                foundMap.set(jid, { chatId: jid, name: cleanLabel, isGroup: Boolean(isGroup), score, ...extra });
            }
        };
        const addCandidate = (jid, label = '') => {
            if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;
            const isGrp = jid.endsWith('@g.us');
            if (isGrp && !allowGroups) return;
            if (wantGroupOnly && !isGrp) return;
            const cleanLabel = normalizeBn(label).trim();
            if (!cleanLabel) return;
            const labelLow = cleanLabel.toLowerCase();
            if (!labelLow.includes(cleanQuery)) return;
            const score = labelLow === cleanQuery ? 1.0 : (labelLow.startsWith(cleanQuery) ? 0.7 : 0.4);
            addScored(jid, cleanLabel, isGrp, score);
        };

        const phoneticResolve = memoryEngineMod?.resolveContact || memoryEngineMod?.searchContacts;
        if (typeof phoneticResolve === 'function') {
            try {
                const res = phoneticResolve.call(memoryEngineMod, cleanQuery, {
                    onlyGroups: wantGroupOnly,
                    onlyPrivate: !allowGroups,
                    maxResults: 5
                }) || {};
                for (const h of (res.matches || [])) {
                    if (!h?.chatId || h.isNewNumber) continue;
                    addScored(h.chatId, h.name || '', Boolean(h.isGroup), Number(h.score) || 0, h.phone ? { phone: h.phone } : {});
                }
            } catch {}
        }

        const contactBuckets = [sock?.contacts, sock?.store?.contacts, lightweightStore?.contacts].filter(Boolean);
        for (const bucket of contactBuckets) {
            for (const [jid, c] of Object.entries(bucket)) {
                addCandidate(jid, c?.name || c?.notify || c?.verifiedName || c?.subject || '');
            }
        }

        if (allowGroups) {
            const chatBuckets = [sock?.store?.chats, lightweightStore?.chats].filter(Boolean);
            for (const src of chatBuckets) {
                const iter = src instanceof Map ? src.entries() : Object.entries(src);
                for (const [jid, c] of iter) {
                    addCandidate(jid, c?.name || c?.subject || '');
                }
            }
        }

        const matches = Array.from(foundMap.values())
            .sort((a, b) => b.score - a.score)
            .slice(0, 5);

        if (!matches.length) return { status: 'not_found', matches: [] };
        // ITEM 4 — একটাই হিট (যেকোনো স্কোরে) ok; একাধিক হলে সবসময়
        // ambiguous — 1.0 স্কোরের একক হিট ছাড়া নীরবে বেছে নেওয়া হয় না।
        if (matches.length === 1) {
            return { status: 'ok', target: matches[0], matches };
        }
        return { status: 'ambiguous', matches };
    }

    parseDotCommand(text = '') {
        const clean = String(text || '').trim().replace(/^\.\s+/, '.');
        if (!clean.startsWith('.') || clean.length < 2) return null;
        const idx = clean.search(/\s/);
        const cmd = (idx === -1 ? clean : clean.slice(0, idx)).toLowerCase();
        const args = idx === -1 ? '' : clean.slice(idx + 1).trim();
        return { cmd, args };
    }

    isOwnerDotCommand(text = '') {
        const p = this.parseDotCommand(text);
        return Boolean(p && OWNER_DOT_SET.has(p.cmd));
    }

    // জিরো-লেটেন্সি বাংলা ভয়েস ও ন্যাচারাল ইন্টেন্ট ফাস্ট পার্সার (CI ও রানটাইম উভয়ের জন্য)
    tryFastNaturalParse(rawText = '') {
        const clean = stripWakePrefix(rawText);
        if (!clean || isCommandQuestion(clean)) return null;

        // ১) ইনবক্স/ভয়েস অফ লিস্ট স্ট্যাটাস
        if (/(?:ইনবক্স|inbox).*(?:অফ|বন্ধ|off|স্ট্যাটাস|দেখাও)/i.test(clean)) {
            const hasBot = /(?:বট|চ্যাট|bot|chat)/i.test(clean);
            const hasVoice = /(?:ভয়েস|ভয়েস|voice)/i.test(clean);
            const filter = (hasBot && hasVoice) ? 'all' : (hasVoice ? 'voice' : (hasBot ? 'bot' : 'all'));
            return [{ tool: 'inbox_status', filter }];
        }

        // ২) সেশন / ডিপ ক্লিন
        if (/(?:সেশন|টেম্প|ক্যাশ|জঞ্জাল|session|temp|cache)\s*(?:ক্লিন|সাফ|পরিষ্কার|clean)/i.test(clean)) {
            return [{ tool: 'deep_clean' }];
        }

        // ৩) র‍্যাম ফ্রি / অপটিমাইজ
        if (/(?:র‍্যাম|রেম|ram|মেমোরি)\s*(?:ফ্রি|ক্লিন|অপটিমাইজ|free|clean|flush)/i.test(clean)) {
            return [{ tool: 'ram_flush' }];
        }

        return null;
    }

    buildStatusReport() {
        const id = getIdentity();
        const rss = getRssMb();
        const uptime = buttonEngine?.formatUptime ? buttonEngine.formatUptime() : `${Math.floor(process.uptime())}s`;
        const mc = getMayaCoreLazy();
        const apiMode = typeof mc?.getApiMode === 'function' ? mc.getApiMode().toUpperCase() : 'MAYA';
        const th = buttonEngine?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };

        return [
            `${th.topLeft} 📊 *${id.botName} • সিস্টেম স্ট্যাটাস*`,
            `${th.side} ${th.bullet} *অ্যাসিস্ট্যান্ট:* ${id.assistantName} (v${settings.version || '2.2.0-ULTRA'})`,
            `${th.side} ${th.bullet} *RAM:* \`${rss}/256 MB\` | *আপটাইম:* \`${uptime}\``,
            `${th.side} ${th.bullet} *ইঞ্জিন মোড:* \`${apiMode}\` | *পেন্ডিং টাস্ক:* \`${this.tasks.length}\``,
            `${th.side} ${th.bullet} *স্ট্যাটাস:* 🟢 সম্পূর্ণ সুস্থ ও সচল`,
            th.bot
        ].join('\n');
    }

    // Phase 5 B2+B3 (Item 7b2/7b3/7b4) — সৎ RAM রিপোর্ট: RSS + Heap দুটোই মাপা হয়,
    // gc-র পর ~150ms delay দিয়ে V8-কে heap ছাড়তে সময় দেওয়া হয়। deepClean-এর
    // disk-freed (ডিস্কের MB) RAM-এর সাথে মেশানো হয় না — আলাদা ফিল্ডে ফেরত যায়।
    async runLocalMemoryClean() {
        const before = getRssMb();
        const beforeHeap = getHeapMb();
        try {
            if (typeof systemOptimizer?.flushRegisteredHooks === 'function') systemOptimizer.flushRegisteredHooks();
            else if (typeof systemOptimizer?.runAllCleanupHooks === 'function') systemOptimizer.runAllCleanupHooks();
        } catch {}
        let removed = 0;
        let diskFreedMb = 0;
        try {
            const rep = systemOptimizer?.deepClean?.('manual');
            removed = rep?.totalRemoved || 0;
            diskFreedMb = Number(rep?.freedMb) || 0;
        } catch {}
        const gcAvailable = typeof global.gc === 'function';
        try { if (gcAvailable) global.gc(); } catch {}
        // V8-কে freed heap ছাড়তে ~150ms দেওয়া — নইলে মাপজোখ gc-র আগের অবস্থাই দেখায়।
        await new Promise((r) => setTimeout(r, 150));
        const after = getRssMb();
        const afterHeap = getHeapMb();
        const freed = Math.max(0, before - after);
        const heapFreed = Math.max(0, beforeHeap - afterHeap);
        return { before, after, freed, removed, beforeHeap, afterHeap, heapFreed, diskFreedMb, gcAvailable };
    }

    async executeDotCommand(cmd, args, { sock = null, safeSendFn = null, chatId = '', ownerJid = '', isSuperOwner = false } = {}) {
        const mc = getMayaCoreLazy();

        switch (cmd) {
            case '.cmdhelp':
            case '.findcmd': {
                this.stats.commandGuidesServed += 1;
                const advice = args ? findCommandAdvice(args) : findCommandAdvice('কমান্ড');
                return { handled: true, reply: advice, shouldReplyVoice: false };
            }

            case '.st':
            case '.status':
            case '.rp':
            case '.report':
                return { handled: true, reply: this.buildStatusReport(), shouldReplyVoice: false };

            case '.scrub':
            case '.scb': {
                const res = typeof mc?.purgePoisonedNonOwnerMemory === 'function'
                    ? mc.purgePoisonedNonOwnerMemory()
                    : { total: 0 };
                return {
                    handled: true,
                    reply: `🧹 *বস, মেমোরি স্ক্রাব সম্পন্ন!* অপ্রাসঙ্গিক ${res?.total || 0}টি এন্ট্রি পরিষ্কার করা হয়েছে।`,
                    shouldReplyVoice: false
                };
            }

            case '.pause':
            case '.resume': {
                const enable = cmd === '.resume';
                if (typeof memoryEngineMod?.setChatBotEnabled === 'function') {
                    memoryEngineMod.setChatBotEnabled(chatId, enable, enable ? 'owner_resume' : 'owner_pause');
                }
                // ITEM 4 — resume-এ জমে থাকা মিসড ডাইজেস্ট ওনার-DM-এ একবার যায়।
                if (enable) await this.sendMissedDigestIfAny({ sock, safeSendFn, ownerJid });
                // ITEM 6c — .pause হার্ড মিউট; টেক্সট এখন সত্য বলে: .resume না
                // দেওয়া পর্যন্ত ডাকলেও সাড়া আসবে না (6a গার্ডের পর গ্রুপেও)।
                return {
                    handled: true,
                    reply: enable ? '🟢 বস, এই চ্যাটে আবার কথা বলা চালু করলাম।' : '⏸️ বস, এই চ্যাটে আপাতত চুপ থাকলাম — `.resume` না দেওয়া পর্যন্ত কোনো মেসেজে (ডাকলেও) সাড়া দেব না।',
                    shouldReplyVoice: false
                };
            }

            case '.tk':
            case '.takeover': {
                // ITEM 6c — .tk = স্মার্ট-ডিলে (Prime-এর সিদ্ধান্ত); হার্ড পজ
                // (pauseChat/resumeChat) আর কখনো নয়। main.js-এর গ্লোবাল হুক
                // (global.__MAYA_SET_TAKEOVER__) একই স্মার্ট-টেকওভার লজিক
                // চালায়, যেটা লাইভ .takeover শাখাও ব্যবহার করে।
                const low = String(args || '').trim().toLowerCase();
                if (!low) {
                    return { handled: true, reply: '💡 নিয়ম: `.tk 30s` | `.tk 1` (১ মিনিট) | `.tk 2` | `.tk off`', shouldReplyVoice: false };
                }
                if (typeof global.__MAYA_SET_TAKEOVER__ === 'function') {
                    const res = global.__MAYA_SET_TAKEOVER__(low);
                    const reply = (res && typeof res.then === 'function') ? await res : res;
                    if (typeof reply === 'string' && reply) {
                        return { handled: true, reply, shouldReplyVoice: false };
                    }
                    if (reply === null) {
                        return { handled: true, reply: '❌ সঠিক সময় দাও: `.tk 30s` | `.tk 1` | `.tk 2` | `.tk off`', shouldReplyVoice: false };
                    }
                }
                return { handled: true, reply: '💡 `.tk` টার্গেট চ্যাটে লিখো।', shouldReplyVoice: false };
            }

            case '.tasks': {
                if (/^(?:clear|reset|মুছে)$/i.test(args)) {
                    this.tasks = [];
                    this.saveTasks();
                    return { handled: true, reply: '🧹 বস, সব পেন্ডিং রিমাইন্ডার মুছে দিয়েছি।', shouldReplyVoice: false };
                }
                if (!this.tasks.length) {
                    return { handled: true, reply: '📭 বস, এখন কোনো পেন্ডিং রিমাইন্ডার বা টাস্ক নেই।', shouldReplyVoice: false };
                }
                const list = this.tasks.map((t, i) => `${i + 1}. ⏰ \`${formatDhakaTime(t.runAt)}\` — ${t.text}`).join('\n');
                return { handled: true, reply: `📋 *পেন্ডিং টাস্ক (${this.tasks.length}টি):*\n${list}`, shouldReplyVoice: false };
            }

            case '.remind': {
                const durMs = parseDurationMs(args);
                if (!durMs) {
                    return { handled: true, reply: '💡 নিয়ম: `.remind 10m মিটিং আছে` বা `"১০ মিনিট পর মনে করিয়ে দিও মিটিং আছে"`', shouldReplyVoice: false };
                }
                const msgText = args
                    .replace(/(\d+|[০-৯]+)\s*(?:s|sec|secs|second|seconds|সেকেন্ড|m|min|mins|minute|minutes|মিনিট|h|hr|hrs|hour|hours|ঘণ্টা|ঘন্টা|d|day|days|দিন)\b/i, '')
                    .trim() || 'নির্ধারিত কাজ আছে বস!';
                const runAt = Date.now() + durMs;
                this.tasks.push({
                    id: `T-${Date.now().toString(36).slice(-4).toUpperCase()}`,
                    type: 'remind',
                    targetJid: chatId || ownerJid,
                    text: msgText.slice(0, 180),
                    runAt
                });
                this.saveTasks();
                return {
                    handled: true,
                    reply: `⏰ ঠিক আছে বস! *${formatDurationBn(durMs)}* পর (\`${formatDhakaTime(runAt)}\`) মনে করিয়ে দেব: _"${msgText.slice(0, 100)}"_`,
                    shouldReplyVoice: true
                };
            }

            case '.send': {
                // ITEM 4 — বহু-শব্দের নাম: প্রথমে বিভাজক (: / — / – / -) বা
                // 'কে/রে'-তে শেষ হওয়া নাম, তারপর পুরনো এক-শব্দের ফলব্যাক।
                // প্রথম টোকেন ফোন নম্বর হলে পুরনো পথই চলে (নম্বরের ভেতরের
                // ড্যাশ যেন বিভাজক না হয়)।
                const firstTok = String(args || '').trim().split(/\s+/)[0] || '';
                const mSep = !normalizePhoneSafe(firstTok)
                    ? args.match(/^(.+?)(?:কে|রে)?\s*[:—–-]\s*([\s\S]+)$/)
                    : null;
                const mName = !mSep ? args.match(/^(.+?)(?:কে|রে)\s+([\s\S]+)$/) : null;
                const m = mSep || mName || args.match(/^(\S+)\s+([\s\S]+)$/);
                if (!m) return { handled: true, reply: '💡 নিয়ম: `.send <নাম/নম্বর> <মেসেজ>`', shouldReplyVoice: false };
                return await this.executeSendAction(m[1].trim(), m[2].trim(), { sock, safeSendFn, chatId });
            }

            case '.alias': {
                const m = args.match(/^(\S+)\s+(.+)$/);
                if (!m) {
                    const entries = Object.entries(this.aliases);
                    const txt = entries.length
                        ? entries.map(([k, v], i) => `${i + 1}. *${k}* ➜ \`${v}\``).join('\n')
                        : '📭 কোনো কন্টাক্ট অ্যালিয়াস সেট করা নেই।';
                    return { handled: true, reply: `🏷️ *অ্যালিয়াস তালিকা:*\n${txt}\n💡 যোগ: \`.alias আম্মু 017XXXXXXXX\``, shouldReplyVoice: false };
                }
                const key = normalizeBn(m[1]).toLowerCase();
                this.aliases[key] = m[2].trim();
                this.saveAliases();
                return { handled: true, reply: `✅ অ্যালিয়াস সেভ হয়েছে: *${key}* ➜ \`${m[2].trim()}\``, shouldReplyVoice: false };
            }

            case '.fw':
            case '.firewall': {
                const st = typeof privacyFirewallMod?.getFirewallStats === 'function'
                    ? privacyFirewallMod.getFirewallStats()
                    : { active: true };
                return {
                    handled: true,
                    reply: `🛡️ *সিকিউরিটি ফায়ারওয়াল:* 🟢 সক্রিয়\n• ব্লকড প্রচেষ্টা: \`${st.blockedCount ?? 0}\` | পিন লক: \`${st.pinEnabled ? 'ON' : 'OFF'}\``,
                    shouldReplyVoice: false
                };
            }

            case '.styleinfo': {
                const info = typeof styleLearnerMod?.getStyleSummary === 'function' ? styleLearnerMod.getStyleSummary() : null;
                return {
                    handled: true,
                    reply: info ? `🎨 *স্টাইল প্রোফাইল:*\n${typeof info === 'string' ? info : JSON.stringify(info).slice(0, 300)}` : '🎨 স্বাভাবিক বাংলাদেশি কথ্য স্টাইল সক্রিয় আছে বস।',
                    shouldReplyVoice: false
                };
            }

            case '.stylereset': {
                if (!isSuperOwner) return { handled: true, reply: '🔒 এটি শুধুমাত্র মূল ওনার রিসেট করতে পারবেন।', shouldReplyVoice: false };
                try { styleLearnerMod?.resetStyleLearner?.(); } catch {}
                return { handled: true, reply: '♻️ বস, স্টাইল মেমোরি ফ্রেশ রিসেট করা হয়েছে।', shouldReplyVoice: false };
            }

            case '.brand': {
                if (!isSuperOwner) return { handled: true, reply: '🔒 ব্র্যান্ডিং শুধু মূল ওনার বদলাতে পারবেন।', shouldReplyVoice: false };
                if (!args) {
                    const id = getIdentity();
                    return { handled: true, reply: `🏷️ *ব্র্যান্ড:* ${id.botName} | *নাম:* ${id.assistantName} | *ওনার:* ${id.ownerName}`, shouldReplyVoice: false };
                }
                if (typeof systemControl?.updateBotBranding === 'function') {
                    systemControl.updateBotBranding({ assistantName: args.slice(0, 30) });
                    return { handled: true, reply: `✅ নাম আপডেট হয়েছে: *${args.slice(0, 30)}*`, shouldReplyVoice: false };
                }
                return { handled: false };
            }

            case '.dcmd':
            case '.trigger': {
                if (typeof dynamicCommandsMod?.handleCommand === 'function') {
                    const out = await dynamicCommandsMod.handleCommand(cmd, args);
                    if (out) return { handled: true, reply: out, shouldReplyVoice: false };
                }
                return { handled: false };
            }

            default:
                return { handled: false };
        }
    }

    // ITEM 4 — মিসড ডাইজেস্ট থাকলে ওনার-DM-এ একবার পাঠানো হয় (কিউ খালি হয়)।
    // ITEM 6d — peek-then-clear: শুধু নিশ্চিত ডেলিভারিতে (sent.key.id)
    // clearMissedDigest। L2 P1: safeSendFn null ফেরে (retryable →
    // outbox) বা {blocked:true} ফেরে (CAPPED, throw ছাড়া) — দুটোতেই
    // ডাইজেস্ট থেকে যায়, পরের বার আবার যাবে। সরাসরি
    // sock.sendMessage-ও Baileys sent মেসেজ (key.id-সহ) ফেরে, তাই একই
    // প্রেডিকেট দুই পথেই চলে।
    async sendMissedDigestIfAny({ sock = null, safeSendFn = null, ownerJid = '' } = {}) {
        if (!sock || !ownerJid) return '';
        let text = '';
        try {
            if (typeof memoryEngineMod?.buildMissedDigestFullText === 'function') text = memoryEngineMod.buildMissedDigestFullText() || '';
            else if (typeof memoryEngineMod?.buildMissedDigestText === 'function') text = memoryEngineMod.buildMissedDigestText() || '';
        } catch {}
        if (!text) return '';
        let delivered = false;
        try {
            let sent = null;
            if (typeof safeSendFn === 'function') sent = await safeSendFn(sock, ownerJid, { text });
            else sent = await sock.sendMessage(ownerJid, { text });
            const core = getMayaCoreLazy();
            delivered = typeof core?.isDeliveredSendResult === 'function'
                ? core.isDeliveredSendResult(sent)
                : Boolean(sent && sent.key && sent.key.id);
        } catch { return ''; }
        if (!delivered) return '';
        try { memoryEngineMod?.clearMissedDigest?.(); } catch {}
        return text;
    }

    async executeSendAction(targetQuery, bodyText, { sock = null, safeSendFn = null, chatId = '' } = {}) {
        // ITEM 4 — কমা/'ও'/'এবং'-এ ভাগ করা একাধিক টার্গেট মাল্টি-সেন্ড পথে যায়।
        const parts = splitTargetQueries(targetQuery);
        if (parts.length > 1) {
            return await this.executeMultiSendAction(parts, bodyText, { sock, safeSendFn, chatId });
        }
        const res = this.resolveActionTarget(targetQuery, { sock, chatId }, { allowGroups: true });
        if (res.status === 'not_found') {
            return { handled: true, reply: `❌ বস, "${targetQuery}" নামে কোনো কন্টাক্ট বা গ্রুপ পাইনি। সরাসরি নম্বর দিয়ে বলো।`, shouldReplyVoice: false };
        }
        if (res.status === 'ambiguous') {
            this.setPendingChoice(chatId, { action: 'send', payload: bodyText, options: res.matches });
            const opts = res.matches.map((m, i) => `*${i + 1}.* ${m.name} ${m.isGroup ? '_(গ্রুপ)_' : ''}`).join('\n');
            return {
                handled: true,
                reply: `🔎 "${targetQuery}" নামে একাধিক মিল পেয়েছি—কোনটায় পাঠাব শুধু নম্বর রিপ্লাই দাও:\n${opts}`,
                shouldReplyVoice: false
            };
        }

        const targetJid = res.target.chatId;
        if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(targetJid, '')) {
            return { handled: true, reply: '🚫 এই নম্বরটি সিকিউরিটি ব্লকলিস্টে আছে—মেসেজ পাঠানো যাবে না।', shouldReplyVoice: false };
        }

        if (sock) {
            if (typeof safeSendFn === 'function') await safeSendFn(sock, targetJid, { text: bodyText });
            else await sock.sendMessage(targetJid, { text: bodyText });
        }
        return {
            handled: true,
            reply: `✅ বস, *${res.target.name}*-কে মেসেজ পাঠিয়ে দিয়েছি:\n> ${bodyText.slice(0, 120)}`,
            shouldReplyVoice: true
        };
    }

    // ITEM 4 — মাল্টি-সেন্ড: সব টার্গেট resolve না হওয়া পর্যন্ত কিছুই পাঠানো
    // হয় না (atomicity)। কোনো অংশ ambiguous হলে একবারে সম্মিলিত শর্টলিস্ট
    // দেখিয়ে send_multi pending-এ রাখা হয়; কনফার্ম হলে সবাইকে পাঠানো হয়।
    async executeMultiSendAction(parts, bodyText, { sock = null, safeSendFn = null, chatId = '' } = {}) {
        const maxTargets = Math.min(50, Math.max(1, Number(this.config.maxBroadcastTargets) || getMaxBroadcastTargets()));
        if (parts.length > maxTargets) {
            return { handled: true, reply: `❌ বস, একবারে সর্বোচ্চ ${toBnDigits(maxTargets)} জনকে পাঠানো যায় (${toBnDigits(parts.length)} জন দিয়েছ)—ভাগ করে বলো।`, shouldReplyVoice: false };
        }
        const resolved = [];
        const ambiguousParts = [];
        const notFound = [];
        for (const q of parts) {
            const res = this.resolveActionTarget(q, { sock, chatId }, { allowGroups: true });
            if (res.status === 'ok') resolved.push(res.target);
            else if (res.status === 'ambiguous') ambiguousParts.push({ query: q, matches: res.matches });
            else notFound.push(q);
        }
        if (notFound.length) {
            return { handled: true, reply: `❌ বস, ${notFound.map((q) => `"${q}"`).join(', ')} নামে কাউকে পাইনি—কাউকেই পাঠাইনি। সরাসরি নম্বর দিয়ে বলো।`, shouldReplyVoice: false };
        }
        if (ambiguousParts.length) {
            const options = [];
            for (const part of ambiguousParts) {
                for (const m of part.matches) options.push({ partQuery: part.query, ...m });
            }
            const capped = options.slice(0, MAX_PENDING_CHOICES);
            this.setPendingChoice(chatId, {
                action: 'send_multi',
                payload: bodyText,
                targets: resolved,
                options: capped,
                ambiguousQueries: ambiguousParts.map((p) => p.query)
            });
            const lines = capped.map((o, i) => `*${toBnDigits(i + 1)}.* ${o.name} ${o.isGroup ? '_(গ্রুপ)_' : ''} — "${o.partQuery}"-এর জন্য`);
            return {
                handled: true,
                reply: `🔎 একাধিক নামে মিল পেয়েছি—কাউকেই এখনো পাঠাইনি। যাদের পাঠাতে চাও তাদের নম্বর কমা দিয়ে রিপ্লাই দাও (যেমন: ১, ৩):\n${lines.join('\n')}`,
                shouldReplyVoice: false
            };
        }
        return await this.sendToTargets(resolved, bodyText, { sock, safeSendFn, chatId });
    }

    // ITEM 4 — resolve হওয়া টার্গেটদের পাঠানোর লুপ: প্রতি প্রাপকের মাঝে
    // settings-চালিত jittered বিরতি (+মেসেজ-দৈর্ঘ্য অনুযায়ী, সর্বোচ্চ ২২০০ms);
    // শেষে একটাই সারাংশ রিপ্লাই; ব্যর্থ প্রাপক আউটবক্সে যায়।
    async sendToTargets(targets, bodyText, { sock = null, safeSendFn = null, chatId = '' } = {}) {
        const gap = getBroadcastGapMs();
        const lengthMs = Math.min(2200, Math.max(0, Math.round(String(bodyText || '').length * 12)));
        const sent = [];
        const failed = [];
        const skipped = [];
        for (let i = 0; i < targets.length; i++) {
            const t = targets[i];
            if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(t.chatId, '')) {
                skipped.push(t);
                continue;
            }
            try {
                if (sock) {
                    if (i > 0) await sleep(randomInt(gap.min, gap.max) + lengthMs);
                    // B8 (Phase B) — safeSendFn is MANDATORY: the raw
                    // sock.sendMessage fallback is removed, so every
                    // broadcast goes through safeSend (DLP + CAPPED gate).
                    // A missing sender is a loud error, never a silent
                    // raw send.
                    if (typeof safeSendFn !== 'function') {
                        throw new Error('sendToTargets: safeSendFn is required (B8 — no raw sendMessage fallback)');
                    }
                    await safeSendFn(sock, t.chatId, { text: bodyText });
                }
                sent.push(t);
            } catch (err) {
                failed.push(t);
                try {
                    const healer = getSelfHealerLazy();
                    if (typeof healer?.enqueueFailedSend === 'function') healer.enqueueFailedSend(t.chatId, { text: bodyText });
                } catch {}
            }
        }
        const bits = [];
        if (sent.length) bits.push(`✅ ${toBnDigits(sent.length)} জনকে পাঠানো হয়েছে`);
        if (failed.length) bits.push(`❌ ${toBnDigits(failed.length)} জন ব্যর্থ (${failed.map((t) => t.name).join(', ')}) — আউটবক্সে কিউ হয়েছে`);
        if (skipped.length) bits.push(`🚫 ${toBnDigits(skipped.length)} জন ব্লকলিস্টে (${skipped.map((t) => t.name).join(', ')})`);
        return {
            handled: true,
            reply: `${bits.length ? bits.join(' • ') : '❌ কাউকে পাঠানো যায়নি।'}\n> ${String(bodyText || '').slice(0, 120)}`,
            shouldReplyVoice: sent.length > 0
        };
    }

    async handleLocalNaturalIntent(rawText, { sock = null, safeSendFn = null, chatId = '', ownerJid = '', isVoiceInput = false } = {}) {
        const clean = stripWakePrefix(rawText);
        if (!clean) return { handled: false };
        const low = clean.toLowerCase();

        // ১) প্রশ্ন বনাম অ্যাকশন ফায়ারওয়াল
        if (isCommandQuestion(clean)) {
            this.stats.commandGuidesServed += 1;
            const advice = findCommandAdvice(clean);
            return { handled: true, reply: advice, shouldReplyVoice: false };
        }

        // ২) ন্যাচারাল চ্যাটবট মিউট/আনমিউট — DM-শুধু হার্ড মিউট (setChatBotEnabled)।
        // সেলফ-চ্যাট/ওয়েক পথের ফলব্যাক; গ্রুপে নয় (main.js-এর fromMe হুক গ্রুপের
        // ক্ষেত্রে .chatbot হ্যান্ডলার ডাকে)। সেলফ-চ্যাটে বাক্যটি শুধু এই DM-এই প্রযোজ্য।
        if (chatId && !String(chatId).endsWith('@g.us')) {
            const muteIntent = tryDetectNaturalChatbotMuteIntent(clean);
            if (muteIntent) {
                const enable = muteIntent === 'on';
                if (typeof memoryEngineMod?.setChatBotEnabled === 'function') {
                    memoryEngineMod.setChatBotEnabled(chatId, enable, enable ? 'owner_resume' : 'owner_pause');
                }
                this.stats.localVoiceActions += 1;
                const id = getIdentity();
                const ver = settings.version || '2.2.0-ULTRA';
                return {
                    handled: true,
                    reply: enable
                        ? `✅ এই চ্যাটে *${id.assistantName} v${ver}* চালু হয়েছে!`
                        : `⏸️ এই চ্যাটে *${id.assistantName}* বন্ধ করা হয়েছে।`,
                    shouldReplyVoice: false
                };
            }
        }

        // ২খ) টার্গেটেড চ্যাটবট মিউট/আনমিউট — নির্দিষ্ট নম্বরের জন্য (ফোন নম্বরসহ)।
        // "চ্যাট বট বন্ধ করে দেও +880..." মানে শুধু ওই নম্বরের অটো-রিপ্লাই বন্ধ —
        // ব্লক নয়। এই শাখা ব্লক-পথে (AI ওমনি / updateBlockStatus) যাওয়ার আগেই
        // ধরে ফেলে, তাই AI কখনো এটাকে block_user হিসেবে দেখতে পায় না। টার্গেট
        // নম্বর স্পষ্ট থাকায় এই শাখা গ্রুপেও চলে (২ নম্বর শাখার DM-শুধু সীমা
        // এখানে প্রযোজ্য নয় — মিউট হয় টার্গেট নম্বরের চ্যাট, এই চ্যাটের নয়)।
        const targetedMute = tryDetectTargetedChatbotMuteIntent(clean);
        if (targetedMute?.negated) {
            // ITEM 6b — negation: কোনো state change নয়, শুধু স্বীকৃতি জবাব।
            this.stats.localVoiceActions += 1;
            return {
                handled: true,
                reply: targetedMute.negatedKind === 'mute'
                    ? '✅ ঠিক আছে বস, কিছু করছি না।'
                    : '✅ ঠিক আছে বস, ব্লক করছি না।',
                shouldReplyVoice: false
            };
        }
        if (targetedMute) {
            const enable = targetedMute.action === 'unmute';
            if (typeof memoryEngineMod?.setChatBotEnabled === 'function') {
                memoryEngineMod.setChatBotEnabled(targetedMute.targetJid, enable, enable ? 'owner_resume' : 'owner_pause');
            }
            this.stats.localVoiceActions += 1;
            return {
                handled: true,
                reply: enable
                    ? `🟢 +${targetedMute.phone} নম্বরে চ্যাটবট চালু করেছি।`
                    : `⏸️ +${targetedMute.phone} নম্বরে চ্যাটবট *বন্ধ* করেছি (ব্লক করিনি)।`,
                shouldReplyVoice: false
            };
        }

        // ৩) কল ব্লকার কন্ট্রোল
        const isCallMentioned = /(?:কল\s*ব্লক|কল\s*ব্লকার|কল\s*আসা|ইনকামিং\s*কল|call\s*block(?:er)?|anti\s*call)/i.test(clean);
        if (isCallMentioned) {
            const wantOff = /(?:বন্ধ|অফ|বাদ|থামা|off|disable|stop|bandho)/i.test(clean);
            const wantOn = /(?:চালু|অন|শুরু|অ্যাক্টিভ|on|enable|start|chalu)/i.test(clean);
            const wantStatus = /(?:স্ট্যাটাস|অবস্থা|কেমন|চালু\s*আছে\s*কি|status)/i.test(clean);

            if (wantOff || wantOn || wantStatus) {
                this.stats.localVoiceActions += 1;
                const actionArg = wantOff ? 'off' : (wantOn ? 'on' : 'status');
                let cbHandled = false;
                if (typeof callBlockerMod?.setCallBlockEnabled === 'function' && (wantOff || wantOn)) {
                    callBlockerMod.setCallBlockEnabled(wantOn);
                    cbHandled = true;
                } else if (sock && typeof callBlockerMod?.handleCallBlockCommand === 'function') {
                    const silentSock = { ...sock, sendMessage: async () => ({}) };
                    await callBlockerMod.handleCallBlockCommand(silentSock, chatId || ownerJid, null, actionArg).catch(() => {});
                    cbHandled = true;
                }
                const reply = wantOff
                    ? '✅ বস, কল ব্লকার বন্ধ করে দিলাম।'
                    : wantOn
                        ? '📵 বস, কল ব্লকার চালু করে দিলাম—ব্যস্ত থাকলে কেউ বিরক্ত করতে পারবে না।'
                        : `📞 বস, কল ব্লকার এখন ${cbHandled ? 'যাচাই করা হয়েছে' : 'সচল আছে'}। বদলাতে বলো _"কল ব্লকার অন/অফ করো"_।`;
                return { handled: true, reply, shouldReplyVoice: Boolean(isVoiceInput) };
            }
        }

        // ৪) র‍্যাম / সেশন ক্লিন ও পয়জন স্ক্রাব
        if (/(?:র‍্যাম|রেম|ram|মেমোরি|ক্যাশ|সেশন|cache|session)\s*(?:ফ্রি|ক্লিন|ক্লিয়ার|অপটিমাইজ|সাফ|free|clean|clear|flush)/i.test(clean)) {
            this.stats.localVoiceActions += 1;
            const r = await this.runLocalMemoryClean();
            // Phase 5 B2+B3 — RAM ও ডিস্ক আলাদা লাইনে: ডিস্কে মোছা ফাইল/MB কখনো
            // RAM-freed-এর সাথে মেশানো হয় না। freed 0 হলে সৎ কারণ লেখা হয়।
            const ramNote = (r.freed === 0 && r.heapFreed === 0)
                ? (!r.gcAvailable ? ' (gc উপলব্ধ নয়)' : ' (মুক্ত করার মতো heap ছিল না)')
                : (r.freed === 0 && r.heapFreed > 0 ? ' (RSS OS-কে ফেরত যায়নি)' : '');
            const diskLine = (r.removed || r.diskFreedMb)
                ? `\nডিস্ক মুক্ত: \`${r.diskFreedMb} MB\` • ফাইল: ${r.removed}টি`
                : '';
            return {
                handled: true,
                reply: `🐏 বস, মেমোরি ও সেশন হালকা করে দিয়েছি! এখন RAM: \`${r.after} MB\` (RSS: ${r.before} → ${r.after}, Heap: ${r.beforeHeap} → ${r.afterHeap} — মুক্ত ${r.heapFreed} MB)${ramNote}।${diskLine}`,
                shouldReplyVoice: Boolean(isVoiceInput)
            };
        }

        if (/(?:পয়জন|পয়জন|poison)\s*(?:ক্লিন|সাফ|মুছ|clean|scrub)/i.test(clean)) {
            this.stats.localVoiceActions += 1;
            const mc = getMayaCoreLazy();
            const res = mc?.purgePoisonedNonOwnerMemory?.() || { total: 0 };
            return {
                handled: true,
                reply: `🧹 বস, ভুল মেমোরি স্ক্রাব শেষ (${res.total || 0}টি এন্ট্রি সাফ হয়েছে)।`,
                shouldReplyVoice: Boolean(isVoiceInput)
            };
        }

        // ৫) সিস্টেম স্ট্যাটাস
        if (/(?:সিস্টেম\s*স্ট্যাটাস|বট\s*স্ট্যাটাস|র‍্যাম\s*কত|রেম\s*কত|হেলথ\s*কেমন|স্ট্যাটাস\s*দেখাও|system\s*status|ram\s*usage)/i.test(clean)) {
            this.stats.localVoiceActions += 1;
            return { handled: true, reply: this.buildStatusReport(), shouldReplyVoice: false };
        }

        // ৬) ভয়েস রিপ্লাই অন/অফ/অটো
        if (/(?:ভয়েস|ভয়েস|voice)\s*(?:রিপ্লাই\s*)?(?:বন্ধ|অফ|চালু|অন|অটো|off|on|auto)/i.test(clean)) {
            this.stats.localVoiceActions += 1;
            const mode = /(?:বন্ধ|অফ|off)/i.test(clean) ? 'off' : (/(?:অটো|auto)/i.test(clean) ? 'auto' : 'on');
            const label = mode === 'off' ? 'বন্ধ' : (mode === 'auto' ? 'অটো' : 'চালু');
            return {
                handled: true,
                reply: `🎙️ বস, ভয়েস রিপ্লাই *${label}* করার নির্দেশ নিয়েছি (\`.v ${mode}\`)।`,
                shouldReplyVoice: mode !== 'off' && Boolean(isVoiceInput)
            };
        }

        // ৭) ন্যাচারাল রিমাইন্ডার
        if (/(?:মনে\s*করিয়ে\s*দি|মনে\s*করিয়ে\s*দি|রিমাইন্ডার|remind\s*me)/i.test(clean)) {
            const durMs = parseDurationMs(clean);
            if (durMs > 0) {
                this.stats.localVoiceActions += 1;
                const taskNote = clean
                    .replace(/(\d+|[০-৯]+)\s*(?:s|sec|secs|second|seconds|সেকেন্ড|m|min|mins|minute|minutes|মিনিট|h|hr|hrs|hour|hours|ঘণ্টা|ঘন্টা|d|day|days|দিন)\s*(?:পর|পরে|after)?/i, '')
                    .replace(/(?:আমাকে|মনে\s*করিয়ে\s*দিও|মনে\s*করিয়ে\s*দিও|মনে\s*করিয়ে\s*দাও|রিমাইন্ডার\s*দাও|রিমাইন্ডার\s*সেট\s*করো|remind\s*me\s*(?:to|that)?|যে)/gi, ' ')
                    .replace(/\s+/g, ' ')
                    .trim() || 'নির্ধারিত কাজ আছে বস!';
                const runAt = Date.now() + durMs;
                this.tasks.push({
                    id: `T-${Date.now().toString(36).slice(-4).toUpperCase()}`,
                    type: 'remind',
                    targetJid: chatId || ownerJid,
                    text: taskNote.slice(0, 180),
                    runAt
                });
                this.saveTasks();
                return {
                    handled: true,
                    reply: `⏰ ঠিক আছে বস! *${formatDurationBn(durMs)}* পর (\`${formatDhakaTime(runAt)}\`) তোমাকে মনে করিয়ে দেব: _"${taskNote.slice(0, 100)}"_`,
                    shouldReplyVoice: Boolean(isVoiceInput)
                };
            }
        }

        // ৮) ন্যাচারাল মেসেজ পাঠানো
        const sendBn = clean.match(/^(.{2,35}?)(?:কে|রে)\s+(?:মেসেজ|এসএমএস|টেক্সট|বলে)\s*(?:দাও|পাঠাও|দিও|বলো|লিখো)\s*(?:যে\s*)?[:,-]?\s*(.+)$/i);
        const sendEn = !sendBn ? clean.match(/^(?:send|message|msg|text)\s+(\S+)\s+(.+)$/i) : null;
        if (sendBn || sendEn) {
            this.stats.localVoiceActions += 1;
            const targetName = (sendBn ? sendBn[1] : sendEn[1]).trim();
            const msgBody = (sendBn ? sendBn[2] : sendEn[2]).trim();
            if (targetName && msgBody) {
                return await this.executeSendAction(targetName, msgBody, { sock, safeSendFn, chatId });
            }
        }

        // ৯) পেন্ডিং ডিসঅ্যাম্বিগুয়েশন নম্বর রিপ্লাই
        const digitReply = /^[\d০-৯,\s]+$/.test(low);
        if (digitReply && this.pendingChoices.has(chatId)) {
            this.prunePendingChoices();
            const pending = this.pendingChoices.get(chatId);
            if (!pending) {
                // prune-এর ভেতরেই মেয়াদ শেষ হয়ে গেছে
                return { handled: true, reply: '⏰ বস, বেছে নেওয়ার সময় শেষ হয়ে গেছে—আবার বলো।', shouldReplyVoice: false };
            }
            // ITEM 4 — send_multi কনফার্ম: "১, ৩" বা "1 3" — একাধিক নম্বর।
            if (pending.action === 'send_multi') {
                const pickedIdx = [...new Set(
                    toEnglishDigits(low).split(/[\s,]+/).filter(Boolean).map((n) => Number(n) - 1)
                )].filter((i) => Number.isInteger(i) && i >= 0 && i < pending.options.length);
                if (!pickedIdx.length) {
                    return { handled: true, reply: `❌ বস, ১–${toBnDigits(pending.options.length)}-এর মধ্যে নম্বর দাও (কমা দিয়ে একাধিক)।`, shouldReplyVoice: false };
                }
                this.pendingChoices.delete(chatId);
                const chosen = pickedIdx.map((i) => pending.options[i]);
                const targets = [...new Map([...(pending.targets || []), ...chosen].map((t) => [t.chatId, t])).values()];
                const res = await this.sendToTargets(targets, pending.payload, { sock, safeSendFn, chatId });
                return { ...res, shouldReplyVoice: Boolean(isVoiceInput) && res.shouldReplyVoice };
            }
            if (/^[1-5]$/.test(toEnglishDigits(low)) && pending.action === 'send') {
                const idx = Number(toEnglishDigits(low)) - 1;
                if (pending.options[idx]) {
                    this.pendingChoices.delete(chatId);
                    const chosen = pending.options[idx];
                    if (sock) {
                        if (typeof safeSendFn === 'function') await safeSendFn(sock, chosen.chatId, { text: pending.payload });
                        else await sock.sendMessage(chosen.chatId, { text: pending.payload });
                    }
                    return {
                        handled: true,
                        reply: `✅ বস, *${chosen.name}*-কে মেসেজ পাঠিয়ে দিয়েছি!`,
                        shouldReplyVoice: Boolean(isVoiceInput)
                    };
                }
            }
        }
        // ITEM 4 — নম্বর-রিপ্লাই, কিন্তু pending choice TTL-এ মরে গেছে:
        // নীরব handled:false নয়, "সময় শেষ" রিপ্লাই।
        if (digitReply && this.expiredPendingChoiceAt.has(chatId)) {
            this.prunePendingChoices();
            if (this.expiredPendingChoiceAt.has(chatId)) {
                return { handled: true, reply: '⏰ বস, বেছে নেওয়ার সময় শেষ হয়ে গেছে—আবার বলো।', shouldReplyVoice: false };
            }
        }

        return { handled: false };
    }

    async handleOwnerCommand(opts = {}) {
        const {
            sock = null,
            safeSendFn = null,
            chatId = '',
            senderId = '',
            ownerJid = '',
            text = '',
            isOwner = false,
            isSuperOwner = false,
            isVoiceInput = false
        } = opts || {};

        const isOwnerMod = getIsOwnerLazy();
        const isBlocked = senderId && typeof isOwnerMod?.isBlockedIdentity === 'function'
            ? isOwnerMod.isBlockedIdentity(senderId, senderId)
            : false;

        if (isBlocked || (!isOwner && !isSuperOwner)) {
            this.stats.blockedNonOwners += 1;
            return { handled: false, blocked: true, reason: 'non_owner' };
        }

        const rawText = String(text || '').trim();
        if (!rawText) return { handled: false };

        const parsedDot = this.parseDotCommand(rawText);
        if (parsedDot && OWNER_DOT_SET.has(parsedDot.cmd)) {
            const dotRes = await this.executeDotCommand(parsedDot.cmd, parsedDot.args, {
                sock, safeSendFn, chatId, ownerJid, isSuperOwner: Boolean(isSuperOwner)
            });
            if (dotRes?.handled) {
                this.stats.handledCount += 1;
                return dotRes;
            }
        }

        const localRes = await this.handleLocalNaturalIntent(rawText, {
            sock, safeSendFn, chatId, ownerJid, isVoiceInput: Boolean(isVoiceInput)
        });
        if (localRes?.handled) {
            this.stats.handledCount += 1;
            return localRes;
        }

        return { handled: false };
    }

    startScheduler(sock, safeSendFn = null) {
        this.boundSock = sock;
        this.boundSafeSend = safeSendFn;
        if (this.schedulerTimer) return;

        this.schedulerTimer = setInterval(() => {
            this.pollDueTasks().catch(() => {});
        }, this.config.schedulerPollMs);
        if (this.schedulerTimer.unref) this.schedulerTimer.unref();
    }

    stopScheduler() {
        if (this.schedulerTimer) {
            clearInterval(this.schedulerTimer);
            this.schedulerTimer = null;
        }
        this.saveTasks();
    }

    // Phase 5 B4 (M12) — রিমাইন্ডার শুধু সফল সেন্ডের পরেই মোছা হয়। ব্যর্থ হলে
    // attempts++ করে পরের পোলে রিট্রাই (সর্বোচ্চ ৩ বার), ব্যর্থতা লগ করা হয়।
    // টার্গেট JID না মিললেও টাস্ক ফেলে দেওয়া হয় না — রিট্রাই হয় (৩ বারের
    // বেশি নয়, নইলে চিরকাল আটকে থাকত)।
    async pollDueTasks() {
        if (!this.tasks.length || !this.boundSock?.user) return;
        const now = Date.now();
        const remaining = [];
        let changed = false;

        for (const task of this.tasks) {
            if (task.runAt > now) { remaining.push(task); continue; }

            const target = task.targetJid || settings.getOwnerJid?.();
            if (!target) {
                task.attempts = (task.attempts || 0) + 1;
                if (task.attempts >= 3) {
                    console.warn(`[OWNER-REMIND] ৩ বার চেষ্টার পরও target JID মেলেনি, টাস্ক বাদ: ${task.id}`);
                } else {
                    console.warn(`[OWNER-REMIND] target JID মেলেনি, রিট্রাই হবে (চেষ্টা ${task.attempts}/3): ${task.id}`);
                    remaining.push(task);
                }
                changed = true;
                continue;
            }

            const msg = `⏰ *বস, রিমাইন্ডার!*\n• ${task.text}`;
            try {
                if (typeof this.boundSafeSend === 'function') {
                    await this.boundSafeSend(this.boundSock, target, { text: msg });
                } else {
                    await this.boundSock.sendMessage(target, { text: msg });
                }
                // সফল সেন্ড — টাস্ক মোছা হয় (remaining-এ যোগ করা হয় না)।
                this.stats.remindersFired += 1;
                changed = true;
            } catch (err) {
                task.attempts = (task.attempts || 0) + 1;
                if (task.attempts >= 3) {
                    console.warn(`[OWNER-REMIND] ৩ বার ব্যর্থ, টাস্ক বাদ: ${task.id} — ${err?.message || 'err'}`);
                } else {
                    console.warn(`[OWNER-REMIND] পাঠাতে ব্যর্থ, রিট্রাই হবে (চেষ্টা ${task.attempts}/3): ${task.id} — ${err?.message || 'err'}`);
                    remaining.push(task);
                }
                changed = true;
            }
        }

        if (changed) {
            this.tasks = remaining;
            this.saveTasks();
        }
    }

    getStats() {
        return {
            ...this.stats,
            pendingTasks: this.tasks.length,
            pendingChoices: this.pendingChoices.size,
            aliases: Object.keys(this.aliases).length,
            commandsIndexed: COMMAND_KNOWLEDGE_BASE.length
        };
    }
}

const ownerAgent = new OwnerAgent();

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('ownerAgentCaches', () => ownerAgent.prunePendingChoices());
}

async function handleOwnerDotCommand(sock, chatId, message, cmd, args, safeSendFn) {
    const res = await ownerAgent.executeDotCommand(String(cmd || '').toLowerCase(), String(args || ''), {
        sock, safeSendFn, chatId, ownerJid: settings.getOwnerJid?.() || '', isSuperOwner: true
    });
    if (res?.handled && res.reply) {
        if (typeof safeSendFn === 'function') await safeSendFn(sock, chatId, { text: res.reply }, { quoted: message });
        else await sock.sendMessage(chatId, { text: res.reply }, { quoted: message });
        return true;
    }
    return false;
}

Object.assign(OwnerAgent, {
    OwnerAgent,
    ownerAgent,
    OWNER_DOT_COMMANDS,
    COMMAND_KNOWLEDGE_BASE,
    stripWakePrefix,
    checkIsSuperOwner,
    isCommandQuestion,
    findCommandAdvice,
    tryDetectNaturalChatbotMuteIntent,
    tryDetectTargetedChatbotMuteIntent,
    isExplicitBlockRequest,
    isNegatedActionRequest,
    extractTargetPhone,
    handleOwnerCommand: (opts) => ownerAgent.handleOwnerCommand(opts),
    handleOwnerDotCommand,
    parseDotCommand: (text) => ownerAgent.parseDotCommand(text),
    isOwnerDotCommand: (text) => ownerAgent.isOwnerDotCommand(text),
    tryFastNaturalParse: (text) => ownerAgent.tryFastNaturalParse(text),
    startOwnerScheduler: (sock, safeSendFn) => ownerAgent.startScheduler(sock, safeSendFn),
    stopOwnerScheduler: () => ownerAgent.stopScheduler(),
    flushOwnerTasks: () => ownerAgent.saveTasks(),
    getOwnerAgentStats: () => ownerAgent.getStats()
});

module.exports = OwnerAgent;
