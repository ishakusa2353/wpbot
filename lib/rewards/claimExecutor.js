'use strict';
/**
 * PRIME MONIR • Maya — RYZE অ্যাডাপ্টার (payload 89) — claim-tick executor।
 *
 * D1 = পূর্ণ অটো-ক্লেইম (Prime, 2026-12-06 14:00) — শিডিউলারের due-job
 * এলে এই executor-ই RYZE ক্লাইম চালায়: jitter-উইন্ডোতে due হওয়া job
 * (scheduler.nextClaimTime: 00:05–06:00 ঢাকা) → অ্যাডাপ্টার claimDaily
 * → অডিট লগ → আগামীকালের job শিডিউল → সারাংশ ফেরত।
 *
 * নিয়ম:
 *  - কনসেন্ট: `.rewards allow claim` ছাড়া অটো-ক্লাইম চলে না; `.rewards
 *    off` হলে job চুপচাপ শেষ হয় (রিট্রাই/অ্যালার্ট নয় — Prime নিজেই বন্ধ
 *    করেছেন)। "বট-ব্লক হলে অটো-ক্লেইম বন্ধ" (RE §8) — মায়ায় এর সমতুল্য
 *    এই কনসেন্ট-গেট।
 *  - শুধু RYZE-র executor লাইভ — অন্য অপারেটর এখনো RE-pending বলে
 *    সৎভাবে RePendingError ছোঁড়ে (আগের আচরণ অটুট)।
 *  - সেশন-মেয়াদোত্তীর্ণ হলে executor SESSION_EXPIRED ছোঁড়ে —
 *    scheduler রিট্রাই না করে স্লট লক করে + স্ট্রিক-গার্ড notify দেয়।
 *  - টিকার: index.js 'open'-এ startRewardsTicker() একবার ডাকে
 *    (guarded try/catch — বুট কখনো এতে আটকায় না)। due-job না থাকলে
 *    টিকার কিছুই করে না। টেস্টে কখনো startRewardsTicker ডাকা হয় না।
 */

const { RePendingError } = require('./adapterBase');
const vault = require('./vault');
const auditLog = require('./auditLog');
const consent = require('./consent');
const scheduler = require('./scheduler');

function resolveGetAdapter(deps) {
    if (deps && typeof deps.getAdapter === 'function') return deps.getAdapter;
    // lazy require — index.js ↔ claimExecutor সাইকেল এড়াতে (index.js
    // এই মডিউল require করে; কল-সময়ে index পুরো লোড হয়ে গেছে)।
    return require('./index').getAdapter;
}

function resolveFetchFn(deps) {
    if (deps && typeof deps.fetchFn === 'function') return deps.fetchFn;
    return undefined;
}

// একটা due claim-job চালাও (scheduler.processDueJobs-এর executor)।
// ফেরত: { ok, skipped?, amount?, streakDay?, checkinTarget?, balance? } — সাফল্যে
// processDueJobs job-টি done করে; ব্যর্থতায় ছোঁড়া এরর রিট্রাই/লক পথে যায়।
async function runClaimTick(job, deps = {}) {
    const userId = String((job && job.user) || (deps && deps.userId) || '');
    const operatorId = String((job && job.operator) || '');
    if (!userId) throw new Error('claim-job-এ user নেই — কার ক্লাইম চালাবো জানা যাচ্ছে না।');
    if (!operatorId) throw new Error('claim-job-এ operator নেই।');

    // কনসেন্ট-গেট (RE §8 বট-ব্লক সমতুল্য): allow claim ছাড়া / off হলে
    // অটো-ক্লাইম নয় — job চুপচাপ শেষ (রিট্রাই/অ্যালার্ট নয়)।
    if (!consent.isAllowed(userId, 'claim')) {
        return { ok: false, skipped: 'no-consent' };
    }
    if (operatorId !== 'ryze') {
        throw new RePendingError(operatorId, 'claimDaily');
    }
    const getAdapter = resolveGetAdapter(deps);
    const adapter = getAdapter(operatorId, {
        userId,
        liveNetwork: true,
        fetchFn: resolveFetchFn(deps),
        sleepFn: deps && deps.sleepFn,
        pacerMs: deps && deps.pacerMs != null ? deps.pacerMs : undefined
    });
    const out = await adapter.claimDaily();
    auditLog.logEvent({
        type: 'claim',
        operator: operatorId,
        user: userId,
        amount: out && out.amount,
        currency: (out && out.unit) || 'কয়েন',
        result: 'ok',
        detail: out && out.streakDay != null ? `স্ট্রিক ${out.streakDay} দিন` : null
    });
    // আগামীকালের ক্লাইম শিডিউল (jitter উইন্ডো 00:05–06:00)।
    scheduler.scheduleDailyClaim(operatorId, Date.now(), undefined, userId);
    return { ok: true, amount: out && out.amount, unit: (out && out.unit) || 'কয়েন', streakDay: out && out.streakDay, checkinTarget: out && out.checkinTarget, balance: out && out.balance };
}

function createClaimExecutor(deps = {}) {
    return async (job) => runClaimTick(job, deps);
}

let _ticker = null;
let _tickerStarted = false;

// টিকার চালু করো (প্রসেসে একবারই) — index.js 'open'-এ ডাকে।
// notify(text): স্ট্রিক-গার্ড অ্যালার্ট পাঠানোর পথ (WhatsApp DM)।
function startRewardsTicker(deps = {}) {
    if (_tickerStarted) return _ticker;
    const notify = typeof deps.notify === 'function' ? deps.notify : async () => {};
    const executor = createClaimExecutor(deps);
    _ticker = scheduler.createRunner({ executor, notify, intervalMs: deps.intervalMs || 10 * 60 * 1000 });
    _ticker.start();
    _tickerStarted = true;
    return _ticker;
}

function _resetTickerForTests() {
    if (_ticker) { try { _ticker.stop(); } catch {} }
    _ticker = null;
    _tickerStarted = false;
}

module.exports = {
    runClaimTick,
    createClaimExecutor,
    startRewardsTicker,
    _resetTickerForTests
};
