'use strict';
/**
 * PRIME MONIR • Maya v8.0 U13 — .apk match scoring.
 *
 * Aptoide-এর "প্রথম ফলাফলই জেতে" আচরণের বদলে প্রতিটি প্রার্থীকে স্কোর
 * দেওয়া হয় — ভুল অ্যাপ (যেমন `.apk ghostlock` → "3D Space Ghost
 * Blocks") যাতে আর পূর্ণ আত্মবিশ্বাসে পাঠানো না হয়। Pure মডিউল:
 * কোনো I/O নেই, শুধু নাম/প্যাকেজ/স্টোর-সংকেত থেকে 0–100 স্কোর।
 *
 * সংকেত (ক্রমানুসারে, প্রথম মিলই নাম-স্কোর নির্ধারণ করে):
 *   1. squashed exact — স্পেস/চিহ্ন ফেলে নাম হুবহু মিললে 100
 *      ("ghostlock" ≡ "Ghost Lock", "freefire" ≡ "Free Fire")।
 *   2. fuzzy — এক-টোকেন কোয়েরি (দৈর্ঘ্য ≥ 5): Damerau–Levenshtein
 *      দূরত্ব 1 হলে 90 ("karnelsu" ≡ "kernelsu" — U16 A1.2)।
 *   3. নাম কোয়েরি দিয়ে শুরু হলে 85।
 *   4. fuzzy দূরত্ব 2 হলে 80।
 *   5. কোয়েরির সব টোকেন নামে থাকলে 75।
 *   6. টোকেন-ওভারল্যাপ অনুপাত × 60 (অন্তত ১টি টোকেন মিললে)।
 *   7. সাবস্ট্রিং-মাত্র মিললে 50।
 * প্যাকেজ-বোনাস: squashed কোয়েরি প্যাকেজ-id-তে থাকলে +15, যেকোনো
 * টোকেন থাকলে +5। স্টোর-বোনাস: ডাউনলোড/রেটিং থেকে সর্বোচ্চ +7।
 * মোট সর্বোচ্চ 100।
 *
 * AUTO_SEND_MIN_SCORE = 40 — এর নিচে সেরা প্রার্থীও আপনা-আপনি
 * পাঠানো হয় না; কলার top-3 দেখিয়ে জিজ্ঞেস করে। 40-এর যুক্তি:
 * প্রমাণিত ডেকয়-শ্রেণি (`.apk ghostlock` → "3D Space Ghost
 * Blocks") স্কোর করে ≤ ~15 (টোকেন/প্যাকেজে আংশিক মিল + স্টোর-বোনাস),
 * আর আংশিক-কিন্তু-আসল মিল (≥2/3 টোকেন বা সাবস্ট্রিং) স্কোর করে
 * ≥ 40 — থ্রেশহোল্ড দুই শ্রেণির মাঝখানে।
 */

const AUTO_SEND_MIN_SCORE = 40;
const MAX_CANDIDATES_SHOWN = 3;
// v8.0 U16 A3.5 — near-tie rule (replaces A1.3's PICK_MARGIN=5): the best
// score must beat a VIABLE second-best (score >= AUTO_SEND_MIN_SCORE)
// by at least this to be "confident" — a top-two near-tie (e.g. three
// Lite apps all at 97, margin 0) is asked, never silently picked (live
// 2026-12-03: `.apk lite` auto-sent Facebook Lite; Prime: the bot MUST
// ask). A weak second (< 40) is not a real contender, so it never
// forces an ask (e.g. karnelsu 92 vs ~15 → auto-send).
const NEAR_TIE_MARGIN = 10;

