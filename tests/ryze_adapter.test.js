'use strict';
/**
 * PRIME MONIR • Maya — RYZE অ্যাডাপ্টার (payload 89) — টার্গেটেড টেস্ট।
 *
 * সব লাইভ কল স্টাব fetch-এ — এই ফাইলে কোনো আসল নেটওয়ার্ক/OTP/টোকেন
 * নেই। আসল কী/টোকেন/OTP কখনো লেখা হয় না (সব মান 'fake-'/'tok-'
 * ফিক্সচার)। ভল্ট-কী র‍্যান্ডম টেস্ট-কী; সব rewards-স্টোর tmp-ডিরে।
 * হাইজিন (opcmd প্যাটার্ন): ডেটা-ফিক্সচারে ভুয়া নম্বর
 * ('8801900000000' lib-স্তরের uid, '01410000000' Ryze নম্বর)।
 * ব্যতিক্রম — OWNER_JID: Tier-0 গেট ফ্রোজেন রুট-নম্বরেই চলে, তাই
 * owner-কমান্ড টেস্টে আসল রুট-JID লাগে (স্যুটের সব owner-গেটেড
 * টেস্টেই একই প্যাটার্ন)।
 */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ryze-adapter-'));
const KEY_HEX = crypto.randomBytes(32).toString('hex');
const UID = '8801900000000';
const RYZE_NUMBER = '01410000000';
const OWNER_JID = '8801869332798@s.whatsapp.net';

const R = require('../lib/rewards/index');
const rewards = require('../commands/rewards');
const { _clearProductsCacheForTests } = require('../lib/rewards/adapters/ryze');

function setDirs() {
    R.vault.setDataDirForTests(TMP);
    R.vault.setKeyForTests(KEY_HEX);
    R.vault.setBackendForTests('file');
    R.auditLog.setDataDirForTests(TMP);
    R.scheduler.setDataDirForTests(TMP);
    R.consent.setDataDirForTests(TMP);
    R.goals.setDataDirForTests(TMP);
}
setDirs();

beforeEach(() => {
    setDirs();
    R.ryzeApi._clearStateForTests();
    _clearProductsCacheForTests();
    R.pendingOtp._clearPendingForTests();
    rewards._clearTestFetch();
    R.vault.setSupabaseFetchForTests(null);
});
afterEach(() => {
    rewards._clearTestFetch();
    rewards._clearTestButtonEngine();
    R.vault.setSupabaseFetchForTests(null);
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

// ——— স্টাব fetch ———
function stubResponse(status, json, retryAfter) {
    return {
        status,
        headers: { get: (n) => (String(n).toLowerCase() === 'retry-after' && retryAfter != null ? String(retryAfter) : null) },
        text: async () => JSON.stringify(json)
    };
}

function createStubFetch(handler) {
    const calls = [];
    const fetchFn = async (url, opts = {}) => {
        const method = String(opts.method || 'GET').toUpperCase();
        let body = null;
        try { body = opts.body ? JSON.parse(opts.body) : null; } catch { body = null; }
        calls.push({ method, url: String(url), headers: { ...(opts.headers || {}) }, body });
        return handler(method, String(url), body, calls);
    };
    fetchFn.calls = calls;
    return fetchFn;
}

function adapterWithStub(fetchFn, extraCtx = {}) {
    return R.getAdapter('ryze', {
        userId: UID,
        fetchFn,
        sleepFn: async () => {},
        pacerMs: 0,
        ...extraCtx
    });
}

async function seedSession(adapter, session = {}) {
    await R.vault.storeSessionAsync(UID, 'ryze', {
        token: session.token || 'tok-access-1',
        refreshToken: session.refreshToken || 'tok-refresh-1',
        deviceId: session.deviceId || 'dev-1',
        number: session.number || '8801410000000',
        expiresAt: session.expiresAt || null
    });
    return R.vault.getSessionAsync(UID, 'ryze');
}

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

// মক বাটন-ইঞ্জিন (opcmd প্যাটার্ন): সাকসেস-কার্ডের body ধরে, fake id দেয় —
// নইলে আসল buttonEngine ইন্টারঅ্যাক্টিভ কার্ড বানিয়ে fake sock-এ পাঠায়।
function fakeButtonEngineFor(captured) {
    return {
        sendInteractiveCard: async (sock, chatId, options) => {
            captured.push(options.body || '');
            captured.__buttons = options.buttons || [];
            return { key: { id: 'card-' + captured.length } };
        }
    };
}

// ——— RYZE/1: নম্বর ———
test('RYZE/1: নম্বর নরমালাইজ — 880-ফরম্যাট (RE §4.1)', () => {
    const A = R.ryzeApi;
    assert.equal(A.normalizeRyzeNumber('01410000000'), '8801410000000');
    assert.equal(A.normalizeRyzeNumber('8801410000000'), '8801410000000');
    assert.equal(A.normalizeRyzeNumber('1410000000'), '8801410000000');
    assert.equal(A.normalizeRyzeNumber('008801410000000'), '8801410000000');
    assert.equal(A.normalizeRyzeNumber('01 41-000 0000'), '8801410000000');
    assert.equal(A.normalizeRyzeNumber('abc'), '');
    assert.equal(A.isValidRyzeNumber('01410000000'), true);
    assert.equal(A.isValidRyzeNumber('8801410000000'), true);
    assert.equal(A.isValidRyzeNumber('01700000000'), true);
    assert.equal(A.isValidRyzeNumber('0150000000'), false);
    assert.equal(A.isValidRyzeNumber('x'), false);
    assert.equal(A.maskMsisdn('8801410000000'), '8801••••••0000');
    assert.ok(!A.maskMsisdn('8801410000000').includes('410000'), 'মাস্কে মাঝের ডিজিট থাকা যাবে না');
});

// ——— RYZE/2–6: OTP ———
test('RYZE/2: requestOtp → otp-login — টোকেন আসে, otp_token one-shot', async () => {
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/auth/send-otp')) return stubResponse(200, { data: { otp_token: 'otp-tok-1' } });
        if (url.includes('/auth/otp-login')) return stubResponse(200, { data: { access_token: 'acc-1', refresh_token: 'ref-1', expires_at: 9999999999999 } });
        return stubResponse(404, { message: 'no route' });
    });
    const a = adapterWithStub(fetchFn);
    const req = await a.requestOtp(RYZE_NUMBER);
    assert.equal(req.ok, true);
    assert.equal(req.number, '8801410000000');
    assert.ok(!req.masked.includes('4100000'), 'মাস্কড নম্বরে পুরো নম্বর থাকা যাবে না');
    const sendCall = fetchFn.calls.find((c) => c.url.includes('/auth/send-otp'));
    assert.equal(sendCall.headers['User-Agent'], 'Ryze-release/android/2.18.0');
    assert.equal(sendCall.headers['X-Version-Code'], '218000');
    assert.ok(sendCall.headers['X-Device-Id'], 'X-Device-Id থাকতে হবে');
    assert.ok(!('Cookie' in sendCall.headers) && !('cookie' in sendCall.headers), 'কুকি হেডার থাকা যাবে না');
    assert.equal(sendCall.body.countryCode, '88');
    const out = await a.verifyOtp(RYZE_NUMBER, '123456');
    assert.equal(out.token, 'acc-1');
    assert.equal(out.refreshToken, 'ref-1');
    assert.equal(out.number, '8801410000000');
    assert.ok(out.deviceId, 'deviceId ফিরতে হবে');
    // one-shot: একই otp_token দ্বিতীয়বার চলে না।
    await assert.rejects(a.verifyOtp(RYZE_NUMBER, '123456'), (e) => e.code === 'OTP_FAILED');
});

