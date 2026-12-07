/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Shared-Core Multi-Session Manager (256MB Extreme Tuned)
 * Fixed:
 *  - Persistent Retry & Conflict Counters Across Reconnects (Eliminates Infinite Reconnect Loops)
 *  - Shared Bounded Group Metadata Cache + getMessage() + View-Once Vault Parity for Sub-Sessions
 *  - Strict Registered creds.json Validation + Automatic .bak Snapshot Restore + Pre-Exit creds Flush
 *  - Built-In Sub-Session Disk Pruner (Prevents ./sessions/<phone> Pre-Key/Session File Bloat)
 *  - Race-Proof Boot Guard (isStale), 3.5s Logout Timeout & Adaptive 256MB RAM Headroom Pre-Flush
 *  - Bangla Digit Support + Phone Validation + Clean Mobile-Safe English Console Logs
 * Upgraded:
 *  - Live Animated Pairing Flow (buttonEngine.createLiveAnimator)
 *  - Real-Banner Interactive Pairing Card with 1-Tap COPY CODE (cta_copy), Cancel & Retry Buttons
 *  - Live Status Tracker (Waiting -> 1m Left -> Connected / Expired) + Interactive .bots Hub
 *  - New Admin Actions: `.delbot all` & `.delbot restart <num>`
 * 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const pino = require('pino');
const NodeCache = require('node-cache');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    jidDecode,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require('@whiskeysockets/baileys');

const settings = require('../settings');
// B1 (Phase B) — session state machine (pure module, no socket/I-O).
// Guarded IIFE like the other optional requires in this file: vm-based
// tests stub require with an allowlist, and boot must never fail on it.
const sessionState = (() => {
    try { return require('./sessionState'); } catch { return null; }
})();
// D3-2 (Final Directive §3) — warm-up gate (same guarded pattern).
const sessionWarmup = (() => {
    try { return require('./sessionWarmup'); } catch { return null; }
})();
// D3-3 (Final Directive §3) — per-session desktop fingerprint (same guarded pattern).
const sessionFingerprint = (() => {
    try { return require('./sessionFingerprint'); } catch { return null; }
})();
// D3-4 (Final Directive §3) — session risk score, shadow-only (same guarded pattern).
const sessionRisk = (() => {
    try { return require('./sessionRisk'); } catch { return null; }
})();
// D3-6 (Final Directive §3) — tenant-scoped message store + socket lock
// (same guarded pattern; lock built ON B5's sessionLock).
const mayaMessageStore = (() => {
    try { return require('./mayaMessageStore'); } catch { return null; }
})();
// D4-1 (Final Directive §4) — canonical deep unwrapper (same guarded pattern).
const mayaUnwrap = (() => {
    try { return require('./mayaUnwrap'); } catch { return null; }
})();
// মেগা-ল্যান্ডিং M6 W6 — পেয়ারিং অনুমোদন স্টোর (ডিফল্ট OFF গেট; same guarded pattern)।
const mayaPairingApproval = (() => {
    try { return require('./mayaPairingApproval'); } catch { return null; }
})();
// D4-5 (Final Directive §4) — per-session crash isolation (same guarded
// pattern; never throws — a crashing sub-session must not stop others).
const sessionCrashGuard = (() => {
    try { return require('./sessionCrashGuard'); } catch { return null; }
})();
// B2 (Phase B) — atomic auth wrapper (same guarded pattern).
const atomicAuth = (() => {
    try { return require('./atomicAuth'); } catch { return null; }
})();
// D3-1 (Final Directive §3) — false-401 quarantine + 3-snapshot rotation,
// built ON B2's atomicAuth (same guarded pattern).
const authQuarantine = (() => {
    try { return require('./authQuarantine'); } catch { return null; }
})();
// B3 (Phase B) — hardware profile caps (same guarded pattern).
const mayaProfileMod = (() => {
    try { return require('./mayaProfile'); } catch { return null; }
})();
// B4 (Phase B) — disconnect policy (pure module, same guarded pattern).
const disconnectPolicy = (() => {
    try { return require('./disconnectPolicy'); } catch { return null; }
})();
// B5 (Phase B) — restart debouncer + per-session lock (same guarded pattern).
const restartDebouncer = (() => {
    try { return require('./restartDebouncer'); } catch { return null; }
})();
const sessionLock = (() => {
    try { return require('./sessionLock'); } catch { return null; }
})();
// B7 (Phase B) — pairing gate + QR card (same guarded pattern).
const pairingGate = (() => {
    try { return require('./pairingGate'); } catch { return null; }
})();
const { resolveWaVersion: resolveSharedWaVersion, clearMemoryCache: clearWaVersionMemoryCache } = require('./waVersion');
const store = require('./lightweight_store');
const { smsg } = require('./myfunc');

const PhoneNumber = (() => {
    try { return require('awesome-phonenumber'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

const hardwareScanner = (() => {
    try { return require('./hardwareScanner'); } catch { return null; }
})();

// STAGE 1 S8 (T-3) — per-tenant contact directory (sub-session wiring)।
// Claude-র lib_sessionManager.js.patch প্যাটার্ন; লোড ব্যর্থ হলে null —
// প্রতিটি কল-সাইট try/catch + optional chaining দিয়ে গার্ড করা, তাই
// sub-session ফ্লো কখনো ভাঙবে না। প্রাইমারি sock এখানে কখনো আসে না
// (প্রাইমারির একমাত্র contact wiring index.js-এর S10 হুক)।
const contactDirectoryMod = (() => {
    try { return require('./contactDirectory'); } catch { return null; }
})();

// ITEM 5 — সেশন-সাইজিং প্যারামিটার: settings.maya.multiSession থেকে
// (reserveMb = প্রাইমারি + সিস্টেমের জন্য সংরক্ষিত RAM; perSessionMb =
// প্রতি সাব-সেশনের আনুমানিক খরচ)। ডিফল্ট 512 / 256 (মাপা মান,
// 2026-11-29 capacity fix: লাইভে ২ সেশনে মোট RSS ~192MB)।
function getSessionSizing() {
    const ms = settings?.maya?.multiSession || {};
    const reserveMb = Number(ms.sessionReserveMb);
    const perSessionMb = Number(ms.perSessionMb);
    return {
        // B3 — fallbacks aligned to the settings defaults (512/256, not the
        // old 768/320 that silently dropped the limit when settings were absent).
        reserveMb: Number.isFinite(reserveMb) ? Math.max(0, reserveMb) : 512,
        perSessionMb: Number.isFinite(perSessionMb) ? Math.max(64, perSessionMb) : 256
    };
}

function getScannerRamMb() {
    try {
        const v = hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    try {
        const eff = systemOptimizer?.getEffectiveRamLimits?.();
        if (Number.isFinite(eff?.containerLimitMb) && eff.containerLimitMb > 0) return eff.containerLimitMb;
    } catch {}
    return 0;
}

const buttonEngine = (() => {
    try { return require('./buttonEngine'); } catch { return null; }
})();

// U1-6 (W1/W7) — mayaErrorReporter (guarded load; না থাকলে null —
// সেশন-ফ্লো আগের মতোই চলে, reporter ছাড়া বুট/রিকানেক্ট থামে না)।
// Senders/sock main.js U1-5 + index.js U1-6 (W1)-এ বসে — এখানে শুধু
// report()/flushQueue() ডাকা হয়; transport যেকোনো জীবিত sock।
const mayaErrorReporterMod = (() => {
    try { return require('./mayaErrorReporter'); } catch { return null; }
})();

/** U1-6 — sessionLabel: শেষ 4 অঙ্কই শুধু (পুরো নম্বর কখনো নয়)। */
function _maskedSessionLabel(phone) {
    try {
        const d = String(phone || '').replace(/\D/g, '').slice(-4);
        return d ? '••••••' + d : '••••••????';
    } catch { return '••••••????'; }
}

/** U1-6 — fire-and-forget রিপোর্ট (await নয়; reporter কখনো throw করে না, তবু guarded)। */
function _fireReporterReport(input) {
    try {
        const _p = mayaErrorReporterMod?.report?.(input);
        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
    } catch {}
}

/** U1-6 (b) — reconnect-flush: queue-তে থাকা কার্ড পাঠানো (guarded, fire-and-forget)। */
function _flushReporterQueue() {
    try {
        const _p = mayaErrorReporterMod?.flushQueue?.();
        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
    } catch {}
}

const callBlockerMod = (() => {
    try { return require('./callBlocker'); } catch { return null; }
})();

const isAdminMod = (() => {
    try { return require('./isAdmin'); } catch { return null; }
})();

const SILENT_LOGGER = pino({ level: 'silent' });
const FATAL_LOGGER = pino({ level: 'fatal' }).child({ level: 'fatal' });

const SESSIONS_ROOT = path.resolve(
    process.cwd(),
    settings.maya?.multiSession?.sessionsRootDir || './sessions'
);
const ROOT_OWNER_NUM = String(settings.rootSuperOwner || settings.ownerNumber || '8801869332798').replace(/\D/g, '');
const PAIRING_TIMEOUT_MS = Math.max(120, Number(settings.pairing?.codeValidWindowSec) || 180) * 1000;
// Fix 6 (Item 4) — live tracker countdown edit interval (ban-safe: 30s).
const PAIRING_COUNTDOWN_EDIT_MS = 30 * 1000;

// কন্টেইনার-সেফ টাইট লিমিটসমূহ (ITEM 5: সাইজ dynamic, স্ক্যানার থেকে)
const MAX_SUB_GROUP_META = 12;
const SUB_GROUP_META_TTL_MS = 5 * 60 * 1000;
const MAX_SUB_SEEN_IDS = 80;
const MAX_VV_VAULT_ITEMS = 45;
const LOGOUT_TIMEOUT_MS = 3500;
const MAX_RETRIES = 6;
const MAX_CONFLICTS = settings?.maya?.session?.maxConflicts ?? 4;
const SUB_PRUNE_LIMITS = Object.freeze({ preKeys: 25, sessions: 45, senderKeys: 30 });

const BANGLA_DIGITS = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });

// গ্লোবাল মাল্টি-সেশন শেয়ার্ড স্টোর (settings.js, isOwner.js ও index.js-এর সাথে ১০০% সিঙ্কড)
if (!(global.__MAYA_SESSION_OWNERS__ instanceof Map)) {
    global.__MAYA_SESSION_OWNERS__ = new Map();
}
if (!global.__MAYA_BOT_SENT_IDS__) global.__MAYA_BOT_SENT_IDS__ = new Set();
if (!global.__MAYA_BOT_INFLIGHT__) global.__MAYA_BOT_INFLIGHT__ = new Map();
if (!global.__MAYA_VV_VAULT__) global.__MAYA_VV_VAULT__ = new Map();

let cachedMainMod = null;
function getMainHandlers() {
    if (!cachedMainMod) cachedMainMod = require('../main');
    return cachedMainMod;
}

let primaryInfo = { sock: null, phone: '', lid: '', isRoot: false, connectedAt: 0 };
let bootedSavedOnce = false;
let isShuttingDown = false;

const subSessions = new Map();

// Fix 8 (Item 4) — সাব-সেশন retry-cache-full লগ থ্রটল: ৬০ সেকেন্ডে সর্বোচ্চ একবার
// (সব সাব-সেশন ক্যাশ মিলিয়ে একটি গ্লোবাল থ্রটল)। সাব-সেশন ফোন ম্যাচের জন্য
// ন্যূনতম ডিজিট: এর চেয়ে ছোট id-তে suffix-ম্যাচ ভুল সেশন ধরতে পারে।
const SUB_RETRY_CACHE_FULL_LOG_THROTTLE_MS = 60 * 1000;
const SUB_PHONE_MATCH_MIN_DIGITS = 10;

const DHAKA_TIME_FMT = new Intl.DateTimeFormat('en-US', {
    timeZone: settings.timezone || 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

function logSub(tag, msg, colorFn = chalk.cyan) {
    let t = '00:00:00';
    try { t = DHAKA_TIME_FMT.format(new Date()); } catch {}
    console.log(`${chalk.gray(`[${t}]`)} ${colorFn(String(tag).toUpperCase().padEnd(8))} ${chalk.gray('|')} ${msg}`);
}

// Fix 9 (Item 4) — boot warning, once, in this file's own logSub style
// (cf. the 'BOOT-ERR' auto-boot warning below): without
// awesome-phonenumber (the `PhoneNumber` IIFE near the top of this file),
// isValidWhatsAppPhone falls back to the strict BD-only check, so a
// non-BD number cannot validate until the library is installed. Placed
// here, after logSub is defined, so the boot timestamp formats correctly.
if (!PhoneNumber) logSub('BOOT', 'awesome-phonenumber unavailable — phone validation falls back to strict BD-only check', chalk.yellow);

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

// Fix 8 (Item 4) — evicting সাব-সেশন retry cache + flush protection।
// node-cache 5.x-এর যাচাই করা আচরণ: maxKeys পূর্ণ হলে set() ECACHEFULL throw করে
// (false ফেরত দেয় না); getTtl(key) লাইভ key-এর absolute expiry (ms) দেয়,
// মেয়াদোত্তীর্ণ/অনুপস্থিত key-এর undefined দেয়। Baileys ক্যাশ অবজেক্টের set/get-ই
// ডাকে, তাই interception instance set override-এ — Baileys-এ পরিবর্তন নেই।
let lastSubRetryCacheFullLogAt = 0;
function pruneExpiredSubRetryKeys(cache) {
    let pruned = 0;
    try {
        for (const k of cache.keys()) {
            if (cache.getTtl(k) === undefined) {
                try { if (cache.del(k)) pruned++; } catch {}
            }
        }
    } catch {}
    return pruned;
}
function countLiveSubRetryKeys(cache) {
    let n = 0;
    try {
        for (const k of cache.keys()) {
            if (cache.getTtl(k) !== undefined) n++;
        }
    } catch {}
    return n;
}
function wrapEvictingSubRetryCache(cache) {
    const origSet = cache.set.bind(cache);
    cache.set = function (key, value, ttl) {
        try {
            return origSet(key, value, ttl);
        } catch (err) {
            if (err?.errorcode !== 'ECACHEFULL' && err?.name !== 'ECACHEFULL') throw err;
            const now = Date.now();
            if (now - lastSubRetryCacheFullLogAt >= SUB_RETRY_CACHE_FULL_LOG_THROTTLE_MS) {
                lastSubRetryCacheFullLogAt = now;
                logSub('CACHE', 'msgRetryCounterCache full — evicting oldest key', chalk.yellow);
            }
            pruneExpiredSubRetryKeys(cache);
            try {
                return origSet(key, value, ttl);
            } catch {}
            const keys = cache.keys();
            if (!keys.length) throw err;
            try { cache.del(keys[0]); } catch {}
            return origSet(key, value, ttl);
        }
    };
    return cache;
}

function getEffectiveRamGuardMb() {
    // ITEM 5 — crit − আসল RAM-এর 5% (আগের max(225, crit−12) বাদ)।
    const totalMb = getScannerRamMb();
    let crit = 0;
    try {
        const eff = systemOptimizer?.getEffectiveRamLimits?.();
        if (Number.isFinite(eff?.criticalLimitMb) && eff.criticalLimitMb > 0) crit = eff.criticalLimitMb;
    } catch {}
    if (!crit && totalMb > 0) crit = Math.round(totalMb * 0.90);
    if (!crit) {
        const cfgCrit = Number(settings.maya?.optimizer?.ramCriticalLimitMb);
        if (Number.isFinite(cfgCrit) && cfgCrit > 0) crit = cfgCrit;
    }
    if (!crit || !totalMb) return Math.max(1, Math.round((crit || 0) - (totalMb * 0.05)));
    return Math.max(1, Math.round(crit - (totalMb * 0.05)));
}

// Fix 3.3 (Item 3 §2.2) — tri-metric sizing knobs. The settings live in
// settings.maya.multiSession (defined by fix 3.2); every read below falls
// back to the plan default when the setting is absent, so this file works
// with or without the 3.2 settings patch. No number here is a sizing
// decision on its own — all thresholds come from settings.
function getMultiSessionKnobs() {
    const ms = settings?.maya?.multiSession || {};
    const hl = settings?.maya?.healer || {};
    const num = (v, def, min, max) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, n));
    };
    return {
        // CPU: per-session vCPU share / reserve for primary + system.
        // B3 — fallback aligned to the settings default (0.1, not 0.25).
        perSessionVcpu: num(ms.perSessionVcpu, 0.1, 0.1, 1.0),
        cpuReserveVcpu: num(ms.cpuReserveVcpu, 0.5, 0, 4),
        // Admission guard when the vCPU quota is unlimited (normalized
        // 1-minute load above this rejects a new session).
        cpuLoadMax: num(ms.cpuLoadMax, 0.85, 0.5, 0.99),
        // Disk: per-session MB + headroom reused from healer settings.
        perSessionDiskMb: num(ms.perSessionDiskMb, 50, 10, 1024),
        diskFreeMinMb: num(hl.diskFreeMinMb, 500, 0, 100000),
        diskFreeMinPct: num(hl.diskFreeMinPct, 10, 1, 50),
        // Reconnect jitter (fix 3.7) / boot stagger (fix 3.7).
        reconnectJitterPct: num(ms.reconnectJitterPct, 25, 0, 50),
        bootJitterMs: num(ms.bootJitterMs, 2000, 0, 10000),
        // Circuit-breaker window (fix 3.6) / proxy watchdog rate (fix 3.5).
        cbMaxFatal: num(ms.cbMaxFatal, 3, 1, 10),
        cbWindowMs: num(ms.cbWindowMs, 900000, 60000, 3600000),
        proxyMsgRateMax: num(ms.proxyMsgRateMax, 60, 10, 600)
    };
}

function getHardwareSnapshotSafe() {
    try { return hardwareScanner?.getHardwareSnapshot?.() || null; } catch { return null; }
}

// B3 — profile cap (LITE 2 / STANDARD 15 / ULTRA 20) from mayaProfile;
// falls back to the settings features table (STANDARD) when mayaProfile
// failed to load, so the limit never silently unclamps.
function getProfileCap() {
    try {
        const c = Number(mayaProfileMod?.getProfileReport?.()?.caps?.maxSubSessions);
        if (Number.isFinite(c) && c > 0) return Math.max(2, Math.floor(c));
    } catch {}
    const std = Number(settings?.maya?.features?.maxSubSessions?.standard);
    return Number.isFinite(std) && std > 0 ? Math.max(2, Math.floor(std)) : 15;
}

// B5 (Q4) — per-profile boot gap: LITE 5000 / STANDARD 2000 / ULTRA 2000
// + jitter 0–1000ms (settings.maya.session.bootGapMs overrides).
function getBootGapMs() {
    let profile = '';
    try { profile = String(mayaProfileMod?.getProfileReport?.()?.profile || '').toUpperCase(); } catch {}
    const gaps = settings?.maya?.session?.bootGapMs || {};
    const base = profile === 'LITE' ? (Number(gaps.lite) || 5000)
        : profile === 'ULTRA' ? (Number(gaps.ultra) || 2000)
        : (Number(gaps.standard) || 2000);
    return base + randomInt(0, 1000);
}

// B6 (Phase B) — STARTING-stuck check (Q2: LOG + NOTICE ONLY by default).
// Called on every 'connecting' observation while STARTING. Returns the
// check result. autoFail=false (default) NEVER marks FAILED; autoFail=true
// (opt-in) marks FAILED + sets record.startingStuckFailed so the close
// handler skips further reconnects (no-retry) until a manual .addbot.
function _checkStartingStuck(cleanPhone) {
    const knobs = settings?.maya?.session?.startingStuck || {};
    const thresholdCount = Number(knobs.thresholdCount) || 10;
    const thresholdMs = Number(knobs.thresholdMs) || 300000;
    const autoFail = knobs.autoFail === true;
    let chk = { stuck: false, reason: null, observations: 0, elapsedMs: 0, alreadyNotified: false, action: 'none' };
    try { chk = sessionState?.checkStartingStuck?.(cleanPhone, { thresholdCount, thresholdMs, autoFail }) || chk; } catch {}
    if (!chk.stuck || chk.alreadyNotified) return chk;
    try { sessionState?.markStartingStuckNotified?.(cleanPhone); } catch {}
    const detail = chk.reason === 'count'
        ? `${chk.observations} consecutive STARTING observations (threshold ${thresholdCount})`
        : `${Math.round(chk.elapsedMs / 1000)}s in STARTING (threshold ${thresholdMs / 1000}s)`;
    if (chk.action === 'fail') {
        try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.FAILED, { startingStuck: true, reason: chk.reason }); } catch {}
        const rec = subSessions.get(cleanPhone);
        if (rec) rec.startingStuckFailed = true;
        logSub('STARTING-STUCK', `+${cleanPhone} stuck in STARTING: ${detail} — autoFail ON: marked FAILED, no more retries.`, chalk.red);
        _fireReporterReport({
            type: 'session',
            message: `সাব-সেশন STARTING-এ আটকে গেছে (${detail}) — autoFail অন থাকায় FAILED করা হয়েছে, আর রিকানেক্ট হবে না।`,
            file: 'lib/sessionManager.js',
            function: '_checkStartingStuck',
            sessionLabel: _maskedSessionLabel(cleanPhone)
        });
    } else {
        logSub('STARTING-STUCK', `+${cleanPhone} stuck in STARTING: ${detail} — autoFail OFF (default): log + notice only, reconnect continues.`, chalk.yellow);
        _fireReporterReport({
            type: 'session',
            message: `সাব-সেশন STARTING-এ আটকে গেছে (${detail}) — এখনো রিকানেক্ট চলছে; .delbot দিয়ে রিস্টার্ট দিলে ঠিক হতে পারে।`,
            file: 'lib/sessionManager.js',
            function: '_checkStartingStuck',
            sessionLabel: _maskedSessionLabel(cleanPhone)
        });
    }
    return chk;
}

