// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — Command Registry (Mega-menu M0 prep)
// Metadata-only registry: the SINGLE source of truth for "what commands exist".
//
// What this is NOT:
//   - Not a dispatcher. Dispatch stays in main.js (execMod) and, later,
//     lib/mayaCommandRouter.js (register + permission + pipeline). The router
//     knows HOW a command runs; this registry knows WHAT a command IS
//     (name, aliases, category, Bengali description, usage, permission,
//     hidden). M0 wiring (after the 38 stacked patches land) will feed this
//     registry into help.js (.menu/.m) and into the router; this file alone
//     changes no live behaviour.
//   - Not a loader. It NEVER require()s a command file. Meta is read
//     STATICALLY from source text (see "Metadata convention" below), so
//     scanning 108 files costs a directory read + text parse, no side
//     effects, no Baileys, no node_modules. A broken command file cannot
//     break the scan — it is recorded with resolvable:false.
//
// Metadata convention (per command file — adopt gradually, M1+):
//   module.exports.meta = {
//     name: '.ping',               // optional; default '.' + filename (lowercased)
//     aliases: ['.p'],            // optional; extra trigger spellings
//     category: 'core',           // one of the 12 CATEGORIES ids below
//     descBengali: 'বটের গতি মাপো', // Bengali one-liner for .help (D-6: names English, desc Bengali)
//     usage: '.ping',             // optional; default = name
//     perm: 'any',                // any | owner | admin | bot-admin (same set as mayaCommandRouter)
//     hidden: false               // true = hide from .menu, still searchable (owner-only / arg-level)
//   };
//   The meta object is a PURE object literal: it is evaluated with
//   `new Function('return (' + literal + ')')`. Files are first-party repo
//   code (same trust as require), so this is safe here; a meta literal that
//   fails to evaluate is ignored with a warning, never fatal.
//
// Fallback: files WITHOUT a meta block get their metadata from FALLBACK_META
// (curated defaults for the 270 entries at HEAD 6052151d) or, for brand-new
// files, a generated entry (category 'tools', desc left EMPTY — never
// fabricated from the filename, issue B). Fallback entries are marked
// source:'fallback' so M0 wiring can report which files still need a real
// meta block. Generated files are reported in scan report warnings.
//
// Export-shape probe: scanCommands also runs a STATIC probe that mimics
// main.js execMod's resolution (function export, <name>Command,
// handle<Cap>Command, execute, run, or any *Command key). Files that cannot
// resolve are kept in the registry with resolvable:false + a reason, but are
// EXCLUDED from list()/searchRegistry()/commandsByCategory() — the new menu
// must never advertise a command that answers "module not installed".
// Shadowing (dl.js/song.js — valid exports, intercepted by main.js branches)
// cannot be detected statically; those two are hidden via FALLBACK_META.
//
// Duplicate policy: first entry wins; every later name/alias collision is
// recorded in the scan report's conflicts[] (never silently overwritten).
// scanCommands() returns { registry, report } and never throws for bad files.
//
// Standalone: only node builtins (fs, path). No require of main.js, help.js,
// settings.js, or any command file.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const fs = require('fs');
const path = require('path');

// Plan §4.1 — the 12 categories. Every command belongs to exactly one.
const CATEGORIES = Object.freeze([
    'core', 'owner', 'group', 'smart', 'media', 'sticker',
    'tools', 'search', 'games', 'anime', 'effects', 'system'
]);

const CATEGORY_TITLES = Object.freeze({
    core: 'কোর',
    owner: 'ওনার ও সিকিউরিটি',
    group: 'গ্রুপ নিয়ন্ত্রণ',
    smart: 'Ishak Ai চ্যাট ও ভয়েস',
    media: 'মিডিয়া ও ডাউনলোডার',
    sticker: 'স্টিকার ও ছবি',
    tools: 'ভিউ-ওয়ান্স ও ইউটিলিটি',
    search: 'সার্চ ও তথ্য',
    games: 'গেম ও ফান',
    anime: 'অ্যানিমে',
    effects: 'টেক্সট ইফেক্ট',
    system: 'সিস্টেম ও সেশন'
});

// Same permission set as lib/mayaCommandRouter.js (stage-10 guard).
const PERMISSIONS = Object.freeze(['any', 'owner', 'admin', 'bot-admin']);

// D-6: English command names only.
const NAME_RE = /^\.[a-z0-9-]{1,28}$/;

// main.js refreshAutoDiscovery accepts the same filename rule.
const FILE_RE = /^[a-zA-Z0-9_-]{1,28}$/;

const DEFAULT_CATEGORY = 'tools';
const SEARCH_MAX = 8;

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function normName(raw) {
    if (typeof raw !== 'string') return null;
    const n = raw.trim().toLowerCase();
    const dotted = n.startsWith('.') ? n : '.' + n;
    return NAME_RE.test(dotted) ? dotted : null;
}

function normAliases(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const a of raw) {
        const n = normName(a);
        if (n && !out.includes(n)) out.push(n);
    }
    return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// FALLBACK_META — curated defaults for the 270 commands at HEAD
