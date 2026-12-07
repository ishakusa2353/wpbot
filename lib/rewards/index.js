'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — রিওয়ার্ডস ফ্যাসাড।
 * কমান্ড স্তর (commands/rewards.js) এই ফ্যাসাড দিয়েই সব ছোঁয় —
 * অ্যাডাপ্টার, ভল্ট, অডিট, লিমিট, শিডিউলার, গোল, কনসেন্ট, রিপোর্ট।
 *
 * wipeUserData(userId): এক ইউজারের সব ব্যক্তিগত ডেটা পুরো মুছে ফেলা
 * (পুলিশ রিভিউ, ব্যাচ-৩ 01:08) — ভল্টের টোকেন + অডিট-লাইন + জব +
 * কনসেন্ট + গোল। ফেরত: কী কী মুছল তার গণনা।
 */

const operators = require('./operators');
const { OperatorAdapter, RePendingError, rePendingMessage } = require('./adapterBase');
const { RyzeAdapter } = require('./adapters/ryze');
const { RobiAdapter } = require('./adapters/robi');
const { AirtelAdapter } = require('./adapters/airtel');
const { MyBlAdapter } = require('./adapters/mybl');
const { MyGpAdapter } = require('./adapters/mygp');
const { TeletalkAdapter } = require('./adapters/teletalk');
const { SkittoAdapter } = require('./adapters/skitto');
const vault = require('./vault');
const auditLog = require('./auditLog');
const limits = require('./limits');
const scheduler = require('./scheduler');
const redeem = require('./redeem');
const insight = require('./insight');
const report = require('./report');
const consent = require('./consent');
const goals = require('./goals');
const hubCard = require('./hubCard');
const dashboard = require('./dashboard');
const pendingOtp = require('./pendingOtp');
const ryzeApi = require('./ryzeApi');
const supabaseVault = require('./supabaseVault');
const claimExecutor = require('./claimExecutor');

const ADAPTERS = Object.freeze({
    ryze: RyzeAdapter,
    robi: RobiAdapter,
    airtel: AirtelAdapter,
    mybl: MyBlAdapter,
    mygp: MyGpAdapter,
    teletalk: TeletalkAdapter,
    skitto: SkittoAdapter
});

function getAdapter(operatorId, ctx) {
    // alias-ও চলে (cirkle → airtel) — operators.getOperator-ই সত্যের উৎস।
    const resolved = operators.getOperator(operatorId);
    const Cls = ADAPTERS[resolved ? resolved.id : String(operatorId || '').trim().toLowerCase()];
    if (!Cls) return null;
    return new Cls(ctx);
}

async function wipeUserData(userId) {
    const out = {
        tokensRevoked: await vault.revokeAllAsync(userId),
        auditLinesRemoved: auditLog.deleteUserEvents(userId),
        jobsRemoved: scheduler.deleteUserJobs(userId),
        consentRemoved: consent.deleteUserConsent(userId),
        goalsRemoved: goals.deleteUserGoals(userId)
    };
    return out;
}

module.exports = {
    operators,
    OperatorAdapter,
    RePendingError,
    rePendingMessage,
    ADAPTERS,
    getAdapter,
    vault,
    auditLog,
    limits,
    scheduler,
    redeem,
    insight,
    report,
    consent,
    goals,
    hubCard,
    dashboard,
    pendingOtp,
    ryzeApi,
    supabaseVault,
    claimExecutor,
    wipeUserData
};