test('RYZE/3: OTP রেট-লিমিট — ৪৫s কুলডাউন + ১৫ মিনিটে ৮ বার (RE §4.2)', async () => {
    const fetchFn = createStubFetch(() => stubResponse(200, { data: { otp_token: 'otp-tok-x' } }));
    const a = adapterWithStub(fetchFn);
    await a.requestOtp(RYZE_NUMBER);
    await assert.rejects(a.requestOtp(RYZE_NUMBER), (e) => e.code === 'OTP_RATE_LIMIT' && /৪৫ সেকেন্ড/.test(e.message));
    // হেল্পার-স্তরে ৮/১৫মিনিট: ভুয়া সময়ে ৮ বার নোট করলে ৯ম বার ব্লক।
    const key = 'u1::8801410000000';
    const base = 1000000000000;
    for (let i = 0; i < 8; i++) {
        R.ryzeApi.noteOtpAttempt(key, base + i * 1000);
    }
    const verdict = R.ryzeApi.checkOtpRateLimit(key, base + 8 * 1000 + 46000);
    assert.equal(verdict.ok, false, '১৫ মিনিটে ৮ বারের পর ব্লক হতে হবে');
    // rollback: সার্ভার-ব্যর্থতায় চেষ্টা ফেরত।
    R.ryzeApi.rollbackOtpAttempt(key);
    const after = R.ryzeApi.checkOtpRateLimit(key, base + 8 * 1000 + 46000);
    assert.equal(after.ok, true, 'rollback-এর পর আবার চাওয়া যাবে');
});

test('RYZE/4: verifyOtp — ভুল OTP (400) → OTP_FAILED; OTP ছাড়া → OTP_FAILED', async () => {
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/auth/send-otp')) return stubResponse(200, { data: { otp_token: 'otp-tok-2' } });
        if (url.includes('/auth/otp-login')) return stubResponse(400, { message: 'invalid otp' });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    await a.requestOtp(RYZE_NUMBER);
    await assert.rejects(a.verifyOtp(RYZE_NUMBER, '000000'), (e) => e.code === 'OTP_FAILED');
    // request ছাড়া verify → OTP_FAILED (otp_token নেই)।
    const b = adapterWithStub(fetchFn);
    await assert.rejects(b.verifyOtp(RYZE_NUMBER, '123456'), (e) => e.code === 'OTP_FAILED');
    // ভুল আকারের কোড → OTP_FAILED (নেটওয়ার্কে যায় না)।
    const before = fetchFn.calls.length;
    await assert.rejects(a.verifyOtp(RYZE_NUMBER, '12'), (e) => e.code === 'OTP_FAILED');
    assert.equal(fetchFn.calls.length, before, 'ভুল আকারের কোডে নেটওয়ার্ক কল হওয়া যাবে না');
});

test('RYZE/5: requestOtp সার্ভার-ব্যর্থতায় চেষ্টা ফেরত (rollback) + হেডার পিন', async () => {
    let n = 0;
    const fetchFn = createStubFetch(() => { n += 1; return stubResponse(500, { message: 'boom' }); });
    const a = adapterWithStub(fetchFn);
    await assert.rejects(a.requestOtp(RYZE_NUMBER), (e) => e.code === 'SERVER_ERROR');
    // ৫০০-তে ২ বার রিট্রাই = মোট ৩ কল; rollback-এর জন্য সাথে সাথে আবার
    // চাওয়া গেলে কুলডাউন ব্লক হবে না (সার্ভার-ব্যর্থতা চেষ্টা গোনে না)।
    assert.equal(n, 3, '৫০০-তে সর্বোচ্চ ২ রিট্রাই (মোট ৩ কল)');
    const fetchFn2 = createStubFetch(() => stubResponse(200, { data: { otp_token: 'otp-tok-3' } }));
    const a2 = adapterWithStub(fetchFn2);
    const ok = await a2.requestOtp(RYZE_NUMBER);
    assert.equal(ok.ok, true, 'rollback-এর পর নতুন OTP চাওয়া যাবে');
});

// ——— RYZE/6–7: রিফ্রেশ ———
test('RYZE/6: 401 → একবার রিফ্রেশ → আবার কল; রিফ্রেশ-টোকেন ভল্টে আপডেট', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    let meCalls = 0;
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/me')) {
            meCalls += 1;
            if (meCalls === 1) return stubResponse(401, { code: 'AUTH_1002', message: 'token expired' });
            return stubResponse(200, { data: { balance_info: { remaining_balance: { mobile_balance: 12.5, data_balance: 2048, voice_balance: 30, sms_balance: 5, expiry_date: '2026-12-09' } } } });
        }
        if (url.includes('/auth/token/refresh')) return stubResponse(200, { data: { access_token: 'acc-2', refresh_token: 'ref-2', expires_at: 9999999999999 } });
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 1178540, slab: 'Silver' } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    const b = await a.getBalance();
    assert.equal(b.mobileTaka, 12.5);
    assert.equal(b.dataMb, 2048);
    assert.equal(b.coins, 1178540);
    assert.equal(b.slab, 'Silver');
    assert.equal(meCalls, 2, '/me দুবার (401 → রিফ্রেশ → আবার)');
    const saved = await R.vault.getSessionAsync(UID, 'ryze');
    assert.equal(saved.token, 'acc-2', 'ভল্টে নতুন অ্যাক্সেস টোকেন থাকতে হবে');
    assert.equal(saved.refreshToken, 'ref-2', 'ভল্টে নতুন রিফ্রেশ টোকেন থাকতে হবে');
    const refreshCall = fetchFn.calls.find((c) => c.url.includes('/auth/token/refresh'));
    assert.equal(refreshCall.body.refresh_token, 'tok-refresh-1');
    assert.equal(refreshCall.body.refreshToken, 'tok-refresh-1', 'দুটো ফিল্ড-নামেই রিফ্রেশ টোকেন (RE §4.3)');
    assert.equal(refreshCall.body.isLogoutFromAll, false);
});

