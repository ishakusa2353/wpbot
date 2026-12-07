'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — OPCMD টেস্ট।
 * পিন: commands 323 / live files 320 / liveTriggers 392 / typed 439
 * (বেসলাইন 313/310/383/430 — AINCRAD APEX payload 94: +10 ফাইল, +9 ট্রিগার
 * [.rules আগেই KNOWN_BUILTIN ছিল, তাই ট্রিগার +9; ৯ APEX + .grules];
 * registry list() 311, মেনু-রো 350 = 80 static + 270 dynamic —
 * rewards hidden meta অটুট; stream 7: v5.0 22cp স্লট-ফিক্সে ২ রো
 * ভাগ হয়ে ৪ রো → static 78→80, মোট 348→350)।
 * সব rewards-স্টোর tmp-ডিরেক্টরিতে যায় — রেপোর data/ ছোঁয়া হয় না।
 * OTP/PIN কখনো ডিস্কে/লগে যায় না — সেটা এই ফাইলে সরাসরি যাচাই করা হয়।
 * হাইজিন (রনি-নোট ৩, ফিক্স-পাস 2026-12-05): ডেটা-ফিক্সচারে ভুয়া নম্বর
 * ('8801900000000' lib-স্তরের uid, '01410000000' Ryze নম্বর, '8801700000000'
 * অন্য ইউজার)। ব্যতিক্রম — OWNER_JID: Tier-0 গেট ফ্রোজেন রুট-নম্বরেই চলে
 * (lib/isOwner.js + settings.js D1-2: env-ওভাররাইড ইচ্ছাকৃতভাবে অসম্ভব),
 * তাই owner-কমান্ড টেস্টে আসল রুট-JID লাগে — স্যুটের সব owner-গেটেড
 * টেস্টেই (B7/B8/F5/U1/P24-26/S6/S8/S28/U3_5) একই প্যাটার্ন।
 * Rewards2 (2026-12-05): REWARDS2/1–12 — সার্কেল, হাব কার্ড/ড্রয়ার,
 * নম্বর-মাস্ক, open/dashboard ফ্লো, ড্যাশবোর্ড, OTP ফর্ম-১/২, pendingOtp,
 * পিন অপরিবর্তিত, [CMD] redaction।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'opcmd-'));
const KEY_HEX = crypto.randomBytes(32).toString('hex');

const R = require('../lib/rewards/index');
R.vault.setDataDirForTests(TMP);
R.vault.setKeyForTests(KEY_HEX);
R.auditLog.setDataDirForTests(TMP);
R.scheduler.setDataDirForTests(TMP);
R.consent.setDataDirForTests(TMP);
R.goals.setDataDirForTests(TMP);

const OWNER_JID = '8801869332798@s.whatsapp.net';
const OTHER_JID = '8801700000000@s.whatsapp.net';

test('OPCMD/1: ক্যাটালগ — ৭ অপারেটর, প্রমাণিত vs RE-pending অবস্থা', () => {
    assert.equal(R.operators.OPERATORS.length, 7);
    assert.deepEqual(R.operators.OPERATOR_IDS, ['ryze', 'robi', 'airtel', 'mybl', 'mygp', 'teletalk', 'skitto']);
    assert.equal(R.operators.getFeatureStatus('mygp', 'transfer'), 'proven');
    assert.equal(R.operators.getFeatureStatus('mygp', 'autoRenew'), 'proven');
    assert.equal(R.operators.getFeatureStatus('robi', 'transfer'), 'proven');
    assert.equal(R.operators.getFeatureStatus('teletalk', 'transfer'), 'proven');
    assert.equal(R.operators.getFeatureStatus('mybl', 'transfer'), 'proven');
    assert.equal(R.operators.getFeatureStatus('ryze', 'transfer'), 'not-found');
    // RYZE অ্যাডাপ্টার API-তৈরি (payload 89, RE §4–§6) — লাইভ যাচাই বাকি।
    assert.equal(R.operators.getFeatureStatus('ryze', 'claimDaily'), 'api-ready');
    assert.equal(R.operators.getFeatureStatus('ryze', 'balance'), 'api-ready');
    assert.equal(R.operators.getFeatureStatus('ryze', 'redeem'), 'api-ready');
    assert.equal(R.operators.getFeatureStatus('ryze', 'buyPack'), 'api-ready');
    assert.equal(R.operators.getFeatureStatus('ryze', 'expiryTracking'), 'api-ready');
    assert.equal(R.operators.STATUS_BN['api-ready'], '🔌 API তৈরি — লাইভ যাচাই বাকি');
    assert.equal(R.operators.getFeatureStatus('airtel', 'transfer'), 'community');
    assert.equal(R.operators.getFeatureStatus('teletalk', 'claimDaily'), 'unproven');
    assert.equal(R.operators.getFeatureStatus('skitto', 'transfer'), 'no-research');
    assert.equal(R.operators.getFeatureStatus('skitto', 'claimDaily'), 'no-research');
    assert.equal(R.operators.getOperator('mygp').autoRenew.onUssd, '*121*4455#');
    assert.equal(R.operators.getOperator('mygp').autoRenew.offUssd, '*121*4456#');
    assert.equal(R.operators.getOperator('robi').transferRules.ussd, '*123*4#');
    assert.equal(R.operators.getOperator('teletalk').transferRules.ussd, '*124*PIN*পরিমাণ*নম্বর#');
    assert.equal(R.operators.getOperator('mybl').transferRules.ussd, '*1000#');
    assert.equal(R.operators.getOperator('mygp').transferRules.ussd, '*121*1500#');
    assert.equal(R.operators.getOperator('airtel').transferRules.ussd, '*25066#');
    // ম্যাট্রিক্স: ৭ অপারেটর × ১০ ফিচার = ৭০ সারি।
    assert.equal(R.operators.buildProvenMatrix().length, 70);
});

test('OPCMD/2: অ্যাডাপ্টার — API পথ সৎভাবে RE-pending ফেলে, ভুয়া সাকসেস নয়', async () => {
    for (const id of R.operators.OPERATOR_IDS) {
        if (id === 'ryze') continue; // RYZE-র API তৈরি (payload 89) — নিচে আলাদা যাচাই।
        const a = R.getAdapter(id);
        assert.ok(a, `অ্যাডাপ্টার নেই: ${id}`);
        for (const m of ['claimDaily', 'getBalance', 'getPacks', 'buyPack', 'redeem', 'requestOtp', 'getUsage']) {
            await assert.rejects(a[m]('x'), (e) => e.code === 'RE_PENDING' && /যাচাই হয়নি/.test(e.message), `${id}.${m} RE-pending হওয়া উচিত`);
        }
    }
    // RYZE (payload 89): সেশন ছাড়া সেশন-পথ SESSION_REQUIRED ফেলে (ভুয়া
    // সাকসেস নয়, RE-pending-ও নয় — API তৈরি, লগইন বাকি); ভুল নম্বরে
    // BAD_NUMBER; ট্রান্সপোর্ট ছাড়া getPacks ফলব্যাক-দাম দেয় (live:false)।
    const ryzeNoCtx = R.getAdapter('ryze');
    for (const m of ['claimDaily', 'getBalance', 'redeem', 'getUsage']) {
        await assert.rejects(ryzeNoCtx[m]('x'), (e) => e.code === 'SESSION_REQUIRED' || e.code === 'NO_TRANSPORT', `ryze.${m} সেশন/ট্রান্সপোর্ট ছাড়া চলা যাবে না`);
    }
    await assert.rejects(ryzeNoCtx.requestOtp('x'), (e) => e.code === 'BAD_NUMBER', 'ryze.requestOtp ভুল নম্বরে BAD_NUMBER');
    await assert.rejects(ryzeNoCtx.requestOtp('01410000000'), (e) => e.code === 'NO_TRANSPORT', 'ryze.requestOtp ট্রান্সপোর্ট ছাড়া NO_TRANSPORT');
    const packsNoTransport = await ryzeNoCtx.getPacks();
    assert.ok(Array.isArray(packsNoTransport) && packsNoTransport.length === 4, 'ট্রান্সপোর্ট ছাড়া ফলব্যাক-স্টোর (৪ প্যাক) ফিরতে হবে');
    assert.ok(packsNoTransport.every((p) => p.live === false), 'ফলব্যাক-দাম live=false হতে হবে');
    // RYZE রেফারেন্স-দাম: live নয় — স্পষ্ট চিহ্ন।
    const ryze = R.getAdapter('ryze');
    const ref = ryze.listRedeemablesReference();
    assert.equal(ref.find((r) => r.id === 'go').coins, 839000);
    assert.ok(ref.every((r) => r.live === false), 'রেফারেন্স-দাম live=false হতে হবে');
});

