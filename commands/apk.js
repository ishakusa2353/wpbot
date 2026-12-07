'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — .apk v5.0 (Media v5.0 §3).
 * ব্যবহার: .apk <অ্যাপের নাম> — যেমন .apk whatsapp
 *
 * v5.0 পরিবর্তন (lib/media/apkSources.js — 4-tier রেজলভার):
 *   (1) Curated map — Free Fire / Free Fire Max-এর মতো অ্যাপ Aptoide-এর
 *       সার্চ ইনডেক্সে নেই, তাই ম্যাপ থেকে package id নেওয়া হয়;
 *   (2) Aptoide v7 search (প্যাকেজ-লুকআপ এনডপয়েন্ট যাচাই করা হয়েছে,
 *       কাজ করে না — সার্চ-মাত্র); (3) APKPure (best-effort,
 *       স্টোরের নিজের CDN লিংক ছাড়া কিছু পাঠানো হয় না); Uptodown
 *       v8.0 U16 A3.2-এ বাতিল (কোনো প্রোবে কখনো কাজ করেনি);
 *   (4) v8.0 U16 A1.4 — curated-link (Tier-4 লিংক-কার্ড) বাতিল:
 *       Prime-এর নিয়ম — `.apk` ফাইলই দেয়, লিংক নয়। কোনো সোর্স
 *       থেকে ফাইল না মিললে no-file বার্তা (চেষ্টা-করা সোর্স-সহ)।
 *       v8.0 U16 A1.4 — Tier 2 APKPure DIRECT, Tier 4 F-Droid direct।
 * সাইজ এখন দশমিক (163,400,000 B = 163.4 MB) আর ডিস্কের আসল সাইজ
 * (fs.statSync); প্রোগ্রেস মেসেজ সব পথে মুছে ফেলা হয়; TIER3_OVERFLOW-এ
 * এখন লিংক-কার্ড আসে (আগের generic "আনতে পারিনি" নয়)।
 *   টিয়ার (v8.0 U16 A5, decimal SI — lib/media/sizeGate.js):
 *   auto (<= 100MB): ডিস্ক-স্ট্রিমিং + সরাসরি WhatsApp document।
 *   confirm (100–500MB) / confirm-strong (500MB–1.8GB): হ্যাঁ/না কার্ড,
 *   হ্যাঁ-ট্যাপে resume; confirm-strong-এ কার্ডের ভাষা শক্ত।
 *     ওয়াচডগ ট্রিগারে প্রিমিয়াম ডাইরেক্ট-ডাউনলোড কার্ড (ফলব্যাক)।
 *   link-only (> 1.8GB): ডাউনলোডই নয় — প্রিমিয়াম হাই-স্পিড কার্ড +
 *     OBB/Split ইনস্টল গাইড।
 * নিরাপত্তা: প্রি-ফ্লাইট HEAD (আসল Content-Length) → ম্যাজিক-বাইট
 * যাচাই (PK\x03\x04) → temp ফাইল finally-তে মোছা।
 *
 * v8.0 U16 A1.1 — `.apk get <GitHub-লিংক>` / `.apk get owner/repo`:
 *   GitHub URL সরাসরি পার্স করে (lib/media/githubUrl.js) — সার্চ/
 *   স্কোরিংয়ে যায় না; 404/403 → সৎ "রেপো পাওয়া যায়নি" বার্তা।
 * v8.0 U16 A1.3 — ambiguous ask-এ নম্বর-উত্তর (lib/apkAskStore.js):
 *   "1"/"2"/"3" (বাংলা ১২৩-সহ) ৫ মিনিটের মধ্যে — যেকোনো sender,
 *   public mode-এ।
 * v8.0 U16 A1.5 — প্রতিটি ডাউনলোড-প্রস্থানে `[apk] download outcome`
 *   লগ (received/expected-সহ) — Free Fire 18% নীরব-পরিত্যাগের পর।
 * v8.0 U16 A1.6 — সেন্ড-ওয়াচডগ (sendDocumentWithWatchdog): সেন্ড
 *   start/done লগ + size-aware টাইমআউট + একবার রিট্রাই (রি-ডাউনলোড নয়)।
 * v8.0 U16 A1.7 — deliver-from-catch: abort/cancel-এরর + ডিস্কে
 *   সম্পূর্ণ ফাইল থাকলে ন্যূনতম ডেলিভারি (ফাইল না থাকলে সৎ ব্যর্থতা)।
 *
 * SHOTFIX-F — লাইভ pending স্ট্যাটাস (v7.5 U4 §3 থেকে progressEngine;
 * animator/statusMsg-পথ বাদ গেছে — একটাই স্ট্যাটাস মেসেজ)।
 * 'apk' heavySet-এ (main.js) — 65s।
 *
 * v8.0 U13 — রাউটিং (প্রাইমের 2026-12-03 09:37 লক-করা নিয়ম):
 *   `.apk <নাম>` = APKPure/Aptoide স্টোর-মাত্র (GitHub নয়);
 *   `.apk get <নাম>` = GitHub-মাত্র (lib/media/githubApk.js,
 *   GITHUB_APK_TOKEN env থেকে; টোকেন না থাকলে স্পষ্ট বার্তা);
 *   `.apk refresh` = Download Center ম্যানিফেস্ট রিফ্রেশ (৫ মিনিটে ১ বার)।
 *   Aptoide আর প্রথম-ফলাফল নেয় না — apkSources স্কোর করে সেরাটি নেয়;
 *   স্কোর দুর্বল হলে top-3 দেখিয়ে জিজ্ঞেস করা হয় (ambiguous), ভুল
 *   অ্যাপ পাঠানো হয় না। কার্ডে সোর্স + আপলোডার লাইন যোগ হয়েছে।
 */

const S = require('../lib/origStore');
const fs = require('node:fs');

// v8.0 U16 A3.7-11 — error logs carry the failing call site (one file:line).
const { callSite } = (() => {
    try { return require('../lib/logSite'); } catch { return { callSite: () => 'unknown' }; }
})();
const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const apkEngine = (() => {
    try { return require('../lib/media/apkEngine'); } catch { return null; }
})();

// v8.0 U16 A5 — shared size/quality gate (tier + confirm card).
const sizeGate = (() => {
    try { return require('../lib/media/sizeGate'); } catch { return null; }
})();

const apkSources = (() => {
    try { return require('../lib/media/apkSources'); } catch { return null; }
})();

// v8.0 U13 — GitHub পথ (.apk get) + ম্যানিফেস্ট রিফ্রেশ (.apk refresh)।
const githubApk = (() => {
    try { return require('../lib/media/githubApk'); } catch { return null; }
})();
// v8.0 U16 A1.1 — GitHub URL সরাসরি পার্স (সার্চ/স্কোরিং বাইপাস)।
const githubUrl = (() => {
    try { return require('../lib/media/githubUrl'); } catch { return null; }
})();
// v8.0 U16 A1.3 — ambiguous ask-এ নম্বর-উত্তরের pending-স্টোর।
const apkAskStore = (() => {
    try { return require('../lib/apkAskStore'); } catch { return null; }
})();
const downloadCenter = (() => {
    try { return require('../lib/media/downloadCenter'); } catch { return null; }
})();

const mediaCardBuilder = (() => {
    try { return require('../lib/ui/mediaCardBuilder'); } catch { return null; }
})();

// v8.0 U16 A2.4 — APK cache on DISK (governor) + A2.3 sender worker
// (giant sends detach from the per-chat chain). Safe-IIFE: the
// command still works without them (no cache, inline sends).
const resourceGovernor = (() => {
    try { return require('../lib/media/resourceGovernor'); } catch { return null; }
})();
const senderWorker = (() => {
    try { return require('../lib/senderWorker'); } catch { return null; }
})();
// v8.0 U16 A2.3 — a send >= 50 MB is a giant send (governor
// BIG_JOB_BYTES): it goes to the worker, not inline.
const GIANT_SEND_BYTES = 50 * 1024 * 1024;
// v8.0 U16 A2.5 — a send > 500 MB gets the send disk gate (Baileys
// creates a ~1× encrypted temp copy while uploading).
const SEND_DISK_GATE_BYTES = 500 * 1024 * 1024;

// v5.5-A §3 — job lease (heartbeat lease installed by main.js at the
// enqueue site for media-pipeline commands): the download listens to
// its signal, so a stall abort / execMod timeout kills the stream.
const mediaTimeout = (() => {
    try { return require('../lib/mediaTimeout'); } catch { return null; }
})();

// v7.5 U4 (§3) — shared progress tracker + brand footer (safe-IIFE:
// মডিউল না থাকলেও কমান্ড চলে — প্রোগ্রেস-UI ছাড়াই, statusMsg-পথ আর নেই)।
const progressEngine = (() => {
    try { return require('../lib/ui/progressEngine'); } catch { return null; }
})();
const createProgressTracker = progressEngine?.createProgressTracker || null;
const brandFooter = (() => {
    try { return require('../lib/ui/brandFooter'); } catch { return null; }
})();
const BRAND_FOOTER_TEXT = brandFooter?.BRAND_FOOTER_TEXT || '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ_';

const USAGE = 'ব্যবহার: `.apk <অ্যাপের নাম>` — যেমন `.apk whatsapp`\nGitHub থেকে: `.apk git <নাম>` (`.apk get` / `.apkgit`-ও একই) • ম্যানিফেস্ট রিফ্রেশ: `.apk refresh`';

/** v8.0 U13 — GitHub টোকেন নেই: স্পষ্ট বার্তা, ক্র্যাশ নয়, টোকেনের মান কোথাও নয়। */
const MISSING_GITHUB_TOKEN_MSG = '⚠️ GitHub থেকে APK খুঁজতে বটের টোকেন (GITHUB_APK_TOKEN) সেট করা নেই — Railway-তে টোকেন বসিয়ে আবার চেষ্টা করো।';

/** v8.0 U13 — কার্ডে দেখানোর সোর্স-নাম (আসল উৎস, কখনো আন্দাজে নয়)। */
function sourceDisplayName(apk) {
    if (!apk) return '';
    if (apk.source === 'github' && apk.fullName) return `GitHub • ${apk.fullName}`;
    if (apk.source === 'github') return 'GitHub';
    if (apk.source === 'download-center') return 'PRIME DOWNLOAD CENTER';
    if (apk.source === 'apkpure') return 'APKPure';
    if (apk.source === 'aptoide') return 'Aptoide';
    if (apk.source === 'fdroid') return 'F-Droid';
    return '';
}

/** v8.0 U13 — আপলোডার: স্টোর-ডেভেলপার / GitHub রেপো-মালিক / ম্যানিফেস্ট-মালিক। */
function uploaderOf(apk) {
    if (!apk) return '';
    return apk.uploader || apk.developer || '';
}