test('RYZE/7: রিফ্রেশ ব্যর্থ → SESSION_EXPIRED; রিফ্রেশ টোকেন না থাকলে SESSION_EXPIRED', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/me')) return stubResponse(401, { code: 'AUTH_1003' });
        if (url.includes('/auth/token/refresh')) return stubResponse(401, { code: 'AUTH_1002' });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    await assert.rejects(a.getBalance(), (e) => e.code === 'SESSION_EXPIRED');
    // রিফ্রেশ টোকেন ছাড়া সেশন → refreshSession সরাসরি SESSION_EXPIRED।
    await R.vault.storeSessionAsync(UID, 'ryze', { token: 'tok-only', number: '8801410000000' });
    const b = adapterWithStub(fetchFn);
    await assert.rejects(b.refreshSession(), (e) => e.code === 'SESSION_EXPIRED');
});

// ——— RYZE/8–10: ক্লাইম ———
function claimStubFetch() {
    let loyaltyCalls = 0;
    return createStubFetch((method, url) => {
        if (url.includes('/loyalty/profile')) {
            loyaltyCalls += 1;
            return stubResponse(200, { data: { available_point: loyaltyCalls === 1 ? 1000000 : 1165000 } });
        }
        if (url.includes('/campaigns/daily-checkin-gamification')) {
            return stubResponse(200, { data: { daily_checkin_gamification_data: { current_checkin_count: 4, target_checkin_count: 7, game_rules: [{ ruleName: 'Slot150K' }] } } });
        }
        if (url.includes('/tps/partner-tokens/onmobile-gamification')) return stubResponse(200, { data: { partner_token: 'partner-xyz' } });
        if (url.includes('/reward/get/daily/streak/reward')) return stubResponse(200, { data: { coins: 50000 } });
        if (url.includes('/reward/get/rule/reward')) {
            if (url.includes('Slot150K')) return stubResponse(200, { data: { noOfSpinsLeft: 1, rewardType: 'coins', coins: 100000 } });
            if (url.includes('Jackpot15K')) return stubResponse(200, { data: { noOfSpinsLeft: 0 } });
            return stubResponse(200, { data: { noOfSpinsLeft: 0 } });
        }
        if (url.includes('/usertransaction/activity/rewardwon')) return stubResponse(200, { data: { coins: 100000 } });
        if (url.includes('/usertransaction/activity/')) return stubResponse(200, { data: {} });
        if (url.includes('/campaigns/targeted-campaigns/modality/refer-and-earn')) {
            return stubResponse(200, { data: { campaigns: [{ campaign_code: 'C1', reward_code: 'R1', product_code: 'P1', slab_id: 'S1', claimable: true }] } });
        }
        if (url.includes('/campaigns/targeted-campaigns/reward/claim')) return stubResponse(200, { data: { coins: 15000 } });
        return stubResponse(404, { message: 'no route: ' + url });
    });
}

test('RYZE/8: claimDaily — পুরো ক্রম, gained = চূড়ান্ত − শুরু (165,000)', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = claimStubFetch();
    const a = adapterWithStub(fetchFn);
    const out = await a.claimDaily();
    assert.equal(out.amount, 165000, 'পাওয়া কয়েন = 1,165,000 − 1,000,000');
    assert.equal(out.unit, 'কয়েন');
    assert.equal(out.streakDay, 4);
    assert.equal(out.balance, 1165000);
    assert.ok(out.steps.some((s) => s.step === 'checkin' && s.ok));
    assert.ok(out.steps.some((s) => s.step === 'streak' && s.ok && s.coins === 50000));
    assert.ok(out.steps.some((s) => s.step === 'spin:Slot150K' && s.ok && s.coins === 100000));
    assert.ok(out.steps.some((s) => s.step === 'spin:Jackpot15K' && s.ok && s.coins === 0));
    assert.ok(out.steps.some((s) => s.step === 'targeted-campaign' && s.ok && s.coins === 15000));
    // ক্রম: checkin → partner-token → streak → spin → campaign → final balance।
    const paths = fetchFn.calls.map((c) => c.url);
    const idx = (frag) => paths.findIndex((u) => u.includes(frag));
    const lastIdx = (frag) => paths.map((u) => u.includes(frag)).lastIndexOf(true);
    assert.ok(idx('daily-checkin') < idx('partner-tokens'));
    assert.ok(idx('partner-tokens') < idx('daily/streak'));
    assert.ok(idx('daily/streak') < idx('rule/reward'));
    assert.ok(idx('rule/reward') < idx('reward/claim'));
    assert.ok(idx('reward/claim') < lastIdx('loyalty/profile'), 'চূড়ান্ত ব্যালেন্স ক্লাইমের পরে পড়তে হবে');
    // Gamize কলে পার্টনার টোকেন Bearer-এ; কোথাও কুকি নেই।
    const gamizeCall = fetchFn.calls.find((c) => c.url.includes('api.gamize.com'));
    assert.equal(gamizeCall.headers['Authorization'], 'Bearer partner-xyz');
    assert.ok(fetchFn.calls.every((c) => !('Cookie' in c.headers) && !('cookie' in c.headers)), 'কোনো কলে কুকি থাকা যাবে না');
});

test('RYZE/9: claimDaily — পার্টনার টোকেন না পেলে ক্লাইম থামে, Gamize কল নয়', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 1000000 } });
        if (url.includes('/campaigns/daily-checkin-gamification')) return stubResponse(200, { data: { daily_checkin_gamification_data: { current_checkin_count: 4 } } });
        if (url.includes('/tps/partner-tokens')) return stubResponse(500, { message: 'down' });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    await assert.rejects(a.claimDaily(), (e) => e.code === 'API_ERROR' && /পার্টনার টোকেন/.test(e.message));
    assert.equal(fetchFn.calls.filter((c) => c.url.includes('api.gamize.com')).length, 0, 'পার্টনার টোকেন ছাড়া Gamize কল হওয়া যাবে না');
});