test('OPCMD/3: transferPlan — প্রমাণিত নিয়ম যাচাই + USSD নির্দেশনা (PIN প্লেসহোল্ডার)', () => {
    const gp = R.getAdapter('mygp');
    assert.deepEqual(gp.transferPlan('01700000000', 5, []).ok, false); // ১০-এর নিচে
    assert.deepEqual(gp.transferPlan('01700000000', 101, []).ok, false); // ১০০-এর উপরে
    const ok = gp.transferPlan('01700000000', 50, []);
    assert.equal(ok.ok, true);
    assert.equal(ok.plan.ussd, '*121*1500#');
    assert.equal(ok.plan.fee, 'free');
    assert.equal(ok.plan.pinHandling, 'prompt-at-use');
    // মাসে ১০ বারের সীমা: ১০ বার ইতিমধ্যে হলে ১১তম ব্লক।
    const hist10 = Array.from({ length: 10 }, () => ({ operator: 'mygp', amount: 10, ts: Date.now() - 1000 }));
    assert.equal(gp.transferPlan('01700000000', 10, hist10).ok, false);
    assert.match(gp.transferPlan('01700000000', 10, hist10).reason, /মাসে সর্বোচ্চ 10 বার/);
    // Robi: ৫–১০০, দৈনিক ৫০০।
    const robi = R.getAdapter('robi');
    assert.equal(robi.transferPlan('01800000000', 4, []).ok, false);
    assert.equal(robi.transferPlan('01800000000', 5, []).ok, true);
    assert.equal(robi.transferPlan('01800000000', 100, [{ operator: 'robi', amount: 450, ts: Date.now() }]).ok, false);
    // Teletalk: দিনে ১০ বার।
    const tt = R.getAdapter('teletalk');
    const ttPlan = tt.transferPlan('01500000000', 10, []);
    assert.equal(ttPlan.ok, true);
    assert.ok(ttPlan.plan.ussd.includes('<PIN>'), 'USSD-তে PIN প্লেসহোল্ডার থাকতে হবে, আসল PIN নয়');
    // রনি-নোট ৫ (ফিক্স-পাস): ডিফল্ট PIN 1234-এর ঝুঁকি-চিহ্ন কনফার্ম-কার্ডে
    // পৌঁছায় — conditions প্ল্যান থেকে কার্ডে যায় (handleTransfer)।
    assert.ok(ttPlan.plan.conditions.join(' ').includes('1234'), 'টেলিটক ট্রান্সফার-শর্তে ডিফল্ট PIN 1234-এর ঝুঁকি-চিহ্ন থাকতে হবে');
    const histDay10 = Array.from({ length: 10 }, () => ({ operator: 'teletalk', amount: 10, ts: Date.now() - 1000 }));
    assert.match(tt.transferPlan('01500000000', 10, histDay10).reason, /দিনে সর্বোচ্চ 10 বার/);
    // Airtel: কমিউনিটি-ফ্ল্যাগ।
    const air = R.getAdapter('airtel');
    assert.equal(air.transferPlan('01600000000', 100, []).plan.verification, 'community-unverified — অফিসিয়াল যাচাই হয়নি');
    // RYZE: ট্রান্সফার অপশন নেই — সৎ ব্যর্থতা।
    assert.equal(R.getAdapter('ryze').transferPlan('01400000000', 50, []).ok, false);
    assert.match(R.getAdapter('ryze').transferPlan('01400000000', 50, []).reason, /পাওয়া যায়নি/);
    // Skitto: কোনো নিয়ম নেই — RE-pending।
    assert.equal(R.getAdapter('skitto').transferPlan('01700000000', 50, []).code, 'RE_PENDING');
});

test('OPCMD/4: autoRenewPlan — শুধু GP প্রমাণিত (USSD কোডসহ)', () => {
    const gp = R.getAdapter('mygp');
    const on = gp.autoRenewPlan('12157', true);
    assert.equal(on.ok, true);
    assert.equal(on.plan.ussd, '*121*4455#');
    assert.equal(on.plan.carryForward, true);
    assert.equal(gp.autoRenewPlan('12157', false).plan.ussd, '*121*4456#');
    assert.equal(R.getAdapter('robi').autoRenewPlan('x', true).code, 'RE_PENDING');
    assert.equal(R.getAdapter('ryze').autoRenewPlan('x', true).code, 'RE_PENDING');
});

test('OPCMD/5: ভল্ট — AES-256-GCM রাউন্ড-ট্রিপ; OTP/PIN স্টোর প্রত্যাখ্যান', () => {
    const uid = '8801900000000';
    assert.equal(R.vault.hasSession(uid, 'ryze'), false);
    R.vault.storeSession(uid, 'ryze', { token: 'tok-abc-123', number: '01410000000' });
    assert.equal(R.vault.hasSession(uid, 'ryze'), true);
    assert.equal(R.vault.getSession(uid, 'ryze').token, 'tok-abc-123');
    // ফাইলে টোকেন প্লেইন-টেক্সটে নেই (এনক্রিপ্টেড)।
    const raw = fs.readFileSync(R.vault.vaultPath(), 'utf8');
    assert.ok(!raw.includes('tok-abc-123'), 'টোকেন প্লেইন-টেক্সটে ফাইলে থাকা যাবে না');
    assert.ok(raw.includes('aes-256-gcm'), 'AES-256-GCM চিহ্ন থাকতে হবে');
    // OTP/PIN-জাতীয় ফিল্ড seal() প্রত্যাখ্যান করে (পুলিশ রিভিউ 01:05)।
    assert.throws(() => R.vault.seal({ token: 't', otp: '123456' }), /নিষিদ্ধ ফিল্ড/);
    assert.throws(() => R.vault.seal({ token: 't', transferPin: '1234' }), /নিষিদ্ধ ফিল্ড/);
    assert.throws(() => R.vault.seal({ token: 't', bkashPin: '12345' }), /নিষিদ্ধ ফিল্ড/);
    assert.throws(() => R.vault.storeSession(uid, 'robi', { token: 't', pin: '1234' }), /নিষিদ্ধ ফিল্ড/);
    // revoke: এক-ট্যাপ।
    assert.equal(R.vault.revoke(uid, 'ryze'), true);
    assert.equal(R.vault.hasSession(uid, 'ryze'), false);
    R.vault.storeSession(uid, 'ryze', { token: 't1' });
    R.vault.storeSession(uid, 'robi', { token: 't2' });
    assert.equal(R.vault.revokeAll(uid), 2);
    assert.deepEqual(R.vault.listOperators(uid), []);
});

test('OPCMD/6: অডিট লগ — রিডাকশন + per-user ফিল্টার + wipe', () => {
    const uid = '8801900000000';
    const other = '8801700000000';
    R.auditLog.logEvent({ type: 'claim', operator: 'ryze', user: uid, result: 'ok', detail: 'token=tok-secret-xyz otp=999999' });
    R.auditLog.logEvent({ type: 'claim', operator: 'robi', user: other, result: 'ok' });
    const mine = R.auditLog.readEvents({ user: uid });
    assert.equal(mine.length, 1);
    assert.equal(mine[0].operator, 'ryze');
    // অন্য ইউজারের লেজার পড়া যায় না — ফিল্টার ছাড়া পড়লেও user-ফিল্টারে বাদ।
    const others = R.auditLog.readEvents({ user: other });
    assert.equal(others.length, 1);
    assert.equal(others[0].operator, 'robi');
    // ফাইলে সিক্রেট-মান নেই।
    const raw = fs.readFileSync(R.auditLog.auditPath(), 'utf8');
    assert.ok(!raw.includes('tok-secret-xyz'), 'টোকেন-মান লগে থাকা যাবে না');
    assert.ok(raw.includes('[REDACTED]'), 'রিডাক্টেড চিহ্ন থাকতে হবে');
    // wipe: শুধু এই ইউজারের লাইন মুছে।
    assert.equal(R.auditLog.deleteUserEvents(uid), 1);
    assert.equal(R.auditLog.readEvents({ user: uid }).length, 0);
    assert.equal(R.auditLog.readEvents({ user: other }).length, 1);
});

test('OPCMD/7: লিমিট — per-txn ক্যাপ + দৈনিক ক্যাপ + সন্দেহজনক-লক', () => {
    R.limits.resetLimits();
    assert.equal(R.limits.checkMoneyAction('transfer', 101, 0).ok, false);
    assert.equal(R.limits.checkMoneyAction('transfer', 100, 0).ok, true);
    assert.equal(R.limits.checkMoneyAction('pack', 501, 0).ok, false);
    assert.equal(R.limits.checkMoneyAction('recharge', 1000, 0).ok, true);
    assert.equal(R.limits.checkMoneyAction('transfer', 50, 960).ok, false); // দৈনিক ১০০০ পেরোবে
    assert.equal(R.limits.checkMoneyAction('transfer', 40, 960).ok, true);
    assert.equal(R.limits.checkSuspicious(2).locked, false);
    assert.equal(R.limits.checkSuspicious(3).locked, true);
});