// B5 — shared shutdown flag: index.js reads it so the primary reconnect
// and the sub-session lifecycle agree on whether the process is stopping.
function isSessionManagerShuttingDown() {
    return isShuttingDown;
}

// B5 — soft restart ONLY: shutdownAllSubSessions() sets the flag, but a
// soft restart stays in-process — if the flag persisted, isStale() would
// reject every later startSubSession (i.e. .addbot broken until the
// process restarts). The process-exit path never calls this.
function clearShutdownFlag() {
    isShuttingDown = false;
}

function getMaxSessionsLimitDetail() {
    const knobs = getMultiSessionKnobs();
    const { reserveMb, perSessionMb } = getSessionSizing();
    const cap = Number(settings.maya?.multiSession?.maxSessions);
    // Upper cap comes from settings MAX_SESSIONS alone now (clamp max 100
    // in settings.js, fix 3.2) — the old hardcoded Math.min(25, …) ceiling
    // in code is gone, per plan §2.2.
    const upperCap = Number.isFinite(cap) && cap > 0 ? Math.min(100, Math.max(2, Math.floor(cap))) : 25;
    // B3 — profile cap enters the min(): limit = min(tri-metric, profile cap).
    const profileCap = getProfileCap();
    const snap = getHardwareSnapshotSafe();

    // RAM — the existing formula, unchanged.
    const totalMb = getScannerRamMb();
    const ramCap = (!totalMb || totalMb <= 0)
        ? 2
        : Math.max(2, Math.min(upperCap, Math.floor((totalMb - reserveMb) / perSessionMb)));

    // CPU — (vcpu − reserve) / perSession. An unlimited quota cannot bind,
    // so it caps at upperCap and the admission-time load guard (below)
    // does the real work instead; an unknown vCPU never blocks.
    const cpuUnlimited = snap?.vcpuUnlimited === true;
    let cpuCap;
    if (cpuUnlimited) cpuCap = upperCap;
    else {
        const vcpu = Number(snap?.vcpu);
        cpuCap = (Number.isFinite(vcpu) && vcpu > 0)
            ? Math.max(2, Math.floor((vcpu - knobs.cpuReserveVcpu) / knobs.perSessionVcpu))
            : upperCap;
    }

    // Disk — (free − headroom) / perSession. Headroom reuses the healer
    // keys (max of absolute MB and % of total). A null disk snapshot
    // skips the disk cap entirely instead of blocking (note: Number(null)
    // is 0, so null must be checked BEFORE coercing).
    let diskCap;
    let diskHeadroomMb = 0;
    const diskFreeRaw = snap?.diskFreeMb;
    const diskTotalRaw = snap?.diskTotalMb;
    const diskFreeMb = Number(diskFreeRaw);
    const diskTotalMb = Number(diskTotalRaw);
    if (diskFreeRaw == null || !Number.isFinite(diskFreeMb) || diskFreeMb < 0) diskCap = upperCap;
    else {
        diskHeadroomMb = Math.max(
            knobs.diskFreeMinMb,
            (diskTotalRaw == null || !Number.isFinite(diskTotalMb) ? 0 : diskTotalMb) * knobs.diskFreeMinPct / 100
        );
        diskCap = Math.max(2, Math.floor((diskFreeMb - diskHeadroomMb) / knobs.perSessionDiskMb));
    }

    const limit = Math.max(2, Math.min(upperCap, profileCap, ramCap, cpuCap, diskCap));
    // Which cap binds (ties prefer RAM, then CPU, then disk, then profile).
    let bindingCap = 'upper';
    let bindingValue = upperCap;
    for (const [name, value] of [['ram', ramCap], ['cpu', cpuCap], ['disk', diskCap], ['profile', profileCap]]) {
        if (value < bindingValue) { bindingCap = name; bindingValue = value; }
    }
    return { limit, upperCap, profileCap, ramCap, cpuCap, diskCap, bindingCap, bindingValue, cpuUnlimited, diskHeadroomMb };
}

function getMaxSessionsLimit() {
    // ITEM 5 — dynamic tri-metric limit (fix 3.3): the number is
    // max(2, min(upperCap, ramCap, cpuCap, diskCap)); the breakdown
    // lives in getMaxSessionsLimitDetail() (used by the .addbot message).
    return getMaxSessionsLimitDetail().limit;
}

// Fix 3.3 — unlimited-vCPU admission guard. When the cgroup quota is
// unlimited, cpuCap cannot bind, so a new session is admitted only while
// the normalized 1-minute CPU load (os.loadavg()[0] / vcpu, from
// systemOptimizer.getCpuLoadSnapshot()) stays under SESSION_CPU_LOAD_MAX.
// Unknown/unavailable load data never blocks admission.
function checkCpuLoadAdmission() {
    const snap = getHardwareSnapshotSafe();
    if (snap?.vcpuUnlimited !== true) return { ok: true };
    let load = null;
    try { load = systemOptimizer?.getCpuLoadSnapshot?.(); } catch { load = null; }
    if (!load || !Number.isFinite(load.cpuLoad1m)) return { ok: true };
    const max = getMultiSessionKnobs().cpuLoadMax;
    if (load.cpuLoad1m > max) {
        return {
            ok: false,
            error: `⚠️ CPU লোড বেশি (\`${load.cpuLoad1m}\` > ${max}) — vCPU কোটা আনলিমিটেড, তাই নতুন সেশন এখন নেওয়া যাচ্ছে না। লোড কমলে আবার চেষ্টা করো।`
        };
    }
    return { ok: true };
}

// Fix 3.7 (Item 3 §2.6) — reconnect jitter. selfHealer.randomInt is NOT
// exported (module-local there), so the helpers live here; jitteredDelay
// is exported for the primary reconnect path in index.js.
// jitteredDelay: waitMs * (1 ± jitterPct) with SESSION_RECONNECT_JITTER_PCT
// (default 25, clamped 0–50 in getMultiSessionKnobs). A 0% setting or a
// non-positive wait returns the wait unchanged (or 0).
function randomInt(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function jitteredDelay(waitMs) {
    const wait = Math.round(Number(waitMs));
    if (!Number.isFinite(wait) || wait <= 0) return 0;
    const pct = getMultiSessionKnobs().reconnectJitterPct;
    if (!pct) return wait;
    const factor = 1 + (Math.random() * 2 - 1) * (pct / 100);
    return Math.max(0, Math.round(wait * factor));
}

function getTheme() {
    return buttonEngine?.getActiveTheme?.() || {
        topLeft: '╭─◈',
        side: '│',
        bot: '╰───────────────────◈',
        bullet: '✦',
        cmdBullet: '▸'
    };
}

function toEnglishDigits(str = '') {
    return String(str || '').replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] || d);
}

// Fix 6 (Item 4) — countdown display uses Bengali digits ("২:৩০ বাকি"),
// matching the rest of the Bengali UI strings in this file.
const EN_TO_BN_DIGITS = Object.freeze({ '0': '০', '1': '১', '2': '২', '3': '৩', '4': '৪', '5': '৫', '6': '৬', '7': '৭', '8': '৮', '9': '৯' });
function toBanglaDigits(str = '') {
    return String(str || '').replace(/[0-9]/g, (d) => EN_TO_BN_DIGITS[d] || d);
}

function normalizePhone(raw = '') {
    // Fix 9 (Item 4) — single source of truth is settings.normalizePhone
    // (inlined in settings.js with the configured defaultCountry).
    // The inline copy of the BD rules that
    // used to live in the fallback branch below is gone; if settings is
    // unavailable, fail closed ('') instead of guessing with a stale copy.
    // Bangla digits are converted first (same as before) — the canonical
    // function only handles ASCII digits.
    const eng = toEnglishDigits(raw);
    if (typeof settings.normalizePhone === 'function') {
        return settings.normalizePhone(eng);
    }
    return '';
}

function isValidWhatsAppPhone(cleanPhone = '') {
    if (!cleanPhone || cleanPhone.length < 10 || cleanPhone.length > 15) return false;
    if (cleanPhone.startsWith('880')) return /^8801[3-9]\d{8}$/.test(cleanPhone);
    if (PhoneNumber) {
        try { return Boolean(PhoneNumber(`+${cleanPhone}`).isValid()); } catch {}
    }
    // Fix 9 (Item 4) — STRICT fallback when awesome-phonenumber is absent:
    // only a valid BD number passes (length is already checked above).
    // The old `return true` here validated any 10-15 digit string whenever
    // the library failed to load.
    return /^8801[3-9]\d{8}$/.test(cleanPhone);
}

function normalizeLid(raw = '') {
    if (typeof settings.normalizeLid === 'function') return settings.normalizeLid(raw);
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function withTimeout(promise, ms = 5000, fallback = null) {
    let timer = null;
    const t = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise).catch(() => fallback), t]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function atomicWriteFile(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        // B2 — fsync the temp file before rename (durability, not just atomicity).
        try { const fd = fs.openSync(tmp, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {}
        fs.renameSync(tmp, filePath);
    } catch (err) {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        throw err;
    }
}

// ==================================================
// ১. সেশন ভ্যালিডেশন, স্ন্যাপশট রিস্টোর ও ডিস্ক প্রুনার (২৫৬MB সেফ)
// ==================================================
function isValidRegisteredCreds(parsed) {
    return Boolean(
        parsed &&
        typeof parsed === 'object' &&
        parsed.registered === true &&
        parsed.me?.id &&
        parsed.noiseKey &&
        parsed.signedIdentityKey
    );
}

function backupSubCreds(sessionDir) {
    // B2 — throttled backup (max once per 6h) with .bak + .prev.bak rotation.
    if (atomicAuth?.backupCredsThrottled) {
        try {
            const res = atomicAuth.backupCredsThrottled(path.join(sessionDir, 'creds.json'), { isValid: isValidRegisteredCreds });
            // D3-1 — 3-snapshot rotation on the same throttle cadence
            // (rotateSnapshots throttles itself; best-effort, never throws).
            try {
                const _qKnobs = settings?.maya?.auth?.quarantine || {};
                authQuarantine?.rotateSnapshots?.(path.join(sessionDir, 'creds.json'), {
                    isValid: isValidRegisteredCreds,
                    snapshots: Number(_qKnobs.snapshots) || 3
                });
            } catch {}
            return Boolean(res.backedUp);
        } catch { return false; }
    }
    try {
        const credsPath = path.join(sessionDir, 'creds.json');
        if (!fs.existsSync(credsPath)) return false;
        const raw = fs.readFileSync(credsPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!isValidRegisteredCreds(parsed)) return false;
        atomicWriteFile(path.join(sessionDir, 'creds.json.bak'), raw);
        return true;
    } catch {
        return false;
    }
}

function ensureValidOrRestoreSubCreds(sessionDir) {
    const credsPath = path.join(sessionDir, 'creds.json');
    const bakPath = path.join(sessionDir, 'creds.json.bak');

    // B2 — quarantine path first: corrupt live is renamed to .corrupt-<ts>
    // (NEVER deleted), then .bak is restored. Falls through to the legacy
    // path only when atomicAuth failed to load.
    if (atomicAuth?.restoreCredsQuarantine) {
        try {
            const q = atomicAuth.restoreCredsQuarantine(credsPath, {
                isValid: isValidRegisteredCreds,
                onReport: (msg) => { try { logSub('CREDS', `atomicAuth: ${msg}`, chalk.yellow); } catch {} }
            });
            if (q.alreadyValid) return true;
            if (q.restored) {
                console.log('[SubSession] Restored sub creds from .bak (quarantine path)');
                return true;
            }
            if (q.quarantined) return false;
        } catch {}
    }

    if (fs.existsSync(credsPath)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
            if (isValidRegisteredCreds(parsed)) return true;
        } catch {}
    }

    if (fs.existsSync(bakPath)) {
        try {
            const raw = fs.readFileSync(bakPath, 'utf8');
            const parsed = JSON.parse(raw);
            if (isValidRegisteredCreds(parsed)) {
                // Item 2 (optional audit trail) — log the .bak mtime we restore from.
                const bakSt = (() => { try { return fs.statSync(bakPath); } catch { return null; } })();
                atomicWriteFile(credsPath, raw);
                console.log(`[SubSession] Restored sub creds from .bak (bak mtime ${bakSt ? new Date(bakSt.mtimeMs).toISOString() : 'unknown'})`);
                return true;
            }
        } catch {}
    }
    return false;
}