test('RYZE/10: claimDaily — একটা স্পিন-নিয়ম ব্যর্থ হলে বাকিগুলো চলে', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    let loyaltyCalls = 0;
    const fetchFn2 = createStubFetch((method, url) => {
        if (url.includes('/reward/get/rule/reward') && url.includes('Slot150K')) return stubResponse(500, { message: 'widget down' });
        if (url.includes('/loyalty/profile')) {
            loyaltyCalls += 1;
            return stubResponse(200, { data: { available_point: loyaltyCalls === 1 ? 1000000 : 1010000 } });
        }
        if (url.includes('/campaigns/daily-checkin-gamification')) return stubResponse(200, { data: { daily_checkin_gamification_data: { current_checkin_count: 2, game_rules: [] } } });
        if (url.includes('/tps/partner-tokens')) return stubResponse(200, { data: { partner_token: 'partner-xyz' } });
        if (url.includes('/reward/get/daily/streak/reward')) return stubResponse(200, { data: { coins: 10000 } });
        if (url.includes('/reward/get/rule/reward')) return stubResponse(200, { data: { noOfSpinsLeft: 0 } });
        if (url.includes('/campaigns/targeted-campaigns/modality/refer-and-earn')) return stubResponse(200, { data: { campaigns: [] } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn2);
    const out = await a.claimDaily();
    assert.ok(out.steps.some((s) => s.step === 'spin:Slot150K' && !s.ok), 'ব্যর্থ নিয়ম ধাপে লেখা থাকতে হবে');
    assert.equal(out.amount, 10000, 'বাকি ধাপের কয়েন (স্ট্রিক 10,000) আসতে হবে');
});

// ——— RYZE/11–12: সেশন/ইন-ফ্লাইট ———
test('RYZE/11: claimDaily — সেশন ছাড়া SESSION_REQUIRED; দুটো একসাথে → IN_FLIGHT', async () => {
    // আগের টেস্টের সেশন থাকলে SESSION_REQUIRED আসবে না — আগে revoke।
    await R.vault.revokeAsync(UID, 'ryze');
    const noSession = adapterWithStub(createStubFetch(() => stubResponse(200, {})));
    await assert.rejects(noSession.claimDaily(), (e) => e.code === 'SESSION_REQUIRED');
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    // ধীর স্টাব: প্রথম কল গেটে আটকে থাকে, বাকিগুলো claimStubFetch-র রুটে চলে।
    let release;
    const gate = new Promise((res) => { release = res; });
    const base = claimStubFetch();
    let firstCall = true;
    const slowFetch = async (url, opts) => {
        if (firstCall) { firstCall = false; await gate; }
        return base(url, opts);
    };
    slowFetch.calls = base.calls;
    const a = adapterWithStub(slowFetch);
    const first = a.claimDaily();
    await assert.rejects(a.claimDaily(), (e) => e.code === 'IN_FLIGHT');
    release();
    const out = await first;
    assert.equal(out.amount, 165000);
});

// ——— RYZE/13–15: ব্যালেন্স/স্টোর/রিডিম ———
test('RYZE/13: getBalance — /me + loyalty/profile পার্স (৳/MB/মিনিট/SMS/মেয়াদ/কয়েন/স্ল্যাব)', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/me')) return stubResponse(200, { data: { balance_info: { remaining_balance: { mobile_balance: 45.75, data_balance: 30720, voice_balance: 100, sms_balance: 12, expiry_date: '2026-12-09' } } } });
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 1178540, slab: 'Gold' } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    const b = await a.getBalance();
    assert.equal(b.mobileTaka, 45.75);
    assert.equal(b.dataMb, 30720);
    assert.equal(b.voiceMin, 100);
    assert.equal(b.sms, 12);
    assert.equal(b.expiry, '2026-12-09');
    assert.equal(b.coins, 1178540);
    assert.equal(b.slab, 'Gold');
});

test('RYZE/14: listRedeemables — লাইভ /products, না পেলে RE ফলব্যাক-দাম', async () => {
    const liveFetch = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) {
            return stubResponse(200, { data: { loyalty: [
                { id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' },
                { id: 'mini', name: 'Mini Pack 100 MB', price: 339000, validity_days: 7, product_code: 'MINI1' }
            ] } });
        }
        return stubResponse(404, {});
    });
    const a = adapterWithStub(liveFetch);
    const live = await a.listRedeemables();
    assert.equal(live.length, 2);
    assert.equal(live.find((p) => p.id === 'go').coins, 839000);
    assert.ok(live.every((p) => p.live === true), 'লাইভ দাম live=true হতে হবে');
    // G3: ক্যাশ খালি না করলে দ্বিতীয় কল ক্যাশ-হিট দেবে — "API ডাউন + ক্যাশ
    // নেই" পরিস্থিতি পরীক্ষা করতে আগে ক্লিয়ার করতে হবে।
    _clearProductsCacheForTests();
    const downFetch = createStubFetch(() => stubResponse(500, { message: 'down' }));
    const b = adapterWithStub(downFetch);
    const fb = await b.listRedeemables();
    assert.deepEqual(fb.map((p) => [p.id, p.coins]), [['mini', 339000], ['go', 839000], ['boost', 1182000], ['beast', 1524000]]);
    assert.ok(fb.every((p) => p.live === false), 'ফলব্যাক live=false হতে হবে');
});

test('RYZE/15: redeem — কয়েন কম থাকলে fail-closed (কল নয়); সফলে purchase-with-coin বডি', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        if (url.includes('/api/v1/me')) return stubResponse(200, { data: { balance_info: { remaining_balance: { mobile_balance: 10, data_balance: 100, voice_balance: 0, sms_balance: 0, expiry_date: '2026-12-09' } } } });
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 100 } });
        if (url.includes('/purchase-with-coin')) return stubResponse(200, { data: { order_id: 'ord-1' } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    await assert.rejects(a.redeem('go'), (e) => e.code === 'INSUFFICIENT_COINS' && /আর 838,900/.test(e.message));
    assert.equal(fetchFn.calls.filter((c) => c.url.includes('/purchase-with-coin')).length, 0, 'কয়েন কম থাকলে কেনার কল হওয়া যাবে না');
    await assert.rejects(a.redeem('no-such-pack'), (e) => e.code === 'UNKNOWN_PACK');
    assert.equal(fetchFn.calls.filter((c) => c.url.includes('/purchase-with-coin')).length, 0, 'অজানা প্যাকে কেনার কল হওয়া যাবে না');
    // কয়েন যথেষ্ট হলে কেনা হয় — বডি: নম্বর + মোট দাম + অর্ডার (LOYALTY, autoRenew false)।
    const richFetch = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        if (url.includes('/api/v1/me')) return stubResponse(200, { data: { balance_info: { remaining_balance: {} } } });
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 1178540 } });
        if (url.includes('/purchase-with-coin')) return stubResponse(200, { data: { order_id: 'ord-9' } });
        return stubResponse(404, {});
    });
    const b = adapterWithStub(richFetch);
    const out = await b.redeem('go');
    assert.equal(out.ok, true);
    assert.equal(out.receipt, 'ord-9');
    const buy = richFetch.calls.find((c) => c.url.includes('/purchase-with-coin'));
    assert.equal(buy.body.msisdn, '8801410000000');
    assert.equal(buy.body.total, 839000);
    assert.equal(buy.body.orders[0].owner, 'LOYALTY');
    assert.equal(buy.body.orders[0].autoRenew, false);
});