test('OPCMD/8: শিডিউলার — jitter উইন্ডো, রিট্রাই ৩×, missed-job', async () => {
    const fixedRnd = () => 0.5; // উইন্ডোর মাঝামাঝি: 00:05 + 0.5×355 ≈ 03:02 ঢাকা
    const base = Date.UTC(2026, 11, 4, 18, 0, 0); // 2026-12-05 00:00 ঢাকা
    const due = R.scheduler.nextClaimTime(base, fixedRnd);
    const dhakaMin = new Date(due + 6 * 60 * 60 * 1000).getUTCHours() * 60
        + new Date(due + 6 * 60 * 60 * 1000).getUTCMinutes();
    assert.ok(dhakaMin >= 5 && dhakaMin < 360, `jitter উইন্ডো 00:05–06:00 হতে হবে, পাওয়া গেছে ${dhakaMin} মিনিট`);
    assert.ok(due > base, 'আজকের উইন্ডো পেরিয়ে গেলে আগামীকাল');
    // রিট্রাই: ৩ বার ব্যর্থ → needs-attention + notify।
    const job = R.scheduler.addJob({ type: 'claim', operator: 'ryze', user: '8801900000000', dueAt: Date.now() - 1000 });
    assert.equal(R.scheduler.dueJobs(Date.now(), '8801900000000').length, 1);
    assert.equal(R.scheduler.dueJobs(Date.now(), '8801700000000').length, 0, 'অন্য ইউজারের জব দেখা যাবে না');
    const notes = [];
    const failing = async () => { throw new Error('RE_PENDING'); };
    for (let i = 0; i < 3; i++) {
        await R.scheduler.processDueJobs(Date.now(), failing, async (t) => notes.push(t));
        // রিট্রাই-ডিলে (৫/১৫ মিনিট) পার করতে dueAt পেছানো হয় — টেস্টে হাতে এগিয়ে দেওয়া হয়।
        const jobs = R.scheduler.listJobs({ user: '8801900000000' });
        const j = jobs.find((x) => x.id === job.id);
        if (j && j.status === 'pending') j.dueAt = Date.now() - 1;
        const { atomicWriteJson } = require('../lib/mayaAtomicStore');
        atomicWriteJson(R.scheduler.jobsPath(), { jobs });
    }
    const final = R.scheduler.listJobs({ user: '8801900000000' }).find((x) => x.id === job.id);
    assert.equal(final.status, 'needs-attention');
    assert.equal(final.retries, 3);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /স্ট্রিক-গার্ড/);
});

test('OPCMD/9: রিডিম গোল ইঞ্জিন — অগ্রগতি, সাশ্রয়ী তালিকা, পরের লক্ষ্য', () => {
    const p = R.redeem.goalProgress({ operator: 'ryze', targetId: 'go', targetLabel: 'Go Pack 1 GB', coinsNeeded: 839000, balance: 1178540, dailyIncome: 165000 });
    assert.equal(p.done, true);
    assert.equal(p.remaining, 0);
    assert.equal(p.pct, 100);
    const p2 = R.redeem.goalProgress({ operator: 'ryze', targetId: 'boost', targetLabel: 'Boost Pack 2 GB', coinsNeeded: 1180000, balance: 1178540, dailyIncome: 165000 });
    assert.equal(p2.remaining, 1460);
    assert.equal(p2.daysLeft, 1);
    assert.equal(p2.done, false);
    const p3 = R.redeem.goalProgress({ operator: 'ryze', targetId: 'go', targetLabel: 'Go Pack', coinsNeeded: 839000, balance: 100, dailyIncome: 0 });
    assert.equal(p3.daysLeft, null, 'দৈনিক আয় না জানলে দিন-হিসাব null');
    const aff = R.redeem.affordableRedeemables(900000, R.operators.getOperator('ryze').referenceStore);
    assert.deepEqual(aff.map((r) => r.id), ['mini', 'go']);
    const next = R.redeem.nextGoal(900000, R.operators.getOperator('ryze').referenceStore);
    assert.equal(next.targetId, 'boost');
    assert.equal(next.remaining, 280000);
});

test('OPCMD/10: ইনসাইট — বেস্ট-প্যাক, খরচ, burn-rate, অ্যালার্ট, এক্সপায়ারি', () => {
    const ranked = R.insight.suggestBestPack({ gbPerMonth: 100, minutesPerMonth: 500 });
    assert.equal(ranked.length, 2);
    // 100GB চাহিদায় VIBE (30GB) Robi-219 (ডেটা নেই)-এর চেয়ে ভালো ফিট।
    assert.equal(ranked[0].id, 'ryze-vibe-297');
    assert.ok(ranked[0].reasons.length > 0);
    const cmp = R.insight.comparePacks(R.insight.REFERENCE_PACKS);
    assert.equal(cmp[0].id, 'ryze-vibe-297');
    assert.equal(cmp[0].takaPerGb, 9.9);
    const now = new Date();
    const events = [
        { ts: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 5), type: 'transfer', operator: 'robi', amount: 50, result: 'ok' },
        { ts: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 6), type: 'pack', operator: 'ryze', amount: 297, result: 'ok' },
        { ts: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 6), type: 'transfer', operator: 'robi', amount: 50, result: 'failed' },
        { ts: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 6), type: 'pack', operator: 'ryze', amount: 297, result: 'ok' }
    ];
    const spend = R.insight.monthlySpend(events, now.getUTCFullYear(), now.getUTCMonth());
    assert.equal(spend.total, 347);
    assert.equal(spend.count, 2, 'ব্যর্থ লেনদেন খরচে গোনা হয় না; গত মাসেরটা এই মাসে নয়');
    assert.equal(spend.byOperator.robi, 50);
    assert.equal(spend.byOperator.ryze, 297);
    const burn = R.insight.burnRateProjection({ remaining: 9, used: 21, daysObserved: 7 });
    assert.equal(burn.daysLeft, 3);
    assert.equal(R.insight.burnRateProjection({ remaining: 9, used: 0, daysObserved: 7 }).daysLeft, null);
    assert.equal(R.insight.lowBalanceAlert({ operator: 'robi', mainBalance: 42 }).length, 1);
    assert.equal(R.insight.lowBalanceAlert({ operator: 'robi', mainBalance: 42, dataGb: 0.5 }).length, 2);
    assert.equal(R.insight.lowBalanceAlert({ operator: 'robi', mainBalance: 500, dataGb: 5 }).length, 0);
    assert.ok(R.insight.coinExpiryWarning('mybl', 2026, Date.UTC(2027, 10, 15)));
    assert.equal(R.insight.coinExpiryWarning('mybl', 2026, Date.UTC(2027, 5, 15)), null);
    assert.equal(R.insight.coinExpiryWarning('ryze', 2026, Date.UTC(2027, 10, 15)), null);
});

test('OPCMD/11: রিপোর্ট কার্ড — সকালের রিপোর্ট + মাসিক স্বাস্থ্য', () => {
    const card = R.report.buildMorningReport([
        { operatorBn: 'রাইজ', claimed: true, amount: 165000, unit: 'কয়েন', streakDay: 4, balance: 1343540, balanceUnit: 'কয়েন' },
        { operatorBn: 'রবি', claimed: false, claimNote: 'API RE-pending' },
        { operatorBn: 'রাইজ', error: 'প্যাক: VIBE ৩০GB — মেয়াদ শেষ ৯ ডিসেম্বর' }
    ], Date.UTC(2026, 11, 5, 0, 0, 0));
    assert.match(card, /সকালের রিওয়ার্ড রিপোর্ট/);
    assert.match(card, /\+165000 কয়েন ক্লাইম হয়েছে \(স্ট্রিক Day 4\)/);
    assert.match(card, /ব্যালেন্স: 1343540 কয়েন/);
    const health = R.report.buildMonthlyHealthCard({ year: 2026, month: 11, spend: { total: 735, count: 3, byOperator: { robi: 438, ryze: 297 } }, streaks: { ryze: 4 }, suggestions: ['Robi ৳২১৯ ×২-এর বদলে একবারে বড় প্যাক দেখুন'] });
    assert.match(health, /মোট খরচ: ৳735/);
    assert.match(health, /robi: ৳438/);
});

test('OPCMD/12: কনসেন্ট + গোল — per-user, আলাদা এন্ট্রি', async () => {
    const uid = '8801900000000';
    const other = '8801700000000';
    assert.equal(R.consent.isAllowed(uid, 'transfer'), false);
    assert.equal(R.consent.allowFeature(uid, 'transfer').ok, true);
    assert.equal(R.consent.isAllowed(uid, 'transfer'), true);
    assert.equal(R.consent.isAllowed(other, 'transfer'), false, 'অন্য ইউজারের অনুমতি এই ইউজারে আসে না');
    assert.equal(R.consent.allowFeature(uid, 'nope').ok, false);
    R.consent.setEnabled(uid, false);
    assert.equal(R.consent.isAllowed(uid, 'transfer'), false);
    R.consent.setEnabled(uid, true);
    const g = R.goals.setGoal(uid, { operator: 'ryze', targetId: 'go', targetLabel: 'Go Pack 1 GB', coinsNeeded: 839000 });
    assert.equal(R.goals.getGoals(uid).length, 1);
    assert.equal(R.goals.getGoals(other).length, 0);
    assert.equal(R.goals.removeGoal(uid, g.id), true);
    assert.equal(R.goals.getGoals(uid).length, 0);
    // wipe: per-user পুরো মুছে।
    R.consent.allowFeature(uid, 'pack');
    R.goals.setGoal(uid, { operator: 'ryze', targetId: 'go', targetLabel: 'Go Pack 1 GB', coinsNeeded: 839000 });
    const wiped = await R.wipeUserData(uid); // VAULTFIX/93: wipe async হয়েছে (revokeAllAsync) — await বাধ্যতামূলক।
    assert.equal(wiped.consentRemoved, true);
    assert.equal(wiped.goalsRemoved, true);
    assert.equal(R.consent.isAllowed(uid, 'pack'), false);
    assert.equal(R.goals.getGoals(uid).length, 0);
});

// ——— কমান্ড-স্তরের টেস্ট (fake sock) ———
const rewards = require('../commands/rewards');

