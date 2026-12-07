/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Real-Banner Command Hub & Inline Search (.menu / .m)
 * Fixed:
 *  - Zero "AI"/"Bot" Robotic Leaks + Full Multi-Theme Sync (cyber | minimal | royal)
 *  - Dynamic Cgroup RAM Gauge (systemOptimizer) + Live Public/Private Mode from main.js
 *  - Accepts Explicit args from main.js + 6-Layer Message Unwrap + Settings Button Fixed to .set
 * Upgraded:
 *  - Complete v2.2 Command Catalog (.dash, .theme, .autolink, .cmdhelp, .doc, .bots, .vv last/list/auto, .pl ptt/doc, .vd doc)
 *  - Built-In Inline Command Search (.m <keyword> Searches All Categories & Owner Command Advisor)
 * Security: 100% Link-Free (Group Anti-Link Shield Safe) | 256MB RAM Safe
 */
const settings = require('../settings');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');
const path = require('path');
const buttonEngine = require('../lib/buttonEngine');

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const ownerAgentMod = (() => {
    try { return require('../lib/ownerAgent'); } catch { return null; }
})();

const {
    READ_MORE,
    toSmallCaps,
    getActiveTheme,
    getDhakaTimeInfo,
    formatUptime,
    buildProgressBar,
    getRuntimeLabel,
    buildInfoFrame,
    buildCommandSection,
    buildPremiumMenuSection,
    sendInteractiveCard,
    extractInteractiveCommand
} = buttonEngine;

// F4 (U2 P0 পাইলট) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy buildInfoFrame + inline READ_MORE-পথ — OFF-এ আউটপুট
// byte-identical (F-গেট)। READ_MORE ইমপোর্ট OFF-পথের জন্য থাকে।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F4 — buildInfoFrame-আকারের rows → formatter-সারি (string)। raw-সারি
// অপরিবর্তিত (greeting-লাইনের pushName U3-1-এর escapeMarkdown-এ আগেই
// escape করা — এখানে আর escape নয়, ডাবল-escape নয়); icon/label/value-সারি
// fmt.kvRow-এ যায় (label small-caps)। value 38-অক্ষরে কাটা — legacy
// MAX_CARD_ROW_CHARS-ও 38। নোট: formatter-এর eye-comfort নিয়মে প্রতি
// লাইনে ১টি emoji থাকে — value-র ২য় emoji বাদ যায় (হোম-ফ্রেমে নেই)।
function formatInfoRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
        if (!row) return '';
        if (typeof row === 'string') return row;
        if (row.raw) return row.raw;
        const label = row.label ? toSmallCaps(row.label) : '';
        const value = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        const key = [row.icon, label].filter(Boolean).join(' ');
        return mayaFormatter.kvRow(key, value);
    }).filter(Boolean);
}

// F4 — হেল্প-ফ্রেম বিল্ডার (behavioral-টেস্টের জন্য exported)। formatter ON:
// fmt.card (সারি ≤12 — হোম 8, ইনডেক্স 4); OFF: legacy buildInfoFrame।
// v5.0 — dividerLen দিলে কার্ড সেই দৈর্ঘ্যের divider পায় (ফুল ইনডেক্সে
// 18 — ≤18-char নিয়ম); না দিলে ডিফল্ট 24, অপরিবর্তিত।
function buildHelpFrame(title, rows, dividerLen) {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: toSmallCaps(title),
            rows: formatInfoRows(rows),
            dividerLen
        });
    }
    return buildInfoFrame(title, rows);
}

// v5.0 — Bengali digits for count badges (`১১টি`, `৩৩৯টি`)।
const _BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(n) {
    return String(n).replace(/\d/g, (d) => _BN_DIGITS[Number(d)] || d);
}

// F4 — ফুল-ইনডেক্স বডি: formatter ON-এ applyReadMore (পুরোনো inline
// READ_MORE-ট্রিকের বদলে — কাটার জায়গা formatter ঠিক করে: ~15 লাইনের পরে,
// হেডারের ঠিক পরে নয়); OFF-এ আগের `${frame}\n${READ_MORE}\n\n...` হুবহু।
// Issue G — সেকশন জোড়া '\n' দিয়ে: প্রতিটি সেকশন বর্ডারের পরে একটা
// খালি লাইন বেশি ছিল।
function buildFullIndexBody(headerFrame, sections) {
    const plain = `${headerFrame}\n\n${sections.join('\n')}`;
    if (formatterEnabled()) return mayaFormatter.applyReadMore(plain);
    return `${headerFrame}\n${READ_MORE}\n\n${sections.join('\n')}`;
}

// Issue G + K — মেনু ফুটার: সব মেনুতে একটাই ব্র্যান্ডিং।
const MENU_FOOTER = BRAND_FOOTER;
// Issue G — ডাইনামিক সেকশনের ক্যাপ: 40 থেকে 250 — আজকের 235টি ডাইনামিক
// এন্ট্রি সবই মেনুতে আসে; এর বেশি হলে overflow লাইন সার্চের দিকে পাঠায়।
const DYNAMIC_MENU_CAP = 300;

// Issue K — হোম Info কার্ডের সারি (pure, টেস্টযোগ্য): সব মান লাইভ —
// greeting (সময় অনুযায়ী), USER, OWNER, TIME/DATE (Asia/Dhaka), PREFIX,
// MODE, PLUGINS (লাইভ সংখ্যা — কখনো হার্ডকোড নয়), UPTIME, PLATFORM,
// RAM (লাইভ), VERSION (লাইভ)। হার্ডকোড করা uptime/"1000+ commands" নয়।
function buildHomeInfoRows({ greetingLine, asstName, verClean, ownerName, apiMode, prefix, ramGauge, uptime, timeInfo, liveModeText, totalCount, runtimeLabel }) {
    return [
        { raw: greetingLine },
        { icon: '✨', label: 'CORE', value: `${asstName} v${verClean}` },
        { icon: '👑', label: 'OWNER', value: ownerName },
        { icon: '🚀', label: 'ENGINE', value: `${toSmallCaps(apiMode)}` },
        { icon: '🐏', label: 'RAM', value: ramGauge },
        { icon: '⏱️', label: 'UPTIME', value: uptime },
        { icon: '🕒', label: 'TIME', value: `${timeInfo.time} • ${timeInfo.date}` },
        { icon: '⌨️', label: 'PREFIX', value: `${prefix}` },
        { icon: '🔓', label: 'MODE', value: `${toSmallCaps(liveModeText)}` },
        { icon: '📚', label: 'PLUGINS', value: String(totalCount) },
        { icon: '🖥️', label: 'PLATFORM', value: runtimeLabel }
    ];
}

// Issue G — ফুল-ইনডেক্স হেডার কার্ডের সারি: ENGINE সারিতে আর সংখ্যা
// নেই (সংখ্যা একবারই — headerSubtitle-এ)।
function buildFullIndexHeaderRows({ asstName, verClean, ownerName, apiMode, runtimeLabel }) {
    return [
        { icon: '✨', label: 'CORE', value: `${asstName} v${verClean}` },
        { icon: '👑', label: 'OWNER', value: ownerName },
        { icon: '🚀', label: 'ENGINE', value: `${toSmallCaps(apiMode)}` },
        { icon: '☁️', label: 'HOST', value: runtimeLabel }
    ];
}

