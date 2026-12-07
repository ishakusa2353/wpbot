'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — অ্যাডাপ্টার বেস।
 *
 * Q4 আর্কিটেকচার: প্রতি অপারেটরে একটা অ্যাডাপ্টার, একই ইন্টারফেস।
 *   requestOtp(number) → verifyOtp(number, otp) → claimDaily()
 *   getBalance() → listRedeemables() → redeem(id) → refreshSession() → logout()
 *   getPacks() → buyPack(id, payFrom) → transferBalance(to, amount)
 *   setAutoRenew(packId, on) → getUsage() → getExpiry()
 *
 * সততার নিয়ম (সবচেয়ে গুরুত্বপূর্ণ):
 *  - লাইভ অপারেটর অ্যাপ-API এখনো reverse-engineered হয়নি। তাই API-ছোঁয়া
 *    প্রতিটা মেথডের ডিফল্ট আচরণ: সৎ ব্যর্থতা (RePendingError) — কখনো ভুয়া
 *    সাকসেস নয়, কোনো বানানো এন্ডপয়েন্ট/রেসপন্স হার্ডকোড নয়।
 *  - প্রমাণিত পথ শুধু দুটো: (১) ট্রান্সফার-নিয়ম যাচাই + USSD-নির্দেশনা
 *    (সার্ভার থেকে USSD ডায়াল করা যায় না — Prime নিজের ফোনে ডায়াল করেন);
 *    (২) GP অটো-রিনিউ USSD নির্দেশনা। এ দুটোও "নির্দেশনা" — কার্যকর
 *    ক্লিক নয়, কারণ কার্যকর করার জায়গা Prime-এর ফোন।
 *  - PIN: prompt-at-use (পুলিশ রিভিউ, রনি 2026-12-05 01:05)। অপারেটর
 *    ট্রান্সফার PIN ভল্টে স্টোর হয় না; USSD-নির্দেশনায় PIN-এর জায়গায়
 *    `<PIN>` প্লেসহোল্ডার থাকে — Prime নিজের ফোনে ডায়ালের সময় PIN বসান।
 *    অ্যাপ-API পথ (RE-র পর) এলে PIN ব্যবহারের মুহূর্তে চাওয়া হবে, একবার
 *    ব্যবহার করে মেমোরি থেকে মুছে ফেলা হবে — কখনো ডিস্কে/লগে নয়।
 */

const { getOperator } = require('./operators');

class RePendingError extends Error {
    constructor(operatorId, feature, detail) {
        const op = getOperator(operatorId);
        const name = op ? op.nameBn : String(operatorId || '');
        super(`এই অপারেটরের অ্যাপ-API এখনো যাচাই হয়নি — RE-এর পর চালু হবে। (${name} / ${feature})`);
        this.name = 'RePendingError';
        this.code = 'RE_PENDING';
        this.operatorId = operatorId;
        this.feature = feature;
        if (detail) this.detail = detail;
    }
}

function rePendingMessage(operatorId, feature) {
    return new RePendingError(operatorId, feature).message;
}

class OperatorAdapter {
    // ctx (ঐচ্ছিক): { userId, fetchFn, liveNetwork, sleepFn, pacerMs } —
    // RYZE অ্যাডাপ্টার (payload 89) সেশন-সচেতন কলের জন্য userId +
    // লাইভ-ট্রান্সপোর্ট নেয়; অন্য অ্যাডাপ্টাররা ctx উপেক্ষা করে।
    constructor(operatorId, ctx) {
        const op = getOperator(operatorId);
        if (!op) throw new Error(`অজানা অপারেটর: ${operatorId}`);
        this.operatorId = op.id;
        this.operator = op;
        this.ctx = ctx && typeof ctx === 'object' ? ctx : {};
    }