function pruneSubSessionDiskFiles(targetPhone = '') {
    let removed = 0;
    try {
        if (!fs.existsSync(SESSIONS_ROOT)) return 0;
        const dirs = targetPhone
            ? [targetPhone]
            : fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

        for (const name of dirs) {
            const dir = path.join(SESSIONS_ROOT, name);
            if (!fs.existsSync(dir)) continue;

            const buckets = { preKeys: [], sessions: [], senderKeys: [] };
            let files = [];
            try { files = fs.readdirSync(dir); } catch { continue; }

            for (const f of files) {
                if (f === 'creds.json' || f === 'creds.json.bak') continue;
                const full = path.join(dir, f);
                let mtime = 0;
                try { mtime = fs.statSync(full).mtimeMs; } catch { continue; }

                if (f.startsWith('pre-key-')) buckets.preKeys.push({ full, mtime });
                else if (f.startsWith('session-')) buckets.sessions.push({ full, mtime });
                else if (f.startsWith('sender-key-')) buckets.senderKeys.push({ full, mtime });
            }

            for (const [key, list] of Object.entries(buckets)) {
                const limit = SUB_PRUNE_LIMITS[key];
                if (list.length <= limit) continue;
                list.sort((a, b) => a.mtime - b.mtime);
                const toDelete = list.length - limit;
                for (let i = 0; i < toDelete; i++) {
                    try { fs.unlinkSync(list[i].full); removed += 1; } catch {}
                }
            }
        }
    } catch {}
    return removed;
}

// ==================================================
// ২. জিরো-লুপ আউটগোয়িং ট্র্যাকার ও View-Once ভল্ট প্যারিটি
// ==================================================
function cacheIncomingViewOnce(mek, phone = '') {
    try {
        const id = mek?.key?.id;
        let cur = mek?.message;
        if (!id || !cur || typeof cur !== 'object') return;
        // VV-FIX D1 — wrapper-check BEFORE any full unwrap (lib pattern):
        // modern flagless V2 inner nodes carry no viewOnce flag, so the
        // old "unwrap fully, then flag-check" silently dropped them.
        // Peel only the ephemeral/deviceSent shells, then check wrapper
        // presence (lib/viewOnceVault.js captureIncomingViewOnce).
        for (let i = 0; i < 4; i++) {
            if (cur?.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
            else if (cur?.deviceSentMessage?.message) cur = cur.deviceSentMessage.message;
            else break;
        }
        const isVV = mayaUnwrap?.isViewOnceMessage
            ? mayaUnwrap.isViewOnceMessage(cur)
            : Boolean(
                cur.viewOnceMessage ||
                cur.viewOnceMessageV2 ||
                cur.viewOnceMessageV2Extension ||
                cur.imageMessage?.viewOnce ||
                cur.videoMessage?.viewOnce ||
                cur.audioMessage?.viewOnce ||
                cur.ptvMessage?.viewOnce
            );
        if (!isVV) return;
        // VV-FIX D1 — arrival diagnostics (booleans/metadata only): a
        // key-less arrival is the A-signal for the next diagnosis.
        try {
            const _diag = require('./viewOnceDiagnostics');
            if (typeof _diag?.logArrivalFromMessage === 'function') _diag.logArrivalFromMessage(mek, cur);
        } catch {}
        // Fix 3.4 — the vault stays ONE global map keyed by message id:
        // view-once recovery looks entries up by bare message id (the disk
        // vault in lib/viewOnceVault.js shares the same keying), so a
        // per-record map or phone-prefixed keys would orphan sub-session
        // entries from every reader. Message ids are globally unique, so
        // sessions cannot collide on keys; the owning phone is tagged on
        // the value instead, so an entry is attributable to its session.
        global.__MAYA_VV_VAULT__.set(id, { key: mek.key, message: cur, ts: Date.now(), phone: phone || '' });
        while (global.__MAYA_VV_VAULT__.size > MAX_VV_VAULT_ITEMS) {
            global.__MAYA_VV_VAULT__.delete(global.__MAYA_VV_VAULT__.keys().next().value);
        }
    } catch {}
}

function trackBotSentId(id, jid = '') {
    if (!id) return;
    global.__MAYA_BOT_SENT_IDS__.add(id);
    if (global.__MAYA_BOT_SENT_IDS__.size > 240) {
        global.__MAYA_BOT_SENT_IDS__.delete(global.__MAYA_BOT_SENT_IDS__.values().next().value);
    }
    try { global.__MAYA_TRACK_BOT_OUTGOING__?.(jid, id); } catch {}
}

// Fix 3.4 (Item 3 §2.3a) — the in-flight key is now `${phone}:${bareJid}`
// instead of the bare JID: two sessions sending to the same JID used to
// share one counter, so one session's release could cancel the other's
// in-flight mark. The primary socket keeps the bare key (its writer in
// index.js is unchanged); the reader (__MAYA_IS_BOT_OUTGOING__ in
// index.js) matches a bare key OR any phone-prefixed key for the JID.
function markInFlightSend(jid, phone = '') {
    const bare = String(jid || '').split('@')[0].split(':')[0];
    if (!bare) return () => {};
    const key = phone ? `${phone}:${bare}` : bare;
    global.__MAYA_BOT_INFLIGHT__.set(key, (global.__MAYA_BOT_INFLIGHT__.get(key) || 0) + 1);
    let released = false;
    return (capturedId = false) => {
        if (released) return;
        released = true;
        const graceMs = capturedId ? 250 : 1100;
        const t = setTimeout(() => {
            const left = (global.__MAYA_BOT_INFLIGHT__.get(key) || 1) - 1;
            if (left <= 0) global.__MAYA_BOT_INFLIGHT__.delete(key);
            else global.__MAYA_BOT_INFLIGHT__.set(key, left);
        }, graceMs);
        if (t.unref) t.unref();
    };
}

function wrapSocketOutgoingTracker(sock, phone = '', record = null) {
    const origSend = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, content, options = {}) => {
        const release = markInFlightSend(jid, phone);
        let gotId = false;
        try {
            const sent = await origSend(jid, content, options);
            if (sent?.key?.id) {
                trackBotSentId(sent.key.id, jid);
                gotId = true;
            }
            // Fix 3.5 — proxy counter: one successful outbound send.
            if (record) { record.msgsOut = (record.msgsOut || 0) + 1; record.lastMsgAt = Date.now(); }
            return sent;
        } finally {
            release(gotId);
        }
    };

    const origRelay = sock.relayMessage.bind(sock);
    sock.relayMessage = async (jid, message, options = {}) => {
        let gotId = false;
        if (options?.messageId) {
            trackBotSentId(options.messageId, jid);
            gotId = true;
        }
        const release = markInFlightSend(jid, phone);
        try {
            const resId = await origRelay(jid, message, options);
            if (typeof resId === 'string' && resId) {
                trackBotSentId(resId, jid);
                gotId = true;
            }
            // Fix 3.5 — proxy counter: one successful outbound relay.
            if (record) { record.msgsOut = (record.msgsOut || 0) + 1; record.lastMsgAt = Date.now(); }
            return resId;
        } finally {
            release(gotId);
        }
    };
}

// Fix 3.5 (Item 3 §2.4) — proxy watchdog. This is LOAD-SHEDDING by a
// proxy metric, NOT a RAM measurement: in this shared process there is no
// per-session RSS/heap, so the only honest per-session signal is traffic
// (inbound msg rate) + cache pressure. When a session passes
// SESSION_PROXY_MSG_RATE_MAX (default 60 msg/min) in a 60s window, ONLY
// that session's msgCache is flushed and its seenIds cleared, and the
// owner is alerted (throttled, at most once per 5 minutes). The socket is
// NEVER closed for this.
const PROXY_ALERT_THROTTLE_MS = 5 * 60 * 1000;
const PROXY_RATE_WINDOW_MS = 60 * 1000;
function checkProxyWatchdog(record, notifyTextFn) {
    if (!record) return;
    const now = Date.now();
    if (!record.msgRateWindowStart || now - record.msgRateWindowStart >= PROXY_RATE_WINDOW_MS) {
        record.msgRateWindowStart = now;
        record.msgsInWindow = 0;
    }
    record.msgsInWindow = (record.msgsInWindow || 0) + 1;
    const max = getMultiSessionKnobs().proxyMsgRateMax;
    // Shed load exactly once per window, at the first exceedance; later
    // messages in the same window are counted but do not re-flush.
    if (record.msgsInWindow !== max + 1) return;
    try { record.msgCache?.flushAll?.(); } catch {}
    try { record.seenIds?.clear?.(); } catch {}
    record.cacheEvictions = (record.cacheEvictions || 0) + 1;
    if (now - (record.lastProxyAlertAt || 0) >= PROXY_ALERT_THROTTLE_MS) {
        record.lastProxyAlertAt = now;
        const p = settings.prefix || '.';
        try {
            const r = notifyTextFn?.(`⚠️ \`+${record.phone}\` সেশনে মেসেজের হার বেশি (${record.msgsInWindow}/মিনিট > ${max}) — শুধু এই সেশনের ক্যাশ খালি করা হয়েছে (load-shedding, RAM মাপা নয়)। সকেট চালু আছে; আবার দেখতে \`${p}bots\` দাও।`);
            if (r && typeof r.catch === 'function') r.catch(() => {});
        } catch {}
    }
}

// One counted inbound message: deduped unique message (the upsert handler
// calls this after the seenIds dedup, so duplicates never count).
function countProxyInbound(record, notifyTextFn) {
    if (!record) return;
    record.msgsIn = (record.msgsIn || 0) + 1;
    record.lastMsgAt = Date.now();
    checkProxyWatchdog(record, notifyTextFn);
}

// Item 4 Fix 5 — thin wrapper over the shared resolver (./waVersion.js).
// Previously this was a silent duplicate of the primary resolver (own
// memory cache, own withTimeout fetch, no log on fallback). The memory/
// disk cache, real-abort network fetch, stale-disk and pinned fallbacks,
// and the per-step logging all live in the shared module now; the return
// contract (version array or undefined = Baileys bundled default) is
// unchanged for the sub-session boot call site.
async function resolveWaVersion() {
    return resolveSharedWaVersion({
        log: (line) => logSub('WA-VER', line),
        settings
    });
}

function cleanupSocketSafe(sock) {
    if (!sock) return;
    try { sock.ev?.removeAllListeners?.(); } catch {}
    try { sock.ws?.close?.(); } catch {}
}

function formatUptimeShort(ts) {
    if (!ts) return '—';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m ${sec % 60}s`;
}

// ==================================================
// ৩. প্রাইমারি সেশন রেজিস্ট্রেশন (index.js থেকে কল হয়)
// ==================================================
// M-18(h) (Final Directive §2 carry-over, done in §3+§4) — register-এ
// গ্রাফ-learn: সেশন-ওনারের phone↔lid জোড়া identityGraph-এ শেখানো হয় —
// তবে শুধু গ্রাফে ALREADY-থাকা non-ROOT ব্যক্তির ক্ষেত্রে (learnAlias-
// মাত্র, auto-create নয়); root-ফোনের নতুন LID Q4 অনুযায়ী pending-কিউয়ে
// যায়, root-LID ↔ অন্য ফোনের দ্বন্দ্ব শেখা হয় না। কখনো throw করে না।
function learnSessionOwnerPairToGraph(phone, lid, source) {
    try {
        const cleanPhone = normalizePhone(phone);
        const cleanLid = normalizeLid(lid);
        if (!cleanPhone || !cleanLid) return;
        let graph = null;
        let lockMod = null;
        try { graph = require('./identityGraph'); } catch {}
        try { lockMod = require('./superOwnerLock'); } catch {}
        if (!graph && !lockMod) return;
        const frozen = lockMod?.getFrozenRoot?.() || null;
        if (!frozen) return;
        if (cleanPhone === frozen.phone && cleanLid !== frozen.lid) {
            lockMod?.queueLearnedRootLid?.(cleanLid, { source, phone: cleanPhone });
            return;
        }
        if (cleanLid === frozen.lid && cleanPhone !== frozen.phone) return;
        if (!graph) return;
        const hit = graph.resolveUid(cleanPhone) || graph.resolveUid(cleanLid);
        if (!hit || hit.uid === 'ROOT-000') return;
        graph.learnAlias(hit.uid, cleanPhone, { source, confidence: 'learned' });
        graph.learnAlias(hit.uid, cleanLid, { source, confidence: 'learned' });
    } catch {}
}

function registerPrimarySession(sock, { phone = '', lid = '', isRoot = false } = {}) {
    const cleanPhone = normalizePhone(phone);
    const cleanLid = normalizeLid(lid);
    primaryInfo = {
        sock,
        phone: cleanPhone,
        lid: cleanLid,
        isRoot: Boolean(isRoot),
        connectedAt: Date.now()
    };
    if (cleanPhone || cleanLid) {
        global.__MAYA_SESSION_OWNERS__.set('primary', Object.freeze({
            phone: cleanPhone,
            lid: cleanLid,
            isRoot: Boolean(isRoot),
            role: 'primary'
        }));
    }
    // M-18(h) — primary-register-এ গ্রাফ-learn (Q4 নিয়ম সহ)।
    learnSessionOwnerPairToGraph(cleanPhone, cleanLid, 'sessionManager-primary-register');
}

function unregisterPrimarySession() {
    primaryInfo.sock = null;
    primaryInfo.connectedAt = 0;
    global.__MAYA_SESSION_OWNERS__.delete('primary');
}

// ==================================================
// ৪. প্রো-লেভেল ইন্টারঅ্যাক্টিভ পেয়ারিং UI হেল্পার
// ==================================================
async function sendInteractivePairingCard(sock, chatId, quoted, { phone, code, validMins }) {
    const p = settings.prefix || '.';
    const botName = settings.botName || 'Ishak Ai';
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();
    const spaced = String(code || '').split('').join(' ');

    const body = [
        `${th.topLeft} 🔑 *${toSC(botName)} • MULTI-SESSION PAIRING*`,
        `${th.side} ${th.bullet} *নম্বর:* \`+${phone}\``,
        `${th.side} ${th.bullet} *কোড:* \`${code}\`  _( ${spaced} )_`,
        `${th.side} ${th.bullet} *মেয়াদ:* \`${validMins} মিনিট\` | *অ্যাক্সেস:* \`Tier-1 Owner\``,
        th.bot,
        `📱 *সংযোগের নিয়ম:*`,
        `1️⃣ নিচের *COPY CODE* বাটনে ট্যাপ করে কোড কপি করো`,
        `2️⃣ *WhatsApp > Linked Devices > Link with Phone Number*-এ পেস্ট করো`
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body,
                headerTitle: `${toSC(botName)} • SECURE LINK`,
                headerSubtitle: `🔑 CODE: ${code} • VALID ${validMins}M`,
                headerType: 'image',
                useVerifiedQuote: true,
                buttons: [
                    { text: `📋 ᴄᴏᴘʏ ᴄᴏᴅᴇ (${code})`, type: 'cta_copy', copyCode: code, id: `copy_pair_${phone}` },
                    { text: '❌ ᴄᴀɴᴄᴇʟ ᴘᴀɪʀɪɴɢ', type: 'quick_reply', id: `${p}delbot ${phone}` },
                    { text: '📊 ꜱᴇꜱꜱɪᴏɴ ʜᴜʙ', type: 'quick_reply', id: `${p}bots` }
                ],
                quoted
            });
            return;
        } catch {}
    }

    await sock.sendMessage(chatId, { text: body }, quoted ? { quoted } : {}).catch(() => {});
}

async function sendLiveStatusTracker(sock, chatId, quoted, { phone, stateText, pct = 20, icon = '🟡', editKey = null }) {
    const th = getTheme();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const bar = buttonEngine?.buildProgressBar ? buttonEngine.buildProgressBar(pct, 100, 10) : `[${pct}%]`;
    const text = [
        `${th.topLeft} ${icon} *${toSC('PAIRING LIVE STATUS')}*`,
        `${th.side} ${th.bullet} *টার্গেট:* \`+${phone}\``,
        `${th.side} ${th.bullet} *অবস্থা:* _${stateText}_`,
        `${th.side} ${th.bullet} *ধাপ:* \`${bar}\``,
        th.bot
    ].join('\n');

    if (editKey) {
        await sock.sendMessage(chatId, { text, edit: editKey }).catch(() => {});
        return editKey;
    }
    const sent = await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {}).catch(() => null);
    return sent?.key || null;
}