// 6052151d (key = filename without .js, lowercased). Source of truth until a
// file declares its own module.exports.meta. `hidden` + `note` mark the two
// shadowed files (dl/song — valid exports, main.js intercepts the trigger).
// descBengali lines are short on purpose: .help renders one line per command.
// ─────────────────────────────────────────────────────────────────────────────
const FALLBACK_META = Object.freeze({
    add: { category: 'group', descBengali: 'নম্বর দিয়ে মেম্বার যোগ করো', perm: 'admin' },
    advice: { category: 'games', descBengali: 'এলোমেলো জীবন-উপদেশ দাও' },
    afk: { category: 'group', descBengali: 'নিজেকে AFK হিসেবে চিহ্নিত করো' },
    agecalculator: { category: 'tools', descBengali: 'জন্মতারিখ থেকে বয়স বের করো' },
    ai: { category: 'smart', descBengali: 'Ishak Ai AI-কে প্রশ্ন করো' },
    aicode: { category: 'smart', descBengali: 'AI দিয়ে শুধু কোড লেখাও' },
    aincradhelp: { category: 'group', descBengali: 'রুট ও প্যানেল ফিক্স গাইড' },
    aincradlink: { category: 'group', descBengali: 'অফিসিয়াল ডাউনলোড লিংক' },
    aincradnews: { category: 'group', descBengali: 'অফিসিয়াল আপডেট কার্ড পাঠাও', perm: 'owner' },
    aincradvideo: { category: 'group', descBengali: 'AINCRAD সেটআপ ভিডিও গাইডের লিংক' },
    alive: { category: 'core', descBengali: 'বট লাইভ স্ট্যাটাস', aliases: ['.a'] },
    all: { category: 'group', descBengali: 'গ্রুপের সবাইকে একসাথে ট্যাগ করো' },
    anime: { category: 'anime', descBengali: 'অ্যানিমে ছবি ও স্টিকার', aliases: ['.an'] },
    antibadword: { category: 'group', descBengali: 'খারাপ শব্দ শিল্ড চালু/বন্ধ' },
    antibot: { category: 'group', descBengali: 'অন্য বট শিল্ড চালু/বন্ধ' },
    anticall: { category: 'owner', descBengali: 'অটো কল ব্লকার' },
    antidelete: { category: 'tools', descBengali: 'ডিলিট-হওয়া মেসেজ ধরা' },
    antigst: { category: 'group', descBengali: 'গ্রুপ-স্ট্যাটাস সুরক্ষা চালু/বন্ধ' },
    antilink: { category: 'group', descBengali: 'লিংক শিল্ড চালু/বন্ধ' },
    antistatusmention: { category: 'group', descBengali: 'স্ট্যাটাস-মেনশন শিল্ড চালু/বন্ধ' },
    antitag: { category: 'group', descBengali: 'ট্যাগ শিল্ড চালু/বন্ধ' },
    antivirtex: { category: 'group', descBengali: 'ভাইরাস-টেক্সট শনাক্তকরণ চালু/বন্ধ' },
    apk: { category: 'media', descBengali: 'APK খুঁজে ডাউনলোড করো' },
    'approve-all': { category: 'group', descBengali: 'সব জয়েন-রিকোয়েস্ট অনুমোদন করো', perm: 'admin' },
    attp: { category: 'sticker', descBengali: 'অ্যানিমেটেড টেক্সট স্টিকার' },
    autodl: { category: 'smart', descBengali: 'লিংক পেলেই অটো-ডাউনলোড চালু/বন্ধ' },
    autoreact: { category: 'smart', descBengali: 'ওনারের মেসেজে অটো-রিঅ্যাকশন' },
    autoread: { category: 'smart', descBengali: 'অটো-রিড চালু/বন্ধ' },
    autorise: { category: 'smart', descBengali: 'arise লিখলে Ishak Ai জেগে ওঠে' },
    autostatus: { category: 'smart', descBengali: 'অটো-স্ট্যাটাস দেখা চালু/বন্ধ' },
    autotyping: { category: 'smart', descBengali: 'অটো-টাইপিং চালু/বন্ধ' },
    ava: { category: 'tools', descBengali: 'কারো প্রোফাইল ছবি দেখাও' },
    ban: { category: 'group', descBengali: 'মেম্বার ব্যান করো' },
    base64: { category: 'tools', descBengali: 'লেখা থেকে Base64 কোড বানাও' },
    base64decode: { category: 'tools', descBengali: 'Base64 কোড থেকে লেখা বের করো' },
    bazar: { category: 'tools', descBengali: 'বাজারের দামের বোর্ড দেখো' },
    bible: { category: 'search', descBengali: 'বাইবেলের পদ খুঁজে দেখাও' },
    bijoy: { category: 'tools', descBengali: 'বাংলা ক্যালেন্ডারের তারিখ দেখো' },
    block: { category: 'owner', descBengali: 'নম্বর ব্লক করো', perm: 'owner' },
    book: { category: 'search', descBengali: 'বই খুঁজে তথ্য দেখাও' },
    botname: { category: 'owner', descBengali: 'বটের প্রোফাইল নাম বদলাও', perm: 'owner' },
    brat: { category: 'sticker', descBengali: 'brat-স্টাইলে ছবি/স্টিকার বানাও' },
    bratvid: { category: 'sticker', descBengali: 'লেখা থেকে Brat-স্টাইল ভিডিও বানাও' },
    calc: { category: 'tools', descBengali: 'নিরাপদ ক্যালকুলেটর — হিসাব করো' },
    callprivacy: { category: 'owner', descBengali: 'কে কল করতে পারবে সেট করো', perm: 'owner' },
    canvas: { category: 'sticker', descBengali: 'ছবিতে থিম-কার্ড বানাও' },
    caption: { category: 'games', descBengali: 'ক্যাপশন প্রতিযোগিতা খেলো' },
    carbon: { category: 'smart', descBengali: 'কোডের সুন্দর ছবি বানাও' },
    catfact: { category: 'games', descBengali: 'এলোমেলো বিড়াল-তথ্য জানো' },
    channelid: { category: 'tools', descBengali: 'চ্যানেল লিংক থেকে ID বের করো' },
    char: { category: 'smart', descBengali: 'এই চ্যাটে Ishak Ai-এর চরিত্র বদলাও' },
    character: { category: 'smart', descBengali: 'ক্যারেক্টার কার্ড বানাও' },
    chat: { category: 'smart', descBengali: 'প্রসঙ্গ মনে রাখা AI চ্যাট করো' },
    chatbot: { category: 'smart', descBengali: 'চ্যাটবট চালু/বন্ধ ও সেটিংস' },
    checkid: { category: 'tools', descBengali: 'গ্রুপ-ইনভাইট লিংক যাচাই করো' },
    clear: { category: 'core', descBengali: 'চ্যাটের মেসেজ পরিষ্কার করো' },
    clearsession: { category: 'system', descBengali: 'সেশন ডেটা পরিষ্কার করো' },
    cleartmp: { category: 'system', descBengali: 'টেম্প ফাইল পরিষ্কার করো' },
    close: { category: 'group', descBengali: 'গ্রুপ বন্ধ করো (শুধু অ্যাডমিন লিখবে)', perm: 'admin' },
    codegen: { category: 'smart', descBengali: 'প্রম্পট থেকে কোড বানাও' },
    compliment: { category: 'games', descBengali: 'প্রশংসা পাঠাও' },
    country: { category: 'search', descBengali: 'দেশের তথ্য জানো' },
    couplepp: { category: 'anime', descBengali: 'অ্যানিমে কাপল প্রোফাইল ছবি নাও' },
    creategroup: { category: 'owner', descBengali: 'নতুন WhatsApp গ্রুপ তৈরি করো', perm: 'owner' },
    cw: { category: 'tools', descBengali: 'পুরো ওয়েবসাইট ZIP হিসেবে নাও' },
    daak: { category: 'tools', descBengali: 'সময়মতো কল-ব্যাক মনে করিয়ে দাও' },
    dare: { category: 'games', descBengali: 'ডেয়ার চ্যালেঞ্জ নাও' },
    delete: { category: 'group', descBengali: 'মেসেজ ডিলিট করো' },
    demote: { category: 'group', descBengali: 'অ্যাডমিন থেকে সরাও' },
    demoteall: { category: 'group', descBengali: 'সব অ্যাডমিনকে সাধারণ মেম্বার করো', perm: 'admin' },
    disappearing: { category: 'group', descBengali: 'ডিসঅ্যাপিয়ারিং মেসেজ টাইমার সেট করো', perm: 'admin' },
    dl: { category: 'media', descBengali: 'ইউনিভার্সাল ডাউনলোডার', hidden: true, note: 'SHADOWED — .dl main.js handleUniversalDownload-এ যায়, dl.js কখনো চলে না' },
    effect: { category: 'effects', descBengali: '৩০টি টেক্সট ইফেক্ট প্রয়োগ করো' },
    eightball: { category: 'games', descBengali: 'ম্যাজিক 8-বল — প্রশ্ন করো' },
    emojimix: { category: 'sticker', descBengali: 'দুটি ইমোজি মিক্স করো' },
    encrypt: { category: 'tools', descBengali: 'JavaScript কোড হালকা লুকাও' },
    facebook: { category: 'media', descBengali: 'ফেসবুক ভিডিও ডাউনলোড', aliases: ['.fb'] },
    fact: { category: 'games', descBengali: 'মজার ফ্যাক্ট জানো' },
    fancy: { category: 'effects', descBengali: 'লেখা স্টাইল বদলাও (ইউনিকোড)' },
    fetch: { category: 'tools', descBengali: 'পাবলিক URL থেকে লেখা আনো' },
    flirt: { category: 'games', descBengali: 'ফ্লার্ট লাইন পাঠাও' },
    foreigners: { category: 'group', descBengali: 'বিদেশি নম্বর খুঁজে সরাও', perm: 'admin' },
    forward: { category: 'tools', descBengali: 'মেসেজ অন্য চ্যাটে ফরওয়ার্ড করো' },
    freefire: { category: 'games', descBengali: 'Free Fire কাস্টম রুম আয়োজন করো' },
    gan: { category: 'games', descBengali: 'বাংলা গানের লিরিক-কুইজ খেলো' },
    gctools: { category: 'group', descBengali: 'গ্রুপ-টুলবক্স (৪ কাজ একসাথে)' },
    gdrive: { category: 'smart', descBengali: 'Google Drive ফাইলের তথ্য দেখাও' },
    getpn: { category: 'smart', descBengali: 'JID থেকে ফোন নম্বর বের করো' },
    gif: { category: 'media', descBengali: 'GIF খুঁজে পাঠাও' },
    gitclone: { category: 'tools', descBengali: 'GitHub রিপো ZIP ডাউনলোড করো' },
    github: { category: 'search', descBengali: 'GitHub রিপো/ইউজার খুঁজো' },
    golpo: { category: 'games', descBengali: 'দলগত গল্প লেখো' },
    goodbye: { category: 'group', descBengali: 'বিদায় মেসেজ সেট করো' },
    goodnight: { category: 'games', descBengali: 'গুডনাইট শুভেচ্ছা পাঠাও' },
    google: { category: 'search', descBengali: 'ওয়েব সার্চ করো' },
    gpp: { category: 'group', descBengali: 'গ্রুপের প্রোফাইল ছবি বদলাও', perm: 'admin' },
    groq: { category: 'smart', descBengali: 'Groq AI-কে সরাসরি প্রশ্ন করো' },
    group: { category: 'group', descBengali: 'গ্রুপ সেটিংসের একক হাব' },
    groupadd: { category: 'owner', descBengali: 'কে গ্রুপে অ্যাড করতে পারবে সেট করো', perm: 'owner' },
    groupinfo: { category: 'group', descBengali: 'গ্রুপের তথ্য দেখো' },
    groupmanage: { category: 'group', descBengali: 'গ্রুপ নাম/বর্ণনা/ছবি বদলাও' },
    groupmeta: { category: 'group', descBengali: 'গ্রুপের নাম/বর্ণনা/এডিট-লক বদলাও', perm: 'admin' },
    groups: { category: 'owner', descBengali: 'বট যেসব গ্রুপে আছে তার তালিকা', perm: 'owner' },
    grules: { category: 'group', descBengali: 'গ্রুপ রুলস দেখো' },
    gstatus: { category: 'group', descBengali: 'মিডিয়া/টেক্সট স্ট্যাটাস পোস্ট করো' },
    guessflag: { category: 'games', descBengali: 'পতাকা দেখে দেশ অনুমান করো' },
    guessgender: { category: 'games', descBengali: 'নাম দেখে লিঙ্গ অনুমান করো' },
    hangman: { category: 'games', descBengali: 'হ্যাংম্যান শব্দ-খোঁজা গেম' },
    help: { category: 'core', descBengali: 'কমান্ড মেনু দেখো', aliases: ['.menu', '.m', '.h'] },
    hidetag: { category: 'group', descBengali: 'সবাইকে নীরবে ট্যাগ করো' },
    hisab: { category: 'tools', descBengali: 'গ্রুপ খরচ ভাগাভাগি করো' },
    hug: { category: 'games', descBengali: 'কাউকে জড়িয়ে ধরার স্টিকার পাঠাও' },
    husbando: { category: 'anime', descBengali: 'র‍্যান্ডম অ্যানিমে হাসব্যান্ডো ছবি' },
    igs: { category: 'media', descBengali: 'ইনস্টাগ্রাম মিডিয়া' },
    image: { category: 'media', descBengali: 'ছবি খুঁজে পাঠাও' },
    imagine: { category: 'smart', descBengali: 'AI দিয়ে ছবি আঁকো', aliases: ['.i'] },
    'img-blur': { category: 'sticker', descBengali: 'ছবি ব্লার করো' },
    imgedit: { category: 'sticker', descBengali: 'AI দিয়ে ছবি এডিট করো' },
    inspectweb: { category: 'tools', descBengali: 'ওয়েবসাইটের শিরোনাম/মেটা দেখো' },
    instagram: { category: 'media', descBengali: 'ইনস্টাগ্রাম রিলস ডাউনলোড', aliases: ['.ig'] },
    insult: { category: 'games', descBengali: 'মজার অপমান পাঠাও' },
    intro: { category: 'group', descBengali: 'নিজের প্রোফাইল সেভ করো' },
    join: { category: 'owner', descBengali: 'ইনভাইট লিংকে গ্রুপে জয়েন করো', perm: 'owner' },
    joke: { category: 'games', descBengali: 'জোকস শোনো' },
    joma: { category: 'tools', descBengali: 'সঞ্চয় বৃত্ত (সমিতি) ট্র্যাক করো' },
    kick: { category: 'group', descBengali: 'মেম্বার কিক করো' },
    kiss: { category: 'games', descBengali: 'কাউকে চুমুর স্টিকার পাঠাও' },
    kitsune: { category: 'anime', descBengali: 'র‍্যান্ডম অ্যানিমে কিটসুনে ছবি' },
    label: { category: 'smart', descBengali: 'চ্যাট লেবেল পরিচালনা' },
    lastseen: { category: 'owner', descBengali: 'Last Seen কে দেখবে সেট করো', perm: 'owner' },
    leave: { category: 'group', descBengali: 'এই গ্রুপ থেকে বেরিয়ে যাও' },
    lid: { category: 'smart', descBengali: 'LID ↔ ফোন নম্বর অনুসন্ধান' },
    link: { category: 'group', descBengali: 'গ্রুপের ইনভাইট লিংক দেখাও', perm: 'bot-admin' },
    listonline: { category: 'group', descBengali: 'গ্রুপে এখন কারা অনলাইন দেখো' },
    logger: { category: 'system', descBengali: 'ইনকামিং মেসেজ লগ চালু/বন্ধ করো' },
    lyrics: { category: 'search', descBengali: 'গানের লিরিক্স খুঁজো' },
    mediafire: { category: 'smart', descBengali: 'MediaFire ফাইলের তথ্য ও লিংক দেখাও' },
    meme: { category: 'games', descBengali: 'মজার মিম পাঠাও' },
    mention: { category: 'group', descBengali: 'মেনশন শিল্ড চালু/বন্ধ' },
    messageprivacy: { category: 'owner', descBengali: 'কে DM পাঠাতে পারবে সেট করো', perm: 'owner' },
    misc: { category: 'effects', descBengali: '২০টি ফান ইফেক্ট কার্ড' },
    mone: { category: 'tools', descBengali: 'ব্যক্তিগত নোট সংরক্ষণ করো' },
    movie: { category: 'search', descBengali: 'মুভি খুঁজে ডাউনলোড করো' },
    mute: { category: 'group', descBengali: 'গ্রুপ মিউট করো' },
    myname: { category: 'owner', descBengali: 'নিজের ওনার-নাম দেখো/বদলাও' },
    mypp: { category: 'owner', descBengali: 'প্রোফাইল ছবি কে দেখবে সেট করো', perm: 'owner' },
    myrank: { category: 'group', descBengali: 'নিজের ইনভাইট-র‍্যাংক ও প্রগ্রেস দেখানো' },
    mystatus: { category: 'owner', descBengali: 'স্ট্যাটাস কে দেখবে সেট করো', perm: 'owner' },
    namaz: { category: 'tools', descBengali: 'নামাজের সময় ও কাউন্টডাউন দেখো' },
    neko: { category: 'anime', descBengali: 'র‍্যান্ডম অ্যানিমে নেকো ছবি' },
    news: { category: 'search', descBengali: 'লাইভ সংবাদ পড়ো', aliases: ['.nw'] },
    nobg: { category: 'sticker', descBengali: 'ছবির ব্যাকগ্রাউন্ড সরাও (alias)' },
    npm: { category: 'search', descBengali: 'npm প্যাকেজ খুঁজো' },
    npminfo: { category: 'search', descBengali: 'npm প্যাকেজের বিস্তারিত দেখো' },
    ocr: { category: 'tools', descBengali: 'ছবির লেখা পড়ে টেক্সট বের করো' },
    online: { category: 'owner', descBengali: 'অনলাইন স্ট্যাটাস কে দেখবে সেট করো', perm: 'owner' },
    onubad: { category: 'smart', descBengali: 'আঞ্চলিক উপভাষায় অনুবাদ করো' },
    open: { category: 'group', descBengali: 'বন্ধ গ্রুপ খোলো (সবাই লিখতে পারবে)', perm: 'admin' },
    owner: { category: 'core', descBengali: 'ওনারের পরিচয় দেখো', aliases: ['.o'] },
    pair: { category: 'system', descBengali: 'পেয়ারিং কোড নাও' },
    password: { category: 'tools', descBengali: 'নিরাপদ পাসওয়ার্ড বানাও' },
    pdf: { category: 'tools', descBengali: 'টেক্সট থেকে PDF বানাও' },
    pies: { category: 'games', descBengali: 'মজার ফান কমান্ড' },
    pin: { category: 'group', descBengali: 'রিপ্লাই করা মেসেজ পিন করো', perm: 'admin' },
    ping: { category: 'core', descBengali: 'বটের গতি মাপো', aliases: ['.p'] },
    pinm: { category: 'group', descBengali: 'সময়সীমাসহ মেসেজ পিন করো', perm: 'admin' },
    play: { category: 'media', descBengali: 'গান চালাও / HD অডিও নাও', aliases: ['.pl', '.ytmp3'] },
    pmblocker: { category: 'owner', descBengali: 'অচেনা DM ব্লকার' },
    poll: { category: 'group', descBengali: 'গ্রুপে ভোটের পোল তৈরি করো' },
    porikkha: { category: 'tools', descBengali: 'পরীক্ষার কাউন্টডাউন দেখো' },
    pp: { category: 'tools', descBengali: 'কারো প্রোফাইল ছবি দেখাও' },
    presence: { category: 'smart', descBengali: 'প্রেজেন্স পছন্দ ও watch-তালিকা' },
    privacy: { category: 'owner', descBengali: 'সব প্রাইভেসি সেটিং একসাথে দেখো', perm: 'owner' },
    profile: { category: 'tools', descBengali: 'ব্যবহারকারী/গ্রুপের প্রোফাইল দেখো' },
    promote: { category: 'group', descBengali: 'অ্যাডমিন বানাও' },
    promoteall: { category: 'group', descBengali: 'সব মেম্বারকে অ্যাডমিন বানাও', perm: 'admin' },
    qr: { category: 'tools', descBengali: 'লেখা/লিংক থেকে QR কোড বানাও' },
    quizbd: { category: 'games', descBengali: 'বাংলাদেশ সাধারণ জ্ঞান কুইজ খেলো' },
    quote: { category: 'games', descBengali: 'উক্তি পড়ো' },
    readmore: { category: 'tools', descBengali: 'আরও পড়ুন লুকানো টেক্সট বানাও' },
    'reject-all': { category: 'group', descBengali: 'সব জয়েন-রিকোয়েস্ট বাতিল করো', perm: 'admin' },
    remini: { category: 'sticker', descBengali: 'ছবি HD এনহ্যান্স করো' },
    remove: { category: 'group', descBengali: 'মেম্বার সরাও (মেনশন/নম্বর দিয়ে)', perm: 'admin' },
    removebg: { category: 'sticker', descBengali: 'ছবির ব্যাকগ্রাউন্ড সরাও' },
    requests: { category: 'group', descBengali: 'পেন্ডিং জয়েন-রিকোয়েস্টের তালিকা দেখো', perm: 'admin' },
    resetlink: { category: 'group', descBengali: 'গ্রুপ ইনভাইট লিংক বদলাও' },
    resetwarn: { category: 'group', descBengali: 'ইউজারের সব ওয়ার্নিং মুছে ফেলো', perm: 'admin' },
    resize: { category: 'sticker', descBengali: 'ছবি নির্দিষ্ট সাইজে ছোট/বড় করো' },
    retag: { category: 'group', descBengali: 'মেনশন/রিপ্লাই করা ইউজারকে আবার ট্যাগ করো' },
    retrieve: { category: 'tools', descBengali: 'রিপ্লাই করা view-once মিডিয়া উদ্ধার করো' },
    rmbg: { category: 'sticker', descBengali: 'ছবির ব্যাকগ্রাউন্ড সরাও (alias)' },
    roseday: { category: 'games', descBengali: 'রোজ ডে শুভেচ্ছা পাঠাও' },
    routine: { category: 'tools', descBengali: 'দৈনিক রুটিন পরিকল্পনা করো' },
    sarsongkhep: { category: 'group', descBengali: 'গ্রুপ-চ্যাটের বাংলা সারসংক্ষেপ দেখো' },
    save: { category: 'tools', descBengali: 'রিপ্লাই করা মিডিয়া সংরক্ষণ করো' },
    savestatus: { category: 'tools', descBengali: 'স্ট্যাটাস সেভ করো' },
    screenshot: { category: 'tools', descBengali: 'ওয়েবসাইটের স্ক্রিনশট নাও' },
    setpp: { category: 'group', descBengali: 'গ্রুপের ছবি বদলাও' },
    settings: { category: 'core', descBengali: 'বট সেটিংস প্যানেল', aliases: ['.set'] },
    setwarncount: { category: 'group', descBengali: 'গ্রুপের ওয়ার্ন-লিমিট সেট করো', perm: 'admin' },
    sgit: { category: 'media', descBengali: 'GitHub থেকে অ্যাপের সোর্স কোড নামাও', aliases: ['.sg'] },
    shastho: { category: 'tools', descBengali: 'পানি পানের হিসাব রাখো' },
    shayari: { category: 'games', descBengali: 'শায়রি পড়ো' },
    shazam: { category: 'media', descBengali: 'গান শুনে চিনে ফেলো' },
    shikhi: { category: 'smart', descBengali: 'বাংলা মাইক্রো টেক পাঠ পড়ো' },
    ship: { category: 'games', descBengali: 'দুজনের জুটি মেলাও' },
    shobdo: { category: 'games', descBengali: 'বাংলা শব্দ-ভাণ্ডার কুইজ খেলো' },
    shorten: { category: 'tools', descBengali: 'লিংক ছোট করো' },
    sider: { category: 'group', descBengali: 'সবচেয়ে কম সক্রিয় সদস্য দেখো' },
    simage: { category: 'sticker', descBengali: 'স্টিকার থেকে ছবি বানাও' },
    simp: { category: 'games', descBengali: 'সিম্প কার্ড বানাও' },
    slap: { category: 'games', descBengali: 'কাউকে থাপ্পড়ের স্টিকার পাঠাও' },
    sokal: { category: 'tools', descBengali: 'সকালের ব্রিফিং কার্ড দেখো' },
    song: { category: 'media', descBengali: 'গান খুঁজে অডিও নাও', hidden: true, note: 'SHADOWED — .song main.js-এ play.js-এ যায়, song.js কখনো চলে না' },
    sora: { category: 'smart', descBengali: 'AI ভিডিও বানাও' },
    spotify: { category: 'media', descBengali: 'স্পটিফাই গান ডাউনলোড' },
    squad: { category: 'group', descBengali: 'প্রোফাইল দেওয়া স্কোয়াড তালিকা' },
    ss: { category: 'tools', descBengali: 'ওয়েবসাইটের স্ক্রিনশট নাও' },
    staff: { category: 'owner', descBengali: 'গ্রুপ অ্যাডমিন তালিকা দেখো' },
    stats: { category: 'core', descBengali: 'বটের লাইভ পরিসংখ্যান দেখো' },
    sticker: { category: 'sticker', descBengali: 'ছবি/ভিডিও থেকে স্টিকার বানাও', aliases: ['.s'] },
    'sticker-alt': { category: 'sticker', descBengali: 'বিকল্প স্টিকার মেকার' },
    stickercrop: { category: 'sticker', descBengali: 'স্টিকার ক্রপ করো' },
    stickersearch: { category: 'media', descBengali: 'Tenor GIF খুঁজে পাঠাও' },
    stickertelegram: { category: 'sticker', descBengali: 'টেলিগ্রাম স্টিকার প্যাক নাও' },
    stt: { category: 'smart', descBengali: 'ভয়েস মেসেজ থেকে লেখা বের করো' },
    stupid: { category: 'games', descBengali: 'স্টুপিড কার্ড বানাও' },
    style: { category: 'effects', descBengali: 'টেক্সট ২০ ধরনের স্টাইলে সাজাও' },
    sudo: { category: 'owner', descBengali: 'সুডো ওনার ম্যানেজ করো' },
    tag: { category: 'group', descBengali: 'মেম্বার ট্যাগ করো' },
    tagadmins: { category: 'group', descBengali: 'গ্রুপের সব অ্যাডমিনকে ট্যাগ করো' },
    tagall: { category: 'group', descBengali: 'সবাইকে ট্যাগ করো' },
    tagnotadmin: { category: 'group', descBengali: 'নন-অ্যাডমিনদের ট্যাগ করো' },
    take: { category: 'sticker', descBengali: 'স্টিকার প্যাকের নাম বদলাও' },
    technews: { category: 'search', descBengali: 'সর্বশেষ প্রযুক্তি-খবর পড়ো' },
    tempinbox: { category: 'tools', descBengali: 'অস্থায়ী ইমেইলের ইনবক্স দেখো' },
    tempmail: { category: 'tools', descBengali: 'অস্থায়ী ইমেইল ঠিকানা নাও' },
    textmaker: { category: 'effects', descBengali: '3D টেক্সট লোগো বানাও' },
    thikana: { category: 'owner', descBengali: 'মালিকের ব্যবসায়িক যোগাযোগ কার্ড দেখো' },
    tictactoe: { category: 'games', descBengali: 'টিক-ট্যাক-টো খেলো' },
    tiktok: { category: 'media', descBengali: 'টিকটক ভিডিও ডাউনলোড', aliases: ['.tt'] },
    togif: { category: 'sticker', descBengali: 'ইমোজি থেকে ছবি বানাও' },
    tomp3: { category: 'media', descBengali: 'অডিও/ভিডিও থেকে MP3 বানাও' },
    tomp4: { category: 'media', descBengali: 'স্টিকার থেকে MP4 ভিডিও বানাও' },
    tool: { category: 'tools', descBengali: 'মিডিয়া টুলবক্স (৮ কাজ)' },
    topinvite: { category: 'group', descBengali: 'সাপ্তাহিক টপ ১০ ইনভাইটার দেখো' },
    topmembers: { category: 'group', descBengali: 'সবচেয়ে সক্রিয় মেম্বার দেখো' },
    tovideo: { category: 'media', descBengali: 'স্টিকার থেকে MP4 ভিডিও বানাও' },
    transcribe: { category: 'smart', descBengali: 'অডিও/ভিডিওর কথা লেখায় রূপান্তর করো' },
    translate: { category: 'search', descBengali: 'যেকোনো ভাষায় অনুবাদ করো' },
    trigger: { category: 'smart', descBengali: 'কীওয়ার্ড অটো-রিপ্লাই ট্রিগার' },
    trivia: { category: 'games', descBengali: 'কুইজ চ্যালেঞ্জ খেলো' },
    truth: { category: 'games', descBengali: 'ট্রুথ প্রশ্ন নাও' },
    tts: { category: 'smart', descBengali: 'টেক্সট থেকে ভয়েস বানাও' },
    tts2: { category: 'smart', descBengali: 'টেক্সট থেকে ভয়েস বানাও (Google TTS)' },
    twitter: { category: 'media', descBengali: 'টুইটার/X মিডিয়া ডাউনলোড' },
    uddog: { category: 'tools', descBengali: 'দোকানের বিক্রি ও বাকি হিসাব রাখো' },
    unban: { category: 'group', descBengali: 'ব্যান তুলে নাও' },
    unblock: { category: 'owner', descBengali: 'নম্বর আনব্লক করো', perm: 'owner' },
    unmute: { category: 'group', descBengali: 'গ্রুপ আনমিউট করো' },
    update: { category: 'system', descBengali: 'বট আপডেট চেক করো' },
    uptime: { category: 'core', descBengali: 'বট কতক্ষণ চলছে দেখো' },
    url: { category: 'tools', descBengali: 'ফাইল/ছবির লিংক বানাও' },
    vcf: { category: 'tools', descBengali: 'গ্রুপের সবার vCard ফাইল নাও' },
    video: { category: 'media', descBengali: 'ইউটিউব ভিডিও ডাউনলোড', aliases: ['.vd', '.yt', '.ytmp4'] },
    viewonce: { category: 'tools', descBengali: 'View-Once আনলক করো', aliases: ['.vv'] },
    viewoncevault: { category: 'tools', descBengali: 'View-Once ভল্ট লাইব্রেরি' },
    vision: { category: 'smart', descBengali: 'ছবি বিশ্লেষণ করে উত্তর দাও' },
    vv2: { category: 'tools', descBengali: 'স্টিলথ View-Once সেভার', aliases: ['.v2'] },
    wallpaper: { category: 'media', descBengali: 'ওয়ালপেপার ছবি খুঁজো' },
    wame: { category: 'tools', descBengali: 'কারো WhatsApp চ্যাট লিংক বানাও' },
    warn: { category: 'group', descBengali: 'মেম্বারকে সতর্ক করো' },
    warncount: { category: 'group', descBengali: 'ইউজারের ওয়ার্নিং-সংখ্যা দেখো' },
    warnings: { category: 'group', descBengali: 'সতর্কতার তালিকা দেখো' },
    wasted: { category: 'sticker', descBengali: 'Wasted মিম ইফেক্ট বানাও' },
    weather: { category: 'search', descBengali: 'আবহাওয়া জানো' },
    webhook: { category: 'smart', descBengali: 'Webhook fan-out পরিচালনা' },
    welcome: { category: 'group', descBengali: 'ওয়েলকাম মেসেজ সেট করো' },
    wiki: { category: 'search', descBengali: 'উইকিপিডিয়া সারসংক্ষেপ পড়ো' },
    write: { category: 'tools', descBengali: 'টেক্সট থেকে txt/docx/pdf ফাইল বানাও' },
    xadd: { category: 'media', descBengali: 'অনুমোদিত তালিকায় নম্বর যোগ করো', hidden: true, note: 'U16 A4 — hidden adult-video admin (owner-only)' },
    xdel: { category: 'media', descBengali: 'অনুমোদিত তালিকা থেকে নম্বর সরাও', hidden: true, note: 'U16 A4 — hidden adult-video admin (owner-only)' },
    xh: { category: 'media', descBengali: 'ভিডিও খুঁজে দেখো', hidden: true, note: 'U16 A4 — hidden adult-video command (approved-only, DM-only)' },
    xlist: { category: 'media', descBengali: 'অনুমোদিত তালিকা দেখো', hidden: true, note: 'U16 A4 — hidden adult-video admin (owner-only)' },
    xn: { category: 'media', descBengali: 'ভিডিও খুঁজে দেখো', hidden: true, note: 'U16 A4 — hidden adult-video command (approved-only, DM-only)' },
    ytchannel: { category: 'search', descBengali: 'YouTube চ্যানেলের তথ্য দেখাও' },
    ytinfo: { category: 'search', descBengali: 'YouTube ভিডিওর তথ্য দেখাও' },
    ytplaylist: { category: 'smart', descBengali: 'YouTube প্লেলিস্টের তথ্য দেখাও' }
});

