'use strict';
/**
 * PRIME MONIR • Maya — RYZE অ্যাডাপ্টার (payload 89) — HTTP ক্লায়েন্ট।
 *
 * মায়ার নিজের অরিজিনাল Node.js কোড — FORIDUL-এর Python সোর্সের এক লাইন
 * কোডও নেওয়া হয়নি (লাইসেন্স নেই → পথ C, আইডিয়া-অনলি)। এই ফাইলে যা
 * আছে তা RE রিপোর্ট (RYZE-SOURCE-RE-ANALYSIS-2026-12-06.md §4–§6) থেকে
 * পাওয়া API-ফ্লো: এন্ডপয়েন্ট-পাথ, হেডার, OTP/টোকেন ফ্লো, ক্লাইম ক্রম,
 * রিট্রাই/রেট-লিমিট নিয়ম — নিজের ভাষায়, নিজের কোডে নতুন করে লেখা।
 *
 * সততার নিয়ম:
 *  - এন্ডপয়েন্ট-পাথ + হেডার-নাম RE-তে প্রমাণিত (reachability HTTP 200
 *    যাচাইকৃত)। রেসপন্স-ফিল্ডের নাম/মান + কিছু বডি-ফিল্ডের নাম RE-তে
 *    নিশ্চিত নয় — সেগুলো `LIVE-UNVERIFIED` চিহ্নসহ, lenient পার্সিং
 *    (একাধিক সম্ভাব্য নাম চেষ্টা করা হয়); চূড়ান্ত প্রমাণ লাইভ টেস্টে
 *    (Prime-র নিজের RYZE SIM) — এই বিল্ডে কোনো লাইভ কল নেই।
 *  - টোকেন/OTP কখনো লগে যায় না; নম্বর লগে গেলে শুধু শেষ ৪ ডিজিট।
 *  - কুকি: এই ক্লায়েন্ট কোনো কুকি স্টোর/পাঠায় না (থ্রেড-লোকাল সেশন
 *    + সব কুকি ব্লক — RE §8 প্যাটার্ন)। Node-র fetch এমনিতেই কুকি
 *    জার রাখে না; `credentials` কখনো পাঠানো হয় না।
 *  - OTP টোকেন শুধু in-memory (৫ মিনিট TTL, one-shot) — কখনো ডিস্কে/
 *    ভল্টে/লগে নয়। রিস্টার্ট হলে হারায় — নতুন OTP নিতে হয়।
 */

const crypto = require('node:crypto');

const RYZE_BASE = 'https://ryzeapi.ryze.live';
const GAMIZE_BASE = 'https://api.gamize.com';

// RE §4.1 — অ্যাপ-ছদ্মবেশ (হেডার)। ভার্সন-পিন: বট 2.18.0 সাজে, Play
// Store অ্যাপ v2.19.0 — পিন + হেলথ-চেক লাগবে (অ্যাপ আপডেটে হেডার/
// এন্ডপয়েন্ট বদলাতে পারে; লাইভে ভার্সন-এরর এলে এই পিনই প্রথম সন্দেহ)।
const APP_USER_AGENT = 'Ryze-release/android/2.18.0';
const APP_VERSION_CODE = '218000';
const APP_VERSION_PIN = '2.18.0';

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_429_WAIT_MS = 8000; // RE §8: Retry-After মানা, সর্বোচ্চ ৮ সেকেন্ড
const MAX_RETRIES_5XX = 2; // RE §8: 500/502/503/504-তে সীমিত রিট্রাই
const RETRY_BACKOFF_MS = [1500, 3000, 6000];
const OTP_COOLDOWN_MS = 45 * 1000; // RE §4.2: ৪৫ সেকেন্ড কুলডাউন
const OTP_MAX_PER_WINDOW = 8; // RE §4.2: ১৫ মিনিটে সর্বোচ্চ ৮ বার
const OTP_WINDOW_MS = 15 * 60 * 1000;
const OTP_TOKEN_TTL_MS = 5 * 60 * 1000;
const PACER_MS = 1600; // RE §6: কলের মাঝে ≥১.৬ সেকেন্ড গ্যাপ (ব্যাচ-পেসার)

class RyzeApiError extends Error {
    constructor(code, message, extra) {
        super(message);
        this.name = 'RyzeApiError';
        this.code = code;
        if (extra && typeof extra === 'object') Object.assign(this, extra);
    }
}