function getMainDiagnosticsCached(sock = null) {
    try {
        const p = require.resolve('../main');
        const exp = require.cache[p]?.exports;
        return typeof exp?.getRouterDiagnostics === 'function' ? exp.getRouterDiagnostics(sock) : null;
    } catch {
        return null;
    }
}

const MENU_CATEGORIES = Object.freeze({
    shortcuts: {
        id: 'shortcuts',
        icon: '⚡',
        title: 'PRO SHORTKEYS',
        subtitle: '১–২ অক্ষরে ফাস্ট কন্ট্রোল',
        commands: [
            { cmd: 'm / a / p / o / set', desc: 'মেনু, অ্যালাইভ, পিং, ওনার' },
            { cmd: 'dash / doc / cmdhelp', desc: 'ওনার প্যানেল, ডক্টর, গাইড' },
            { cmd: 'dl <যেকোনো লিংক>', desc: 'সব প্ল্যাটফর্মের ডাউনলোডার' },
            { cmd: 't (মিডিয়ায় রিপ্লাই)', desc: '১-ট্যাপ মিডিয়া টুলবক্স' },
            { cmd: 'pl <নাম> / vd <নাম>', desc: 'HD অডিও ও ভিডিও স্টুডিও' },
            { cmd: 'vv / v2 / vv last', desc: 'View-Once আনলক ও রিকভারি' },
            { cmd: 'bots / addbot', desc: 'সেশন পেয়ারিং, ডিলিট' },
            { cmd: 'ap set maya', desc: 'Ishak Ai ইঞ্জিন চালু করো' },
            { cmd: 'theme cyber|minimal', desc: 'royal সহ, লাইভ থিম বদলান' },
            { cmd: 'rm / scb / cl / rb', desc: 'RAM ফ্লাশ, রিস্টার্ট' },
            { cmd: 'g off / on / chat on', desc: 'গ্রুপ কিল-সুইচ ও চ্যাট মোড' }
        ]
    },
    group: {
        id: 'group',
        icon: '👥',
        title: 'MASTER GROUP CONTROL',
        subtitle: 'কিল-সুইচ ও অ্যাডমিন শিল্ড',
        commands: [
            { cmd: 'g off', desc: 'গ্রুপ সাইলেন্ট লকডাউন' },
            { cmd: 'g on', desc: 'কমান্ড ও ওয়েক-রিপ্লাই' },
            { cmd: 'g chat on', desc: 'কমান্ড ও ফুল কথোপকথন চালু' },
            { cmd: 'g all off / on', desc: 'সব গ্রুপ একসাথে বন্ধ, চালু' },
            { cmd: 'g <নাম> off / on', desc: 'ইনবক্স থেকে গ্রুপ কন্ট্রোল' },
            { cmd: 'mute / unmute', desc: 'গ্রুপ লক, আনলক, অ্যাডমিন' },
            { cmd: 'tagall / hidetag', desc: 'সবার কাছে মেনশন, নোটিশ' },
            { cmd: 'kick / ban / unban', desc: 'মেম্বার রিমুভ ও ব্যান' },
            { cmd: 'promote / demote', desc: 'অ্যাডমিন বানানো, সরানো' },
            { cmd: 'antilink / antitag', desc: 'antibadword, antitag শিল্ড' },
            { cmd: 'welcome / goodbye', desc: 'ওয়েলকাম, বিদায়, ginfo' },
            { cmd: 'topinvite / myrank', desc: 'AINCRAD ইনভাইট, র‍্যাংক' },
            { cmd: 'squad / intro', desc: 'স্কোয়াড, প্রোফাইল' },
            { cmd: 'aincradlink / video', desc: 'AINCRAD ডাউনলোড, ভিডিও' },
            { cmd: 'news / help', desc: 'আপডেট, সাহায্য' }
        ]
    },
    smart: {
        id: 'smart',
        icon: '💬',
        title: 'ISHAK AI CHAT & VOICE STUDIO',
        subtitle: 'চ্যাট, ভয়েস ও AI স্টুডিও',
        commands: [
            { cmd: 'Ishak Ai <কথা>', desc: 'যেকোনো চ্যাটে ডাকলেই সাড়া' },
            { cmd: 'cmdhelp <বিষয়>', desc: 'সঠিক কমান্ড খুঁজে নাও' },
            { cmd: 'cb on / off / status', desc: 'চ্যাট রিপ্লাই, স্ট্যাটাস' },
            { cmd: 'ap set maya', desc: 'প্রাইমারি ইঞ্জিন সেট করো' },
            { cmd: 'ap / ap models / ra', desc: 'ইঞ্জিন হেলথ, মডেল, রিসেট' },
            { cmd: 'v auto / on / off', desc: 'ক্রিস্টাল ভয়েস রিপ্লাই' },
            { cmd: 'i <দৃশ্য>', desc: 'ক্রিয়েটিভ ইমেজ আর্ট' },
            { cmd: 'role / style', desc: 'সম্পর্ক, ভাষা, সামারি' },
            { cmd: 'maya research <বিষয়>', desc: 'লাইভ ওয়েব রিসার্চ রিপোর্ট' },
            { cmd: 'leads / clearleads', desc: 'আগ্রহী কন্টাক্ট তালিকা' }
        ]
    },
    owner: {
        id: 'owner',
        icon: '👑',
        title: 'ROOT OWNER & SECURITY',
        subtitle: 'ওনার প্যানেল ও নিরাপত্তা',
        commands: [
            { cmd: 'dash / doc / st', desc: 'কন্ট্রোল প্যানেল, ডক্টর' },
            { cmd: 'bots / addbot', desc: 'মাল্টি-সেশন কানেক্ট, রিমুভ' },
            { cmd: 'addowner / delowner', desc: 'কো-ওনার অ্যাক্সেস, মেয়াদ' },
            { cmd: 'lockdown / unlockdown', desc: 'ইমার্জেন্সি রুট লকডাউন' },
            { cmd: 'theme cyber|minimal', desc: 'royal সহ, থিম পরিবর্তন' },
            { cmd: 'autolink on|off', desc: 'সব লিংকে ডাউনলোড বাটন' },
            { cmd: 'tk <30s|1|2|off>', desc: 'ম্যানুয়াল-রিপ্লাই টেকওভার' },
            { cmd: 'callblock on|off', desc: 'anticall সহ, কল ব্লকার' },
            { cmd: 'sch / remind / tasks', desc: 'শিডিউলার, রিমাইন্ডার, send' },
            { cmd: 'rm / cl / scb / bk', desc: 'ক্লিন, ব্যাকআপ, রিস্টার্ট' },
            { cmd: 'plugins / reload', desc: 'প্লাগইন, হট-রিলোড, মোড' }
        ]
    },
    media: {
        id: 'media',
        icon: '📥',
        title: 'MEDIA & DOWNLOADER',
        subtitle: 'গান, ভিডিও ও ডাউনলোডার',
        commands: [
            { cmd: 'dl <যেকোনো লিংক>', desc: 'YT, FB, IG অটো ডাউনলোডার' },
            { cmd: 'pl <নাম/লিংক>', desc: 'থাম্বনেইলসহ HD MP3 গান' },
            { cmd: 'pl ptt / pl doc', desc: 'ভয়েস নোট, HD ফাইল, সার্চ' },
            { cmd: 'vd 360p/720p', desc: 'কোয়ালিটিসহ YouTube ভিডিও' },
            { cmd: 'vd doc / search', desc: 'MP4, ফরম্যাট পিকার' },
            { cmd: 'tt <লিংক> / fb <লিংক>', desc: 'টিকটক ও ফেসবুক HD ভিডিও' },
            { cmd: 'ig <লিংক> / spotify', desc: 'ইনস্টাগ্রাম রিলস, স্পটিফাই' },
            { cmd: 'lyrics <গানের নাম>', desc: 'যেকোনো গানের লিরিক্স' }
        ]
    },
    tools: {
        id: 'tools',
        icon: '👁️',
        title: 'VIEW-ONCE & UTILITIES',
        subtitle: 'ভিউ-ওয়ান্স ও ইউটিলিটি',
        commands: [
            { cmd: 'vv / vv last', desc: 'রিপ্লাইয়ে View-Once আনলক' },
            { cmd: 'v2 / v2 last', desc: 'জিরো-ট্রেস স্টিলথ DM সেভার' },
            { cmd: 'vv list / vv status', desc: 'সাম্প্রতিক ভল্ট ব্রাউজার' },
            { cmd: 'vv auto on | dm | off', desc: 'ওনার অটো-ক্যাপচার মোড' },
            { cmd: 't (মিডিয়ায় রিপ্লাই)', desc: '১-ট্যাপ অল-ইন-ওয়ান টুল' },
            { cmd: 'nw [bd|tech|sports]', desc: 'লাইভ বাংলা ও বিশ্ব সংবাদ' },
            { cmd: 'trt <টেক্সট> <ভাষা>', desc: 'যেকোনো ভাষায় অনুবাদ' },
            { cmd: 'ss <লিংক> / weather', desc: 'ওয়েব স্ক্রিনশট, আবহাওয়া' }
        ]
    },
    sticker: {
        id: 'sticker',
        icon: '🎨',
        title: 'STICKER & IMAGE STUDIO',
        subtitle: 'স্টিকার ও ফটো স্টুডিও',
        commands: [
            { cmd: 's / crop (রিপ্লাই)', desc: 'ছবি, ভিডিও স্টিকার, ক্রপ' },
            { cmd: 'an [hug|pat|wink]', desc: 'অ্যানিমে স্টিকার, কোট' },
            { cmd: 'remini / rmbg', desc: 'HD এনহ্যান্স, BG রিমুভ' },
            { cmd: 'simage / take <নাম>', desc: 'স্টিকার ছবি, প্যাক নাম' },
            { cmd: 'attp <টেক্সট> / blur', desc: 'অ্যানিমেটেড স্টিকার, ব্লার' },
            { cmd: 'emix <ইমোজি>+<ইমোজি>', desc: 'দুটি ইমোজি মিক্স স্টিকার' }
        ]
    },
    textmaker: {
        id: 'textmaker',
        icon: '✒️',
        title: '3D TEXTMAKER LOGOS',
        subtitle: 'থ্রিডি লোগো ও টেক্সট আর্ট',
        commands: [
            { cmd: 'neon <টেক্সট>', desc: 'নিয়ন গ্লো, গ্লিচ ইফেক্ট' },
            { cmd: 'fire <টেক্সট>', desc: 'ফায়ার, থান্ডার ইফেক্ট' },
            { cmd: 'hacker <টেক্সট>', desc: 'হ্যাকার, ম্যাট্রিক্স আর্ট' },
            { cmd: 'metallic <টেক্সট>', desc: 'মেটালিক, আইস লোগো' },
            { cmd: 'blackpink <টেক্সট>', desc: 'ব্ল্যাকপিংক, পার্পল' }
        ]
    },
    games: {
        id: 'games',
        icon: '🎮',
        title: 'GAMES & FUN ARENA',
        subtitle: 'গেম, কুইজ ও আড্ডা',
        commands: [
            { cmd: 'ttt @user', desc: 'টিক-ট্যাক-টো গেম' },
            { cmd: 'hangman / guess', desc: 'শব্দ খোঁজার গেম' },
            { cmd: 'trivia / answer', desc: 'কুইজ চ্যালেঞ্জ' },
            { cmd: 'truth / dare / 8ball', desc: 'ট্রুথ, ডেয়ার, ম্যাজিক বল' },
            { cmd: 'meme / joke / quote', desc: 'মজার মিম, জোকস, ফ্যাক্ট' },
            { cmd: 'ship / flirt', desc: 'আড্ডা, ফান, শায়েরি' }
        ]
    },
    all: {
        id: 'all',
        icon: '📚',
        title: 'FULL COMMAND INDEX',
        subtitle: 'সব কমান্ড এক নজরে'
    }
});

