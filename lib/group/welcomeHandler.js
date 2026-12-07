// AINCRAD APEX (payload 94, stream 3) — ওয়েলকাম ওয়্যারিং:
// জয়েন-বার্স্ট ব্যাচার + ওয়েলকাম কার্ড সেন্ড + গ্রোথ হুক + .intro রিপ্লাই।
// হুক-পয়েন্ট: main.js handleGroupParticipantUpdate (add শাখা) ও
// index.js open শাখার বুট-স্ক্যান (scanAincradGroups)।
// ব্যানার: lib/group/welcomeCardGen.js (stream 1) — না থাকলে গ্রুপ-DP
// ইমেজ-মেসেজ ফলব্যাক। গ্রোথ: lib/group/growthEngine.js (stream 2) —
// না থাকলে ইনভাইট-ট্র্যাকিং নীরবে স্কিপ হয় (ওয়েলকাম থামে না)।
// প্রাইভেসি: কোনো মেসেজ-কনটেন্ট স্টোর হয় না — শুধু .intro প্রোফাইল,
// ইনভাইট-কাউন্ট/র‍্যাংক, মাইলস্টোন growthEngine-এর স্টোরে যায়।
'use strict';

const { isAincradFeatureOn, setAincradFeatures, isWelcomeOn, addWelcome, isAincradAutoEnableBlocked } = require('../index');
const { canonicalUserJid } = require('./canonicalId');

// M-3 যাচাইকৃত গ্রুপ: "AINCRAD MODE"-এর অফিসিয়াল ইনভাইট কোড। এখন আর
// ডেড কনস্ট্যান্ট নয় — scanAincradGroups sock.groupGetInviteInfo()
// দিয়ে এই কোডের আসল গ্রুপ-JID বের করে শুধু সেই JID-ই অটো-এনাবল করে।
const VERIFIED_INVITE_CODE = 'C3wJph9WCIa9FL1CTqMo1n';
const DOWNLOAD_HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const INTRO_COPY_TEXT = '.intro নাম: | ফোন: | Root/Non-Root: | UID: ';
const CARD_FOOTER = '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ';

const BURST_WAIT_MS = 3500;
const MAX_MENTIONS_PER_CARD = 15;
// T5: এক ফ্লাশে সর্বোচ্চ ৫ কার্ড (৭৫ জন) — তার বেশি হলে বাকিরা
// কাউন্ট-লাইনে যায় (স্প্যাম-গার্ড; কাউন্ট + ওনার অ্যালার্টে কেউ হারায় না)।
const MAX_CARDS_PER_FLUSH = 5;
const DUP_GUARD_MS = 60 * 1000;
const MAX_DUP_GUARD = 500;
const DP_CACHE_TTL_MS = 15 * 60 * 1000;
const INVITE_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_DP_CACHE = 50;
const WELCOME_MSG_TRACK_TTL_MS = 24 * 60 * 60 * 1000;
const MILESTONES = [25, 50, 100, 250, 500, 1000];
// m-7: র‍্যাংক-সিঁড়ি (growthEngine RANKS) — Supporter 1, Scout 3,
// Elite 10, Legend 25। কার্ডের "পরের ধাপ" এই সিঁড়িই দেখাবে।
const RANK_GOALS = [1, 3, 10, 25];

const dpCache = new Map(); // groupJid -> { buf, ts }
const inviteCache = new Map(); // groupJid -> { code, ts }
const pendingJoins = new Map(); // groupJid -> { members: [{jid, inviter}], timer }
const dupGuard = new Map(); // `${groupJid}:${jid}` -> ts
const welcomeSentIds = new Map(); // messageId -> { groupJid, ts }
// M-1 ডিডুপ ফলব্যাক: growthEngine-এ isIntroReplyHandled/
// markIntroReplyHandled থাকলে সেটাই (stream 6); না থাকলে এই Set।
const introReplyHandledFallback = new Set(); // `${groupJid}:${userJid}` -> ts
const MAX_INTRO_DEDUP = 500;
let bootScanDone = false;

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

// স্টোর-কি / তুলনার জন্য canonical পরিচয় (M-2); মেনশনে আসল JID-ই লাগে।
function canonicalJid(jid) {
    try { return canonicalUserJid(jid) || normalizeJid(jid); } catch { return normalizeJid(jid); }
}

function mentionToken(jid) {
    return `@${normalizeJid(jid).split('@')[0].split(':')[0]}`;
}

function lazyRequire(path) {
    try { return require(path); } catch { return null; }
}

// ---------- ঢাকা-সময় গ্রিটিং (pure, স্মোক-টেস্টের জন্য export) ----------
function getDhakaGreeting(date = new Date()) {
    // Asia/Dhaka = UTC+6 (DST নেই) — Intl ছাড়া সরাসরি হিসাব, নির্ভরযোগ্য।
    const utcHour = date.getUTCHours();
    const hour = (utcHour + 6) % 24;
    if (hour >= 5 && hour < 12) return 'শুভ সকাল';
    if (hour >= 12 && hour < 16) return 'শুভ দুপুর';
    if (hour >= 16 && hour < 19) return 'শুভ বিকেল';
    if (hour >= 19 && hour < 24) return 'শুভ সন্ধ্যা';
    return 'শুভ রাত';
}

function progressBar(current, goal, width = 10) {
    const g = Math.max(1, Number(goal) || 10);
    const c = Math.max(0, Math.min(Number(current) || 0, g));
    const filled = Math.round((c / g) * width);
    return '▰'.repeat(filled) + '▱'.repeat(width - filled) + ` ${c}/${g}`;
}

// m-7: পরের র‍্যাংক-ধাপ — growthEngine RANKS-এর next থ্রেশহোল্ড
// (1/3/10/25)। সর্বোচ্চ র‍্যাংকে (≥25) পৌঁছালে null।
function nextRankGoal(count) {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    for (const g of RANK_GOALS) {
        if (n < g) return g;
    }
    return null;
}

