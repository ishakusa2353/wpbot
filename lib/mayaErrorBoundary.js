'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 — Error Boundary (Stage 3 Phase A, A4)
 *
 * প্লাগইন / টুল চালানোর সুরক্ষা-বলয় (plan §3.1 N-4, §3.4, §5 PA-4, §5 PA-10)।
 *
 * চুক্তি:
 *  - runIsolated(fn, { name, timeoutMs, tenantId }) -> { ok:true, value }
 *    বা { ok:false, error } — কখনো throw নয়। fn-এর ভেতরের যেকোনো throw
 *    বা timeout এখানেই { ok:false, error } হয়ে ফেরে; হোস্ট বাঁচে।
 *  - per-tool timeout ডিফল্ট 30s — dispatch-এর withTimeout 60s-এর ভেতরে
 *    (PA-4): boundary-র timeout আগে ফায়ার করে, dispatch-এর timeout
 *    কখনো ছোঁয়া যায় না। timeoutMs 60s-এর বেশি দেওয়া যায় না (clamp)।
 *  - failure ledger (in-memory): name -> { count, firstAt, lastAt, lastError }।
 *    3-বার-ফেল হলে auto-disable — isDisabled(name) 3rd failure থেকে true।
 *  - ledger-ই সত্যের উৎস — selfHealer-এ report করা হয় না (PA-10:
 *    selfHealer-এ reportError API নেই; Phase F heartbeat ledger থেকে পড়বে)।
 *
 * Dependency: কোনোটি নয় (শুধু Node বিল্ট-ইন) — load-order cycle নেই।
 */

// Dispatch-এর withTimeout সীমা (main.js NORMAL_JOB_TIMEOUT_MS = 60s)।
// Boundary timeout এর ভেতরে থাকতে হবে (PA-4) — এর বেশি চাইলে clamp হয়।
const DEFAULT_TIMEOUT_MS = 30 * 1000;
const MAX_TIMEOUT_MS = 60 * 1000;

// কতবার ফেল করলে প্লাগইন auto-disable হবে (D-3 warnLimit 3-এর সাথে মিলিয়ে)।
const DISABLE_AFTER_FAILURES = 3;

// name -> { count, firstAt, lastAt, lastError } (in-memory মাত্র)।
const _ledger = new Map();

function _key(name) {
    return String(name || 'unknown');
}

function _errorMessage(error) {
    if (error instanceof Error) return error.message || String(error);
    return String(error ?? 'unknown error');
}

/**
 * timeoutMs-কে বৈধ সীমায় আনা: সংখ্যা না হলে / <= 0 হলে ডিফল্ট 30s;
 * 60s-এর বেশি হলে 60s-এ clamp (dispatch-সীমার ভেতরে থাকতে হবে)।
 */
function clampTimeoutMs(timeoutMs) {
    const n = Number(timeoutMs);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
    return Math.min(n, MAX_TIMEOUT_MS);
}

// ---------------------------------------------------------------------------
// U1-3 (W10) — failure listener hook: recordFailure-এ additive, guarded।
// Reporter (lib/mayaErrorReporter.js) connectBoundaryListener() দিয়ে
// onBoundaryFailure-কে বসায়; count===3 (auto-disable) হলে 1টি রিপোর্ট
// যায়। Listener কখনো boundary-কে মারতে পারে না — guarded-call, আর
// listener-এর promise reject হলে ধরে ফেলা হয় (unhandled rejection নয়)।
// ---------------------------------------------------------------------------
let _failureListener = null;

function setFailureListener(fn) {
    try {
        _failureListener = (typeof fn === 'function') ? fn : null;
        return true;
    } catch (_) {
        return false;
    }
}

function _notifyFailureListener(key, entry) {
    try {
        const fn = _failureListener;
        if (typeof fn !== 'function') return;
        const r = fn({ name: key, count: entry.count, lastError: entry.lastError });
        if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (_) {
        // Listener-এর throw কখনো recordFailure-কে মারবে না।
    }
}

/**
 * একটি ব্যর্থতা ledger-এ গোনা। throw করে না — ledger লেখা কখনো
 * caller-কে মারবে না। আপডেট হওয়া এন্ট্রি ফেরত দেয়।
 */
function recordFailure(name, error) {
    try {
        const key = _key(name);
        const now = Date.now();
        const prev = _ledger.get(key);
        const entry = {
            count: (prev ? prev.count : 0) + 1,
            firstAt: prev ? prev.firstAt : now,
            lastAt: now,
            lastError: _errorMessage(error).slice(0, 200)
        };
        _ledger.set(key, entry);
        _notifyFailureListener(key, entry);
        return { ...entry };
    } catch {
        return null;
    }
}

/**
 * নামটি auto-disable হয়েছে কি না — 3rd failure থেকে true।
 */
function isDisabled(name) {
    const entry = _ledger.get(_key(name));
    return Boolean(entry && entry.count >= DISABLE_AFTER_FAILURES);
}

/**
 * Failure ledger-এর কপি (name -> { count, firstAt, lastAt, lastError })।
 * বাইরের কোড এতে হাত দিলে ভেতরের ledger বদলায় না।
 */
function getFailureLedger() {
    const out = Object.create(null);
    for (const [name, entry] of _ledger) out[name] = { ...entry };
    return out;
}

/** Tests only: ledger খালি করা। */
function resetForTests() {
    _ledger.clear();
}

/**
 * fn-কে সুরক্ষিতভাবে চালানো — কখনো throw নয়।
 *
 *  - fn sync মান ফেরত দিলেও চলে, promise ফেরত দিলেও চলে।
 *  - timeoutMs-এর মধ্যে শেষ না হলে { ok:false, error: Error('timeout ...') }।
 *    (দেরিতে শেষ হওয়া fn-এর ফলাফল ফেলে দেওয়া হয় — race-এর হ্যান্ডলার
 *    লাগানো থাকে বলে দেরিতে reject হলেও unhandled rejection হয় না।)
 *  - fn ফাংশন না হলে { ok:false } — throw নয়।
 */
async function runIsolated(fn, { name = 'unknown', timeoutMs = DEFAULT_TIMEOUT_MS, tenantId } = {}) {
    const key = _key(name);
    void tenantId; // ভবিষ্যৎ per-tenant ledger-এর জন্য রাখা; আজ শুধু name-এ গোনা হয়।
    if (typeof fn !== 'function') {
        const err = new Error('runIsolated requires a function');
        recordFailure(key, err);
        return { ok: false, error: err };
    }
    const limit = clampTimeoutMs(timeoutMs);
    let timer = null;
    try {
        const value = await Promise.race([
            Promise.resolve().then(fn),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`timeout after ${limit}ms`)), limit);
                if (timer.unref) timer.unref();
            })
        ]);
        return { ok: true, value };
    } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        recordFailure(key, error);
        return { ok: false, error };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

module.exports = {
    runIsolated,
    recordFailure,
    isDisabled,
    getFailureLedger,
    resetForTests,
    setFailureListener,
    clampTimeoutMs,
    DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
    DISABLE_AFTER_FAILURES
};
