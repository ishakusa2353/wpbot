'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — শিডিউলার (ফাইল-ব্যাকড
 * due-jobs + jitter — D5-তে DB-তে যাবে)।
 *
 * ডিজাইন (Q4.২): Maya-র ভেতরে due-jobs — রিস্টার্ট/রিডিপ্লয় হলেও কাজ
 * হারাবে না (job ফাইলে due_at/status/retries থাকে; বুটের সময় মিস হওয়া
 * job ধরা হয়)। প্রতি ক্লাইমে jitter: নির্দিষ্ট সময়ে নয়, 00:05–06:00
 * (ঢাকা) উইন্ডোর ভেতর এলোমেলো মিনিটে — বট-প্যাটার্ন ধরা কঠিন হয়।
 * রিট্রাই ৩ বার, exponential backoff (৫ → ১৫ → ৪৫ মিনিট); ৩ বার ব্যর্থ
 * হলে স্ট্রিক-গার্ড অ্যালার্ট (status 'needs-attention')।
 *
 * সংরক্ষণ: data/rewards/jobs.json (atomic store — .bak ফলব্যাকসহ)।
 * Railway-তে disk ephemeral — D5 (Supabase/Volume) এলে এই স্টোরও সেখানে
 * যাবে; ইন্টারফেস একই থাকবে। শিডিউলার নিজে থেকে চলে না — start() ডাকলে
 * তবে টিকার চালু হয় (টেস্টে কখনো start() ডাকা হয় না — স্যুট দ্রুত থাকে)।
 */

const { atomicWriteJson, readJson } = require('../mayaAtomicStore');
const path = require('node:path');

const MAX_RETRIES = 3;
const RETRY_DELAYS_MS = [5 * 60 * 1000, 15 * 60 * 1000, 45 * 60 * 1000];
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const CLAIM_WINDOW = Object.freeze({ startMin: 5, endMin: 360 }); // 00:05–06:00

let _dataDir = null;
function setDataDirForTests(dir) { _dataDir = dir || null; }
function dataDir() { return _dataDir || path.join(process.cwd(), 'data', 'rewards'); }
function jobsPath() { return path.join(dataDir(), 'jobs.json'); }

function loadJobs() {
    const data = readJson(jobsPath(), { jobs: [] });
    if (!data || !Array.isArray(data.jobs)) return [];
    return data.jobs;
}
function saveJobs(jobs) { return atomicWriteJson(jobsPath(), { jobs }); }

// jitter: ঢাকা সময়ে 00:05–06:00 উইন্ডোর ভেতর এলোমেলো মিনিট।
// randomFn ইনজেক্ট করা যায় (টেস্টে deterministic)।
function nextClaimTime(fromTs, randomFn) {
    const rnd = typeof randomFn === 'function' ? randomFn : Math.random;
    const dhaka = new Date(Number(fromTs) + DHAKA_OFFSET_MS);
    const dayStartUtc = Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate()) - DHAKA_OFFSET_MS;
    const minute = CLAIM_WINDOW.startMin + Math.floor(rnd() * (CLAIM_WINDOW.endMin - CLAIM_WINDOW.startMin));
    let due = dayStartUtc + minute * 60 * 1000;
    if (due <= Number(fromTs)) due += 24 * 60 * 60 * 1000; // আজকের উইন্ডো পেরিয়ে গেলে আগামীকাল
    return due;
}