    // ——— অ্যাপ-API পথ (সব RE-pending, ডিফল্ট সৎ ব্যর্থতা) ———
    async requestOtp(_number) { throw new RePendingError(this.operatorId, 'requestOtp'); }
    async verifyOtp(_number, _otp) { throw new RePendingError(this.operatorId, 'verifyOtp'); }
    async claimDaily() { throw new RePendingError(this.operatorId, 'claimDaily'); }
    async getBalance() { throw new RePendingError(this.operatorId, 'getBalance'); }
    async listRedeemables() { throw new RePendingError(this.operatorId, 'listRedeemables'); }
    async redeem(_id) { throw new RePendingError(this.operatorId, 'redeem'); }
    async refreshSession() { throw new RePendingError(this.operatorId, 'refreshSession'); }
    async logout() { throw new RePendingError(this.operatorId, 'logout'); }
    async getPacks() { throw new RePendingError(this.operatorId, 'getPacks'); }
    async buyPack(_id, _payFrom) { throw new RePendingError(this.operatorId, 'buyPack'); }
    async getUsage() { throw new RePendingError(this.operatorId, 'getUsage'); }
    async getExpiry() { throw new RePendingError(this.operatorId, 'getExpiry'); }

    // ——— প্রমাণিত পথ ১: ব্যালেন্স ট্রান্সফার — নিয়ম যাচাই + USSD নির্দেশনা ———
    // history: [{ operator, amount, ts }] — অডিট লগ থেকে আসা এই অপারেটরের
    // আগের ট্রান্সফারগুলো (দৈনিক/মাসিক কাউন্টার যাচাইয়ের জন্য)।
    // ফেরত: { ok, plan } অথবা { ok:false, reason } — কখনো এক্সিকিউশন নয়।
    transferPlan(toNumber, amount, history = []) {
        const rules = this.operator.transferRules;
        if (!rules) {
            const status = this.operator.features.transfer;
            if (status === 'not-found') {
                return { ok: false, reason: `${this.operator.nameBn} অ্যাপে ট্রান্সফার অপশন পাওয়া যায়নি — RE-তে যাচাইয়ের পর জানা যাবে।`, code: 'RE_PENDING' };
            }
            return { ok: false, reason: rePendingMessage(this.operatorId, 'transfer'), code: 'RE_PENDING' };
        }
        const amt = Number(amount);
        if (!Number.isFinite(amt) || amt <= 0) return { ok: false, reason: 'পরিমাণ সঠিক নয় — যেমন `.rewards transfer robi 50 01XXXXXXXXX`।', code: 'BAD_AMOUNT' };
        const to = String(toNumber || '').replace(/\D/g, '');
        if (to.length < 10 || to.length > 15) return { ok: false, reason: 'গ্রাহকের নম্বর সঠিক নয় (১১ ডিজিটের বাংলাদেশি নম্বর দিন)।', code: 'BAD_NUMBER' };
        if (rules.min != null && amt < rules.min) return { ok: false, reason: `${this.operator.nameBn}-এ একবারে কমপক্ষে ৳${rules.min} পাঠানো যায়।`, code: 'BELOW_MIN' };
        if (rules.max != null && amt > rules.max) return { ok: false, reason: `${this.operator.nameBn}-এ একবারে সর্বোচ্চ ৳${rules.max} পাঠানো যায়।`, code: 'ABOVE_MAX' };
        const now = Date.now();
        const dayAgo = now - 24 * 60 * 60 * 1000;
        const monthAgo = now - 30 * 24 * 60 * 60 * 1000;
        const mine = (history || []).filter((h) => h && h.operator === this.operatorId);
        const daySum = mine.filter((h) => h.ts >= dayAgo).reduce((s, h) => s + (Number(h.amount) || 0), 0);
        const monthSum = mine.filter((h) => h.ts >= monthAgo).reduce((s, h) => s + (Number(h.amount) || 0), 0);
        const monthCount = mine.filter((h) => h.ts >= monthAgo).length;
        const dayCount = mine.filter((h) => h.ts >= dayAgo).length;
        if (rules.dailyMax != null && daySum + amt > rules.dailyMax) {
            return { ok: false, reason: `দৈনিক সীমা ৳${rules.dailyMax} পেরিয়ে যাবে (আজ ইতিমধ্যে ৳${daySum})।`, code: 'DAILY_LIMIT' };
        }
        if (rules.monthlyMax != null && monthSum + amt > rules.monthlyMax) {
            return { ok: false, reason: `মাসিক সীমা ৳${rules.monthlyMax} পেরিয়ে যাবে (এই মাসে ইতিমধ্যে ৳${monthSum})।`, code: 'MONTHLY_LIMIT' };
        }
        if (rules.monthlyCountMax != null && monthCount + 1 > rules.monthlyCountMax) {
            return { ok: false, reason: `মাসে সর্বোচ্চ ${rules.monthlyCountMax} বার পাঠানো যায় (এই মাসে ইতিমধ্যে ${monthCount} বার)।`, code: 'MONTHLY_COUNT_LIMIT' };
        }
        if (rules.dailyCountMax != null && dayCount + 1 > rules.dailyCountMax) {
            return { ok: false, reason: `দিনে সর্বোচ্চ ${rules.dailyCountMax} বার পাঠানো যায় (আজ ইতিমধ্যে ${dayCount} বার)।`, code: 'DAILY_COUNT_LIMIT' };
        }
        // USSD-নির্দেশনা: PIN-এর জায়গায় প্লেসহোল্ডার — Maya PIN দেখে না, চায়ও না।
        const ussd = String(rules.ussd || '').replace('PIN', '<PIN>');
        return {
            ok: true,
            plan: {
                operator: this.operatorId,
                operatorBn: this.operator.nameBn,
                to,
                amount: amt,
                ussd,
                ussdAlt: rules.ussdAlt || null,
                fee: rules.fee || 'unknown',
                feeNote: rules.fee === 'disputed'
                    ? 'ফি নিয়ে সূত্রে বিরোধ আছে — আসল ফি USSD-র জবাবে দেখে নিন (RE-র পর অ্যাডাপ্টার রেসপন্স থেকে পড়বে)।'
                    : null,
                verification: this.operator.features.transfer === 'community'
                    ? 'community-unverified — অফিসিয়াল যাচাই হয়নি'
                    : 'proven-rules',
                // prompt-at-use: PIN কখনো ভল্টে/লগে যায় না; ডায়ালের সময় Prime বসান।
                pinHandling: 'prompt-at-use',
                conditions: rules.conditions || []
            }
        };
    }