/** lowercase → trim → সেপারেটরকে একটিমাত্র space। */
function normalizeText(s) {
    return String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** সব non-alphanumeric ফেলে — "Ghost Lock" → "ghostlock"। */
function squashText(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokensOf(s) {
    const n = normalizeText(s);
    return n ? n.split(' ') : [];
}

/**
 * Damerau–Levenshtein distance (restricted: adjacent transposition
 * costs 1 — "kernelsu" → "karnelsu" is one substitution). Pure, no
 * dependency (~20 lines). Only used for single-token queries (see
 * nameScore) — multi-token names go through the token rungs.
 */
function damerauLevenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev2 = new Array(n + 1).fill(0);
    let prev1 = new Array(n + 1).fill(0);
    let curr = new Array(n + 1).fill(0);
    for (let j = 0; j <= n; j++) prev1[j] = j;
    for (let i = 1; i <= m; i++) {
        curr[0] = i;
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(prev1[j] + 1, curr[j - 1] + 1, prev1[j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                curr[j] = Math.min(curr[j], prev2[j - 2] + 1);
            }
        }
        const tmp = prev2;
        prev2 = prev1;
        prev1 = curr;
        curr = tmp;
    }
    return prev1[n];
}

/**
 * নাম-স্কোর (0–100, প্যাকেজ/স্টোর-বোনাস ছাড়া)।
 * Pure — কোনো থ্রেশহোল্ড এখানে প্রয়োগ হয় না।
 */
function nameScore(query, name) {
    const q = normalizeText(query);
    const n = normalizeText(name);
    if (!q || !n) return 0;
    const sq = squashText(query);
    const sn = squashText(name);
    if (sq && sq === sn) return 100;
    if (q === n) return 100;
    const qTokens = tokensOf(q);
    const nTokens = new Set(tokensOf(n));
    // v8.0 U16 A1.2 — fuzzy rung (live: `.apk karnelsu` scored 2 —
    // "KernelSU" never matched "karnelsu"): single-token queries of
    // length ≥ 5 only (never 1–2 char tokens — too many false hits).
    // Order: 100 exact → 90 edit-1 → 85 startsWith → 80 edit-2 →
    // 75 all-tokens → 60 overlap → 50 substring.
    let fuzzyDist = -1;
    if (qTokens.length === 1 && sq.length >= 5) fuzzyDist = damerauLevenshtein(sq, sn);
    if (fuzzyDist === 1) return 90;
    if (sn.startsWith(sq) || n.startsWith(q)) return 85;
    if (fuzzyDist === 2) return 80;
    if (qTokens.length > 0 && qTokens.every((t) => nTokens.has(t))) return 75;
    const matched = qTokens.filter((t) => nTokens.has(t)).length;
    if (matched > 0) return Math.round((matched / qTokens.length) * 60);
    if (n.includes(q) || q.includes(n)) return 50;
    return 0;
}

function packageBonus(query, pkg) {
    const sq = squashText(query);
    const sp = squashText(pkg);
    if (!sq || !sp) return 0;
    if (sp.includes(sq)) return 15;
    const qTokens = tokensOf(query);
    if (qTokens.some((t) => sp.includes(squashText(t)))) return 5;
    return 0;
}

function storeBonus(cand) {
    let b = 0;
    const dl = Number(cand && cand.downloads) || 0;
    if (dl > 0) b += Math.min(5, Math.floor(Math.log10(dl + 1)));
    const rating = Number(cand && cand.rating) || 0;
    if (rating >= 4) b += 2;
    return b;
}

/**
 * পূর্ণ স্কোর: { score, nameScore }।
 * cand: { name, package, downloads, rating } — সব ঐচ্ছিক।
 */
function scoreCandidate(query, cand) {
    const c = cand || {};
    const ns = nameScore(query, c.name);
    const total = Math.min(100, ns + packageBonus(query, c.package) + storeBonus(c));
    return { score: total, nameScore: ns };
}

/**
 * প্রার্থীদের সেরাটি বেছে নেওয়া।
 * ফেরত: { best, alternatives, confident } —
 *   best: স্কোর-সর্বোচ্চ প্রার্থী (score-সহ) বা null (খালি লিস্ট)।
 *   alternatives: best-ছাড়া পরের MAX_CANDIDATES_SHOWN−1টি (top-3
 *     দেখানোর জন্য)।
 *   confident: best.score >= AUTO_SEND_MIN_SCORE AND best beats a
 *     VIABLE second (score >= AUTO_SEND_MIN_SCORE) by at least
 *     NEAR_TIE_MARGIN (v8.0 U16 A3.5 near-tie rule — a top-two
 *     near-tie is asked, never silently picked; a weak second never
 *     forces an ask).
 * টাই হলে আগের অর্ডার বহাল (stable sort)।
 */
function pickBest(query, candidates) {
    const list = (Array.isArray(candidates) ? candidates : []).filter(Boolean);
    if (list.length === 0) return { best: null, alternatives: [], confident: false };
    const scored = list.map((c, i) => ({ ...c, score: scoreCandidate(query, c).score, _i: i }));
    scored.sort((a, b) => (b.score - a.score) || (a._i - b._i));
    const best = scored[0];
    const second = scored[1] || null;
    const rest = scored.slice(1, MAX_CANDIDATES_SHOWN);
    const nearTie = !!second
        && second.score >= AUTO_SEND_MIN_SCORE
        && (best.score - second.score) < NEAR_TIE_MARGIN;
    return {
        best,
        alternatives: rest,
        confident: best.score >= AUTO_SEND_MIN_SCORE && !nearTie,
    };
}

module.exports = {
    AUTO_SEND_MIN_SCORE,
    MAX_CANDIDATES_SHOWN,
    NEAR_TIE_MARGIN,
    normalizeText,
    squashText,
    tokensOf,
    damerauLevenshtein,
    nameScore,
    packageBonus,
    storeBonus,
    scoreCandidate,
    pickBest,
};