// ==================================================
// ৫. সেকেন্ডারি (Sub-Session) কোর ইঞ্জিন (২৫৬MB অপটিমাইজড)
// ==================================================
async function _startSubSessionInner(phoneNum, {
    requestPairing = false,
    notifySock = null,
    notifyChatId = '',
    notifyQuoted = null,
    safeSendFn = null,
    liveAnim = null,
    _retries = 0,
    _conflicts = 0,
    _lastConflictAt = 0
} = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!isValidWhatsAppPhone(cleanPhone)) {
        return { ok: false, error: '❌ সঠিক হোয়াটসঅ্যাপ নম্বর দাও (যেমন: `017XXXXXXXX` বা `88017XXXXXXXX`)।' };
    }

    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(cleanPhone, '')) {
        return { ok: false, error: `🚫 \`+${cleanPhone}\` স্থায়ী সিকিউরিটি ব্লকলিস্টে আছে—যুক্ত করা যাবে না।` };
    }

    if (primaryInfo.phone && primaryInfo.phone === cleanPhone) {
        return { ok: false, error: `ℹ️ \`+${cleanPhone}\` ইতিমধ্যেই প্রাইমারি সেশন হিসেবে সক্রিয় আছে।` };
    }

    const existing = subSessions.get(cleanPhone);
    if (existing && (existing.status === 'open' || existing.status === 'connecting' || existing.status === 'pairing')) {
        return { ok: false, error: `ℹ️ \`+${cleanPhone}\` ইতিমধ্যেই চালু বা পেয়ারিং অবস্থায় আছে।` };
    }

    const limitDetail = getMaxSessionsLimitDetail();
    const maxTotal = limitDetail.limit;
    // B3 (Q3) — paused sessions hold a folder, not a live socket/RAM:
    // they do NOT consume the admission cap.
    const liveSubCount = [...subSessions.values()].filter((r) => r.status !== 'paused').length;
    const activeTotal = (primaryInfo.sock ? 1 : 0) + liveSubCount;
    if (!existing && activeTotal >= maxTotal) {
        // Fix 3.3 — the capacity message names the binding cap + all four
        // caps, so the owner sees WHY the limit is what it is.
        const capNames = { ram: 'RAM', cpu: 'CPU', disk: 'ডিস্ক', upper: 'MAX_SESSIONS', profile: 'প্রোফাইল' };
        const liftHint = limitDetail.bindingCap === 'cpu' ? 'CPU কোটা বাড়ালে'
            : limitDetail.bindingCap === 'disk' ? 'ডিস্ক ফ্রি করলে'
            : limitDetail.bindingCap === 'ram' ? 'RAM বাড়ালে' : 'MAX_SESSIONS cap তুললে';
        return {
            ok: false,
            error: `⚠️ সেশন ক্যাপাসিটি পূর্ণ (*${activeTotal}/${maxTotal}* | বাঁধছে: *${capNames[limitDetail.bindingCap] || limitDetail.bindingCap}* | RAM: \`${limitDetail.ramCap}\` • CPU: \`${limitDetail.cpuCap}\` • ডিস্ক: \`${limitDetail.diskCap}\` • cap: \`${limitDetail.upperCap}\` • profile: \`${limitDetail.profileCap}\` | RSS: \`${getRssMb()}/${getScannerRamMb() || '?'}MB\`)।\nনিরাপদ রাখতে সর্বোচ্চ *${maxTotal}টি* সেশন একসাথে চলে — ${liftHint} লিমিটও বাড়বে।`
        };
    }

    // Fix 3.3 — unlimited-vCPU admission guard (also covers auto-boot,
    // which goes through startSubSession). A resume of an existing
    // (e.g. paused) record is not a new session, so the guard skips it.
    const cpuAdmission = checkCpuLoadAdmission();
    if (!existing && !cpuAdmission.ok) return cpuAdmission;

    // RAM প্রি-ফ্লাশ + হেডরুম গার্ড (dynamic, স্ক্যানার থেকে)
    const ramGuardMb = getEffectiveRamGuardMb();
    if (getRssMb() >= ramGuardMb) {
        // Fix 3.4 — RAM guard flushes only THIS session's caches now.
        pruneSubSessionCaches(cleanPhone);
        try { systemOptimizer?.flushRegisteredHooks?.(); } catch {}
        try { if (typeof global.gc === 'function') global.gc(); } catch {}
    }
    if (getRssMb() >= ramGuardMb) {
        return { ok: false, error: `⚠️ বর্তমান RAM বেশি (\`${getRssMb()} MB\`)—আগে \`.rm\` বা \`.cl\` দিয়ে মেমোরি ফ্রি করে আবার চেষ্টা করো।` };
    }

    const sessionDir = path.join(SESSIONS_ROOT, cleanPhone);

    // নতুন পেয়ারিং শুরু করলে পুরোনো স্টেল/আনরেজিস্টার্ড ফোল্ডার পরিষ্কার করে ফ্রেশ শুরু করবে
    if (requestPairing && fs.existsSync(sessionDir) && !ensureValidOrRestoreSubCreds(sessionDir)) {
        try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch {}
    }
    fs.mkdirSync(sessionDir, { recursive: true });
    pruneSubSessionDiskFiles(cleanPhone);

    const msgCache = wrapEvictingSubRetryCache(
        new NodeCache({ stdTTL: Number(settings.maya?.socket?.msgRetryCacheTtlSec) || 3600, checkperiod: 60, maxKeys: 50, useClones: false })
    );
    const seenIds = new Set();

    const record = {
        phone: cleanPhone,
        lid: '',
        dir: sessionDir,
        sock: null,
        status: requestPairing ? 'pairing' : 'connecting',
        connectedAt: 0,
        reconnectTimer: null,
        pairingTimer: null,
        pairingWarnTimer: null,
        pairingCountdownTimer: null,
        statusMsgKey: null,
        // close-হ্যান্ডলার যাতে রিকানেক্টেও পেয়ারিং-ইচ্ছা ধরে রাখতে পারে (Fix 1)
        requestPairing,
        pairingSent: false,
        credsChain: Promise.resolve(),
        retries: _retries,
        conflicts: _conflicts,
        // D3-1 — consecutive 401s since the last clean open (false-401
        // streak; reset on 'open', purge only at maxFalse401s).
        false401Count: 0,
        // 405-recovery — consecutive 405 closes since the last clean
        // open (reset on 'open'; at 3 the sub-session pauses + notifies
        // instead of looping forever on a stale WA version).
        consecutive405: 0,
        lastConflictAt: _lastConflictAt,
        msgCache,
        seenIds,
        // Fix 3.4 — group metadata is per-session now (was one shared Map
        // for all subs): a stale entry from one session can no longer
        // poison another session's group lookups.
        groupMetaCache: new Map(),
        // Fix 3.5 — proxy counters (Item 3 §2.4). These are NOT a RAM
        // measurement: the process is shared, so per-session RAM cannot be
        // measured. They only say which session is hot (in/out rate,
        // cache pressure, reconnect flapping) for load-shedding + the
        // .bots telemetry in fix 3.8.
        msgsIn: 0,
        msgsOut: 0,
        lastMsgAt: 0,
        cacheEvictions: 0,
        reconnectsInWindow: 0,
        reconnectWindowStart: 0,
        // Proxy-rate window bookkeeping (60s windows) + alert throttle.
        msgRateWindowStart: 0,
        msgsInWindow: 0,
        lastProxyAlertAt: 0,
        // Fix 3.6 — circuit-breaker pause state (manual resume only).
        pausedAt: 0,
        pausedReason: '',
        // Fix 3.8 — session disk usage in KB (refreshed by the report).
        dirSizeKb: 0
    };
    subSessions.set(cleanPhone, record);
    // B1 — lifecycle observation only; record.status strings stay (PB-3).
    try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.STARTING); } catch {}
    // B6 — first STARTING observation (boot attempt #1).
    try { sessionState?.noteStartingObservation?.(cleanPhone); } catch {}

    const isStale = () => isShuttingDown || subSessions.get(cleanPhone) !== record;

    const getNotifyTarget = () => ({
        s: notifySock || primaryInfo.sock,
        target: notifyChatId || `${ROOT_OWNER_NUM}@s.whatsapp.net`
    });

    const notifyText = async (text) => {
        const { s, target } = getNotifyTarget();
        if (!s || !target) return;
        try {
            if (typeof safeSendFn === 'function') {
                await safeSendFn(s, target, { text }, notifyQuoted ? { quoted: notifyQuoted } : {});
            } else {
                await s.sendMessage(target, { text }, notifyQuoted ? { quoted: notifyQuoted } : {});
            }
        } catch {}
    };

    // Fix 3.6 (Item 3 §2.5) — circuit breaker: PAUSE instead of delete.
    // The record stays in the map (status 'paused') so .bots shows it and
    // `.delbot restart <num>` can resume it manually. Socket is closed,
    // all timers cleared, retry cache closed, seenIds cleared. The session
    // folder is KEPT (registered creds must survive for resume; a stale
    // unregistered folder is cleaned at the next boot / next .addbot, and
    // restartSubSession tells the owner to .addbot when creds are invalid).
    // Auto-resume is NOT in scope — manual resume only. Pause state is
    // in-memory only: a full process restart auto-boots saved sessions
    // again (existing boot behaviour) and the breaker trips again if the
    // session still flaps.
    const pauseSubSessionRecord = async (reason, resumeHint = '') => {
        clearTimeout(record.reconnectTimer);
        clearTimeout(record.pairingTimer);
        clearTimeout(record.pairingWarnTimer);
        clearInterval(record.pairingCountdownTimer);
        record.reconnectTimer = null;
        record.pairingTimer = null;
        record.pairingWarnTimer = null;
        record.pairingCountdownTimer = null;
        cleanupSocketSafe(record.sock);
        try { record.msgCache?.flushAll?.(); record.msgCache?.close?.(); } catch {}
        try { record.seenIds?.clear?.(); } catch {}
        record.sock = null;
        record.status = 'paused';
        // B1 — paused maps to STOPPED with { paused: true } (PB-3: no new enum value).
        try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.STOPPED, { paused: true, reason }); } catch {}
        record.pausedAt = Date.now();
        record.pausedReason = reason;
        global.__MAYA_SESSION_OWNERS__.delete(cleanPhone);
        const p = settings.prefix || '.';
        const why = reason === 'conflict-halt'
            ? 'বারবার অন্য ডিভাইসের সাথে কনফ্লিক্ট (440)'
            : `সর্বোচ্চ ${MAX_RETRIES} বার রিট্রাই শেষ`;
        const hint = resumeHint || `আবার চালু করতে \`${p}delbot restart ${cleanPhone}\` দাও।`;
        await notifyText(`⏸️ \`+${cleanPhone}\` সেশনটি পজ করা হয়েছে (${why})। অটো-রিকানেক্ট বন্ধ আছে — ${hint}`).catch(() => {});
    };

    try {
        const version = await resolveWaVersion();
        if (isStale()) return { ok: false, error: 'সেশন বাতিল করা হয়েছে।' };

        const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
        if (isStale()) return { ok: false, error: 'সেশন বাতিল করা হয়েছে।' };

        const needsPair = !state.creds.registered;
        const safeSaveCreds = () => {
            // B2 — saveCreds wrapped: lock -> save -> fsync -> read-back
            // verify -> .bak restore on failure (PB-2 honest limit: fsync
            // cannot go INSIDE Baileys' saveCreds — see lib/atomicAuth.js).
            record.credsChain = record.credsChain.then(() => {
                if (atomicAuth?.saveCredsAtomic) {
                    return atomicAuth.saveCredsAtomic(saveCreds, path.join(sessionDir, 'creds.json'), {
                        isValid: isValidRegisteredCreds,
                        onReport: (msg) => { try { logSub('CREDS', `atomicAuth: ${msg}`, chalk.yellow); } catch {} }
                    }).catch(() => false);
                }
                return saveCreds();
            }).catch(() => {});
            return record.credsChain;
        };

        const socketOpts = {
            logger: SILENT_LOGGER,
            printQRInTerminal: false,
            browser: (() => {
                // D3-3 — per-session desktop fingerprint (stable per
                // session, persisted in the session dir; desktop only,
                // never mobile). Knob off => legacy constant.
                try {
                    if (settings?.maya?.session?.fingerprint?.enabled === false) return ['Mac OS', 'Chrome', '159.0.8154.34'];
                    return sessionFingerprint?.getSocketBrowser?.(cleanPhone, { dir: sessionDir }) || ['Mac OS', 'Chrome', '159.0.8154.34'];
                } catch { return ['Mac OS', 'Chrome', '159.0.8154.34']; }
            })(),
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, FATAL_LOGGER)
            },
            // B10 (Phase B) — socket opts from settings.maya.socket (Q6).
            // markOnlineOnConnect:false = the presence lever (Baileys has
            // no presence.alwaysOnline option). syncFullHistory stays
            // false unless the knob is explicitly enabled.
            markOnlineOnConnect: settings.maya?.socket?.markOnlineOnConnect === true,
            qrTimeout: Number(settings.maya?.socket?.qrTimeout) || 45000,
            generateHighQualityLinkPreview: false,
            syncFullHistory: settings.maya?.socket?.syncFullHistory === true,
            shouldSyncHistoryMessage: () => false,
            fireInitQueries: false,
            shouldIgnoreJid: (jid) => !jid || jid.endsWith('@newsletter'),
            maxMsgRetryCount: Number(settings.maya?.socket?.maxMsgRetryCount) || 4,
            retryRequestDelayMs: Number(settings.maya?.socket?.retryRequestDelayMs) || 350,
            transactionOpts: {
                maxCommitRetries: Number(settings.maya?.socket?.transactionOpts?.maxCommitRetries) || 10,
                delayBetweenTriesMs: Number(settings.maya?.socket?.transactionOpts?.delayBetweenTriesMs) || 3000
            },
            msgRetryCounterCache: msgCache,
            cachedGroupMetadata: async (jid) => {
                const hit = record.groupMetaCache.get(jid);
                if (hit && (Date.now() - hit.ts) < SUB_GROUP_META_TTL_MS) return hit.meta;
                return undefined;
            },
            getMessage: async (key) => {
                // D3-6 — tenant-scoped ring buffer first (decryption
                // retries), shared lightweight_store stays the fallback.
                try {
                    const hit = await mayaMessageStore?.getMessage?.(cleanPhone, key);
                    if (hit) return hit;
                } catch {}
                try {
                    const jid = jidNormalizedUser(key.remoteJid);
                    const msg = await store.loadMessage(jid, key.id);
                    return msg?.message || undefined;
                } catch {
                    return undefined;
                }
            },
            defaultQueryTimeoutMs: 45000,
            // B10 — connectTimeoutMs is the handshake timeout only; the
            // pairing code-entry window (PAIRING_TIMEOUT_MS, enforced by
            // pairingExpiryTimer) is untouched.
            connectTimeoutMs: Number(settings.maya?.socket?.connectTimeoutMs) || 30000,
            keepAliveIntervalMs: Number(settings.maya?.socket?.keepAliveIntervalMs) || 30000
        };
        if (version) socketOpts.version = version;

        const subSock = makeWASocket(socketOpts);
        if (isStale()) {
            cleanupSocketSafe(subSock);
            return { ok: false, error: 'সেশন বাতিল করা হয়েছে।' };
        }
        record.sock = subSock;

        wrapSocketOutgoingTracker(subSock, cleanPhone, record);

        subSock.store = store;
        // VV-FIX D3 — bind the shared store to the sub-socket's events
        // too: sub-session messages never entered the store (layer 2
        // was always empty for them). bind() only attaches listeners
        // to this socket's emitter; the primary binding is untouched.
        try { if (store && typeof store.bind === 'function') store.bind(subSock.ev); } catch {}
        subSock.contacts = store.contacts || {};
        subSock.public = true;
        subSock.isSubSession = true;
        subSock.sessionPhone = cleanPhone;

        subSock.decodeJid = (jid) => {
            if (!jid) return jid;
            if (/:\d+@/gi.test(jid)) {
                const dec = jidDecode(jid) || {};
                return (dec.user && dec.server) ? `${dec.user}@${dec.server}` : jid;
            }
            return jid;
        };

        subSock.getName = (jid, withoutContact = false) => {
            const id = subSock.decodeJid(jid);
            if (id.endsWith('@g.us')) {
                const hit = record.groupMetaCache.get(id);
                if (hit && (Date.now() - hit.ts) < SUB_GROUP_META_TTL_MS) {
                    return Promise.resolve(hit.meta?.subject || id);
                }
                return subSock.groupMetadata(id).then((m) => {
                    if (m?.id) {
                        if (record.groupMetaCache.size >= MAX_SUB_GROUP_META) {
                            record.groupMetaCache.delete(record.groupMetaCache.keys().next().value);
                        }
                        record.groupMetaCache.set(id, { meta: m, ts: Date.now() });
                    }
                    return m?.subject || id;
                }).catch(() => id);
            }
            const v = id === subSock.decodeJid(subSock.user?.id) ? subSock.user : (store.contacts?.[id] || {});
            return (withoutContact ? '' : v.name) || v.subject || v.verifiedName || String(id).split('@')[0];
        };

        subSock.serializeM = (m) => smsg(subSock, m, store);
        subSock.ev.on('creds.update', safeSaveCreds);

        // D4-5 — the upsert handler runs behind the crash guard so one
        // sub-session's throw can never reach Baileys' emitter (or the
        // process) — the inner try/catch stays as belt-and-braces.
        const _subUpsertHandler = async (chatUpdate) => {
            try {
                const list = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : [];
                if (!list.length) return;
                const { handleMessages, handleStatus } = getMainHandlers();

                const valid = [];
                for (const mek of list) {
                    if (!mek?.message) continue;
                    const rjid = mek.key?.remoteJid || '';
                    if (rjid.endsWith('@newsletter')) continue;

                    if (rjid !== 'status@broadcast') cacheIncomingViewOnce(mek, cleanPhone);
                    // D3-6 — feed the tenant-scoped message store (best
                    // effort; the shared store stays the fallback).
                    try { mayaMessageStore?.put?.(cleanPhone, mek.key?.id, mek, { profile: settings.ramProfile || 'standard' }); } catch {}

                    const mid = mek.key?.id || '';
                    if (mid) {
                        if (seenIds.has(mid)) continue;
                        seenIds.add(mid);
                        if (seenIds.size > MAX_SUB_SEEN_IDS) seenIds.delete(seenIds.values().next().value);
                    }
                    // Fix 3.5 — count this deduped inbound message (status
                    // broadcasts and BAE5 protocol frames count too: they
                    // are still load on this session, which is what a
                    // proxy metric measures) and run the watchdog.
                    countProxyInbound(record, notifyText);
                    // D4-1 — canonical unwrapper (was a 1-layer
                    // ephemeral-only strip; deeper unwrap is intended).
                    if (mayaUnwrap?.unwrapMessage) mek.message = mayaUnwrap.unwrapMessage(mek.message);
                    else if (mek.message?.ephemeralMessage?.message) {
                        mek.message = mek.message.ephemeralMessage.message;
                    }
                    if (rjid === 'status@broadcast') {
                        await handleStatus(subSock, { ...chatUpdate, messages: [mek] });
                        continue;
                    }
                    if (mid.startsWith('BAE5') && mid.length === 16) continue;
                    valid.push(mek);
                }
                if (valid.length) {
                    await handleMessages(subSock, { ...chatUpdate, messages: valid }, true);
                }
            } catch (err) {
                logSub('SUB-ERR', `+${cleanPhone} msg: ${err?.message || 'err'}`, chalk.red);
            }
        };
        subSock.ev.on('messages.upsert', sessionCrashGuard?.guardEventHandler?.(cleanPhone, _subUpsertHandler) || _subUpsertHandler);

        // STAGE 1 S8 (T-3) — সাব-সেশনের জন্যও নিজস্ব (strictly tenant-isolated)
        // contacts_index.json — প্রাইমারি সেশনের মতোই একই contactDirectory
        // মডিউল পুনঃব্যবহার করা হলো (zero-duplication), শুধু sock আলাদা
        // (subSock)। প্রাইমারি কন্টাক্ট এখানে কখনো ডাবল-ইনডেক্স হয় না:
        // এই ফাইলে প্রাইমারি সকের কোনো উল্লেখ নেই, subSock-ই একমাত্র sock।
        // গ্রুপ JID / status@broadcast মডিউলের ভেতরেই স্কিপ হয়।
        subSock.ev.on('contacts.upsert', (contacts) => {
            try { contactDirectoryMod?.indexFromContactsEvent?.(subSock, contacts); } catch {}
        });
        subSock.ev.on('contacts.update', (update) => {
            try { contactDirectoryMod?.indexFromContactsEvent?.(subSock, update); } catch {}
        });
        subSock.ev.on('messaging-history.set', ({ contacts, chats } = {}) => {
            try { contactDirectoryMod?.indexFromHistorySync?.(subSock, { contacts, chats }); } catch {}
        });

        subSock.ev.on('groups.update', (updates) => {
            if (!Array.isArray(updates)) return;
            for (const u of updates) {
                if (u?.id) {
                    record.groupMetaCache.delete(u.id);
                    isAdminMod?.clearAdminCache?.(u.id);
                }
            }
        });

        subSock.ev.on('group-participants.update', async (update) => {
            try {
                if (update?.id) {
                    record.groupMetaCache.delete(update.id);
                    isAdminMod?.clearAdminCache?.(update.id);
                }
                const { handleGroupParticipantUpdate } = getMainHandlers();
                await handleGroupParticipantUpdate(subSock, update);
            } catch {}
        });

        subSock.ev.on('status.update', async (st) => {
            try { await getMainHandlers().handleStatus(subSock, st); } catch {}
        });

        subSock.ev.on('messages.reaction', async (st) => {
            try { await getMainHandlers().handleStatus(subSock, st); } catch {}
        });

        subSock.ev.on('call', async (calls) => {
            try {
                if (callBlockerMod?.handleIncomingCall) {
                    await callBlockerMod.handleIncomingCall(subSock, calls);
                }
            } catch {}
        });

        // D4-5 — same crash-guard pattern as the upsert handler above:
        // one sub-session's connection.update throw must never escape.
        const _subConnHandler = async (s) => {
            const { connection, lastDisconnect, qr } = s;
            // B1 — QR visible => SCAN_QR_CODE (state layer only).
            if (qr) { try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.SCAN_QR_CODE, { qrAt: Date.now() }); } catch {} }
            // B6 — 'connecting' observation while STARTING (stuck check).
            if (connection === 'connecting' && !qr) {
                try { sessionState?.noteStartingObservation?.(cleanPhone); } catch {}
                _checkStartingStuck(cleanPhone);
            }
            // B7 — QR card: Baileys handed us a QR for a session that is
            // NOT on the code flow (booted saved session, requestPairing
            // false — the .addbot code flow never reaches this branch).
            // Send it ONCE per QR string to the session owner's own chat
            // via the primary sock. The QR string is NEVER logged.
            if (qr && needsPair && !requestPairing && record.lastQrSent !== qr) {
                record.lastQrSent = qr;
                (async () => {
                    try {
                        const { s: ns, target } = getNotifyTarget();
                        if (!ns || !target) return;
                        const res = await pairingGate?.sendQrCard?.(
                            async (jid, msg) => {
                                if (typeof safeSendFn === 'function') await safeSendFn(ns, jid, msg);
                                else await ns.sendMessage(jid, msg);
                            },
                            target, qr,
                            { qrTimeoutMs: Number(settings.pairing?.qrTimeoutMs) || 45000 }
                        );
                        if (res?.sent) logSub('QR-CARD', `+${cleanPhone} QR card sent to owner (${res.bytes} bytes)`, chalk.green);
                        else logSub('QR-CARD', `+${cleanPhone} QR card not sent (${res?.reason || 'unknown'})`, chalk.gray);
                    } catch {}
                })();
            }

            // Fix 3.4 — outer guard: the 'open'/'close' branches below await
            // directly with no try/catch, so one throw used to kill the
            // whole handler. The body indent is intentionally left as-is
            // to keep this diff reviewable.
            try {
            if (needsPair && requestPairing && !record.pairingSent && (connection === 'connecting' || qr)) {
                record.pairingSent = true;
                (async () => {
                    try {
                        // B7 — pairing gate: code requests only while the
                        // session waits for a scan (SCAN_QR_CODE / STARTING
                        // + QR), max 10 attempts, 60s cooldown between
                        // attempts. Denied => pairingSent reset so a later
                        // (gated) retry is still possible.
                        const _gate = pairingGate?.tryRequestCode?.(cleanPhone, 'manual', {
                            state: sessionState?.getSessionState?.(cleanPhone)?.state || '',
                            hasQr: Boolean(qr),
                            maxAttempts: Number(settings.pairing?.maxAttempts) || 10,
                            maxRecoveryAttempts: Number(settings.pairing?.maxRecoveryAttempts) || 10,
                            attemptCooldownMs: Number(settings.pairing?.attemptCooldownMs) || 60000
                        }) || { allowed: true };
                        if (!_gate.allowed) {
                            record.pairingSent = false;
                            if (_gate.reason === 'state') {
                                logSub('PAIRING', `+${cleanPhone} pairing-code request denied — session is not waiting for a scan (state gate)`, chalk.yellow);
                            } else if (_gate.reason === 'cooldown') {
                                logSub('PAIRING', `+${cleanPhone} pairing-code request denied — cooldown (${Math.ceil(_gate.remainingMs / 1000)}s left)`, chalk.yellow);
                            } else if (_gate.reason === 'cap') {
                                logSub('PAIRING', `+${cleanPhone} pairing-code cap reached (${_gate.attemptsUsed} attempts) — no more auto-attempts`, chalk.red);
                                if (_gate.notifyCap) {
                                    _fireReporterReport({
                                        type: 'pairing',
                                        message: `সাব-সেশন পেয়ারিং কোড চাওয়ার সীমা (10) শেষ — আর অটো-চেষ্টা হবে না। আবার যুক্ত করতে .addbot দাও।`,
                                        file: 'lib/sessionManager.js',
                                        function: 'connection.update',
                                        sessionLabel: _maskedSessionLabel(cleanPhone)
                                    });
                                }
                            }
                            return;
                        }
                        // মেগা-ল্যান্ডিং M6 W6 — পেয়ারিং অনুমোদন গেট (ডিফল্ট OFF):
                        // settings.maya.pairing.requireApproval === true হলে শুধু
                        // .pairing-এ অনুমোদিত sender-এর কোড চাওয়া যাবে; অচেনা
                        // sender-এর অনুরোধ আটকে যায় (pairingSent রিসেট — পরে
                        // অনুমোদন পেলে আবার চেষ্টা হবে)।
                        if (settings?.maya?.pairing?.requireApproval === true) {
                            let _approved = false;
                            try { _approved = mayaPairingApproval?.isPairingApproved?.(cleanPhone) === true; } catch {}
                            if (!_approved) {
                                record.pairingSent = false;
                                logSub('PAIRING', `+${cleanPhone} pairing-code request held — approval required (.pairing approve)`, chalk.yellow);
                                return;
                            }
                        }
                        await liveAnim?.update(68, 'হোয়াটসঅ্যাপ থেকে ৮-ডিজিট কোড আনা হচ্ছে...');
                        // Fix 12 (Item 4) — settle delay before the pairing-code
                        // request is now settings.pairing.codeRequestDelayMs
                        // (PAIRING_CODE_DELAY_MS, default 2200), not hardcoded.
                        await delay(Number(settings.pairing?.codeRequestDelayMs) || 2200);
                        if (isStale() || record.sock !== subSock) return;

                        let code = await subSock.requestPairingCode(cleanPhone);
                        code = code?.match(/.{1,4}/g)?.join('-') || code;
                        const validMins = Math.round(PAIRING_TIMEOUT_MS / 60000);

                        // B0 (Phase B) — pairing code NEVER in logs: masked label only.
                        logSub('PAIRING', 'Code ready (pairing code sent to owner — code masked)', chalk.green);
                        await liveAnim?.finish('পেয়ারিং কোড প্রস্তুত!', { deleteAfterMs: 650 });

                        const { s: ns, target } = getNotifyTarget();
                        if (ns && target) {
                            await sendInteractivePairingCard(ns, target, notifyQuoted, {
                                phone: cleanPhone,
                                code,
                                validMins
                            });
                            record.statusMsgKey = await sendLiveStatusTracker(ns, target, null, {
                                phone: cleanPhone,
                                stateText: `কোড বসানোর অপেক্ষায় আছি... (${validMins} মিনিট বাকি)`,
                                pct: 35,
                                icon: '🟡'
                            });
                        }

                        // Fix 6 (Item 4) — real countdown: live tracker edit every
                        // 30s with the remaining time ("২:৩০ বাকি", "২:০০ বাকি"…).
                        // The 1-minute warning stays as the final step of the
                        // sequence (fires once, when 31–60s remain). Ban-safe:
                        // edits stay at the 30s interval, never more often.
                        const pairingDeadline = Date.now() + PAIRING_TIMEOUT_MS;
                        const pairingTotalSec = Math.max(1, Math.round(PAIRING_TIMEOUT_MS / 1000));
                        clearInterval(record.pairingCountdownTimer);
                        record.pairingCountdownTimer = setInterval(() => {
                            if (isStale() || record.status === 'open' || subSock.user || !record.statusMsgKey) {
                                clearInterval(record.pairingCountdownTimer);
                                record.pairingCountdownTimer = null;
                                return;
                            }
                            const remainingSec = Math.max(0, Math.ceil((pairingDeadline - Date.now()) / 1000));
                            if (remainingSec <= 0) {
                                clearInterval(record.pairingCountdownTimer);
                                record.pairingCountdownTimer = null;
                                return;
                            }
                            const { s: cs, target: ct } = getNotifyTarget();
                            if (!cs || !ct) return;
                            const mm = Math.floor(remainingSec / 60);
                            const ss = String(remainingSec % 60).padStart(2, '0');
                            const lastMinute = remainingSec <= 60 && remainingSec > 30;
                            const stateText = lastMinute
                                ? 'দ্রুত কোড বসাও—মাত্র ১ মিনিট বাকি!'
                                : `কোড বসানোর অপেক্ষায় আছি... (${toBanglaDigits(`${mm}:${ss}`)} বাকি)`;
                            const pct = 35 + Math.round((1 - remainingSec / pairingTotalSec) * 60);
                            sendLiveStatusTracker(cs, ct, null, {
                                phone: cleanPhone,
                                stateText,
                                pct,
                                icon: lastMinute ? '🟠' : '🟡',
                                editKey: record.statusMsgKey
                            }).catch(() => {});
                        }, PAIRING_COUNTDOWN_EDIT_MS);
                        if (record.pairingCountdownTimer.unref) record.pairingCountdownTimer.unref();

                        // মেয়াদ শেষ হলে অটো ক্লিনআপ + ১-ট্যাপ RETRY বাটন
                        clearTimeout(record.pairingTimer);
                        record.pairingTimer = setTimeout(async () => {
                            if (!isStale() && record.status !== 'open' && !subSock.user) {
                                logSub('PAIRING', `Expired for +${cleanPhone} -> cleaning up`, chalk.yellow);
                                const prevKey = record.statusMsgKey;
                                await _removeSubSessionInner(cleanPhone, { deleteFolder: true });
                                const { s: es, target: et } = getNotifyTarget();
                                if (es && et) {
                                    if (prevKey) {
                                        await sendLiveStatusTracker(es, et, null, {
                                            phone: cleanPhone,
                                            stateText: `সময় শেষ (${validMins} মিনিট) — সেশন বাতিল হয়েছে`,
                                            pct: 100,
                                            icon: '⌛',
                                            editKey: prevKey
                                        }).catch(() => {});
                                    }
                                    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                                        const p = settings.prefix || '.';
                                        await buttonEngine.sendInteractiveCard(es, et, {
                                            body: `⌛ \`+${cleanPhone}\`-এর পেয়ারিং মেয়াদ শেষ হয়েছে। নতুন কোড পেতে নিচে ট্যাপ করো:`,
                                            headerTitle: 'PAIRING EXPIRED',
                                            headerSubtitle: `TARGET: +${cleanPhone}`,
                                            headerType: 'image',
                                            buttons: [
                                                { text: '🔄 ɢᴇᴛ ɴᴇᴡ ᴄᴏᴅᴇ', id: `${p}addbot ${cleanPhone}`, type: 'quick_reply' },
                                                { text: '📊 ꜱᴇꜱꜱɪᴏɴ ʜᴜʙ', id: `${p}bots`, type: 'quick_reply' }
                                            ]
                                        }).catch(() => {});
                                    }
                                }
                            }
                        }, PAIRING_TIMEOUT_MS);
                        if (record.pairingTimer.unref) record.pairingTimer.unref();
                    } catch (err) {
                        logSub('PAIR-ERR', `+${cleanPhone}: ${err?.message || 'err'}`, chalk.red);
                        await _removeSubSessionInner(cleanPhone, { deleteFolder: true });
                        // Fix 11 (Item 4) — QR fallback: no real QR restart for
                        // sub-sessions — printQRInTerminal is false here by
                        // design (there is no terminal in a chat), and it is a
                        // socket option that cannot be switched on mid-flight.
                        // Point the owner at QR pairing on the primary session
                        // instead.
                        const errMsg = `❌ \`+${cleanPhone}\`-এর পেয়ারিং কোড তৈরি করা যায়নি: ${String(err?.message || 'network').slice(0, 90)} — প্রাইমারি সেশনে \`--qr\` দিয়ে চেষ্টা করো।`;
                        if (liveAnim) await liveAnim.fail(errMsg);
                        else await notifyText(errMsg);
                    }
                })();
            }

            if (connection === 'open') {
                clearTimeout(record.pairingTimer);
                clearTimeout(record.pairingWarnTimer);
                clearInterval(record.pairingCountdownTimer);
                record.status = 'open';
                // B1 — open => WORKING (record.status untouched otherwise).
                try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.WORKING); } catch {}
                // D3-2 — warm-up starts on open: heavy/auto work is gated
                // until warmupUntil; the WORKING payload carries the flag
                // (second setSessionState merges the data, B1 call above
                // keeps its exact shape for the B1 wiring test).
                try {
                    const _wu = sessionWarmup?.startWarmup?.(cleanPhone, {
                        warmupMinutes: Number(settings?.maya?.session?.warmupMinutes) || 45
                    });
                    if (_wu?.warmupUntil) sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.WORKING, { warmup: true, warmupUntil: _wu.warmupUntil });
                } catch {}
                // D3-4 — clean open resets the risk event score (flap
                // signal kept inside the module).
                try { sessionRisk?.resetOnOpen?.(cleanPhone); } catch {}
                // B7 — clean connect resets the pairing gate + QR dedupe.
                try { pairingGate?.resetGate?.(cleanPhone); } catch {}
                record.lastQrSent = null;
                record.startingStuckFailed = false;
                record.retries = 0;
                record.conflicts = 0;
                // D3-1 — a clean open clears the false-401 streak: the next
                // 401 starts counting from 1 again (quarantine, not purge).
                record.false401Count = 0;
                record.consecutive405 = 0;
                record.lastConflictAt = 0;
                // Fix 3.5 — a clean connect resets the breaker window.
                record.reconnectsInWindow = 0;
                record.reconnectWindowStart = 0;
                record.connectedAt = Date.now();
                // U1-6 (b) reconnect-flush — সেশন open হলেই queue-তে থাকা
                // রিপোর্ট-কার্ড পাঠানো (guarded, fire-and-forget; sender
                // না থাকলে queue-তেই থাকে)।
                _flushReporterQueue();

                const actualPhone = normalizePhone(subSock.user?.id || '') || cleanPhone;
                const botBareJid = jidNormalizedUser(subSock.user?.id || '');
                const storeLid = (botBareJid && store?.contacts?.[botBareJid]?.lid) || '';
                const actualLid = normalizeLid(subSock.user?.lid || storeLid || '');
                record.lid = actualLid;

                const isBlocked = typeof settings.isBlockedSudoJid === 'function'
                    && settings.isBlockedSudoJid(actualPhone, actualLid);

                if (isBlocked) {
                    logSub('BLOCKED', `Blocked account rejected: +${actualPhone}`, chalk.red);
                    await _removeSubSessionInner(cleanPhone, { deleteFolder: true, logout: true });
                    return;
                }

                const isRoot = typeof settings.isRootSuperOwner === 'function'
                    ? settings.isRootSuperOwner(actualPhone, actualLid)
                    : actualPhone === ROOT_OWNER_NUM;

                global.__MAYA_SESSION_OWNERS__.set(cleanPhone, Object.freeze({
                    phone: actualPhone,
                    lid: actualLid,
                    isRoot: Boolean(isRoot),
                    role: 'sub'
                }));

                // M-18(h) — sub-register-এ গ্রাফ-learn (Q4 নিয়ম সহ)।
                learnSessionOwnerPairToGraph(actualPhone, actualLid, 'sessionManager-sub-register');

                // সুস্থ রেজিস্টার্ড সেশন হলে ৪ সেকেন্ড পর অটো-ব্যাকআপ স্ন্যাপশট
                setTimeout(() => {
                    if (!isStale()) backupSubCreds(sessionDir);
                }, 4000).unref();

                logSub('SUB-ON', `+${actualPhone} ONLINE (${isRoot ? 'ROOT' : 'TIER-1'} | RAM:${getRssMb()}MB)`, chalk.green);

                const { s: ns, target } = getNotifyTarget();
                if (record.statusMsgKey && ns && target) {
                    await sendLiveStatusTracker(ns, target, null, {
                        phone: actualPhone,
                        stateText: 'সফলভাবে কানেক্ট ও অনলাইন হয়েছে!',
                        pct: 100,
                        icon: '🟢',
                        editKey: record.statusMsgKey
                    }).catch(() => {});
                    record.statusMsgKey = null;
                }

                if (requestPairing && ns && target) {
                    const p = settings.prefix || '.';
                    const toSC = buttonEngine?.toSmallCaps || ((x) => x);
                    const th = getTheme();
                    const doneBody = [
                        `${th.topLeft} 🟢 *${toSC('SESSION CONNECTED')}*`,
                        `${th.side} ${th.bullet} *নম্বর:* \`+${actualPhone}\``,
                        `${th.side} ${th.bullet} *অ্যাক্সেস:* ${isRoot ? '`Tier-0 Root`' : '`Tier-1 Session Owner`'}`,
                        `${th.side} ${th.bullet} *RAM:* \`${getRssMb()} MB\` | *স্ট্যাটাস:* 🟢 অনলাইন`,
                        th.bot
                    ].join('\n');

                    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                        buttonEngine.sendInteractiveCard(ns, target, {
                            body: doneBody,
                            headerTitle: `${toSC(settings.botName || 'Ishak Ai')} • ONLINE`,
                            headerSubtitle: `🟢 +${actualPhone} LINKED`,
                            headerType: 'image',
                            useVerifiedQuote: true,
                            buttons: [
                                { text: '📊 ꜱᴇꜱꜱɪᴏɴ ʜᴜʙ', id: `${p}bots`, type: 'quick_reply' },
                                { text: '🗑️ ʀᴇᴍᴏᴠᴇ ꜱᴇꜱꜱɪᴏɴ', id: `${p}delbot ${actualPhone}`, type: 'quick_reply' }
                            ]
                        }).catch(() => {});
                    } else {
                        notifyText(doneBody).catch(() => {});
                    }
                }
            }

            if (connection === 'close') {
                clearTimeout(record.pairingTimer);
                clearTimeout(record.pairingWarnTimer);
                clearInterval(record.pairingCountdownTimer);
                global.__MAYA_SESSION_OWNERS__.delete(cleanPhone);
                record.status = 'closed';

                if (isStale()) return;

                // রিকানেক্ট বা ক্লিনআপের আগে সব পেন্ডিং creds সেভ নিশ্চিত করা
                await withTimeout(record.credsChain, 2000, null);
                if (isStale()) return;

                const statusCode = lastDisconnect?.error?.output?.statusCode;
                // D3-4 — feed the disconnect kind into the (shadow-only)
                // risk score. No decision is taken here in this phase.
                try {
                    const _riskKind = statusCode === 401 ? '401' : statusCode === 440 ? '440' : statusCode === 515 ? '515' : statusCode === 428 ? '428' : null;
                    if (_riskKind) sessionRisk?.recordEvent?.(cleanPhone, _riskKind);
                } catch {}
                // B1 — close => FAILED (policy in B4 decides restart/purge).
                try { sessionState?.setSessionState?.(cleanPhone, sessionState?.STATES?.FAILED, { statusCode: statusCode ?? null }); } catch {}
                // B4 — loggedOut/401 is decided by the policy below (purge-401).
                const isReplaced = statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
                const is515 = statusCode === DisconnectReason.restartRequired || statusCode === 515;

                // B4 — policy first: the 440 decay count + retry count feed
                // the policy, then ONE action selects the branch below.
                // 440 conflict decay: conflicts spaced beyond the window count as a fresh series.
                const subSess = settings?.maya?.session || {};
                let nextConflicts = record.conflicts;
                let nextLastConflictAt = record.lastConflictAt || 0;
                if (isReplaced) {
                    const nowMs = Date.now();
                    if (nowMs - nextLastConflictAt > (subSess.conflictWindowMs ?? 900000)) nextConflicts = 1;
                    else nextConflicts = record.conflicts + 1;
                    nextLastConflictAt = nowMs;
                }
                // 515 (পেয়ারিং-পরবর্তী স্বাভাবিক রিস্টার্ট) হলে রিট্রাই কাউন্ট বাড়াবে না
                const nextRetries = is515 ? record.retries : record.retries + 1;
                // 405-recovery — track the streak BEFORE the policy call.
                const nextConsecutive405 = statusCode === 405 ? (record.consecutive405 || 0) + 1 : 0;
                record.consecutive405 = nextConsecutive405;
                const _stateNow = (() => { try { return sessionState?.getSessionState?.(cleanPhone)?.state || ''; } catch { return ''; } })();
                const policy = disconnectPolicy?.classifyDisconnect?.({
                    statusCode, state: _stateNow, connection: 'close',
                    conflicts: nextConflicts, maxConflicts: MAX_CONFLICTS,
                    retries: nextRetries, maxRetries: MAX_RETRIES,
                    consecutive405: nextConsecutive405
                }) || { action: 'retry-backoff', reason: 'policy-unavailable', haltKind: null };
                logSub('DISC', `+${cleanPhone} disconnect policy: ${policy.action} (${policy.reason})`, chalk.gray);

                if (policy.action === 'purge-401') {
                    // D3-1 — a single 401 NEVER purges. Quarantine the live
                    // creds + restore the newest valid snapshot first; only
                    // repeated 401s (no clean open in between) count as a
                    // confirmed logout and take the old purge path. A
                    // quarantine-restore falls through to the retry-backoff
                    // path below (no return here).
                    record.false401Count = (record.false401Count || 0) + 1;
                    const _qKnobs = settings?.maya?.auth?.quarantine || {};
                    const _q = authQuarantine?.handle401?.(path.join(sessionDir, 'creds.json'), {
                        isValid: isValidRegisteredCreds,
                        consecutive401s: record.false401Count,
                        maxFalse401s: Number(_qKnobs.maxFalse401s) || 2,
                        snapshots: Number(_qKnobs.snapshots) || 3,
                        onReport: (msg) => { try { logSub('AUTH-Q', msg, chalk.yellow); } catch {} }
                    });
                    if (_q?.action === 'quarantine-restore') {
                        logSub('AUTH-Q', `+${cleanPhone} 401 #${record.false401Count} — creds quarantined + restored from ${_q.restoredFrom} (false-401 suspected, NOT purged)`, chalk.yellow);
                        notifyText(`⚠️ মাল্টি-সেশন \`+${cleanPhone}\` 401 পেলেও ক্রেডস স্ন্যাপশট থেকে ফেরানো হয়েছে — আবার কানেক্ট হচ্ছে।`).catch(() => {});
                    } else {
                        record.false401Count = 0;
                        logSub('SUB-OUT', `+${cleanPhone} logged out (401) -> purging session`, chalk.yellow);
                        await _removeSubSessionInner(cleanPhone, { deleteFolder: true });
                        notifyText(`⚠️ মাল্টি-সেশন \`+${cleanPhone}\` লগ-আউট (401) হয়েছে—আবার যুক্ত করতে \`.addbot ${cleanPhone}\` দাও।`).catch(() => {});
                        return;
                    }
                }

                if (policy.action === 'failed-no-retry') {
                    logSub('SUB-QR', `+${cleanPhone} closed while waiting for QR scan — no reconnect (code/QR count protection)`, chalk.yellow);
                    notifyText(`⚠️ মাল্টি-সেশন \`+${cleanPhone}\` QR স্ক্যানের অপেক্ষায় বন্ধ হয়েছে — অটো-রিকানেক্ট করা হয়নি। আবার যুক্ত করতে \`.addbot ${cleanPhone}\` দাও।`).catch(() => {});
                    return;
                }

                // 405-recovery — stale WA Web version: drop the cached
                // version so the next connect re-resolves the LIVE one,
                // then fall through to the normal jittered reconnect
                // below. After 3 fresh-version 405s the sub-session
                // pauses + notifies instead of looping forever.
                if (policy.action === 'refresh-version-retry') {
                    try { clearWaVersionMemoryCache?.(); } catch {}
                    logSub('WA-VER', `+${cleanPhone} 405 stale WA version (${nextConsecutive405}/3) — version cache cleared, reconnecting with fresh live version.`, chalk.yellow);
                }
                if (policy.action === 'halt-notify' && policy.haltKind === 'version-405') {
                    logSub('WA-VER', `+${cleanPhone} 405 persisted after ${nextConsecutive405} fresh-version refresh(es) -> paused (manual resume only)`, chalk.red);
                    await pauseSubSessionRecord('version-405');
                    _fireReporterReport({
                        type: 'session',
                        message: `সাব-সেশন 405 — নতুন WA ভার্সন দিয়েও ${nextConsecutive405} বার কানেক্ট ব্যর্থ; pause হয়েছে (manual resume only)`,
                        file: 'lib/sessionManager.js',
                        function: 'connection.update',
                        sessionLabel: _maskedSessionLabel(cleanPhone)
                    });
                    return;
                }

                if (policy.action === 'halt-notify' && policy.haltKind === 'conflict') {
                    logSub('CONFLICT', `+${cleanPhone} 440 conflict (${nextConflicts}x) -> paused (manual resume only)`, chalk.red);
                    await pauseSubSessionRecord('conflict-halt');
                    // U1-6 (W7) — 440-halt সেশন-রিপোর্ট (P0): sessionLabel
                    // শেষ 4 অঙ্কই শুধু (পুরো নম্বর কখনো নয়)।
                    _fireReporterReport({
                        type: 'session',
                        message: `সাব-সেশন 440 কনফ্লিক্ট (${nextConflicts}x) — pause হয়েছে (manual resume only)`,
                        file: 'lib/sessionManager.js',
                        function: 'connection.update',
                        sessionLabel: _maskedSessionLabel(cleanPhone)
                    });
                    return;
                }

                // 515 (পেয়ারিং-পরবর্তী স্বাভাবিক রিস্টার্ট) হলে রিট্রাই কাউন্ট বাড়াবে না
                // B4 — nextRetries already computed above (policy input).
                if (policy.action === 'halt-notify' && policy.haltKind === 'max-retries') {
                    // Fix 3.6 — pause instead of delete (see
                    // pauseSubSessionRecord): the folder is kept even when
                    // unregistered, so the paused record stays resumable /
                    // inspectable; restartSubSession tells the owner to
                    // .addbot when the creds are not registered.
                    const stillUnregistered = !state.creds.registered;
                    logSub('SUB-STOP', `+${cleanPhone} max retries (${MAX_RETRIES}) reached${stillUnregistered ? ' (unregistered)' : ' (registered)'} -> paused (manual resume only)`, chalk.red);
                    await pauseSubSessionRecord('max-retries',
                        stillUnregistered ? `পেয়ারিং সম্পূর্ণ হয়নি — নতুন করে যুক্ত করতে \`${settings.prefix || '.'}addbot ${cleanPhone}\` দাও।` : '');
                    // U1-6 (W7) — max-retries pause সেশন-রিপোর্ট (P0):
                    // sessionLabel শেষ 4 অঙ্কই শুধু (পুরো নম্বর কখনো নয়)।
                    _fireReporterReport({
                        type: 'session',
                        message: `সাব-সেশন max-retries (${MAX_RETRIES}) পেরিয়েছে — pause হয়েছে (manual resume only)`,
                        file: 'lib/sessionManager.js',
                        function: 'connection.update',
                        sessionLabel: _maskedSessionLabel(cleanPhone)
                    });
                    return;
                }

                // B6 — STARTING-stuck autoFail: no more reconnects until a
                // manual .addbot (the marker is set by _checkStartingStuck
                // only when autoFail is ON; default OFF never sets it).
                if (record.startingStuckFailed) {
                    logSub('SUB-STOP', `+${cleanPhone} STARTING-stuck (autoFail) — no reconnect until manual .addbot`, chalk.red);
                    return;
                }

                // Fix 3.7 — jitter the final wait (all three branches,
                // including the fast 515 path): staggered reconnects avoid
                // a thundering herd after a shared outage. Timer ref/unref
                // behaviour is unchanged.
                const waitMs = jitteredDelay(isReplaced
                    ? (subSess.conflictReconnectMs ?? 45000)
                    : (is515 ? (subSess.subFastReconnectMs ?? 2000)
                    : Math.min((subSess.reconnectBaseMs ?? 5000) * Math.pow(subSess.reconnectFactor ?? 3, nextRetries - 1), subSess.reconnectCapMs ?? 45000)));
                logSub('SUB-REC', `+${cleanPhone} code=${statusCode || 'drop'} -> retry #${nextRetries} in ${(waitMs / 1000).toFixed(0)}s`, chalk.yellow);

                // close-সময়ে পেয়ারিং-ইচ্ছা ধরে রাখা: creds এখনো আনরেজিস্টার্ড থাকলে
                // রিকানেক্টেও নতুন কোড চাইতে হবে; পুরোনো pairingSent রিসেট করো যাতে
                // কোড-রিকোয়েস্ট গেট নতুন চেষ্টায় আবার ফায়ার করতে পারে।
                record.requestPairing = !state.creds.registered;
                record.pairingSent = false;

                // Fix 3.5 — count this reconnect inside the breaker
                // window (SESSION_CB_WINDOW_MS); the counter resets on
                // 'open' and when the window lapses. Telemetry only in
                // this phase — the pause trip still uses MAX_RETRIES /
                // MAX_CONFLICTS (plan §2.5 first-step option).
                const _recNow = Date.now();
                const _cbWindow = getMultiSessionKnobs().cbWindowMs;
                if (!record.reconnectWindowStart || _recNow - record.reconnectWindowStart > _cbWindow) {
                    record.reconnectWindowStart = _recNow;
                    record.reconnectsInWindow = 0;
                }
                record.reconnectsInWindow = (record.reconnectsInWindow || 0) + 1;

                // B4 — reconnect-timer leak fix: clear any old timer before
                // arming a new one (an earlier close must never leave a
                // second pending reconnect behind).
                clearTimeout(record.reconnectTimer);
                record.reconnectTimer = null;
                record.reconnectTimer = setTimeout(() => {
                    record.reconnectTimer = null;
                    if (isStale()) return;
                    cleanupSocketSafe(record.sock);
                    try { record.msgCache?.flushAll?.(); record.msgCache?.close?.(); } catch {}
                    record.seenIds?.clear?.();
                    subSessions.delete(cleanPhone);

                    startSubSession(cleanPhone, {
                        requestPairing: record.requestPairing,
                        notifySock,
                        notifyChatId,
                        safeSendFn,
                        _retries: nextRetries,
                        _conflicts: nextConflicts,
                        _lastConflictAt: nextLastConflictAt
                    }).catch(() => {});
                }, waitMs);
                if (record.reconnectTimer.unref) record.reconnectTimer.unref();
            }
            } catch (err) {
                logSub('SUB-ERR', `+${cleanPhone} conn: ${err?.message || 'err'}`, chalk.red);
                // U1-6 (W3) — connection.update হ্যান্ডলারেই অপ্রত্যাশিত
                // exception: 401/440/515/reconnect শাখা নয় (সেগুলো উপরে
                // return করে), তাই এখানে report() নিরাপদ; message
                // maskText-এ ঢাকা হয় (reporter-এ)।
                _fireReporterReport({
                    type: 'connection',
                    message: err?.message || 'error',
                    file: 'lib/sessionManager.js',
                    function: 'connection.update',
                    stack: err?.stack || '',
                    sessionLabel: _maskedSessionLabel(cleanPhone)
                });
            }
        };
        subSock.ev.on('connection.update', sessionCrashGuard?.guardEventHandler?.(cleanPhone, _subConnHandler) || _subConnHandler);

        return { ok: true, phone: cleanPhone };
    } catch (err) {
        await _removeSubSessionInner(cleanPhone, { deleteFolder: requestPairing });
        const msg = `❌ সেশন চালু করা যায়নি: ${String(err?.message || 'error').slice(0, 90)}`;
        if (liveAnim) await liveAnim.fail(msg);
        return { ok: false, error: msg };
    }
}

