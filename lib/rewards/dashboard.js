'use strict';
/**
 * PRIME MONIR • Maya — Rewards2 (2026-12-05) — ড্যাশবোর্ড pure builder।
 *
 * ডিজাইন: OPCMD-DRAWER-LOGIN-DESIGN-2026-12-05.md §5 (লেআউট §5.1,
 * সেকশন × অপারেটর টেবিল §5.2, কুইক-অ্যাকশন §5.3)।
 * এই ফাইলে কোনো I/O নেই — সব ডেটা আর্গুমেন্টে আসে (লাইভ ডেটা
 * অ্যাডাপ্টার থেকে, রেফারেন্স-ডেটা operators.js থেকে)। কোনো সংখ্যা
 * এখানে বানানো হয় না: live ডেটা না থাকলে সেকশনে ⏳-লাইন, রেফারেন্স
 * ডেটা থাকলে "(রেফারেন্স — live নয়)" লেবেলসহ।
 *
 * কল লিস্ট (আজ + ৭ দিন): গবেষণায় কোনো অপারেটরের কল-হিস্ট্রি API-র
 * প্রমাণ নেই — RE-গেটেড Phase 2 (§6.4)। RE-তে API না পেলে সেকশন
 * বাদ যাবে; বানানো ডেটা কখনো বসবে না।
 */

const operators = require('./operators');
const hubCard = require('./hubCard');
const { BRAND_FOOTER_TEXT } = require('../ui/brandFooter');

const RE_PENDING_LINE = '⏳ এই তথ্য এখনো যাচাই (RE) হয়নি — RE-এর পর এখানে দেখাবে।';

/** সংখ্যা en-US ফরম্যাটে (1,178,540) — কার্ডে যেমন দেখায়। */
function fmt(n) {
    return Number(n).toLocaleString('en-US');
}

function balanceSection(op) {
    const lines = ['▸ *ব্যালেন্স*'];
    lines.push('  • মূল ব্যালেন্স: ⏳ RE-এর পর চালু হবে');
    if (op.id === 'ryze' && op.referenceBalance) {
        const r = op.referenceBalance;
        lines.push(`  • কয়েন: ${fmt(r.coins)} 🪙 (রেফারেন্স — ${r.asOfBn} স্ক্রিনশট, live নয়)`);
        lines.push(`  • স্ট্রিক: Day ${r.streakDay}${op.dailyReward && op.dailyReward.streakDays ? `/${op.dailyReward.streakDays}` : ''} 🔥 (+${fmt(r.dailyIncome)}/দিন — রেফারেন্স)`);
    } else if (op.features.balance === 'no-research') {
        lines.push('  • কয়েন/পয়েন্ট: 🔍 গবেষণা হয়নি — RE-র পর চালু হবে');
    } else {
        lines.push('  • কয়েন/পয়েন্ট: ⏳ RE-এর পর চালু হবে');
    }
    return lines;
}

function packSection(op) {
    const lines = ['▸ *অ্যাক্টিভ প্যাক*'];
    if (op.id === 'ryze' && op.referencePack) {
        const p = op.referencePack;
        lines.push(`  • ${p.name} — ${p.detail} (তোমার প্যাক — রেফারেন্স, API-ডেটা নয়)`);
        lines.push(`  • মেয়াদ শেষ: ${p.validUntilBn} (রেফারেন্স)`);
        lines.push('  • বাকি/কেনার তারিখ: ⏳ RE-এর পর চালু হবে');
    } else if (op.features.expiryTracking === 'no-research') {
        lines.push('  • 🔍 গবেষণা হয়নি — RE-র পর চালু হবে');
    } else {
        lines.push(`  • ${RE_PENDING_LINE}`);
    }
    return lines;
}

function claimSection(op, todayClaimed) {
    const lines = ['▸ *আজকের ক্লাইম*'];
    if (op.features.claimDaily === 'no-research') {
        lines.push('  • 🔍 গবেষণা হয়নি — RE-র পর চালু হবে');
        return lines;
    }
    if (op.id === 'ryze' && op.referenceBalance) {
        if (todayClaimed) lines.push(`  • ✅ আজকের ক্লাইম হয়েছে (+${fmt(op.referenceBalance.dailyIncome)} — রেফারেন্স-পরিমাণ)`);
        else lines.push('  • ⏳ আজকের ক্লাইম বাকি — নিচে [ক্লাইম করো]');
        return lines;
    }
    if (todayClaimed) lines.push('  • ✅ আজকের ক্লাইম হয়েছে');
    else lines.push('  • ⏳ আজকের ক্লাইম বাকি — নিচে [ক্লাইম করো]');
    return lines;
}

function callListSection(op) {
    const lines = ['▸ *কল লিস্ট — আজ*', `  • ${RE_PENDING_LINE}`, '', '▸ *কল লিস্ট — গত ৭ দিন*', `  • ${RE_PENDING_LINE}`];
    void op;
    return lines;
}