/** v8.0 U13 — ambiguous top-3 জিজ্ঞেস-কার্ড (ভুল অ্যাপ পাঠানো নয়)।
 * v8.0 U16 A1.3 — নম্বর-উত্তরের নির্দেশনা: "1"/"2"/"3" (বাংলা ১২৩-সহ)
 * ৫ মিনিটের মধ্যে — যেকোনো sender, public mode-এ। */
function buildAmbiguousCard(query, candidates) {
    const rows = (candidates || []).map((c, i) => {
        const name = c.name || 'অ্যাপ';
        const pkg = c.package ? ` (${c.package})` : '';
        // v8.0 U16 .apk git LAW (§3.6) — GitHub-ক্যান্ডিডেটে প্রতি
        // রো-তে owner/repo + স্টার (নাম-মাত্র নয় — একই নামের অনেক রেপো থাকে)।
        const repo = c.fullName ? ` — ${c.fullName}` : '';
        const stars = c.stars ? ` ★ ${Number(c.stars).toLocaleString('en-US')}` : '';
        return `${i + 1}. ${name}${pkg}${repo}${stars}`;
    });
    return [
        `“${query}” — ঠিক কোন অ্যাপটা চাও, নিশ্চিত হতে পারিনি।`,
        'সবচেয়ে কাছের ৩টি:',
        ...rows,
        'উত্তর দিতে 1, 2 বা 3 লিখো (৫ মিনিটের মধ্যে) — নম্বর না লিখলে আবার `.apk <নাম>` করো।',
        BRAND_FOOTER_TEXT,
    ].join('\n');
}

/** Pure: Aptoide ফলাফল → প্রথম অ্যাপের তথ্য (+ OBB ডিটেকশনের জন্য item-level obb)। */
function pickApk(data) {
    const list = (data && data.datalist && data.datalist.list) || [];
    const first = list[0];
    if (!first || !first.file || !first.file.path) return null;
    return {
        name: first.name || 'app',
        package: first.package || '',
        version: first.file.vername || '',
        size: first.file.filesize || 0,
        downloads: first.stats && first.stats.downloads,
        rating: (first.stats && first.stats.rating && first.stats.rating.avg) || '',
        developer: (first.developer && first.developer.name) || '',
        minSdk: first.file.minsdk || first.file.minSdk || '',
        url: first.file.path,
        // OBB item-level-এ থাকে (file-এর ভেতরে নয়) — live-probed PUBG:
        // item.obb = { main: { path, filesize, filename } }।
        obb: first.obb || null,
    };
}

/** v5.0 — দশমিক সাইজ (163,400,000 B → "163.4 MB"); MiB fmtSize নয়। */
function fmtSize(bytes) {
    if (apkEngine && typeof apkEngine.fmtSizeDecimal === 'function') return apkEngine.fmtSizeDecimal(bytes);
    const n = Number(bytes) || 0;
    if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
    if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

/** v5.0 — Railway-ডিবাগ লগ: প্রতিটি outcome পথে এক লাইন। v4.0-এ এই
 *  ফাইলে একমাত্র console কল ছিল outer-catch-এর console.error — তাই
 *  2026-12-01 23:35 → 2026-12-02 07:05 উইন্ডোতে 6টি .apk রানে (google,
 *  free fire, Free Fire Max, bare, workflow, Whatsapp) কোনো result
 *  লাইনই আসেনি: not-found / curated-link / Tier-3 / fallback / সফল
 *  পাঠানো — সব পথই নীরব ছিল। main.js-এর [CMD] ডিসপ্যাচ-লাইন ছাড়া
 *  আর কিছু লগ হতো না; [CMD-ERR]-ও আসত না, কারণ apkCommand সব এরর
 *  ভেতরেই ধরে user-রিপ্লাই দেয়। ChatQueue ড্রপ নয় — ড্রপ হলে
 *  [ChatQueue] overflow/saturation লাইন আসত। */
function log(...args) {
    try { console.log('[apk]', ...args); } catch {}
}

/**
 * v8.0 U16 A1.6 — send watchdog budget: `max(120s, size/5MBps)`.
 * লাইভ 2026-12-03: PUBG (1.48 GB) 100%-এর পর 112s/132s নীরব ছিল —
 * সেন্ড-ধাপে কোনো লগ লাইনই আসেনি। বাজেট সাইজ-অনুযায়ী (1.48 GB →
 * ~300s), LEASE_HARD_CAP_MS (600s)-এর ভেতরে।
 */
function sendWatchdogMs(sizeBytes) {
    const size = Math.max(0, Number(sizeBytes) || 0);
    return Math.max(120 * 1000, Math.floor(size / (5 * 1024 * 1024)) * 1000);
}

/**
 * v8.0 U16 A1.6 — sendDocumentWithWatchdog: সেন্ড start/done লগ +
 * size-aware টাইমআউট + টাইমআউটে একবার রিট্রাই (লোকাল ফাইল থেকে,
 * রি-ডাউনলোড নয়)। দ্বিতীয়বারও টাইমআউট হলে SEND_TIMEOUT থ্রো —
 * কলার সৎ ব্যর্থতা-বার্তা দেয় (A2 ক্যাশের প্রতিশ্রুতি নয়)।
 * Residual risk (সৎ নোট): প্রথম সেন্ড টাইমআউটের পরেও শেষে পৌঁছে
 * গেলে রিট্রাই ডাবল-সেন্ড করতে পারে — Baileys-এ ack-টাইমআউট
 * আর আসল-ব্যর্থতা আলাদা করা যায় না।
 */
async function sendDocumentWithWatchdog(sock, chatId, content, options, sizeBytes, _testBudgetMs) {
    // v8.0 U16 A1.6 — _testBudgetMs is TEST-ONLY (the watchdog-timing
    // tests pass a 50ms budget instead of waiting the real 120s+ floor);
    // production callers never pass it and always get sendWatchdogMs().
    const budget = Number.isFinite(Number(_testBudgetMs)) && Number(_testBudgetMs) > 0
        ? Math.floor(Number(_testBudgetMs))
        : sendWatchdogMs(sizeBytes);
    const size = Math.max(0, Number(sizeBytes) || 0);
    log(`send start size=${size} budgetMs=${budget}`);
    const startedAt = Date.now();
    const attempt = () => sock.sendMessage(chatId, content, options);
    const race = (promise, ms, label) => Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('send timeout'), { code: 'SEND_TIMEOUT', label })), ms)),
    ]);
    try {
        const res = await race(attempt(), budget, 'attempt-1');
        log(`send done ms=${Date.now() - startedAt} id=${res?.key?.id || ''}`);
        return res;
    } catch (e) {
        if (e && e.code === 'SEND_TIMEOUT') {
            log(`send timeout after ${budget}ms — retrying once from local file (no re-download)`);
            const res = await race(attempt(), budget, 'attempt-2');
            log(`send done (retry) ms=${Date.now() - startedAt} id=${res?.key?.id || ''}`);
            return res;
        }
        throw e;
    }
}

/** v8.0 U16 A1.7 — abort/cancel-জাতীয় এরর কি না (lease abort /
 * axios CanceledError / pipeline ABORT_ERR)। */
function isAbortLike(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const name = String(err.name || '');
    const msg = String(err.message || '').toLowerCase();
    return code === 'ABORT_ERR' || code === 'ERR_CANCELED' || code === 'DOWNLOAD_TIMEOUT'
        || name === 'CanceledError' || name === 'AbortError'
        || /abort|cancel/.test(msg);
}

/** v8.0 U16 A1.7 — ডিস্কের ফাইল সম্পূর্ণ কি না (exists + size > 0) —
 * U15 guard-এর একই চেক, catch-পথেও। */
function fileCompleteOnDisk(diskPath) {
    try {
        const st = fs.statSync(diskPath);
        return st.isFile() && st.size > 0;
    } catch { return false; }
}

// v8.0 U16 A2.5 — send disk gate (>500 MB only): Baileys creates a
// ~1× encrypted temp copy while uploading. Returns { ok, ... }.
// The gate is about the temp copy OF THIS FILE — if the file is not
// on disk (a stubbed download in tests), there is nothing to copy
// and the gate cannot be evaluated; the send's own error handling
// covers that path. In production the file always exists (the
// download just created it), so the gate always applies there.
function sendDiskGate(sizeBytes, diskPath) {
    if (!resourceGovernor || !(Number(sizeBytes) > SEND_DISK_GATE_BYTES)) return { ok: true };
    if (diskPath) {
        try { if (!fs.statSync(diskPath).isFile()) return { ok: true, skipped: true }; } catch { return { ok: true, skipped: true }; }
    }
    return resourceGovernor.checkDiskForSend(Number(sizeBytes));
}

/**
 * v8.0 U16 A2.4 — a cached APK's delivery (the probe-failed fallback):
 * the stores / GitHub release probe found no file NOW, but a previous
 * download left a verified copy on disk — serve THAT (with the
 * "⚡ ক্যাশ থেকে" line), never a link card. The cached file is NOT
 * deleted (it stays in the cache); the in-use mark is cleared after
 * the send. A giant cached send (>= 50 MB) goes to the worker, like
 * a fresh download. Returns { handled, handedOff }: handled = the
 * cached file was sent (inline) or handed to the worker; the caller
 * sets its `handedOff` flag from this so the finally does not delete
 * the file / finish the tracker mid-send.
 */
/**
 * v8.0 U16 A3-rebase — cache-hit send path (A2 bug, found by the
 * rebase suite: M3a fakehome run failed because a cache hit served
 * the raw `<sha256>.bin` cache path as the document URL).
 * The APK cache stores files under a content hash, but the delivered
 * document must be a `.apk` file. Hard-link the cached file to a
 * unique `<name>-<pid>-<ts>.apk` path in the media dir (same
 * filesystem as the cache — instant, no extra disk; unique per send,
 * so concurrent sends never share — and never delete — each other's
 * link). Falls back to a copy, then to the raw cache path. The caller
 * deletes the returned link after the send; the cache entry is never
 * touched.
 */
function apkCacheSendPath(cachedFilePath, apkName) {
    const path = require('node:path');
    const base = `${String(apkName || 'app').replace(/[^\w.-]+/g, '_')}-${process.pid}-${Date.now()}.apk`;
    let dir = null;
    try { dir = resourceGovernor?.resolveMediaDir?.() || null; } catch {}
    if (!dir) dir = path.dirname(cachedFilePath);
    const linkPath = path.join(dir, base);
    try { fs.linkSync(cachedFilePath, linkPath); return linkPath; } catch {}
    try { fs.copyFileSync(cachedFilePath, linkPath); return linkPath; } catch {}
    return cachedFilePath;
}