const CATEGORY_ALIASES = Object.freeze({
    short: 'shortcuts', shortcut: 'shortcuts', shortcuts: 'shortcuts', pro: 'shortcuts', key: 'shortcuts',
    group: 'group', grp: 'group', g: 'group', admin: 'group',
    smart: 'smart', ai: 'smart', maya: 'smart', voice: 'smart', chatbot: 'smart', api: 'smart', chat: 'smart',
    owner: 'owner', root: 'owner', security: 'owner', sudo: 'owner', adm: 'owner', dash: 'owner',
    media: 'media', dl: 'media', download: 'media', downloader: 'media', music: 'media', video: 'media',
    tools: 'tools', tool: 'tools', util: 'tools', general: 'tools', news: 'tools', vv: 'tools', vault: 'tools',
    sticker: 'sticker', img: 'sticker', image: 'sticker', anime: 'sticker', animu: 'sticker',
    textmaker: 'textmaker', text: 'textmaker', logo: 'textmaker',
    games: 'games', game: 'games', fun: 'games',
    all: 'all', full: 'all', list: 'all'
});

function buildCompactRamGauge() {
    const snap = systemOptimizer?.getMemorySnapshot ? systemOptimizer.getMemorySnapshot() : null;
    const rssMb = snap?.rssMb ?? Math.round(process.memoryUsage().rss / (1024 * 1024));
    const limitMb = snap?.containerLimitMb || 256;
    return `${rssMb}/${limitMb}MB ${buildProgressBar(rssMb, limitMb, 5)}`;
}

function extractQueryArg(message, explicitArgs = '') {
    if (explicitArgs && String(explicitArgs).trim()) return String(explicitArgs).trim();

    let raw = typeof extractInteractiveCommand === 'function' ? extractInteractiveCommand(message) : '';
    if (!raw) {
        let m = message?.message || {};
        for (let i = 0; i < 6; i++) {
            if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
            if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
            if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
            if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
            if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
            break;
        }
        raw = String(m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || '').trim();
    }

    return raw.replace(/^\.(?:menu|help|m|h)\b\s*/i, '').trim();
}

