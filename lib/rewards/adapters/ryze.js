'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — RYZE অ্যাডাপ্টার (payload 89)।
 *
 * মায়ার নিজের অরিজিনাল Node.js কোড — FORIDUL-এর Python সোর্সের এক লাইন
 * কোডও নেওয়া হয়নি (লাইসেন্স নেই → পথ C, আইডিয়া-অনলি)। RE রিপোর্ট
 * (RYZE-SOURCE-RE-ANALYSIS-2026-12-06.md §4–§6) থেকে পাওয়া API-ফ্লো
 * অনুযায়ী নতুন করে লেখা: OTP লগইন (send-otp → otp-login → refresh),
 * ডেইলি চেক-ইন + স্ট্রিক + স্পিন + টার্গেটেড ক্যাম্পেইন ক্লাইম ক্রম,
 * ব্যালেন্স (me + loyalty), স্টোর দাম, purchase-with-coin।
 *
 * সততা:
 *  - এন্ডপয়েন্ট-পাথ RE-তে প্রমাণিত (reachability HTTP 200)। রেসপন্স-
 *    ফিল্ডের নাম/মান + কিছু বডি-ফিল্ডের নাম RE-তে নিশ্চিত নয় — সেগুলো
 *    `LIVE-UNVERIFIED` চিহ্নসহ, lenient পার্সিং; চূড়ান্ত প্রমাণ লাইভ
 *    টেস্টে (Prime-র নিজের RYZE SIM, পরের ধাপ)। এই বিল্ডে কোনো লাইভ
 *    কল নেই — সব টেস্ট স্টাব fetch-এ।
 *  - দৈনিক +165,000 কয়েন কখনো হার্ডকোড নয় — প্রতিদিনের রেসপন্স
 *    থেকেই পড়তে হবে (RE §5.1); gained = চূড়ান্ত − শুরুর ব্যালেন্স।
 *  - টোকেন/OTP কখনো লগে যায় না; নম্বর লগে গেলে শুধু শেষ ৪ ডিজিট।
 *  - Toffee TV এক্সট্রাক্টর বানানো হয়নি (RE-তে অপ্রমাণিত)।
 *  - ট্রান্সফার: RYZE অ্যাপে অপশন পাওয়া যায়নি (not-found) — বেসের
 *    সৎ ব্যর্থতাই থাকে; অটো-রিনিউ অপ্রমাণিত — বেসের RE-pending থাকে।
 *
 * GAP BUILD (payload 91, RYZE-GAP-BUILD-2026-12-06.md) — Prime-র
 * দেওয়া Ryze_API_Endpoints ফাইল থেকে: G1 rne-milestone modality,
 * G2 checkin target (Day N/7), G3 /products ১০-মিনিট ক্যাশ,
 * G4 purchase-এ is_auto_renew: false, G5 [REWARDS] লগ,
 * G6 নেটওয়ার্ক error kind (ryzeApi.js)। Referral link/code,
 * Emergency data claim, Toffee — ফাইলে এন্ডপয়েন্ট নেই, বানানো হয়নি।
 */

const crypto = require('node:crypto');
const { OperatorAdapter, RePendingError } = require('../adapterBase');
const vault = require('../vault');
const {
    RYZE_BASE,
    GAMIZE_BASE,
    APP_VERSION_PIN,
    RyzeApiError,
    normalizeRyzeNumber,
    isValidRyzeNumber,
    maskMsisdn,
    baseHeaders,
    authHeaders,
    pickField,
    pickNum,
    unwrapData,
    createRyzeHttp,
    checkOtpRateLimit,
    noteOtpAttempt,
    rollbackOtpAttempt,
    storeOtpToken,
    takeOtpToken,
    withAccountLock,
    inFlightGuard,
    rewardsLog
} = require('../ryzeApi');

// ——— G3: /products ১০-মিনিট in-memory ক্যাশ (সোর্স-বটের মতো) ———
// অ্যাডাপ্টার প্রতি কমান্ডে নতুন তৈরি হয় (getAdapter: new Cls) —
// তাই ইনস্ট্যান্স-ক্যাশ কাজ করত না; প্রসেস-স্তরের ক্যাশ লাগে।
// শুধু সফল লাইভ তালিকা ক্যাশ হয় (খালি/ব্যর্থ নয়); healthCheck
// ক্যাশ বাইপাস করে (লাইভনেস-চেক সরাসরি)। টেস্টে _clearProductsCacheForTests।
const PRODUCTS_CACHE_TTL_MS = 10 * 60 * 1000;
let _productsCache = { at: 0, items: null };
function _clearProductsCacheForTests() { _productsCache = { at: 0, items: null }; }