function addJob(job) {
    const jobs = loadJobs();
    const id = `job_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
    const full = {
        id,
        type: String(job.type || 'claim'),
        operator: job.operator ? String(job.operator) : null,
        // per-user: জব কার — অন্য ইউজারের জব কখনো চালানো/পড়া হয় না
        // (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)।
        user: job.user ? String(job.user) : null,
        dueAt: Number(job.dueAt) || Date.now(),
        status: 'pending',
        retries: 0,
        payload: job.payload || {},
        createdAt: Date.now(),
        lastError: null
    };
    jobs.push(full);
    saveJobs(jobs);
    return full;
}

function dueJobs(nowTs, userId) {
    const now = Number(nowTs) || Date.now();
    return loadJobs().filter((j) => j.status === 'pending' && Number(j.dueAt) <= now && (!userId || j.user === userId));
}

function missedJobs(nowTs, userId) {
    // মিস হওয়া = due পেরিয়েছে কিন্তু এখনো pending (রিস্টার্ট/রিডিপ্লয়)।
    return dueJobs(nowTs, userId);
}

function markDone(id) {
    const jobs = loadJobs();
    const j = jobs.find((x) => x.id === id);
    if (!j) return false;
    j.status = 'done';
    j.doneAt = Date.now();
    saveJobs(jobs);
    return true;
}

function markFailed(id, errorMessage) {
    const jobs = loadJobs();
    const j = jobs.find((x) => x.id === id);
    if (!j) return false;
    j.retries += 1;
    j.lastError = String(errorMessage || '').slice(0, 500);
    if (j.retries >= MAX_RETRIES) {
        j.status = 'needs-attention'; // স্ট্রিক-গার্ড অ্যালার্টের জন্য
    } else {
        j.status = 'pending';
        j.dueAt = Date.now() + (RETRY_DELAYS_MS[j.retries - 1] || RETRY_DELAYS_MS[0]);
    }
    saveJobs(jobs);
    return j.status;
}

// সেশন-মেয়াদোত্তীর্ণ / ব্লক: রিট্রাই নয় — সাথে সাথে needs-attention
// (RE §6: সেশন-মেয়াদোত্তীর্ণ হলে ওই দিনের স্লট লক; payload 89)।
function markAttention(id, errorMessage) {
    const jobs = loadJobs();
    const j = jobs.find((x) => x.id === id);
    if (!j) return false;
    j.lastError = String(errorMessage || '').slice(0, 500);
    j.status = 'needs-attention';
    saveJobs(jobs);
    return j.status;
}

function listJobs(filter = {}) {
    let jobs = loadJobs();
    if (filter.user) jobs = jobs.filter((j) => j.user === filter.user);
    if (filter.operator) jobs = jobs.filter((j) => j.operator === filter.operator);
    if (filter.status) jobs = jobs.filter((j) => j.status === filter.status);
    if (filter.type) jobs = jobs.filter((j) => j.type === filter.type);
    return jobs;
}

function deleteUserJobs(userId) {
    const jobs = loadJobs();
    const kept = jobs.filter((j) => j.user !== String(userId));
    const removed = jobs.length - kept.length;
    if (removed > 0) saveJobs(kept);
    return removed;
}

function cancelJob(id) {
    const jobs = loadJobs();
    const j = jobs.find((x) => x.id === id);
    if (!j) return false;
    j.status = 'cancelled';
    saveJobs(jobs);
    return true;
}

// প্রতিদিনের ক্লাইম-job বসানো (প্রতি অপারেটরে একটা)।
function scheduleDailyClaim(operatorId, fromTs, randomFn, userId) {
    return addJob({ type: 'claim', operator: operatorId, dueAt: nextClaimTime(fromTs, randomFn), user: userId || null });
}

// due-job প্রসেসর (টাইমার ছাড়া — টেস্টে সরাসরি ডাকা যায়)।
// executor(job) → claim-সহ যেকোনো job চালায়; notify(text) → স্ট্রিক-গার্ড
// অ্যালার্ট। ৩ বার ব্যর্থ হলে job 'needs-attention' হয় + notify ডাকা হয়।
// SESSION_EXPIRED / lockSlot এরর হলে রিট্রাই নয় — সাথে সাথে
// needs-attention + notify (RE §6 স্লট-লক; payload 89)।
async function processDueJobs(nowTs, executor, notify) {
    const due = dueJobs(nowTs);
    const results = [];
    for (const job of due) {
        try {
            const out = await executor(job);
            markDone(job.id);
            results.push({ id: job.id, ok: true, out });
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            const lockSlot = err && (err.code === 'SESSION_EXPIRED' || err.lockSlot === true);
            const status = lockSlot ? markAttention(job.id, msg) : markFailed(job.id, msg);
            results.push({ id: job.id, ok: false, status });
            if (status === 'needs-attention' && typeof notify === 'function') {
                try {
                    await notify(lockSlot
                        ? `⚠️ স্ট্রিক-গার্ড: ${job.operator || ''} ${job.type} — সেশন শেষ হয়েছে, আবার লগইন করো (.rewards login ${job.operator || ''} <নম্বর>)। আজকের ক্লাইম স্লট লক হয়েছে।`
                        : `⚠️ স্ট্রিক-গার্ড: ${job.operator || ''} ${job.type} ৩ বার ব্যর্থ — এক-ট্যাপে হাতে করুন (.rewards claim ${job.operator || ''})।`);
                } catch {}
            }
        }
    }
    return results;
}

// টিকার-রানার: ১০ মিনিটে একবার due-job ধরে। বুট-ওয়্যারিং পুশ-পরের ধাপ
// (main.js-এ start() ডাকার জায়গা ডকে লেখা) — এই ইউনিটে main.js ছোঁয়া হয়নি।
function createRunner({ executor, notify, intervalMs }) {
    let timer = null;
    const tick = () => { processDueJobs(Date.now(), executor, notify).catch(() => {}); };
    return {
        start() {
            if (timer) return false;
            timer = setInterval(tick, intervalMs || 10 * 60 * 1000);
            if (typeof timer.unref === 'function') timer.unref();
            tick();
            return true;
        },
        stop() {
            if (!timer) return false;
            clearInterval(timer);
            timer = null;
            return true;
        }
    };
}

module.exports = {
    MAX_RETRIES,
    RETRY_DELAYS_MS,
    CLAIM_WINDOW,
    setDataDirForTests,
    dataDir,
    jobsPath,
    nextClaimTime,
    addJob,
    dueJobs,
    missedJobs,
    markDone,
    markFailed,
    markAttention,
    listJobs,
    deleteUserJobs,
    cancelJob,
    scheduleDailyClaim,
    processDueJobs,
    createRunner
};