function searchInlineCommands(query = '', prefix = '.') {
    const q = String(query || '').trim().toLowerCase();
    if (!q || q.length < 2) return [];
    const hits = [];
    for (const [key, cat] of Object.entries(MENU_CATEGORIES)) {
        if (key === 'all' || !Array.isArray(cat.commands)) continue;
        for (const item of cat.commands) {
            if (item.cmd.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q)) {
                hits.push({ ...item, catIcon: cat.icon });
            }
        }
    }
    // মেগা-ল্যান্ডিং — ডায়নামিক সার্চ: স্ট্যাটিক ক্যাটালগে না পেলে রেজিস্ট্রি
    // (scanCommands — স্ট্যাটিক পার্স, require নয়; ৫ মিনিট ক্যাশ) থেকে নেওয়া।
    if (hits.length < 8) {
        try {
            const reg = getRegistryCached();
            if (reg && typeof reg.searchRegistry === 'function') {
                for (const e of reg.searchRegistry(q, { max: 8 - hits.length })) {
                    if (!hits.some((h) => String(h.cmd || '').split(/\s+/)[0].toLowerCase() === String(e.name || '').replace(/^\./, '').toLowerCase())) {
                        hits.push({ cmd: String(e.name || '').replace(/^\./, ''), desc: e.descBengali || '', catIcon: '✨' });
                    }
                }
            }
        } catch {}
    }
    return hits.slice(0, 8);
}

// মেগা-ল্যান্ডিং — রেজিস্ট্রি স্ক্যানের ৫-মিনিট ক্যাশ (স্ট্যাটিক পার্স,
// কোনো কমান্ড মডিউল require করা হয় না — বুট/মেনু ধীর হয় না)।
let _registryCache = null;
let _registryCacheAt = 0;
function getRegistryCached() {
    const now = Date.now();
    if (_registryCache && now - _registryCacheAt < 5 * 60 * 1000) return _registryCache;
    try {
        const reg = require('../lib/mayaCommandRegistry');
        const { registry } = reg.scanCommands(path.join(__dirname));
        _registryCache = registry;
        _registryCacheAt = now;
        return registry;
    } catch { return null; }
}