function fakeSock(captured) {
    return {
        user: { id: OWNER_JID },
        sendMessage: async (chatId, content) => {
            captured.push(content && content.text ? content.text : '');
            return { key: { id: 'm' + captured.length } };
        }
    };
}
function fakeMsg(jid, fromMe = false) {
    return { key: { remoteJid: jid, participant: fromMe ? undefined : jid, fromMe, id: 'in-1' }, message: { conversation: '.rewards' } };
}
async function runCmd(captured, jid, args, fromMe = false) {
    const sock = fakeSock(captured);
    await rewards(sock, '123@s.whatsapp.net', fakeMsg(jid, fromMe), args);
    return captured[captured.length - 1] || '';
}

// Rewards2 — মক বাটন-ইঞ্জিন: কার্ডের body + buttons ধরে, fake message id দেয়।
function fakeButtonEngineFor(captured) {
    return {
        sendInteractiveCard: async (sock, chatId, options) => {
            captured.push(options.body || '');
            captured.__buttons = options.buttons || [];
            return { key: { id: 'card-' + captured.length } };
        }
    };
}

// RYZE স্টাব ট্রান্সপোর্ট — সব কল 404 (httpJson রিট্রাই করে না) → অ্যাডাপ্টার
// RE ফলব্যাক-তালিকায় যায়। লাইভ /products ছাড়া টেস্ট নির্ধারক থাকে।
function stubFetch404() {
    return async () => ({ ok: false, status: 404, headers: { get: () => null }, text: async () => '{}' });
}

test('OPCMD/13: কমান্ড গেট — non-owner কোনো ডেটা পায় না; owner হাব কার্ড পায়', async () => {
    const c1 = [];
    const denied = await runCmd(c1, OTHER_JID, '');
    assert.match(denied, /শুধু Prime-এর জন্য/);
    assert.ok(!/রাইজ|রবি|কয়েন/.test(denied), 'denial-এ কোনো লেজার-ডেটা থাকা যাবে না');
    // খালি `.rewards` = হাব কার্ড (Rewards2) — মক বাটন-ইঞ্জিনে body ধরা হয়।
    const c2 = [];
    rewards._setTestButtonEngine(fakeButtonEngineFor(c2));
    const hub = await runCmd(c2, OWNER_JID, '');
    rewards._clearTestButtonEngine();
    assert.match(hub, /মায়া রিওয়ার্ডস — টেলিকম হাব/);
    assert.match(hub, /অপারেটর — ৭টি/);
    assert.match(hub, /সার্কেল/);
    assert.ok(!/এয়ারটেল/.test(hub), 'হাব ক্যাপশনে এয়ারটেল নামে অপারেটর থাকা যাবে না (সার্কেল)');
    const c3 = [];
    const help = await runCmd(c3, OWNER_JID, 'help');
    assert.match(help, /মায়া রিওয়ার্ডস/);
    assert.match(help, /\.rewards transfer/);
    const c4 = [];
    const matrix = await runCmd(c4, OWNER_JID, 'matrix');
    assert.match(matrix, /প্রমাণিত vs RE-pending/);
    assert.match(matrix, /গ্রামীণফোন/);
    const c5 = [];
    const status = await runCmd(c5, OWNER_JID, 'status ryze');
    assert.match(status, /রাইজ/);
    assert.match(status, /লগইন নেই/);
});

test('OPCMD/14: claim/balance — রাইজে সেশন ছাড়া "লগইন নেই"; RE-pending সৎ মেসেজ; অডিটে ব্যর্থতা লেখা হয়', async () => {
    const c = [];
    const out = await runCmd(c, OWNER_JID, 'claim ryze');
    // রাইজ আর RE-pending নয় (payload 89: অ্যাডাপ্টার API-ready) — সেশন ছাড়া
    // সৎ "লগইন নেই" আসে; RE-pending-এর "যাচাই হয়নি" নয়।
    assert.match(out, /লগইন নেই/);
    const evs = R.auditLog.readEvents({ user: '8801869332798', type: 'claim' });
    assert.ok(evs.some((e) => e.result === 'failed' && e.operator === 'ryze'));
    const c2 = [];
    const bal = await runCmd(c2, OWNER_JID, 'balance skitto');
    assert.match(bal, /যাচাই হয়নি/);
});

test('OPCMD/15: transfer — allow → plan → confirm → USSD নির্দেশনা (PIN ছাড়া)', async () => {
    const uid = '8801869332798';
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'transfer robi 50 01800000000');
    assert.match(out, /allow transfer/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'transfer robi 3 01800000000');
    assert.match(out, /allow transfer/); // allow ছাড়া সীমা-যাচাই পর্যন্ত যায় না
    await runCmd([], OWNER_JID, 'allow transfer');
    c = [];
    out = await runCmd(c, OWNER_JID, 'transfer robi 3 01800000000');
    assert.match(out, /কমপক্ষে ৳5/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'transfer robi 50 01800000000');
    assert.match(out, /ট্রান্সফার কনফার্ম করুন/);
    assert.match(out, /\*123\*4#/);
    assert.match(out, /prompt-at-use/);
    const code = (out.match(/\.rewards confirm (\d{4})/) || [])[1];
    assert.ok(code, 'কনফার্ম কোড কার্ডে থাকতে হবে');
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${code}`);
    assert.match(out, /ডায়াল করুন/);
    assert.match(out, /\*123\*4#/);
    assert.match(out, /PIN আপনার ফোনেই থাকবে/);
    assert.ok(!out.includes('01800000000') || /01800000000/.test(out), 'নম্বর কার্ডে দেখানো যায় (Prime-এর নিজের নির্দেশনা)');
    // অডিটে 'instructed' — অন্য ইউজারের লেজারে নয়।
    const mine = R.auditLog.readEvents({ user: uid, type: 'transfer' });
    assert.ok(mine.some((e) => e.result === 'instructed' && e.amount === 50));
    assert.equal(R.auditLog.readEvents({ user: '8801700000000', type: 'transfer' }).length, 0);
    // একই কোড দ্বিতীয়বার চলে না।
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${code}`);
    assert.match(out, /ভুল বা মেয়াদোত্তীর্ণ/);
});

test('OPCMD/16: autorenew GP — USSD কোড প্রমাণিত; Robi RE-pending', async () => {
    await runCmd([], OWNER_JID, 'allow autorenew');
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'autorenew mygp 12157 on');
    assert.match(out, /কনফার্ম করুন/);
    const code = (out.match(/\.rewards confirm (\d{4})/) || [])[1];
    assert.ok(code);
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${code}`);
    assert.match(out, /\*121\*4455#/);
    assert.match(out, /carry forward/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'autorenew robi 219 on');
    assert.match(out, /যাচাই হয়নি/);
});

test('OPCMD/17: OTP — কোড কখনো ডিস্কে/লগে যায় না; ভুল OTP-তে "OTP মেলেনি"', async () => {
    // রাইজ-লগইন এখন আসল OTP পাঠায় (payload 89) — টেস্টে স্টাব ট্রান্সপোর্ট।
    // স্টাব: send-otp সফল, otp-login 400 (ভুল OTP)।
    const stubFetch = async (url) => {
        const u = String(url);
        const body = u.includes('/auth/send-otp')
            ? { data: { otp_token: 'tok-17' } }
            : u.includes('/auth/otp-login')
                ? { message: 'Invalid OTP' }
                : {};
        const status = u.includes('/auth/otp-login') ? 400 : 200;
        // httpJson res.text() দিয়ে পড়ে (res.json() নয়) — stub-এ text() চাই।
        return { ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    };
    rewards._setTestFetch(stubFetch);
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'login ryze 01410000000');
    // Rewards2 — লগইন-উত্তর এখন OTP-কার্ড (ডিজাইন §4.3): মাস্কড নম্বর,
    // পুরো নম্বর কার্ডে নয়।
    assert.match(out, /OTP দাও/);
    assert.match(out, /সেভ হয় না, লগেও যায় না/);
    assert.match(out, /014••••••00/);
    assert.ok(!out.includes('01410000000'), 'পুরো নম্বর কার্ডে থাকা যাবে না — মাস্কড হতে হবে');
    const jobs = R.scheduler.listJobs({ user: '8801869332798', type: 'login', status: 'pending' });
    assert.ok(jobs.length >= 1);
    c = [];
    out = await runCmd(c, OWNER_JID, 'otp 123456');
    assert.match(out, /OTP মেলেনি/);
    rewards._clearTestFetch();
    // OTP কোড কোথাও নেই — ভল্ট, অডিট, জব — কোনো ফাইলে নয়।
    for (const f of [R.vault.vaultPath(), R.auditLog.auditPath(), R.scheduler.jobsPath()]) {
        if (!fs.existsSync(f)) continue;
        assert.ok(!fs.readFileSync(f, 'utf8').includes('123456'), `OTP কোড ফাইলে থাকা যাবে না: ${f}`);
    }
});

test('OPCMD/18: recharge Class B + redeem রেফারেন্স + goal + schedule + log + report + spend + suggest', async () => {
    await runCmd([], OWNER_JID, 'allow recharge');
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'recharge robi 219');
    assert.match(out, /রিচার্জ প্রস্তুত/);
    assert.match(out, /PIN দিয়ে কনফার্ম করুন/);
    assert.match(out, /Maya কখনো bKash\/Nagad PIN ছোঁয় না/);
    c = [];
    // লাইভ /products ছাড়া ফলব্যাক-তালিকা (নির্ধারক টেস্ট)।
    rewards._setTestFetch(stubFetch404());
    out = await runCmd(c, OWNER_JID, 'redeem ryze');
    rewards._clearTestFetch();
    // রাইজ আর RE-pending নয় (payload 89) — টার্গেট ছাড়া redeem প্যাক-তালিকা
    // দেখায়; ট্রান্সপোর্ট ছাড়া RE ফলব্যাক-দাম (live:false)। রেফারেন্স-দাম
    // অ্যাডাপ্টার-স্তরে পরীক্ষিত (RYZE/14)।
    assert.match(out, /Go Pack 1 GB/);
    assert.match(out, /"live": false/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'goal ryze go');
    assert.match(out, /গোল সেভ হয়েছে/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'goal list');
    assert.match(out, /Go Pack 1 GB/);
    assert.match(out, /ব্যালেন্স জানা নেই/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'schedule claim ryze');
    assert.match(out, /শিডিউল হয়েছে/);
    const jobId = (out.match(/job: (\S+)/) || [])[1];
    assert.ok(jobId);
    c = [];
    out = await runCmd(c, OWNER_JID, 'schedule list');
    assert.match(out, /শিডিউলড কাজ/);
    c = [];
    out = await runCmd(c, OWNER_JID, `schedule cancel ${jobId}`);
    assert.match(out, /বাতিল হয়েছে/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'log');
    assert.match(out, /অডিট লগ/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'report');
    assert.match(out, /সকালের রিওয়ার্ড রিপোর্ট/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'spend');
    assert.match(out, /টেলিকম স্বাস্থ্য/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'suggest 100 500');
    assert.match(out, /বেস্ট-প্যাক সাজেশন/);
    assert.match(out, /RYZE VIBE/);
});

test('OPCMD/19: revoke + wipe — মুছলে পুরো মুছবে', async () => {
    const uid = '8801869332798';
    R.vault.storeSession(uid, 'ryze', { token: 'wipe-test-token' });
    assert.equal(R.vault.hasSession(uid, 'ryze'), true);
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'revoke ryze');
    assert.match(out, /revoke হয়েছে/);
    assert.equal(R.vault.hasSession(uid, 'ryze'), false);
    R.vault.storeSession(uid, 'ryze', { token: 'wipe-test-token-2' });
    await runCmd([], OWNER_JID, 'allow pack');
    R.goals.setGoal(uid, { operator: 'ryze', targetId: 'go', targetLabel: 'Go Pack', coinsNeeded: 1 });
    c = [];
    out = await runCmd(c, OWNER_JID, 'wipe');
    assert.match(out, /সব মুছবেন/);
    const code = (out.match(/\.rewards confirm (\d{4})/) || [])[1];
    assert.ok(code);
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${code}`);
    assert.match(out, /সব মুছে ফেলা হয়েছে/);
    assert.equal(R.vault.hasSession(uid, 'ryze'), false);
    assert.equal(R.auditLog.readEvents({ user: uid }).length, 0);
    assert.equal(R.scheduler.listJobs({ user: uid }).length, 0);
    assert.equal(R.goals.getGoals(uid).length, 0);
    assert.equal(R.consent.isAllowed(uid, 'pack'), false);
});