// স্টোর ফলব্যাক-দাম (RE §5.3 — সোর্সের ডিফল্ট তালিকা, API-ফ্যাক্ট):
// লাইভ /products না পেলে এই দাম; সবসময় live:false চিহ্নসহ।
// নোট: operators.js referenceStore (মে 2026 গ্রাফিক) থেকে 2GB/5GB-তে
// ২,০০০/৪,০০০ কয়েনের পার্থক্য আছে (1,180,000/1,520,000 বনাম এখানে
// 1,182,000/1,524,000) — চূড়ান্ত সত্য লাইভ /products; প্রথম লাইভ
// দাম-যাচাইয়ের পর referenceStore এক করে নিতে হবে।
// productCode (mini/go): 2026-12-06-এ লাইভ /products রেসপন্স থেকে যাচাইকৃত
// (COINRYZEMB_103 / COINRYZE1GB_102); দামও লাইভে মিলেছে (339,000/839,000)।
// boost/beast-এর কোড লাইভে দেখা হয়নি — লাইভ পথে সার্ভারের কোডই ব্যবহৃত হয়।
const FALLBACK_STORE = Object.freeze([
    { id: 'mini', label: 'Mini Pack 100 MB (৭ দিন)', coins: 339000, validityDays: 7, productCode: 'COINRYZEMB_103', live: false, source: 'RE-fallback-2026-12-06' },
    { id: 'go', label: 'Go Pack 1 GB (৩ দিন)', coins: 839000, validityDays: 3, productCode: 'COINRYZE1GB_102', live: false, source: 'RE-fallback-2026-12-06' },
    { id: 'boost', label: 'Boost Pack 2 GB (৩ দিন)', coins: 1182000, validityDays: 3, live: false, source: 'RE-fallback-2026-12-06' },
    { id: 'beast', label: 'Beast Mode 5 GB (৩ দিন)', coins: 1524000, validityDays: 3, live: false, source: 'RE-fallback-2026-12-06' }
]);

const SPIN_RULES_DEFAULT = Object.freeze(['Slot150K', 'Jackpot15K']);
const SPIN_RULES_EXCLUDED = Object.freeze(['Pool']);
// G1: টার্গেটেড ক্যাম্পেইনের দুটো modality-ই চেক হয় (এন্ডপয়েন্ট-ডক §3.2) —
// refer-and-earn-এর পাশাপাশি rne-milestone; একটা ব্যর্থ হলে অন্যটা চলে।
const TARGETED_MODALITIES = Object.freeze(['refer-and-earn', 'rne-milestone']);

function noTransport() {
    return new RyzeApiError('NO_TRANSPORT', 'লাইভ নেটওয়ার্ক চালু নয় — এই কল কমান্ড স্তর থেকে আসতে হবে (liveNetwork)।');
}

function sessionRequired() {
    return new RyzeApiError('SESSION_REQUIRED', 'লগইন নেই — আগে `.rewards login ryze <নম্বর>` দিয়ে লগইন করো।');
}

function sessionExpired() {
    return new RyzeApiError('SESSION_EXPIRED', 'সেশন শেষ হয়েছে — আবার লগইন করো।');
}

class RyzeAdapter extends OperatorAdapter {
    constructor(ctx) {
        super('ryze', ctx);
        this.http = createRyzeHttp({
            fetchFn: ctx && ctx.fetchFn,
            liveNetwork: !!(ctx && ctx.liveNetwork),
            sleepFn: ctx && ctx.sleepFn,
            pacerMs: ctx && ctx.pacerMs != null ? ctx.pacerMs : undefined
        });
    }

    _userId() {
        return this.ctx && this.ctx.userId ? String(this.ctx.userId) : '';
    }

    _requireTransport() {
        if (!this.http.fetchFn) throw noTransport();
    }

    _accountKey(number) {
        return `${this._userId() || 'no-user'}::${String(number || '')}`;
    }

    async _loadSession() {
        const userId = this._userId();
        if (!userId) throw sessionRequired();
        const s = await vault.getSessionAsync(userId, 'ryze');
        if (!s || s.corrupt || !s.token) throw sessionRequired();
        return s;
    }

    async _saveSession(session) {
        const userId = this._userId();
        if (!userId) throw sessionRequired();
        await vault.storeSessionAsync(userId, 'ryze', {
            token: session.token,
            refreshToken: session.refreshToken || undefined,
            deviceId: session.deviceId || undefined,
            number: session.number || undefined,
            expiresAt: session.expiresAt || null,
            lastRefreshAt: session.lastRefreshAt || undefined
        });
        return true;
    }