// ---------- ক্যাশ: গ্রুপ DP (১৫ মিন TTL) + ইনভাইট কোড (১ ঘণ্টা TTL) ----------
async function getGroupDpBuffer(sock, groupJid) {
    const now = Date.now();
    const hit = dpCache.get(groupJid);
    if (hit && now - hit.ts < DP_CACHE_TTL_MS && Buffer.isBuffer(hit.buf)) return hit.buf;
    let buf = null;
    try {
        const url = await sock.profilePictureUrl(groupJid, 'image');
        if (url) {
            const res = await fetch(url);
            if (res?.ok) buf = Buffer.from(await res.arrayBuffer());
        }
    } catch {}
    if (buf) {
        dpCache.set(groupJid, { buf, ts: now });
        if (dpCache.size > MAX_DP_CACHE) {
            const oldest = [...dpCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
            if (oldest) dpCache.delete(oldest[0]);
        }
    } else if (hit) {
        return hit.buf; // DP ফেচ ব্যর্থ হলে পুরনো ক্যাশড DP-ই ব্যবহার করো।
    }
    return buf;
}

async function getCachedInviteCode(sock, groupJid) {
    const now = Date.now();
    const hit = inviteCache.get(groupJid);
    if (hit && now - hit.ts < INVITE_CACHE_TTL_MS && hit.code) return hit.code;
    let code = null;
    try {
        if (typeof sock.groupInviteCode === 'function') {
            code = await sock.groupInviteCode(groupJid);
        }
    } catch {}
    if (typeof code === 'string' && code) {
        inviteCache.set(groupJid, { code, ts: now });
        return code;
    }
    // অ্যাডমিন না থাকলে groupInviteCode ব্যর্থ হয় — তখন শুধু আগের
    // ক্যাশড কোড (১ ঘণ্টা TTL) ফেরে; ক্যাশ না থাকলে null (যাচাইকৃত
    // অফিসিয়াল কোডে কোনো ফলব্যাক নেই — ভুল/পুরনো কোড বানানো হয় না)।
    return hit?.code || null;
}

// ---------- কার্ড বডি (§২ টেমপ্লেট) ----------
// checklist: { intro: true/false/null } — একক জয়েনারের .intro অবস্থা
// (growthEngine.getProfile); ব্যাচে null (অজানা → ⬜ গাইড হিসেবে)।
// ডাউনলোড/ভিডিও ধাপ "বাটন ট্যাপ" হিসেবে গোনা হয় না এখানে — এটা গাইড,
// নজরদারি নয় (গবেষক F3-র সৎ সীমা)।
function buildWelcomeBody({ groupName, greeting, joiners, total, inviterName, inviterCount, inviterRank, checklist }) {
    const names = joiners.map((j) => mentionToken(j.jid)).join(' ');
    const lines = [];
    lines.push('❖ 𝐀𝐈𝐍𝐂𝐑𝐀𝐃 𝐌𝐎𝐃𝐒 ❖');
    lines.push(`${greeting}, ${names}! 👋`);
    lines.push(`> ${groupName}-এ স্বাগতম!`);
    // D4 (ব্যাচ): একক জয়েনারে MEMBER #total; ব্যাচে প্রত্যেকের নম্বর
    // আলাদা (total-n+i) — ২য়–১৫তম জনও নিজের নম্বর পায়।
    if (joiners.length === 1) {
        lines.push(`> তুমি এখন \`MEMBER #${total}\``);
    } else {
        lines.push(`> নতুন মেম্বার ${joiners.length} জন — \`MEMBER #${Math.max(1, total - joiners.length + 1)}–#${total}\``);
    }
    // D4 মাইলস্টোন কাউন্টডাউন: পরের মাইলস্টোন পর্যন্ত বাকি।
    const nextMilestone = MILESTONES.find((m) => total < m);
    if (nextMilestone) {
        lines.push(`🎯 আর ${nextMilestone - total} জন হলেই ${nextMilestone} মেম্বার! 🎉`);
    }
    lines.push('');
    lines.push('`ডাউনলোড` `সেটআপ` `র‍্যাংক` — নিচের ড্রয়ার থেকে সব পাবে।');
    if (inviterName) {
        const goal = nextRankGoal(inviterCount || 0);
        lines.push('');
        lines.push(`👥 ইনভাইট করেছে: ${inviterName}${inviterRank ? ` (\`${inviterRank}\`)` : ''}`);
        if (goal) {
            lines.push(`ইনভাইট প্রগ্রেস: ${progressBar(inviterCount || 0, goal)} — পরের ধাপে আর ${goal - (inviterCount || 0)} জন!`);
        } else {
            lines.push(`ইনভাইট প্রগ্রেস: ${progressBar(inviterCount || 0, 25)} — 👑 সর্বোচ্চ র‍্যাংক!`);
        }
    }
    if (joiners.length > 1) {
        lines.push('');
        const numbered = joiners.map((j, i) => `${mentionToken(j.jid)} \`#${Math.max(1, total - joiners.length + 1 + i)}\``).join(' ');
        lines.push(`👥 নতুন মেম্বার (${joiners.length} জন): ${numbered}`);
    }
    lines.push('');
    lines.push('🥇 *গোল্ডেন রুলস*');
    lines.push('> ১. স্প্যাম / অশালীন কিছু নয়');
    lines.push('> ২. সবাইকে সম্মান করো');
    lines.push('> ৩. অচেনা লিংক শেয়ার কোরো না');
    lines.push('> ৪. প্রমো শুধু অ্যাডমিনের অনুমতিতে');
    lines.push('');
    // F3 ইন-কার্ড নিউ-মেম্বার চেকলিস্ট (গাইড — শুধু .intro অবস্থা আসল ডেটা)।
    const introDone = checklist && checklist.intro === true;
    lines.push('📋 *নতুন মেম্বার চেকলিস্ট*');
    lines.push(`${introDone ? '✅' : '⬜'} \`.intro\` দিয়ে প্রোফাইল দাও`);
    lines.push('⬜ ডাউনলোড হাব থেকে মড নাও');
    lines.push('⬜ সেটআপ ভিডিও দেখো');
    lines.push('⬜ ১ জন বন্ধুকে ইনভাইট করো');
    lines.push('');
    lines.push('📋 নিজের পরিচয় দিতে নিচের `ইন্ট্রো ফরম্যাট কপি` বাটনে ট্যাপ করো, তারপর এই কার্ডে রিপ্লাই দিয়ে পাঠাও।');
    return lines.join('\n');
}

// G1: ড্রয়ার আসলে ৩ সেকশন (ডিরেক্টিভ অনুযায়ী) — ডাউনলোড/সেটআপ,
// রুট/সাপোর্ট, কমিউনিটি/র‍্যাংক। G2: `.rules` রো → `.grules`
// (কোঅর্ডিনেটর-সিদ্ধান্ত: রিভিউয়ার B3 + স্ট্রিম ৪-এর অসঙ্গতি-ফ্ল্যাগ) —
// `.rules` ওনার-রুলস (main.js এক্সপ্লিসিট ব্রাঞ্চ, requireOwner), তাই
// ড্রয়ার থেকে "গ্রুপ রুলস" ট্যাপ ওনার-গেটে ধাক্কা খেত; `.grules`-ই
// ডেডিকেটেড গ্রুপ-রুলস কমান্ড (commands/grules.js)। টাইপ-করা `.rules`
// main.js ব্রাঞ্চ দিয়ে আগের মতোই কাজ করবে — এখানে শুধু ড্রয়ার-রো বদলেছে।
// F2: সেকশন ৩-এ `.myrank` রো + লাস্ট-আপডেট রো (`.aincradnews` নো-আর্গ
// → শেষ ব্রডকাস্ট দেখানো স্ট্রিম ৬-এর কমান্ডের কাজ; এখন নো-আর্গে
// ব্যবহার-নির্দেশ আসে — রো ভাঙা নয়, ভিউ এখনো বাকি)।
function buildDrawerSections() {
    return [
        {
            title: '📥 ডাউনলোড / সেটআপ',
            highlight_label: 'AINCRAD HUB',
            rows: [
                { header: '', title: '📥 ডাউনলোড লিংক', description: 'লেটেস্ট মড ডাউনলোড লিংক', id: '.aincradlink' },
                { header: '', title: '🎬 সেটআপ ভিডিও', description: 'ধাপে ধাপে সেটআপ টিউটোরিয়াল', id: '.aincradvideo' }
            ]
        },
        {
            title: '🛠️ রুট / সাপোর্ট',
            highlight_label: 'HELP',
            rows: [
                { header: '', title: '🛠️ রুট / সাহায্য', description: 'রুট ও সেটআপ সাহায্য', id: '.aincradhelp' },
                { header: '', title: '📜 গ্রুপ রুলস', description: 'স্প্যাম / ভদ্রতা / প্রমো নীতি', id: '.grules' }
            ]
        },
        {
            title: '🏆 কমিউনিটি / র‍্যাংক',
            highlight_label: 'GROWTH',
            rows: [
                { header: '', title: '🏆 টপ ইনভাইটার', description: 'সেরা ইনভাইটারদের তালিকা', id: '.topinvite' },
                { header: '', title: '👥 আমার স্কোয়াড', description: 'তোমার ইনভাইট করা মেম্বাররা', id: '.squad' },
                { header: '', title: '🎖️ আমার র‍্যাংক', description: 'তোমার ইনভাইট / র‍্যাংক / প্রগ্রেস', id: '.myrank' },
                { header: '', title: '📰 সর্বশেষ আপডেট', description: 'গ্রুপের শেষ অফিসিয়াল আপডেট', id: '.aincradnews' }
            ]
        }
    ];
}

async function buildInviteUrl(sock, groupJid) {
    const code = await getCachedInviteCode(sock, groupJid);
    if (code) {
        const text = `🌟 AINCRAD MODE গ্রুপে জয়েন করো! 🎮\nমড, সেটআপ ভিডিও আর কমিউনিটি — সব এক জায়গায়।\nhttps://chat.whatsapp.com/${code}`;
        return `https://wa.me/?text=${encodeURIComponent(text)}`;
    }
    return null;
}

// ---------- ওয়েলকাম কার্ড সেন্ড ----------
// T1: অ্যাভাটার-ফেচ + ইনভাইট-কোড-ফেচ Promise.allSettled-এ প্যারালাল
// (সিরিয়াল ওয়াটারফল নয়); ব্যানার-কম্পোজ তারপর। presence আগেই
// handleParticipantUpdate-এ fire-and-forget হয়েছে (≤150ms বাজেট)।
async function sendWelcomeCard(sock, groupJid, joiners, meta = {}) {
    const total = meta.total || 0;
    const groupName = meta.groupName || 'AINCRAD MODE';
    const greeting = getDhakaGreeting();
    const mentions = joiners.map((j) => normalizeJid(j.jid));
    const body = buildWelcomeBody({
        groupName, greeting, joiners, total,
        inviterName: meta.inviterName || null,
        inviterCount: meta.inviterCount || 0,
        inviterRank: meta.inviterRank || null,
        checklist: meta.checklist || null
    });

    const buttonEngine = lazyRequire('../buttonEngine');
    const cardGen = lazyRequire('./welcomeCardGen');

    // ব্যানার: stream 1-এর composeWelcome({ avatarBuffer, displayName,
    // memberNo }); null/ব্যর্থ হলে গ্রুপ-DP ফলব্যাক।
    let banner = null;
    if (cardGen && typeof cardGen.composeWelcome === 'function') {
        try {
            // প্যারালাল প্রি-ওয়ার্ম: অ্যাভাটার + ইনভাইট-কোড একসাথে।
            const [avatarRes, inviteRes] = await Promise.allSettled([
                (async () => {
                    try {
                        const picUrl = await sock.profilePictureUrl(joiners[0].jid, 'image');
                        if (!picUrl) return null;
                        const res = await fetch(picUrl);
                        if (res?.ok) return Buffer.from(await res.arrayBuffer());
                    } catch {}
                    return null;
                })(),
                buildInviteUrl(sock, groupJid)
            ]);
            const avatarBuffer = avatarRes.status === 'fulfilled' ? avatarRes.value : null;
            const inviteUrl = inviteRes.status === 'fulfilled' ? inviteRes.value : null;
            // i-3: ব্যানারে JID-নম্বর নয়, পুশ-নাম (meta.displayNames থেকে;
            // না থাকলে JID-নম্বর ফলব্যাক — composeWelcome নিজে পরিষ্কার করে)।
            const displayName = (meta.displayNames && meta.displayNames[normalizeJid(joiners[0].jid)])
                || (joiners[0] ? joiners[0].jid.split('@')[0].split(':')[0] : '');
            const out = await cardGen.composeWelcome({
                avatarBuffer,
                displayName,
                memberNo: total
            });
            banner = Buffer.isBuffer(out) ? out : (out && Buffer.isBuffer(out.buffer) ? out.buffer : null);
            if (inviteUrl) meta._inviteUrl = inviteUrl;
        } catch (err) {
            console.warn('[AINCRAD-WELCOME] composeWelcome failed, DP fallback:', err?.message || err);
            banner = null;
        }
    }
    if (!banner) banner = await getGroupDpBuffer(sock, groupJid);
    if (!banner && cardGen && typeof cardGen.getFallbackLogo === 'function') {
        try {
            const logo = await cardGen.getFallbackLogo();
            banner = Buffer.isBuffer(logo) ? logo : null;
        } catch {}
    }

    const inviteUrl = meta._inviteUrl || await buildInviteUrl(sock, groupJid);
    const buttons = [
        { text: '📋 মেনু ড্রয়ার', type: 'single_select', sections: buildDrawerSections() },
        { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: DOWNLOAD_HUB_URL },
        inviteUrl
            ? { text: '🚀 বন্ধুদের ইনভাইট', type: 'cta_url', url: inviteUrl }
            : { text: '🌐 অফিসিয়াল সাইট', type: 'cta_url', url: 'https://prime-web.netlify.app/' },
        // F1: ৫ম বাটন — 🛠️ রুট হেল্প (quick_reply `.aincradhelp`)।
        // মোট ৫ বাটন, ৬-সীমার ভেতরে; ৬ষ্ঠ স্লট ইচ্ছা করে খালি।
        { text: '🛠️ রুট হেল্প', id: '.aincradhelp', type: 'quick_reply' },
        { text: '📋 ইন্ট্রো ফরম্যাট কপি', id: 'copy_aincrad_intro', type: 'cta_copy', copyCode: INTRO_COPY_TEXT, copyInFallback: true }
    ];

    let sent = null;
    if (buttonEngine && typeof buttonEngine.sendInteractiveCard === 'function') {
        try {
            sent = await buttonEngine.sendInteractiveCard(sock, groupJid, {
                body,
                footer: CARD_FOOTER,
                headerTitle: 'AINCRAD MODE • Ishak Ai',
                headerSubtitle: `${greeting} • MEMBER #${total}`,
                headerType: banner ? 'image' : 'text',
                headerImage: banner,
                // T7: ফলব্যাক-চেইনে গ্রুপে লিংক বাঁচাতে বাধ্যতামূলক।
                allowGroupLinks: true,
                buttons,
                mentions
            });
        } catch (err) {
            console.warn('[AINCRAD-WELCOME] card relay failed:', err?.message || err);
            sent = null;
        }
    }
    if (sent?.key?.id) welcomeSentIds.set(sent.key.id, { groupJid, ts: Date.now() });

    if (!sent) {
        // রিলে-ফেইল ফলব্যাক: ইমেজ+ক্যাপশন (ক্যাপশনে কপি-কী-ও থাকে)।
        // T7: cta_copy না থাকলেও ইন্ট্রো ফরম্যাট কোড-ব্লকে ক্যাপশনে যায়।
        const caption = `${body}\n\n📋 *ইন্ট্রো ফরম্যাট:* \`${INTRO_COPY_TEXT}\`\n🔗 *ডাউনলোড হাব:* ${DOWNLOAD_HUB_URL}\n\n_${CARD_FOOTER}_`;
        try {
            if (banner) {
                sent = await sock.sendMessage(groupJid, { image: banner, caption, mentions });
            } else {
                sent = await sock.sendMessage(groupJid, { text: caption, mentions });
            }
            if (sent?.key?.id) welcomeSentIds.set(sent.key.id, { groupJid, ts: Date.now() });
        } catch (err) {
            console.error('[AINCRAD-WELCOME] fallback send failed:', err?.message || err);
        }
    }
    return sent;
}

// ---------- গ্রোথ হুক (stream 2 growthEngine — না থাকলে স্কিপ) ----------
// m-3: রেকর্ড আর সেলিব্রেশন আলাদা — কার্ড পাঠানোর আগেই ইনভাইট রেকর্ড
// হয়, তাই কার্ডে ইনভাইটারের প্রগ্রেস নতুন জয়েনারসহ (এক-জয়েন পিছিয়ে নয়)।
// m-2: মাইলস্টোন গ্রুপ-টোটালের (সব ইনভাইটারের যোগফল) — fired-সেট
// গ্রুপ-ব্যাপী, তাই ব্যক্তিগত কাউন্ট দিয়ে মাপলে দ্বিতীয় ইনভাইটার
// কখনো সেলিব্রেশন পেত না। groupTotal লিডারবোর্ড-যোগফল থেকে (টপ-৫০
// ক্যাপ — ৫০ জনের বেশি ইনভাইটার হলে যোগফল কম দেখাতে পারে, মাইলস্টোন
// দেরিতে ফায়ার হবে, আগেভাগে নয়; সঠিক group.total-এর জন্য growthEngine-এ
// getGroupTotal এক্সপোর্ট লাগবে — stream 6-এর নোট)।
async function recordInviteOnly(sock, groupJid, inviterJid, joinerJid) {
    const growth = lazyRequire('./growthEngine');
    if (!growth || typeof growth.recordInvite !== 'function') return null;
    try {
        // recordInvite(groupJid, inviter, invitee) — sync; ফেরে
        // { counted, total, rank, rankUp, previousRank } (total = ব্যক্তিগত)।
        // canonical কি (M-2): LID/PN এক বাকেটে।
        const inviter = canonicalJid(inviterJid);
        const joiner = canonicalJid(joinerJid);
        const res = await growth.recordInvite(groupJid, inviter, joiner);
        // গোনা হয়নি (ডুপ্লিকেট/সেলফ-ইনভাইট) — প্রগ্রেসের জন্য আগের
        // কাউন্টসহ ফেরো, কিন্তু সেলিব্রেশন নয়।
        if (!res || !res.counted) {
            return res
                ? { inviterJid: inviter, count: res.total, rank: res.rank?.key || null, rankLabel: res.rank?.label || null, rankUp: false, milestone: null, top3: [], counted: false }
                : null;
        }
        const count = res.total;
        const rank = res.rank;
        const info = { inviterJid: inviter, count, rank: rank?.key || null, rankLabel: rank?.label || null, rankUp: Boolean(res.rankUp), milestone: null, top3: [], counted: true };

        // গ্রুপ-টোটাল (মাইলস্টোনের ভিত্তি)।
        let groupTotal = count;
        try {
            if (typeof growth.getLeaderboard === 'function') {
                const board = growth.getLeaderboard(groupJid, 50) || [];
                groupTotal = board.reduce((s, e) => s + (Number(e.count) || 0), 0);
            }
        } catch {}
        info.groupTotal = groupTotal;

        // মাইলস্টোন (২৫/৫০/১০০/২৫০/৫০০/১০০০) — গ্রুপ-টোটালে মাপা।
        // checkMilestone(groupJid, total) ফেরে { milestone, top3 } বা null।
        let hit = null;
        if (typeof growth.checkMilestone === 'function') {
            hit = await growth.checkMilestone(groupJid, groupTotal);
        } else if (MILESTONES.includes(groupTotal)) {
            hit = { milestone: groupTotal, top3: [] };
        }
        if (hit) {
            info.milestone = hit.milestone;
            info.top3 = Array.isArray(hit.top3) ? hit.top3 : [];
        }
        return info;
    } catch (err) {
        console.warn('[AINCRAD-GROWTH] record failed:', err?.message || err);
        return null;
    }
}

// র‍্যাংক-আপ শাউটআউট + মাইলস্টোন কার্ড (ওয়েলকাম কার্ডের পরে পাঠানো হয়)।
async function sendInviteCelebration(sock, groupJid, info) {
    if (!info) return;
    try {
        const growth = lazyRequire('./growthEngine');
        if (info.rankUp) {
            const rankText = (growth && typeof growth.rankUpText === 'function')
                ? growth.rankUpText(info.inviterJid, { label: info.rankLabel, key: info.rank })
                : `🏆 র‍্যাংক আপ: ${info.rankLabel || ''}!`;
            await sock.sendMessage(groupJid, {
                text: `> 🎉 *লেভেল আপ!*\n> ${rankText}\n> মোট ইনভাইট: \`${info.count}\` জন\n\n_${CARD_FOOTER}_`,
                mentions: [normalizeJid(info.inviterJid)]
            }).catch(() => {});
        }
        if (info.milestone) {
            const top3 = info.top3 || [];
            const topLines = top3.map((t, i) => {
                const jid = normalizeJid(t.jid || t.userJid || t.id || '');
                const c = t.count ?? t.invites ?? 0;
                return `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${jid ? mentionToken(jid) : '—'} — \`${c}\` ইনভাইট`;
            }).join('\n');
            const topMentions = top3.map((t) => normalizeJid(t.jid || t.userJid || t.id || '')).filter(Boolean);
            await sock.sendMessage(groupJid, {
                text: `> 🏆 *মাইলস্টোন — ${info.milestone} ইনভাইট!*\n> ${mentionToken(info.inviterJid)}-এর ইনভাইটে গ্রুপ ${info.milestone} ইনভাইট ছুঁলো! 🎉\n${topLines ? `\n*টপ ৩ ইনভাইটার:*\n${topLines}` : ''}\n\n_ধন্যবাদ — তোমাদের জন্যই কমিউনিটি বাড়ছে!_\n\n_${CARD_FOOTER}_`,
                mentions: [normalizeJid(info.inviterJid), ...topMentions]
            }).catch(() => {});
        }
    } catch (err) {
        console.warn('[AINCRAD-GROWTH] celebrate failed:', err?.message || err);
    }
}

// পুরনো এক-ধাপ হুক (সামঞ্জস্যের জন্য রাখা): রেকর্ড + সেলিব্রেশন একসাথে।
async function trackInviteAndCelebrate(sock, groupJid, inviterJid, joinerJid) {
    const info = await recordInviteOnly(sock, groupJid, inviterJid, joinerJid);
    if (info) await sendInviteCelebration(sock, groupJid, info);
    return info;
}

// T5: ডিডুপ-Map বাউন্ডেড (LRU ক্যাপ) — রেইডে Map ফুলে RAM খায় না।
function isDuplicateJoin(groupJid, jid) {
    const key = `${groupJid}:${canonicalJid(jid)}`;
    const now = Date.now();
    const last = dupGuard.get(key) || 0;
    if (now - last < DUP_GUARD_MS) return true;
    dupGuard.set(key, now);
    // মেয়াদোত্তীর্ণ ঝাড়া, তারপরও বেশি থাকলে সবচেয়ে পুরনো উচ্ছেদ (LRU)।
    for (const [k, ts] of dupGuard) if (now - ts > DUP_GUARD_MS) dupGuard.delete(k);
    while (dupGuard.size > MAX_DUP_GUARD) {
        const oldest = dupGuard.keys().next().value;
        if (oldest === undefined) break;
        dupGuard.delete(oldest);
    }
    return false;
}

// T5: রেইড-সন্দেহ (এক ব্যাচে ১৫ জনের বেশি) হলে ওনারকে DM অ্যালার্ট
// (ড্রপ নয় — সবাই কার্ড/কাউন্টে থাকে)। best-effort, কখনো throw নয়।
async function alertOwnerOfRaid(sock, groupJid, groupName, count) {
    try {
        const settings = (() => { try { return require('../../settings'); } catch { return {}; } })();
        let digits = String(settings.rootSuperOwner || '').replace(/\D/g, '');
        if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
        if (!digits) return;
        const ownerJid = `${digits}@s.whatsapp.net`;
        await sock.sendMessage(ownerJid, {
            text: `⚠️ *AINCRAD রেইড-সতর্কতা*\n> গ্রুপ: ${groupName || groupJid}\n> এক ব্যাচে \`${count}\` জন জয়েন করেছে (সীমা ${MAX_MENTIONS_PER_CARD})।\n> সবাইকে কার্ডে স্বাগতম জানানো হয়েছে — ড্রপ করা হয়নি। অ্যাডমিনরা একটু নজর রাখবেন।`
        }).catch(() => {});
    } catch {}
}

async function flushJoinBatch(sock, groupJid) {
    const batch = pendingJoins.get(groupJid);
    if (!batch) return;
    pendingJoins.delete(groupJid);
    if (!batch.timer) return;
    const allMembers = batch.members;
    if (!allMembers.length) return;
    try {
        const meta = await sock.groupMetadata(groupJid);
        const groupName = meta?.subject || 'AINCRAD MODE';
        // T2: MEMBER # অফ-বাই-ওয়ান ফিক্স — ফ্লাশ-সময়ে তালিকায় না থাকা
        // জয়েনারদেরও গোনা হয় (রেসে metadata পিছিয়ে থাকলে)।
        const inList = new Set((meta?.participants || []).map((p) => normalizeJid(p.id || p.jid || '')));
        const missing = allMembers.filter((m) => !inList.has(normalizeJid(m.jid))).length;
        const total = (meta?.participants?.length || 0) + missing;
        // i-3: পুশ-নাম (notify) — ব্যানারে JID-নম্বরের বদলে নাম যায়।
        const displayNames = {};
        for (const p of (meta?.participants || [])) {
            const jid = normalizeJid(p.id || p.jid || '');
            const name = String(p.notify || p.name || '').trim();
            if (jid && name) displayNames[jid] = name;
        }

        // m-3: কার্ডের আগেই ইনভাইট রেকর্ড (সবার) — কার্ডে তাজা প্রগ্রেস।
        const growth = lazyRequire('./growthEngine');
        const inviteInfos = [];
        for (const m of allMembers) {
            const inviter = m.inviter ? canonicalJid(m.inviter) : null;
            const joiner = canonicalJid(m.jid);
            if (inviter && inviter !== joiner) {
                const info = await recordInviteOnly(sock, groupJid, inviter, joiner);
                if (info) inviteInfos.push(info);
            }
        }

        // ইনভাইটার-তথ্য: একক জয়েনারের ক্ষেত্রে কার্ডে প্রগ্রেস বার দেখাও
        // (রেকর্ড-পরবর্তী তাজা কাউন্ট)।
        let inviterName = null; let inviterCount = 0; let inviterRank = null;
        let checklist = null;
        if (allMembers.length === 1) {
            const m0 = allMembers[0];
            if (m0.inviter) {
                const inv = canonicalJid(m0.inviter);
                inviterName = mentionToken(inv);
                const info = inviteInfos.find((x) => x.inviterJid === inv);
                if (info) {
                    inviterCount = info.count;
                    inviterRank = info.rankLabel || null;
                } else if (growth && typeof growth.getInviteCount === 'function') {
                    try { inviterCount = await growth.getInviteCount(groupJid, inv); } catch {}
                    if (growth && typeof growth.getRank === 'function') {
                        try { inviterRank = growth.getRank(inviterCount)?.label || null; } catch {}
                    }
                }
            }
            // F3: একক জয়েনারের .intro অবস্থা (স্বেচ্ছা-প্রোফাইল ডেটা)।
            try {
                if (growth && typeof growth.getProfile === 'function') {
                    checklist = { intro: Boolean(growth.getProfile(groupJid, canonicalJid(m0.jid))) };
                }
            } catch {}
        }

        // T5: ১৫ জন করে চাঙ্ক-কার্ড (সর্বোচ্চ ৫ কার্ড); বাকিরা কাউন্ট-লাইনে।
        const chunks = [];
        for (let i = 0; i < allMembers.length; i += MAX_MENTIONS_PER_CARD) {
            chunks.push(allMembers.slice(i, i + MAX_MENTIONS_PER_CARD));
        }
        const cardChunks = chunks.slice(0, MAX_CARDS_PER_FLUSH);
        const overflowCount = allMembers.length - cardChunks.reduce((s, c) => s + c.length, 0);
        for (const chunk of cardChunks) {
            await sendWelcomeCard(sock, groupJid, chunk, { total, groupName, inviterName, inviterCount, inviterRank, checklist, displayNames });
        }
        if (overflowCount > 0) {
            await sock.sendMessage(groupJid, { text: `👥 আরও \`${overflowCount}\` জন নতুন মেম্বার জয়েন করেছে — সবাইকে স্বাগতম! 🎉\n\n_${CARD_FOOTER}_` }).catch(() => {});
        }
        // T5: রেইড-সন্দেহে ওনার অ্যালার্ট (১৫+ জয়েন)।
        if (allMembers.length > MAX_MENTIONS_PER_CARD) {
            await alertOwnerOfRaid(sock, groupJid, groupName, allMembers.length);
        }
        // সেলিব্রেশন ওয়েলকাম কার্ডের পরে।
        for (const info of inviteInfos) {
            await sendInviteCelebration(sock, groupJid, info);
        }
    } catch (err) {
        console.error('[AINCRAD-WELCOME] flush failed:', err?.message || err);
    }
}

function queueJoin(sock, groupJid, jid, inviter) {
    let batch = pendingJoins.get(groupJid);
    if (!batch) {
        batch = { members: [], timer: null };
        pendingJoins.set(groupJid, batch);
        batch.timer = setTimeout(() => flushJoinBatch(sock, groupJid), BURST_WAIT_MS);
        if (batch.timer.unref) batch.timer.unref();
    }
    batch.members.push({ jid: canonicalJid(jid), inviter: inviter ? canonicalJid(inviter) : null });
}

// ---------- participants-হ্যান্ডলার হুক ----------
// main.js handleGroupParticipantUpdate থেকে ডাকা হয়।
// AINCRAD গ্রুপের add ইভেন্ট হ্যান্ডল করলে true ফেরে (লেগ্যাসি
// টেক্সট-ওয়েলকাম তখন স্কিপ হয়); অন্য গ্রুপে false।
async function handleParticipantUpdate(sock, update) {
    try {
        if (!sock || !update?.id || update.action !== 'add') return false;
        const groupJid = update.id;
        if (!groupJid.endsWith('@g.us')) return false;
        const participants = update.participants || [];
        if (!participants.length) return false;

        // জয়েন-ইভেন্টে ১৫০ms-এর মধ্যে composing প্রেজেন্স (fire-and-forget)।
        try { sock.sendPresenceUpdate?.('composing', groupJid); } catch {}

        const aincradOn = isAincradFeatureOn(groupJid, 'welcome');
        const legacyOn = await isWelcomeOn(groupJid).catch(() => false);
        if (!aincradOn && !legacyOn) return false;
        // লেগ্যাসি-মাত্র গ্রুপ (AINCRAD ফিচার OFF) — পুরনো পথেই চলুক।
        if (!aincradOn && legacyOn) return false;

        const botJid = normalizeJid(sock?.user?.id || '');
        const botNum = botJid.split('@')[0];
        // m-6: কিউ-তে অন্তত একজন ঢুকলেই true — শূন্য-মেম্বার কিউতে
        // (বট-নিজে/ডুপ্লিকেট সব স্কিপ) false, লেগ্যাসি পথ চলতে পারে।
        let queued = 0;
        for (const raw of participants) {
            const jid = canonicalJid(typeof raw === 'string' ? raw : (raw?.id || raw?.jid || ''));
            if (!jid) continue;
            // বটের নিজের জয়েন ইগনোর।
            if (jid === botJid || jid.split('@')[0] === botNum) continue;
            if (isDuplicateJoin(groupJid, jid)) continue;
            const author = update.author ? canonicalJid(update.author) : null;
            queueJoin(sock, groupJid, jid, author && author !== jid ? author : null);
            queued += 1;
        }
        return queued > 0;
    } catch (err) {
        console.error('[AINCRAD-WELCOME] handleParticipantUpdate failed:', err?.message || err);
        return false;
    }
}

// ---------- .intro রিপ্লাই (ওয়েলকাম কার্ডে রিপ্লাই দিয়ে প্রোফাইল) ----------
function isWelcomeCardReply(message) {
    try {
        const quoted = message?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        if (!quoted) return null;
        const stanzaId = message?.message?.extendedTextMessage?.contextInfo?.stanzaId;
        if (!stanzaId) return null;
        const hit = welcomeSentIds.get(stanzaId);
        if (!hit) return null;
        if (Date.now() - hit.ts > WELCOME_MSG_TRACK_TTL_MS) {
            welcomeSentIds.delete(stanzaId);
            return null;
        }
        return hit;
    } catch { return null; }
}

// m-8: `.intro` পার্সার একটাই আচরণ — commands/intro.js:parseIntroArgs-এর
// সাথে মিলিয়ে: '|' বা নিউলাইনে ভাগ, key: value; লেবেল বাংলা/ইংরেজি
// দুটোই চলে (নাম/name, ফোন/phone/মোবাইল, root/non-root/রুট,
// uid/ইউআইডি)। দুটো ফাংশন এখনো আলাদা ফাইলে, কিন্তু আচরণ এক —
/// শেয়ার্ড মডিউলে তোলা পরের পরিষ্কারের কাজ (intro.js স্ট্রিম ৬-এর নয়,
// তবে এই পাসের মালিকানায় নেই বলে এখানে আচরণ-মিলই ফিক্স)।
function parseIntroProfile(text) {
    // `.intro` প্রিফিক্স থাকলে ছাঁটো (প্রথম অংশের key ".intro নাম" হতো)।
    const s = String(text || '').replace(/^\s*\.intro\b/i, '');
    if (!/(নাম|ফোন|root|uid|ইউআইডি|মোবাইল)/i.test(s)) return null;
    const out = { name: '', phone: '', root: '', uid: '', raw: s.slice(0, 500) };
    const normKey = (k) => String(k || '').trim().toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
    for (const part of s.split(/[|\n]/)) {
        const idx = part.indexOf(':');
        if (idx === -1) continue;
        const key = normKey(part.slice(0, idx));
        const value = part.slice(idx + 1).trim().slice(0, 80);
        if (!value) continue;
        if (key === 'নাম' || key === 'name') out.name = value;
        else if (key === 'ফোন' || key === 'phone' || key === 'মোবাইল') out.phone = value;
        else if (key === 'root/non-root' || key === 'root' || key === 'রুট' || key === 'non-root') out.root = value;
        else if (key === 'uid' || key === 'ইউআইডি') out.uid = value;
    }
    return out;
}

// M-1 ডিডুপ: একই ইউজারের .intro রিপ্লাই ২৪ ঘণ্টায় একবারই হ্যান্ডল হয়।
// growthEngine-এ isIntroReplyHandled/markIntroReplyHandled(groupJid,
// userJid) থাকলে সেটাই (stream 6, reviewer T4); না থাকলে typeof-চেক
// দিয়ে ইন-মেমোরি Set ফলব্যাক — ক্র্যাশ নয়। অসম্পূর্ণ প্রোফাইলে mark
// হয় না (ইউজার ঠিক করে আবার দিতে পারে); শুধু সফল সেভেই mark।
function isIntroReplyHandled(growth, groupJid, userJid) {
    if (!userJid) return false;
    try {
        if (growth && typeof growth.isIntroReplyHandled === 'function') {
            return Boolean(growth.isIntroReplyHandled(groupJid, userJid));
        }
    } catch {}
    return introReplyHandledFallback.has(`${groupJid}:${userJid}`);
}

function markIntroReplyHandled(growth, groupJid, userJid) {
    if (!userJid) return;
    try {
        if (growth && typeof growth.markIntroReplyHandled === 'function') {
            growth.markIntroReplyHandled(groupJid, userJid);
            return;
        }
    } catch {}
    introReplyHandledFallback.set(`${groupJid}:${userJid}`, Date.now());
    if (introReplyHandledFallback.size > MAX_INTRO_DEDUP) {
        const oldest = introReplyHandledFallback.keys().next().value;
        if (oldest !== undefined) introReplyHandledFallback.delete(oldest);
    }
}

async function handleIntroReply(sock, chatId, message, rawText) {
    try {
        if (!sock || !String(chatId || '').endsWith('@g.us')) return false;
        const text = String(rawText || '');
        // M-1: `.intro` কমান্ডের মালিক শুধু commands/intro.js — এই হুক
        // `.intro` দিয়ে শুরু হওয়া মেসেজ ছোঁবে না (কার্ডে রিপ্লাই দিয়েও
        // `.intro ...` লিখলে সেটা কমান্ড-ডিসপ্যাচেই যাবে — ডাবল নয়)।
        // এখানে শুধু ওয়েলকাম-কার্ডে রিপ্লাই দিয়ে লেখা প্লেইন-টেক্সট প্রোফাইল।
        if (text.trim().toLowerCase().startsWith('.intro')) return false;
        const quotedWelcome = isWelcomeCardReply(message);
        if (!quotedWelcome) return false;
        if (!isAincradFeatureOn(chatId, 'growth') && !isAincradFeatureOn(chatId, 'welcome')) return false;
        const profile = parseIntroProfile(text);
        if (!profile) return false;
        const sender = canonicalJid(message?.key?.participant || message?.key?.remoteJid || '');
        if (!sender) return false;
        const growth = lazyRequire('./growthEngine');
        // একই ইউজারের রিপ্লাই ২৪ ঘণ্টায় একবারই (stream 6 ডিডুপ)।
        if (isIntroReplyHandled(growth, chatId, sender)) return true;
        let introOk = true;
        if (growth && typeof growth.recordIntro === 'function') {
            try {
                const res = await growth.recordIntro(chatId, sender, profile);
                // recordIntro-তে নাম + UID দুটোই লাগে; না থাকলে ok:false।
                introOk = res?.ok !== false;
            } catch { introOk = true; }
        }
        if (!introOk) {
            return sock.sendMessage(chatId, {
                text: `> ⚠️ *প্রোফাইল অসম্পূর্ণ*\n> ${mentionToken(sender)} — প্রোফাইল সেভ হতে নাম + UID দুটোই লাগবে।\n> ফরম্যাট: \`.intro নাম: তোমার নাম | ফোন: 01XXXXXXXXX | Root/Non-Root: Root | UID: তোমার UID\`\n\n_${CARD_FOOTER}_`,
                mentions: [sender]
            }, message ? { quoted: message } : {}).then(() => true);
        }
        // সফল সেভের পরেই mark (অসম্পূর্ণ হলে ইউজার আবার দিতে পারে)।
        markIntroReplyHandled(growth, chatId, sender);
        // 👑 রিঅ্যাক্ট + প্রোফাইল-সেভ কনফার্মেশন।
        // (L-3 নোট: "VERIFIED" লেবেল সরানো — কোনো যাচাই হয় না, শুধু সেভ।)
        try { await sock.sendMessage(chatId, { react: { text: '👑', key: message.key } }); } catch {}
        await sock.sendMessage(chatId, {
            text: `> 👑 *প্রোফাইল সেভ হয়েছে*\n> ${mentionToken(sender)} — তোমার প্রোফাইল সেভ হয়েছে! ✅\n> নাম: \`${profile.name || '—'}\` | UID: \`${profile.uid || '—'}\`\n> AINCRAD MODE-এ স্বাগতম! 🎮\n\n_${CARD_FOOTER}_`,
            mentions: [sender]
        }, message ? { quoted: message } : {});
        return true;
    } catch (err) {
        console.error('[AINCRAD-WELCOME] intro reply failed:', err?.message || err);
        return false;
    }
}

// ---------- AINCRAD অটো-এনাবল (বুট-স্ক্যান) ----------
// index.js open শাখা থেকে fire-and-forget ডাকা হয়।
// M-3: নাম-মিল শুধু প্রি-ফিল্টার — আসল যাচাই JID-তে:
// sock.groupGetInviteInfo(VERIFIED_INVITE_CODE) দিয়ে যাচাইকৃত
// "AINCRAD MODE" গ্রুপের canonical JID বের করে শুধু সেই JID-ই
// অটো-এনাবল হয়। নামে AINCRAD থাকা ভুয়া গ্রুপ আর এনাবল হয় না।
// লুকআপ ফেল করলে fail-closed (লগ + স্কিপ; অ্যাডমিন `.welcome on`
// দিয়ে হাতে চালাতে পারবে)।
// T8/m-1: অটো-এনাবল একবারই — অ্যাডমিন OFF করা ফিচার (disabledByAdmin)
// কখনো অটো-ON নয়; setAincradFeatures(..., { auto: true }) সেটা মানে।
// addWelcome-ও শুধু তখনই, যখন welcome ব্লকড নয় (কাস্টম মেসেজ
// lib/index.js:addWelcome-এ সংরক্ষিত থাকে)।
async function scanAincradGroups(sock) {
    if (bootScanDone) return { scanned: 0, enabled: 0, alreadyDone: true };
    bootScanDone = true;
    let scanned = 0; let enabled = 0;
    try {
        if (!sock || typeof sock.groupFetchAllParticipating !== 'function') {
            console.warn('[AINCRAD-BOOT] groupFetchAllParticipating unavailable — boot scan skipped');
            return { scanned: 0, enabled: 0, skipped: true };
        }
        // যাচাইকৃত গ্রুপ-JID (fail-closed: না পেলে স্ক্যানই স্কিপ)।
        let verifiedJid = '';
        try {
            if (typeof sock.groupGetInviteInfo === 'function') {
                const info = await sock.groupGetInviteInfo(VERIFIED_INVITE_CODE);
                verifiedJid = normalizeJid(info?.id || '');
            } else {
                console.warn('[AINCRAD-BOOT] groupGetInviteInfo unavailable — boot scan skipped (fail-closed)');
                return { scanned: 0, enabled: 0, skipped: true };
            }
        } catch (err) {
            console.warn('[AINCRAD-BOOT] verified-group lookup failed — boot scan skipped (fail-closed):', err?.message || err);
            return { scanned: 0, enabled: 0, skipped: true };
        }
        if (!verifiedJid) {
            console.warn('[AINCRAD-BOOT] verified group JID empty — boot scan skipped (fail-closed)');
            return { scanned: 0, enabled: 0, skipped: true };
        }
        const groups = await sock.groupFetchAllParticipating();
        const list = Array.isArray(groups) ? groups : Object.values(groups || {});
        for (const g of list) {
            const jid = normalizeJid(g?.id || '');
            const subject = String(g?.subject || '');
            if (!jid.endsWith('@g.us')) continue;
            scanned += 1;
            if (!/AINCRAD/i.test(subject)) continue;
            // নাম মিললেও JID না মিললে ভুয়া গ্রুপ — এনাবল নয়।
            if (jid !== verifiedJid) {
                console.log(`[AINCRAD-BOOT] name-matched but JID not verified, skipped: "${subject}" (${jid})`);
                continue;
            }
            try {
                await setAincradFeatures(jid, { welcome: true, autofaq: true, growth: true, antilink: true }, { auto: true });
                if (!isAincradAutoEnableBlocked(jid, 'welcome')) {
                    await addWelcome(jid, true);
                }
                enabled += 1;
                console.log(`[AINCRAD-BOOT] auto-enabled AINCRAD features in "${subject}" (${jid})`);
            } catch {}
        }
    } catch (err) {
        console.warn('[AINCRAD-BOOT] scan failed (non-fatal):', err?.message || err);
    }
    return { scanned, enabled };
}

module.exports = {
    VERIFIED_INVITE_CODE,
    DOWNLOAD_HUB_URL,
    INTRO_COPY_TEXT,
    BURST_WAIT_MS,
    MAX_MENTIONS_PER_CARD,
    DUP_GUARD_MS,
    getDhakaGreeting,
    progressBar,
    nextRankGoal,
    parseIntroProfile,
    getCachedInviteCode,
    getGroupDpBuffer,
    buildWelcomeBody,
    buildDrawerSections,
    sendWelcomeCard,
    handleParticipantUpdate,
    handleIntroReply,
    scanAincradGroups,
    isDuplicateJoin
};
