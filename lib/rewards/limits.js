'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — টাকার লিমিট (Q6)।
 *
 * তিন শ্রেণি:
 *   Class A — মেইন ব্যালেন্সের ভেতরে (প্যাক কেনা, ট্রান্সফার, অটো-রিনিউ):
 *             পুরো অটোমেট সম্ভব (অপারেটর API দিয়ে) — কিন্তু প্রতিটা
 *             লেনদেনের আগে কনফার্ম কার্ড + লিমিট + অডিট লগ।
 *   Class B — bKash/Nagad রিচার্জ: Maya প্রস্তুত করে, Prime নিজের ফোনে
 *             PIN দিয়ে কনফার্ম করেন; বট কখনো PIN ছোঁয় না।
 *   Class C — নিষিদ্ধ: bKash/Nagad PIN, কার্ড নম্বর, CVV বটে দেওয়া —
 *             কখনো নয়; চাইলেও Maya নেবে না।
 *
 * লিমিট-প্রস্তাব (D7 — Prime-ই ঠিক করবেন; ডিফল্ট মান শুধু প্রস্তাব):
 *   প্রতি লেনদেন: ট্রান্সফার ১০০৳ / প্যাক ৫০০৳ / রিচার্জ ১০০০৳;
 *   দৈনিক সর্বোচ্চ খরচ: ১০০০৳। সীমা পেরোলে কাজ থামবে + সতর্কবার্তা।
 * D7 কনফার্মেশন বাকি (2026-12-06) — Prime বদলালে এই এক জায়গার
 * DEFAULT_LIMITS-এর এক লাইনই বদলাবে; লিমিট ছাড়া টাকার পথ চলে না
 * (fail-closed — checkMoneyAction ছাড়া কোনো টাকার কাজ এক্সিকিউট হয় না)।
 * অপারেটরের নিজের লিমিট (৫.২ টেবিল) অ্যাডাপ্টারের transferPlan-এ যাচাই হয়;
 * এখানে Maya-র নিজের লিমিট + দৈনিক-খরচ ক্যাপ।
 * সন্দেহজনক আচরণ (একদিনে ৩ বার ব্যর্থ পেমেন্ট) হলে সব টাকার ফিচার
 * অটো-বন্ধ + Prime-কে সতর্কবার্তা (checkSuspicious)।
 */

const DEFAULT_LIMITS = Object.freeze({
    transferPerTxn: 100,
    packPerTxn: 500,
    rechargePerTxn: 1000,
    dailySpendMax: 1000,
    failedPaymentsBeforeLock: 3
});

let _limits = { ...DEFAULT_LIMITS };
function setLimitsForTests(limits) { _limits = { ...DEFAULT_LIMITS, ...(limits || {}) }; }
function getLimits() { return { ..._limits }; }
function resetLimits() { _limits = { ...DEFAULT_LIMITS }; }

function checkMoneyAction(kind, amount, todaySpend) {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return { ok: false, reason: 'পরিমাণ সঠিক নয়।' };
    const perTxn = kind === 'transfer' ? _limits.transferPerTxn
        : kind === 'pack' ? _limits.packPerTxn
        : kind === 'recharge' ? _limits.rechargePerTxn : null;
    if (perTxn == null) return { ok: false, reason: `অজানা টাকার কাজ: ${kind}` };
    if (amt > perTxn) {
        return { ok: false, reason: `${kind === 'transfer' ? 'ট্রান্সফার' : kind === 'pack' ? 'প্যাক' : 'রিচার্জ'}-এ এক লেনদেনে সর্বোচ্চ ৳${perTxn} (D7-তে Prime বাড়াতে পারেন)।` };
    }
    if ((Number(todaySpend) || 0) + amt > _limits.dailySpendMax) {
        return { ok: false, reason: `দৈনিক সর্বোচ্চ খরচ ৳${_limits.dailySpendMax} পেরিয়ে যাবে (আজ ইতিমধ্যে ৳${Number(todaySpend) || 0})।` };
    }
    return { ok: true };
}

// একদিনে N বার ব্যর্থ পেমেন্ট → টাকার ফিচার অটো-লক।
function checkSuspicious(failedEventsToday) {
    const n = Number(failedEventsToday) || 0;
    if (n >= _limits.failedPaymentsBeforeLock) {
        return { locked: true, reason: `আজ ${n} বার পেমেন্ট ব্যর্থ হয়েছে — নিরাপত্তার জন্য টাকার ফিচার বন্ধ করা হয়েছে। Prime-কে জানান।` };
    }
    return { locked: false };
}

module.exports = { DEFAULT_LIMITS, setLimitsForTests, getLimits, resetLimits, checkMoneyAction, checkSuspicious };