function rechargeSection(op, mayaPrepared) {
    const lines = ['▸ *রিচার্জের বিবরণ*'];
    if (op.features.loadRecharge === 'no-research') {
        lines.push('  • 🔍 গবেষণা হয়নি — RE-র পর চালু হবে');
    } else {
        lines.push(`  • শেষ রিচার্জ (অপারেটর-সাইড): ${RE_PENDING_LINE}`);
    }
    if (Array.isArray(mayaPrepared) && mayaPrepared.length) {
        const last = mayaPrepared[mayaPrepared.length - 1];
        lines.push(`  • Ishak Ai দিয়ে প্রস্তুত রিচার্জ: ${mayaPrepared.length}টি (অডিট লগে — শেষ: ৳${fmt(last.amount || 0)})`);
    } else {
        lines.push('  • Ishak Ai দিয়ে প্রস্তুত রিচার্জ: নেই');
    }
    return lines;
}

/**
 * ড্যাশবোর্ড টেক্সট — exact ডিজাইন §5.1 লেআউট।
 * opts: { op, maskedNumber, updatedAtDhaka, todayClaimed,
 *         mayaPreparedRecharges }
 */
function buildDashboardText(opts = {}) {
    const op = opts.op;
    const lines = [
        `📊 *${op.nameBn} — ড্যাশবোর্ড*`,
        `✦ ${opts.maskedNumber || '•••'} • আপডেট: ${opts.updatedAtDhaka || '--:--'}`,
        ''
    ];
    if (op.id === 'skitto') {
        lines.push('🔍 স্কিটো নিয়ে গবেষণা হয়নি — সব সেকশন RE-র পর চালু হবে।', '');
    }
    if (op.id === 'airtel') {
        lines.push('ℹ️ সার্কেল = সাবেক এয়ারটেল (২০২৬-০৮-১৭ রিব্র্যান্ড) — একই নেটওয়ার্ক, একই ০১৬ নম্বর।', '');
    }
    lines.push(...balanceSection(op), '');
    lines.push(...packSection(op), '');
    lines.push(...claimSection(op, !!opts.todayClaimed), '');
    lines.push(...callListSection(op), '');
    lines.push(...rechargeSection(op, opts.mayaPreparedRecharges));
    lines.push('', '👇 _নিচের তালিকা থেকে কাজ বেছে নাও —_', '', BRAND_FOOTER_TEXT);
    return lines.join('\n');
}

/** কুইক-রিপ্লাই (সর্বোচ্চ ৩টি, ≤ ২০ অক্ষর — ডিজাইন §5.3)। */
function buildDashboardQuickReplies(op, { todayClaimed = false } = {}) {
    const pid = hubCard.publicId(op);
    const out = [];
    const claimable = ['proven', 'exists-api-pending', 'api-ready'].includes(op.features.claimDaily);
    if (claimable && !todayClaimed) out.push({ text: '🎁 ক্লাইম করো', id: `.rewards claim ${pid}` });
    out.push({ text: '🔄 রিফ্রেশ করো', id: `.rewards dashboard ${pid}` });
    out.push({ text: '📦 প্যাক দেখো', id: `.rewards pack ${pid}` });
    return out.slice(0, 3);
}

/** ড্যাশবোর্ড ড্রয়ার (single_select — ডিজাইন §5.3)। */
function buildDashboardDrawer(op) {
    const pid = hubCard.publicId(op);
    return {
        text: '❖ আরও কাজ',
        type: 'single_select',
        sections: [{
            title: 'কাজ',
            rows: [
                { header: '', title: '🔄 ব্যালেন্স পাঠাও', description: 'পরিবারের নম্বরে পাঠাও', id: `.rewards transfer ${pid}` },
                { header: '', title: '🛒 রিচার্জ করো', description: 'রিচার্জ প্রস্তুত করো', id: `.rewards recharge ${pid}` },
                { header: '', title: '🎯 রিডিম গোল', description: 'গোল দেখো / নতুন গোল', id: `.rewards goal ${pid}` },
                { header: '', title: '📊 রিপোর্ট', description: 'সকালের সারাংশ', id: '.rewards report' },
                { header: '', title: '🔐 লগআউট', description: 'এই অপারেটরের সেশন শেষ করো', id: `.rewards revoke ${pid}` }
            ]
        }]
    };
}

/** ড্যাশবোর্ড কার্ডের পুরো বাটন-অ্যারে (কুইক-রিপ্লাই + ড্রয়ার)। */
function buildDashboardButtons(op, opts = {}) {
    return [...buildDashboardQuickReplies(op, opts), buildDashboardDrawer(op)];
}

module.exports = {
    RE_PENDING_LINE,
    buildDashboardText,
    buildDashboardQuickReplies,
    buildDashboardDrawer,
    buildDashboardButtons
};