async function _restartSubSessionInner(phoneNum, notifyOpts = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!cleanPhone) return { ok: false, error: 'সঠিক নম্বর দাও।' };
    const sessionDir = path.join(SESSIONS_ROOT, cleanPhone);
    if (!ensureValidOrRestoreSubCreds(sessionDir)) {
        return { ok: false, error: `❌ \`+${cleanPhone}\`-এর রেজিস্টার্ড সেশন পাওয়া যায়নি—আগে \`.addbot ${cleanPhone}\` দাও।` };
    }
    const pausedRec = subSessions.get(cleanPhone);
    if (pausedRec && pausedRec.status === 'paused') {
        // Fix 3.6 — resume a paused record directly: its socket is already
        // null and its timers already cleared, so removeSubSession is
        // skipped. startSubSession replaces the paused record with a
        // fresh one (the duplicate/capacity guards already let a paused
        // record through).
        logSub('SUB-RESUME', `Resuming paused session: +${cleanPhone} (${pausedRec.pausedReason || 'paused'})`, chalk.cyan);
        return await _startSubSessionInner(cleanPhone, { requestPairing: false, ...notifyOpts });
    }
    await _removeSubSessionInner(cleanPhone, { deleteFolder: false, logout: false });
    return await _startSubSessionInner(cleanPhone, { requestPairing: false, ...notifyOpts });
}