// ——— নম্বর: 880-ফরম্যাট (RE §4.1) ———
function normalizeRyzeNumber(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function isValidRyzeNumber(raw) {
    const n = normalizeRyzeNumber(raw);
    return n.startsWith('8801') && n.length === 13;
}

// লগে শুধু শেষ ৪ ডিজিট — পুরো নম্বর কখনো লগে যায় না (RE §8)।
function maskMsisdn(msisdn) {
    const d = String(msisdn || '');
    if (d.length <= 4) return '••••';
    return `${d.slice(0, 4)}••••••${d.slice(-4)}`;
}

function baseHeaders(deviceId) {
    return {
        'User-Agent': APP_USER_AGENT,
        'X-Platform-Name': 'android',
        'X-Version-Code': APP_VERSION_CODE,
        'X-Country-Code': '88',
        'X-Device-Id': String(deviceId || ''),
        'Accept-Language': 'en',
        'Accept': 'application/json',
        'Content-Type': 'application/json'
    };
}

function authHeaders(session, deviceId) {
    return {
        ...baseHeaders(deviceId),
        'Authorization': `Bearer ${session.token}`,
        'X-Msisdn': String(session.number || ''),
        'X-user-id': String(session.number || '')
    };
}

// Lenient পার্সিং — রেসপন্স-ফিল্ডের নাম লাইভে যাচাই বাকি
// (LIVE-UNVERIFIED): একাধিক সম্ভাব্য নাম চেষ্টা করা হয়।
function pickField(obj, names) {
    if (!obj || typeof obj !== 'object') return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function pickNum(obj, names) {
    const v = pickField(obj, names);
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
}

function unwrapData(json) {
    if (!json || typeof json !== 'object') return {};
    if (json.data && typeof json.data === 'object') return json.data;
    return json;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ——— [REWARDS] লগ (G5, payload 91) ———
// Railway লগে rewards-হ্যান্ডলারের কোনো চিহ্ন ছিল না (2026-12-06 18:43
// send-otp ব্যর্থতায় কারণ দেখা যায়নি) — তাই OTP/ক্লাইম/কেনার
// attempt/ok/fail এখন এই ট্যাগে লগ হয়। OTP ভ্যালু, পুরো নম্বর,
// টোকেন কখনো এখানে আসে না — নম্বর এলে শুধু মাস্কড (maskMsisdn)।
function rewardsLog(...parts) {
    try { console.log('[REWARDS]', ...parts); } catch {}
}

// ——— নেটওয়ার্ক এররের kind (G6, payload 91) ———
// fetch-throw-এর আসল কারণ Node-র TypeError-এর `cause`-এ থাকে
// (code: ENOTFOUND/ECONNRESET/ETIMEDOUT), টাইমআউটে AbortError।
// kind ইউজার-মেসেজে + এরর অবজেক্টে (networkKind) যায় — generic
// "নেট/সার্ভার" নয়। রিট্রাই আচরণ আগের মতোই (5xx-এর মতো সর্বোচ্চ
// ২ বার, backoff [1500, 3000, 6000]ms) — RYZE/33-এ পরীক্ষিত।
function classifyNetworkError(err) {
    const cause = (err && err.cause) || err || {};
    const code = String((cause && cause.code) || (err && err.code) || '');
    const name = String((err && err.name) || (cause && cause.name) || '');
    if (name === 'AbortError' || code === 'ABORT_ERR' || code === '20') return { kind: 'timeout', label: 'টাইমআউট (৩০ সেকেন্ড)' };
    if (code === 'ETIMEDOUT') return { kind: 'timeout', label: 'টাইমআউট' };
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENOTFOUND_DNS') return { kind: 'dns', label: 'DNS — সার্ভারের ঠিকানা মেলেনি' };
    if (code === 'ECONNREFUSED') return { kind: 'refused', label: 'কানেকশন প্রত্যাখ্যাত' };
    if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ECONNABORTED') return { kind: 'reset', label: 'কানেকশন মাঝপথে বন্ধ' };
    if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return { kind: 'unreachable', label: 'সার্ভারে রুট নেই' };
    if (code === 'CERT_HAS_EXPIRED' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code.indexOf('CERT_') === 0) return { kind: 'tls', label: 'TLS/সার্টিফিকেট এরর' };
    return { kind: 'network', label: 'নেটওয়ার্ক এরর' };
}

// ——— in-memory স্টেট (প্রসেস-মাত্র; রিস্টার্টে হারায়) ———
const _otpTokens = new Map(); // number → { otpToken, deviceId, expiresAt }
const _otpAttempts = new Map(); // key(user::number) → { lastAt, times: [ts] }
const _locks = new Map(); // key → promise chain (per-account lock)
const _inFlight = new Map(); // key → promise (একসাথে একটাই অপারেশন)

function _clearStateForTests() {
    _otpTokens.clear();
    _otpAttempts.clear();
    _locks.clear();
    _inFlight.clear();
}

// OTP রেট-লিমিট (RE §4.2): প্রতি (ইউজার, নম্বর) ৪৫s কুলডাউন + ১৫ মিনিটে ৮ বার।
function checkOtpRateLimit(key, nowTs) {
    const now = nowTs || Date.now();
    const rec = _otpAttempts.get(key);
    if (!rec) return { ok: true };
    if (now - rec.lastAt < OTP_COOLDOWN_MS) {
        const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - rec.lastAt)) / 1000);
        return { ok: false, reason: `OTP ${waitSec} সেকেন্ড পর আবার চাওয়া যাবে (৪৫ সেকেন্ড কুলডাউন)।`, retryAfterSec: waitSec };
    }
    const recent = (rec.times || []).filter((t) => now - t < OTP_WINDOW_MS);
    if (recent.length >= OTP_MAX_PER_WINDOW) {
        return { ok: false, reason: '১৫ মিনিটে ৮ বার OTP চাওয়া হয়ে গেছে — একটু পরে আবার চেষ্টা করো।', retryAfterSec: null };
    }
    return { ok: true };
}