// ——— RYZE/16–17: রিট্রাই ———
test('RYZE/16: 429 → Retry-After মেনে রিট্রাই (সর্বোচ্চ ৮s); 5xx → সর্বোচ্চ ২ রিট্রাই', async () => {
    const sleeps = [];
    const sleepFn = async (ms) => { sleeps.push(ms); };
    let n429 = 0;
    const fetch429 = createStubFetch(() => {
        n429 += 1;
        if (n429 <= 2) return stubResponse(429, { message: 'slow down' }, 1);
        return stubResponse(200, { data: { loyalty: [] } });
    });
    const a = R.getAdapter('ryze', { userId: UID, fetchFn: fetch429, sleepFn, pacerMs: 0 });
    const out = await a.listRedeemables();
    assert.equal(n429, 3, '429-এ ২ রিট্রাই (মোট ৩ কল)');
    assert.ok(sleeps.every((ms) => ms <= 8000), 'Retry-After সর্বোচ্চ ৮s');
    assert.equal(out.length, 4, 'শেষে ফলব্যাক (খালি loyalty তালিকা)');
    let n500 = 0;
    const fetch500 = createStubFetch(() => {
        n500 += 1;
        if (n500 <= 2) return stubResponse(500, { message: 'err' });
        return stubResponse(200, { data: { loyalty: [] } });
    });
    const b = R.getAdapter('ryze', { userId: UID, fetchFn: fetch500, sleepFn, pacerMs: 0 });
    await b.listRedeemables();
    assert.equal(n500, 3, '5xx-এ ২ রিট্রাই (মোট ৩ কল)');
    let n500b = 0;
    const fetch500b = createStubFetch(() => { n500b += 1; return stubResponse(500, { message: 'err' }); });
    const c = R.getAdapter('ryze', { userId: UID, fetchFn: fetch500b, sleepFn, pacerMs: 0 });
    const fb = await c.listRedeemables();
    assert.equal(n500b, 3, '৩ বার ৫০০-এর পর আর রিট্রাই নয়');
    assert.equal(fb.length, 4, 'তারপর ফলব্যাক-দাম');
});

// ——— RYZE/18–20: ভল্ট ———
test('RYZE/18: ভল্ট — refreshToken/deviceId রাউন্ড-ট্রিপ; ফাইলে প্লেইন টোকেন নয়', async () => {
    await R.vault.storeSessionAsync(UID, 'ryze', { token: 'tok-access-9', refreshToken: 'tok-refresh-9', deviceId: 'dev-9', number: '8801410000000', expiresAt: 9999999999999 });
    const s = await R.vault.getSessionAsync(UID, 'ryze');
    assert.equal(s.token, 'tok-access-9');
    assert.equal(s.refreshToken, 'tok-refresh-9');
    assert.equal(s.deviceId, 'dev-9');
    const raw = fs.readFileSync(R.vault.vaultPath(), 'utf8');
    assert.ok(!raw.includes('tok-access-9') && !raw.includes('tok-refresh-9'), 'টোকেন প্লেইন-টেক্সটে ফাইলে থাকা যাবে না');
    assert.ok(raw.includes('aes-256-gcm'));
    assert.equal(await R.vault.hasSessionAsync(UID, 'ryze'), true);
    assert.equal(await R.vault.revokeAsync(UID, 'ryze'), true);
    assert.equal(await R.vault.hasSessionAsync(UID, 'ryze'), false);
});

test('RYZE/19: Supabase ভল্ট — env ছাড়া fail-closed; স্টাব REST-এ সিল-এন্ট্রি রাউন্ড-ট্রিপ', async () => {
    // env নেই → স্পষ্ট এরর (fail-closed)।
    R.vault.setBackendForTests('supabase');
    await assert.rejects(R.vault.storeSessionAsync(UID, 'ryze', { token: 't1' }), /Supabase ভল্ট কনফিগ নেই/);
    // ভুয়া env + স্টাব fetch (আসল কী নয় — 'test-only-fake-key')।
    process.env.SUPABASE_URL = 'https://fake-test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-fake-key';
    const table = new Map(); // user::op → sealed
    const sbFetch = createStubFetch((method, url, body) => {
        const u = new URL(url);
        const user = u.searchParams.get('user_id') ? u.searchParams.get('user_id').replace(/^eq\./, '') : '';
        const op = u.searchParams.get('operator') ? u.searchParams.get('operator').replace(/^eq\./, '') : '';
        if (method === 'POST') {
            for (const row of body) table.set(`${row.user_id}::${row.operator}`, row.sealed);
            return stubResponse(201, []);
        }
        if (method === 'GET') {
            if (u.searchParams.get('select') === 'operator') {
                const ops = [...table.keys()].filter((k) => k.startsWith(`${user}::`)).map((k) => ({ operator: k.split('::')[1] }));
                return stubResponse(200, ops);
            }
            const sealed = table.get(`${user}::${op}`);
            return stubResponse(200, sealed ? [{ sealed }] : []);
        }
        if (method === 'DELETE') {
            table.delete(`${user}::${op}`);
            return stubResponse(204, null);
        }
        return stubResponse(404, {});
    });
    R.vault.setSupabaseFetchForTests(sbFetch);
    await R.vault.storeSessionAsync(UID, 'ryze', { token: 'tok-sb-1', refreshToken: 'tok-sb-ref', number: '8801410000000' });
    const putCall = sbFetch.calls.find((c) => c.method === 'POST');
    assert.ok(putCall.url.includes('/rest/v1/rewards_vault'), 'টেবিল rewards_vault-এ যাবে');
    assert.ok(!JSON.stringify(putCall.body).includes('tok-sb-1'), 'Supabase-এ প্লেইন টোকেন যাবে না (সিল করা এন্ট্রি-মাত্র)');
    assert.equal(putCall.body[0].sealed.alg, 'aes-256-gcm');
    const s = await R.vault.getSessionAsync(UID, 'ryze');
    assert.equal(s.token, 'tok-sb-1');
    assert.equal(s.refreshToken, 'tok-sb-ref');
    assert.deepEqual(await R.vault.listOperatorsAsync(UID), ['ryze']);
    assert.equal(await R.vault.revokeAsync(UID, 'ryze'), true);
    assert.equal(await R.vault.getSessionAsync(UID, 'ryze'), null);
    // সিঙ্ক-ফাংশন Supabase ব্যাকএন্ডে সৎভাবে ব্যর্থ (async API-র নির্দেশসহ)।
    assert.throws(() => R.vault.getSession(UID, 'ryze'), /async API/);
    // env-সুইচ: REWARDS_VAULT_BACKEND=supabase হলে setBackendForTests('file')
    // থাকলেও Supabase-ই চলে (Railway env-এ একটাই ভ্যারিয়েবল)।
    process.env.REWARDS_VAULT_BACKEND = 'supabase';
    R.vault.setBackendForTests('file');
    await R.vault.storeSessionAsync(UID, 'ryze', { token: 'tok-sb-2', number: '8801410000000' });
    const s2 = await R.vault.getSessionAsync(UID, 'ryze');
    assert.equal(s2.token, 'tok-sb-2');
    delete process.env.REWARDS_VAULT_BACKEND;
    R.vault.setBackendForTests('file');
});