    // স্বচ্ছ রিফ্রেশ (RE §4.3): 401/AUTH-এররে একবার রিফ্রেশ করে কল আবার — একবারই।
    async _authed(fn) {
        const session = await this._loadSession();
        try {
            return await fn(session);
        } catch (err) {
            if (err && err.code === 'AUTH_EXPIRED') {
                const fresh = await this.refreshSession();
                return await fn(fresh);
            }
            throw err;
        }
    }

    async refreshSession() {
        this._requireTransport();
        const session = await this._loadSession();
        if (!session.refreshToken) throw sessionExpired();
        const deviceId = session.deviceId || '';
        const body = {
            // RE §4.3 — দুটো ফিল্ড-নামেই রিফ্রেশ টোকেন পাঠানো হয়।
            msisdn: session.number,
            refresh_token: session.refreshToken,
            refreshToken: session.refreshToken,
            isLogoutFromAll: false
        };
        let out;
        try {
            out = await this.http.call({ base: RYZE_BASE, path: '/api/v1/auth/token/refresh', method: 'POST', headers: baseHeaders(deviceId), body });
        } catch (err) {
            if (err && (err.code === 'AUTH_EXPIRED' || err.code === 'API_ERROR')) throw sessionExpired();
            throw err;
        }
        const data = unwrapData(out.json);
        // LIVE-UNVERIFIED: টোকেন-ফিল্ডের নাম সার্ভার-রেসপন্সে যাচাই বাকি।
        const token = pickField(data, ['access_token', 'accessToken', 'token']);
        if (!token) throw sessionExpired();
        const fresh = {
            ...session,
            token: String(token),
            refreshToken: pickField(data, ['refresh_token', 'refreshToken']) ? String(pickField(data, ['refresh_token', 'refreshToken'])) : session.refreshToken,
            expiresAt: pickNum(data, ['expires_at', 'expiresAt']) || null,
            lastRefreshAt: Date.now()
        };
        await this._saveSession(fresh);
        return fresh;
    }

    // ——— OTP লগইন (RE §4.2) ———
    async requestOtp(number) {
        const msisdn = normalizeRyzeNumber(number);
        if (!isValidRyzeNumber(msisdn)) {
            throw new RyzeApiError('BAD_NUMBER', 'নম্বর সঠিক নয় — ১১ ডিজিটের RYZE নম্বর দিন (যেমন 01XXXXXXXXX)।');
        }
        this._requireTransport();
        const key = this._accountKey(msisdn);
        const limit = checkOtpRateLimit(key);
        if (!limit.ok) throw new RyzeApiError('OTP_RATE_LIMIT', limit.reason, { retryAfterSec: limit.retryAfterSec });
        noteOtpAttempt(key);
        const deviceId = crypto.randomUUID();
        rewardsLog('ryze', 'request-otp', 'attempt', maskMsisdn(msisdn));
        let out;
        try {
            out = await this.http.call({
                base: RYZE_BASE,
                path: '/api/v1/auth/send-otp',
                method: 'POST',
                headers: baseHeaders(deviceId),
                // LIVE-UNVERIFIED: বডি-ফিল্ডের নাম (নম্বর + দেশের কোড 88) RE-তে
                // মান হিসেবে নিশ্চিত, ফিল্ড-নাম লাইভে যাচাই বাকি।
                body: { msisdn, countryCode: '88' }
            });
        } catch (err) {
            rollbackOtpAttempt(key); // সার্ভার-ডিসপ্যাচ ব্যর্থ → চেষ্টা ফেরত (RE §4.2)
            rewardsLog('ryze', 'request-otp', 'fail', maskMsisdn(msisdn), `code=${(err && err.code) || '?'}` + (err && err.networkKind ? ` kind=${err.networkKind}` : ''));
            throw err;
        }
        const data = unwrapData(out.json);
        const otpToken = pickField(data, ['otp_token', 'otpToken', 'token']);
        if (!otpToken) {
            rollbackOtpAttempt(key);
            rewardsLog('ryze', 'request-otp', 'fail', maskMsisdn(msisdn), 'code=API_ERROR no-otp-token');
            throw new RyzeApiError('API_ERROR', 'RYZE OTP পাঠায়নি (otp_token আসেনি) — আবার চেষ্টা করো।');
        }
        // OTP টোকেন শুধু in-memory (৫ মিনিট TTL, one-shot) — কখনো ডিস্কে নয়।
        storeOtpToken(msisdn, String(otpToken), deviceId);
        rewardsLog('ryze', 'request-otp', 'ok', maskMsisdn(msisdn));
        return { ok: true, number: msisdn, masked: maskMsisdn(msisdn), cooldownSec: 45 };
    }

