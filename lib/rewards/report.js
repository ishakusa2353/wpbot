'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — রিপোর্ট কার্ড বিল্ডার।
 * শুদ্ধ ফাংশন: স্ট্যাটাস-স্ন্যাপশট দিলে কার্ড-টেক্সট বানায় — কোনো I/O নেই,
 * কোনো লাইভ কল নেই। সকালের রিপোর্ট কার্ড (Q4.৫) + মাসিক "টেলিকম স্বাস্থ্য"
 * কার্ড (Q7-14)। live=false চিহ্নিত ডেটা কার্ডে "রেফারেন্স/অযাচাই" লেখা
 * পায় — কখনো live বলে চালানো হয় না।
 */

function dhakaDateStr(ts) {
    const d = new Date(Number(ts) || Date.now());
    const dhaka = new Date(d.getTime() + 6 * 60 * 60 * 1000);
    const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
    return `${dhaka.getUTCDate()} ${months[dhaka.getUTCMonth()]}`;
}

// সকালের রিপোর্ট কার্ড — results: [{ operator, operatorBn, claimed, amount,
// unit, streakDay, balance, balanceUnit, packExpiry, packExpiryDaysLeft,
// alert, error }]
function buildMorningReport(results, ts) {
    const lines = [`🌅 *সকালের রিওয়ার্ড রিপোর্ট — ${dhakaDateStr(ts)}*`, ''];
    if (!results || results.length === 0) {
        lines.push('আজ কোনো ক্লাইম-রিপোর্ট নেই — `.rewards claim` দিয়ে হাতে ক্লাইম করুন।');
        return lines.join('\n');
    }
    for (const r of results) {
        if (r.error) {
            lines.push(`⚠️ ${r.operatorBn}: ${r.error}`);
            continue;
        }
        if (r.claimed) {
            lines.push(`✅ ${r.operatorBn}: +${r.amount} ${r.unit} ক্লাইম হয়েছে${r.streakDay ? ` (স্ট্রিক Day ${r.streakDay})` : ''}`);
        } else {
            lines.push(`• ${r.operatorBn}: আজ ক্লাইম হয়নি${r.claimNote ? ` — ${r.claimNote}` : ''}`);
        }
        if (r.balance != null) lines.push(`   ব্যালেন্স: ${r.balance} ${r.balanceUnit || ''}`.trimEnd());
        if (r.packExpiry) {
            lines.push(`⚠️ ${r.operatorBn} প্যাক: মেয়াদ শেষ ${r.packExpiry}${r.packExpiryDaysLeft != null ? ` (${r.packExpiryDaysLeft} দিন বাকি)` : ''}`);
        }
        if (r.alert) lines.push(`💰 ${r.alert}`);
    }
    lines.push('');
    lines.push('[📋 বিস্তারিত দেখুন]  [🛒 প্যাক কিনুন]  [💸 ব্যালেন্স পাঠান]');
    return lines.join('\n');
}

// মাসিক টেলিকম স্বাস্থ্য কার্ড — spend: monthlySpend()-এর আউটপুট।
function buildMonthlyHealthCard({ year, month, spend, streaks, suggestions }) {
    const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
    const lines = [`📊 *টেলিকম স্বাস্থ্য — ${months[month]} ${year}*`, ''];
    lines.push(`💸 মোট খরচ: ৳${spend.total} (${spend.count} লেনদেন)`);
    for (const [op, amt] of Object.entries(spend.byOperator || {})) {
        lines.push(`   • ${op}: ৳${amt}`);
    }
    if (streaks) {
        for (const [op, day] of Object.entries(streaks)) {
            lines.push(`🔥 ${op} স্ট্রিক: Day ${day}`);
        }
    }
    if (suggestions && suggestions.length > 0) {
        lines.push('');
        lines.push('💡 সাজেশন:');
        for (const s of suggestions) lines.push(`   • ${s}`);
    }
    return lines.join('\n');
}

module.exports = { buildMorningReport, buildMonthlyHealthCard, dhakaDateStr };