async function deliverCachedFile(sock, chatId, message, apk, cached, { tracker = null, query = '' } = {}) {
    const size = Number(cached.sizeBytes) || 0;
    // v8.0 U16 A3-rebase — the `.apk` link (if any) is deleted together
    // with the in-use mark on every exit path (see apkCacheSendPath).
    let sendPath = cached.filePath;
    const unmark = () => {
        try { resourceGovernor?.unmarkFileInUse?.(cached.filePath); } catch {}
        try { if (sendPath !== cached.filePath) fs.unlinkSync(sendPath); } catch {}
    };
    const caption = mediaCardBuilder?.buildApkCard
        ? mediaCardBuilder.buildApkCard({
            name: apk.name, version: cached.version || apk.version,
            packageId: cached.packageName || apk.package,
            developer: apk.developer, source: sourceDisplayName(apk), uploader: uploaderOf(apk),
            sizeText: fmtSize(size), kindText: apk.kind === 'XAPK' ? 'XAPK' : 'APK',
            rating: apk.rating ? String(apk.rating) : '',
            downloads: apk.stars ? `${Number(apk.stars).toLocaleString('en-US')} স্টার` : (apk.downloads ? `${Number(apk.downloads).toLocaleString('en-US')} বার` : ''),
            minSdk: apk.minSdk ? String(apk.minSdk) : '',
            // v8.0 U16 .apk git LAW (§3.8) — 'Verified' শুধু trustLabel
            // শর্তে (ভার্সন + split-চেক); হার্ডকোড 'Verified' নয় —
            // ক্যাশ-ফাইলও একই নিয়মে মাপা হয় (deliverApk-র কার্ডের মতো)।
            trusted: sizeGate
                ? sizeGate.trustLabel({ version: cached.version || apk.version, source: sourceDisplayName(apk), splitChecked: true })
                : 'Verified',
            description: apk.description || '', stars: apk.stars || 0, forks: apk.forks || 0,
            assetDownloads: apk.assetDownloads || 0, license: apk.license || '', language: apk.language || '',
            releaseTag: apk.releaseTag || '', releasePublishedAt: apk.releasePublishedAt || '',
            updatedAt: apk.updatedAt || '', openIssues: apk.openIssues || 0,
            cacheHit: true,
            prerelease: apk.prerelease || false,
        })
        : `📱 ${apk.name} (⚡ ক্যাশ থেকে)\nআকার: ${fmtSize(size)}\n${BRAND_FOOTER_TEXT}`;
    if (tracker) await tracker.uploading();
    // v8.0 U16 A3-rebase — serve a `.apk`-named link, never the raw
    // `<sha256>.bin` cache path (same bug as deliverApk's hit path).
    sendPath = apkCacheSendPath(cached.filePath, apk.name);
    const gate = sendDiskGate(size, sendPath);
    if (!gate.ok) {
        log(`cache send disk gate fail size=${size} free=${gate.freeBytes} required=${gate.requiredBytes}`);
        const msg = `⚠️ সার্ভারের ডিস্কে জায়গা কম — ${fmtSize(size)}-এর ফাইল পাঠাতে ${fmtSize(gate.requiredBytes)} খালি জায়গা দরকার, আছে ${fmtSize(Math.max(0, gate.freeBytes))}। পরে আবার চেষ্টা করো।`;
        if (tracker) await tracker.fail(msg);
        else await S.reply(sock, chatId, message, msg);
        unmark();
        return { handled: false, handedOff: false };
    }
    const docContent = {
        document: { url: sendPath },
        mimetype: 'application/vnd.android.package-archive',
        fileName: `${String(apk.name || 'app').replace(/[^\w.-]+/g, '_')}.apk`,
        caption,
    };
    if (size >= GIANT_SEND_BYTES && senderWorker?.enqueueSend) {
        const handoff = senderWorker.enqueueSend({
            sendFn: () => sendDocumentWithWatchdog(sock, chatId, docContent, { quoted: message }, size),
            label: `apk-cache:${apk.name || 'app'}`,
            sizeBytes: size, chatId,
            onDone: async () => { log('document sent (cache, worker)'); unmark(); if (tracker) { try { await tracker.finish(); } catch {} } },
            onError: async (err) => {
                log(`cache worker send failed: ${err?.message || 'unknown'}`); unmark();
                const msg = 'APK পাঠাতে পারিনি — একটু পরে আবার চেষ্টা করো।';
                if (tracker) { try { await tracker.fail(msg); } catch {} }
                else { try { await S.reply(sock, chatId, message, msg); } catch {} }
            },
            onTick: () => { try { tracker?.uploading(); } catch {} },
        });
        if (handoff.accepted) {
            log(`cache send handed to worker position=${handoff.position}`);
            return { handled: true, handedOff: true };
        }
        log('cache worker queue full — sending inline');
    }
    try {
        await sendDocumentWithWatchdog(sock, chatId, docContent, { quoted: message }, size);
        log('document sent (cache)');
        unmark();
        return { handled: true, handedOff: false };
    } catch (e) {
        log(`cache send failed: ${e?.message || 'unknown'}`);
        unmark();
        return { handled: false, handedOff: false };
    }
}

/**
 * v8.0 U16 A2.4 — probe-failed fallback: try the on-disk cache for
 * this apk (its own key, then the query, then the repo name). Returns
 * { handled, handedOff } (see deliverCachedFile) or { handled:false }
 * when nothing is cached. Never throws.
 */
async function tryServeFromCache(sock, chatId, message, apk, query, tracker) {
    if (!resourceGovernor?.apkCacheGet) return { handled: false, handedOff: false };
    // v8.0 U16 .apk git LAW (§3.7) — query-fallback-এ scope-ফিল্টার:
    // GitHub-পথে শুধু `apk:github:` এন্ট্রি, স্টোর-পথে শুধু
    // non-github এন্ট্রি — ফিল্টার ছাড়া fallback ডাকা যাবে না।
    const scope = (apk?.source === 'github' || apk?.source === 'github-ambiguous') ? 'github' : 'store';
    let cached = null;
    try {
        const key = resourceGovernor.apkCacheKeyFor?.(apk) || null;
        if (key) cached = await resourceGovernor.apkCacheGet(key);
        if (!cached && query) {
            const latest = resourceGovernor.apkCacheLatestForQuery?.(query, { source: scope }) || null;
            if (latest?.scope) cached = await resourceGovernor.apkCacheGet(latest.scope);
        }
        if (!cached && apk?.fullName) {
            const latest = resourceGovernor.apkCacheLatestForQuery?.(apk.fullName, { source: scope }) || null;
            if (latest?.scope) cached = await resourceGovernor.apkCacheGet(latest.scope);
        }
    } catch { cached = null; }
    if (!cached) return { handled: false, handedOff: false };
    log(`cache fallback hit query="${query}" size=${cached.sizeBytes}`);
    return deliverCachedFile(sock, chatId, message, apk, cached, { tracker, query });
}

/**
 * v8.0 U16 A1.3/A1.4 — post-resolution delivery flow, extracted so
 * the ask-selection path (deliverApkSelection, called from main.js
 * when a number reply selects a candidate) reuses the EXACT same
 * preflight -> tier -> download -> guard -> caption -> send flow
 * as `.apk <name>` (no re-scoring, no second resolve by name).
 * Returns true when the document was sent (incl. late-from-catch),
 * false on every handled non-send path (no-file / link card /
 * tier-3 / fallback / MAGIC_BYTE / DISK_FULL / SHORT_FILE / guard
 * drop / generic fail). User-facing messages are sent inside, on
 * every handled path — the caller sends nothing extra.
 */