async function _removeSubSessionInner(phoneNum, { deleteFolder = true, logout = false } = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!cleanPhone) return false;

    const rec = subSessions.get(cleanPhone);
    if (rec) {
        clearTimeout(rec.reconnectTimer);
        clearTimeout(rec.pairingTimer);
        clearTimeout(rec.pairingWarnTimer);
        clearInterval(rec.pairingCountdownTimer);
        subSessions.delete(cleanPhone);

        await withTimeout(rec.credsChain, 1500, null);
        if (logout && rec.sock) {
            await withTimeout(rec.sock.logout(), LOGOUT_TIMEOUT_MS, null);
        }
        cleanupSocketSafe(rec.sock);
        try { rec.msgCache?.flushAll?.(); rec.msgCache?.close?.(); } catch {}
        rec.seenIds?.clear?.();
    }
    global.__MAYA_SESSION_OWNERS__.delete(cleanPhone);

    if (deleteFolder) {
        const dir = path.join(SESSIONS_ROOT, cleanPhone);
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
    try { if (typeof global.gc === 'function') global.gc(); } catch {}
    return Boolean(rec || deleteFolder);
}

// Fix 3.4 — module-level owner notify for paths outside startSubSession's
// closure (e.g. bootSavedSubSessions): primary socket + root-owner chat.
async function notifyOwnerText(text) {
    const s = primaryInfo.sock;
    if (!s || !text) return;
    try { await s.sendMessage(`${ROOT_OWNER_NUM}@s.whatsapp.net`, { text }); } catch {}
}

