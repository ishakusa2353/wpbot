'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — Growth Engine.
 *
 * পারসিস্ট স্টোর: data/aincrad_growth.json — শুধু এই ইঞ্জিন লিখবে/পড়বে।
 * প্রাইভেসি-সীমা (হার্ড): সব ইউজারের সব মেসেজ স্টোর করা হয় না, মেসেজ
 * দিয়ে "নিজে ট্রেন" হওয়ার কিছু বানানো হয় না। স্টোর হয় শুধু:
 *  - স্বেচ্ছায় `.intro`-তে দেওয়া প্রোফাইল,
 *  - ইনভাইট-কাউন্ট / র‍্যাংক (unique-added সেট সহ),
 *  - মাইলস্টোন fired-সেট,
 *  - সাপ্তাহিক বাকেট + চ্যাম্পিয়ন আর্কাইভ,
 *  - `.intro` রিপ্লাই-হ্যান্ডল করা হয়েছে কিনা (পার-ইউজার টাইমস্ট্যাম্প)।
 *
 * সাপ্তাহিক বোর্ড (রিভিউয়ার F1): ISO সপ্তাহ, সোমবার ০০:০০ Asia/Dhaka
 * শুরু। রিসেট lazy — weekly ফাংশন ডাকার সময় সপ্তাহ বদলে গেলে আগের
 * সপ্তাহের #১ চ্যাম্পিয়ন-আর্কাইভে যায়, তারপর বাকেট শূন্য হয়।
 * all-time কাউন্ট (group.invites) কখনো রিসেট হয় না — সাপ্তাহিক বাকেট
 * আলাদা ফিল্ডে (group.weekly.counts) থাকে।
 *
 * সৎ সীমা: Railway FS ephemeral — data/aincrad_growth.json redeploy-এ
 * মুছে যায় (Supabase মাইগ্রেশন LATER, এই পেলোডে নয়)।
 * লেখা atomic (tmp + rename); require-এ একবার লোড হয়।
 */
const fs = require('fs');
const path = require('path');

// M-2 (Roni): স্টোর-কি canonical পরিচয় — একই ব্যক্তি LID-পরিচয়ে
// `.intro` দিলে / ইনভাইট করলে আলাদা বাকেটে জমত। canonicalUserJid
// (lib/group/canonicalId) LID→PN ম্যাপিং থাকলে রেজোলভ করে, না থাকলে
// bare JID-ই ফেরে (fail-closed — ভুল PN বানানো হয় না)। মডিউল লোডে
// ব্যর্থ হলে normalizeJid ফলব্যাক — ইঞ্জিন কখনো থামে না।
const canonicalIdMod = (() => { try { return require('./canonicalId'); } catch { return null; } })();
function canonicalJid(jid) {
    try {
        const c = canonicalIdMod && canonicalIdMod.canonicalUserJid(jid);
        if (c) return c;
    } catch {}
    return normalizeJid(jid);
}

const DATA_FILE = process.env.AINCRAD_GROWTH_DATA_FILE
    || path.join(__dirname, '..', '..', 'data', 'aincrad_growth.json');

const MILESTONES = [25, 50, 100, 250, 500, 1000];

// ঢাকা UTC+6, DST নেই — সপ্তাহ-হিসাব সরাসরি অফসেটে।
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
// introHandled এন্ট্রির TTL — welcomeSentIds-এর 24h-র সাথে মিলিয়ে।
const INTRO_HANDLED_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CHAMPIONS = 52; // ১ বছরের সাপ্তাহিক চ্যাম্পিয়ন — এর বেশি আর্কাইভ বাড়ে না।

// র‍্যাংক-সিঁড়ি: { key, label, min, next } — next null মানে সর্বোচ্চ র‍্যাংক।
const RANKS = [
    { key: 'supporter', label: '⚡ Supporter', min: 1, next: 3 },
    { key: 'scout', label: '🥉 Squad Scout', min: 3, next: 10 },
    { key: 'elite', label: '🥈 Aincrad Elite', min: 10, next: 25 },
    { key: 'legend', label: '👑 VIP Legend', min: 25, next: null }
];

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '').trim();
}

function emptyState() {
    return { version: 1, groups: {} };
}

function loadState() {
    try {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !parsed.groups || typeof parsed.groups !== 'object') {
            return emptyState();
        }
        return parsed;
    } catch {
        return emptyState();
    }
}

let state = loadState();