async function deliverApk(sock, chatId, message, apk, { tracker = null, query = '', confirmed = false } = {}) {
    let downloaded = null; // { diskPath, cleanupFile } — finally-তে মোছা হয়
    let _sent = false; // v8.0 U16 A1.7 — deliver-from-catch: সেন্ড হয়েছে কি না
    let caption = null; // v8.0 U16 A1.7 — catch-ডেলিভারিতে একই ক্যাপশন
    // v8.0 U16 A2.3 — worker handoff: the worker owns the tracker +
    // the file (onDone/onError) — the finally must not touch either.
    let handedOff = false;
    // v8.0 U16 A2.4 — cache hit (no download) + its key (for the put).
    let fromCache = false;
    let cacheKey = null;
    // v8.0 U16 A5 (G3) — পাঠানো ফাইলের নাম: APKPure-direct URL-এর
    // filename প্যারামিটার থাকলে সেটাই, নইলে অ্যাপের নাম। ডাউনলোড,
    // সেন্ড আর late-ডেলিভারি — তিন জায়গাতেই একই নাম।
    const sentFileName = (apk.filename && String(apk.filename).trim())
        ? String(apk.filename).replace(/[^\w.-]+/g, '_').slice(0, 80)
        : `${String(apk.name).replace(/[^\w.-]+/g, '_')}.apk`;
    try {
        log(`resolved source=${apk.source} package=${apk.package || '(none)'} name=${apk.name} url=${apk.url ? 'yes' : 'no'}`);
        // v8.0 U16 .apk git LAW (§3.5) — স্প্লিট-APK: একাধিক পার্ট
        // (split_config.*/base.apk) একা পাঠানো নয় — সৎ বার্তা।
        if (apk.split) {
            log(`split-apk rejected name=${apk.name} repo=${apk.fullName || ''}`);
            const msg = `“${apk.name}” — এটা স্প্লিট APK (সব পার্ট একসাথে লাগবে), তাই একা পাঠানো যাবে না। রিলিজ পেজ থেকে সব পার্ট একসাথে নামিয়ে নাও:\n${apk.pageUrl || ''}`;
            if (tracker) await tracker.fail(msg);
            else await S.reply(sock, chatId, message, msg);
            return false;
        }
        // v8.0 U16 A1.4 — no-file: কোনো সোর্স থেকে সরাসরি APK ফাইল
        // মেলেনি — চেষ্টা-করা সোর্সের নাম-সহ সৎ বার্তা, লিংক-কার্ড নয়
        // (Prime-এর নিয়ম: `.apk` ফাইলই দেয়, লিংক নয়)।
        // v8.0 U16 A2.4 — তবে ক্যাশে থাকলে সেটাই পাঠানো হয় (প্রোব
        // ব্যর্থ হলেও আগের ডাউনলোড বৃথা যায় না)।
        if (apk.source === 'no-file') {
            const fb = await tryServeFromCache(sock, chatId, message, apk, query, tracker);
            if (fb.handled) {
                handedOff = fb.handedOff;
                return true;
            }
            const triedText = (apk.tried || []).length ? `চেষ্টা করা হয়েছে: ${apk.tried.join(', ')}।` : '';
            log(`no-file query="${query}" package=${apk.package || '(none)'} tried=${(apk.tried || []).join(',')}`);
            const msg = `“${query}”${apk.package ? ` (${apk.package})` : ''} — কোনো স্টোর থেকে সরাসরি APK ফাইল পাওয়া যায়নি। ${triedText} GitHub-এ থাকলে \`.apk get ${apk.package || query}\` দিয়ে চেষ্টা করো।`;
            if (tracker) await tracker.fail(msg);
            else await S.reply(sock, chatId, message, msg);
            return false;
        }
        // GitHub রেপো-কার্ড / Download Center লিংক-কার্ড: সরাসরি APK
        // URL নেই, আসল পেজের লিংক-কার্ড — ডাউনলোডের চেষ্টাই নয়,
        // "পাওয়া যায়নি" নয়। v8.0 U16 A1.4 — স্টোর-পথের curated-link
        // বাতিল: স্টোর-ফলাফলে url না থাকলে no-file বার্তা (উপরে)।
        if (!apk.url && apk.pageUrl && (apk.source === 'github' || apk.source === 'download-center')) {
            // v8.0 U16 A2.4 — GitHub রেপো-কার্ডের আগেও ক্যাশ চেষ্টা:
            // রিলিজে APK না থাকলেও আগের ডাউনলোড থাকতে পারে।
            if (apk.source === 'github') {
                const fb = await tryServeFromCache(sock, chatId, message, apk, query, tracker);
                if (fb.handled) {
                    handedOff = fb.handedOff;
                    return true;
                }
            }
            log(`link card sent source=${apk.source} package=${apk.package} page=${apk.pageUrl}`);
            // v7.5 U4 (§3) — স্ট্যাটাস মেসেজ মোছা হয় (early-✅ নয়)।
            if (tracker) await tracker.finish();
            // v8.0 U13 — সোর্স-অনুযায়ী বিবরণ (আগের "Aptoide-এ নেই"
            // লেখাটি GitHub/ম্যানিফেস্ট-কার্ডে ভুল হতো)।
            const detailLines = [];
            if (apk.package) detailLines.push(`প্যাকেজ: ${apk.package}`);
            const linkSrc = sourceDisplayName(apk);
            if (linkSrc) detailLines.push(`সোর্স: ${linkSrc}`);
            if (apk.source === 'github') {
                if (apk.stars) detailLines.push(`★ ${Number(apk.stars).toLocaleString('en-US')} স্টার`);
                if (apk.defaultBranch) detailLines.push(`ব্রাঞ্চ: ${apk.defaultBranch}`);
                detailLines.push('এই রেপোতে রিলিজ-APK নেই — সোর্স দেখতে রেপো পেজে যাও, বা সোর্স নামাতে `.sgit ' + (apk.repo || apk.name) + '` লিখো।');
            } else if (apk.source === 'download-center') {
                if (apk.kind && apk.kind !== 'apk') detailLines.push(`এটা ${apk.kind} ফাইল — WhatsApp দিয়ে পাঠানো যাবে না, নিচের লিংক থেকে নামিয়ে নাও।`);
                if (apk.device) detailLines.push(`ডিভাইস: ${apk.device} — নিজের ডিভাইস মিলিয়ে নাও।`);
                if (apk.notes) detailLines.push(apk.notes);
                if (apk.official) detailLines.push('✅ Official রিলিজ');
                if (apk.minAndroid) detailLines.push(`Android ${apk.minAndroid}+ লাগবে`);
            }
            const card = mediaCardBuilder?.buildDirectLinkCard
                ? mediaCardBuilder.buildDirectLinkCard({
                    header: '✦ PRIME APP HUB',
                    title: `${apk.name}${apk.version ? ` (v${apk.version})` : ''}`,
                    detailLines,
                    downloadUrl: apk.pageUrl,
                    note: 'শুধু বিশ্বস্ত উৎসের অ্যাপ ইনস্টল করো।',
                })
                : `📱 ${apk.name}\n${apk.package ? `প্যাকেজ: ${apk.package}\n` : ''}${linkSrc ? `সোর্স: ${linkSrc}\n` : ''}Aptoide-এ এই অ্যাপটি নেই — স্টোর থেকে নামিয়ে নাও:\n${apk.pageUrl}`;
            // BUTTONS-PREMIUM (U16 বাটন+সিম্বল §5.2): রেপো-কার্ডে
            // ১-ট্যাপ সোর্স বাটন — রেপো জানা থাকলেই (GitHub পথে জানা)।
            // রিলিজ-APK নেই বলেই এই কার্ড — তাই রিলিজ-চিপ এখানে নয়।
            if (typeof buttonEngine?.sendInteractiveCard === 'function' && apk.source === 'github' && apk.owner && apk.repo) {
                try {
                    await buttonEngine.sendInteractiveCard(sock, chatId, {
                        body: card,
                        headerTitle: '✦ PRIME APP HUB',
                        headerSubtitle: '⌘ সোর্স কোড',
                        headerType: 'none',
                        buttons: [
                            { text: '⌘ সোর্স কোড', id: `.sg ${apk.owner}/${apk.repo}`, type: 'quick_reply' }
                        ],
                        quoted: message
                    });
                    return false;
                } catch {}
            }
            await sock.sendMessage(chatId, { text: card }, { quoted: message });
            return false;
        }
        if (!apk.url) {
            log(`not-found (no url) query="${query}"`);
            const notFound = `“${query}” নামে কোনো অ্যাপ পাওয়া যায়নি।`;
            if (tracker) await tracker.fail(notFound);
            else await S.reply(sock, chatId, message, notFound);
            return false;
        }
        if (!apkEngine) throw new Error('APK ইঞ্জিন লোড হয়নি।');

        // v8.0 U16 A2.4 — APK cache (disk): a hit serves the cached
        // file (no download). The key is package@version (store) or
        // github:fullName@version (GitHub). A hit is SHA-256-verified
        // by apkCacheGet (a corrupt entry is deleted, never served).
        // Railway's disk is ephemeral — a redeploy wipes the cache
        // (cold after a redeploy, stated honestly).
        // DESIGN §3.4 — version probe on a hit: the key already pins
        // the version, but the store's SIZE can move — a cached file
        // must never be served when the current file is Tier 3
        // (>1.8GB) or a different size (stale). The probe is the
        // cheap preflight HEAD (reused below); if it fails (network),
        // the cached copy IS served and the card says the version
        // could not be verified.
        cacheKey = resourceGovernor?.apkCacheKeyFor?.(apk) || null;
        let cachedEntry = null;
        if (cacheKey && resourceGovernor?.apkCacheGet) {
            try { cachedEntry = await resourceGovernor.apkCacheGet(cacheKey); } catch { cachedEntry = null; }
        }
        let cacheProbeFailed = false;
        let preflight = null;
        if (cachedEntry) {
            try { preflight = await apkEngine.preflightHead(apk.url); } catch { preflight = null; }
            if (!preflight) {
                cacheProbeFailed = true;
                fromCache = true;
                downloaded = {
                    diskPath: cachedEntry.filePath,
                    sizeBytes: cachedEntry.sizeBytes,
                    sha256: cachedEntry.sha256 || null,
                    cleanupFile: () => { try { resourceGovernor.unmarkFileInUse(cachedEntry.filePath); } catch {} },
                };
                log(`cache hit (probe failed) key=${cacheKey} size=${cachedEntry.sizeBytes}`);
            } else {
                const probeSize = Number(preflight.sizeBytes) || 0;
                const probeTier = apkEngine.tierFor(probeSize);
                if (probeTier === 3 || (probeSize > 0 && probeSize !== Number(cachedEntry.sizeBytes))) {
                    // Current file is Tier 3, or the cached file is
                    // stale (same version, different size) — do NOT
                    // serve the cache; fall through (Tier 3 → link
                    // card, else re-download). The probe result is
                    // reused for the preflight below.
                    log(`cache stale key=${cacheKey} cached=${cachedEntry.sizeBytes} probe=${probeSize} tier=${probeTier}`);
                    cachedEntry = null;
                } else {
                    fromCache = true;
                    downloaded = {
                        diskPath: cachedEntry.filePath,
                        sizeBytes: cachedEntry.sizeBytes,
                        sha256: cachedEntry.sha256 || null,
                        cleanupFile: () => { try { resourceGovernor.unmarkFileInUse(cachedEntry.filePath); } catch {} },
                    };
                    log(`cache hit key=${cacheKey} size=${cachedEntry.sizeBytes} sha256=${(cachedEntry.sha256 || '').slice(0, 12)}`);
                }
            }
        }

        // v8.0 U16 A3-rebase — cache-hit filename (see apkCacheSendPath):
        // a hit must serve a `.apk`-named file, never the raw
        // `<sha256>.bin` cache path. The link is deleted by cleanupFile
        // after the send (finally / worker onDone/onError).
        if (fromCache && downloaded?.diskPath) {
            const sendPath = apkCacheSendPath(downloaded.diskPath, apk.name);
            if (sendPath !== downloaded.diskPath) {
                const prevCleanup = downloaded.cleanupFile;
                downloaded = {
                    ...downloaded,
                    diskPath: sendPath,
                    cleanupFile: () => {
                        try { prevCleanup?.(); } catch {}
                        try { fs.unlinkSync(sendPath); } catch {}
                    },
                };
            }
        }

        // প্রি-ফ্লাইট HEAD — আসল সাইজ (API মেটাডেটা কখনো একা ভরসা নয়)।
        // Cache hit-এ প্রোবের ফলই প্রি-ফ্লাইট (আবার HEAD নয়)।
        if (!preflight) preflight = await apkEngine.preflightHead(apk.url);
        const realSize = Number(preflight.sizeBytes) || Number(apk.size) || 0;
        const tier = apkEngine.tierFor(realSize);
        log(`preflight size=${realSize} tier=${tier} source=${apk.source}${fromCache ? ' (cache)' : ''}`);
        const obb = apkEngine.detectObb(apk.obb);
        const obbText = obb
            ? (obb.kind === 'OBB'
                ? `${obb.sizeBytes ? fmtSize(obb.sizeBytes) : ''} OBB — আলাদা ডাউনলোড লাগবে`
                : `${obb.kind} — Split APK, সব পার্ট একসাথে ইনস্টল করো`)
            : '';

        // v8.0 U16 A5 (G5) — cross-source মিল: APKPure-direct ফাইলের
        // আসল সাইজ Aptoide-র একই-প্যাকেজ সাইজের ২ গুণের বেশি/কম হলে
        // (লাইভ Free Fire: APKPure 14.4MB বনাম Aptoide 163.4MB —
        // ১২ গুণ) ডাউনলোডই নয় — সৎ বার্তা। aptoideSize 0 মানে
        // তুলনা করার মতো Aptoide-তথ্য ছিল না (চেক স্কিপ, ব্লক নয়)।
        if (sizeGate && Number(apk.aptoideSize) > 0 && realSize > 0) {
            const mismatch = sizeGate.checkDeclaredVsActual({ declared: Number(apk.aptoideSize), actual: realSize });
            if (mismatch) {
                log(`size-mismatch aptoide=${mismatch.declared} apkpure=${mismatch.actual} ratio=${mismatch.ratio}x — stopping, no download`);
                if (tracker) await tracker.finish();
                const msg = `⚠️ *${apk.name}* — সোর্সগুলো সাইজে মিলছে না (এক সোর্সে ${fmtSize(mismatch.declared)}, আরেক সোর্সে ${fmtSize(mismatch.actual)}) — ভুল ভ্যারিয়েন্ট হতে পারে, তাই ফাইলটি পাঠানো হয়নি। সঠিক অ্যাপটি নিশ্চিত করে আবার \`.apk ${query}\` চেষ্টা করো।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
        }

        // v8.0 U16 A5 (G2) — 100MB-এর বেশি হলে হ্যাঁ/না কার্ড — ডাউনলোড
        // শুরুর আগেই জিজ্ঞেস (confirmed resume-এ স্কিপ)।
        if (sizeGate) {
            const decision = sizeGate.decideDownload({ sizeBytes: realSize, confirmed });
            if (decision.action === 'confirm') {
                throw sizeGate.sizeConfirmError({
                    kind: 'apk',
                    label: apk.name,
                    source: sourceDisplayName(apk),
                    sizeBytes: realSize,
                    strong: decision.strong,
                    resume: {
                        kind: 'apk',
                        apk: {
                            source: apk.source, name: apk.name, package: apk.package,
                            version: apk.version || '', size: apk.size || 0,
                            downloads: apk.downloads || 0, rating: apk.rating || '',
                            developer: apk.developer || '', minSdk: apk.minSdk || '',
                            minAndroid: apk.minAndroid || '', url: apk.url, obb: apk.obb || null,
                            pageUrl: apk.pageUrl || '', filename: apk.filename || '',
                            aptoideSize: apk.aptoideSize || 0, kind: apk.kind || '',
                        },
                    },
                });
            }
        }

        const cardFields = {
            name: apk.name,
            version: apk.version,
            packageId: apk.package,
            developer: apk.developer,
            // v8.0 U13 — সোর্স + আপলোডার (প্রাইমের দাবি); GitHub-এ
            // ডাউনলোড-সংখ্যার বদলে স্টার দেখানো হয়।
            source: sourceDisplayName(apk),
            uploader: uploaderOf(apk),
            sizeText: realSize ? fmtSize(realSize) : '',
            kindText: apk.kind === 'XAPK' ? 'XAPK' : (obb ? (obb.kind === 'OBB' ? 'APK+OBB' : obb.kind) : 'APK'),
            rating: apk.rating ? String(apk.rating) : '',
            downloads: apk.stars ? `${Number(apk.stars).toLocaleString('en-US')} স্টার` : (apk.downloads ? `${Number(apk.downloads).toLocaleString('en-US')} বার` : ''),
            minSdk: apk.minSdk ? String(apk.minSdk) : (apk.minAndroid ? String(apk.minAndroid) : ''),
            // v8.0 U16 A5 (G4) — 'Verified' শুধু যখন আসল চেক চলেছে
            // (ভার্সন আছে + split/OBB চেক + preflight + ম্যাজিক-বাইট);
            // নইলে সোর্সের নাম + "যাচাই হয়নি" — hardcoded Verified নয়।
            trusted: sizeGate
                ? sizeGate.trustLabel({ version: apk.version, source: sourceDisplayName(apk), splitChecked: true })
                : 'Verified',
            obbText,
            // v8.0 U16 A2.8 — GitHub rich block (only when present;
            // a store APK's card is unchanged).
            description: apk.description || '',
            stars: apk.stars || 0,
            forks: apk.forks || 0,
            assetDownloads: apk.assetDownloads || 0,
            license: apk.license || '',
            language: apk.language || '',
            releaseTag: apk.releaseTag || '',
            releasePublishedAt: apk.releasePublishedAt || '',
            updatedAt: apk.updatedAt || '',
            openIssues: apk.openIssues || 0,
            // v8.0 U16 .apk git LAW (§3.4) — prerelease লেবেল কার্ডে।
            prerelease: apk.prerelease || false,
            // v8.0 U16 A5 (G3) — ফাইলের নিজের পরিচয়: APKPure-direct
            // URL-এর filename প্যারামিটার (থাকলে) কার্ডে ছাপা হয়, যাতে
            // "Free Fire" আর "Storm Arena"-কে লুকাতে না পারে।
            fileName: apk.filename || '',
        };

        // Tier link-only (> 1.8GB): ডাউনলোডই নয় — প্রিমিয়াম হাই-স্পিড কার্ড।
        if (tier === 'link-only') {
            log(`tier3 card sent size=${realSize}`);
            // v7.5 U4 (§3) — স্ট্যাটাস মেসেজ মোছা হয় (early-✅ নয়)।
            if (tracker) await tracker.finish();
            const card = mediaCardBuilder?.buildDirectLinkCard
                ? mediaCardBuilder.buildDirectLinkCard({
                    header: '✦ PRIME APP HUB',
                    title: `${apk.name}${apk.version ? ` (v${apk.version})` : ''}`,
                    detailLines: [
                        sourceDisplayName(apk) ? `সোর্স: ${sourceDisplayName(apk)}` : '',
                        `সাইজ: ${fmtSize(realSize)} — 1.8GB-এর বেশি, তাই WhatsApp দিয়ে পাঠানো যাবে না।`,
                        obbText ? `OBB: ${obbText}` : '',
                        'OBB/Split থাকলে: APK ইনস্টল করে OBB ফাইলটি Android/obb/ ফোল্ডারে রেখে গেম চালাও।',
                    ],
                    downloadUrl: apk.url,
                    mirrorUrl: obb?.url || '',
                    note: 'শুধু বিশ্বস্ত উৎসের অ্যাপ ইনস্টল করো।',
                })
                : `📱 ${apk.name}${apk.version ? ' v' + apk.version : ''}\nআকার: ${fmtSize(realSize)} — 1.8GB-এর বেশি, তাই WhatsApp দিয়ে পাঠানো যাবে না।\n\n⬇ সরাসরি ডাউনলোড করো:\n${apk.url}`;
            await sock.sendMessage(chatId, { text: card }, { quoted: message });
            return false;
        }

        // Tier 1/2: ডিস্ক-স্ট্রিমিং ডাউনলোড (ম্যাজিক-বাইট + RSS ওয়াচডগ)।
        // v7.5 U4 (§3) — ট্র্যাকার download-ধাপে যায় (statusMsg/
        // animator-ফলব্যাক আর নেই — একটাই স্ট্যাটাস মেসেজ)।
        // v8.0 U16 A2.4 — cache hit-এ download-ধাপ নেই (সরাসরি upload)।
        if (tracker && !fromCache) await tracker.setStep('download');
        let lastMilestone = 0;
        let lastReceived = 0; // v8.0 U16 A1.5 — outcome লগের জন্য শেষ-পাওয়া বাইট
        const onProgress = (received, total) => {
            lastReceived = Number(received) || 0;
            // v5.0 লগ: 25% মাইলস্টোনে এক লাইন (প্রতি 2.5s এডিটে নয়)।
            const t = Number(total) || 0;
            if (t > 0) {
                const pct = Math.floor((Number(received) / t) * 100);
                const milestone = Math.floor(pct / 25) * 25;
                if (milestone > lastMilestone) {
                    lastMilestone = milestone;
                    log(`progress ${pct}% (${received}/${t} bytes)`);
                }
            }
            // v7.5 U4 (§3) — ট্র্যাকারই একমাত্র প্রোগ্রেস পথ (২.৮s +
            // ৫% গেট ট্র্যাকারের ভেতরে; statusMsg-এডিট আর নেই)।
            if (tracker) {
                try { tracker.tick(received, total); } catch {}
            }
        };

        try {
            // v8.0 U14 — lease signal ডাউনলোডের আগে ধরা হয় (video.js /
            // play.js-এর মতোই: timeout-এ registry entry সরিয়ে দেওয়া হয়)।
            const _jobSignal = mediaTimeout?.jobLeaseSignal?.(chatId) || null;
            const _jobLease = mediaTimeout?.jobLease?.(chatId) || null;
            if (fromCache) {
                // Cache hit — no download; the outcome log below is
                // the cache line (one line, not two).
                log(`download outcome ok (cache) received=${downloaded.sizeBytes} expected=${realSize}`);
            } else {
                log(`download start tier=${tier} size=${realSize}`);
                downloaded = await apkEngine.downloadApk({
                    url: preflight.finalUrl || apk.url,
                    fileName: sentFileName,
                    sizeBytes: realSize,
                    onProgress,
                    // v5.5-A §3 — Range-resume probe + job lease (stall
                    // abort / execMod timeout destroys the stream mid-flight).
                    acceptRanges: preflight.acceptRanges,
                    signal: _jobSignal,
                    lease: _jobLease,
                });
                log(`download ok sizeBytes=${downloaded.sizeBytes} disk=${downloaded.diskPath}`);
                // v8.0 U16 A1.5 — MANDATORY outcome log at EVERY download
                // exit (Free Fire 18% পরিত্যাগে কোনো লাইনই আসেনি)।
                log(`download outcome ok received=${downloaded.sizeBytes} expected=${realSize}`);
                // v8.0 U16 A2.4 — cache the fresh download (hard-link
                // into the cache dir; the temp file is deleted in the
                // finally, the cache link survives — a retry is a hit).
                if (cacheKey && resourceGovernor?.apkCachePut) {
                    try {
                        await resourceGovernor.apkCachePut(cacheKey, downloaded.diskPath, {
                            sha256: downloaded.sha256 || null, query,
                            packageName: apk.package || '', version: apk.version || '',
                        });
                        log(`cache put key=${cacheKey}`);
                    } catch {}
                }
            }

            // v8.0 U15 — SEND-GUARD REDESIGN (Prime 2026-12-03): lease
            // abort আর ডেলিভারির সিদ্ধান্ত নেয় না — ডিস্কের ফাইলই সত্য।
            // ফাইল সম্পূর্ণ থাকলে (exists + size > 0) দেরিতে হলেও
            // পাঠানো হয় (U14-র guard তৈরি ফাইলটাই ফেলে দিত)। ফাইল না
            // থাকলে / খালি হলে তবেই চুপচাপ ফেরা — ডাউনলোড মাঝপথে
            // মরেছে; ব্যর্থতা catch-এ জানানো হয় (Tier-2 লিংক-কার্ড)।
            const _guardFileComplete = (() => {
                try {
                    const st = fs.statSync(downloaded.diskPath);
                    return st.isFile() && st.size > 0;
                } catch { return false; }
            })();
            if (_jobSignal?.aborted && !_guardFileComplete) {
                log('send-guard: lease aborted and file missing/incomplete on disk — dropping delivery');
                return false;
            }
            if (_jobSignal?.aborted) {
                log('send-guard: lease aborted but file complete on disk — delivering late');
            }
        } catch (dlErr) {
            // v8.0 U16 A1.5 — MANDATORY outcome log (fail-পথেও)।
            log(`download outcome fail code=${(dlErr && dlErr.code) || 'DOWNLOAD_FAILED'} received=${lastReceived} expected=${realSize}`);
            // Tier-2 ফলব্যাক: ওয়াচডগ / CDN টাইমআউটে প্রিমিয়াম লিংক কার্ড —
            // বট কখনো OOM-এ মরে না, ইউজার খালি হাতে ফেরে না।
            // v5.0 — TIER3_OVERFLOW-ও এখানে: স্ট্রিম চলতে 1.8GB ছাড়ালে
            // ডাউনলোড থামে, কিন্তু ইউজার লিংক-কার্ড পায় (generic ব্যর্থতা নয়)।
            if (dlErr && (dlErr.code === 'WATCHDOG_ABORT' || dlErr.code === 'DOWNLOAD_TIMEOUT' || dlErr.code === 'TIER3_OVERFLOW')) {
                const overflow = dlErr.code === 'TIER3_OVERFLOW';
                log(`fallback card sent code=${dlErr.code}`);
                const card = mediaCardBuilder?.buildDirectLinkCard
                    ? mediaCardBuilder.buildDirectLinkCard({
                        header: '✦ PRIME APP HUB',
                        title: `${apk.name}${apk.version ? ` (v${apk.version})` : ''}`,
                        detailLines: [
                            sourceDisplayName(apk) ? `সোর্স: ${sourceDisplayName(apk)}` : '',
                            `সাইজ: ${fmtSize(realSize)}`,
                            overflow
                                ? 'ফাইলটি 1.8GB-এর বেশি হয়ে গেছে — তাই সরাসরি ডাউনলোড বন্ধ করে দেওয়া হয়েছে, নিচের হাই-স্পিড লিংক থেকে নামিয়ে নাও।'
                                : 'সরাসরি আপলোডে সমস্যা হয়েছে — নিচের হাই-স্পিড লিংক থেকে নামিয়ে নাও।',
                            obbText ? `OBB: ${obbText}` : '',
                        ],
                        downloadUrl: apk.url,
                        mirrorUrl: obb?.url || '',
                        note: 'শুধু বিশ্বস্ত উৎসের অ্যাপ ইনস্টল করো।',
                    })
                    : `📱 ${apk.name} — সরাসরি ডাউনলোড করো:\n${apk.url}`;
                await sock.sendMessage(chatId, { text: card }, { quoted: message });
                return false;
            }
            // v8.0 U16 A5 — SIZE_DRIFT / SIZE_UNKNOWN_CAP: ধাপের নামে
            // সৎ ব্যর্থতা (generic "ডাউনলোড ব্যর্থ" নয়)।
            if (dlErr && dlErr.code === 'SIZE_DRIFT') {
                log(`rejected SIZE_DRIFT received=${dlErr.received} expected=${dlErr.expected}`);
                const msg = `⚠️ ডাউনলোডে সাইজ মিলছে না — পাওয়া ${fmtSize(dlErr.received || 0)}, দরকার ${fmtSize(dlErr.expected || realSize)}। সার্ভার ঘোষিত সাইজের চেয়ে অনেক বেশি পাঠাচ্ছে, তাই থামিয়ে দেওয়া হয়েছে — আবার \`.apk ${query}\` চেষ্টা করো।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
            if (dlErr && dlErr.code === 'SIZE_UNKNOWN_CAP') {
                log(`rejected SIZE_UNKNOWN_CAP received=${dlErr.received}`);
                const msg = `⚠️ ফাইলের সাইজ জানা যায়নি, তাই 25MB-এর বেশি blind ডাউনলোড করা হয়নি — সাইজ না জেনে বড় ফাইল নামানো নিরাপদ নয়।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
            if (dlErr && dlErr.code === 'MAGIC_BYTE') {
                log('rejected MAGIC_BYTE — server sent non-APK');
                const msg = '⚠️ সার্ভার APK-এর বদলে ভুল ফাইল পাঠিয়েছে (HTML/এরর পেজ) — ফাইলটি পাঠানো হয়নি। একটু পরে আবার চেষ্টা করো।';
                // v6.0 Unit 6 (§6) — ট্র্যাকার থাকলে এরর edit-in-place
                // (fail() done চিহ্ন দেয়, finally আর মেসেজ মোছে না)।
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
            if (dlErr && dlErr.code === 'DISK_FULL') {
                log(`rejected DISK_FULL size=${realSize}`);
                const msg = `⚠️ সার্ভারের ডিস্কে জায়গা কম — ${fmtSize(realSize)}-এর অ্যাপটি এখন নামানো যাচ্ছে না। পরে আবার চেষ্টা করো।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
            // v8.0 U16 A1.5 — SHORT_FILE: সার্ভার ফাইলটি শেষ না করেই
            // কানেকশন ছেড়েছে (Free Fire 18% আকৃতি) — রিজিউমও ব্যর্থ।
            // অসম্পূর্ণ ফাইল কখনো পাঠানো হয় না; আবার চেষ্টা করলে
            // (A2 ক্যাশ আসার আগে) নতুন করে ডাউনলোড হবে।
            if (dlErr && dlErr.code === 'SHORT_FILE') {
                log(`rejected SHORT_FILE received=${dlErr.received} expected=${dlErr.expected}`);
                const msg = `⚠️ ডাউনলোড অসম্পূর্ণ হয়েছে — পাওয়া ${fmtSize(dlErr.received || 0)}, দরকার ${fmtSize(dlErr.expected || realSize)}। সার্ভার মাঝপথে কানেকশন ছেড়েছে — আবার \`.apk ${query}\` চেষ্টা করো।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
            // v8.0 U16 A2.4 — the download failed, but a previous
            // download may have left a verified copy on disk — serve
            // that instead of the generic failure below.
            const fb = await tryServeFromCache(sock, chatId, message, apk, query, tracker);
            if (fb.handled) {
                handedOff = fb.handedOff;
                return true;
            }
            throw dlErr;
        }

        // v7.5 U4 (§3) — '✅ ডাউনলোড সম্পন্ন' আগেভাগে নয়: ট্র্যাকার
        // upload-ধাপে যায় (statusMsg-এডিট আর নেই)। সাফল্যের চিহ্ন
        // শুধু পাঠানো কার্ড + ✅ রিঅ্যাকশন।
        if (tracker) {
            await tracker.uploading();
        }

        caption = mediaCardBuilder?.buildApkCard
            ? mediaCardBuilder.buildApkCard({
                ...cardFields,
                sizeText: fmtSize(downloaded.sizeBytes || realSize),
                statusText: '🟢 Direct Stream Ready',
                // v8.0 U16 A2.4 — the "⚡ ক্যাশ থেকে" hit line (and the
                // probe-failed note when the version could not be verified).
                cacheHit: fromCache,
                cacheProbeFailed,
            })
            : [
                `📱 ${apk.name}${apk.version ? ' v' + apk.version : ''}`,
                apk.package ? `প্যাকেজ: ${apk.package}` : '',
                `আকার: ${fmtSize(downloaded.sizeBytes || realSize)}`,
                apk.downloads ? `ডাউনলোড: ${Number(apk.downloads).toLocaleString('en-US')} বার` : '',
                'সতর্কতা: শুধু বিশ্বস্ত উৎসের অ্যাপ ইনস্টল করো।',
                BRAND_FOOTER_TEXT,
            ].filter(Boolean).join('\n');

        // v8.0 U16 A2.5 — send disk gate (>500 MB): Baileys creates a
        // ~1× encrypted temp copy while uploading — a send that dies
        // mid-way is worse than an honest "disk full" message.
        const sendSize = downloaded.sizeBytes || realSize;
        const gate = sendDiskGate(sendSize, downloaded.diskPath);
        if (!gate.ok) {
            log(`send disk gate fail size=${sendSize} free=${gate.freeBytes} required=${gate.requiredBytes}`);
            const msg = `⚠️ সার্ভারের ডিস্কে জায়গা কম — ${fmtSize(sendSize)}-এর ফাইল পাঠাতে ${fmtSize(gate.requiredBytes)} খালি জায়গা দরকার, আছে ${fmtSize(Math.max(0, gate.freeBytes))}। পরে আবার চেষ্টা করো।`;
            if (tracker) await tracker.fail(msg);
            else await S.reply(sock, chatId, message, msg);
            return false;
        }

        // v8.0 U16 A2.8 — buttons (a separate interactive message,
        // after the download, before the send; non-fatal — a button
        // failure never blocks the APK itself).
        const buttons = mediaCardBuilder?.apkCardButtons?.(apk) || [];
        if (buttons.length && buttonEngine?.sendInteractiveCard) {
            try {
                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: '⬇️ আরও অপশন — নিচের বাটন চাপো:',
                    buttons,
                    quoted: message,
                });
                log(`buttons sent count=${buttons.length}`);
            } catch (e) {
                log(`buttons failed (non-fatal): ${e?.message || 'unknown'}`);
            }
        }

        const docContent = {
            document: { url: downloaded.diskPath },
            mimetype: 'application/vnd.android.package-archive',
            fileName: sentFileName,
            caption,
        };

        // v8.0 U16 A2.3 — a giant send (>= 50 MB) detaches to the
        // sender worker (the per-chat chain advances; the worker runs
        // at most 2 giant sends, FIFO, and refreshes the card's
        // elapsed time while it runs). Queue-full → inline send.
        if (sendSize >= GIANT_SEND_BYTES && senderWorker?.enqueueSend) {
            const handoff = senderWorker.enqueueSend({
                sendFn: () => sendDocumentWithWatchdog(sock, chatId, docContent, { quoted: message }, sendSize),
                label: `apk:${apk.name || 'app'}`,
                sizeBytes: sendSize,
                chatId,
                onDone: async () => {
                    _sent = true;
                    log('document sent (worker)');
                    if (downloaded?.cleanupFile) { try { downloaded.cleanupFile(); } catch {} }
                    if (tracker) { try { await tracker.finish(); } catch {} }
                },
                onError: async (err) => {
                    log(`worker send failed: ${err?.message || 'unknown'}`);
                    if (downloaded?.cleanupFile) { try { downloaded.cleanupFile(); } catch {} }
                    const msg = 'APK পাঠাতে পারিনি — একটু পরে আবার চেষ্টা করো।';
                    if (tracker) { try { await tracker.fail(msg); } catch {} }
                    else { try { await S.reply(sock, chatId, message, msg); } catch {} }
                },
                onTick: () => { try { tracker?.uploading(); } catch {} },
            });
            if (handoff.accepted) {
                // The worker owns the send now — the finally must NOT
                // finish the tracker or delete the file (onDone/onError
                // do both). The chain advances immediately.
                handedOff = true;
                log(`send handed to worker position=${handoff.position}`);
                return true;
            }
            log('worker queue full — sending inline');
        }

        // v8.0 U16 A1.6 — সেন্ড ওয়াচডগ দিয়ে (start/done লগ + টাইমআউটে
        // লোকাল ফাইল থেকে একবার রিট্রাই)।
        await sendDocumentWithWatchdog(sock, chatId, docContent, { quoted: message }, sendSize);
        _sent = true;
        log('document sent');
        // BUTTONS-PREMIUM (U16 বাটন+সিম্বল §5.2): ফাইল পাঠানোর পর
        // ফলো-আপ কন্ট্রোল কার্ড — শুধু GitHub সোর্সে, রেপো জানা থাকলে।
        // স্টোর-APK-তে রেপো জানা নেই — কোনো কার্ড নয়। best-effort:
        // কার্ড ব্যর্থ হলেও ফাইল ডেলিভারি অক্ষত থাকে।
        if (apk.source === 'github' && apk.owner && apk.repo && typeof buttonEngine?.sendInteractiveCard === 'function') {
            try {
                const hasReleaseApk = apk.kind === 'APK' || apk.kind === 'XAPK';
                const ctrlButtons = [
                    { text: '⌘ সোর্স কোড', id: `.sg ${apk.owner}/${apk.repo}`, type: 'quick_reply' },
                ];
                if (hasReleaseApk) {
                    ctrlButtons.push(
                        { text: '🏷 রিলিজ নাও', id: `.apk get ${apk.owner}/${apk.repo}`, type: 'quick_reply' },
                        { text: '📱 লেটেস্ট APK', id: `.apk get ${apk.owner}/${apk.repo}`, type: 'quick_reply' },
                    );
                }
                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: `✦ ${apk.name}${apk.version ? ` v${apk.version}` : ''}\nআরও কাজ — এক ট্যাপে।`,
                    headerTitle: '✦ PRIME APP HUB',
                    headerSubtitle: '⌘ সোর্স • 🏷 রিলিজ',
                    headerType: 'none',
                    buttons: ctrlButtons,
                    quoted: message
                });
                log(`apk controls sent repo=${apk.owner}/${apk.repo} releaseApk=${hasReleaseApk}`);
            } catch (ctrlErr) {
                log(`apk controls skipped: ${ctrlErr?.message || 'unknown'}`);
            }
        }
        return true;
    } catch (e) {
        // v8.0 U16 A5 (G2) — confirm কার্ড: ডাউনলোড শুরুর আগের জিজ্ঞাসা —
        // এটা ব্যর্থতা নয়, তাই deliver-from-catch / generic পথে যায় না।
        if (e && e.code === 'SIZE_CONFIRM_NEEDED' && sizeGate) {
            const sent = await sizeGate.sendConfirmCard(sock, chatId, message, e);
            if (sent) { log('confirm card sent'); return false; }
        }
        // v8.0 U16 A1.7 — DELIVER-FROM-CATCH: abort/cancel-এরর + ডিস্কে
        // সম্পূর্ণ ফাইল থাকলে ন্যূনতম ডেলিভারি (U15 guard শুধু fetch
        // ফেরার পর চলে — fetch/সেন্ডের মাঝে abort হলে catch-ই শেষ
        // সুযোগ)। ফাইল না থাকলে / খালি হলে সৎ ব্যর্থতা (নিচে)।
        if (!_sent && isAbortLike(e) && downloaded?.diskPath && fileCompleteOnDisk(downloaded.diskPath)) {
            log('delivering late (from catch)');
            try {
                const lateCaption = caption || `📱 ${apk.name}${apk.version ? ' v' + apk.version : ''}\nআকার: ${fmtSize(downloaded.sizeBytes || 0)}\n${BRAND_FOOTER_TEXT}`;
                await sendDocumentWithWatchdog(sock, chatId, {
                    document: { url: downloaded.diskPath },
                    mimetype: 'application/vnd.android.package-archive',
                    fileName: sentFileName,
                    caption: lateCaption,
                }, { quoted: message }, downloaded.sizeBytes || 0);
                _sent = true;
                log('document sent (late, from catch)');
                return true;
            } catch (lateErr) {
                log(`late delivery failed: ${lateErr?.message || 'unknown'}`);
            }
        }
        console.error('[apk] fetch failed:', `query="${query}"`, e && e.message, `site=${callSite()}`);
        const failText = 'APK আনতে পারিনি — একটু পরে আবার চেষ্টা করো।';
        if (tracker) {
            try { await tracker.fail(failText); } catch { await S.reply(sock, chatId, message, failText); }
        } else {
            await S.reply(sock, chatId, message, failText);
        }
        return false;
    } finally {
        // v7.5 U4 (§3) — প্রোগ্রেস মেসেজ সব পথে মোছা হয় (finish()
        // = sock.sendMessage delete, idempotent; fail() হয়ে গেলে done
        // চিহ্ন থাকায় আর মোছে না — এরর-টেক্সট থেকে যায়): সফল পাঠানো,
        // Tier-2 ফলব্যাক, TIER3_OVERFLOW কার্ড, MAGIC_BYTE/DISK_FULL,
        // অপ্রত্যাশিত এরর — কোথাও "0%"-আটকে-থাকা মেসেজ থাকে না।
        // v8.0 U16 A2.3 — a worker handoff owns the tracker + the file
        // (onDone/onError finish/fail the tracker and clean up) — the
        // finally must not delete the file mid-send.
        if (!handedOff) {
            if (tracker) {
                try { await tracker.finish(); } catch {}
            }
            if (downloaded?.cleanupFile) {
                try { downloaded.cleanupFile(); } catch {}
            }
        }
    }
}

/**
 * v8.0 U16 A1.3 — ask-selection delivery (main.js-এর নম্বর-উত্তর
 * পথ থেকে): stored candidate-কে EXACT package-এ রেজলভ করে
 * deliverApk দিয়ে পাঠানো হয় — নামে আবার সার্চ/স্কোরিং নয় (ভুল
 * অ্যাপের ঝুঁকি নেই)। candidate-এ url থাকলে সেটাই ব্যবহার করা হয়,
 * নইলে resolveApkExact(package) (APKPure DIRECT → F-Droid)।
 * ফেরত: true = document পাঠানো হয়েছে, false = অন্য পথ (no-file /
 * লিংক-কার্ড / ব্যর্থতা — বার্তা deliverApk-র ভেতরেই গেছে)।
 */
async function deliverApkSelection(sock, chatId, message, hit) {
    const axios = require('axios');
    let apk = null;
    if (hit && hit.url) {
        apk = { ...hit, source: hit.source || 'aptoide' };
    } else if (hit && hit.owner && hit.repo && githubApk?.resolveDirectRepoApk) {
        // v8.0 U16 .apk git LAW (§3.6) — GitHub-ক্যান্ডিডেট (owner/repo
        // আছে, url/package নেই): GitHub-রেজলভেই যাবে — কখনো
        // resolveApkExact (স্টোর) নয়। নম্বর-উত্তরে ভুল অ্যাপের ঝুঁকি নেই।
        apk = await githubApk.resolveDirectRepoApk(hit.owner, hit.repo, { httpGet: axios.get });
        if (apk && (apk.missingToken || apk.error)) apk = null;
    } else if (hit && hit.package && apkSources?.resolveApkExact) {
        apk = await apkSources.resolveApkExact(hit.package, { httpGet: axios.get });
    }
    if (!apk) {
        log(`selection no-file package=${hit?.package || '(none)'}`);
        await S.reply(sock, chatId, message, `“${hit?.name || hit?.package || ''}” — অ্যাপটি আর পাওয়া যায়নি। আবার \`.apk ${hit?.name || hit?.package || ''}\` চেষ্টা করো।`);
        return false;
    }
    const title = hit.name || hit.package || 'APK';
    const tracker = createProgressTracker ? createProgressTracker(sock, chatId, { title }) : null;
    if (tracker) await tracker.start('search');
    return deliverApk(sock, chatId, message, apk, { tracker, query: title });
}

/**
 * v8.0 U16 A5 (G2) — হ্যাঁ-ট্যাপের resume (main.js থেকে): A1.3-র
 * deliverApkSelection-এর মতোই, কিন্তু confirmed=true নিয়ে —
 * preflight/size/cross-check পুনঃযাচাই হয়, confirm কার্ড আর আসে না।
 */
async function resumeSizeConfirm(sock, chatId, message, entry) {
    const apk = entry?.resume?.apk;
    if (!apk || !apk.url) {
        log('resume invalid entry');
        await S.reply(sock, chatId, message, 'সেই ডাউনলোডটা আর পাওয়া যাচ্ছে না — আবার `.apk <নাম>` চেষ্টা করো।');
        return false;
    }
    const title = apk.name || apk.package || 'APK';
    const tracker = createProgressTracker ? createProgressTracker(sock, chatId, { title }) : null;
    if (tracker) await tracker.start('search');
    return deliverApk(sock, chatId, message, apk, { tracker, query: title, confirmed: true });
}

async function apkCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const query = S.getArgs(message, args, 'apk');
    if (!query) {
        log('usage — empty query');
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    log(`start query="${query}"`);

    // v8.0 U13 — `.apk refresh`: ম্যানিফেস্ট ম্যানুয়াল রিফ্রেশ (৫ মিনিটে ১ বার)।
    if (query.trim().toLowerCase() === 'refresh') {
        if (!downloadCenter) {
            await S.reply(sock, chatId, message, 'ম্যানিফেস্ট মডিউল লোড হয়নি — পরে আবার চেষ্টা করো।');
            return;
        }
        const r = await downloadCenter.refreshDownloadCenter({ httpGet: axios.get });
        if (!r.ok && r.reason === 'rate-limited') {
            await S.reply(sock, chatId, message, '⏳ ম্যানিফেস্ট এইমাত্র রিফ্রেশ করা হয়েছে — ৫ মিনিট পরে আবার চেষ্টা করো।');
            return;
        }
        await S.reply(sock, chatId, message, r.ok
            ? (r.changed ? `✅ ম্যানিফেস্ট আপডেট হয়েছে — ${r.items.length}টি আইটেম।` : `✅ ম্যানিফেস্ট যাচাই করা হয়েছে — নতুন কিছু নেই (${r.items.length}টি আইটেম)।`)
            : '⚠️ ম্যানিফেস্ট আনা যায়নি — পুরনো তথ্য দিয়েই চলছে, পরে আবার চেষ্টা করো।');
        return;
    }

    // v7.5 U4 (§3) — একটাই প্রোগ্রেস ইঞ্জিন: ট্র্যাকারই স্ট্যাটাস
    // মেসেজ (search-ধাপ থেকে শুরু; animator/statusMsg-পথ আর নেই)।
    let tracker = null;
    if (createProgressTracker) {
        tracker = createProgressTracker(sock, chatId, { title: query || 'APK' });
        await tracker.start('search');
    }

    // v8.0 U16 .apk git LAW (§3.1) — রাউটিং (প্রাইমের লক-করা নিয়ম):
    // `.apk git <নাম>` = GitHub-মাত্র (ক্যানোনিকাল); `.apk get <নাম>` =
    // একই রেজলভারের alias (D2); `.apk <নাম>` = স্টোর-মাত্র।
    // খালি `.apk git` (নাম ছাড়া) স্টোরে "git" খুঁজবে না — USAGE।
    if (query.trim().toLowerCase() === 'git') {
        log('usage — bare .apk git');
        if (tracker) await tracker.fail(USAGE);
        else await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        // v8.0 U13 — রাউটিং (প্রাইমের লক-করা নিয়ম):
        // `.apk get <নাম>` / `.apk git <নাম>` = GitHub-মাত্র; `.apk <নাম>` = স্টোর-মাত্র।
        let apk = null;
        const getMatch = /^(?:get|git)\s+(.+)$/i.exec(query.trim());
        if (getMatch) {
            const ghQuery = getMatch[1].trim();
            if (!githubApk) throw new Error('GitHub পথ লোড হয়নি।');
            // v8.0 U16 A1.1 — GitHub URL / owner/repo সরাসরি পার্স:
            // পার্স করা URL কখনো সার্চ/স্কোরিংয়ে যায় না।
            const parsed = githubUrl?.parseGithubRef?.(ghQuery);
            if (parsed && parsed.error === 'ssh') {
                log(`github url ssh rejected query="${ghQuery}"`);
                const msg = 'GitHub লিংক HTTPS দিয়ে দাও (git@ SSH লিংক চলবে না) — যেমন https://github.com/owner/repo';
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return;
            }
            if (parsed && parsed.error === 'not-github') {
                log(`github url not-github query="${ghQuery}"`);
                const msg = 'এটা GitHub লিংক নয় — GitHub রেপোর লিংক দাও, বা `.apk <নাম>` দিয়ে স্টোর থেকে খোঁজো।';
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return;
            }
            if (parsed) {
                const direct = await githubApk.resolveDirectRepoApk(parsed.owner, parsed.repo, { httpGet: axios.get, tag: parsed.tag || null });
                if (direct && direct.missingToken) {
                    log('github missing token');
                    if (tracker) await tracker.fail(MISSING_GITHUB_TOKEN_MSG);
                    else await S.reply(sock, chatId, message, MISSING_GITHUB_TOKEN_MSG);
                    return;
                }
                if (direct && direct.error === 'not-found') {
                    log(`github direct not-found owner=${parsed.owner} repo=${parsed.repo}`);
                    const msg = `“${parsed.owner}/${parsed.repo}” — এই রেপো পাওয়া যায়নি (নাম ভুল, বা প্রাইভেট/মুছে ফেলা)।`;
                    if (tracker) await tracker.fail(msg);
                    else await S.reply(sock, chatId, message, msg);
                    return;
                }
                if (direct && direct.error === 'forbidden') {
                    log(`github direct forbidden owner=${parsed.owner} repo=${parsed.repo}`);
                    const msg = `“${parsed.owner}/${parsed.repo}” — এই রেপো দেখার অনুমতি নেই (প্রাইভেট হতে পারে)।`;
                    if (tracker) await tracker.fail(msg);
                    else await S.reply(sock, chatId, message, msg);
                    return;
                }
                if (direct && direct.error) {
                    log(`github direct failed owner=${parsed.owner} repo=${parsed.repo} error=${direct.error}`);
                    const msg = 'GitHub থেকে রেপো আনা যায়নি — একটু পরে আবার চেষ্টা করো।';
                    if (tracker) await tracker.fail(msg);
                    else await S.reply(sock, chatId, message, msg);
                    return;
                }
                apk = direct;
            } else {
                apk = await githubApk.resolveGithubApk(ghQuery, { httpGet: axios.get });
            }
            if (apk && apk.missingToken) {
                log('github missing token');
                if (tracker) await tracker.fail(MISSING_GITHUB_TOKEN_MSG);
                else await S.reply(sock, chatId, message, MISSING_GITHUB_TOKEN_MSG);
                return;
            }
            // v8.0 U16 .apk git LAW (§3.9) — GitHub-এ না মিললে সৎ
            // বার্তা (শুধু নাম — 'git'/'get' ছাড়া); স্টোরে নয়।
            if (!apk) {
                log(`github not-found query="${ghQuery}"`);
                const ghNotFound = `GitHub-এ “${ghQuery}” পাওয়া যায়নি। স্টোর থেকে খুঁজতে \`.apk ${ghQuery}\` চেষ্টা করো।`;
                if (tracker) await tracker.fail(ghNotFound);
                else await S.reply(sock, chatId, message, ghNotFound);
                return;
            }
        } else if (apkSources) {
            apk = await apkSources.resolveApk(query, { httpGet: axios.get });
        } else {
            const res = await axios.get('https://ws75.aptoide.com/api/7/apps/search', {
                params: { query, limit: 1 },
                timeout: 15000,
            });
            apk = pickApk(res && res.data);
        }
        if (!apk) {
            log(`not-found query="${query}"`);
            const notFound = `“${query}” নামে কোনো অ্যাপ পাওয়া যায়নি।`;
            if (tracker) await tracker.fail(notFound);
            else await S.reply(sock, chatId, message, notFound);
            return;
        }
        // v8.0 U13 — ambiguous: ভুল অ্যাপ পাঠানো নয়, top-3 জিজ্ঞেস।
        // v8.0 U16 A1.3 — ask রেজিস্টার: "1"/"2"/"3" (বাংলা ১২৩-সহ)
        // ৫ মিনিটের মধ্যে — যেকোনো sender, public mode-এ।
        if (apk.ambiguous) {
            log(`ambiguous query="${query}" candidates=${(apk.candidates || []).length}`);
            if (tracker) await tracker.finish();
            // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): ১/২/৩ নম্বর-চিপ — ট্যাপ
            // A1.3 নম্বর-উত্তর পথে চলে (selectedButtonId → rawText)।
            // কার্ড না গেলে টেক্সট-ফলব্যাক অপরিবর্তিত। চিপ শুধু ততগুলোই,
            // যতজন ক্যান্ডিডেট আছে।
            const askBody = buildAmbiguousCard(query, apk.candidates);
            let sentAsk = null;
            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                try {
                    const numChips = (apk.candidates || []).slice(0, 3).map((c, i) => ({
                        text: String(i + 1), id: String(i + 1), type: 'quick_reply'
                    }));
                    if (numChips.length) {
                        sentAsk = await buttonEngine.sendInteractiveCard(sock, chatId, {
                            body: askBody,
                            headerTitle: '✦ PRIME APP HUB',
                            headerSubtitle: '❓ কোন অ্যাপটা চাও?',
                            headerType: 'none',
                            buttons: numChips,
                            quoted: message
                        });
                    }
                } catch {}
            }
            if (!sentAsk) sentAsk = await sock.sendMessage(chatId, { text: askBody }, { quoted: message });
            if (apkAskStore) {
                const senderJid = (message.key && message.key.fromMe)
                    ? (sock.user && sock.user.id)
                    : (message.key.participant || message.key.remoteJid);
                apkAskStore.registerAsk({
                    chatJid: chatId,
                    askerJid: senderJid,
                    kind: 'apk',
                    query,
                    candidates: apk.candidates,
                    stanzaId: sentAsk?.key?.id || null,
                });
                log(`ask registered query="${query}" stanzaId=${sentAsk?.key?.id || '(none)'}`);
            }
            return;
        }
        await deliverApk(sock, chatId, message, apk, { tracker, query });

    } catch (e) {
        // v8.0 U16 A1 — resolve-ধাপের অপ্রত্যাশিত এরর (রেজলভার /
        // GitHub কল থ্রো করলে): জেনেরিক ব্যর্থতা-বার্তা। ডেলিভারি-
        // ধাপের এরর deliverApk-র নিজের catch-এ ধরা হয় (উপরে)।
        console.error('[apk] fetch failed:', `query="${query}"`, e && e.message, `site=${callSite()}`);
        const failText = 'APK আনতে পারিনি — একটু পরে আবার চেষ্টা করো।';
        if (tracker) {
            try { await tracker.fail(failText); } catch { await S.reply(sock, chatId, message, failText); }
        } else {
            await S.reply(sock, chatId, message, failText);
        }
    } finally {
        // v7.5 U4 (§3) — প্রোগ্রেস মেসেজ সব পথে মোছা হয় (finish()
        // idempotent; fail() হয়ে গেলে done চিহ্ন থাকায় আর মোছে না)।
        if (tracker) {
            try { await tracker.finish(); } catch {}
        }
    }
}

module.exports = apkCommand;
module.exports.pickApk = pickApk;
module.exports.sourceDisplayName = sourceDisplayName;
module.exports.uploaderOf = uploaderOf;
module.exports.buildAmbiguousCard = buildAmbiguousCard;
module.exports.MISSING_GITHUB_TOKEN_MSG = MISSING_GITHUB_TOKEN_MSG;
module.exports.USAGE = USAGE;
// v8.0 U16 A1.3/A1.6 — ask-selection + send watchdog (main.js / tests)।
module.exports.deliverApk = deliverApk;
module.exports.deliverApkSelection = deliverApkSelection;
module.exports.resumeSizeConfirm = resumeSizeConfirm;
module.exports.sendDocumentWithWatchdog = sendDocumentWithWatchdog;
module.exports.sendWatchdogMs = sendWatchdogMs;
module.exports.isAbortLike = isAbortLike;
// Media v5.0 §3 — পুরনো 100MB লিমিট বাতিল; টিয়ার সীমা এখন এখানে।
module.exports.TIER1_MAX_BYTES = apkEngine ? apkEngine.TIER1_MAX_BYTES : 100 * 1000000;
module.exports.TIER2_MAX_BYTES = apkEngine ? apkEngine.TIER2_MAX_BYTES : 1800 * 1000000;