// ─────────────────────────────────────────────────────────────────────────────
// v5.0 — MENU_DESC_SHORT_OVERRIDES: 26-code-point desc cap.
// Applied in scanCommands AFTER the fallback/meta merge, so these win over
// BOTH sources. 94 entries shadow a FALLBACK_META desc, 20 shadow a command
// file's own meta desc (meta wins over fallback, so editing FALLBACK_META
// alone could not fix those 20 — command files are out of scope for this
// patch). Plus 3 registry-wide stragglers (.chat/.rmbg/.style) hidden from
// the menu by static names. 117 total, re-derived live 2026-12-02.
// Every value is a complete Bengali one-liner, ≤26 code points, no '•',
// no parens, no markdown chars. Menu rows never truncate with '…'.
// ─────────────────────────────────────────────────────────────────────────────
const MENU_DESC_SHORT_OVERRIDES = Object.freeze({
    add: "নম্বর দিয়ে মেম্বার যোগ",
    chat: "প্রসঙ্গ মনে রাখা AI চ্যাট",
    rmbg: "ছবির ব্যাকগ্রাউন্ড সরাও",
    style: "টেক্সট ২০ স্টাইলে সাজাও",
    addspk: "স্টিকার প্যাকে যোগ করো",
    afk: "নিজেকে AFK চিহ্নিত করো",
    agecalculator: "জন্মতারিখে বয়স বের করো",
    all: "গ্রুপের সবাইকে ট্যাগ করো",
    antigst: "গ্রুপ-স্ট্যাটাস সুরক্ষা",
    antimedia: "গ্রুপে মিডিয়া বন্ধ করো",
    antistatusmention: "স্ট্যাটাস-মেনশন শিল্ড",
    antivirtex: "ভাইরাস-টেক্সট শনাক্ত করো",
    "approve-all": "জয়েন-রিকোয়েস্ট অনুমোদন",
    autodl: "লিংক পেলেই অটো-ডাউনলোড",
    autoreact: "ওনারের মেসেজে রিঅ্যাকশন",
    autostatus: "অটো-স্ট্যাটাস দেখা চালু",
    base64decode: "Base64 থেকে লেখা বের করো",
    bijoy: "বাংলা ক্যালেন্ডার দেখো",
    brat: "brat-স্টাইলে ছবি বানাও",
    bratvid: "Brat-স্টাইল ভিডিও বানাও",
    calc: "নিরাপদ ক্যালকুলেটর",
    cfghealth: "কনফিগের স্বাস্থ্য যাচাই",
    cfginfo: "কনফিগের ধরন, তথ্য দেখো",
    cfglist: "আনলক কনফিগের তালিকা",
    channelid: "চ্যানেল লিংক থেকে ID",
    char: "এই চ্যাটে চরিত্র বদলাও",
    checkid: "গ্রুপ-ইনভাইট যাচাই করো",
    chinfo: "চ্যানেলের তথ্য দেখো",
    close: "গ্রুপ বন্ধ করো, অ্যাডমিন",
    compact: "চ্যাটের হিস্ট্রি গুটাও",
    couplepp: "অ্যানিমে কাপল ছবি নাও",
    creategroup: "নতুন WhatsApp গ্রুপ বানাও",
    cw: "ওয়েবসাইট ZIP হিসেবে নাও",
    daak: "কল-ব্যাক মনে করিয়ে দাও",
    demoteall: "সব অ্যাডমিনকে মেম্বার করো",
    disappearing: "মেসেজ টাইমার সেট করো",
    dream: "Dream পাস, মেমোরি গুছাও",
    effect: "৩০টি টেক্সট ইফেক্ট দাও",
    fakeff: "নকল FF প্রোফাইল কার্ড",
    fancy: "লেখার স্টাইল বদলাও",
    forward: "মেসেজ অন্য চ্যাটে পাঠাও",
    freefire: "Free Fire কাস্টম রুম",
    gan: "বাংলা গানের কুইজ খেলো",
    gctools: "গ্রুপ-টুলবক্স, ৪ কাজ",
    gdrive: "Google Drive ফাইলের তথ্য",
    getsession: "নিজের সেশন আইডি দেখাও",
    gitclone: "GitHub রিপো ZIP ডাউনলোড",
    groq: "Groq AI-কে প্রশ্ন করো",
    groupadd: "কে অ্যাড করবে সেট করো",
    groupmeta: "গ্রুপের নাম, বর্ণনা বদলাও",
    groups: "বটের গ্রুপের তালিকা",
    gstatus: "স্ট্যাটাস পোস্ট করো",
    hug: "জড়িয়ে ধরার স্টিকার",
    husbando: "অ্যানিমে হাসব্যান্ডো ছবি",
    inactive: "নিষ্ক্রিয় মেম্বার দেখো",
    inspectweb: "ওয়েবসাইটের মেটা দেখো",
    join: "ইনভাইটে গ্রুপে জয়েন করো",
    joma: "সঞ্চয় বৃত্ত ট্র্যাক করো",
    kitsune: "র‍্যান্ডম অ্যানিমে কিটসুনে",
    listban: "ব্যান করা ইউজার দেখো",
    listonline: "গ্রুপে কারা অনলাইন দেখো",
    logger: "ইনকামিং মেসেজ লগ চালু",
    mediafire: "MediaFire ফাইলের লিংক",
    model: "AI প্রোভাইডার ক্রম দেখো",
    mood: "মুড GIF দেখাও",
    mypp: "প্রোফাইল ছবির প্রাইভেসি",
    namaz: "নামাজের সময়, কাউন্টডাউন",
    neko: "অ্যানিমে নেকো ছবি নাও",
    nobg: "ছবির ব্যাকগ্রাউন্ড সরাও",
    npminfo: "npm প্যাকেজের তথ্য দেখো",
    ocr: "ছবির লেখা পড়ে বের করো",
    online: "অনলাইন স্ট্যাটাস সেট",
    onubad: "উপভাষায় অনুবাদ করো",
    open: "বন্ধ গ্রুপ খুলে দাও",
    pairing: "পেয়ারিং অনুমোদন, বাতিল",
    presence: "প্রেজেন্স পছন্দ, watch",
    privacy: "সব প্রাইভেসি সেটিং দেখো",
    profile: "ইউজার, গ্রুপের প্রোফাইল",
    promoteall: "সব মেম্বারকে অ্যাডমিন",
    qr: "লেখা, লিংক থেকে QR বানাও",
    quizbd: "বাংলাদেশ জ্ঞান কুইজ খেলো",
    readmore: "লুকানো টেক্সট বানাও",
    "reject-all": "জয়েন-রিকোয়েস্ট বাতিল",
    remove: "মেম্বার সরাও, মেনশন দিয়ে",
    requests: "জয়েন-রিকোয়েস্টের তালিকা",
    resetwarn: "ইউজারের ওয়ার্নিং মুছো",
    resize: "ছবি নির্দিষ্ট সাইজে করো",
    retag: "ইউজারকে আবার ট্যাগ করো",
    retrieve: "view-once মিডিয়া উদ্ধার",
    sarsongkhep: "গ্রুপ-চ্যাটের সারসংক্ষেপ",
    save: "রিপ্লাই করা মিডিয়া রাখো",
    setwarncount: "গ্রুপের ওয়ার্ন-লিমিট সেট",
    shobdo: "বাংলা শব্দ-ভাণ্ডার কুইজ",
    sider: "কম সক্রিয় সদস্য দেখো",
    skill: "স্কিল তালিকা, চালু করো",
    slap: "থাপ্পড়ের স্টিকার পাঠাও",
    sticker: "ছবি, ভিডিও স্টিকার বানাও",
    stickertelegram: "টেলিগ্রাম স্টিকার নাও",
    stt: "ভয়েস থেকে লেখা বের করো",
    tagadmins: "সব অ্যাডমিনকে ট্যাগ করো",
    tempinbox: "অস্থায়ী ইমেইল ইনবক্স",
    thikana: "মালিকের যোগাযোগ কার্ড",
    tomp4: "স্টিকার থেকে MP4 বানাও",
    tovideo: "স্টিকার ভিডিওতে রূপান্তর",
    transcribe: "কথা লেখায় রূপান্তর করো",
    trigger: "কীওয়ার্ড অটো-রিপ্লাই সেট",
    tts2: "টেক্সট থেকে ভয়েস বানাও",
    uddog: "বিক্রি, বাকি হিসাব রাখো",
    vcf: "গ্রুপের vCard ফাইল নাও",
    vlink: "শেয়ার লিংক থেকে কনফিগ",
    wame: "WhatsApp চ্যাট লিংক বানাও",
    warncount: "ইউজারের ওয়ার্নিং দেখো",
    wiki: "উইকিপিডিয়া সারসংক্ষেপ",
    write: "টেক্সট থেকে ফাইল বানাও",
    ytchannel: "YouTube চ্যানেলের তথ্য",
    ytplaylist: "YouTube প্লেলিস্টের তথ্য",
    antisticker: "গ্রুপে স্টিকার বন্ধ করো",
});