    async verifyOtp(number, otp) {
        const msisdn = normalizeRyzeNumber(number);
        if (!isValidRyzeNumber(msisdn)) {
            throw new RyzeApiError('BAD_NUMBER', 'নম্বর সঠিক নয় — ১১ ডিজিটের RYZE নম্বর দিন।');
        }
        const code = String(otp || '').trim();
        if (!/^\d{4,8}$/.test(code)) {
            throw new RyzeApiError('OTP_FAILED', 'OTP মেলেনি — SMS-এ আসা ৪–৮ ডিজিটের কোডটি আবার দেখে পাঠাও।');
        }
        this._requireTransport();
        const stored = takeOtpToken(msisdn);
        if (!stored || stored.expired) {
            rewardsLog('ryze', 'verify-otp', 'fail', maskMsisdn(msisdn), 'code=OTP_FAILED no-token-or-expired');
            throw new RyzeApiError('OTP_FAILED', 'OTP-র মেয়াদ শেষ হয়ে গেছে — আবার `.rewards login ryze <নম্বর>` দিয়ে নতুন OTP নাও।');
        }
        rewardsLog('ryze', 'verify-otp', 'attempt', maskMsisdn(msisdn));
        let out;
        try {
            out = await this.http.call({
                base: RYZE_BASE,
                path: '/api/v1/auth/otp-login',
                method: 'POST',
                headers: baseHeaders(stored.deviceId),
                // LIVE-UNVERIFIED: বডি-ফিল্ডের নাম লাইভে যাচাই বাকি।
                body: { msisdn, countryCode: '88', otp: code, otp_token: stored.otpToken }
            });
        } catch (err) {
            if (err && err.status === 400) {
                rewardsLog('ryze', 'verify-otp', 'fail', maskMsisdn(msisdn), 'code=OTP_FAILED status=400');
                throw new RyzeApiError('OTP_FAILED', 'OTP মেলেনি — SMS-এ আসা কোডটি আবার দেখে পাঠাও।');
            }
            rewardsLog('ryze', 'verify-otp', 'fail', maskMsisdn(msisdn), `code=${(err && err.code) || '?'}` + (err && err.networkKind ? ` kind=${err.networkKind}` : ''));
            throw err;
        }
        const data = unwrapData(out.json);
        // LIVE-UNVERIFIED: টোকেন-ফিল্ডের নাম সার্ভার-রেসপন্সে যাচাই বাকি।
        const token = pickField(data, ['access_token', 'accessToken', 'token']);
        if (!token) {
            rewardsLog('ryze', 'verify-otp', 'fail', maskMsisdn(msisdn), 'code=OTP_FAILED no-token');
            throw new RyzeApiError('OTP_FAILED', 'OTP মেলেনি — SMS-এ আসা কোডটি আবার দেখে পাঠাও।');
        }
        rewardsLog('ryze', 'verify-otp', 'ok', maskMsisdn(msisdn));
        return {
            token: String(token),
            refreshToken: pickField(data, ['refresh_token', 'refreshToken']) ? String(pickField(data, ['refresh_token', 'refreshToken'])) : undefined,
            expiresAt: pickNum(data, ['expires_at', 'expiresAt']) || null,
            deviceId: stored.deviceId,
            number: msisdn
        };
    }

    // ——— হেলথ-চেক: /products অথ ছাড়াই লাইভ কিনা (RE §5.3) ———
    async healthCheck() {
        this._requireTransport();
        await this.http.call({ base: RYZE_BASE, path: '/api/v1/products', method: 'GET', headers: baseHeaders('') });
        return { ok: true, appVersionPin: APP_VERSION_PIN, note: 'হেডার-পিন 2.18.0 (অ্যাপ 2.19.0) — ভার্সন-এরর এলে এই পিনই প্রথম সন্দেহ।' };
    }

    // ——— ব্যালেন্স (RE §5.5): /me + loyalty/profile ———
    async getBalance() {
        this._requireTransport();
        return this._authed(async (session) => {
            const headers = authHeaders(session, session.deviceId || '');
            const me = await this.http.call({ base: RYZE_BASE, path: '/api/v1/me', method: 'GET', headers });
            const loyalty = await this.http.call({ base: RYZE_BASE, path: '/api/v1/loyalty/profile', method: 'GET', headers });
            const meData = unwrapData(me.json);
            const bal = pickField(meData, ['balance_info', 'balanceInfo', 'balance']) || {};
            const rem = pickField(bal, ['remaining_balance', 'remainingBalance']) || bal;
            const loyData = unwrapData(loyalty.json);
            return {
                mobileTaka: pickNum(rem, ['mobile_balance', 'mobileBalance', 'balance']) ?? null,
                dataMb: pickNum(rem, ['data_balance', 'dataBalance', 'data']) ?? null,
                voiceMin: pickNum(rem, ['voice_balance', 'voiceBalance', 'voice']) ?? null,
                sms: pickNum(rem, ['sms_balance', 'smsBalance', 'sms']) ?? null,
                expiry: pickField(rem, ['expiry_date', 'expiryDate', 'expiry']) || null,
                coins: pickNum(loyData, ['available_point', 'availablePoint', 'points', 'coins']) ?? null,
                slab: pickField(loyData, ['slab', 'current_slab', 'tier']) || 'Silver'
            };
        });
    }