// ——— RYZE/21–24: শিডিউলার + executor ———
test('RYZE/21: শিডিউলার — SESSION_EXPIRED-এ রিট্রাই নয়, সাথে সাথে স্লট-লক + notify', async () => {
    const job = R.scheduler.addJob({ type: 'claim', operator: 'ryze', user: UID, dueAt: Date.now() - 1000 });
    const notes = [];
    const err = new Error('সেশন শেষ হয়েছে — আবার লগইন করো।');
    err.code = 'SESSION_EXPIRED';
    const failing = async () => { throw err; };
    const results = await R.scheduler.processDueJobs(Date.now(), failing, async (t) => notes.push(t));
    assert.equal(results[0].status, 'needs-attention');
    const final = R.scheduler.listJobs({ user: UID }).find((x) => x.id === job.id);
    assert.equal(final.status, 'needs-attention');
    assert.equal(final.retries, 0, 'সেশন-মেয়াদোত্তীর্ণে রিট্রাই-গণনা বাড়বে না');
    assert.equal(notes.length, 1);
    assert.match(notes[0], /স্ট্রিক-গার্ড/);
    assert.match(notes[0], /সেশন শেষ/);
});

test('RYZE/22: claimExecutor — কনসেন্ট ছাড়া skip; allow claim + সেশন থাকলে ক্লাইম + আগামীকালের job', async () => {
    // কনসেন্ট নেই → skip (অ্যাডাপ্টার ডাকাই হয় না)।
    R.consent.deleteUserConsent(UID);
    const job1 = R.scheduler.addJob({ type: 'claim', operator: 'ryze', user: UID, dueAt: Date.now() - 1000 });
    const out1 = await R.claimExecutor.runClaimTick(job1, {});
    assert.equal(out1.skipped, 'no-consent');
    // allow claim + সেশন + স্টাব ক্লাইম → ok + অডিট + আগামীকালের job।
    R.consent.allowFeature(UID, 'claim');
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = claimStubFetch();
    const job2 = R.scheduler.addJob({ type: 'claim', operator: 'ryze', user: UID, dueAt: Date.now() - 1000 });
    const out2 = await R.claimExecutor.runClaimTick(job2, { fetchFn, sleepFn: async () => {}, pacerMs: 0 });
    assert.equal(out2.ok, true);
    assert.equal(out2.amount, 165000);
    assert.equal(out2.streakDay, 4);
    const events = R.auditLog.readEvents({ user: UID, operator: 'ryze' });
    assert.ok(events.some((e) => e.type === 'claim' && e.result === 'ok' && e.amount === 165000), 'সফল ক্লাইম অডিটে থাকতে হবে');
    const jobs = R.scheduler.listJobs({ user: UID, operator: 'ryze', type: 'claim', status: 'pending' });
    assert.ok(jobs.some((j) => j.id !== job1.id && j.id !== job2.id && j.dueAt > Date.now()), 'আগামীকালের ক্লাইম-job শিডিউল হতে হবে');
});

test('RYZE/23: claimExecutor — সেশন নেই (allow থাকলেও) → SESSION_REQUIRED; অন্য অপারেটর → RE_PENDING', async () => {
    // আগের টেস্টের সেশন থাকলে SESSION_REQUIRED আসবে না — আগে revoke।
    await R.vault.revokeAsync(UID, 'ryze');
    R.consent.allowFeature(UID, 'claim');
    const job = R.scheduler.addJob({ type: 'claim', operator: 'ryze', user: UID, dueAt: Date.now() - 1000 });
    const fetchFn = createStubFetch(() => stubResponse(200, {}));
    await assert.rejects(R.claimExecutor.runClaimTick(job, { fetchFn, sleepFn: async () => {}, pacerMs: 0 }), (e) => e.code === 'SESSION_REQUIRED');
    const job2 = R.scheduler.addJob({ type: 'claim', operator: 'robi', user: UID, dueAt: Date.now() - 1000 });
    await assert.rejects(R.claimExecutor.runClaimTick(job2, {}), (e) => e.code === 'RE_PENDING');
});

test('RYZE/24: টিকার — একবারই চালু হয়; টেস্ট-রানার ধীর নয় (unref)', async () => {
    // আগের টেস্টের due-job থাকলে টিকার টিক-এ লাইভ কল চেষ্টা করত — আগে সাফ করো।
    R.scheduler.deleteUserJobs(UID);
    const notes = [];
    const t1 = R.claimExecutor.startRewardsTicker({ notify: async (t) => notes.push(t), intervalMs: 60 * 60 * 1000 });
    const t2 = R.claimExecutor.startRewardsTicker({ notify: async (t) => notes.push(t), intervalMs: 60 * 60 * 1000 });
    assert.equal(t1, t2, 'দ্বিতীয় start একই রানার ফেরত দেবে');
    assert.equal(typeof t1.stop, 'function');
    t1.stop();
    R.claimExecutor._resetTickerForTests();
});

// ——— RYZE/25–27: D7, কমান্ড-স্তর, health ———
test('RYZE/25: D7 — লিমিট এক জায়গায় (limits.js), মান অপরিবর্তিত; ডকে D7-pending নোট', () => {
    assert.deepEqual(R.limits.DEFAULT_LIMITS, { transferPerTxn: 100, packPerTxn: 500, rechargePerTxn: 1000, dailySpendMax: 1000, failedPaymentsBeforeLock: 3 });
    assert.equal(R.limits.checkMoneyAction('transfer', 101, 0).ok, false);
    assert.equal(R.limits.checkMoneyAction('transfer', 100, 0).ok, true);
    assert.equal(R.limits.checkMoneyAction('pack', 501, 0).ok, false);
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'rewards', 'limits.js'), 'utf8');
    assert.match(src, /D7 কনফার্মেশন বাকি/, 'limits.js-এ D7-pending নোট থাকতে হবে');
});

