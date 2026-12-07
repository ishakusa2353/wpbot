'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — ইনসাইট ইঞ্জিন (Q7 ১–৫, ৮)।
 * শুদ্ধ ফাংশন — অডিট লগ / ব্যবহারের ডেটা দিলে হিসাব বের করে:
 *  - বেস্ট-প্যাক সাজেশন (সব অপারেটর জুড়ে): ব্যবহার (GB/মাস, মিনিট/মাস)
 *    দেখে সবচেয়ে সাশ্রয়ী প্যাক — MyGP-র AI রেকমেন্ডেশন শুধু GP-র ভেতরে;
 *    Maya সব অপারেটর জুড়ে তুলনা করে (এটা কেউ করে না)।
 *  - খরচ ট্র্যাকিং + মাসিক রিপোর্ট (অডিট লগ থেকে)।
 *  - burn-rate পূর্বাভাস: "এই গতিতে ডেটা শেষ হবে ৩ দিনে"।
 *  - কম-ব্যালেন্স অ্যালার্ট: মেইন ৳৫০-এর নিচে / ডেটা ১GB-এর নিচে।
 *  - কয়েন এক্সপায়ারি সতর্কবার্তা (MyBL Y+1 নিয়ম)।
 *
 * রেফারেন্স প্যাক-ক্যাটালগ: শুধু Prime-এর নিজের প্রমাণিত প্যাক
 * (MEMORY.md — তার স্ক্রিনশট/কথা)। অন্য অপারেটরের দাম RE-তে যাচাইয়ের
 * পর যোগ হবে — বানানো দাম ক্যাটালগে নেই।
 */

const LOW_BALANCE_TAKA = 50;
const LOW_DATA_GB = 1;

const REFERENCE_PACKS = Object.freeze([
    {
        id: 'robi-219',
        operator: 'robi', operatorBn: 'রবি',
        label: 'Robi ৳২১৯ প্যাক (৩০ দিন)',
        price: 219, validityDays: 30,
        minutes: 230, dataGb: null, // ডেটা নয় — মিনিট + আনলিমিটেড WA/imo/Messenger কলিং
        perks: 'আনলিমিটেড WhatsApp/imo/Messenger কলিং',
        source: 'Prime-এর নিজের ব্যবহার (MEMORY.md)'
    },
    {
        id: 'ryze-vibe-297',
        operator: 'ryze', operatorBn: 'রাইজ',
        label: 'RYZE VIBE ৳২৯৭ (৩০ দিন)',
        price: 297, validityDays: 30,
        minutes: 100, dataGb: 30,
        perks: 'আনলিমিটেড Telegram/imo/WhatsApp কলিং',
        source: 'Prime-এর নিজের ব্যবহার (MEMORY.md)'
    }
]);