    async getUsage() {
        const b = await this.getBalance();
        return { dataMb: b.dataMb, voiceMin: b.voiceMin, sms: b.sms, expiry: b.expiry };
    }

    async getExpiry() {
        const b = await this.getBalance();
        return { expiry: b.expiry, dataMb: b.dataMb };
    }

    // ——— স্টোর (RE §5.3): লাইভ /products, না পেলে ফলব্যাক ———
    // G3: সফল লাইভ তালিকা ১০ মিনিট ক্যাশে থাকে (সোর্স-বটের মতো) —
    // স্টোর/রিডিম বারবার দেখলে API কল কমে। খালি/ব্যর্থ রেসপন্স ক্যাশ হয় না।
    async listRedeemables() {
        if (!this.http.fetchFn) return FALLBACK_STORE.map((p) => ({ ...p }));
        const now = Date.now();
        if (_productsCache.items && (now - _productsCache.at) < PRODUCTS_CACHE_TTL_MS) {
            return _productsCache.items.map((p) => ({ ...p }));
        }
        try {
            const out = await this.http.call({ base: RYZE_BASE, path: '/api/v1/products', method: 'GET', headers: baseHeaders('') });
            const data = unwrapData(out.json);
            const list = pickField(data, ['loyalty', 'products', 'items']) || [];
            if (!Array.isArray(list) || list.length === 0) return FALLBACK_STORE.map((p) => ({ ...p }));
            const live = list.map((p) => ({
                id: String(pickField(p, ['id', 'product_code', 'productCode']) || ''),
                label: String(pickField(p, ['name', 'label', 'title']) || ''),
                coins: pickNum(p, ['price', 'coins', 'coin_price', 'priceCoins']) ?? null,
                validityDays: pickNum(p, ['validity_days', 'validityDays', 'validity']) ?? null,
                productCode: pickField(p, ['product_code', 'productCode']) || null,
                live: true
            })).filter((p) => p.id && p.coins != null);
            if (live.length === 0) return FALLBACK_STORE.map((p) => ({ ...p }));
            _productsCache = { at: now, items: live.map((p) => ({ ...p })) };
            return live.map((p) => ({ ...p }));
        } catch {
            return FALLBACK_STORE.map((p) => ({ ...p }));
        }
    }

    async getPacks() {
        return this.listRedeemables();
    }

    // রেফারেন্স স্টোর-দাম (মে 2026 গ্রাফিক) — লাইভ দাম নয় (আগের আচরণ অটুট)।
    listRedeemablesReference() {
        return (this.operator.referenceStore || []).map((p) => ({ ...p, live: false }));
    }

    // ——— রিডিম / কেনা (RE §5.4): purchase-with-coin ———
    async redeem(id) {
        this._requireTransport();
        const items = await this.listRedeemables();
        const item = items.find((p) => p.id === String(id));
        if (!item) {
            throw new RyzeApiError('UNKNOWN_PACK', `RYZE স্টোরে \`${id}\` পাওয়া যায়নি — আগে \`.rewards redeem ryze\` দিয়ে তালিকা দেখো।`);
        }
        // fail-closed: কয়েন-ব্যালেন্স না জেনে কেনা নয়; দামের চেয়ে কম থাকলে নয়।
        const balance = await this.getBalance();
        if (balance.coins == null) {
            throw new RyzeApiError('API_ERROR', 'কয়েন-ব্যালেন্স জানা যাচ্ছে না — ব্যালেন্স না জেনে রিডিম করা যাবে না।');
        }
        if (balance.coins < item.coins) {
            throw new RyzeApiError('INSUFFICIENT_COINS', `কয়েন কম আছে — ${item.label}-এর জন্য ${Number(item.coins).toLocaleString('en-US')} লাগবে, আছে ${Number(balance.coins).toLocaleString('en-US')} (আর ${(item.coins - balance.coins).toLocaleString('en-US')} লাগবে)।`);
        }
        rewardsLog('ryze', 'redeem', 'attempt', item.id, `coins=${item.coins}`);
        let out;
        try {
            out = await this._authed(async (s) => {
                const headers = authHeaders(s, s.deviceId || '');
                return this.http.call({
                    base: RYZE_BASE,
                    path: '/api/v1/purchase-with-coin',
                    method: 'POST',
                    headers,
                    // LIVE-UNVERIFIED: বডি-ফিল্ডের নাম লাইভে যাচাই বাকি (RE-তে
                    // মান হিসেবে নিশ্চিত: নম্বর + মোট দাম + অর্ডার-তালিকা)।
                    // G4: is_auto_renew: false স্পষ্টভাবে পাঠানো হয়
                    // (ডক §2.4-র বডি-আকৃতি) — auto-renew ON কেনা এই
                    // ইউনিটে নয় (D7 সিদ্ধান্তের পর); autoRenew ফিল্ডটাও
                    // রাখা হলো (দুটো বানানই LIVE-UNVERIFIED)।
                    body: {
                        msisdn: s.number,
                        total: item.coins,
                        orders: [{
                            id: item.id,
                            owner: 'LOYALTY',
                            productCode: item.productCode || item.id,
                            price: item.coins,
                            autoRenew: false,
                            is_auto_renew: false
                        }]
                    }
                });
            });
        } catch (err) {
            rewardsLog('ryze', 'redeem', 'fail', item.id, `code=${(err && err.code) || '?'}` + (err && err.networkKind ? ` kind=${err.networkKind}` : ''));
            throw err;
        }
        const data = unwrapData(out.json);
        rewardsLog('ryze', 'redeem', 'ok', item.id, `coins=${item.coins}`);
        return {
            ok: true,
            id: item.id,
            label: item.label,
            coins: item.coins,
            receipt: pickField(data, ['order_id', 'orderId', 'receipt', 'transaction_id']) || null
        };
    }