// ——— পিন ———
test('OPCMD/20: পিন — commands 323 / live 320 / triggers 392 / typed 439; registry 311; মেনু 350', () => {
    const main = require('../main');
    const d = main.getRouterDiagnostics();
    assert.equal(d.discoveredCommands, 323, `files 323 হওয়া উচিত, পাওয়া গেছে ${d.discoveredCommands}`);
    assert.equal(d.liveFiles, 320, `live files 320 হওয়া উচিত, পাওয়া গেছে ${d.liveFiles}`);
    assert.equal(d.liveTriggers, 392, `canonical live triggers 392 হওয়া উচিত, পাওয়া গেছে ${d.liveTriggers}`);
    assert.equal(d.liveTypedTriggers, 439, `typed live 439 হওয়া উচিত, পাওয়া গেছে ${d.liveTypedTriggers}`);
    assert.ok(main.getLiveTriggerSet().has('rewards'), 'rewards live সেটে থাকতে হবে');
    const { scanCommands } = require('../lib/mayaCommandRegistry');
    const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
    const list = registry.list();
    assert.equal(list.length, 311, `registry 311 অটুট থাকা উচিত (rewards hidden), পাওয়া গেছে ${list.length}`);
    const rw = registry.listAll().find((e) => String(e.name || '') === '.rewards');
    assert.ok(rw, 'rewards registry-তে থাকতে হবে');
    assert.equal(rw.hidden, true, 'rewards hidden হতে হবে');
    assert.equal(rw.resolvable, true, 'rewards resolvable হতে হবে');
    assert.ok(registry.searchRegistry('rewards').some((e) => String(e.name || '') === '.rewards'), 'hidden হলেও সার্চে মেলতে হবে');
    const help = require('../commands/help');
    assert.equal(help.getTotalCommandCount(), 392, 'help count live 392 হতে হবে');
    assert.equal(help.getDynamicRegistryEntries().length, 270, 'ডায়নামিক মেনু-রো 270 অটুট (মোট 350)');
    const staticRows = Object.values(help.MENU_CATEGORIES)
        .reduce((s, c) => s + (Array.isArray(c.commands) ? c.commands.length : 0), 0);
    assert.equal(staticRows, 80, 'স্ট্যাটিক মেনু-রো 80 (stream 7 স্লট-ভাগে 78→80)');
});

// ——— ফিক্স-পাস (পুলিশ-নোট, 2026-12-05) ———
const UID = OWNER_JID.split('@')[0]; // runCmd-এর userId — গেট-JID থেকে আসে

test('OPCMD/21: দৈনিক ক্যাপে Class B (prepared) রিচার্জ গোনা হয় (রনি-নোট ২)', async () => {
    await runCmd([], OWNER_JID, 'allow transfer');
    await runCmd([], OWNER_JID, 'allow recharge');
    const before = rewards._todaySpend(UID);
    R.auditLog.logEvent({ type: 'recharge', operator: 'robi', user: UID, amount: 100, result: 'prepared' });
    assert.equal(rewards._todaySpend(UID), before + 100, 'prepared রিচার্জ দৈনিক খরচে গুনতে হবে');
    // ক্যাপ-প্রমাণ: prepared আরো ১০০০ যোগ করলে দৈনিক ১০০০ পেরিয়ে যায় —
    // তারপর ট্রান্সফার দৈনিক-ক্যাপে বাতিল হবে (লক নয় — ব্যর্থ পেমেন্ট ০)।
    assert.equal(rewards._moneyLockReason(UID), null, 'ব্যর্থ পেমেন্ট ০ — লক নয়, ক্যাপ-বাতিল হবে');
    R.auditLog.logEvent({ type: 'recharge', operator: 'robi', user: UID, amount: 1000, result: 'prepared' });
    const c = [];
    const out = await runCmd(c, OWNER_JID, 'transfer robi 50 01800000000');
    assert.match(out, /দৈনিক সর্বোচ্চ খরচ/, 'prepared গোনা না হলে এই ট্রান্সফার পাস করত — ক্যাপ ফাঁকি হতো');
});