function noteOtpAttempt(key, nowTs) {
    const now = nowTs || Date.now();
    const rec = _otpAttempts.get(key) || { lastAt: 0, times: [] };
    rec.lastAt = now;
    rec.times = [...(rec.times || []).filter((t) => now - t < OTP_WINDOW_MS), now];
    _otpAttempts.set(key, rec);
}

// সার্ভার-ডিসপ্যাচ ব্যর্থ হলে চেষ্টাটা হিসাব থেকে ফেরত (RE §4.2 rollback)।
function rollbackOtpAttempt(key) {
    const rec = _otpAttempts.get(key);
    if (!rec) return;
    rec.times = (rec.times || []).slice(0, -1);
    if (rec.times.length === 0) _otpAttempts.delete(key);
    else _otpAttempts.set(key, rec);
}

function storeOtpToken(number, otpToken, deviceId, nowTs) {
    const now = nowTs || Date.now();
    _otpTokens.set(String(number), { otpToken: String(otpToken), deviceId: String(deviceId || ''), expiresAt: now + OTP_TOKEN_TTL_MS });
}

// One-shot: নিলেই মুছে যায় (OTP টোকেন একবারই ব্যবহার হয়)।
function takeOtpToken(number, nowTs) {
    const now = nowTs || Date.now();
    const rec = _otpTokens.get(String(number));
    if (!rec) return null;
    _otpTokens.delete(String(number));
    if (rec.expiresAt <= now) return { expired: true };
    return rec;
}

function withAccountLock(key, fn) {
    const prev = _locks.get(key) || Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    _locks.set(key, run.catch(() => {}));
    run.catch(() => {}).finally(() => {
        if (_locks.get(key) === run.catch(() => {})) { /* chain moves on */ }
    });
    return run;
}

function inFlightGuard(key, fn) {
    if (_inFlight.has(key)) {
        throw new RyzeApiError('IN_FLIGHT', 'এই নম্বরের একটা কাজ ইতিমধ্যে চলছে — শেষ হলে আবার চেষ্টা করো।');
    }
    const p = (async () => fn())();
    _inFlight.set(key, p);
    return p.finally(() => { if (_inFlight.get(key) === p) _inFlight.delete(key); });
}