    async buyPack(id, _payFrom) {
        // RYZE-তে প্যাক কয়েন দিয়েই কেনা হয় (purchase-with-coin) — ৳
        // মেইন-ব্যালেন্স প্যাক-কেনা RYZE-তে নেই; buyPack তাই redeem-ই।
        return this.redeem(id);
    }

    // ——— ডেইলি ক্লাইম (RE §5.1 + §6) ———
    async claimDaily() {
        this._requireTransport();
        let session = await this._loadSession();
        // RE §4.3: মেয়াদ ≤২ ঘণ্টা বাকি থাকলে ক্লাইমের আগেই রিফ্রেশ —
        // ক্লাইমের মাঝখানে 401 এড়াতে (মাঝখানে 401 হলে পুরো ক্রম আবার
        // চালানো নিরাপদ নয় — কিছু ধাপ ইতিমধ্যে ক্লাইম হয়ে যেতে পারে)।
        if (session.expiresAt && Number(session.expiresAt) - Date.now() <= 2 * 60 * 60 * 1000) {
            try { session = await this.refreshSession(); } catch { /* পুরোনো টোকেন দিয়েই চেষ্টা — ধাপে 401 এলে নিচে SESSION_EXPIRED হবে */ }
        }
        const key = `claim::${this._accountKey(session.number)}`;
        try {
            return await inFlightGuard(key, async () => {
                return withAccountLock(this._accountKey(session.number), async () => {
                    return this._claimSequence(session);
                });
            });
        } catch (err) {
            // ক্লাইম-সীমায় 401 মানেই সেশন-মেয়াদোত্তীর্ণ (শিডিউলার স্লট লক করবে)।
            rewardsLog('ryze', 'claim', 'fail', maskMsisdn(session.number), `code=${(err && err.code) || '?'}`);
            if (err && err.code === 'AUTH_EXPIRED') throw sessionExpired();
            throw err;
        }
    }

    async _claimSequence(session) {
        const headers = authHeaders(session, session.deviceId || '');
        const steps = [];
        const coinsOf = (data) => pickNum(data, ['coins', 'points', 'amount', 'rewardAmount', 'reward_coins', 'earned']) || 0;
        rewardsLog('ryze', 'claim', 'start', maskMsisdn(session.number));

        // ধাপ ০: শুরুর কয়েন (গণনার ভিত্তি — RE §5.1 ধাপ ৬)।
        let initialCoins = null;
        try {
            const loy0 = await this.http.call({ base: RYZE_BASE, path: '/api/v1/loyalty/profile', method: 'GET', headers });
            initialCoins = pickNum(unwrapData(loy0.json), ['available_point', 'availablePoint', 'points', 'coins']);
        } catch { initialCoins = null; }
        await this.http.pace();

        // ধাপ ১: ডেইলি চেক-ইন দেখা।
        let streakDay = null;
        let checkinTarget = null; // G2: ৭-দিনের চক্রের লক্ষ্য (Day N/7 দেখাতে)।
        let checkinRules = [];
        try {
            const ci = await this.http.call({ base: RYZE_BASE, path: '/api/v1/campaigns/daily-checkin-gamification', method: 'GET', headers });
            const ciData = pickField(unwrapData(ci.json), ['daily_checkin_gamification_data', 'dailyCheckinGamificationData']) || unwrapData(ci.json);
            streakDay = pickNum(ciData, ['current_checkin_count', 'currentCheckinCount', 'streak_day', 'streakDay']);
            checkinTarget = pickNum(ciData, ['target_checkin_count', 'targetCheckinCount', 'target_checkin', 'target']);
            const rules = pickField(ciData, ['game_rules', 'gameRules', 'rules', 'games']) || [];
            if (Array.isArray(rules)) checkinRules = rules.map((r) => (typeof r === 'string' ? r : pickField(r, ['ruleName', 'rule_name', 'name']) || '')).filter(Boolean);
            steps.push({ step: 'checkin', ok: true });
        } catch (err) {
            steps.push({ step: 'checkin', ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) });
        }
        await this.http.pace();