    // অ্যাপ-API দিয়ে ট্রান্সফার (RE-র পর) — এখন সৎ ব্যর্থতা।
    async transferBalance(_to, _amount) { throw new RePendingError(this.operatorId, 'transferBalance'); }

    // ——— প্রমাণিত পথ ২: অটো-রিনিউ (শুধু GP) ———
    autoRenewPlan(packId, on) {
        const ar = this.operator.autoRenew;
        if (!ar || ar.status !== 'proven') {
            return { ok: false, reason: rePendingMessage(this.operatorId, 'autoRenew'), code: 'RE_PENDING' };
        }
        const wantOn = on === true || on === 'on';
        return {
            ok: true,
            plan: {
                operator: this.operatorId,
                operatorBn: this.operator.nameBn,
                packId: String(packId || ''),
                on: wantOn,
                ussd: wantOn ? ar.onUssd : ar.offUssd,
                menuUssd: ar.menuUssd,
                cancelUssd: ar.cancelUssd,
                defaultOff: ar.defaultOff,
                carryForward: ar.carryForward,
                maxPayGo: ar.maxPayGo,
                notes: ar.notes
            }
        };
    }

    async setAutoRenew(_packId, _on) { throw new RePendingError(this.operatorId, 'setAutoRenew'); }
}

module.exports = { OperatorAdapter, RePendingError, rePendingMessage };
