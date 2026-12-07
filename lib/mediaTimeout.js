/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — media-pipeline per-task timeouts
 * (v5.0 fix-up, 2026-12-02)
 *
 * The chat queue default (65s) is SMALLER than the media pipeline budget
 * (resolve 90s + download 90s = up to 180s), so a long media job could be
 * killed by the queue watchdog even though the pipeline itself was still
 * healthy. Media jobs get ONE per-task override (200s); the global 65s
 * default (and the 60s normal-job default in execMod) stay untouched for
 * everything else.
 *
 * Honest residual: videoEngine/apkEngine carry 300s internal download caps,
 * so a genuinely slow video/apk download that needs >~110s after a 90s
 * resolve can still hit this 200s ceiling. The 180s budget above is the
 * directive's stated pipeline budget; per-command tiers are a follow-up
 * if live tests show slow downloads dying.
 */

const { unwrapMessage } = require('./mayaUnwrap');

// 180s stated budget + 20s margin for send/overhead.
const MEDIA_PIPELINE_TIMEOUT_MS = 200 * 1000;
// Sanity cap for any per-task timeout: a caller bug must never wedge a
// queue slot (or a heavy-job slot) for hours.
const MEDIA_PIPELINE_MAX_TIMEOUT_MS = 600 * 1000;