test('RYZE/26: কমান্ড-স্তর — login ryze → OTP পাঠিয়ে কার্ড; otp → সাফল্য + ভল্টে সেশন', async () => {
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/auth/send-otp')) return stubResponse(200, { data: { otp_token: 'otp-tok-cmd' } });
        if (url.includes('/auth/otp-login')) return stubResponse(200, { data: { access_token: 'acc-cmd', refresh_token: 'ref-cmd', expires_at: 9999999999999 } });
        return stubResponse(404, {});
    });
    rewards._setTestFetch(fetchFn);
    let c = [];
    rewards._setTestButtonEngine(fakeButtonEngineFor(c));
    let out = await runCmd(c, OWNER_JID, 'login ryze 01410000000');
    assert.match(out, /OTP দাও/);
    assert.match(out, /014••••••00/);
    assert.equal(R.pendingOtp.pendingCount(), 1, 'OTP-কার্ডে pending এন্ট্রি থাকতে হবে');
    assert.ok(fetchFn.calls.some((x) => x.url.includes('/auth/send-otp')), 'login-এ OTP আসলেই পাঠাতে হবে (কার্ডের আগে)');
    c = [];
    rewards._setTestButtonEngine(fakeButtonEngineFor(c));
    out = await runCmd(c, OWNER_JID, 'otp 123456');
    rewards._clearTestButtonEngine();
    assert.match(out, /লগইন হয়েছে|সফল|ড্যাশবোর্ড/, 'OTP সাফল্যে সাকসেস-কার্ড আসতে হবে');
    assert.ok(!out.includes('123456'), 'OTP কোড জবাবে ফেরত আসা যাবে না');
    // কমান্ড-স্তরের userId = OWNER_JID-এর ডিজিট (runCmd-এর গেট-JID থেকে আসে)।
    const CMD_UID = '8801869332798';
    const s = await R.vault.getSessionAsync(CMD_UID, 'ryze');
    assert.equal(s.token, 'acc-cmd');
    assert.equal(s.refreshToken, 'ref-cmd');
    assert.equal(R.pendingOtp.pendingCount(), 0, 'সফল যাচাইয়ে pending এন্ট্রি মুছতে হবে');
    for (const f of [R.vault.vaultPath(), R.auditLog.auditPath(), R.scheduler.jobsPath()]) {
        if (!fs.existsSync(f)) continue;
        assert.ok(!fs.readFileSync(f, 'utf8').includes('123456'), `OTP কোড ফাইলে থাকা যাবে না: ${f}`);
    }
    R.pendingOtp._clearPendingForTests();
});

test('RYZE/27: healthCheck + matrix — /products লাইভে ok; ম্যাট্রিক্সে api-ready সারি', async () => {
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [] } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    const h = await a.healthCheck();
    assert.equal(h.ok, true);
    assert.equal(h.appVersionPin, '2.18.0');
    const rows = R.operators.buildProvenMatrix().filter((r) => r.operator === 'ryze');
    assert.equal(rows.length, 10);
    assert.equal(rows.find((r) => r.feature === 'claimDaily').status, 'api-ready');
    assert.equal(rows.find((r) => r.feature === 'transfer').status, 'not-found');
    assert.equal(R.operators.buildProvenMatrix().length, 70, 'ম্যাট্রিক্স ৭×১০=৭০ অটুট');
});

// ——— RYZE/28–33: GAP BUILD (payload 91) ———
test('RYZE/28: G1 — rne-milestone modality-ও ক্লাইম হয়; একটা ব্যর্থ হলে অন্যটা চলে', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    // (a) দুটো modality-তেই দাবিযোগ্য ক্যাম্পেইন → দুটোই ক্লাইম হয়।
    const base = claimStubFetch();
    const fetchFn = createStubFetch((method, url, body) => {
        if (url.includes('/campaigns/targeted-campaigns/modality/rne-milestone')) {
            return stubResponse(200, { data: { campaigns: [{ campaign_code: 'M1', reward_code: 'MR1', claimable: true }] } });
        }
        return base(url, { method, body: body === null || body === undefined ? undefined : JSON.stringify(body), headers: {} });
    });
    const a = adapterWithStub(fetchFn);
    const out = await a.claimDaily();
    assert.equal(out.amount, 165000, 'পাওয়া কয়েন ব্যালেন্স-ভিত্তিক (চূড়ান্ত − শুরু)');
    const urls = fetchFn.calls.map((c) => c.url);
    assert.ok(urls.some((u) => u.includes('modality/refer-and-earn')), 'refer-and-earn কল হতে হবে');
    assert.ok(urls.some((u) => u.includes('modality/rne-milestone')), 'rne-milestone কল হতে হবে');
    assert.ok(out.steps.some((s) => s.step === 'targeted-campaign' && s.ok && s.modality === 'refer-and-earn'), 'refer-and-earn ক্লাইম-ধাপ ok');
    assert.ok(out.steps.some((s) => s.step === 'targeted-campaign' && s.ok && s.modality === 'rne-milestone'), 'rne-milestone ক্লাইম-ধাপ ok');
    // (b) rne-milestone 404 হলে refer-and-earn ক্লাইম তবুও হয় (claimStubFetch-এ
    // rne-milestone-র কোনো রুট নেই → 404)।
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn2 = claimStubFetch();
    const b = adapterWithStub(fetchFn2);
    const out2 = await b.claimDaily();
    assert.equal(out2.amount, 165000);
    assert.ok(out2.steps.some((s) => s.step === 'targeted-campaigns:rne-milestone' && !s.ok), 'ব্যর্থ modality ধাপে লেখা থাকতে হবে');
    assert.ok(out2.steps.some((s) => s.step === 'targeted-campaign' && s.ok && s.coins === 15000), 'refer-and-earn ক্লাইম তবুও হয়েছে');
});

test('RYZE/29: G2 — checkinTarget (Day N/7) ক্লাইম-ফলে + কার্ডে + ড্যাশবোর্ডে', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = claimStubFetch();
    const a = adapterWithStub(fetchFn);
    const out = await a.claimDaily();
    assert.equal(out.streakDay, 4);
    assert.equal(out.checkinTarget, 7, 'target_checkin_count পড়তে হবে');
    // কমান্ড-স্তর: claim-কার্ডে "Day 4/7"।
    await R.vault.storeSessionAsync('8801869332798', 'ryze', { token: 'tok-access-1', refreshToken: 'tok-refresh-1', deviceId: 'dev-1', number: '8801410000000', expiresAt: null });
    rewards._setTestFetch(claimStubFetch());
    const c = [];
    const txt = await runCmd(c, OWNER_JID, 'claim ryze');
    assert.match(txt, /Day 4\/7/, 'ক্লাইম-কার্ডে Day 4/7 দেখাতে হবে');
    rewards._clearTestFetch();
    // ড্যাশবোর্ড (রেফারেন্স-লাইন): Day 3/7 — লক্ষ্য dailyReward.streakDays থেকে।
    const dash = R.dashboard.buildDashboardText({ op: R.operators.getOperator('ryze') });
    assert.match(dash, /Day 3\/7/, 'ড্যাশবোর্ডে Day 3/7 দেখাতে হবে');
});