// ——— HTTP ———
async function httpJson(opts) {
    const {
        fetchFn, base, path: urlPath, method = 'GET', headers = {},
        body = undefined, timeoutMs = DEFAULT_TIMEOUT_MS, sleepFn
    } = opts;
    const doSleep = typeof sleepFn === 'function' ? sleepFn : sleep;
    if (typeof fetchFn !== 'function') {
        throw new RyzeApiError('NO_TRANSPORT', 'লাইভ নেটওয়ার্ক চালু নয় — এই কল কমান্ড স্তর থেকে আসতে হবে (liveNetwork)।');
    }
    const url = `${String(base).replace(/\/+$/, '')}${urlPath}`;
    let lastErr = null;
    for (let attempt = 0; attempt <= MAX_RETRIES_5XX; attempt++) {
        let res;
        let timer = null;
        try {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            if (ctrl) timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs);
            res = await fetchFn(url, {
                method,
                headers: { ...headers },
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: ctrl ? ctrl.signal : undefined
            });
        } catch (e) {
            if (timer) clearTimeout(timer);
            // G6: fetch-throw-ও 5xx-এর মতো রিট্রাই হয় (আগের আচরণ);
            // শেষ চেষ্টায় kind-সহ এরর + [REWARDS] লগ (G5)।
            const { kind, label } = classifyNetworkError(e);
            lastErr = new RyzeApiError('NETWORK', `RYZE সার্ভারে পৌঁছানো যাচ্ছে না (${method} ${urlPath} — ${label}) — নেট/সার্ভার দেখে আবার চেষ্টা করো।`, { networkKind: kind });
            if (attempt < MAX_RETRIES_5XX) { await doSleep(RETRY_BACKOFF_MS[attempt] || 1500); continue; }
            rewardsLog('network-fail', method, urlPath, `kind=${kind}`, `attempts=${attempt + 1}`);
            throw lastErr;
        }
        if (timer) clearTimeout(timer);
        const status = res.status;
        let json = {};
        try { const t = await res.text(); json = t ? JSON.parse(t) : {}; } catch { json = {}; }
        if (status === 429) {
            const ra = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : (res.headers && res.headers['retry-after'])) || 0;
            const waitMs = Math.min(Math.max(ra * 1000, 1000), MAX_429_WAIT_MS);
            if (attempt < MAX_RETRIES_5XX) { await doSleep(waitMs); continue; }
            throw new RyzeApiError('RATE_LIMITED', 'RYZE সার্ভার ব্যস্ত বলেছে (429) — একটু পরে আবার চেষ্টা করো।', { status });
        }
        if ([500, 502, 503, 504].includes(status)) {
            lastErr = new RyzeApiError('SERVER_ERROR', `RYZE সার্ভার এরর (${status}) — একটু পরে আবার চেষ্টা করো।`, { status });
            if (attempt < MAX_RETRIES_5XX) { await doSleep(RETRY_BACKOFF_MS[attempt] || 1500); continue; }
            throw lastErr;
        }
        if (status === 401 || isAuthErrorBody(json)) {
            throw new RyzeApiError('AUTH_EXPIRED', 'RYZE সেশন শেষ হয়েছে — আবার লগইন করো।', { status });
        }
        if (status < 200 || status >= 300) {
            const code = pickField(json, ['code', 'error_code', 'errorCode']);
            const msg = pickField(json, ['message', 'error', 'msg']);
            throw new RyzeApiError('API_ERROR', `RYZE এরর (${status}${code ? ` / ${code}` : ''})${msg ? ` — ${String(msg).slice(0, 120)}` : ''}।`, { status });
        }
        return { status, json };
    }
    throw lastErr || new RyzeApiError('NETWORK', 'RYZE সার্ভারে পৌঁছানো যাচ্ছে না।');
}

function isAuthErrorBody(json) {
    if (!json || typeof json !== 'object') return false;
    const code = String(pickField(json, ['code', 'error_code', 'errorCode']) || '');
    if (code === 'AUTH_1002' || code === 'AUTH_1003') return true;
    const msg = String(pickField(json, ['message', 'error', 'msg']) || '').toLowerCase();
    return /token (invalid|expired)|unauthorized/.test(msg);
}

function createRyzeHttp(deps = {}) {
    const fetchFn = deps.fetchFn || (deps.liveNetwork === true && typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
    const sleepFn = typeof deps.sleepFn === 'function' ? deps.sleepFn : sleep;
    const pacerMs = deps.pacerMs != null ? Number(deps.pacerMs) : PACER_MS;

    async function call(callOpts) {
        return httpJson({ fetchFn, sleepFn, ...callOpts });
    }
    // ক্লাইম-ধাপের মাঝে পেসার (RE §6: ≥১.৬s গ্যাপ) — টেস্টে pacerMs=0।
    async function pace() { if (pacerMs > 0) await sleepFn(pacerMs); }

    return { call, pace, fetchFn, pacerMs };
}

module.exports = {
    RYZE_BASE,
    GAMIZE_BASE,
    APP_USER_AGENT,
    APP_VERSION_CODE,
    APP_VERSION_PIN,
    DEFAULT_TIMEOUT_MS,
    MAX_429_WAIT_MS,
    MAX_RETRIES_5XX,
    OTP_COOLDOWN_MS,
    OTP_MAX_PER_WINDOW,
    OTP_WINDOW_MS,
    OTP_TOKEN_TTL_MS,
    PACER_MS,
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
    httpJson,
    isAuthErrorBody,
    classifyNetworkError,
    rewardsLog,
    checkOtpRateLimit,
    noteOtpAttempt,
    rollbackOtpAttempt,
    storeOtpToken,
    takeOtpToken,
    withAccountLock,
    inFlightGuard,
    _clearStateForTests
};