// Media-pipeline commands (dot-command base names, aliases included):
// play (.pl/.ytmp3), song, video (.vd/.yt/.ytmp4), apk, sgit (.sg).
// (Aliases per lib/mayaCommandRegistry.js + the main.js alias map.
//  v8.0 U13-amend: `.sg` এখন `.sgit`-এর alias — সোর্স-zip ডাউনলোডও
//  মিডিয়া-পাইপলাইন, তাই 'sg' + 'sgit' দুটোই 200s পায়।)
const MEDIA_PIPELINE_COMMANDS = new Set([
    'play', 'pl', 'ytmp3',
    'song',
    'video', 'vd', 'yt', 'ytmp4',
    'apk',
    'sgit', 'sg',
]);

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function normalizeDigits(s) {
    return String(s || '').replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

// v8.0 U14 — per-command tiers (live 2026-12-03: `.video` 65s-এ timeout
// খেয়েছে, অথচ 200s মিডিয়া-ক্যাপ থাকার কথা ছিল — যাচাইয়ে দেখা গেছে
// 200s কখনোই play/video-তে পৌঁছায়নি: early dispatch (main.js:4215/4218)
// timeoutMs দেয় না (65s HEAVY ফলব্যাক), আর enqueue-সাইটের detector
// বাটন-ট্যাপ চিনতেই পারে না — লাইভ বাটন-id HMX1-সাইনড টোকেন (base64url
// JSON), তাতে 'M4.' লিটারাল থাকে না। তাই: video 300s (720p/1080p
// ডাউনলোড + সেন্ড), play/apk/sgit 200s আগের মতো। 600s sanity cap
// (MEDIA_PIPELINE_MAX_TIMEOUT_MS) execMod-এ আগেই আছে।
const MEDIA_VIDEO_TIMEOUT_MS = 300 * 1000;
// v8.0 U16 A4 — .xh/.xn join the video tier (300s): HLS download +
// ffmpeg convert + send, same budget as the video family.
const VIDEO_TIMEOUT_COMMANDS = new Set(['video', 'vd', 'yt', 'ytmp4', 'xh', 'xn']);

// v8.0 .movie — মুভি সবচেয়ে লম্বা জব (R2/TURBO থেকে 1.8GB পর্যন্ত
// ডাউনলোড + সেন্ড): 600s tier = execMod-এর sanity cap-এর সমান।
// লিমিটের বাইরে গেলে U15 গার্ডের মতোই slot ছাড়ে, কাজ চলতে থাকে।
const MEDIA_MOVIE_TIMEOUT_MS = 600 * 1000;
const MOVIE_TIMEOUT_COMMANDS = new Set(['movie']);

/**
 * এই bare কমান্ডের কার্যকর timeout (ms) — video-পরিবার 300s, অন্য
 * মিডিয়া-কমান্ড 200s, মিডিয়া নয় এমন কমান্ডে undefined (caller-এর
 * default প্রযোজ্য)। main.js mediaTimeoutFor() এখানেই delegate করে।
 */
function mediaTimeoutForCommand(bareCmd) {
    const c = String(bareCmd || '').toLowerCase();
    if (MOVIE_TIMEOUT_COMMANDS.has(c)) return MEDIA_MOVIE_TIMEOUT_MS;
    if (VIDEO_TIMEOUT_COMMANDS.has(c)) return MEDIA_VIDEO_TIMEOUT_MS;
    if (MEDIA_PIPELINE_COMMANDS.has(c)) return MEDIA_PIPELINE_TIMEOUT_MS;
    return undefined;
}

// HMX1-সাইনড বাটন টোকেনের পেলোড শুধু ডিকোড করা (যাচাই নয় — সিগনেচার
// যাচাই + nonce-খরচ রাউটারের কাজ; এখানে শুধু কোন কমান্ড-পরিবারের ট্যাপ
// তা জানা দরকার, যাতে enqueue-সাইট সঠিক বাজেট দিতে পারে)। ডিকোড ব্যর্থ
// হলে null — কখনো throw করে না। জাল টোকেনে worst-case শুধু লম্বা queue
// বাজেট — ট্যাপ dispatch-এর আগে verifyButtonToken দিয়ে যাচাই হয়ই।
function decodeHmx1ButtonId(str) {
    try {
        const s = String(str || '');
        const m = /HMX1\.([A-Za-z0-9_-]+)\./.exec(s);
        if (!m) return null;
        const payloadStr = m[1];
        const pad = payloadStr.length % 4 === 0 ? '' : '='.repeat(4 - (payloadStr.length % 4));
        const payload = JSON.parse(Buffer.from(payloadStr.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8'));
        return typeof payload?.id === 'string' ? payload.id : null;
    } catch {
        return null;
    }
}

/**
 * এই inbound message-এর মিডিয়া বাজেট (ms) — টেক্সট কমান্ড, bare-number
 * রিপ্লাই, M4 বাটন-id, বা HMX1-সাইনড বাটন-ট্যাপ — যেটাই হোক, সঠিক tier
 * ফেরে; মিডিয়া-জব না হলে undefined। isMediaPipelineMessage() এখানেই
 * delegate করে — একটাই source of truth, দুই জায়গায় ভিন্ন বাজেট নয়।
 */
function mediaTimeoutForMessage(message) {
    try {
        const m = unwrapMessage(message?.message || message || {});

        // 1. Text / caption commands (dot, slash or bang prefix).
        const text = String(
            m?.conversation
            || m?.extendedTextMessage?.text
            || m?.imageMessage?.caption
            || m?.videoMessage?.caption
            || m?.documentMessage?.caption
            || ''
        ).trim();
        const first = text.split(/\s+/)[0] || '';
        const bare = first.replace(/^[./!]/, '').toLowerCase();
        if (bare) {
            const t = mediaTimeoutForCommand(bare);
            if (t != null) return t;
        }

        // 2. Bare-number reply to a quoted message (v5.0 §1 number-reply):
        // the number may resolve to a media command, and the enqueue site
        // cannot know the trigger yet — give it the media deadline too.
        // A bare number that is NOT a menu reply is just chat text and
        // finishes fast, so the longer deadline changes nothing for it.
        // (Target unknown at enqueue time → default 600s media budget —
        // U-M7a: নম্বরটা `.movie pick`-এও গিয়ে পড়তে পারে, যার টায়ার
        // 600s; 200s দিলে সেই জব মাঝপথে 65s/200s-এ মরত।)
        const num = normalizeDigits(text);
        if (/^\d+$/.test(num) && m?.extendedTextMessage?.contextInfo?.quotedMessage) return MEDIA_PIPELINE_MAX_TIMEOUT_MS;

        // 3. Media button clicks: M4.<16-hex> ids are only minted for
        // media buttons (video/audio quality, apk), so their presence
        // marks a media job even though the resolved command is not text.
        // HMX1-সাইনড টোকেনে 'M4.' লিটারাল থাকে না — পেলোড ডিকোড করে
        // ভেতরের কমান্ড দেখা হয় (যাচাই ছাড়া, শুধু বাজেটের জন্য)।
        const ids = [
            m?.buttonsResponseMessage?.selectedButtonId,
            m?.templateButtonReplyMessage?.selectedId,
            m?.listResponseMessage?.singleSelectReply?.selectedRowId,
            m?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson,
        ];
        for (const id of ids) {
            if (typeof id !== 'string') continue;
            if (id.includes('M4.')) return MEDIA_PIPELINE_TIMEOUT_MS;
            // U-M7a — drawer/quick-reply-এর plain dot-command id
            // (`.movie pick …`, `.movie get …`): HMX1 নয়, M4. নেই —
            // আগের কোড এগুলো দেখতেই পেত না, তাই টায়ার 65s-এ পড়ত
            // (live 65s guard-এর কারণ)। শুধু স্পষ্ট ./!/-প্রিফিক্স
            // থাকলেই প্রথম টোকেনকে কমান্ড ধরা হয় — অন্য id-তে নয়।
            const idFirst = id.trim().split(/\s+/)[0] || '';
            if (/^[./!]/.test(idFirst)) {
                const t = mediaTimeoutForCommand(idFirst.replace(/^[./!]/, '').toLowerCase());
                if (t != null) return t;
            }
            const decoded = decodeHmx1ButtonId(id);
            if (decoded) {
                const dFirst = decoded.trim().split(/\s+/)[0] || '';
                const dBare = dFirst.replace(/^[./!]/, '').toLowerCase();
                const t = mediaTimeoutForCommand(dBare);
                if (t != null) return t;
            }
        }
        return undefined;
    } catch {
        return undefined;
    }
}

/**
 * True when this inbound message will run the media pipeline — so the
 * caller (main.js enqueue site) can give its queue task the media
 * deadline instead of the 65s default. Never throws; false on any
 * unexpected shape, so the enqueue path can never break on detection.
 *
 * NOTE: this does NOT call extractTextAndMedia / buttonEngine — that
 * path consumes the one-shot button-token rejection (takeLastTokenRejection)
 * which handleSingleMessage still needs. It reads the raw message only.
 */
function isMediaPipelineMessage(message) {
    return mediaTimeoutForMessage(message) != null;
}

// ── v5.5-A §3 — heartbeat lease ──────────────────────────────────────────
// The static 200s fix-up extended BOTH 65s caps but cancelled NOTHING:
// Promise.race rejects and the caller shows an error while the
// underlying download/upload keeps running (the 1.5GB PUBG symptom —
// red error mid-way, then the file arrives ~1 min later). The lease
// is the PRINCIPLED fix and SUPERSEDES the static policy; the 200s
// stays only as the FALLBACK budget for the queue/execMod races.
//
//   * stall: the lease's stall timer starts on the FIRST heartbeat
//     (first byte / first progress) and resets on every heartbeat.
//     45s with zero bytes → abort('lease-stall'). Before the first
//     heartbeat only the hard cap applies — the resolve phase has no
//     byte progress but its own per-attempt timeouts (30s/20s/12s/40s)
//     + the 90s total budget, so a silent resolve is bounded already.
//   * hard cap: budgetMs (the job's effective timeout, capped at
//     600s == the per-task cap) → abort('lease-expired').
//   * propagation: engines listen to lease.signal (apkEngine already
//     took `signal`; video/audio engines + yt-dlp spawn now do too),
//     so aborting the lease DESTROYS the stream and the child
//     process — the download actually stops.
//   * registry: one lease per chatId, installed at the enqueue site
//     (media jobs) or lazily by execMod (heavy jobs). A settled lease
//     removes itself; cancelJobLease is called in execMod's finally.
const LEASE_STALL_MS = 45 * 1000;
const LEASE_HARD_CAP_MS = 600 * 1000;
const LEASE_REGISTRY_MAX = 50;

const jobLeases = new Map(); // chatId -> lease

function createHeartbeatLease({ budgetMs = MEDIA_PIPELINE_TIMEOUT_MS, stallMs = LEASE_STALL_MS, onAbort } = {}) {
    const hardCapMs = Math.max(
        1000,
        Math.min(Math.floor(Number(budgetMs) || MEDIA_PIPELINE_TIMEOUT_MS), LEASE_HARD_CAP_MS)
    );
    const stallWindowMs = Math.max(1000, Math.floor(Number(stallMs) || LEASE_STALL_MS));
    const controller = new AbortController();
    let settled = false;
    let stallTimer = null;
    let hardTimer = null;
    let lastBeatAt = 0;
    let lastBytes = 0;

    const clearTimers = () => {
        if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; }
        if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
    };
    const settle = (reason) => {
        if (settled) return;
        settled = true;
        clearTimers();
        try { if (!controller.signal.aborted) controller.abort(reason || 'lease-aborted'); } catch {}
        try { if (typeof onAbort === 'function') onAbort(reason || 'lease-aborted'); } catch {}
        try {
            if (lease._registryKey != null && jobLeases.get(lease._registryKey) === lease) {
                jobLeases.delete(lease._registryKey);
            }
        } catch {}
    };
    const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => settle('lease-stall'), stallWindowMs);
        if (stallTimer.unref) stallTimer.unref();
    };

    hardTimer = setTimeout(() => settle('lease-expired'), hardCapMs);
    if (hardTimer.unref) hardTimer.unref();

    const lease = {
        signal: controller.signal,
        budgetMs: hardCapMs,
        stallMs: stallWindowMs,
        get aborted() { return controller.signal.aborted; },
        get lastBeatAt() { return lastBeatAt; },
        get lastBytes() { return lastBytes; },
        heartbeat(bytes) {
            if (settled || controller.signal.aborted) return;
            lastBeatAt = Date.now();
            if (Number.isFinite(Number(bytes))) lastBytes = Number(bytes);
            armStall();
        },
        abort(reason) { settle(reason || 'lease-aborted'); },
        cancel(reason) { settle(reason || 'lease-cancelled'); },
        _registryKey: null,
    };
    return lease;
}