// Atomic write: একই ডিরেক্টরিতে tmp লিখে rename — আধা-লেখা ফাইল থাকে না।
function saveState() {
    try {
        const dir = path.dirname(DATA_FILE);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${DATA_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(tmp, DATA_FILE);
        return true;
    } catch (err) {
        try { console.error('[GROWTH] save failed:', err?.message || err); } catch {}
        return false;
    }
}

function getGroup(groupJid) {
    const gid = normalizeJid(groupJid);
    if (!state.groups[gid]) {
        state.groups[gid] = { invites: {}, total: 0, profiles: {}, milestonesFired: [] };
    }
    const g = state.groups[gid];
    if (!g.invites || typeof g.invites !== 'object') g.invites = {};
    if (!g.profiles || typeof g.profiles !== 'object') g.profiles = {};
    if (!Array.isArray(g.milestonesFired)) g.milestonesFired = [];
    // সাপ্তাহিক বাকেট / চ্যাম্পিয়ন আর্কাইভ / introHandled — পুরনো
    // স্টেট-ফাইলে না থাকলে lazy-ভাবে বসে (মাইগ্রেশন-স্ক্রিপ্ট লাগে না)।
    if (!g.weekly || typeof g.weekly !== 'object' || typeof g.weekly.counts !== 'object') {
        g.weekly = { weekId: getCurrentWeekId(), counts: {} };
    }
    if (!Array.isArray(g.champions)) g.champions = [];
    if (!g.introHandled || typeof g.introHandled !== 'object') g.introHandled = {};
    return g;
}

// ---------------------------------------------------------------- সপ্তাহ
/**
 * getCurrentWeekId(nowMs) — ঢাকা-সময়ে চলতি সপ্তাহের সোমবারের তারিখ
 * (YYYY-MM-DD)। সোমবার ০০:০০ Asia/Dhaka = সপ্তাহের শুরু।
 */
function getCurrentWeekId(nowMs = Date.now()) {
    const d = new Date(Number(nowMs) + DHAKA_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    const mondayOffset = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    return new Date(Date.UTC(y, m, day - mondayOffset)).toISOString().slice(0, 10);
}

function sortedCountEntries(countsObj) {
    return Object.entries(countsObj || {})
        .map(([jid, count]) => ({ jid, count: Number(count) || 0 }))
        .filter((e) => e.count > 0)
        .sort((a, b) => b.count - a.count || String(a.jid).localeCompare(String(b.jid)));
}

/**
 * ensureWeekly(group, nowMs) — সপ্তাহ বদলে গেলে আগের সপ্তাহের #১-কে
 * চ্যাম্পিয়ন-আর্কাইভে সেভ করে বাকেট রিসেট করে। কোনো ক্রন/টাইমার নয় —
 * lazy রিসেট (Railway রিস্টার্টে টাইমার মরার ঝুঁকি নেই)। রিসেট হলে
 * true ফেরে (persist-ও করে)।
 */
function ensureWeekly(group, nowMs = Date.now()) {
    const current = getCurrentWeekId(nowMs);
    if (!group.weekly || typeof group.weekly !== 'object' || typeof group.weekly.counts !== 'object') {
        group.weekly = { weekId: current, counts: {} };
        return false;
    }
    if (group.weekly.weekId === current) return false;
    const oldWeekId = group.weekly.weekId;
    const top = sortedCountEntries(group.weekly.counts)[0];
    if (top) {
        if (!Array.isArray(group.champions)) group.champions = [];
        group.champions.push({ weekId: oldWeekId, jid: top.jid, count: top.count, archivedAt: nowMs });
        if (group.champions.length > MAX_CHAMPIONS) {
            group.champions = group.champions.slice(-MAX_CHAMPIONS);
        }
    }
    group.weekly = { weekId: current, counts: {} };
    saveState();
    return true;
}

function getRank(count) {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    if (n < 1) {
        return { key: 'newcomer', label: '🌱 Newcomer', min: 0, next: 1, progress: 0 };
    }
    for (const r of RANKS) {
        if (n >= r.min && (r.next === null || n < r.next)) {
            const progress = r.next === null
                ? 1
                : Math.min(1, Math.max(0, (n - r.min) / (r.next - r.min)));
            return { key: r.key, label: r.label, min: r.min, next: r.next, progress };
        }
    }
    return { key: 'legend', label: '👑 VIP Legend', min: 25, next: null, progress: 1 };
}

/**
 * recordInvite(groupJid, inviterJid, inviteeJid)
 * অ্যান্টি-চিট: পার-গ্রুপ পার-ইনভাইটার uniqueAddedSet — একই ইউজারকে
 * বারবার রিমুভ-অ্যাড করলে পয়েন্ট বাড়ে না; inviter === invitee গুনবে না।
 * গোনা ইনভাইট all-time ও চলতি সপ্তাহ — দুই বাকেটেই ওঠে।
 */
function recordInvite(groupJid, inviterJid, inviteeJid) {
    const inviter = canonicalJid(inviterJid);
    const invitee = canonicalJid(inviteeJid);
    const group = getGroup(groupJid);
    const prevCount = (group.invites[inviter] && group.invites[inviter].count) || 0;
    const previousRank = getRank(prevCount);

    if (!inviter || !invitee || inviter === invitee) {
        return { counted: false, total: prevCount, rank: previousRank, rankUp: false, previousRank };
    }

    const rec = group.invites[inviter] || (group.invites[inviter] = { count: 0, added: [] });
    if (!Array.isArray(rec.added)) rec.added = [];
    if (rec.added.includes(invitee)) {
        return { counted: false, total: prevCount, rank: previousRank, rankUp: false, previousRank };
    }

    rec.added.push(invitee);
    rec.count = rec.added.length;
    group.total = Object.values(group.invites).reduce((s, r) => s + (r.count || 0), 0);
    // সাপ্তাহিক বাকেট: শুধু গোনা ইনভাইটই ওঠে (ডুপ/সেলফ নয়)।
    ensureWeekly(group);
    group.weekly.counts[inviter] = (group.weekly.counts[inviter] || 0) + 1;
    const rank = getRank(rec.count);
    saveState();
    return {
        counted: true,
        total: rec.count,
        rank,
        rankUp: rank.key !== previousRank.key,
        previousRank
    };
}

function getInviteCount(groupJid, userJid) {
    const group = getGroup(groupJid);
    const rec = group.invites[canonicalJid(userJid)];
    return (rec && rec.count) || 0;
}

/**
 * getGroupTotal(groupJid) — গ্রুপ-টোটাল: সব ইনভাইটারের কাউন্টের
 * সঠিক যোগফল (m-2 মাইলস্টোন-সঠিকতার জন্য)। group.total ফিল্ডের
 * ওপর ভরসা নয় — invites-ম্যাপ থেকে প্রতিবার নতুন করে যোগ করা হয়,
 * তাই পুরনো/আংশিক স্টেটেও সঠিক থাকে।
 */
function getGroupTotal(groupJid) {
    const group = getGroup(groupJid);
    return Object.values(group.invites || {})
        .reduce((s, rec) => s + (Number(rec && rec.count) || 0), 0);
}

function getLeaderboard(groupJid, limit = 10) {
    const group = getGroup(groupJid);
    const lim = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
    return sortedCountEntries(
        Object.fromEntries(Object.entries(group.invites).map(([jid, rec]) => [jid, rec.count || 0]))
    ).slice(0, lim).map((e) => ({ jid: e.jid, count: e.count, rank: getRank(e.count) }));
}

// ------------------------------------------------------- সাপ্তাহিক বোর্ড
function getWeeklyLeaderboard(groupJid, limit = 10) {
    const group = getGroup(groupJid);
    ensureWeekly(group);
    const lim = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
    return sortedCountEntries(group.weekly.counts)
        .slice(0, lim)
        .map((e) => ({ jid: e.jid, count: e.count, rank: getRank(e.count) }));
}

function getWeeklyPosition(groupJid, userJid) {
    const group = getGroup(groupJid);
    ensureWeekly(group);
    const uid = canonicalJid(userJid);
    const count = (group.weekly.counts[uid] || 0);
    if (!count) return { position: null, count: 0 };
    const idx = sortedCountEntries(group.weekly.counts).findIndex((e) => e.jid === uid);
    return { position: idx >= 0 ? idx + 1 : null, count };
}

function getAllTimePosition(groupJid, userJid) {
    const group = getGroup(groupJid);
    const uid = canonicalJid(userJid);
    const count = getInviteCount(groupJid, uid);
    if (!count) return { position: null, count: 0 };
    const sorted = sortedCountEntries(
        Object.fromEntries(Object.entries(group.invites).map(([jid, rec]) => [jid, rec.count || 0]))
    );
    const idx = sorted.findIndex((e) => e.jid === uid);
    return { position: idx >= 0 ? idx + 1 : null, count };
}

/** getChampion(groupJid) — গত সপ্তাহের চ্যাম্পিয়ন (আর্কাইভের শেষ এন্ট্রি), না থাকলে null। */
function getChampion(groupJid) {
    const group = getGroup(groupJid);
    if (!Array.isArray(group.champions) || !group.champions.length) return null;
    return { ...group.champions[group.champions.length - 1] };
}

function getChampions(groupJid) {
    const group = getGroup(groupJid);
    return Array.isArray(group.champions) ? group.champions.map((c) => ({ ...c })) : [];
}

// ------------------------------------------------------- .intro রিপ্লাই
function pruneIntroHandled(group, nowMs) {
    if (!group.introHandled || typeof group.introHandled !== 'object') {
        group.introHandled = {};
        return false;
    }
    let changed = false;
    for (const [jid, ts] of Object.entries(group.introHandled)) {
        if (!Number.isFinite(ts) || nowMs - ts > INTRO_HANDLED_TTL_MS) {
            delete group.introHandled[jid];
            changed = true;
        }
    }
    return changed;
}

/**
 * isIntroReplyHandled / markIntroReplyHandled — welcomeSentIds-এর
 * পারসিস্ট রূপ (রিভিউয়ার T4)। welcomeHandler (stream 5) এগুলো
 * typeof-গার্ডসহ ডাকে: একই ইউজারের .intro রিপ্লাই একবারই হ্যান্ডল
 * হয় (24h TTL — তারপর আবার দেওয়া যায়)। শুধু userJid + টাইমস্ট্যাম্প
 * স্টোর হয় — কোনো মেসেজ-কনটেন্ট নয়।
 */
function isIntroReplyHandled(groupJid, userJid) {
    const group = getGroup(groupJid);
    const uid = canonicalJid(userJid);
    if (!uid) return false;
    if (pruneIntroHandled(group, Date.now())) saveState();
    return !!group.introHandled[uid];
}

function markIntroReplyHandled(groupJid, userJid) {
    const group = getGroup(groupJid);
    const uid = canonicalJid(userJid);
    if (!uid) return false;
    pruneIntroHandled(group, Date.now());
    group.introHandled[uid] = Date.now();
    saveState();
    return true;
}

function sanitizeProfile(profile) {
    const p = profile || {};
    const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
    const rootRaw = clean(p.root || p.type || '', 20).toLowerCase();
    const root = /non[\s-]?root/.test(rootRaw) ? 'Non-Root' : (/root/.test(rootRaw) ? 'Root' : '');
    return {
        name: clean(p.name, 60),
        phone: clean(p.phone, 20).replace(/[^\d+]/g, ''),
        root,
        uid: clean(p.uid, 40),
        updatedAt: Date.now()
    };
}

function recordIntro(groupJid, userJid, profile) {
    const group = getGroup(groupJid);
    const clean = sanitizeProfile(profile);
    if (!clean.name || !clean.uid) {
        return { ok: false, profile: clean };
    }
    group.profiles[canonicalJid(userJid)] = clean;
    saveState();
    return { ok: true, profile: clean };
}

function getProfile(groupJid, userJid) {
    const group = getGroup(groupJid);
    return group.profiles[canonicalJid(userJid)] || null;
}

function getSquad(groupJid) {
    const group = getGroup(groupJid);
    return Object.entries(group.profiles)
        .map(([jid, profile]) => ({ jid, ...profile }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/**
 * checkMilestone(groupJid, total) — মাইলস্টোন 25/50/100/250/500/1000,
 * প্রতিটা মাত্র ১ বার (fired-সেট পারসিস্ট)। না পৌঁছালে null।
 */
function checkMilestone(groupJid, total) {
    const group = getGroup(groupJid);
    const n = Math.floor(Number(total) || 0);
    if (!Array.isArray(group.milestonesFired)) group.milestonesFired = [];
    const fired = new Set(group.milestonesFired);
    const hit = MILESTONES.find((m) => n >= m && !fired.has(m));
    if (!hit) return null;
    fired.add(hit);
    group.milestonesFired = [...fired].sort((a, b) => a - b);
    saveState();
    return { milestone: hit, top3: getLeaderboard(groupJid, 3) };
}

function rankUpText(user, newRank) {
    const label = (newRank && newRank.label) || getRank(0).label;
    const digits = String(user || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    const who = digits ? `@${digits}` : String(user || 'তুমি');
    return `🎉 অভিনন্দন ${who}! আপনি এখন ${label} র‍্যাংক আনলক করেছেন!`;
}

// টেস্ট/রিলোডের জন্য: ডিস্ক থেকে আবার পড়া (সাধারণ পথে দরকার হয় না)।
function reload() {
    state = loadState();
    return state;
}

module.exports = {
    recordInvite,
    getInviteCount,
    getGroupTotal,
    getRank,
    getLeaderboard,
    getWeeklyLeaderboard,
    getWeeklyPosition,
    getAllTimePosition,
    getChampion,
    getChampions,
    getCurrentWeekId,
    isIntroReplyHandled,
    markIntroReplyHandled,
    recordIntro,
    getProfile,
    getSquad,
    checkMilestone,
    rankUpText,
    reload,
    MILESTONES,
    RANKS
};