        // ধাপ ২: পার্টনার টোকেন — না পেলে ক্লাইম ওই ধাপেই থামে (RE §5.1)।
        let partnerToken = null;
        try {
            const pt = await this.http.call({ base: RYZE_BASE, path: '/api/v1/tps/partner-tokens/onmobile-gamification', method: 'GET', headers });
            partnerToken = pickField(unwrapData(pt.json), ['partner_token', 'partnerToken', 'token']);
            if (!partnerToken) throw new Error('পার্টনার টোকেন আসেনি');
            steps.push({ step: 'partner-token', ok: true });
        } catch (err) {
            steps.push({ step: 'partner-token', ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) });
            throw new RyzeApiError('API_ERROR', 'Gamize পার্টনার টোকেন পাওয়া যায়নি — ক্লাইম থেমে গেছে, পরে আবার চেষ্টা করো।');
        }
        await this.http.pace();

        const gamizeHeaders = { ...baseHeaders(session.deviceId || ''), 'Authorization': `Bearer ${partnerToken}` };
        let stepCoins = 0;

        // ধাপ ৩: ডেইলি স্ট্রিক রিওয়ার্ড (Gamize)।
        try {
            const st = await this.http.call({
                base: GAMIZE_BASE,
                path: '/GamificationUserService/reward/get/daily/streak/reward?ruleName=daily_streak&rewardWon=true&lang=en',
                method: 'GET',
                headers: gamizeHeaders
            });
            const c = coinsOf(unwrapData(st.json));
            stepCoins += c;
            steps.push({ step: 'streak', ok: true, coins: c });
        } catch (err) {
            steps.push({ step: 'streak', ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) });
        }
        await this.http.pace();

        // ধাপ ৪: স্পিন-নিয়ম — একটা ব্যর্থ হলে বাকিগুলো চলে (RE §5.1)।
        const rules = [...new Set([...SPIN_RULES_DEFAULT, ...checkinRules])]
            .filter((r) => r && !SPIN_RULES_EXCLUDED.includes(r));
        for (const rule of rules) {
            try {
                // LIVE-UNVERIFIED: rule/reward কলের কোয়েরি-প্যারাম (ruleName)।
                const widget = await this.http.call({
                    base: GAMIZE_BASE,
                    path: `/GamificationUserService/reward/get/rule/reward?ruleName=${encodeURIComponent(rule)}&lang=en`,
                    method: 'GET',
                    headers: gamizeHeaders
                });
                const wData = unwrapData(widget.json);
                const spinsLeft = pickNum(wData, ['noOfSpinsLeft', 'spinsLeft', 'remainingSpins']);
                if (spinsLeft != null && spinsLeft <= 0) {
                    steps.push({ step: `spin:${rule}`, ok: true, coins: 0, note: 'স্পিন বাকি নেই' });
                    continue;
                }
                const rewardType = pickField(wData, ['rewardType', 'type']) || 'coins';
                const rewardCoins = coinsOf(wData);
                // LIVE-UNVERIFIED: activity বডি-আকৃতি — উইজেট-রেসপন্সের
                // পুরস্কার-তথ্যই ফিরিয়ে পাঠানো হয় (displayed → played → rewardwon)।
                const activityBody = { ruleName: rule, rewardType, coins: rewardCoins };
                await this.http.call({ base: GAMIZE_BASE, path: '/GamificationUserService/usertransaction/activity/displayed', method: 'POST', headers: gamizeHeaders, body: activityBody });
                await this.http.pace();
                await this.http.call({ base: GAMIZE_BASE, path: '/GamificationUserService/usertransaction/activity/played', method: 'POST', headers: gamizeHeaders, body: activityBody });
                await this.http.pace();
                const won = await this.http.call({ base: GAMIZE_BASE, path: '/GamificationUserService/usertransaction/activity/rewardwon', method: 'POST', headers: gamizeHeaders, body: activityBody });
                const c = coinsOf(unwrapData(won.json)) || rewardCoins;
                stepCoins += c;
                steps.push({ step: `spin:${rule}`, ok: true, coins: c });
            } catch (err) {
                steps.push({ step: `spin:${rule}`, ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) });
            }
            await this.http.pace();
        }

        // ধাপ ৫: টার্গেটেড ক্যাম্পেইন — প্রতিটা modality-তে দাবিযোগ্য
        // ক্যাম্পেইনে ক্লাইম (G1: refer-and-earn + rne-milestone)।
        // এক modality ব্যর্থ হলে অন্যটা চলে — পুরো ধাপ থামে না।
        for (const modality of TARGETED_MODALITIES) {
            try {
                const tc = await this.http.call({ base: RYZE_BASE, path: `/api/v1/campaigns/targeted-campaigns/modality/${modality}`, method: 'GET', headers });
                const tcData = unwrapData(tc.json);
                const campaigns = pickField(tcData, ['campaigns', 'list', 'items']) || (Array.isArray(tcData) ? tcData : []);
                for (const camp of (Array.isArray(campaigns) ? campaigns : [])) {
                    const claimable = pickField(camp, ['claimable', 'canClaim', 'eligible']);
                    if (claimable === false) continue;
                    try {
                        // LIVE-UNVERIFIED: claim বডি — ক্যাম্পেইন অবজেক্টের
                        // ফিল্ডগুলোই ফিরিয়ে পাঠানো হয়।
                        const claimBody = {
                            campaignCode: pickField(camp, ['campaign_code', 'campaignCode', 'code']),
                            rewardCode: pickField(camp, ['reward_code', 'rewardCode']),
                            msisdn: session.number,
                            productCode: pickField(camp, ['product_code', 'productCode']),
                            productId: pickField(camp, ['product_id', 'productId']),
                            slabId: pickField(camp, ['slab_id', 'slabId'])
                        };
                        const claimed = await this.http.call({ base: RYZE_BASE, path: '/api/v1/campaigns/targeted-campaigns/reward/claim', method: 'POST', headers, body: claimBody });
                        const c = coinsOf(unwrapData(claimed.json));
                        stepCoins += c;
                        steps.push({ step: 'targeted-campaign', ok: true, coins: c, modality });
                    } catch (err) {
                        steps.push({ step: 'targeted-campaign', ok: false, modality, error: String(err && err.message ? err.message : err).slice(0, 120) });
                    }
                    await this.http.pace();
                }
            } catch (err) {
                steps.push({ step: `targeted-campaigns:${modality}`, ok: false, error: String(err && err.message ? err.message : err).slice(0, 120) });
            }
            await this.http.pace();
        }

        // ধাপ ৬: চূড়ান্ত ব্যালেন্স — পাওয়া কয়েন = চূড়ান্ত − শুরু (RE §5.1)।
        let finalCoins = null;
        try {
            const loy1 = await this.http.call({ base: RYZE_BASE, path: '/api/v1/loyalty/profile', method: 'GET', headers });
            finalCoins = pickNum(unwrapData(loy1.json), ['available_point', 'availablePoint', 'points', 'coins']);
        } catch { finalCoins = null; }
        const amount = (initialCoins != null && finalCoins != null)
            ? Math.max(0, finalCoins - initialCoins)
            : stepCoins;
        // G5: শেষে এক লাইনে সারাংশ + ব্যর্থ ধাপগুলো (লাইভ-ডিবাগের জন্য)।
        rewardsLog('ryze', 'claim', 'done', maskMsisdn(session.number), `amount=${amount}`, streakDay != null ? `streakDay=${streakDay}` : 'streakDay=?', `failedSteps=${steps.filter((s) => !s.ok).length}`);
        for (const s of steps.filter((s) => !s.ok)) {
            rewardsLog('ryze', 'claim', 'step-fail', s.step, String(s.error || '').slice(0, 120));
        }
        return { amount, unit: 'কয়েন', streakDay, checkinTarget, balance: finalCoins, steps };
    }

    // লগআউট: লোকাল সেশন revoke — RE-তে সার্ভার-লগআউট এন্ডপয়েন্ট নেই,
    // তাই বানানো এন্ডপয়েন্ট ডাকা হয় না (সৎ সীমা)।
    async logout() {
        const userId = this._userId();
        if (!userId) throw sessionRequired();
        const existed = await vault.revokeAsync(userId, 'ryze');
        return { ok: true, revoked: existed, note: 'লোকাল সেশন মুছেছে — RYZE অ্যাপ থেকেও সেশন শেষ করে নিন।' };
    }
}

module.exports = { RyzeAdapter, FALLBACK_STORE, SPIN_RULES_DEFAULT, TARGETED_MODALITIES, PRODUCTS_CACHE_TTL_MS, _clearProductsCacheForTests };
