'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — স্মার্ট রিডিম গোল ইঞ্জিন (Q7-7)।
 *
 * "Go Pack-এর জন্য আর ১,৪৬০ কয়েন লাগবে — ১ দিনের ক্লাইমে হয়ে যাবে" —
 * গোল ঠিক করে দিলে Maya হিসাব রাখে, গোল পূর্ণ হলে জানায়।
 * শুদ্ধ ফাংশন (pure): কোনো I/O নেই — ব্যালেন্স + দাম + দৈনিক আয় দিলে
 * অগ্রগতি বের করে। দাম live হলে adapter.listRedeemables() থেকে আসে;
 * RE-র আগে শুধু রেফারেন্স-দাম (asOf-সহ) ব্যবহার করা যায় — live বলে
 * চালানো যাবে না।
 */

// গোল: { operator, targetId, targetLabel, coinsNeeded, balance, dailyIncome }
function goalProgress(goal) {
    const needed = Number(goal.coinsNeeded) || 0;
    const balance = Number(goal.balance) || 0;
    const daily = Number(goal.dailyIncome) || 0;
    const remaining = Math.max(0, needed - balance);
    const done = remaining <= 0;
    const daysLeft = done ? 0 : (daily > 0 ? Math.ceil(remaining / daily) : null);
    return {
        operator: goal.operator || null,
        targetId: goal.targetId || null,
        targetLabel: goal.targetLabel || '',
        coinsNeeded: needed,
        balance,
        remaining,
        done,
        daysLeft, // null = দৈনিক আয় জানা নেই, হিসাব করা যাচ্ছে না
        pct: needed > 0 ? Math.min(100, Math.floor((balance / needed) * 100)) : 100
    };
}

// ব্যালেন্সে কোন রিডিমগুলো কেনা যায় (সস্তা → দামি); live=false হলে
// রেফারেন্স-দাম — কার্ডে "রেফারেন্স দাম, live নয়" লেখা বাধ্যতামূলক।
function affordableRedeemables(balance, redeemables) {
    const bal = Number(balance) || 0;
    return (redeemables || [])
        .filter((r) => Number(r.coins) > 0 && Number(r.coins) <= bal)
        .sort((a, b) => Number(a.coins) - Number(b.coins))
        .map((r) => ({ ...r, affordable: true }));
}

// পরের লক্ষ্য: ব্যালেন্সের চেয়ে একটু বড় সবচেয়ে কাছের রিডিম।
function nextGoal(balance, redeemables) {
    const bal = Number(balance) || 0;
    const sorted = (redeemables || [])
        .filter((r) => Number(r.coins) > bal)
        .sort((a, b) => Number(a.coins) - Number(b.coins));
    if (sorted.length === 0) return null;
    const next = sorted[0];
    return {
        targetId: next.id,
        targetLabel: next.label,
        coinsNeeded: Number(next.coins),
        remaining: Number(next.coins) - bal,
        live: next.live !== false
    };
}

module.exports = { goalProgress, affordableRedeemables, nextGoal };
