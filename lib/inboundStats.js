'use strict';
/**
 * v8.0 U16 A1.8 — inbound-drop visibility.
 *
 * Live 2026-12-03 18:21: MSk-এর `.apk lite` বটে পৌঁছায়নি — লগে কোনো
 * লাইন নেই, ১৭ সেকেন্ডের সম্পূর্ণ নীরবতা। ডেলিভারি/কানেকশন গ্যাপ না
 * permission/mode — কিন্তু প্রমাণ করার মতো লগে কিছুই ছিল না। এই
 * মডিউলটি visibility দেয়, ট্রান্সপোর্ট ঠিক করে না (ট্রান্সপোর্ট
 * গ্যাপটা Baileys/কানেকশনের; এই ডিজাইন সেটা বন্ধ করার দাবি করে না):
 *   - প্রতিটি undecryptable inbound মেসেজ WARN লগ (chat JID + id +
 *     ts — কনটেন্ট নয়) + ড্রপ-কাউন্টার।
 *   - সকেট-গ্যাপ উইন্ডো (disconnect/reconnect, টাইমস্ট্যাম্প-সহ)।
 *   - `.dash`-এর জন্য ঘণ্টা-ভিত্তিক received/dropped কাউন্ট।
 * Pure + unit-testable; index.js-এর _primeUpsertHandler (swallow
 * point: `if (!mek?.message) continue;`) ও _primeConnHandler থেকে
 * কল করা হয়। মেমরিতে মাত্র — কোনো ডিস্ক লেখা নয়।
 */
const MAX_GAPS = 10;

const state = {
    // ঘণ্টা-ভিত্তিক কাউন্ট (ঘণ্টা-বাকেট: YYYY-MM-DDTHH)।
    hourBucket: null,
    hourReceived: 0,
    hourDropped: 0,
    totalReceived: 0,
    totalDropped: 0,
    lastDisconnectAt: null,
    gaps: [], // [{ from, to, seconds }]
    // শেষ ড্রপের বর্ণনা (ডিবাগের জন্য — কনটেন্ট নয়, শুধু আইডি)।
    lastDrop: null,
};

function hourKey(nowMs) {
    return new Date(nowMs).toISOString().slice(0, 13);
}

function ensureBucket(nowMs) {
    const key = hourKey(nowMs);
    if (state.hourBucket !== key) {
        state.hourBucket = key;
        state.hourReceived = 0;
        state.hourDropped = 0;
    }
}

/** একটি ইনবাউন্ড মেসেজ পৌঁছেছে (ডিক্রিপ্ট-সহ)। */
function recordReceived(nowMs = Date.now()) {
    ensureBucket(nowMs);
    state.hourReceived++;
    state.totalReceived++;
}

/** একটি ইনবাউন্ড মেসেজ ডিক্রিপ্ট করা যায়নি / খালি — ড্রপ হিসেবে গোনা।
 * কনটেন্ট কখনো রেকর্ড করা হয় না — শুধু chat JID + message id + ts। */
function recordDropped({ chatJid = '', id = '', type = 'undecryptable', nowMs = Date.now() } = {}) {
    ensureBucket(nowMs);
    state.hourDropped++;
    state.totalDropped++;
    state.lastDrop = { chatJid: String(chatJid), id: String(id), type: String(type), at: new Date(nowMs).toISOString() };
    return state.lastDrop;
}

/** সকেট বন্ধ হলো — গ্যাপ-উইন্ডোর শুরু। */
function recordDisconnect(nowMs = Date.now()) {
    state.lastDisconnectAt = nowMs;
}

/** সকেট আবার খুললো — গ্যাপ-উইন্ডোর শেষ; সেকেন্ড ফেরত দেয় (গ্যাপ না
 * থাকলে null)। শেষ 10টি গ্যাপ রাখা হয়। */
function recordReconnect(nowMs = Date.now()) {
    if (state.lastDisconnectAt == null) return null;
    const seconds = Math.max(0, Math.round((nowMs - state.lastDisconnectAt) / 1000));
    state.gaps.push({
        from: new Date(state.lastDisconnectAt).toISOString(),
        to: new Date(nowMs).toISOString(),
        seconds,
    });
    if (state.gaps.length > MAX_GAPS) state.gaps.splice(0, state.gaps.length - MAX_GAPS);
    state.lastDisconnectAt = null;
    return seconds;
}

function snapshot() {
    return {
        hour: { received: state.hourReceived, dropped: state.hourDropped },
        total: { received: state.totalReceived, dropped: state.totalDropped },
        gaps: state.gaps.map((g) => ({ ...g })),
        lastGap: state.gaps.length ? { ...state.gaps[state.gaps.length - 1] } : null,
        lastDrop: state.lastDrop ? { ...state.lastDrop } : null,
    };
}

function resetForTests() {
    state.hourBucket = null;
    state.hourReceived = 0;
    state.hourDropped = 0;
    state.totalReceived = 0;
    state.totalDropped = 0;
    state.lastDisconnectAt = null;
    state.gaps = [];
    state.lastDrop = null;
}

module.exports = {
    recordReceived,
    recordDropped,
    recordDisconnect,
    recordReconnect,
    snapshot,
    resetForTests,
    MAX_GAPS,
};