test('RYZE/30: G3 — /products ১০-মিনিট ক্যাশ; ব্যর্থতা ক্যাশ হয় না', async () => {
    const liveFetch = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) {
            return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        }
        return stubResponse(404, {});
    });
    const a = adapterWithStub(liveFetch);
    const first = await a.listRedeemables();
    assert.equal(first.find((p) => p.id === 'go').coins, 839000);
    assert.equal(liveFetch.calls.filter((c) => c.url.includes('/api/v1/products')).length, 1);
    // আলাদা অ্যাডাপ্টার-ইনস্ট্যান্স হলেও ক্যাশ হিট — নতুন /products কল নয়।
    const liveFetch2 = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        return stubResponse(404, {});
    });
    const b = adapterWithStub(liveFetch2);
    const second = await b.listRedeemables();
    assert.equal(second.find((p) => p.id === 'go').coins, 839000);
    assert.equal(liveFetch2.calls.filter((c) => c.url.includes('/api/v1/products')).length, 0, 'ক্যাশ-হিটে নতুন কল হওয়া যাবে না');
    // ক্লিয়ার করলে আবার ফেচ হয়।
    _clearProductsCacheForTests();
    await b.listRedeemables();
    assert.equal(liveFetch2.calls.filter((c) => c.url.includes('/api/v1/products')).length, 1, 'ক্লিয়ারের পর আবার ফেচ হতে হবে');
    // ব্যর্থতা ক্যাশ হয় না — ৫০০-এর পর লাইভ ফেচে লাইভ দাম আসে।
    _clearProductsCacheForTests();
    const downFetch = createStubFetch(() => stubResponse(500, { message: 'down' }));
    const d = adapterWithStub(downFetch);
    const fb = await d.listRedeemables();
    assert.ok(fb.every((p) => p.live === false), 'ব্যর্থতায় ফলব্যাক');
    const liveFetch3 = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        return stubResponse(404, {});
    });
    const e = adapterWithStub(liveFetch3);
    const live = await e.listRedeemables();
    assert.ok(live.every((p) => p.live === true), 'ব্যর্থতার পর লাইভ ফেচে লাইভ দাম আসতে হবে');
});

test('RYZE/31: G4 — purchase-with-coin বডিতে is_auto_renew: false', async () => {
    await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
    const fetchFn = createStubFetch((method, url) => {
        if (url.includes('/api/v1/products')) return stubResponse(200, { data: { loyalty: [{ id: 'go', name: 'Go Pack 1 GB', price: 839000, validity_days: 3, product_code: 'GO1' }] } });
        if (url.includes('/api/v1/me')) return stubResponse(200, { data: { balance_info: { remaining_balance: {} } } });
        if (url.includes('/loyalty/profile')) return stubResponse(200, { data: { available_point: 1178540 } });
        if (url.includes('/purchase-with-coin')) return stubResponse(200, { data: { order_id: 'ord-g4' } });
        return stubResponse(404, {});
    });
    const a = adapterWithStub(fetchFn);
    const out = await a.redeem('go');
    assert.equal(out.ok, true);
    const buy = fetchFn.calls.find((c) => c.url.includes('/purchase-with-coin'));
    assert.equal(buy.body.orders[0].is_auto_renew, false, 'is_auto_renew: false স্পষ্টভাবে পাঠাতে হবে');
    assert.equal(buy.body.orders[0].autoRenew, false, 'autoRenew: false অটুট থাকতে হবে');
});

test('RYZE/32: G5 — [REWARDS] লগ লাইন আসে; OTP/নম্বর/টোকেন লগে যায় না', async () => {
    const seen = [];
    const origLog = console.log;
    console.log = (...args) => { seen.push(args.map((x) => String(x)).join(' ')); };
    try {
        const fetchFn = createStubFetch((method, url) => {
            if (url.includes('/auth/send-otp')) return stubResponse(200, { data: { otp_token: 'otp-tok-g5' } });
            if (url.includes('/auth/otp-login')) return stubResponse(200, { data: { access_token: 'acc-g5', refresh_token: 'ref-g5', expires_at: 9999999999999 } });
            return stubResponse(404, {});
        });
        const a = adapterWithStub(fetchFn);
        await a.requestOtp(RYZE_NUMBER);
        await a.verifyOtp(RYZE_NUMBER, '123456');
        await seedSession(adapterWithStub(createStubFetch(() => stubResponse(200, {}))));
        const claimFetch = claimStubFetch();
        const b = adapterWithStub(claimFetch);
        await b.claimDaily();
    } finally {
        console.log = origLog;
    }
    const tagged = seen.filter((l) => l.includes('[REWARDS]'));
    assert.ok(tagged.length >= 4, `[REWARDS] লাইন থাকতে হবে (পাওয়া ${tagged.length})`);
    assert.ok(tagged.some((l) => /request-otp.*ok/.test(l)), 'OTP-পাঠানোর ok-লাইন থাকতে হবে');
    assert.ok(tagged.some((l) => /verify-otp.*ok/.test(l)), 'OTP-যাচাইয়ের ok-লাইন থাকতে হবে');
    assert.ok(tagged.some((l) => /claim.*done/.test(l)), 'ক্লাইম-সারাংশ লাইন থাকতে হবে');
    for (const l of seen) {
        assert.ok(!l.includes('123456'), 'OTP কোড লগে থাকা যাবে না');
        assert.ok(!l.includes('8801410000000'), 'পুরো নম্বর লগে থাকা যাবে না');
        assert.ok(!l.includes('acc-g5') && !l.includes('otp-tok-g5'), 'টোকেন লগে থাকা যাবে না');
    }
});

test('RYZE/33: G6 — নেটওয়ার্ক এররের kind (DNS/টাইমআউট/reset) + fetch-throw-এ রিট্রাই', async () => {
    // ENOTFOUND → kind=dns, মেসেজে DNS, মোট ৩ কল (২ রিট্রাই)।
    let nDns = 0;
    const dnsFetch = createStubFetch(() => {
        nDns += 1;
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    });
    const a = adapterWithStub(dnsFetch);
    await assert.rejects(a.requestOtp(RYZE_NUMBER), (e) => e.code === 'NETWORK' && e.networkKind === 'dns' && /DNS/.test(e.message));
    assert.equal(nDns, 3, 'fetch-throw-এ ২ রিট্রাই (মোট ৩ কল)');
    // AbortError → kind=timeout।
    const abortFetch = createStubFetch(() => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
    });
    const b = adapterWithStub(abortFetch);
    await assert.rejects(b.requestOtp(RYZE_NUMBER), (e) => e.code === 'NETWORK' && e.networkKind === 'timeout' && /টাইমআউট/.test(e.message));
    // সরাসরি kind-শ্রেণি।
    assert.equal(R.ryzeApi.classifyNetworkError({ cause: { code: 'ECONNRESET' } }).kind, 'reset');
    assert.equal(R.ryzeApi.classifyNetworkError({ cause: { code: 'ECONNREFUSED' } }).kind, 'refused');
    assert.equal(R.ryzeApi.classifyNetworkError({ name: 'AbortError' }).kind, 'timeout');
    assert.equal(R.ryzeApi.classifyNetworkError(new Error('boom')).kind, 'network');
});