// ==================================================
// ৬. অটো-বুট সেভড সাব-সেশন (ভ্যালিড creds চেক + ২৫৬MB স্ট্যাগার্ড বুট)
// ==================================================
async function _bootSavedSubSessionsInner() {
    if (bootedSavedOnce || isShuttingDown) return;
    if (settings.maya?.multiSession?.enabled === false) return;
    bootedSavedOnce = true;

    try {
        if (!fs.existsSync(SESSIONS_ROOT)) return;
        const dirs = fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => normalizePhone(d.name))
            .filter(Boolean);

        if (!dirs.length) return;

        const maxSub = Math.max(0, getMaxSessionsLimit() - 1);
        let booted = 0;

        for (const ph of dirs) {
            if (booted >= maxSub) break;
            const sessionDir = path.join(SESSIONS_ROOT, ph);

            // স্টেল বা আনরেজিস্টার্ড সেশন অটো-ক্লিন করে RAM বাঁচানো
            if (!ensureValidOrRestoreSubCreds(sessionDir)) {
                logSub('CLEANUP', `Removed stale unregistered session: +${ph}`, chalk.yellow);
                try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch {}
                continue;
            }

            if (getRssMb() >= getEffectiveRamGuardMb()) {
                // Fix 3.4 — skip THIS session and try the next one
                // (continue, not break): one heavy session used to stop
                // the whole boot loop, so later sessions never booted.
                logSub('RAM-CAP', `High RAM (${getRssMb()}MB) -> skipped auto-booting +${ph}`, chalk.yellow);
                notifyOwnerText(`⚠️ RAM বেশি থাকায় \`+${ph}\` সেশনটি অটো-বুট করা হয়নি — RAM ফ্রি হলে \`.delbot restart ${ph}\` দাও।`).catch(() => {});
                continue;
            }

            logSub('AUTOBOOT', `Starting saved session: +${ph}`, chalk.cyan);
            // Fix 3.3 — surface admission rejections (e.g. the unlimited-
            // vCPU load guard) instead of silently counting a failed boot.
            const bootRes = await startSubSession(ph, { requestPairing: false });
            if (!bootRes.ok) logSub('BOOT-ERR', `Auto-boot skipped +${ph}: ${String(bootRes.error || '').replace(/\n/g, ' ').slice(0, 120)}`, chalk.yellow);
            booted += 1;
            // Fix 3.7 — stagger the boot: fixed 3500ms + uniform jitter
            // up to SESSION_BOOT_JITTER_MS (default 2000).
            // B5 (Q4) — per-profile boot gap (LITE 5s / STANDARD 2s / ULTRA 2s + jitter 0–1s).
            await delay(getBootGapMs());
        }
    } catch (err) {
        logSub('BOOT-ERR', `Auto-boot warning: ${err?.message || 'err'}`, chalk.yellow);
    }
}

// B5 — public entry points: per-session lock (start/stop/restart/
// remove for the SAME session serialize; different sessions run in
// parallel). Internal cross-calls use the _Inner versions directly —
// locking them again would deadlock (same id, same chain).
async function startSubSession(phoneNum, opts = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!cleanPhone) return { ok: false, error: 'সঠিক নম্বর দাও।' };
    // D3-6 — single-flight socket lock (built ON B5's sessionLock).
    const _socketLock = mayaMessageStore?.withSocketLock || sessionLock?.withTenantLock;
    const _run = () => _socketLock
        ? _socketLock(cleanPhone, () => _startSubSessionInner(phoneNum, opts))
        : _startSubSessionInner(phoneNum, opts);
    // D4-5 — crash isolation (M-18(d)): a crash inside one session's
    // start must never throw up to the caller (e.g. the boot loop) —
    // the guard converts it to { ok:false } and the loop continues.
    if (sessionCrashGuard?.guardSession) {
        const r = await sessionCrashGuard.guardSession(cleanPhone, _run);
        if (r.ok) return r.value;
        return { ok: false, error: r.error === 'circuit_open' ? 'সেশনটি সাময়িকভাবে বন্ধ আছে (বারবার ব্যর্থ)।' : String(r.error || 'সেশন শুরু করতে সমস্যা হয়েছে।') };
    }
    return _run();
}

async function restartSubSession(phoneNum, notifyOpts = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!cleanPhone) return { ok: false, error: 'সঠিক নম্বর দাও।' };
    // D3-6 — single-flight socket lock (built ON B5's sessionLock).
    const _socketLock = mayaMessageStore?.withSocketLock || sessionLock?.withTenantLock;
    const _run = () => _socketLock
        ? _socketLock(cleanPhone, () => _restartSubSessionInner(phoneNum, notifyOpts))
        : _restartSubSessionInner(phoneNum, notifyOpts);
    // D4-5 — crash isolation (M-18(d)): same guard as startSubSession.
    if (sessionCrashGuard?.guardSession) {
        const r = await sessionCrashGuard.guardSession(cleanPhone, _run);
        if (r.ok) return r.value;
        return { ok: false, error: r.error === 'circuit_open' ? 'সেশনটি সাময়িকভাবে বন্ধ আছে (বারবার ব্যর্থ)।' : String(r.error || 'সেশন রিস্টার্ট করতে সমস্যা হয়েছে।') };
    }
    return _run();
}

async function removeSubSession(phoneNum, opts = {}) {
    const cleanPhone = normalizePhone(phoneNum);
    if (!cleanPhone) return false;
    // B5 — stop means never restart: cancel any pending restart job.
    try { restartDebouncer?.stopSession?.(cleanPhone); } catch {}
    if (sessionLock?.withTenantLock) {
        return sessionLock.withTenantLock(cleanPhone, () => _removeSubSessionInner(phoneNum, opts));
    }
    return _removeSubSessionInner(phoneNum, opts);
}

async function bootSavedSubSessions() {
    if (sessionLock?.withTenantLock) {
        return sessionLock.withTenantLock('__boot__', () => _bootSavedSubSessionsInner());
    }
    return _bootSavedSubSessionsInner();
}

// ==================================================
// ৭. ড্যাশবোর্ড ও হোয়াটসঅ্যাপ কমান্ড হ্যান্ডলার (.bots / .addbot / .delbot)
// ==================================================
// Fix 3.8 (Item 3 §2.7) — session disk usage in KB: the same directory
// listing pruneSubSessionDiskFiles() works from (pre-key / session /
// sender-key buckets + creds files), summed with fs.statSync. Read-only;
// it never deletes. Returns 0 when the folder is missing/unreadable.
function getSubSessionDirSizeKb(phone = '') {
    try {
        if (!phone) return 0;
        const dir = path.join(SESSIONS_ROOT, phone);
        if (!fs.existsSync(dir)) return 0;
        let total = 0;
        for (const f of fs.readdirSync(dir)) {
            try {
                const st = fs.statSync(path.join(dir, f));
                if (st.isFile()) total += st.size;
            } catch {}
        }
        return Math.max(0, Math.round(total / 1024));
    } catch { return 0; }
}