// স্ট্যাটিক ক্যাটালগে নেই — এমন লাইভ রেজিস্ট্রি কমান্ড (নামে সর্ট করা)।
function getDynamicRegistryEntries() {
    const reg = getRegistryCached();
    if (!reg || typeof reg.list !== 'function') return [];
    const staticNames = new Set();
    for (const cat of Object.values(MENU_CATEGORIES)) {
        if (!Array.isArray(cat.commands)) continue;
        for (const item of cat.commands) {
            for (const part of String(item.cmd || '').split('/')) {
                const first = part.trim().split(/\s+/)[0] || '';
                if (first) staticNames.add(first.replace(/^\./, '').toLowerCase());
            }
        }
    }
    return reg.list().filter((e) => {
        const bare = String(e.name || '').replace(/^\./, '').toLowerCase();
        return bare && !staticNames.has(bare);
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// Issue C — numbered menu + reply-to-run: the menu-number map.
// Sent menu message id -> numbered triggers. TTL 10 min, max 200 entries
// (oldest evicted). Keyed ONLY by the sent message id — never "the chat's
// latest menu", so an old menu resolves against its own numbers.
// ─────────────────────────────────────────────────────────────────────────────
const MENU_NUMBER_HINT = 'মেনুতে রিপ্লাই দিয়ে শুধু নম্বর লিখুন';
const MENU_MAP_TTL_MS = 10 * 60 * 1000;
const MENU_MAP_MAX = 200;
const _menuMap = new Map(); // sentMsgId -> { chatId, entries: Map<n, trigger>, ts }

// v5.0 — Bengali-digit + JID normalizers (local mirrors of main.js
// toEnglishDigits :787 / normalizePhoneDigits :793 / normalizeLidSafe,
// so the resolver stays pure and unit-testable without loading main.js).
const _BN_DIGITS_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });
function _toEnglishDigits(str = '') {
    return String(str || '').replace(/[০-৯]/g, (d) => _BN_DIGITS_MAP[d] || d);
}
function _normalizePhoneDigits(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = _toEnglishDigits(str).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}
function _normalizeLidSafe(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}
// v5.0 (B2) — the live bot JID carries a device suffix (`:47@...`) while
// the quoted participant is bare (or `@lid`); compare normalized digits
// (or normalized LIDs) on BOTH sides, never the raw strings.
function _sameBotJid(a = '', b = '') {
    const pa = _normalizePhoneDigits(a);
    const pb = _normalizePhoneDigits(b);
    if (pa && pb) return pa === pb;
    const la = _normalizeLidSafe(a);
    const lb = _normalizeLidSafe(b);
    return Boolean(la && la === lb);
}

// v5.0 (B4) — persistent menu-number map (JSON file, NOT SQLite — see
// lib/menuNumberMapStore.js). The in-memory map stays the hot cache;
// every register writes through, and the file is restored at load so a
// restart inside the map TTL keeps the fast map path. Best-effort only:
// a failed persist never breaks sending a menu.
const menuNumberMapStore = (() => {
    try { return require('../lib/menuNumberMapStore'); } catch { return null; }
})();
(function _restoreMenuMapFromStore() {
    try {
        if (!menuNumberMapStore || typeof menuNumberMapStore.loadMenuMap !== 'function') return;
        const now = Date.now();
        for (const m of menuNumberMapStore.loadMenuMap()) {
            if (now - Number(m.ts) > MENU_MAP_TTL_MS) continue; // map TTL still applies
            const entries = new Map();
            for (const [n, trigger] of (m.entries || [])) {
                if (Number.isFinite(Number(n)) && Number(n) >= 1 && trigger) entries.set(Number(n), String(trigger));
            }
            if (entries.size) _menuMap.set(m.id, { chatId: String(m.chatId || ''), entries, ts: Number(m.ts) });
        }
        while (_menuMap.size > MENU_MAP_MAX) _menuMap.delete(_menuMap.keys().next().value);
    } catch {}
})();

function _pruneMenuMap(now = Date.now()) {
    for (const [id, rec] of _menuMap) {
        if (now - rec.ts > MENU_MAP_TTL_MS) _menuMap.delete(id);
    }
    while (_menuMap.size > MENU_MAP_MAX) {
        _menuMap.delete(_menuMap.keys().next().value);
    }
}

function registerMenuMessage(sentMsgId, chatId, numbered) {
    const id = String(sentMsgId || '');
    if (!id || !Array.isArray(numbered) || !numbered.length) return false;
    const entries = new Map();
    for (const row of numbered) {
        const n = Number(row && row.n);
        const trigger = String((row && row.cmd) || '').trim().replace(/^\./, '').split(/\s+/)[0] || '';
        if (Number.isFinite(n) && n >= 1 && trigger) entries.set(n, trigger);
    }
    if (!entries.size) return false;
    _pruneMenuMap();
    _menuMap.set(id, { chatId: String(chatId || ''), entries, ts: Date.now() });
    _pruneMenuMap();
    // v5.0 (B4) — write through to the persistent JSON store (best-effort).
    try {
        menuNumberMapStore?.upsertMenu?.({
            id,
            chatId: String(chatId || ''),
            entries: [...entries.entries()],
            ts: _menuMap.get(id).ts
        });
    } catch {}
    return true;
}

// v5.0 (B1) — bare number, ASCII or Bengali digits: ১২ / 12 / 01 match;
// 12abc / 1.5 / 1234 do not. (main.js §8 mirrors this via toEnglishDigits.)
function isMenuNumberReplyText(text) {
    return /^\d{1,3}$/.test(_toEnglishDigits(String(text || '').trim()));
}

// Unwrap viewOnce/ephemeral layers around a quoted message and read its
// text. The interactive menu body lives in interactiveMessage.body.text;
// the plain-text fallback carries header + body + footer.
function _unwrapQuoted(q) {
    let m = q || null;
    for (let i = 0; i < 6 && m; i++) {
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        break;
    }
    return m;
}

function extractQuotedMenuText(quotedMessage) {
    try {
        const m = _unwrapQuoted(quotedMessage);
        if (!m) return '';
        if (typeof m.conversation === 'string') return m.conversation;
        if (typeof m.extendedTextMessage?.text === 'string') return m.extendedTextMessage.text;
        if (typeof m.imageMessage?.caption === 'string') return m.imageMessage.caption;
        if (typeof m.videoMessage?.caption === 'string') return m.videoMessage.caption;
        const im = m.interactiveMessage;
        if (im) {
            if (typeof im.body?.text === 'string') return im.body.text;
            if (typeof im.header?.title === 'string') return im.header.title;
        }
        return '';
    } catch { return ''; }
}

// Parse `*NN* ▸ .trigger` rows out of a quoted menu body (marker-text
// fallback path — the map is primary). v5.0 — the number token is the bold
// badge `*NN*` (zero backticks); the legacy `` `NN` `` token and the
// legacy `NN.` token are still tolerated, so menus quoted from before
// the v5.0 format change still resolve. The legacy string-branch row
// (`01.` .ping — no backticks/bullet around the command) also matches.
function parseNumberedRowsFromText(text) {
    const out = new Map();
    const s = String(text || '');
    const re = /(?:\*|`)(\d{1,3})\.?(?:\*|`)?\s*[▸›➤•]?\s*`?\.?([A-Za-z0-9_-]+)`?/g;
    let m;
    while ((m = re.exec(s)) !== null) {
        const n = Number(m[1]);
        if (n >= 1 && !out.has(n)) out.set(n, m[2]);
    }
    return out;
}

// Issue C — resolve a bare-number reply to a menu.
// Returns { trigger, total, via } | { outOfRange: true, total } | null
// (null = fall through to the normal §8 flow). Identification needs ALL
// of: bare number (checked by the caller), a reply with stanzaId, the
// quoted message is the bot's own menu, quoted-from-bot.
//   (a) Primary — menu map: a stanzaId in the map PROVES the quoted
//       message is a bot-sent menu (only bot-sent ids are registered).
//       v5.0 (B3) — an entry that is IN the map but expired is deleted
//       and falls through to (b) below (it used to return null outright,
//       so an old-but-quoted menu could never resolve).
//   (b) Marker-text fallback — the quoted text itself is the menu
//       (hint line or the small-caps 'ᴄᴏᴍᴍᴀɴᴅ ɪɴᴅᴇx' header). This path
//       REQUIRES the quoted-from-bot check (participant == bot JID —
//       compared NORMALIZED, v5.0 B2 — or fromMe), and parses the numbers
//       out of the quoted text itself, so it also works after a restart
//       (map is in-memory).
function resolveMenuNumberReply({ stanzaId, quotedMessage, quotedParticipant = '', quotedFromMe = false, botJid = '', number, now = Date.now() } = {}) {
    const n = Number(number);
    if (!Number.isFinite(n) || n < 1) return null;
    const id = String(stanzaId || '');
    const rec = id ? _menuMap.get(id) : null;
    if (rec) {
        if (now - rec.ts > MENU_MAP_TTL_MS) {
            // v5.0 (B3) — expired: delete and CONTINUE to fallback (b),
            // do not return null.
            _menuMap.delete(id);
        } else {
            const total = rec.entries.size ? Math.max(...rec.entries.keys()) : 0;
            const trigger = rec.entries.get(n);
            if (trigger) return { trigger, total, via: 'map' };
            return { outOfRange: true, total };
        }
    }
    const fromBot = quotedFromMe === true || (String(botJid || '') !== '' && _sameBotJid(quotedParticipant, botJid));
    if (!fromBot) return null;
    const text = extractQuotedMenuText(quotedMessage);
    if (!text) return null;
    const isMenu = text.includes(MENU_NUMBER_HINT) || text.includes('ᴄᴏᴍᴍᴀɴᴅ ɪɴᴅᴇx');
    if (!isMenu) return null;
    const rows = parseNumberedRowsFromText(text);
    if (!rows.size) return null;
    const total = Math.max(...rows.keys());
    const trigger = rows.get(n);
    if (trigger) return { trigger, total, via: 'quoted-text' };
    return { outOfRange: true, total };
}

// Issue C — registry perm for a trigger ('any' when unknown). The tier
// gate reads this BEFORE execMod (execMod enforces no tier itself).
function getMenuTriggerPerm(trigger) {
    try {
        const reg = getRegistryCached();
        const bare = String(trigger || '').replace(/^\./, '').split(/\s+/)[0] || '';
        const e = reg && typeof reg.get === 'function' ? reg.get('.' + bare) : null;
        return e && typeof e.perm === 'string' ? e.perm : 'any';
    } catch { return 'any'; }
}

// Issue C — tier gate, pure + unit-tested. main.js passes the live flags.
// Owner/fromMe always pass (owner == the bot's own account here).
function isMenuTriggerAllowed(perm, { isVerifiedOwner = false, isFromMe = false, isGroup = false, isSenderAdmin = false, isBotAdmin = false } = {}) {
    if (isVerifiedOwner || isFromMe) return true;
    switch (perm) {
        case 'owner': return false;
        case 'admin': return Boolean(isGroup && isSenderAdmin);
        case 'bot-admin': return Boolean(isGroup && isBotAdmin);
        case 'any':
        default: return true;
    }
}

function resetMenuMapForTests() {
    _menuMap.clear();
    try { menuNumberMapStore?.clearMenuMapStore?.(); } catch {}
    return true;
}

function setMenuMapStorePathForTests(p) {
    try { menuNumberMapStore?.setStorePathForTests?.(p); } catch {}
    return true;
}

function menuMapSizeForTests() {
    return _menuMap.size;
}

function getTotalCommandCount(sock = null) {
    // HF7 (Step 1 §1.4) — LIVE registry count, not the menu-entry sum
    // (76). getMainDiagnosticsCached(sock) (line ~105, S4-পিন করা
    // require.cache প্যাটার্ন) → getRouterDiagnostics(sock).liveTriggers =
    // |KNOWN_BUILTIN ∪ resolvable files| + textmaker styles.
    // Diagnostics না পেলে (standalone লোড) মেগা-ল্যান্ডিং রেজিস্ট্রি
    // স্ক্যান, তারপর পুরনো menu-sum fallback।
    try {
        const rDiag = getMainDiagnosticsCached(sock);
        if (rDiag && Number.isFinite(rDiag.liveTriggers) && rDiag.liveTriggers > 0) {
            return rDiag.liveTriggers;
        }
    } catch { /* fallback below */ }
    // মেগা-ল্যান্ডিং — রেজিস্ট্রির লাইভ গণনা (২৭৬ ফাইল); রেজিস্ট্রি না পেলে
    // স্ট্যাটিক ক্যাটালগের যোগফল (আগের আচরণ)।
    try {
        const reg = getRegistryCached();
        if (reg && typeof reg.list === 'function') {
            const n = reg.list().length;
            if (n > 0) return n;
        }
    } catch {}
    let count = 0;
    for (const [key, cat] of Object.entries(MENU_CATEGORIES)) {
        if (key !== 'all' && Array.isArray(cat.commands)) count += cat.commands.length;
    }
    return count;
}

// v5.0 — dynamic sub-sections (MENU-REDESIGN-SPEC.md v2 §3d/§3f): the old
// single "✨ নতুন কমান্ড" wall (263 rows, wrong name — they are not new,
// just uncatalogued) splits into the registry's 12 real categories.
// Titles/subtitles/icons are fixed per the spec table; ORDER is largest
// first by LIVE shown count (re-derived at render time); every section
// icon is unique across all 21 sections (9 curated + 12 dynamic).
const DYNAMIC_SUBSECTIONS = Object.freeze([
    { category: 'group', icon: '🛡️', title: 'GROUP COMMANDS', subtitle: 'গ্রুপ শিল্ড ও অ্যাডমিন' },
    { category: 'tools', icon: '🛠️', title: 'TOOLS & UTILITIES', subtitle: 'দৈনন্দিন টুলবক্স' },
    { category: 'smart', icon: '🧠', title: 'SMART & AI', subtitle: 'AI চ্যাট, ভয়েস ও অটো-মোড' },
    { category: 'games', icon: '🎲', title: 'GAMES & FUN', subtitle: 'গ্রুপ গেম ও আড্ডা' },
    { category: 'owner', icon: '🔐', title: 'OWNER & SECURITY', subtitle: 'ওনার কন্ট্রোল' },
    { category: 'sticker', icon: '🖼️', title: 'STICKER & IMAGE', subtitle: 'স্টিকার ও ফটো স্টুডিও' },
    { category: 'media', icon: '🎵', title: 'MEDIA & DOWNLOAD', subtitle: 'গান, ভিডিও ও ডাউনলোডার' },
    { category: 'search', icon: '🔍', title: 'SEARCH & INFO', subtitle: 'সার্চ, তথ্য ও অনুবাদ' },
    { category: 'core', icon: '⚙️', title: 'CORE', subtitle: 'বটের মূল কমান্ড' },
    { category: 'anime', icon: '🌸', title: 'ANIME', subtitle: 'অ্যানিমে ছবি ও স্টিকার' },
    { category: 'system', icon: '🖥️', title: 'SYSTEM', subtitle: 'সেশন, লগ ও আপডেট' },
    { category: 'effects', icon: '🎭', title: 'EFFECTS', subtitle: 'টেক্সট ইফেক্ট ও লোগো' }
]);

// v5.0 — group shown dynamic entries into the 12 sub-sections above and
// render each with the shared section builder (numbering continues from
// startIndex across all sections). Returns { sections, numbered, nextIndex }.
// A category outside the 12 still renders under a fallback heading —
// never dropped silently.
function buildDynamicMenuSections(dyn, startIdx, prefix, buildSection) {
    const byCat = new Map();
    for (const e of Array.isArray(dyn) ? dyn : []) {
        const c = String(e.category || 'tools');
        if (!byCat.has(c)) byCat.set(c, []);
        byCat.get(c).push({ cmd: String(e.name || '').replace(/^\./, ''), desc: e.descBengali || '' });
    }
    const groups = DYNAMIC_SUBSECTIONS
        .map((s) => ({ ...s, rows: byCat.get(s.category) || [] }))
        .filter((g) => g.rows.length > 0);
    for (const [c, rows] of byCat) {
        if (!DYNAMIC_SUBSECTIONS.some((s) => s.category === c)) {
            groups.push({ category: c, icon: '📦', title: String(c).toUpperCase(), subtitle: 'আরো কমান্ড', rows });
        }
    }
    groups.sort((a, b) => b.rows.length - a.rows.length);
    const sections = [];
    const numbered = [];
    let idx = Number(startIdx) || 1;
    for (const g of groups) {
        const built = buildSection(`${g.icon} ${g.title}`, g.rows, idx, prefix, `${g.subtitle} • ${toBnDigits(g.rows.length)}টি`);
        sections.push(built.text);
        numbered.push(...built.numbered);
        idx = built.nextIndex;
    }
    return { sections, numbered, nextIndex: idx };
}

function buildPopupSections(prefix, botTitle) {
    // v5.0 — count badges: every popup row carries its live row count
    // (`subtitle • Nটি`); the FULL INDEX row carries the total rendered
    // rows (static + dynamic, live — never hardcoded).
    let totalRows = 0;
    try {
        for (const cat of Object.values(MENU_CATEGORIES)) {
            if (Array.isArray(cat.commands)) totalRows += cat.commands.length;
        }
        totalRows += getDynamicRegistryEntries().length;
    } catch {}
    const rows = Object.values(MENU_CATEGORIES).map((cat) => {
        const n = Array.isArray(cat.commands) ? cat.commands.length : totalRows;
        return {
            header: '',
            title: `${cat.icon} ${toSmallCaps(cat.title)}`,
            description: `${cat.subtitle} • ${toBnDigits(n)}টি`,
            id: `${prefix}menu ${cat.id}`
        };
    });

    return [{
        title: `⚡ ${botTitle} • কমান্ড ক্যাটাগরি`,
        highlight_label: 'ULTRA HUB',
        rows
    }];
}

async function helpCommand(sock, chatId, message, explicitArgs = '') {
    const p = settings.prefix || '.';
    const th = typeof getActiveTheme === 'function'
        ? getActiveTheme()
        : { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦', cmdBullet: '▸' };

    const liveId = typeof mayaCore.getLiveIdentity === 'function'
        ? mayaCore.getLiveIdentity()
        : {
            botName: settings.botName || 'Ishak Ai',
            assistantName: settings.assistantName || 'Ishak Ai',
            ownerName: settings.ownerDisplayName || 'প্রাইম মনির'
        };

    const botName = liveId.botName || 'Ishak Ai';
    const asstName = liveId.assistantName || 'Ishak Ai';
    const ownerName = liveId.ownerName || 'প্রাইম মনির';
    const botTitle = toSmallCaps(botName);
    const verClean = String(settings.version || '2.2.0-ULTRA').replace(/^v/i, '');
    const apiMode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';
    // Issue G + K — ফুটার একটাই ব্র্যান্ডিং: Powered by PRIME MONIR।
    const footer = MENU_FOOTER;
    const timeInfo = getDhakaTimeInfo();
    // F-04 — pushName escape (alive.js ITEM 6-প্যাটার্ন): নামে * _ ` থাকলে কার্ড ভাঙে।
    const escapeMarkdown = typeof buttonEngine.escapeMarkdown === 'function'
        ? buttonEngine.escapeMarkdown
        : (s) => String(s ?? '').replace(/([\\*_`~])/g, '\\$1');
    const userName = escapeMarkdown(String(message?.pushName || 'Friend').slice(0, 22));

    const rDiag = getMainDiagnosticsCached(sock);
    const liveModeText = rDiag
        ? (rDiag.publicMode ? 'PUBLIC' : 'PRIVATE')
        : String(settings.commandMode || 'public').toUpperCase();

    const rawArg = extractQueryArg(message, explicitArgs);
    const firstWord = rawArg.split(/\s+/)[0]?.toLowerCase() || '';
    const catKey = CATEGORY_ALIASES[firstWord] || '';

    // Issue K — formatter ON: প্রিমিয়াম (divider-boxed) সেকশন; OFF: legacy থিম ফ্রেম।
    const buildSection = formatterEnabled() ? buildPremiumMenuSection : buildCommandSection;

    try {
        // ক) নির্দিষ্ট ক্যাটাগরি ভিউ
        if (catKey && catKey !== 'all' && MENU_CATEGORIES[catKey]) {
            const cat = MENU_CATEGORIES[catKey];
            const sec = buildSection(`${cat.icon} ${cat.title}`, cat.commands, 1, p, `${cat.subtitle} • ${toBnDigits(cat.commands.length)}টি`);
            // Issue G — '💡 অন্য ক্যাটাগরি…' হিন্ট বাদ: 📋 বাটনই একই কাজ
            // করে; নম্বর-হিন্টই শেষ লাইন।
            const body = [
                `${sec.text}`,
                '',
                MENU_NUMBER_HINT
            ].join('\n');

            // Issue C — register the sent menu id -> numbered triggers.
            const _sentCat = await sendInteractiveCard(sock, chatId, {
                body,
                footer,
                headerTitle: `${botTitle} • ${cat.title}`,
                headerSubtitle: `${cat.icon} ${cat.subtitle}`,
                headerType: 'image',
                useVerifiedQuote: true,
                buttons: [
                    { text: '📋 ᴏᴛʜᴇʀ ᴄᴀᴛᴇɢᴏʀʏ', type: 'single_select', sections: buildPopupSections(p, botTitle) },
                    { text: '🏠 ᴍᴀɪɴ ᴍᴇɴᴜ', id: `${p}m`, type: 'quick_reply' },
                    { text: '⚡ ᴀʟɪᴠᴇ', id: `${p}a`, type: 'quick_reply' },
                    { text: '👑 ᴏᴡɴᴇʀ', id: `${p}o`, type: 'quick_reply' }
                ],
                quoted: message
            });
            try { registerMenuMessage(_sentCat?.key?.id, chatId, sec.numbered); } catch {}
            return;
        }

        // খ) স্মার্ট ইনলাইন কমান্ড সার্চ (.m <যেকোনো শব্দ>)
        if (rawArg && !catKey) {
            const hits = searchInlineCommands(rawArg, p);
            if (hits.length) {
                const sec = buildSection(`🔍 SEARCH: ${rawArg.toUpperCase()}`, hits, 1, p, `${toBnDigits(hits.length)}টি ফলাফল`);
                // Issue C — register the sent menu id -> numbered triggers.
                const _sentSearch = await sendInteractiveCard(sock, chatId, {
                    body: `${sec.text}\n\n💡 বিস্তারিত গাইড পেতে লিখো: ${p}cmdhelp ${rawArg}\n\n${MENU_NUMBER_HINT}`,
                    footer,
                    headerTitle: `${botTitle} • COMMAND FINDER`,
                    headerSubtitle: `🔍 ${hits.length} MATCHES FOUND`,
                    headerType: 'image',
                    buttons: [
                        { text: '📋 ᴀʟʟ ᴄᴀᴛᴇɢᴏʀɪᴇꜱ', type: 'single_select', sections: buildPopupSections(p, botTitle) },
                        { text: '🏠 ᴍᴀɪɴ ᴍᴇɴᴜ', id: `${p}m`, type: 'quick_reply' }
                    ],
                    quoted: message
                });
                try { registerMenuMessage(_sentSearch?.key?.id, chatId, sec.numbered); } catch {}
                return;
            }
            if (typeof ownerAgentMod?.findCommandAdvice === 'function') {
                const advice = ownerAgentMod.findCommandAdvice(rawArg);
                if (advice) {
                    await sock.sendMessage(chatId, { text: advice }, { quoted: message });
                    return;
                }
            }
        }

        // গ) .menu all — কমপ্যাক্ট ফুল ইনডেক্স
        if (catKey === 'all') {
            // Issue G — একটাই টাইটেল (headerTitle-এ FULL INDEX থাকে);
            // ENGINE সারিতে আর সংখ্যা নেই (সংখ্যা একবারই — headerSubtitle-এ)।
            // v5.0 — header card divider 18 (≤18-char নিয়ম)।
            const headerFrame = buildHelpFrame(`${asstName}`, buildFullIndexHeaderRows({
                asstName, verClean, ownerName, apiMode, runtimeLabel: getRuntimeLabel()
            }), 18);

            const sections = [];
            let idx = 1;
            // Issue C — merge every section's numbered rows for the menu map.
            const _allNumbered = [];
            for (const key of ['shortcuts', 'group', 'smart', 'owner', 'media', 'tools', 'sticker', 'textmaker', 'games']) {
                const cat = MENU_CATEGORIES[key];
                // Issue B — pass the {cmd,desc} objects, not bare strings:
                // mapping to c.cmd dropped the hand-written Bengali descs.
                const built = buildSection(`${cat.icon} ${cat.title}`, cat.commands, idx, p, `${cat.subtitle} • ${toBnDigits(cat.commands.length)}টি`);
                sections.push(built.text);
                _allNumbered.push(...built.numbered);
                idx = built.nextIndex;
            }

            // v5.0 — রেজিস্ট্রি-ড্রিভেন কমান্ড এখন 12 ক্যাটাগরি সাব-সেকশনে
            // (DYNAMIC_SUBSECTIONS — সবচেয়ে বড় আগে, সংখ্যা লাইভ); পুরোনো
            // একটাই "✨ নতুন কমান্ড" সেকশন বাদ।
            try {
                const _dyn = getDynamicRegistryEntries();
                if (_dyn.length) {
                    const _shown = _dyn.slice(0, DYNAMIC_MENU_CAP);
                    const _built = buildDynamicMenuSections(_shown, idx, p, buildSection);
                    sections.push(..._built.sections);
                    _allNumbered.push(..._built.numbered);
                    idx = _built.nextIndex;
                    if (_dyn.length > DYNAMIC_MENU_CAP) sections.push(`আরো ${toBnDigits(_dyn.length - DYNAMIC_MENU_CAP)}টি কমান্ড — ${p}m <শব্দ> দিয়ে খুঁজুন।`);
                }
            } catch {}

            // Issue C — the number-reply hint is the LAST line of the menu
            // body (also the machine marker for the quoted-text fallback).
            // It sits AFTER buildFullIndexBody so it is never folded away
            // by Read More.
            const body = buildFullIndexBody(headerFrame, sections) + `\n\n${MENU_NUMBER_HINT}`;
            // v5.0 integration — headerSubtitle shows the RENDERED row count
            // (_allNumbered.length, 343), not the registry count (300):
            // the subtitle must describe THIS menu, whose body has 343 rows.
            const _sentAll = await sendInteractiveCard(sock, chatId, {
                body,
                footer,
                headerTitle: `${botTitle} • FULL INDEX`,
                headerSubtitle: `📚 ${_allNumbered.length} ${toSmallCaps('COMMANDS')}`,
                headerType: 'image',
                useVerifiedQuote: true,
                buttons: [
                    { text: '📋 ᴄᴀᴛᴇɢᴏʀɪᴇꜱ', type: 'single_select', sections: buildPopupSections(p, botTitle) },
                    { text: '⚡ ᴀʟɪᴠᴇ', id: `${p}a`, type: 'quick_reply' },
                    { text: '🚀 ᴘɪɴɢ', id: `${p}p`, type: 'quick_reply' },
                    { text: '👑 ᴏᴡɴᴇʀ', id: `${p}o`, type: 'quick_reply' }
                ],
                quoted: message
            });
            try { registerMenuMessage(_sentAll?.key?.id, chatId, _allNumbered); } catch {}
            return;
        }

        // ঘ) মেইন হোম মেনু (.menu / .m) — আসল ব্যানার + থিমড কার্ড + প্রো শর্টকি
        // Issue K — Info কার্ড: সব মান লাইভ (buildHomeInfoRows)। টাইটেল
        // একটাই (headerTitle-এ HUB থাকে)।
        const homeFrame = buildHelpFrame(`${asstName}`, buildHomeInfoRows({
            greetingLine: `${timeInfo.greetEmoji} *${toSmallCaps(timeInfo.greeting)}, ${userName}!*`,
            asstName, verClean, ownerName, apiMode, prefix: p,
            ramGauge: buildCompactRamGauge(),
            uptime: formatUptime(),
            timeInfo, liveModeText,
            totalCount: getTotalCommandCount(sock),
            runtimeLabel: getRuntimeLabel()
        }));

        // Issue G — হোম মেনু একই অ্যাকশন তিনবার প্রম্পট করত (`.m <শব্দ>` টিপ,
        // `👇 সব N কমান্ড…` লাইন, 📋 বাটন) — এখন শুধু 📋 বাটন। টিপ লাইন
        // দুটো বাদ। Issue G + K — এক মেসেজে এক ডিভাইডার ভাষা: formatter
        // ON-এ quickHighlights-ও ━-ভাষায় (হোম কার্ডের মতো), OFF-এ আগের
        // থিম ফ্রেম।
        const quickHighlights = formatterEnabled() ? [
            `${mayaFormatter.divider()}`,
            `⚡ *${toSmallCaps('FAST PRO SHORTKEYS')}*`,
            `▸ ${p}dl <লিংক> • ${p}pl <গান> • ${p}vd <ভিডিও>`,
            `▸ ${p}vv / ${p}v2 / ${p}vv last — ৬-লেয়ার View-Once ভল্ট`,
            `▸ ${p}t (টুলবক্স) • ${p}dash (ড্যাশবোর্ড) • ${p}bots (সেশন)`,
            `▸ *Tip:* যেকোনো চ্যাটে *"${asstName}"* ডাকলেই তাৎক্ষণিক সাড়া!`,
            `${mayaFormatter.divider()}`
        ].join('\n') : [
            `${th.topLeft} ⚡ *${toSmallCaps('FAST PRO SHORTKEYS')}*`,
            `${th.side} ${th.cmdBullet} ${p}dl <লিংক> • ${p}pl <গান> • ${p}vd <ভিডিও>`,
            `${th.side} ${th.cmdBullet} ${p}vv / ${p}v2 / ${p}vv last — ৬-লেয়ার View-Once ভল্ট`,
            `${th.side} ${th.cmdBullet} ${p}t (টুলবক্স) • ${p}dash (ড্যাশবোর্ড) • ${p}bots (সেশন)`,
            `${th.side} ${th.cmdBullet} *Tip:* যেকোনো চ্যাটে *"${asstName}"* ডাকলেই তাৎক্ষণিক সাড়া!`,
            th.bot
        ].join('\n');

        await sendInteractiveCard(sock, chatId, {
            body: `${homeFrame}\n\n${quickHighlights}`,
            footer,
            headerTitle: `${botTitle} HUB`,
            headerSubtitle: `⚡ ${toSmallCaps('FLAGSHIP SMART STUDIO')}`,
            headerType: 'image',
            useVerifiedQuote: true,
            // BUTTONS-PREMIUM (U16): max 3 quick_reply per card (WhatsApp's
            // reply-button shape — Nobita's 3-chip premium look). The ⚙️
            // settings shortcut left the chips: the command-menu drawer
            // above holds categories (not single commands), so a second
            // drawer would confuse; settings stays reachable via typed
            // `.set` and via the .alive card's "⋯ ᴀʀᴏ" drawer. No ↩
            // prefix, no ALL-CAPS.
            buttons: [
                { text: '📋 ᴄᴏᴍᴍᴀɴᴅ ᴍᴇɴᴜ (10)', type: 'single_select', sections: buildPopupSections(p, botTitle) },
                { text: '⚡ ᴀʟɪᴠᴇ', id: `${p}a`, type: 'quick_reply' },
                { text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ', id: `${p}dash`, type: 'quick_reply' },
                { text: '👑 ᴏᴡɴᴇʀ', id: `${p}o`, type: 'quick_reply' }
            ],
            quoted: message
        });
    } catch (error) {
        console.error('[HELP] Menu error:', error?.message || 'unknown');
        try {
            await sock.sendMessage(
                chatId,
                { text: `⚡ *${botName} v${verClean}*\nকমান্ড দেখতে লিখো: ${p}m all • ${p}a • ${p}p • ${p}o` },
                { quoted: message }
            );
        } catch {}
    }
}

module.exports = helpCommand;
// F4 — frame/body builders exposed for migration-regression tests.
module.exports.buildHelpFrame = buildHelpFrame;
module.exports.buildFullIndexBody = buildFullIndexBody;
module.exports.formatterEnabled = formatterEnabled;
// HF7 — live-count regression tests.
// মেগা-ল্যান্ডিং — ডায়নামিক .help হেল্পার (রেজিস্ট্রি-ড্রিভেন)।
module.exports.searchInlineCommands = searchInlineCommands;
module.exports.getTotalCommandCount = getTotalCommandCount;
module.exports.getDynamicRegistryEntries = getDynamicRegistryEntries;
// Issue B — static catalog pinned by the desc-sweep test.
module.exports.MENU_CATEGORIES = MENU_CATEGORIES;
// v5.0 — dynamic sub-sections (spec §3d) + builder (typography tests).
module.exports.DYNAMIC_SUBSECTIONS = DYNAMIC_SUBSECTIONS;
module.exports.buildDynamicMenuSections = buildDynamicMenuSections;
module.exports.toBnDigits = toBnDigits;
// Issue C — menu-number map + reply-to-run helpers (main.js §8 hook).
module.exports.MENU_NUMBER_HINT = MENU_NUMBER_HINT;
module.exports.MENU_MAP_TTL_MS = MENU_MAP_TTL_MS;
module.exports.isMenuNumberReplyText = isMenuNumberReplyText;
module.exports.registerMenuMessage = registerMenuMessage;
module.exports.resolveMenuNumberReply = resolveMenuNumberReply;
module.exports.extractQuotedMenuText = extractQuotedMenuText;
module.exports.parseNumberedRowsFromText = parseNumberedRowsFromText;
module.exports.getMenuTriggerPerm = getMenuTriggerPerm;
module.exports.isMenuTriggerAllowed = isMenuTriggerAllowed;
module.exports.resetMenuMapForTests = resetMenuMapForTests;
module.exports.setMenuMapStorePathForTests = setMenuMapStorePathForTests;
module.exports.menuMapSizeForTests = menuMapSizeForTests;
// Issue G + K — footer + Info-card row builders (pure, tested).
module.exports.MENU_FOOTER = MENU_FOOTER;
module.exports.DYNAMIC_MENU_CAP = DYNAMIC_MENU_CAP;
module.exports.buildHomeInfoRows = buildHomeInfoRows;
module.exports.buildFullIndexHeaderRows = buildFullIndexHeaderRows;