test('OPCMD/22: wipe — অপেক্ষমাণ কনফার্মও বাতিল হয় (রনি-নোট ৪)', async () => {
    await runCmd([], OWNER_JID, 'allow autorenew');
    // একটি অটো-রিনিউ কনফার্ম ঝুলিয়ে রাখা (কনফার্ম না করে — autorenew-এ
    // দৈনিক-ক্যাপ যাচাই নেই, তাই OPCMD/21-এর prepared-খরচ বাধা হয় না)।
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'autorenew mygp 12157 on');
    assert.match(out, /কনফার্ম করুন/);
    const autoCode = (out.match(/\.rewards confirm (\d{4})/) || [])[1];
    assert.ok(autoCode, 'অটো-রিনিউ কনফার্ম কোড কার্ডে থাকতে হবে');
    c = [];
    out = await runCmd(c, OWNER_JID, 'wipe');
    assert.match(out, /সব মুছবেন/);
    const wipeCode = (out.match(/\.rewards confirm (\d{4})/) || [])[1];
    assert.ok(wipeCode);
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${wipeCode}`);
    assert.match(out, /সব মুছে ফেলা হয়েছে/);
    assert.match(out, /অপেক্ষমাণ কনফার্ম: \d+টি বাতিল/, 'wipe-রিপোর্টে বাতিল-কোডের গণনা থাকতে হবে');
    assert.equal([...rewards._pendingConfirms.values()].some((p) => p.userId === UID), false, 'wipe-এর পর এই ইউজারের কোনো অপেক্ষমাণ কনফার্ম থাকা যাবে না');
    // পুরনো অটো-রিনিউ কোড আর চলে না।
    c = [];
    out = await runCmd(c, OWNER_JID, `confirm ${autoCode}`);
    assert.match(out, /ভুল বা মেয়াদোত্তীর্ণ/);
});

test('OPCMD/23: অটো-লক — ৩ বার ব্যর্থ পেমেন্টে টাকার ফিচার বন্ধ (রনি-নোট ১)', async () => {
    await runCmd([], OWNER_JID, 'allow transfer');
    await runCmd([], OWNER_JID, 'allow recharge');
    await runCmd([], OWNER_JID, 'allow pack');
    await runCmd([], OWNER_JID, 'allow redeem');
    await runCmd([], OWNER_JID, 'allow autorenew');
    // ২ বার ব্যর্থ → লক নয়।
    R.auditLog.logEvent({ type: 'pack', operator: 'ryze', user: UID, amount: 297, result: 'failed' });
    R.auditLog.logEvent({ type: 'pack', operator: 'robi', user: UID, amount: 219, result: 'failed' });
    assert.equal(rewards._failedPaymentsToday(UID), 2);
    assert.equal(rewards._moneyLockReason(UID), null);
    // ৩য় ব্যর্থতা buy-পথে (সেশন ছাড়া "লগইন নেই" — payload 89-এ রাইজ আর
    // RE-pending নয়) → একই জবাবে লক-সতর্কবার্তা। ফলব্যাক-তালিকা ব্যবহারের
    // জন্য স্টাব (লাইভ /products-এর id 'go' নয়)।
    rewards._setTestFetch(stubFetch404());
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'buy ryze go');
    rewards._clearTestFetch();
    assert.match(out, /লগইন নেই/);
    assert.match(out, /টাকার ফিচার বন্ধ/, '৩য় ব্যর্থতায় লক-সতর্কবার্তা একই জবাবে থাকতে হবে');
    assert.equal(rewards._failedPaymentsToday(UID), 3);
    assert.ok(rewards._moneyLockReason(UID), '৩ বার ব্যর্থতায় লক হতে হবে');
    // লক অবস্থায় সব টাকার পথ বন্ধ — transfer / recharge / autorenew।
    c = [];
    out = await runCmd(c, OWNER_JID, 'transfer robi 50 01800000000');
    assert.match(out, /টাকার ফিচার বন্ধ/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'recharge robi 100');
    assert.match(out, /টাকার ফিচার বন্ধ/);
    c = [];
    out = await runCmd(c, OWNER_JID, 'autorenew mygp 12157 on');
    assert.match(out, /টাকার ফিচার বন্ধ/);
    // ক্লাইম/লগইন ব্যর্থতা পেমেন্ট-গণনায় আসে না।
    R.auditLog.logEvent({ type: 'claim', operator: 'ryze', user: UID, result: 'failed' });
    R.auditLog.logEvent({ type: 'login', operator: 'ryze', user: UID, result: 'failed' });
    assert.equal(rewards._failedPaymentsToday(UID), 3, 'ক্লাইম/লগইন ব্যর্থতা পেমেন্ট-গণনায় আসে না');
});

// ——— Rewards2 (2026-12-05) — প্রিমিয়াম ড্রয়ার + OTP লগইন + ড্যাশবোর্ড ———
// সার্কেল = Cirkle (সাবেক এয়ারটেল): ভেতরের id `airtel` অটুট (OPCMD/1),
// ডিসপ্লে "সার্কেল", public id `cirkle`। পিন (AINCRAD APEX re-derivation):
// 323/320/392/439, registry 311, মেনু 350 (নতুন canonical ট্রিগার নেই —
// `open`/`dashboard` সাবকমান্ড)।

test('REWARDS2/1: সার্কেল — Cirkle (সাবেক এয়ারটেল), ভেতরের id airtel অটুট', () => {
    const op = R.operators.getOperator('cirkle');
    assert.ok(op, 'cirkle alias রিজলভ হতে হবে');
    assert.equal(op.id, 'airtel');
    assert.equal(op.nameBn, 'সার্কেল');
    assert.equal(R.operators.getOperator('airtel').nameBn, 'সার্কেল');
    assert.equal(R.getAdapter('cirkle').operatorId, 'airtel');
    assert.deepEqual(R.operators.OPERATOR_IDS, ['ryze', 'robi', 'airtel', 'mybl', 'mygp', 'teletalk', 'skitto']);
    assert.deepEqual(R.operators.HUB_ORDER, ['ryze', 'mygp', 'robi', 'mybl', 'teletalk', 'skitto', 'airtel']);
    assert.deepEqual(R.operators.getHubOperators().map((o) => o.id), ['ryze', 'mygp', 'robi', 'mybl', 'teletalk', 'skitto', 'airtel']);
    // Airtel→Robi *25066# community-unverified নোট Cirkle-তেও একইভাবে থাকে।
    assert.equal(R.getAdapter('airtel').transferPlan('01600000000', 100, []).plan.verification, 'community-unverified — অফিসিয়াল যাচাই হয়নি');
});

test('REWARDS2/2: হাব ক্যাপশন — ৭ অপারেটর, সার্কেল, সৎ RE-লাইন, লগইন-অবস্থা', () => {
    const H = R.hubCard;
    const none = H.buildHubCaption({});
    assert.match(none, /অপারেটর — ৭টি/);
    assert.match(none, /সার্কেল/);
    assert.ok(!/এয়ারটেল/.test(none), 'ক্যাপশনে এয়ারটেল নামে অপারেটর নয়');
    assert.match(none, /RE-এর পর চালু হবে/);
    assert.match(none, /এখনো কোনো লগইন নেই/);
    const logged = H.buildHubCaption({ loggedInIds: ['ryze', 'airtel'] });
    assert.match(logged, /লগইন আছে: রাইজ ✅ • সার্কেল ✅/);
    const ended = H.buildHubCaption({ sessionEndedIds: ['robi'] });
    assert.match(ended, /সেশন শেষ হয়েছে — আবার লগইন করো/);
});

test('REWARDS2/3: হাব ড্রয়ার — ৭ রো, ক্রম, সীমা (title ≤২৪, desc ≤৭২)', () => {
    const H = R.hubCard;
    const d = H.buildHubDrawer({ loggedInIds: ['ryze'] });
    assert.equal(d.type, 'single_select');
    assert.equal(d.sections.length, 1);
    assert.equal(d.sections[0].title, 'অপারেটর');
    const rows = d.sections[0].rows;
    assert.equal(rows.length, 7);
    assert.deepEqual(rows.map((r) => r.id), ['.rewards open ryze', '.rewards open mygp', '.rewards open robi', '.rewards open mybl', '.rewards open teletalk', '.rewards open skitto', '.rewards open cirkle']);
    for (const r of rows) {
        assert.ok([...r.title].length <= 24, `row title ≤২৪: ${r.title}`);
        assert.ok([...r.description].length <= 72, `row desc ≤৭২: ${r.description}`);
    }
    assert.match(rows[0].description, /1,178,540 কয়েন/);
    assert.match(rows[6].title, /সার্কেল/);
    assert.match(rows[6].description, /সাবেক এয়ারটেল/);
    const d2 = H.buildHubDrawer({});
    assert.match(d2.sections[0].rows[6].description, /লগইন করো — OTP দিয়ে/);
});

test('REWARDS2/4: নম্বর মাস্ক — পুরো নম্বর কোথাও দেখানো হয় না', () => {
    const H = R.hubCard;
    assert.equal(H.maskNumber('8801869332798'), '018••••••98');
    assert.equal(H.maskNumber('+8801410000000'), '014••••••00');
    assert.equal(H.maskNumber('01410000000'), '014••••••00');
    assert.equal(H.normalizeBdNumber('+880 14-1000-0000'), '01410000000');
    assert.equal(H.isValidBdNumber('01410000000'), true);
    assert.equal(H.isValidBdNumber('8801410000000'), true);
    assert.equal(H.isValidBdNumber('12345'), false);
    assert.equal(H.isValidBdNumber(''), false);
});

test('REWARDS2/5: নম্বর-কার্ড + OTP-কার্ড — exact ডিজাইন §4.1/§4.3, cirkle public id', () => {
    const H = R.hubCard;
    const ryze = H.buildNumberCard(R.operators.getOperator('ryze'));
    assert.match(ryze, /রাইজ — লগইন/);
    assert.match(ryze, /OTP দিয়ে লগইন করো/);
    assert.match(ryze, /\.rewards login ryze 01XXXXXXXXX/);
    const cirkle = H.buildNumberCard(R.operators.getOperator('airtel'));
    assert.match(cirkle, /সার্কেল — লগইন/);
    assert.match(cirkle, /\.rewards login cirkle 01XXXXXXXXX/);
    const otp = H.buildOtpCard(R.operators.getOperator('ryze'), '014••••••00');
    assert.match(otp, /OTP দাও/);
    assert.match(otp, /014••••••00/);
    assert.match(otp, /\.rewards otp 123456/);
    assert.match(otp, /reply দিয়ে শুধু কোডটা/);
    assert.match(otp, /OTP যাচাই RE-র পর চালু হবে/);
});

test('REWARDS2/6: open/dashboard ফ্লো — নম্বর-কার্ড / স্কিটো RE-নোট / ড্যাশবোর্ড', async () => {
    // সেশন ছাড়া open → নম্বর-কার্ড।
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'open ryze');
    assert.match(out, /নম্বর দাও/);
    assert.match(out, /\.rewards login ryze/);
    // স্কিটো: নম্বর চাওয়া হয় না — RE-নোট।
    c = [];
    out = await runCmd(c, OWNER_JID, 'open skitto');
    assert.match(out, /গবেষণা হয়নি/);
    assert.ok(!/নম্বর দাও/.test(out), 'স্কিটোতে নম্বর-কার্ড আসা যাবে না');
    // সার্কেল (alias cirkle): নম্বর-কার্ডে সার্কেল নাম।
    c = [];
    out = await runCmd(c, OWNER_JID, 'open cirkle');
    assert.match(out, /সার্কেল — লগইন/);
    assert.match(out, /\.rewards login cirkle/);
    // অজানা অপারেটর।
    c = [];
    out = await runCmd(c, OWNER_JID, 'open nosuch');
    assert.match(out, /অজানা অপারেটর/);
    // সেশন থাকলে open → ড্যাশবোর্ড (মক বাটন-ইঞ্জিনে body + বাটন ধরা হয়)।
    R.vault.storeSession(UID, 'ryze', { token: 'tok-test-1', number: '01410000000' });
    c = [];
    rewards._setTestButtonEngine(fakeButtonEngineFor(c));
    out = await runCmd(c, OWNER_JID, 'open ryze');
    rewards._clearTestButtonEngine();
    assert.match(out, /রাইজ — ড্যাশবোর্ড/);
    assert.match(out, /কয়েন: 1,178,540 🪙 \(রেফারেন্স/);
    assert.match(out, /মূল ব্যালেন্স: ⏳/);
    assert.match(out, /কল লিস্ট — আজ/);
    const btns = c.__buttons || [];
    assert.equal(btns.length, 4, 'কুইক-রিপ্লাই ৩টি + ড্রয়ার ১টি');
    assert.ok(btns.some((b) => b.text === '🎁 ক্লাইম করো'), 'ক্লাইম বাকি থাকলে ক্লাইম-বাটন থাকতে হবে');
    assert.ok(btns.some((b) => b.type === 'single_select' && b.text === '❖ আরও কাজ'), 'আরও-কাজ ড্রয়ার থাকতে হবে');
    // dashboard সাবকমান্ডও একই ড্যাশবোর্ড দেয়।
    c = [];
    rewards._setTestButtonEngine(fakeButtonEngineFor(c));
    out = await runCmd(c, OWNER_JID, 'dashboard ryze');
    rewards._clearTestButtonEngine();
    assert.match(out, /রাইজ — ড্যাশবোর্ড/);
    // revoke-এর পর dashboard → আবার নম্বর-কার্ড।
    R.vault.revoke(UID, 'ryze');
    c = [];
    out = await runCmd(c, OWNER_JID, 'dashboard ryze');
    assert.match(out, /নম্বর দাও/);
});

test('REWARDS2/7: ড্যাশবোর্ড — সেকশন + সৎ অবস্থা, ভুয়া live সংখ্যা নয়', () => {
    const D = R.dashboard;
    const ryze = R.operators.getOperator('ryze');
    const text = D.buildDashboardText({ op: ryze, maskedNumber: '014••••••00', updatedAtDhaka: '21:30', todayClaimed: false, mayaPreparedRecharges: [] });
    assert.match(text, /রাইজ — ড্যাশবোর্ড/);
    assert.match(text, /কয়েন: 1,178,540 🪙 \(রেফারেন্স/);
    assert.match(text, /মূল ব্যালেন্স: ⏳/);
    assert.match(text, /কল লিস্ট — আজ/);
    assert.match(text, /RE-এর পর এখানে দেখাবে/);
    assert.match(text, /VIBE — ৩০ GB \+ ১০০ মিনিট \(তোমার প্যাক — রেফারেন্স/);
    const skitto = D.buildDashboardText({ op: R.operators.getOperator('skitto'), maskedNumber: '•••', updatedAtDhaka: '21:30', todayClaimed: false, mayaPreparedRecharges: [] });
    assert.match(skitto, /গবেষণা হয়নি/);
    const cirkle = D.buildDashboardText({ op: R.operators.getOperator('airtel'), maskedNumber: '•••', updatedAtDhaka: '21:30', todayClaimed: false, mayaPreparedRecharges: [] });
    assert.match(cirkle, /সার্কেল = সাবেক এয়ারটেল/);
    // কুইক-অ্যাকশন: ক্লাইম বাকি থাকলে ৩টি, ক্লাইম হয়ে গেলে ২টি।
    assert.equal(D.buildDashboardQuickReplies(ryze, { todayClaimed: false }).length, 3);
    assert.equal(D.buildDashboardQuickReplies(ryze, { todayClaimed: true }).length, 2);
    assert.equal(D.buildDashboardQuickReplies(R.operators.getOperator('skitto'), { todayClaimed: false }).length, 2, 'স্কিটোতে ক্লাইম-বাটন নয় (গবেষণা হয়নি)');
    const drawer = D.buildDashboardDrawer(ryze);
    assert.equal(drawer.type, 'single_select');
    assert.equal(drawer.sections[0].rows.length, 5);
});

test('REWARDS2/8: লগইন → OTP কার্ড + ফর্ম-১ — RE-pending-এ এন্ট্রি থাকে, কোড ফাইলে যায় না', async () => {
    R.pendingOtp._clearPendingForTests();
    let c = [];
    let out = await runCmd(c, OWNER_JID, 'login mygp 01700000000');
    assert.match(out, /OTP দাও/);
    assert.match(out, /017••••••00/);
    assert.ok(!out.includes('01700000000'), 'পুরো নম্বর কার্ডে থাকা যাবে না');
    assert.equal(R.pendingOtp.pendingCount(), 1, 'OTP-কার্ড পাঠালে pending এন্ট্রি থাকতে হবে');
    c = [];
    out = await runCmd(c, OWNER_JID, 'otp 123456');
    assert.match(out, /যাচাই হয়নি/);
    assert.equal(R.pendingOtp.pendingCount(), 1, 'RE-pending ব্যর্থতায় এন্ট্রি থাকতে হবে (ভুল-OTP গণনা নয়)');
    for (const f of [R.vault.vaultPath(), R.auditLog.auditPath(), R.scheduler.jobsPath()]) {
        if (!fs.existsSync(f)) continue;
        assert.ok(!fs.readFileSync(f, 'utf8').includes('123456'), `OTP কোড ফাইলে থাকা যাবে না: ${f}`);
    }
    R.pendingOtp._clearPendingForTests();
});

test('REWARDS2/9: OTP ফর্ম-২ — OTP-কার্ডে reply দিয়ে কোড (handleOtpReply)', async () => {
    R.pendingOtp._clearPendingForTests();
    const c = [];
    await runCmd(c, OWNER_JID, 'login robi 01800000000');
    const peek = R.pendingOtp.peekPendingOtp({ chatJid: '123@s.whatsapp.net', senderJid: OWNER_JID });
    assert.ok(peek && peek.entry, 'pending এন্ট্রি থাকতে হবে');
    assert.equal(peek.entry.operatorId, 'robi');
    const c2 = [];
    const sock = fakeSock(c2);
    const ok = await rewards.handleOtpReply(sock, '123@s.whatsapp.net', fakeMsg(OWNER_JID), { entry: peek.entry, code: '654321' });
    assert.equal(ok, true);
    const out = c2[c2.length - 1] || '';
    assert.match(out, /যাচাই হয়নি/);
    assert.equal(R.pendingOtp.pendingCount(), 1, 'RE-pending-এ এন্ট্রি থাকতে হবে');
    assert.ok(!c2.join('\n').includes('654321'), 'OTP কোড রিপ্লাই-টেক্সটে ফেরত আসা যাবে না');
    R.pendingOtp._clearPendingForTests();
});

test('REWARDS2/10: pendingOtp — parse/match/expiry/৩-বার লক/redact', () => {
    const P = R.pendingOtp;
    P._clearPendingForTests();
    assert.equal(P.parseOtpCode('123456'), '123456');
    assert.equal(P.parseOtpCode('১২৩৪৫৬'), '123456');
    assert.equal(P.parseOtpCode('123'), null);
    assert.equal(P.parseOtpCode('123456789'), null);
    assert.equal(P.parseOtpCode('12a456'), null);
    assert.equal(P.parseOtpCode('.rewards otp 123456'), null);
    const chat = '123@s.whatsapp.net';
    const entry = P.registerPendingOtp({ chatJid: chat, senderJid: OWNER_JID, operatorId: 'ryze', maskedNumber: '014••••••00', stanzaId: 'card-1' });
    // ভুল stanzaId-র reply মেলে না।
    assert.equal(P.peekPendingOtp({ chatJid: chat, senderJid: OWNER_JID, quotedStanzaId: 'other-card' }), null);
    // সঠিক stanzaId মেলে।
    assert.ok(P.peekPendingOtp({ chatJid: chat, senderJid: OWNER_JID, quotedStanzaId: 'card-1' }).entry === entry);
    // quote ছাড়া bare কোডও মেলে (একই চ্যাটে একটাই pending)।
    assert.ok(P.peekPendingOtp({ chatJid: chat, senderJid: OWNER_JID }).entry === entry);
    // ভুল-OTP গণনা: ২ বার নয়, ৩য় বারে লক + এন্ট্রি মুছে যায়।
    assert.equal(P.noteWrongAttempt(entry), false);
    assert.equal(P.noteWrongAttempt(entry), false);
    assert.equal(P.noteWrongAttempt(entry), true);
    assert.equal(P.pendingCount(), 0);
    // মেয়াদ: ৬ মিনিট আগের এন্ট্রি expired।
    P.registerPendingOtp({ chatJid: chat, senderJid: OWNER_JID, operatorId: 'robi', maskedNumber: '•••', stanzaId: 'card-2', now: Date.now() - 6 * 60 * 1000 });
    const peeked = P.peekPendingOtp({ chatJid: chat, senderJid: OWNER_JID });
    assert.ok(peeked && peeked.expired, 'মেয়াদোত্তীর্ণ এন্ট্রি expired হতে হবে');
    assert.equal(P.pendingCount(), 0);
    // redact: OTP-কার্ডের reply-মেসেজের টেক্সট লগে যাবে না।
    P.registerPendingOtp({ chatJid: chat, senderJid: OWNER_JID, operatorId: 'ryze', maskedNumber: '•••', stanzaId: 'card-9' });
    const qmsg = { message: { extendedTextMessage: { contextInfo: { stanzaId: 'card-9' } } } };
    assert.equal(P.shouldRedactMessage(qmsg), true);
    assert.equal(P.shouldRedactMessage({ message: { extendedTextMessage: { contextInfo: { stanzaId: 'nope' } } } }), false);
    P._clearPendingForTests();
});

test('REWARDS2/11: পিন — 323/320/392/439; registry 311; মেনু 350 (AINCRAD APEX re-derivation + stream 7 slot-split)', () => {
    const main = require('../main');
    const d = main.getRouterDiagnostics();
    assert.equal(d.discoveredCommands, 323, `files 323 হওয়া উচিত, পাওয়া গেছে ${d.discoveredCommands}`);
    assert.equal(d.liveFiles, 320, `live files 320 হওয়া উচিত, পাওয়া গেছে ${d.liveFiles}`);
    assert.equal(d.liveTriggers, 392, `canonical live triggers 392 হওয়া উচিত, পাওয়া গেছে ${d.liveTriggers}`);
    assert.equal(d.liveTypedTriggers, 439, `typed live 439 হওয়া উচিত, পাওয়া গেছে ${d.liveTypedTriggers}`);
    assert.ok(main.getLiveTriggerSet().has('rewards'), 'rewards live সেটে থাকতে হবে');
    const { scanCommands } = require('../lib/mayaCommandRegistry');
    const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
    assert.equal(registry.list().length, 311, 'registry 311 অটুট থাকা উচিত (rewards hidden)');
    const help = require('../commands/help');
    assert.equal(help.getTotalCommandCount(), 392, 'help count live 392 হতে হবে');
    assert.equal(help.getDynamicRegistryEntries().length, 270, 'ডায়নামিক মেনু-রো 270 অটুট (মোট 350)');
    const staticRows = Object.values(help.MENU_CATEGORIES)
        .reduce((s, c) => s + (Array.isArray(c.commands) ? c.commands.length : 0), 0);
    assert.equal(staticRows, 80, 'স্ট্যাটিক মেনু-রো 80 (stream 7 স্লট-ভাগে 78→80)');
});

test('REWARDS2/12: [CMD] লগে .rewards আর্গুমেন্ট ঢাকা (OTP/নম্বর লিক নয়)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(src.includes(`'.rewards'].includes(base)`), 'main.js-এ .rewards hidden-তালিকায় থাকতে হবে');
    assert.ok(src.includes('rewardsPendingOtpMod'), 'OTP reply-form ওয়্যারিং থাকতে হবে');
    assert.ok(src.includes('handleOtpReply'), 'handleOtpReply কল থাকতে হবে');
});

// ——— VAULTFIX (payload 93): Supabase ব্যাকএন্ডে কমান্ড-স্তরের সিঙ্ক-ভল্ট বাগ ———
// লাইভ বাগ (2026-12-07 07:08): bare `.rewards` → "Supabase ভল্ট সিঙ্ক-পড়া
// যায় না" — হাব/open/dashboard/status/revoke পাথ সিঙ্ক getSession/
// hasSession/revoke(All) ডাকত; Railway-এ REWARDS_VAULT_BACKEND=supabase
// বলে loadVaultFile() ছুঁড়ত। ফিক্স: সব কল-সাইট async API-তে
// (getSessionAsync/hasSessionAsync/revokeAsync/revokeAllAsync) — ফাইল
// ব্যাকএন্ডের সিঙ্ক পাথ অক্ষত (async API ফাইল হলে সিঙ্ক-ইমপ্লিতেই যায়)।
// CI কেন ধরেনি: সুইটে ফাইল-ব্যাকএন্ড + mock async API মাত্র; হাব×Supabase
// পাথের কোনো টেস্ট ছিল না — এই দুটি টেস্ট সেই গ্যাপ বন্ধ করে।

function supabaseStubFetch(table) {
    // RYZE/19-এর Map-ব্যাকড স্টাবের স্বতন্ত্র কপি — supabaseVault-এর
    // fetch-কন্ট্রাক্ট: (url, { method, body }) → { status, text() }।
    // ভুয়া env-কী মাত্র ('test-only-fake-key') — আসল কী কোথাও লেখা হয় না।
    return async (url, opts = {}) => {
        const method = String(opts.method || 'GET').toUpperCase();
        const u = new URL(String(url));
        const eq = (col) => {
            const v = u.searchParams.get(col);
            return v ? decodeURIComponent(String(v).replace(/^eq\./, '')) : '';
        };
        const user = eq('user_id');
        const op = eq('operator');
        const json = (status, val) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(val) });
        if (method === 'POST') {
            const rows = JSON.parse(String(opts.body || '[]'));
            for (const row of rows) table.set(`${row.user_id}::${row.operator}`, row.sealed);
            return json(201, []);
        }
        if (method === 'GET') {
            if (u.searchParams.get('select') === 'operator') {
                const ops = [...table.keys()].filter((k) => k.startsWith(`${user}::`)).map((k) => ({ operator: k.split('::')[1] }));
                return json(200, ops);
            }
            const sealed = table.get(`${user}::${op}`);
            return json(200, sealed ? [{ sealed }] : []);
        }
        if (method === 'DELETE') {
            table.delete(`${user}::${op}`);
            return json(204, null);
        }
        return json(404, {});
    };
}

function useSupabaseStubVault(table) {
    process.env.SUPABASE_URL = 'https://fake-test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-fake-key';
    R.vault.setBackendForTests('supabase');
    R.vault.setSupabaseFetchForTests(supabaseStubFetch(table));
}
function restoreFileVault() {
    R.vault.setBackendForTests('file');
    R.vault.setSupabaseFetchForTests(null);
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
}

test('VAULTFIX/1: Supabase ব্যাকএন্ডে bare `.rewards` হাব + open/dashboard/status — সিঙ্ক-এরর নয়, কার্ড রেন্ডার হয়', async () => {
    const table = new Map();
    useSupabaseStubVault(table);
    try {
        // গার্ড অক্ষত: সিঙ্ক API Supabase-এ জানা এরর ছোঁড়ে (RYZE/19-এর
        // গার্ড) — কমান্ড-পাথ যেন এই এররে না পড়ে, সেটাই এই টেস্টের বিষয়।
        assert.throws(() => R.vault.getSession('8801869332798', 'ryze'), /async API/);
        assert.throws(() => R.vault.hasSession('8801869332798', 'ryze'), /async API/);
        // bare `.rewards` — লাইভ বাগের ঠিক পুনরুৎপাদন (2026-12-07 07:08)।
        const c1 = [];
        rewards._setTestButtonEngine(fakeButtonEngineFor(c1));
        const hub = await runCmd(c1, OWNER_JID, '');
        rewards._clearTestButtonEngine();
        assert.match(hub, /মায়া রিওয়ার্ডস — টেলিকম হাব/);
        assert.ok(!/সিঙ্ক-পড়া যায় না/.test(hub), 'হাবে সিঙ্ক-ভল্ট এরর থাকা যাবে না');
        const c2 = [];
        const open = await runCmd(c2, OWNER_JID, 'open ryze');
        assert.match(open, /রাইজ — লগইন/);
        assert.ok(!/সিঙ্ক-পড়া যায় না/.test(open), 'open-এ সিঙ্ক-ভল্ট এরর থাকা যাবে না');
        const c3 = [];
        const dash = await runCmd(c3, OWNER_JID, 'dashboard ryze');
        assert.match(dash, /রাইজ — লগইন/);
        assert.ok(!/সিঙ্ক-পড়া যায় না/.test(dash), 'dashboard-এ সিঙ্ক-ভল্ট এরর থাকা যাবে না');
        const c4 = [];
        const status = await runCmd(c4, OWNER_JID, 'status ryze');
        assert.match(status, /লগইন নেই/);
        assert.ok(!/সিঙ্ক-পড়া যায় না/.test(status), 'status-এ সিঙ্ক-ভল্ট এরর থাকা যাবে না');
    } finally {
        restoreFileVault();
    }
});

test('VAULTFIX/2: Supabase ব্যাকএন্ডে revoke পাথ — সেশন সিড → `.rewards revoke ryze` সফল, সেশন মুছে যায়; revoke all-ও চলে', async () => {
    const table = new Map();
    useSupabaseStubVault(table);
    try {
        await R.vault.storeSessionAsync('8801869332798', 'ryze', { token: 'tok-vf-2', number: '8801410000000' });
        assert.equal(await R.vault.hasSessionAsync('8801869332798', 'ryze'), true);
        const c1 = [];
        const out = await runCmd(c1, OWNER_JID, 'revoke ryze');
        assert.match(out, /সেশন revoke হয়েছে/);
        assert.ok(!/সিঙ্ক-পড়া যায় না|সিঙ্ক-লেখা যায় না/.test(out), 'revoke-এ সিঙ্ক-ভল্ট এরর থাকা যাবে না');
        assert.equal(await R.vault.getSessionAsync('8801869332798', 'ryze'), null);
        const c2 = [];
        const all = await runCmd(c2, OWNER_JID, 'revoke all');
        assert.match(all, /সব সেশন revoke হয়েছে \(0 টোকেন/);
        assert.ok(!/সিঙ্ক-পড়া যায় না|সিঙ্ক-লেখা যায় না/.test(all));
    } finally {
        restoreFileVault();
    }
});