// ─────────────────────────────────────────────────────────────────────────────
// Static meta extraction (never require()s the file).
// ─────────────────────────────────────────────────────────────────────────────

// Find the balanced {...} literal starting at `start` (index of '{').
function extractBalanced(src, start) {
    let depth = 0;
    let inStr = null; // "'", '"', '`'
    let escaped = false;
    for (let i = start; i < src.length; i++) {
        const ch = src[i];
        if (inStr) {
            if (escaped) { escaped = false; continue; }
            if (ch === '\\') { escaped = true; continue; }
            if (ch === inStr) inStr = null;
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
        if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
        if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    return null;
}

// Returns the parsed meta object, or null (no meta block / not evaluable).
function extractMeta(src, file) {
    const m = /(?:module\.exports|exports)\.meta\s*=\s*\{/.exec(src);
    if (!m) return { meta: null, error: null };
    const braceIdx = src.indexOf('{', m.index);
    const literal = extractBalanced(src, braceIdx);
    if (!literal) return { meta: null, error: 'meta block is not a balanced object literal' };
    try {
        // First-party repo file; pure object literal by convention.
        const meta = new Function('return (' + literal + ')')(); // eslint-disable-line no-new-func
        if (!isPlainObject(meta)) return { meta: null, error: 'meta is not an object' };
        return { meta, error: null };
    } catch (err) {
        return { meta: null, error: 'meta failed to evaluate: ' + (err && err.message ? err.message : String(err)) };
    }
}

// Static probe mimicking main.js execMod (main.js:2738-2745):
//   function export, default, <name>Command, handle<Cap>Command, execute,
//   run, or any *Command key. Anything else (helpers-only / plugin-style
//   {name, alias, exec}) cannot dispatch and is flagged resolvable:false.
function probeExportShape(src, base) {
    const cap = base ? base[0].toUpperCase() + base.slice(1) : '';
    const has = (re) => re.test(src);
    // module.exports = <fn>; — fn must be a function declaration, or a
    // bare `function` / `async function` expression.
    const fnExport = /module\.exports\s*=\s*(?:async\s+)?function\b/.exec(src);
    if (fnExport) return { resolvable: true, reason: 'function export' };
    const identExport = /module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;/.exec(src);
    if (identExport) {
        const id = identExport[1];
        if (id === 'default') return { resolvable: true, reason: 'default export' };
        const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const fnDecl = new RegExp('(?:async\\s+)?function\\s+' + esc + '\\b');
        // Arrow-function const (simage.js: const convertStickerToImage = async (...) => {...}).
        const arrowFn = new RegExp('(?:const|let|var)\\s+' + esc + '\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>');
        const fnExpr = new RegExp('(?:const|let|var)\\s+' + esc + '\\s*=\\s*(?:async\\s+)?function\\b');
        if (fnDecl.test(src) || arrowFn.test(src) || fnExpr.test(src)) {
            return { resolvable: true, reason: 'function export (' + id + ')' };
        }
        // module.exports = { ... } handled below; a bare identifier that is
        // not a function is not resolvable via execMod.
        return { resolvable: false, reason: 'module.exports = ' + id + ' (not a function)' };
    }
    // module.exports = { ... } — look for a resolvable key.
    const objMatch = /module\.exports\s*=\s*\{/.exec(src);
    if (objMatch) {
        const literal = extractBalanced(src, src.indexOf('{', objMatch.index));
        if (literal) {
            const keys = [];
            const keyRe = /(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*:/g;
            let km;
            while ((km = keyRe.exec(literal)) !== null) keys.push(km[1]);
            // Shorthand keys: { miscCommand, handleHeart } — no colon.
            const shortRe = /(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*[,}]/g;
            let sm;
            while ((sm = shortRe.exec(literal)) !== null) {
                if (!keys.includes(sm[1])) keys.push(sm[1]);
            }
            const hit = keys.find((k) =>
                k === 'execute' || k === 'run' || k === 'default' ||
                k === base + 'Command' || k === 'handle' + cap + 'Command' ||
                /Command$/i.test(k));
            if (hit) return { resolvable: true, reason: 'object export key .' + hit };
            return { resolvable: false, reason: 'object export has no *Command/execute/run key (keys: ' + keys.join(', ') + ')' };
        }
    }
    // module.exports.<key>Command / .execute / .run assignments.
    if (has(/module\.exports\.\w*Command\s*=/) || has(/module\.exports\.(execute|run)\s*=/) ||
        has(/exports\.\w*Command\s*=/)) {
        return { resolvable: true, reason: 'named *Command/execute export' };
    }
    return { resolvable: false, reason: 'no recognised export shape' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Registry
// ─────────────────────────────────────────────────────────────────────────────

class MayaCommandRegistry {
    constructor() {
        this._byName = new Map(); // '.ping' -> entry
        this._byAlias = new Map(); // '.p' -> '.ping'
        this._conflicts = [];
        this._warnings = [];
    }

    get conflicts() { return [...this._conflicts]; }
    get warnings() { return [...this._warnings]; }

    get size() { return this._byName.size; }

    // Validate + normalise a raw metadata object into an entry.
    // Returns { entry } or { error } (error = human-readable, never throws).
    _normalise(raw, file) {
        const base = file ? String(file).replace(/\.js$/i, '').toLowerCase() : '';
        const name = normName(raw.name) || (base ? normName('.' + base) : null);
        if (!name) return { error: 'no valid command name (meta.name or filename)' };
        const aliases = normAliases(raw.aliases).filter((a) => a !== name);
        let category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
        if (!CATEGORIES.includes(category)) {
            if (category) this._warnings.push({ file: file || null, name, warning: 'unknown category ' + JSON.stringify(raw.category) + ' — fell back to ' + DEFAULT_CATEGORY });
            category = DEFAULT_CATEGORY;
        }
        const perm = typeof raw.perm === 'string' && PERMISSIONS.includes(raw.perm) ? raw.perm : 'any';
        if (raw.perm !== undefined && raw.perm !== perm) {
            this._warnings.push({ file: file || null, name, warning: 'unknown perm ' + JSON.stringify(raw.perm) + ' — fell back to any' });
        }
        const desc = typeof raw.descBengali === 'string' && raw.descBengali.trim()
            ? raw.descBengali.trim()
            : (typeof raw.desc === 'string' && raw.desc.trim() ? raw.desc.trim() : '');
        return {
            entry: {
                name,
                aliases,
                category,
                descBengali: desc,
                usage: typeof raw.usage === 'string' && raw.usage.trim() ? raw.usage.trim() : name,
                perm,
                hidden: raw.hidden === true,
                file: file || null,
                source: raw._source || 'manual',
                resolvable: raw._resolvable !== false,
                brokenReason: raw._resolvable === false ? (raw._brokenReason || 'unresolvable export') : null,
                note: typeof raw.note === 'string' ? raw.note : null
            }
        };
    }

    // Add one metadata entry (manual entries: main.js/ownerAgent-only
    // triggers with no commands/ file). Returns { ok, entry } or
    // { ok:false, conflict } — never throws, never overwrites.
    add(raw) {
        const file = raw && typeof raw.file === 'string' ? raw.file : null;
        const { entry, error } = this._normalise(raw || {}, file);
        if (error) {
            const conflict = { type: 'invalid', name: (raw && raw.name) || file || '?', file, reason: error };
            this._conflicts.push(conflict);
            return { ok: false, conflict };
        }
        if (this._byName.has(entry.name) || this._byAlias.has(entry.name)) {
            const conflict = { type: 'duplicate-name', name: entry.name, file, existing: this._byName.get(entry.name)?.file || this._byAlias.get(entry.name) };
            this._conflicts.push(conflict);
            return { ok: false, conflict };
        }
        for (const alias of entry.aliases) {
            if (this._byName.has(alias) || this._byAlias.has(alias)) {
                const conflict = { type: 'alias-collision', name: alias, file, existing: this._byName.get(alias)?.file || this._byAlias.get(alias) };
                this._conflicts.push(conflict);
                return { ok: false, conflict };
            }
        }
        this._byName.set(entry.name, entry);
        for (const alias of entry.aliases) this._byAlias.set(alias, entry.name);
        return { ok: true, entry };
    }

    // Scan a commands/ directory. Files are read, never required.
    // Returns a report; the registry is populated as a side effect.
    scanCommands(dir) {
        const report = { dir: String(dir), scanned: 0, added: 0, skipped: 0, conflicts: [], warnings: [] };
        let files = [];
        try {
            files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort();
        } catch (err) {
            report.error = 'cannot read directory: ' + (err && err.message ? err.message : String(err));
            return report;
        }
        for (const f of files) {
            const base = f.slice(0, -3);
            if (!FILE_RE.test(base)) {
                report.skipped++;
                report.warnings.push({ file: f, warning: 'filename fails refreshAutoDiscovery rule /^[a-zA-Z0-9_-]{1,28}$/ — main.js will never discover it' });
                continue;
            }
            report.scanned++;
            let src = '';
            try {
                src = fs.readFileSync(path.join(dir, f), 'utf8');
            } catch (err) {
                report.skipped++;
                report.warnings.push({ file: f, warning: 'unreadable: ' + (err && err.message ? err.message : String(err)) });
                continue;
            }
            const lower = base.toLowerCase();
            const { meta, error: metaError } = extractMeta(src, f);
            if (metaError) report.warnings.push({ file: f, warning: metaError });
            const probe = probeExportShape(src, lower);
            const fallback = FALLBACK_META[lower] || null;
            const raw = {
                ...(fallback || {}),
                ...(meta || {}),
                _source: meta ? 'meta' : (fallback ? 'fallback' : 'generated'),
                _resolvable: probe.resolvable,
                _brokenReason: probe.resolvable ? null : probe.reason,
                file: f
            };
            if (!meta && !fallback) {
                raw.category = DEFAULT_CATEGORY;
                // Issue B — never fabricate a description from the filename:
                // 'কমান্ড: <name>' repeats the name in the menu. Empty desc
                // renders as a bare `.cmd` (isFakeDesc guard in the
                // renderers); the file is flagged here so it gets a real
                // meta block / FALLBACK_META entry.
                raw.descBengali = '';
                report.warnings.push({ file: f, warning: 'no meta and no FALLBACK_META entry — descBengali left empty (issue B: never fabricate)' });
            }
            // v5.0 — 26cp desc cap: the short-desc override wins over
            // both fallback and file meta (menu rows never truncate).
            if (MENU_DESC_SHORT_OVERRIDES[lower]) raw.descBengali = MENU_DESC_SHORT_OVERRIDES[lower];
            // A meta-declared name wins over the filename; a fallback entry
            // never renames (its key IS the filename).
            if (meta && meta.name) raw.name = meta.name;
            const res = this.add(raw);
            if (res.ok) report.added++;
            else { report.skipped++; report.conflicts.push(res.conflict); }
        }
        report.conflicts = [...this._conflicts];
        report.warnings = [...this._warnings];
        return report;
    }

    // Resolve a name or alias to its entry (live entries only by default;
    // broken entries are findable with { includeBroken: true }).
    get(nameOrAlias, opts = {}) {
        const n = normName(nameOrAlias);
        if (!n) return null;
        const entry = this._byName.get(n) || (this._byAlias.has(n) ? this._byName.get(this._byAlias.get(n)) : null);
        if (!entry) return null;
        if (!entry.resolvable && !opts.includeBroken) return null;
        return entry;
    }

    // Live + visible entries (what .menu shows), sorted by name.
    list() {
        return [...this._byName.values()]
            .filter((e) => e.resolvable && !e.hidden)
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }

    // Everything registered, including broken + hidden (audit tooling).
    listAll() {
        return [...this._byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }

    broken() {
        return this.listAll().filter((e) => !e.resolvable);
    }

    // Plan §4.2 — search name + alias + Bengali desc + category, max 8 hits.
    // Hidden entries ARE searchable (menu hides them, search finds them);
    // broken entries are never returned (they cannot run).
    searchRegistry(query, opts = {}) {
        const max = Number.isInteger(opts.max) && opts.max > 0 ? opts.max : SEARCH_MAX;
        const q = String(query || '').trim().toLowerCase();
        if (q.length < 2) return [];
        const qb = q.replace(/^\./, ''); // match bare names/aliases with or without the dot
        const scored = [];
        for (const e of this._byName.values()) {
            if (!e.resolvable) continue;
            const nameBare = e.name.slice(1);
            let score = -1;
            if (nameBare === qb || e.name === q) score = 0;
            else if (nameBare.startsWith(qb)) score = 1;
            else if (e.aliases.some((a) => a.slice(1) === qb)) score = 2;
            else if (nameBare.includes(qb)) score = 3;
            else if (e.aliases.some((a) => a.slice(1).includes(qb))) score = 4;
            else if ((e.descBengali || '').toLowerCase().includes(q)) score = 5;
            else if ((e.category || '').toLowerCase().includes(q) || (CATEGORY_TITLES[e.category] || '').includes(q)) score = 6;
            if (score >= 0) scored.push({ entry: e, score });
        }
        scored.sort((a, b) => (a.score - b.score) || (a.entry.name < b.entry.name ? -1 : 1));
        return scored.slice(0, max).map((s) => s.entry);
    }

    // Plan §4.1 — live + visible entries grouped by the 12 categories.
    commandsByCategory() {
        const out = {};
        for (const c of CATEGORIES) out[c] = [];
        for (const e of this.list()) out[e.category].push(e);
        return out;
    }
}

function createRegistry() {
    return new MayaCommandRegistry();
}

// One-shot convenience: scan a directory into a fresh registry.
function scanCommands(dir) {
    const registry = new MayaCommandRegistry();
    const report = registry.scanCommands(dir);
    return { registry, report };
}

module.exports = {
    CATEGORIES,
    CATEGORY_TITLES,
    PERMISSIONS,
    NAME_RE,
    FILE_RE,
    SEARCH_MAX,
    FALLBACK_META,
    MENU_DESC_SHORT_OVERRIDES,
    MayaCommandRegistry,
    createRegistry,
    scanCommands,
    // Exposed for tests (static helpers, no I/O).
    _internals: { extractMeta, probeExportShape, extractBalanced, normName }
};