function installJobLease(chatId, lease) {
    if (!chatId || !lease) return null;
    const key = String(chatId);
    // U-M7b — live lease (এখনো abort হয়নি) থাকলে নতুন lease দিয়ে
    // overwrite নয় — পুরনোটাই adopted হয় (রিটার্ন = adopted lease)।
    // Edge (জেনে রাখো): শেয়ার্ড lease-এর hard cap প্রথম জবের creation
    // থেকে চলে — দ্বিতীয় জব বসানো মানে cap রিসেট নয়; দুটো জব একই
    // lease-এ বাঁধা থাকলে প্রথম জবের cap-এ দ্বিতীয়টাও থামে। এটা নীরব
    // kill নয় — গার্ড-ফায়ার লাইন (U-M7c) সেই থামাটা জানিয়ে দেয়।
    const existing = jobLeases.get(key);
    if (existing && !existing.aborted) return existing;
    if (jobLeases.size >= LEASE_REGISTRY_MAX) {
        jobLeases.delete(jobLeases.keys().next().value);
    }
    lease._registryKey = key;
    jobLeases.set(key, lease);
    return lease;
}

function jobLease(chatId) {
    return jobLeases.get(String(chatId || '')) || null;
}

function jobLeaseSignal(chatId) {
    const l = jobLease(chatId);
    return l ? l.signal : null;
}