// F5b (U2 P1) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy theme-রিপোর্ট-পথ — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4-প্যাটার্ন (commands/alive.js: header()+সারি — card() নয়)।
const mayaFormatter = (() => {
    try { return require('./mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F5b — হাব-সেশন সারি (content-only, থিম-প্রিফিক্স ছাড়া)। primary/subs
// না দিলে লাইভ state (primaryInfo/subSessions) — টেস্টে fake-state
// ইনজেক্ট করা যায়। OFF-পথে `${th.side} ` জোড়া হয়, ON-পথে raw থাকে।
// সেশন-সারি kvRow-এ যায় না: tele-স্ট্রিং 38-অক্ষর ছাড়ায় (কাটা পড়লে
// লাইভ টেলিমেট্রি হারাত); card()-ও নয়: 14 সেশন পর্যন্ত সারি 12-সীমা
// ছাড়ায় ("+আরও Nটি"-তে লাইভ সেশন লুকাত) — F4-alive-এর মতো header()+raw।
function buildHubSessionLines(primary, subs) {
    const p = primary || primaryInfo;
    const s = subs || subSessions;
    const lines = [];
    let idx = 1;

    if (p.phone) {
        const icon = p.sock ? '🟢' : '🔴';
        const roleTag = p.isRoot ? 'Tier-0 Root' : 'Session Owner';
        lines.push(`\`${idx++}.\` ${icon} \`+${p.phone}\` *[Primary • ${roleTag}]* (${formatUptimeShort(p.connectedAt)})`);
    }

    for (const rec of s.values()) {
        const isPaused = rec.status === 'paused';
        const icon = rec.status === 'open' ? '🟢' : (isPaused ? '⏸️' : (rec.status === 'pairing' ? '🔑' : '🟡'));
        const roleTag = rec.phone === ROOT_OWNER_NUM ? 'Tier-0 Root' : 'Tier-1 Owner';
        // Fix 3.6 — paused sessions stay visible with reason + since.
        const timeStr = rec.status === 'open' ? `uptime ${formatUptimeShort(rec.connectedAt)}`
            : isPaused ? `paused (${rec.pausedReason || 'paused'} • ${formatUptimeShort(rec.pausedAt)})`
            : rec.status;
        // Fix 3.8 — per-session proxy telemetry (fix 3.5 counters +
        // msgCache.getStats().keys + seenIds.size + disk KB). RAM is NEVER
        // shown per session in MB: the process is shared, so per-session
        // RAM cannot be measured (§2.4) — in/out + cache + seen are only
        // a load proxy, labelled as such in the footer below.
        let cacheKeys = 0;
        try { cacheKeys = rec.msgCache?.getStats?.().keys ?? rec.msgCache?.keys?.().length ?? 0; } catch {}
        const seenCount = rec.seenIds?.size ?? 0;
        const dirKb = getSubSessionDirSizeKb(rec.phone);
        rec.dirSizeKb = dirKb;
        const tele = `in/out ${rec.msgsIn || 0}/${rec.msgsOut || 0} | cache ${cacheKeys} keys | seen ${seenCount} | disk ${dirKb}KB | retry ${rec.retries || 0}/${MAX_RETRIES} conflict ${rec.conflicts || 0}/${MAX_CONFLICTS} recon ${rec.reconnectsInWindow || 0}`;
        lines.push(`\`${idx++}.\` ${icon} \`+${rec.phone}\` *[Sub • ${roleTag}]* (${timeStr} | ${tele})`);
    }

    if (!lines.length) lines.push('📭 কোনো সক্রিয় সেশন নেই।');
    return lines;
}

function formatSessionsReport() {
    const limitDetail = getMaxSessionsLimitDetail();
    const maxTotal = limitDetail.limit;
    const capNames = { ram: 'RAM', cpu: 'CPU', disk: 'ডিস্ক', upper: 'MAX_SESSIONS' };
    const th = getTheme();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const sessionLines = buildHubSessionLines();

    const totalNow = (primaryInfo.phone ? 1 : 0) + subSessions.size;
    const rssMb = getRssMb();
    const totalRamMb = getScannerRamMb();
    const gauge = buttonEngine?.buildProgressBar && totalRamMb > 0
        ? buttonEngine.buildProgressBar(rssMb, totalRamMb, 8)
        : `${rssMb}/${totalRamMb || '?'}MB`;

    const title = `🌐 *${toSC(`${settings.botName || 'Ishak Ai'} • MULTI-SESSION HUB`)}*`;
    const capacityLine = `${th.bullet} *ক্যাপাসিটি:* \`${totalNow}/${maxTotal}\` (RAM ${limitDetail.ramCap} • CPU ${limitDetail.cpuCap} • ডিস্ক ${limitDetail.diskCap} • cap ${limitDetail.upperCap} • বাঁধছে: ${capNames[limitDetail.bindingCap] || limitDetail.bindingCap})`;
    // Fix 3.8 — process RSS is shown ONCE here (whole-process value);
    // per-session RAM is never shown in MB (shared process, §2.4).
    const ramLine = `${th.bullet} *RAM:* \`${rssMb} MB\` \`${gauge}\``;
    const proxyLine = `${th.bullet} *RAM share (proxy, আনুমানিক):* প্রতি সেশনের RAM MB-তে মাপা যায় না (shared প্রসেস) — in/out + cache + seen শুধু লোডের প্রক্সি।`;
    const tipLine = `💡 *যোগ:* \`.addbot 017XXXXXXXX\` | *বাদ:* \`.delbot 017XXXXXXXX\` | *রিস্টার্ট:* \`.delbot restart 017XXXXXXXX\``;

    if (!formatterEnabled()) {
        return [
            `${th.topLeft} ${title}`,
            ...sessionLines.map((ln) => `${th.side} ${ln}`),
            `${th.side} ${capacityLine}`,
            `${th.side} ${ramLine}`,
            `${th.side} ${proxyLine}`,
            th.bot,
            tipLine
        ].join('\n');
    }
    // F5b ON — header() + raw সারি (সব তথ্য অক্ষত; কোনো fold/truncate নয়)।
    return [
        mayaFormatter.header(`🌐 ${toSC(`${settings.botName || 'Ishak Ai'} • MULTI-SESSION HUB`)}`),
        ...sessionLines,
        capacityLine,
        ramLine,
        proxyLine,
        tipLine
    ].join('\n');
}

async function sendSessionsDashboard(sock, chatId, message, safeSendFn = null) {
    const p = settings.prefix || '.';
    const report = formatSessionsReport();
    const hubLimit = getMaxSessionsLimitDetail();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): sub-session থাকলে ৪ চিপ
        // হতো — RESTART/REMOVE ড্রয়ারে, বেস ২ চিপই থাকে।
        const btns = [];
        const firstSub = Array.from(subSessions.keys())[0];
        if (firstSub) {
            btns.push({ text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '🌐 আরও কাজ', rows: [
                { header: '', title: '♻️ ʀᴇꜱᴛᴀʀᴛ #2', description: 'দ্বিতীয় সেশন রিস্টার্ট করো', id: `${p}delbot restart ${firstSub}` },
                { header: '', title: '🗑️ ʀᴇᴍᴏᴠᴇ #2', description: 'দ্বিতীয় সেশন সরাও', id: `${p}delbot ${firstSub}` }
            ] }] });
        }
        btns.push(
            { text: '🔄 ʀᴇꜰʀᴇꜱʜ ʜᴜʙ', id: `${p}bots`, type: 'quick_reply' },
            { text: '🐏 ꜰʟᴜꜱʜ ʀᴀᴍ', id: `${p}rm`, type: 'quick_reply' }
        );

        await buttonEngine.sendInteractiveCard(sock, chatId, {
            body: report,
            headerTitle: `${toSC(settings.botName || 'Ishak Ai')} • SESSIONS`,
            headerSubtitle: `🌐 ${(primaryInfo.phone ? 1 : 0) + subSessions.size}/${hubLimit.limit} ACTIVE • ${getRssMb()}MB RAM • RAM ${hubLimit.ramCap}/CPU ${hubLimit.cpuCap}/ডিস্ক ${hubLimit.diskCap}`,
            headerType: 'image',
            useVerifiedQuote: true,
            buttons: btns,
            quoted: message
        });
        return;
    }

    if (typeof safeSendFn === 'function') await safeSendFn(sock, chatId, { text: report }, { quoted: message });
    else await sock.sendMessage(chatId, { text: report }, { quoted: message });
}

async function handleMultiSessionCommand(sock, chatId, message, baseCmd, cmdArgs, safeSendFn) {
    const send = (text) => typeof safeSendFn === 'function'
        ? safeSendFn(sock, chatId, { text }, { quoted: message })
        : sock.sendMessage(chatId, { text }, { quoted: message });

    if (baseCmd === '.bots') {
        return await sendSessionsDashboard(sock, chatId, message, safeSendFn);
    }

    if (baseCmd === '.addbot') {
        const phone = normalizePhone(cmdArgs);
        if (!isValidWhatsAppPhone(phone)) {
            return send('⚠️ সঠিক হোয়াটসঅ্যাপ নম্বর দাও।\nউদাহরণ: `.addbot 017XXXXXXXX`');
        }

        let liveAnim = null;
        if (typeof buttonEngine?.createLiveAnimator === 'function') {
            liveAnim = await buttonEngine.createLiveAnimator(sock, chatId, {
                title: 'MULTI-SESSION PAIRING',
                initialStatus: `+${phone}-এর সেশন এনভায়রনমেন্ট প্রস্তুত হচ্ছে...`,
                quoted: message
            });
            liveAnim.startAuto([
                [35, 'হোয়াটসঅ্যাপ সার্ভারের সাথে হ্যান্ডশেক হচ্ছে...'],
                [60, 'সিকিউর কানেকশন ও সেশন-কী তৈরি হচ্ছে...']
            ]);
        } else {
            await send(`⏳ \`+${phone}\`-এর জন্য নতুন সেশন ও পেয়ারিং কোড তৈরি হচ্ছে...`);
        }

        const res = await startSubSession(phone, {
            requestPairing: true,
            notifySock: sock,
            notifyChatId: chatId,
            notifyQuoted: message,
            safeSendFn,
            liveAnim
        });

        if (!res.ok) {
            if (liveAnim) await liveAnim.fail(res.error);
            else await send(res.error);
        }
        return;
    }

    if (baseCmd === '.delbot') {
        const rawArg = String(cmdArgs || '').trim();
        if (!rawArg) {
            return send('⚠️ ব্যবহার:\n• `.delbot 017XXXXXXXX` — সেশন ডিলিট\n• `.delbot restart 017XXXXXXXX` — ফ্রেশ রিকানেক্ট\n• `.delbot all` — সব সাব-সেশন বন্ধ');
        }

        // ক) .delbot all
        if (/^(?:all|সব)$/i.test(rawArg)) {
            const phones = Array.from(subSessions.keys());
            if (!phones.length) return send('📭 কোনো সক্রিয় সাব-সেশন নেই।');
            for (const ph of phones) {
                await removeSubSession(ph, { deleteFolder: true, logout: true });
            }
            return send(`🧹 সবগুলো সাব-সেশন (${phones.length}টি) রিমুভ সম্পন্ন! (RAM: \`${getRssMb()} MB\`)`);
        }

        // খ) .delbot restart <num>
        const restartMatch = rawArg.match(/^(?:restart|reconnect|reload)\s+(.+)$/i);
        if (restartMatch) {
            const target = normalizePhone(restartMatch[1]);
            if (!target) return send('❌ সঠিক সাব-সেশন নম্বর দাও।');
            await send(`♻️ \`+${target}\` ফ্রেশ রিকানেক্ট হচ্ছে...`);
            const r = await restartSubSession(target, { notifySock: sock, notifyChatId: chatId, safeSendFn });
            return send(r.ok ? `✅ \`+${target}\` রিকানেক্ট শুরু হয়েছে।` : r.error);
        }

        // গ) .delbot <num | index>
        let targetPhone = normalizePhone(rawArg);
        if (!targetPhone && /^\d{1,2}$/.test(toEnglishDigits(rawArg))) {
            const list = Array.from(subSessions.keys());
            const pick = Number(toEnglishDigits(rawArg)) - (primaryInfo.phone ? 2 : 1);
            if (pick >= 0 && pick < list.length) targetPhone = list[pick];
        }
        if (!targetPhone) return send('❌ সঠিক সাব-সেশন নম্বর বা ক্রমিক নম্বর দাও।');
        if (primaryInfo.phone && targetPhone === primaryInfo.phone) {
            return send('🔒 প্রাইমারি সেশন `.delbot` দিয়ে ডিলিট করা যাবে না।');
        }

        const existsInMap = subSessions.has(targetPhone);
        const existsOnDisk = fs.existsSync(path.join(SESSIONS_ROOT, targetPhone));
        if (!existsInMap && !existsOnDisk) {
            return send(`ℹ️ \`+${targetPhone}\` নামে কোনো সাব-সেশন পাওয়া যায়নি।`);
        }

        await removeSubSession(targetPhone, { deleteFolder: true, logout: true });
        return send(`🗑️ *মাল্টি-সেশন রিমুভ সম্পন্ন:* \`+${targetPhone}\` (ফোল্ডার ও মেমোরি মুক্ত হয়েছে: \`${getRssMb()} MB\`)।`);
    }
}

// Fix 3.4 — scoped prune. pruneSubSessionCaches(phone) flushes ONLY that
// session's caches (used by the RAM guard in startSubSession, so one heavy
// session no longer flushes every other session's retry cache + seenIds).
// The no-arg form keeps the old global behaviour and is used only where a
// global flush is genuinely needed: the systemOptimizer cleanup hook
// registered below (global RAM-pressure flush).
function pruneSubSessionCaches(phone = '') {
    const targets = phone
        ? [subSessions.get(normalizePhone(phone))].filter(Boolean)
        : Array.from(subSessions.values());
    for (const rec of targets) {
        try { rec.groupMetaCache?.clear?.(); } catch {}
        // Fix 8 — RAM-গার্ড/ক্লিনআপ ফ্লাশ: সেশন connecting/open + retry সক্রিয়
        // থাকলে পুরো flush নয়, শুধু মেয়াদোত্তীর্ণ key prune করো। বন্ধ/নিষ্ক্রিয়
        // সেশনে আগের মতো পুরো flushAll()।
        try {
            const live = (rec.status === 'connecting' || rec.status === 'open')
                && countLiveSubRetryKeys(rec.msgCache) > 0;
            if (live) pruneExpiredSubRetryKeys(rec.msgCache);
            else { rec.msgCache?.flushAll?.(); rec.cacheEvictions = (rec.cacheEvictions || 0) + 1; }
        } catch {}
        if (rec.seenIds.size > 35) rec.seenIds.clear();
    }
    pruneSubSessionDiskFiles(phone ? normalizePhone(phone) : '');
}

// Fix 8 (Item 4) — Fix 4-এর heal হুক রেজিস্ট্রেশন (সাব-সেশন ক্যাশ)।
// cleanId হলো Signal id থেকে নেওয়া ডিজিট (selfHealer extractBaseSignalId)।
// ডিজিটগুলো কোনো সাব-সেশন ফোনের সঙ্গে মিললে শুধু সেই রেকর্ডের msgCache
// flush করি; না মিললে সব সাব-সেশন ক্যাশে id-টি ধারণ করে এমন key best-effort
// মুছি। message-ID key দিয়ে contact id নিখুঁতভাবে বাছা যায় না — এটাই সৎ সীমা।
// আগে রেজিস্টার করা হুক থাকলে চেইন করে তাকেও ডাকি (লোড-অর্ডার নির্বিশেষে
// প্রাইমারি + সাব-সেশন দুই রেজিস্ট্রেশনই বেঁচে থাকে)।
function flushSubRetryCacheForId(cleanId) {
    const id = String(cleanId || '').trim();
    if (!id) return false;
    const digits = id.replace(/\D/g, '');
    let flushed = false;
    if (digits) {
        for (const [phone, rec] of subSessions.entries()) {
            const phoneMatch = phone === digits
                || (digits.length >= SUB_PHONE_MATCH_MIN_DIGITS
                    && (phone.endsWith(digits) || digits.endsWith(phone)));
            if (phoneMatch) {
                try { rec.msgCache?.flushAll?.(); flushed = true; } catch {}
            }
        }
        if (flushed) return true;
    }
    for (const rec of subSessions.values()) {
        try {
            for (const k of rec.msgCache?.keys?.() || []) {
                if (String(k).includes(id)) {
                    try { if (rec.msgCache.del(k)) flushed = true; } catch {}
                }
            }
        } catch {}
    }
    return flushed;
}
const _prevFlushRetryCacheForId = global.__MAYA_FLUSH_RETRY_CACHE_FOR_ID__;
global.__MAYA_FLUSH_RETRY_CACHE_FOR_ID__ = (cleanId) => {
    let flushed = false;
    try {
        if (typeof _prevFlushRetryCacheForId === 'function') {
            flushed = _prevFlushRetryCacheForId(cleanId) !== false;
        }
    } catch {}
    try {
        if (flushSubRetryCacheForId(cleanId)) flushed = true;
    } catch {}
    return flushed;
};
logSub('CACHE', 'Retry-cache heal hook registered (sub-session)', chalk.gray);

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('multiSessionCaches', pruneSubSessionCaches);
}

function getSessionManagerStats() {
    return {
        primaryOnline: Boolean(primaryInfo.sock),
        primaryPhone: primaryInfo.phone || '',
        subCount: subSessions.size,
        maxSessions: getMaxSessionsLimit(),
        groupMetaCacheSize: Array.from(subSessions.values()).reduce((n, r) => n + (r.groupMetaCache?.size || 0), 0),
        rssMb: getRssMb()
    };
}

// B1 (Q11) — one snapshot for .dash / /health: state layer merged with
// live record fields. Hub text (formatSessionsReport) is untouched.
function getSessionsSnapshot() {
    const extras = new Map();
    const now = Date.now();
    for (const [phone, rec] of subSessions.entries()) {
        extras.set(phone, {
            status: rec.status,
            uptimeMs: rec.connectedAt ? Math.max(0, now - rec.connectedAt) : 0,
            retries: rec.retries || 0,
            conflicts: rec.conflicts || 0
        });
    }
    if (primaryInfo.phone) {
        extras.set('root', {
            status: primaryInfo.sock ? 'open' : 'closed',
            uptimeMs: primaryInfo.connectedAt ? Math.max(0, now - primaryInfo.connectedAt) : 0,
            retries: 0,
            conflicts: 0
        });
        // Primary state lives in index.js (setSessionState('root', ...));
        // if it never reported, the snapshot still lists it via extras.
        if (!sessionState?.getSessionState?.('root')?.at) {
            try { sessionState?.setSessionState?.('root', primaryInfo.sock ? sessionState?.STATES?.WORKING : sessionState?.STATES?.STOPPED); } catch {}
        }
    }
    return sessionState ? sessionState.getSessionsSnapshot(extras) : [];
}

function shutdownAllSubSessions() {
    isShuttingDown = true;
    for (const rec of subSessions.values()) {
        // B1 — shutdown => STOPPED (not FAILED: no restart should follow).
        try { sessionState?.setSessionState?.(rec.phone, sessionState?.STATES?.STOPPED, { shutdown: true }); } catch {}
        try { rec.groupMetaCache?.clear?.(); } catch {}
        clearTimeout(rec.reconnectTimer);
        clearTimeout(rec.pairingTimer);
        clearTimeout(rec.pairingWarnTimer);
        clearInterval(rec.pairingCountdownTimer);
        cleanupSocketSafe(rec.sock);
        try { rec.msgCache?.close?.(); } catch {}
    }
    subSessions.clear();
    global.__MAYA_SESSION_OWNERS__.clear();
}

module.exports = {
    registerPrimarySession,
    unregisterPrimarySession,
    bootSavedSubSessions,
    startSubSession,
    restartSubSession,
    removeSubSession,
    formatSessionsReport,
    sendSessionsDashboard,
    // F5b — হাব-সেশন সারি বিল্ডার + kill-switch behavioral-টেস্টের জন্য exported।
    buildHubSessionLines,
    formatterEnabled,
    handleMultiSessionCommand,
    pruneSubSessionDiskFiles,
    getSessionManagerStats,
    getSessionsSnapshot,
    // B5 — shared shutdown flag + soft-restart flag clear + boot gap.
    isSessionManagerShuttingDown,
    clearShutdownFlag,
    getBootGapMs,
    getMaxSessionsLimit,
    getMaxSessionsLimitDetail,
    getMultiSessionKnobs,
    jitteredDelay,
    getEffectiveRamGuardMb,
    shutdownAllSubSessions,
    // STAGE 1 S6 (T-2) — tenantManager-এর shared dep: normalizePhone/
    // normalizeLid এখন export হয় (আগে শুধু internal ছিল)।
    normalizePhone,
    normalizeLid,
    // VV-FIX D1 — sub-session view-once capture, behavioral-testের জন্য exported।
    cacheIncomingViewOnce
};
