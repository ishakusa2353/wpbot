// lib/mayaHumanizer.js
// মানবিক মেসেজিং মিডলওয়্যার — PURE ফাংশন (কোনো socket I/O নেই)।
// ধারণা: kobie3717/baileys-antiban (MIT) — টাইপিং সিমুলেশন, Gaussian বিলম্ব,
// warm-up পেসিং। কোড সম্পূর্ণ নিজের; প্যারামিটারগুলো মায়ার §3 অ্যান্টি-ব্যান
// কাজের সঙ্গে মিলিয়ে সাজানো (৩০–৬০ মিনিট warm-up, token bucket, ৩০ সেকেন্ড
// cooldown)। মার্জের সময় main.js-এর send পথে বসবে — এই ফাইলে কোনো সকেট
// স্পর্শ করা হয় না, তাই ইউনিট টেস্টে পুরোপুরি নির্ধারণযোগ্য (randomFn ইনজেক্ট
// করা যায়)।

'use strict';

// ডিফল্ট কনফিগ — সব মান টিউনেবল; কোনো hardcode সিদ্ধান্ত লুকানো নেই।
const DEFAULT_HUMANIZER = Object.freeze({
    // টাইপিং গতি (অক্ষর/সেকেন্ড) — বাংলাসহ মিশ্র টেক্সটে ফোনে টাইপের স্বাভাবিক গতি।
    typingCpsMin: 4,
    typingCpsMax: 8,
    // পড়ার গতি (শব্দ/মিনিট) — ইনকামিং মেসেজ "পড়তে" যতক্ষণ লাগে।
    readWpmMin: 180,
    readWpmMax: 280,
    // এক মেসেজের আগে সর্বনিম্ন / সর্বোচ্চ বিলম্ব (ms)।
    minDelayMs: 800,
    maxDelayMs: 15000,
    // জিটার — বিলম্বের ওপর ± অনুপাত (রোবটিক সমান ব্যবধান ভাঙতে)।
    jitterRatio: 0.25,
    // Warm-up — নতুন সেশনে এই সময় পর্যন্ত ধীরে (বেশি বিলম্ব)।
    warmupMs: 30 * 60 * 1000,
    // সেশন একদম নতুন হলে বিলম্বের গুণক (১.৮ গুণ → ১.০ গুণে নামে)।
    warmupSlowdownMax: 1.8,
    // Pacer — টানা পাঠানোর ব্যবধান।
    pacerMinIntervalMs: 1200,
    pacerBurst: 3,
    pacerRefillMs: 2500,
    pacerCooldownMs: 30000
});