function abortJobLease(chatId, reason) {
    const l = jobLease(chatId);
    if (!l) return false;
    try { l.abort(reason || 'job-timeout'); } catch {}
    return true;
}

function cancelJobLease(chatId) {
    const l = jobLease(chatId);
    if (!l) return false;
    try { l.cancel('job-done'); } catch {}
    return true;
}

// ── U-M7c — guard-fire observation ─────────────────────────────────────
// কিউ-গার্ড (65s QUEUE_TIMEOUT) ফায়ার করলে chatQueue-র onGuardFire
// কলে — এখানে চ্যাট-ভিত্তিক একবারের নোট থাকে; প্রগ্রেস-রেন্ডারার
// takeGuardFire দিয়ে একবার তুলে প্রগ্রেসে লাইন দেখায়, তারপর নোট
// মুছে যায়। lease abort-এর মতো force-release নয় — শুধু সৎ জানানো
// ("কিউ-গার্ড ছেড়ে দিয়েছে, ফাইল আসছে")।
const GUARD_FIRE_MAX = 200;
const guardFires = new Map(); // chatId -> true
function noteGuardFire(chatId) {
    if (!chatId) return false;
    const key = String(chatId);
    if (guardFires.size >= GUARD_FIRE_MAX && !guardFires.has(key)) {
        guardFires.delete(guardFires.keys().next().value);
    }
    guardFires.set(key, true);
    return true;
}
function takeGuardFire(chatId) {
    if (!chatId) return false;
    const key = String(chatId);
    if (!guardFires.has(key)) return false;
    guardFires.delete(key);
    return true;
}

module.exports = {
    MEDIA_PIPELINE_TIMEOUT_MS,
    MEDIA_PIPELINE_MAX_TIMEOUT_MS,
    MEDIA_VIDEO_TIMEOUT_MS,
    VIDEO_TIMEOUT_COMMANDS,
    MEDIA_MOVIE_TIMEOUT_MS,
    MOVIE_TIMEOUT_COMMANDS,
    MEDIA_PIPELINE_COMMANDS,
    mediaTimeoutForCommand,
    mediaTimeoutForMessage,
    isMediaPipelineMessage,
    decodeHmx1ButtonId,
    LEASE_STALL_MS,
    LEASE_HARD_CAP_MS,
    createHeartbeatLease,
    installJobLease,
    jobLease,
    jobLeaseSignal,
    abortJobLease,
    cancelJobLease,
    noteGuardFire,
    takeGuardFire,
};