// ব্যবহার { gbPerMonth, minutesPerMonth } → প্যাকগুলোকে ফিট-স্কোরে সাজানো।
// ফিট: দাম/মাস কম + চাহিদা মেটে। ডেটা-চাহিদা মেটাতে না পারলে পেনাল্টি।
function suggestBestPack(usage, packs) {
    const list = packs || REFERENCE_PACKS;
    const gb = Number(usage.gbPerMonth) || 0;
    const min = Number(usage.minutesPerMonth) || 0;
    const scored = list.map((p) => {
        let score = 0;
        const reasons = [];
        // মাসিক খরচ (দাম কম = ভালো)।
        score -= p.price / 10;
        if (p.dataGb != null) {
            if (gb > 0 && p.dataGb >= gb) { score += 50; reasons.push(`ডেটা চাহিদা ${gb}GB মেটে`); }
            else if (gb > 0) { score -= (gb - p.dataGb) * 5; reasons.push(`ডেটা ${p.dataGb}GB — চাহিদা ${gb}GB-র চেয়ে কম`); }
        } else if (gb > 0) {
            // ডেটা নেই = চাহিদা পুরো মেটে না — "ডেটা নেই" প্যাক "কিছু ডেটা" প্যাকের
            // চেয়ে খারাপ স্কোর পাবে (নইলে ডেটাহীন প্যাক ফাঁকি দিয়ে জেতে)।
            score -= gb * 5;
            reasons.push(`ডেটা নেই — চাহিদা ${gb}GB`);
        }
        if (p.minutes != null) {
            if (min > 0 && p.minutes >= min) { score += 30; reasons.push(`মিনিট চাহিদা ${min} মেটে`); }
            else if (min > 0) { score -= (min - p.minutes) / 10; reasons.push(`মিনিট ${p.minutes} — চাহিদা ${min}-এর চেয়ে কম`); }
        }
        if (p.perks) reasons.push(p.perks);
        return { ...p, score: Math.round(score * 10) / 10, reasons };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored;
}

// ক্রস-অপারেটর তুলনা: একই চাহিদায় (GB + দিন) কোন অপারেটর সস্তা।
function comparePacks(packs) {
    const withData = (packs || []).filter((p) => p.dataGb != null && p.price > 0);
    return withData
        .map((p) => ({ ...p, takaPerGb: Math.round((p.price / p.dataGb) * 100) / 100 }))
        .sort((a, b) => a.takaPerGb - b.takaPerGb);
}

// খরচ ট্র্যাকিং: অডিট ইভেন্ট → মাসিক মোট (অপারেটর × ধরন)।
function monthlySpend(events, year, month) {
    const out = { total: 0, byOperator: {}, byType: {}, count: 0 };
    for (const e of events || []) {
        if (!e || e.result !== 'ok') continue;
        const d = new Date(Number(e.ts) || 0);
        if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month) continue;
        const amt = Number(e.amount) || 0;
        if (amt <= 0) continue;
        out.total += amt;
        out.count += 1;
        out.byOperator[e.operator || 'unknown'] = (out.byOperator[e.operator || 'unknown'] || 0) + amt;
        out.byType[e.type || 'unknown'] = (out.byType[e.type || 'unknown'] || 0) + amt;
    }
    return out;
}

// burn-rate: (মোট ব্যবহার / দিন) → বাকি কতদিন চলবে।
function burnRateProjection({ remaining, used, daysObserved }) {
    const rem = Number(remaining);
    const u = Number(used);
    const days = Number(daysObserved);
    if (!Number.isFinite(rem) || !Number.isFinite(u) || !Number.isFinite(days) || days <= 0 || u <= 0) {
        return { daysLeft: null, reason: 'ব্যবহারের ডেটা যথেষ্ট নয় (RE-র পর অপারেটর API থেকে আসবে)।' };
    }
    const perDay = u / days;
    return { daysLeft: Math.floor(rem / perDay), perDay: Math.round(perDay * 100) / 100 };
}

// কম-ব্যালেন্স অ্যালার্ট (থ্রেশহোল্ড: মেইন ৳৫০ / ডেটা ১GB)।
function lowBalanceAlert(status) {
    const alerts = [];
    if (status.mainBalance != null && Number(status.mainBalance) < LOW_BALANCE_TAKA) {
        alerts.push({ kind: 'low-balance', operator: status.operator, text: `মেইন ব্যালেন্স ৳${status.mainBalance} (কম!) — রিচার্জ করবেন?` });
    }
    if (status.dataGb != null && Number(status.dataGb) < LOW_DATA_GB) {
        alerts.push({ kind: 'low-data', operator: status.operator, text: `ডেটা ${status.dataGb}GB-এর নিচে — প্যাক শেষ হতে চলেছে।` });
    }
    return alerts;
}

// কয়েন এক্সপায়ারি: MyBL Y+1 — এ বছরের কয়েন পরের বছরের শেষে মেয়াদোত্তীর্ণ।
function coinExpiryWarning(operatorId, coinsEarnedYear, nowTs) {
    if (operatorId !== 'mybl') return null;
    const now = new Date(Number(nowTs) || Date.now());
    const expiryYear = Number(coinsEarnedYear) + 1;
    if (now.getUTCFullYear() >= expiryYear && now.getUTCMonth() >= 10) {
        return { operator: operatorId, text: `${coinsEarnedYear}-এর কয়েন ${expiryYear}-এর শেষে মেয়াদোত্তীর্ণ হবে — আগে খরচ করুন।` };
    }
    return null;
}

module.exports = {
    LOW_BALANCE_TAKA,
    LOW_DATA_GB,
    REFERENCE_PACKS,
    suggestBestPack,
    comparePacks,
    monthlySpend,
    burnRateProjection,
    lowBalanceAlert,
    coinExpiryWarning
};