// Box-Muller: N(0,1) গসিয়ান নমুনা। randomFn ইনজেক্ট করা যায় (টেস্টে নির্ধারণযোগ্য)।
function gaussianRandom(randomFn = Math.random) {
    const r = typeof randomFn === 'function' ? randomFn : Math.random;
    let u = 0;
    let v = 0;
    // u = 0 হলে log(0) = -Infinity এড়াতে আবার নেওয়া হয়।
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

// গসিয়ান বিলম্ব: গড় mean, ছড়ানো stddev, [min, max]-এ ক্ল্যাম্প।
function gaussianDelay(mean, stddev, min, max, randomFn = Math.random) {
    const m = Number(mean);
    const s = Math.max(0, Number(stddev) || 0);
    const lo = Number(min);
    const hi = Number(max);
    if (!Number.isFinite(m)) return Number.isFinite(lo) ? lo : 0;
    if (!Number.isFinite(hi) || hi <= lo) return Math.max(lo, 0);
    const sample = m + gaussianRandom(randomFn) * s;
    return Math.round(Math.min(hi, Math.max(lo, sample)));
}

// জিটার: মানের ওপর ±ratio এলোমেলো ওঠানামা। ফলাফল কখনো ঋণাত্মক হয় না।
function jitter(value, ratio = DEFAULT_HUMANIZER.jitterRatio, randomFn = Math.random) {
    const v = Math.max(0, Number(value) || 0);
    const rt = Math.min(1, Math.max(0, Number(ratio) || 0));
    const r = typeof randomFn === 'function' ? randomFn : Math.random;
    return Math.round(v * (1 + (r() * 2 - 1) * rt));
}

// টাইপিং বিলম্ব (ms): টেক্সট যত লম্বা, টাইপ করতে তত সময়।
// charsPerSecondMin/Max দিয়ে গতি বদলানো যায়; ফলাফল সবসময় [0, maxDelayMs]-এ।
function typingDelayMs(text, opts = {}) {
    const cfg = { ...DEFAULT_HUMANIZER, ...opts };
    const len = String(text || '').length;
    if (len <= 0) return 0;
    const cpsMin = Math.max(0.5, Number(cfg.typingCpsMin) || DEFAULT_HUMANIZER.typingCpsMin);
    const cpsMax = Math.max(cpsMin, Number(cfg.typingCpsMax) || DEFAULT_HUMANIZER.typingCpsMax);
    const meanMs = (len / ((cpsMin + cpsMax) / 2)) * 1000;
    const spanMs = (len / cpsMin - len / cpsMax) * 1000;
    return gaussianDelay(meanMs, spanMs / 4, 0, Number(cfg.maxDelayMs) || DEFAULT_HUMANIZER.maxDelayMs);
}

// পড়ার বিলম্ব (ms): ইনকামিং মেসেজ পড়তে যতক্ষণ লাগে (শব্দ ≈ ৫ অক্ষর + স্পেস)।
function readDelayMs(text, opts = {}) {
    const cfg = { ...DEFAULT_HUMANIZER, ...opts };
    const len = String(text || '').length;
    if (len <= 0) return 0;
    const words = Math.max(1, Math.ceil(len / 6));
    const wpmMin = Math.max(30, Number(cfg.readWpmMin) || DEFAULT_HUMANIZER.readWpmMin);
    const wpmMax = Math.max(wpmMin, Number(cfg.readWpmMax) || DEFAULT_HUMANIZER.readWpmMax);
    const meanMs = (words / ((wpmMin + wpmMax) / 2)) * 60000;
    const spanMs = (words / wpmMin - words / wpmMax) * 60000;
    return gaussianDelay(meanMs, spanMs / 4, 0, Number(cfg.maxDelayMs) || DEFAULT_HUMANIZER.maxDelayMs);
}

// Warm-up গুণক: সেশন নতুন হলে ১.৮ → warmupMs পরে ১.০ (একটানা নামে)।
function warmupDelayMultiplier(sessionAgeMs, opts = {}) {
    const cfg = { ...DEFAULT_HUMANIZER, ...opts };
    const age = Math.max(0, Number(sessionAgeMs) || 0);
    const warmup = Math.max(1, Number(cfg.warmupMs) || DEFAULT_HUMANIZER.warmupMs);
    const max = Math.max(1, Number(cfg.warmupSlowdownMax) || DEFAULT_HUMANIZER.warmupSlowdownMax);
    if (age >= warmup) return 1;
    const progress = age / warmup; // ০ → ১
    return max - (max - 1) * progress;
}

// মোট প্রি-সেন্ড বিলম্ব (ms): পড়া + টাইপ + warm-up ধীরতা + জিটার,
// [minDelayMs, maxDelayMs]-এ ক্ল্যাম্প। সেন্ডের আগে await sleep(delay) করার জন্য।
function humanizedDelay({ text = '', incomingText = '', sessionAgeMs = 0, opts = {}, randomFn = Math.random } = {}) {
    const cfg = { ...DEFAULT_HUMANIZER, ...opts };
    const read = readDelayMs(incomingText, cfg);
    const type = typingDelayMs(text, cfg);
    const combined = (read + type) * warmupDelayMultiplier(sessionAgeMs, cfg);
    const jittered = jitter(combined, cfg.jitterRatio, randomFn);
    const lo = Math.max(0, Number(cfg.minDelayMs) || 0);
    const hi = Math.max(lo, Number(cfg.maxDelayMs) || DEFAULT_HUMANIZER.maxDelayMs);
    return Math.round(Math.min(hi, Math.max(lo, jittered)));
}

// টোকেন-বাকেট পেসার — টানা মেসেজের হার সীমাবদ্ধ করে (কোনো I/O নেই; now ইনজেক্ট করা যায়)।
// allow(nowMs) → { allowed: boolean, waitMs: number }।
// burst টোকেন দিয়ে শুরু; প্রতি refillMs-এ ১ টোকেন ফেরে (সর্বোচ্চ burst)।
// টানা cooldownMs ধরে কোনো সেন্ড না হলে বাকেট আবার পূর্ণ হয় (৩০ সেকেন্ড কুলডাউন)।
function createSendPacer(opts = {}) {
    const cfg = { ...DEFAULT_HUMANIZER, ...opts };
    const burst = Math.max(1, Math.floor(Number(cfg.pacerBurst) || DEFAULT_HUMANIZER.pacerBurst));
    const refillMs = Math.max(100, Number(cfg.pacerRefillMs) || DEFAULT_HUMANIZER.pacerRefillMs);
    const minIntervalMs = Math.max(0, Number(cfg.pacerMinIntervalMs) || 0);
    const cooldownMs = Math.max(0, Number(cfg.pacerCooldownMs) || 0);
    let tokens = burst;
    let lastRefill = null;
    let lastSend = null;

    function refill(now) {
        if (lastRefill === null) { lastRefill = now; return; }
        if (cooldownMs > 0 && lastSend !== null && now - lastSend >= cooldownMs) {
            tokens = burst;
            lastRefill = now;
            return;
        }
        const elapsed = now - lastRefill;
        if (elapsed >= refillMs) {
            const gained = Math.floor(elapsed / refillMs);
            tokens = Math.min(burst, tokens + gained);
            lastRefill += gained * refillMs;
        }
    }

    return {
        allow(nowMs) {
            const now = Number(nowMs);
            if (!Number.isFinite(now)) return { allowed: false, waitMs: refillMs };
            refill(now);
            if (lastSend !== null && now - lastSend < minIntervalMs) {
                return { allowed: false, waitMs: minIntervalMs - (now - lastSend) };
            }
            if (tokens <= 0) {
                const wait = Math.max(refillMs - (now - lastRefill), 0);
                return { allowed: false, waitMs: wait };
            }
            tokens -= 1;
            lastSend = now;
            return { allowed: true, waitMs: 0 };
        },
        reset() {
            tokens = burst;
            lastRefill = null;
            lastSend = null;
        },
        // টেস্ট/ডায়াগনস্টিকের জন্য শুধু পড়া।
        state() {
            return { tokens, burst, refillMs, minIntervalMs, cooldownMs };
        }
    };
}

module.exports = {
    DEFAULT_HUMANIZER,
    gaussianRandom,
    gaussianDelay,
    jitter,
    typingDelayMs,
    readDelayMs,
    warmupDelayMultiplier,
    humanizedDelay,
    createSendPacer
};
