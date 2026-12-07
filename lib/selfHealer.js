/**
 * PRIME MONIR • Maya v3.0 ULTRA — Autonomous SRE SelfHealer (v3.5 • 256MB-356MB RAM Edition)
 * Features:
 *  - Dynamic Anti-Thrash RAM Governor (100% synced with settings.js & systemOptimizer — zero limit clash)
 *  - Stat-Cached Atomic JSON Integrity Guardian (zero redundant reads/writes on unchanged files)
 *  - Registered-Only Dual creds.json Shadow Vault (logout-proof & 401-loop-proof)
 *  - Zero-Duplicate Outbox Retry Queue with 12s Send Timeout
 *  - LID-Safe Bad MAC / Signal Decrypt Surgeon + Bounded Console Noise Shield
 *  - Low-RAM Gzip Level-6 Auto-Backup + Super-Owner Locked One-Click Restore (with Auto Cache Flush)
 *  - 10-Point Ultra System Doctor (.heal doctor / .doc) + Interactive Quick-Action Buttons
 * 100% Backward-Compatible Exports & Dual (4-arg / 5-arg) Command Handler
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const v8 = require('v8');
const crypto = require('crypto');
const { monitorEventLoopDelay } = require('perf_hooks');

let settings = {};
try { settings = require('../settings'); } catch {}

const isOwnerOrSudo = (() => {
    try { return require('./isOwner'); } catch { return async () => false; }
})();

const buttonEngine = (() => {
    try { return require('./buttonEngine'); } catch { return null; }
})();

const userGroupLib = (() => {
    try { return require('./index'); } catch { return null; }
})();

const {
    BOT_NAME,
    BOT_VERSION,
    OWNER_NAME,
    loadJson,
    saveJson,
    scheduleSaveJson,
    flushAllPendingSaves,
    markOutgoingBotPayload,
    trackBotMessage,
    safeSend,
    getOwnerJid,
    isOwnerMessage,
    getDhakaTimeInfo,
    sendOwnerAlert
} = require('./mayaCore');

let systemControl = {};
try { systemControl = require('./systemControl'); } catch {}

let hardwareScanner = null;
try { hardwareScanner = require('./hardwareScanner'); } catch {}

let systemOptimizerMod = null;
let memoryEngineMod = null;
let aiOrchestratorMod = null;
let voiceEngineMod = null;
let persistentDataMod = null;

try { systemOptimizerMod = require('./systemOptimizer'); } catch {}
try { memoryEngineMod = require('./memoryEngine'); } catch {}
try { aiOrchestratorMod = require('./aiOrchestrator'); } catch {}
try { voiceEngineMod = require('./voiceEngine'); } catch {}
try { persistentDataMod = require('./persistent_data'); } catch {}

// U1-7 (W8/W9) — mayaErrorReporter (optional; না থাকলে / লোড ব্যর্থ হলে
// healer আগের মতোই চলে — flush/report-সেকশন দুটোই guarded-optional)।
let mayaErrorReporterMod = null;
try { mayaErrorReporterMod = require('./mayaErrorReporter'); } catch {}

// ==================================================
// ১. ডায়নামিক RAM-অ্যাডাপ্টিভ SRE কনফিগারেশন ও পাথ
// ==================================================
const DATA_DIR = path.join(process.cwd(), 'data');
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const VOICE_CACHE_DIR = path.join(DATA_DIR, 'voice_cache');
const TEMP_DIR = path.join(process.cwd(), 'temp');
const HEALER_STATE_FILE = path.join(DATA_DIR, 'maya_healer_state.json');
const OUTBOX_FILE = path.join(DATA_DIR, 'maya_outbox_queue.json');

function getRamThresholds() {
    // ITEM 5 — শতাংশে, স্ক্যানারের আসল RAM থেকে: warn 70%, crit (deep-clean)
    // 80%, fatal 92%। পুরোনো absolute fallback 235/295/335 বাদ।
    // FATAL tier-এও কখনো process.exit নয় (Altare hotfix c14fd0db: প্যানেল
    // অটো-রিস্টার্ট করে না — fatal-এ deepest cleanup + owner alert দিয়ে
    // বট চালু থাকে; runMemoryGovernor দেখুন)।
    let totalMb = 0;
    try { totalMb = Number(hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb) || 0; } catch {}
    if (!Number.isFinite(totalMb) || totalMb <= 0) {
        totalMb = Math.max(1, Math.round(os.totalmem() / (1024 * 1024)));
    }
    let warnMb = Math.round(totalMb * 0.70);
    let critMb = Math.round(totalMb * 0.80);
    let fatalMb = Math.round(totalMb * 0.92);
    // .env override (MB) শুধু 0 < মান < কন্টেইনার হলে, আর ক্রম warn<crit<fatal বজায় রেখে।
    const envWarn = Number(process.env.HEALER_RAM_WARN_MB);
    const envCrit = Number(process.env.HEALER_RAM_CRIT_MB);
    const envFatal = Number(process.env.HEALER_RAM_FATAL_MB);
    if (Number.isFinite(envWarn) && envWarn > 0 && envWarn < totalMb) warnMb = Math.round(envWarn);
    if (Number.isFinite(envCrit) && envCrit > 0 && envCrit < totalMb && envCrit > warnMb) critMb = Math.round(envCrit);
    if (Number.isFinite(envFatal) && envFatal > 0 && envFatal < totalMb && envFatal > critMb) fatalMb = Math.round(envFatal);
    return { warnMb, critMb, fatalMb, totalMb };
}

// ITEM 5 — ডিস্ক কোটা আর app-ব্যবহারের absolute 85MB নয়: আসল ডিস্ক free
// দেখে ক্লিন — free < HEALER_DISK_FREE_MIN_PCT% বা < HEALER_DISK_FREE_MIN_MB।
// মান settings.maya.healer থেকে (ডিফল্ট 10% / 500MB)।
function getDiskFreeLimits() {
    const cfg = settings?.maya?.healer || {};
    const minPct = Number(cfg.diskFreeMinPct);
    const minMb = Number(cfg.diskFreeMinMb);
    return {
        minPct: Number.isFinite(minPct) ? Math.min(50, Math.max(1, minPct)) : 10,
        minMb: Number.isFinite(minMb) ? Math.max(0, minMb) : 500
    };
}
function getDiskLowState(disk) {
    const { minPct, minMb } = getDiskFreeLimits();
    const freeMb = Number(disk?.diskFreeMb);
    const freePct = Number(disk?.diskFreePct);
    if (!Number.isFinite(freeMb) || !Number.isFinite(freePct)) return { low: false, freeMb: null, freePct: null };
    if (freeMb < minMb) return { low: true, freeMb, freePct };
    if (freePct < minPct) return { low: true, freeMb, freePct };
    return { low: false, freeMb, freePct };
}
const SESSION_BLOAT_WARN = 450;

const AUTH_DIR_CANDIDATES = ['session', 'sessions', 'auth_info_baileys', 'baileys_auth_info', 'auth', 'auth_info'];
const MAX_LOCAL_BACKUPS = 4;
const MAX_HEAL_LOGS = 40;
const MAX_OUTBOX_ITEMS = 25;
// ITEM 4 — আউটবক্স TTL আর কোডে ৫ মিনিট হার্ডকোড নয়: settings.maya.healer
// .outboxTtlMs থেকে (ডিফল্ট ১৮০০০০০ = ৩০ মিনিট), ১ মিনিট–২৪ ঘণ্টায় clamp।
function getOutboxTtlMs() {
    const v = Number(settings?.maya?.healer?.outboxTtlMs);
    if (!Number.isFinite(v)) return 1800000;
    return Math.min(86400000, Math.max(60000, v));
}
// Stage 1 S5 — active heartbeat interval: settings.maya.healer
// .activeHeartbeatIntervalMs থেকে (ডিফল্ট ২৪০০০০ = ৪ মিনিট), ১–৬০ মিনিটে clamp।
function getActiveHeartbeatIntervalMs() {
    const v = Number(settings?.maya?.healer?.activeHeartbeatIntervalMs);
    if (!Number.isFinite(v)) return 240000;
    return Math.min(3600000, Math.max(60000, v));
}
// ITEM 7a2 — per-sig generation cap: enqueueFailedSend-এ নতুন item সবসময়
// retries: 0 দিয়ে শুরু হয়, তাই স্থায়ীভাবে ব্যর্থ গন্তব্যে (যেমন ব্লকড
// নম্বর) একই sig বারবার fresh generation হিসেবে ফিরে আসে — generation-
// ভিত্তিক cap (৩ চেষ্টা) থাকলেও sig-ভিত্তিক cap নেই। sig-ভিত্তিক ছোট
// in-memory হিসাব: একই sig-এর ৩টি generation max-retries-এ মরলে (মোট
// ≈৯ চেষ্টা) পরের ৩০ মিনিট আর enqueue নয়, একবার লগ। সফল ডেলিভারি
// হিসাব মুছে দেয়; ৩০ মিনিট নীরব এন্ট্রি prune হয়।
const FAILED_SIG_TTL_MS = 30 * 60 * 1000;
const FAILED_SIG_MAX_GENERATIONS = 3;
const failedSigAttempts = new Map(); // sig -> { generations, blockedUntil, lastSeen }
function noteFailedSigGeneration(sig) {
    if (!sig) return;
    const now = Date.now();
    const prev = failedSigAttempts.get(sig) || { generations: 0, blockedUntil: 0, lastSeen: 0 };
    if (now - (prev.lastSeen || 0) > FAILED_SIG_TTL_MS) prev.generations = 0;
    prev.generations += 1;
    prev.lastSeen = now;
    if (prev.generations >= FAILED_SIG_MAX_GENERATIONS && now >= (prev.blockedUntil || 0)) {
        prev.blockedUntil = now + FAILED_SIG_TTL_MS;
        logHealAction('OUTBOX', `OUTBOX sig ব্লক: ${String(sig).slice(0, 40)} — ৩ generation ব্যর্থ (৯ চেষ্টা), পরের ৩০ মিনিট enqueue নয়`);
    }
    setBoundedMap(failedSigAttempts, sig, prev);
}
function isSigBlocked(sig) {
    const rec = failedSigAttempts.get(sig);
    return !!rec && Date.now() < (rec.blockedUntil || 0);
}
function clearFailedSig(sig) {
    if (sig) failedSigAttempts.delete(sig);
}
function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
const OUTBOX_SEND_TIMEOUT_MS = 12 * 1000;
const BAD_MAC_THRESHOLD = 3;
const BAD_MAC_WINDOW_MS = 120 * 1000;
const SESSION_HEAL_COOLDOWN_MS = 5 * 60 * 1000;
const OOM_RESTART_COOLDOWN_MS = 3 * 60 * 1000;
const WARN_CLEAN_COOLDOWN_MS = 5 * 60 * 1000;
const CRIT_CLEAN_COOLDOWN_MS = 90 * 1000;
const MAX_SNAPSHOT_JSON_BYTES = 1.5 * 1024 * 1024;
const MAX_INTERNAL_MAP_SIZE = 80;
const DISK_CACHE_TTL_MS = 15 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

// ==================================================
// ২. ইন্টারনাল স্টেট, রোলিং মেট্রিক্স ও বাউন্ডেড ক্যাশ
// ==================================================
const savedState = loadJson(HEALER_STATE_FILE, {});
const healerState = {
    startedAt: Date.now(),
    healedBadMacs: Number(savedState?.healedBadMacs || 0),
    shieldedCrashes: Number(savedState?.shieldedCrashes || 0),
    repairedJsonFiles: Number(savedState?.repairedJsonFiles || 0),
    repairedCreds: Number(savedState?.repairedCreds || 0),
    ramCleanups: Number(savedState?.ramCleanups || 0),
    diskCleanups: Number(savedState?.diskCleanups || 0),
    outboxRecovered: Number(savedState?.outboxRecovered || 0),
    suppressedSpamLogs: 0,
    backupsDone: Number(savedState?.backupsDone || 0),
    lastBackupDate: savedState?.lastBackupDate || '',
    lastBackupAt: Number(savedState?.lastBackupAt || 0),
    lastOomRestartAt: Number(savedState?.lastOomRestartAt || 0),
    peakRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    lastActivityAt: Date.now(),
    disconnectTimestamps: [],
    recentActions: Array.isArray(savedState?.recentActions) ? savedState.recentActions.slice(-MAX_HEAL_LOGS) : []
};

let pendingOutbox = loadJson(OUTBOX_FILE, []);
if (!Array.isArray(pendingOutbox)) pendingOutbox = [];
pendingOutbox = pendingOutbox.filter((x) => x && x.chatId && x.payload && (Date.now() - (x.queuedAt || 0) < getOutboxTtlMs()));

const rssSamples = [];
const snapshotStatCache = new Map(); // filename -> "mtimeMs:size:md5"
const badMacHits = new Map();
const sessionHealCooldown = new Map();
const spamLogLimiter = new Map();
const alertLimiter = new Map();

let cachedDiskTelemetry = { ts: 0, diskMb: 0, sessionFiles: 0, authDirName: 'Not Found', diskTotalMb: null, diskFreeMb: null, diskFreePct: null };
let initialized = false;
let lastFatalFlushAt = 0;
let isFlushingOutbox = false;
let lastWarnCleanAt = 0;
let lastCritCleanAt = 0;
let lastCredsSig = '';
let sockGetterFn = null;
let reconnectCallbackFn = null;
let ramTimer = null;
let integrityTimer = null;
let heartbeatTimer = null;
let activePingTimer = null;
let consecutivePingFailures = 0;
let backupTimer = null;
let outboxFlushTimer = null;
let loopMonitor = null;
let origConsoleError = null;
let origConsoleWarn = null;
let origConsoleLog = null;
let origConsoleInfo = null;

function md5(str = '') {
    return crypto.createHash('md5').update(String(str)).digest('hex');
}

function setBoundedMap(map, key, value, maxSize = MAX_INTERNAL_MAP_SIZE) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    if (map.size > maxSize) map.delete(map.keys().next().value);
}

function atomicWriteText(filePath, content) {
    let tmp = '';
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        fs.writeFileSync(tmp, content, 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch (err) {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        throw err;
    }
}

// Item 2 — sync sleep for the RARE corrupt-creds path only: lets a torn
// Baileys write finish before we judge the live file. Atomics.wait when
// available, Date.now spin as fallback. Never used on hot paths.
function sleepSyncMs(ms) {
    try {
        if (typeof Atomics?.wait === 'function') {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
            return;
        }
    } catch {}
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
}

function safeRunCleanup(maxAgeMin = 0) {
    try {
        if (typeof systemControl?.runSafeCleanup === 'function') {
            return systemControl.runSafeCleanup(maxAgeMin);
        }
    } catch {}
    return { removedCount: 0, freedKb: 0 };
}

function safeGetRemoteUrl() {
    try {
        if (typeof systemControl?.getRemoteStorageUrl === 'function') {
            return (systemControl.getRemoteStorageUrl() || '').trim();
        }
    } catch {}
    return '';
}

function persistState(immediate = false) {
    const snapshot = {
        healedBadMacs: healerState.healedBadMacs,
        shieldedCrashes: healerState.shieldedCrashes,
        repairedJsonFiles: healerState.repairedJsonFiles,
        repairedCreds: healerState.repairedCreds,
        ramCleanups: healerState.ramCleanups,
        diskCleanups: healerState.diskCleanups,
        outboxRecovered: healerState.outboxRecovered,
        backupsDone: healerState.backupsDone,
        lastBackupDate: healerState.lastBackupDate,
        lastBackupAt: healerState.lastBackupAt,
        lastOomRestartAt: healerState.lastOomRestartAt,
        recentActions: healerState.recentActions.slice(-MAX_HEAL_LOGS)
    };
    if (immediate || typeof scheduleSaveJson !== 'function') {
        saveJson(HEALER_STATE_FILE, snapshot);
    } else {
        scheduleSaveJson(HEALER_STATE_FILE, snapshot, 3500);
    }
}

function persistOutbox() {
    saveJson(OUTBOX_FILE, pendingOutbox.slice(-MAX_OUTBOX_ITEMS));
}

function logHealAction(category, detail, immediateSave = false) {
    const entry = {
        cat: category,
        detail: String(detail || '').slice(0, 140),
        time: new Date().toLocaleTimeString('bn-BD', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true }),
        ts: Date.now()
    };
    healerState.recentActions.push(entry);
    if (healerState.recentActions.length > MAX_HEAL_LOGS) {
        healerState.recentActions = healerState.recentActions.slice(-MAX_HEAL_LOGS);
    }
    persistState(immediateSave);
    const out = origConsoleLog || console.log;
    out(`🩺 [SelfHealer:${category}] ${entry.detail}`);
}

function getSock() {
    try {
        return typeof sockGetterFn === 'function' ? sockGetterFn() : sockGetterFn;
    } catch {
        return null;
    }
}

async function throttledOwnerAlert(key, title, body, minGapMs = 20 * 60 * 1000) {
    const now = Date.now();
    if (now - (alertLimiter.get(key) || 0) < minGapMs) return;
    setBoundedMap(alertLimiter, key, now);
    const sock = getSock();
    if (sock && sock.user) {
        await sendOwnerAlert(sock, title, body).catch(() => {});
    }
}

function pruneInternalMaps() {
    const now = Date.now();
    for (const [k, list] of badMacHits.entries()) {
        const fresh = list.filter((ts) => now - ts < BAD_MAC_WINDOW_MS);
        if (fresh.length) badMacHits.set(k, fresh);
        else badMacHits.delete(k);
    }
    for (const [k, until] of sessionHealCooldown.entries()) {
        if (now >= until) sessionHealCooldown.delete(k);
    }
    for (const [k, ts] of spamLogLimiter.entries()) {
        if (now - ts > 60 * 60 * 1000) spamLogLimiter.delete(k);
    }
    for (const [k, ts] of alertLimiter.entries()) {
        if (now - ts > 60 * 60 * 1000) alertLimiter.delete(k);
    }
    for (const [k, rec] of failedSigAttempts.entries()) {
        if (now - (rec?.lastSeen || 0) > FAILED_SIG_TTL_MS) failedSigAttempts.delete(k);
    }
    if (snapshotStatCache.size > MAX_INTERNAL_MAP_SIZE) snapshotStatCache.clear();

    const beforeOut = pendingOutbox.length;
    pendingOutbox = pendingOutbox.filter((x) => x && (now - (x.queuedAt || 0) < getOutboxTtlMs()));
    if (pendingOutbox.length !== beforeOut) persistOutbox();
}

function getDirSizeBytes(dirPath, depth = 0, maxDepth = 4) {
    if (depth > maxDepth || !dirPath || !fs.existsSync(dirPath)) return 0;
    let bytes = 0;
    try {
        for (const name of fs.readdirSync(dirPath)) {
            const full = path.join(dirPath, name);
            try {
                const st = fs.lstatSync(full);
                if (st.isSymbolicLink()) continue;
                if (st.isFile()) bytes += st.size;
                else if (st.isDirectory()) bytes += getDirSizeBytes(full, depth + 1, maxDepth);
            } catch {}
        }
    } catch {}
    return bytes;
}

function getDirSizeMb(dirPath) {
    return Number((getDirSizeBytes(dirPath) / (1024 * 1024)).toFixed(2));
}

function getCachedDiskTelemetry(force = false) {
    const now = Date.now();
    if (!force && cachedDiskTelemetry.ts && (now - cachedDiskTelemetry.ts) < DISK_CACHE_TTL_MS) {
        return cachedDiskTelemetry;
    }
    const authDir = detectAuthDir();
    let sessionFiles = 0;
    try { if (authDir) sessionFiles = fs.readdirSync(authDir).length; } catch {}

    const diskMb = Number((
        getDirSizeMb(DATA_DIR) +
        getDirSizeMb(TEMP_DIR) +
        (authDir ? getDirSizeMb(authDir) : 0)
    ).toFixed(1));

    // ITEM 5 — আসল ফাইলসিস্টেম total/free (স্ক্যানার); diskMb আগের মতোই
    // শুধু app-ডিরেক্টরিগুলোর ব্যবহার — দুটো আলাদা ফিল্ডে থাকে।
    let hwDisk = null;
    try { hwDisk = hardwareScanner?.getHardwareSnapshot?.() || null; } catch {}
    cachedDiskTelemetry = {
        ts: now,
        diskMb,
        sessionFiles,
        authDirName: authDir ? path.basename(authDir) : 'Not Found',
        diskTotalMb: hwDisk?.diskTotalMb ?? null,
        diskFreeMb: hwDisk?.diskFreeMb ?? null,
        diskFreePct: hwDisk?.diskFreePct ?? null
    };
    return cachedDiskTelemetry;
}

// ==================================================
// ৩. জিরো-ডুপ্লিকেট আউটবক্স রিট্রাই কিউ (৪২৮ / Connection Closed ফিক্স)
// ==================================================
function enqueueFailedSend(chatId, payload, opts = {}) {
    if (!chatId || !payload) return false;
    if (!payload.text || payload.audio || payload.image || payload.video || payload.document) return false;

    const now = Date.now();
    const sig = `${chatId}:${String(payload.text).slice(0, 60)}`;
    if (isSigBlocked(sig)) return false;
    if (pendingOutbox.some((x) => x.sig === sig && (now - x.queuedAt < 60 * 1000))) return false;

    pendingOutbox.push({
        id: Math.random().toString(36).slice(2, 7).toUpperCase(),
        sig,
        chatId,
        payload: {
            text: payload.text,
            ...(payload.contextInfo ? { contextInfo: payload.contextInfo } : {})
        },
        retries: 0,
        queuedAt: now
    });

    if (pendingOutbox.length > MAX_OUTBOX_ITEMS) {
        pendingOutbox = pendingOutbox.slice(-MAX_OUTBOX_ITEMS);
    }
    persistOutbox();
    logHealAction('OUTBOX', `ডিসকানেক্টে আটকে যাওয়া মেসেজ কিউ হয়েছে (${pendingOutbox.length}টি পেন্ডিং)`);
    return true;
}

function sendOutboxDirectWithTimeout(sock, chatId, payload) {
    let timer = null;
    markOutgoingBotPayload(chatId, payload?.text || '');
    const p = sock.sendMessage(chatId, payload);
    const t = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('outbox_send_timeout')), OUTBOX_SEND_TIMEOUT_MS);
        if (timer.unref) timer.unref();
    });
    return Promise.race([p, t]).finally(() => { if (timer) clearTimeout(timer); });
}

async function flushPendingOutbox() {
    if (isFlushingOutbox || !pendingOutbox.length) return 0;
    const sock = getSock();
    if (!sock || !sock.user || (sock.ws && sock.ws.readyState !== 1)) return 0;

    isFlushingOutbox = true;
    let delivered = 0;
    // ITEM 7a3 — drop visibility: TTL-উত্তীর্ণ ও max-retries ড্রপ আর নীরবে
    // হয় না — সংখ্যা গুনে এক লাইনে লগ করা হয়।
    let droppedExpired = 0;
    let droppedMaxRetries = 0;
    const now = Date.now();

    try {
        const batch = pendingOutbox.splice(0, pendingOutbox.length);
        const requeue = [];

        for (const item of batch) {
            if (!item) continue;
            if ((now - (item.queuedAt || 0) > getOutboxTtlMs())) { droppedExpired += 1; continue; }
            try {
                const sent = await sendOutboxDirectWithTimeout(sock, item.chatId, item.payload);
                trackBotMessage(sent);
                delivered += 1;
                healerState.outboxRecovered += 1;
                clearFailedSig(item.sig);
                // ITEM 4 — ফিক্সড 650ms নয়: প্রতি মেসেজের মাঝে jittered বিরতি
                await new Promise((r) => setTimeout(r, randomInt(500, 1100)));
            } catch {
                item.retries = (item.retries || 0) + 1;
                if (item.retries < 3) requeue.push(item);
                else { droppedMaxRetries += 1; noteFailedSigGeneration(item.sig); }
            }
        }

        if (requeue.length) {
            pendingOutbox = [...requeue, ...pendingOutbox].slice(-MAX_OUTBOX_ITEMS);
        }
        persistOutbox();

        if (droppedExpired > 0 || droppedMaxRetries > 0) {
            logHealAction('OUTBOX', `OUTBOX dropped ${droppedExpired} expired + ${droppedMaxRetries} max-retries`);
        }
        if (delivered > 0) {
            logHealAction('OUTBOX', `রিকানেক্টের পর ${delivered}টি মিসড মেসেজ নিরাপদে ডেলিভারি হয়েছে ✅`);
        }
    } finally {
        isFlushingOutbox = false;
    }
    return delivered;
}

// ==================================================
// ৪. Auth ডিরেক্টরি + রেজিস্টার্ড-অনলি creds.json ভল্ট + Bad MAC সার্জন
// ==================================================
function detectAuthDir() {
    const custom = (process.env.SESSION_DIR || process.env.AUTH_DIR || '').trim();
    const list = custom ? [custom, ...AUTH_DIR_CANDIDATES] : AUTH_DIR_CANDIDATES;
    for (const dirName of list) {
        const full = path.isAbsolute(dirName) ? dirName : path.join(process.cwd(), dirName);
        if (fs.existsSync(path.join(full, 'creds.json'))) return full;
    }
    for (const dirName of list) {
        const full = path.isAbsolute(dirName) ? dirName : path.join(process.cwd(), dirName);
        if (fs.existsSync(full) && fs.statSync(full).isDirectory()) return full;
    }
    return null;
}

// ITEM 4 — Fix 4: session-<id> ম্যাচ-নিয়ম এক জায়গায়। heal আর detect
// দুই জায়গাতেই একই নিয়ম ব্যবহার হয় — নিয়ম বদলালে শুধু এখানে বদলাবে।
// (isStrictlyProtectedAuthFile-এর চেক আলাদা থাকে: creds.* কখনো মেলে না।)
function isSessionFileForId(filename = '', cleanId = '') {
    if (!cleanId || !String(filename).endsWith('.json')) return false;
    return (
        filename.startsWith(`session-${cleanId}.`) ||
        filename.startsWith(`session-${cleanId}_`) ||
        filename.startsWith(`session-${cleanId}@`) ||
        filename.startsWith(`session-${cleanId}-`)
    );
}

// ITEM 4 — Fix 4 (ORANGE): সাব-সেশন-সচেতন auth-dir খোঁজা।
// সাব-সেশনের auth থাকে sessions/<phone>/-এ; টপ-লেভেল sessions/-এর ভেতরে
// সরাসরি creds.json নেই বলে detectAuthDir() সেটা কখনো ফেরত দেয় না —
// ফলে heal এতদিন প্রাইমারি session/ ডিরেক্টরিতে (বা ভুল ডিরেক্টরিতে)
// পড়ত, আর সাব-সেশনের নষ্ট session-<id> ফাইল কখনো ছোঁয়া হতো না।
// এই ফাংশন প্রথমে global.__MAYA_SESSION_OWNERS__ (sessionManager.js
// সেট করে: key = ফোন, 'primary' = প্রাইমারি) থেকে জানা সাব-সেশন
// ফোনগুলোর ডিরেক্টরি দেখে, তারপর sessions/-এর সব সাব-ডিরেক্টরি স্ক্যান
// করে; session-<cleanId>.*.json যেখানে পাওয়া যায় সেই ডিরেক্টরি ফেরত
// দেয়। কোথাও না পেলে detectAuthDir()-এর ফলাফলে ফলব্যাক করে (প্রাইমারি
// id-র ক্ষেত্রে এটাই সঠিক ডিরেক্টরি)।
function detectAuthDirForId(cleanId = '') {
    const id = String(cleanId || '').replace(/\D/g, '');
    if (id.length < 6) return detectAuthDir();
    // sessionManager.js-এর SESSIONS_ROOT-এর মতোই: settings থেকে, নইলে './sessions'।
    const sessionsRoot = path.resolve(process.cwd(), settings?.maya?.multiSession?.sessionsRootDir || './sessions');
    const hasSessionFile = (dir) => {
        try {
            return fs.readdirSync(dir).some((f) => isSessionFileForId(f, id));
        } catch { return false; }
    };
    // ১. জানা সাব-সেশন (owners map না থাকলে এই ধাপ নীরবে স্কিপ হয়)।
    try {
        const owners = global.__MAYA_SESSION_OWNERS__;
        if (owners instanceof Map) {
            for (const [key, entry] of owners) {
                if (key === 'primary') continue;
                for (const phone of [key, entry?.phone]) {
                    const cleanPhone = String(phone || '').replace(/\D/g, '');
                    if (!cleanPhone) continue;
                    const dir = path.join(sessionsRoot, cleanPhone);
                    if (hasSessionFile(dir)) return dir;
                }
            }
        }
    } catch {}
    // ২. sessions/-এর সব সাব-ডিরেক্টরি (map-এ না থাকা / পুরনো সেশনও ধরা পড়ে)।
    try {
        if (fs.existsSync(sessionsRoot)) {
            for (const entry of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                const dir = path.join(sessionsRoot, entry.name);
                if (hasSessionFile(dir)) return dir;
            }
        }
    } catch {}
    return detectAuthDir();
}

function isRegisteredValidCreds(parsed) {
    return Boolean(
        parsed &&
        typeof parsed === 'object' &&
        parsed.registered === true &&
        parsed.me?.id &&
        parsed.noiseKey &&
        parsed.signedIdentityKey
    );
}

function purgeCredsSnapshots(reason = 'loggedOut') {
    for (const f of ['creds.json.bak', 'creds.json.prev.bak']) {
        const full = path.join(SNAPSHOT_DIR, f);
        try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch {}
    }
    lastCredsSig = '';
    try { persistentDataMod?.purgeSessionBackup?.(reason); } catch {}
}

function quarantineCorruptFile(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = `${filePath}.corrupt-${stamp}`;
    try { fs.renameSync(filePath, dest); return dest; } catch { return null; }
}

function protectAndVerifyCreds() {
    const authDir = detectAuthDir();
    if (!authDir) return { ok: false, restored: false };

    const credsFile = path.join(authDir, 'creds.json');
    const credsVault = path.join(SNAPSHOT_DIR, 'creds.json.bak');
    const credsPrevVault = path.join(SNAPSHOT_DIR, 'creds.json.prev.bak');

    if (fs.existsSync(credsFile)) {
        try {
            const st = fs.statSync(credsFile);
            const quickSig = `${st.mtimeMs}:${st.size}`;
            if (quickSig === lastCredsSig && fs.existsSync(credsVault)) {
                return { ok: true, restored: false };
            }

            const raw = fs.readFileSync(credsFile, 'utf8');
            const parsed = JSON.parse(raw);

            if (isRegisteredValidCreds(parsed)) {
                if (fs.existsSync(credsVault)) {
                    try {
                        const oldRaw = fs.readFileSync(credsVault, 'utf8');
                        if (isRegisteredValidCreds(JSON.parse(oldRaw))) {
                            atomicWriteText(credsPrevVault, oldRaw);
                        } else {
                            quarantineCorruptFile(credsVault);
                        }
                    } catch {
                        quarantineCorruptFile(credsVault);
                    }
                }
                atomicWriteText(credsVault, raw);
                lastCredsSig = quickSig;
                return { ok: true, restored: false };
            }
            if (parsed && parsed.noiseKey && parsed.signedIdentityKey) {
                return { ok: false, restored: false };
            }
            throw new Error('Corrupt creds.json');
        } catch {
            // Item 2 — torn-write guard: re-read the live file after a short
            // pause before concluding it is corrupt. The first read may have
            // raced a Baileys write; a live file that parses now must never
            // be overwritten with an older vault copy.
            sleepSyncMs(75);
            try {
                const liveRaw = fs.readFileSync(credsFile, 'utf8');
                const liveParsed = JSON.parse(liveRaw);
                if (isRegisteredValidCreds(liveParsed)) {
                    const st = fs.statSync(credsFile);
                    lastCredsSig = `${st.mtimeMs}:${st.size}`;
                    return { ok: true, restored: false };
                }
                // Parseable creds with keys (pairing in progress): NOT corrupt
                // — never overwrite them with an old vault snapshot.
                if (liveParsed && (liveParsed.noiseKey || liveParsed.signedIdentityKey || liveParsed.me)) {
                    return { ok: false, restored: false };
                }
                // Parseable but gutted (e.g. `{}`): falls through to vault restore.
            } catch {
                // Live file is truly unparseable — fall through to vault restore.
            }
            const liveSt = (() => { try { return fs.statSync(credsFile); } catch { return null; } })();
            for (const candidate of [credsVault, credsPrevVault]) {
                if (!fs.existsSync(candidate)) continue;
                try {
                    const bakRaw = fs.readFileSync(candidate, 'utf8');
                    const parsedBak = JSON.parse(bakRaw);
                    if (isRegisteredValidCreds(parsedBak)) {
                        const vaultSt = fs.statSync(candidate);
                        atomicWriteText(credsFile, bakRaw);
                        const newSt = fs.statSync(credsFile);
                        lastCredsSig = `${newSt.mtimeMs}:${newSt.size}`;
                        healerState.repairedCreds += 1;
                        logHealAction('CREDS-VAULT', `করাপ্ট creds.json ভল্ট (${path.basename(candidate)}) থেকে রিকভার করা হয়েছে! (vault mtime ${new Date(vaultSt.mtimeMs).toISOString()}, live mtime ${liveSt ? new Date(liveSt.mtimeMs).toISOString() : 'missing'}, repaired #${healerState.repairedCreds})`, true);
                        return { ok: true, restored: true };
                    }
                } catch {}
            }
        }
    }
    return { ok: false, restored: false };
}

function isStrictlyProtectedAuthFile(filename = '') {
    return (
        filename === 'creds.json' ||
        filename.startsWith('creds.') ||
        filename.startsWith('creds-') ||
        filename.startsWith('app-state-sync-')
    );
}

function extractBaseSignalId(rawId = '') {
    const firstPart = String(rawId || '').trim().split(/[_@.:-]/)[0];
    return firstPart.replace(/\D/g, '');
}

function healSignalSessionById(targetId, reason = 'Bad MAC') {
    const cleanId = extractBaseSignalId(targetId);
    if (cleanId.length < 6) return { healed: false, removed: 0 };

    const now = Date.now();
    if (now < (sessionHealCooldown.get(cleanId) || 0)) {
        return { healed: false, removed: 0, cooldown: true };
    }

    // ITEM 4 — Fix 4: সাব-সেশন-সচেতন ডিরেক্টরি — session-<id> ফাইলটি
    // sessions/<phone>/-এ থাকলে heal সেখানেই হবে, প্রাইমারিতে নয়।
    const authDir = detectAuthDirForId(cleanId);
    if (!authDir) return { healed: false, removed: 0, error: 'Auth dir not found' };

    let removed = 0;
    try {
        const files = fs.readdirSync(authDir);
        for (const f of files) {
            if (isStrictlyProtectedAuthFile(f) || !isSessionFileForId(f, cleanId)) continue;
            try {
                fs.unlinkSync(path.join(authDir, f));
                removed += 1;
            } catch {}
        }
    } catch {}

    setBoundedMap(sessionHealCooldown, cleanId, now + SESSION_HEAL_COOLDOWN_MS);
    if (removed > 0) {
        healerState.healedBadMacs += 1;
        cachedDiskTelemetry.ts = 0;
        // ITEM 4 — Fix 4: heal-এর পর স্টেল retry counter ফ্লাশ।
        // msgRetryCounterCache index.js (প্রাইমারি) / sessionManager.js
        // (সাব-সেশন)-এর লোকাল NodeCache — selfHealer.js থেকে সরাসরি ধরা
        // যায় না। তাই হুক স্লট: global.__MAYA_FLUSH_RETRY_CACHE_FOR_ID__
        // = (cleanId) => boolean — index.js/sessionManager.js পরে
        // রেজিস্টার করবে। হুক না থাকলেও heal সফল হয়; লগে জানানো হয়।
        // (রেপোর __MAYA_TRACK_BOT_OUTGOING__ গ্লোবাল-হুক প্যাটার্নের মতোই।)
        let retryCacheHookPresent = false;
        let retryCacheFlushed = false;
        try {
            const flushRetryCacheForId = global.__MAYA_FLUSH_RETRY_CACHE_FOR_ID__;
            if (typeof flushRetryCacheForId === 'function') {
                retryCacheHookPresent = true;
                retryCacheFlushed = flushRetryCacheForId(cleanId) !== false;
            }
        } catch {}
        const retryCacheNote = retryCacheHookPresent
            ? (retryCacheFlushed ? 'retry-cache ফ্লাশ হয়েছে' : 'retry-cache ফ্লাশ হুক ব্যর্থ')
            : 'retry-cache ফ্লাশ হুক রেজিস্টার করা নেই';
        logHealAction('SESSION', `${reason} ফিক্স: ID ${cleanId}-এর ${removed}টি নষ্ট সেশন ফাইল রিসেট হয়েছে (লগআউট ছাড়াই) — ${retryCacheNote}`);
        throttledOwnerAlert(
            `badmac:${cleanId}`,
            'অটো সেশন হিলিং 🩺',
            `• কন্টাক্ট আইডি: \`${cleanId}\`\n• সমস্যা: ${reason}\n• অ্যাকশন: ${removed}টি নষ্ট সেশন ফাইল মুছে অটো রিকভার করা হয়েছে।`,
            30 * 60 * 1000
        ).catch(() => {});
        return { healed: true, removed, retryCacheFlushed };
    }
    logHealAction('SESSION', `${reason}: ID ${cleanId}-এর কোনো নষ্ট সেশন ফাইল ${path.basename(authDir)}-এ পাওয়া যায়নি — কিছু মোছা হয়নি`);
    return { healed: false, removed: 0 };
}

function scanAndPruneSessionBloat(mode = 'runtime') {
    const authDir = detectAuthDir();
    if (!authDir) return { totalFiles: 0, pruned: 0 };

    let pruned = 0;

    const lastOptAt = systemOptimizerMod?.optimizer?.lastCleanReport?.at
        ? Date.parse(systemOptimizerMod.optimizer.lastCleanReport.at)
        : 0;
    const recentlyCleaned = mode === 'boot' && lastOptAt && (Date.now() - lastOptAt < 60 * 1000);

    if (!recentlyCleaned && systemOptimizerMod?.deepClean) {
        try {
            const rep = systemOptimizerMod.deepClean(mode);
            pruned += (rep?.sessionRemoved || 0) + (rep?.corruptRemoved || 0);
        } catch {}
    }

    let totalFiles = 0;
    const now = Date.now();
    try {
        const files = fs.readdirSync(authDir);
        totalFiles = files.length;
        for (const f of files) {
            if (isStrictlyProtectedAuthFile(f)) continue;
            if (/\.tmp-/i.test(f)) {
                const full = path.join(authDir, f);
                try {
                    const st = fs.statSync(full);
                    if (now - st.mtimeMs > 5 * 60 * 1000) {
                        fs.unlinkSync(full);
                        pruned += 1;
                        totalFiles = Math.max(0, totalFiles - 1);
                    }
                } catch {}
            }
        }
    } catch {}

    cachedDiskTelemetry.ts = 0;
    return { totalFiles, pruned };
}

// ==================================================
// ৫. বাউন্ডেড কনসোল স্প্যাম শিল্ড ও সিগন্যাল এরর ইন্টারসেপ্টর
// ==================================================
const SESSION_NOISE_RX = /^(?:Closing|Opening|Migrating|Removing old closed)\s+(?:open\s+)?session\b/i;
// ITEM 4 — Fix 10 (GREEN): "Closing open session in favor of incoming
// prekey bundle" — Baileys/libsignal-এর ভেতরের লগ: নতুন prekey bundle
// এলে পুরনো সেশন বন্ধ হয়। আগের রেজেক্সে `open` শব্দটির জন্য জায়গা
// ছিল না বলে লাইনটি চাপা পড়ত না। `(?:open\s+)?` যোগ করায় এই
// ভ্যারিয়েন্টও চাপা পড়ে; কিন্তু সম্পূর্ণ অদৃশ্য করা হয় না — নিচের
// কাউন্টার ৩০ মিনিটে ৫ বারের বেশি হলে একবার সারসংক্ষেপ লগ করে
// (ঘন ঘন prekey-বান্ডেল মানে কন্টাক্টের সেশন বারবার রিসেট হচ্ছে,
// যা তদন্তের যোগ্য)।
const OPEN_SESSION_NOISE_RX = /(?:Closing|Opening|Migrating|Removing old closed)\s+open\s+session\b/i;
const OPEN_SESSION_NOISE_SUMMARY_THRESHOLD = 5;
const OPEN_SESSION_NOISE_WINDOW_MS = 30 * 60 * 1000;
let openSessionNoiseCount = 0;
let openSessionNoiseWindowStart = 0;

// ITEM 4 — Fix 10 (GREEN): "open session" নয়েজের কাউন্টার — শুধু
// ফিক্সড রেজেক্সে নতুন করে ধরা পড়া ভ্যারিয়েন্ট গোনা হয় (আগের
// "Closing session…" ভ্যারিয়েন্ট নয়)। ৩০ মিনিটের উইন্ডোতে ৫ বারের
// বেশি হলে একবার সারসংক্ষেপ লগ করে উইন্ডো রিস্টার্ট করে, যাতে
// লাইনটি কখনো সম্পূর্ণ অদৃশ্য না হয়। true ফেরত দিলে সারসংক্ষেপ
// লগ হয়েছে।
function noteOpenSessionNoise(text = '') {
    if (!OPEN_SESSION_NOISE_RX.test(text)) return false;
    const now = Date.now();
    if (!openSessionNoiseWindowStart || now - openSessionNoiseWindowStart > OPEN_SESSION_NOISE_WINDOW_MS) {
        openSessionNoiseCount = 0;
        openSessionNoiseWindowStart = now;
    }
    openSessionNoiseCount += 1;
    if (openSessionNoiseCount > OPEN_SESSION_NOISE_SUMMARY_THRESHOLD) {
        const count = openSessionNoiseCount;
        openSessionNoiseCount = 0;
        openSessionNoiseWindowStart = now;
        const out = origConsoleLog || console.log;
        out(`⚠️ [SelfHealer] prekey-bundle session resets seen ${count} times in the last 30m — a contact's session may be resetting repeatedly, worth investigating.`);
        return true;
    }
    return false;
}
const OWNER_LID_NOISE_RX = /\[Owner ID\]\s*Verified (?:Super-)?Owner LID saved/i;
const SIGNAL_ERR_RX = /(?:Bad MAC|Failed to decrypt message with any known session|No matching sessions found|No session found to decrypt|Decryption failed|MessageCounterError|Invalid PreKey ID|InvalidMessageException|Over 2000 messages into the future)/i;

// M9 — sender-বাঁধা ID তোলা: (a) session-<id> — সেশন ফাইল
// sender-ভিত্তিক (remote party); (b) `at async <id>` স্ট্যাক ফ্রেম —
// ব্যর্থ decrypt-এর সেশন id; (c) from/sender/remoteJid মার্কারসহ JID;
// (d) টেক্সটে একটাই JID থাকলে সেটিই অস্পষ্ট নয় — সেটাই sender।
// এর বাইরের JID (যেমন গ্রুপ participant তালিকা) unverified — heal নয়।
const BAD_MAC_SENDER_RX = /(?:from|sender|author|remoteJid|remote_jid)\s*[:=]?\s*["']?(\d{6,20})(?::\d+)?@(?:lid|s\.whatsapp\.net)/gi;
function extractBadMacSenderIds(rawText = '') {
    const text = String(rawText || '');
    const senderIds = new Set();
    for (const m of text.matchAll(/session[-_](\d{6,20})/gi)) senderIds.add(m[1]);
    for (const m of text.matchAll(/at\s+async\s+(\d{6,20})(?:[_:]\d+)?(?:\.\d+)?/gi)) senderIds.add(m[1]);
    for (const m of text.matchAll(BAD_MAC_SENDER_RX)) senderIds.add(m[1]);
    const allJids = [...text.matchAll(/(\d{10,20})(?::\d+)?@(?:lid|s\.whatsapp\.net)/gi)].map((m) => m[1]);
    const uniqueJids = Array.from(new Set(allJids));
    if (uniqueJids.length === 1) senderIds.add(uniqueJids[0]);
    const unverifiedIds = uniqueJids.filter((id) => !senderIds.has(id));
    return { senderIds: Array.from(senderIds), unverifiedIds };
}

function handlePotentialBadMacText(rawText = '', firstArgStr = '') {
    const lead = String(firstArgStr || rawText || '').trim();
    if (!lead && !rawText) return false;

    if (SESSION_NOISE_RX.test(lead) || /Closing session:/i.test(rawText)) {
        // ITEM 4 — Fix 10 (GREEN): শুধু "open session" ভ্যারিয়েন্ট
        // গোনা হয় — আগের "Closing session…" ভ্যারিয়েন্ট নয়।
        noteOpenSessionNoise(rawText);
        healerState.suppressedSpamLogs += 1;
        return true;
    }

    if (OWNER_LID_NOISE_RX.test(rawText)) {
        const now = Date.now();
        const last = spamLogLimiter.get('owner_lid_saved') || 0;
        if (now - last < 60 * 60 * 1000) {
            healerState.suppressedSpamLogs += 1;
            return true;
        }
        setBoundedMap(spamLogLimiter, 'owner_lid_saved', now);
        return false;
    }

    if (SIGNAL_ERR_RX.test(rawText)) {
        // M9 — sender যাচাই: লগ টেক্সটে থাকা যেকোনো JID-ই sender নয়
        // (গ্রুপ এররে একাধিক participant, বা ওনার পেস্ট করা লগে অন্য
        // কারো JID থাকতে পারে)। শুধু sender-বাঁধা প্রমাণ থাকা ID-ই
        // heal-এর প্রার্থী; বাকিরা গোনা হয় না, মোছা হয় না।
        // (structured-error-only-তে যাওয়া হয়নি — এই ফেজের জন্য বড়
        // পরিবর্তন; থ্রেশহোল্ড ৩/১২০s + sender-যাচাই + ডিলিট-লগই ফিক্স।)
        const { senderIds, unverifiedIds } = extractBadMacSenderIds(rawText);
        const now = Date.now();

        for (const id of senderIds) {
            const recent = (badMacHits.get(id) || []).filter((ts) => now - ts < BAD_MAC_WINDOW_MS);
            recent.push(now);
            setBoundedMap(badMacHits, id, recent);

            if (recent.length >= BAD_MAC_THRESHOLD) {
                badMacHits.delete(id);
                const res = healSignalSessionById(id, 'Bad MAC / Decrypt Error');
                if (res && res.removed > 0) {
                    logHealAction('SESSION', `Bad-MAC auto-heal: যাচাইকৃত sender ${id}-এর ${res.removed}টি সেশন ফাইল মোছা হয়েছে`);
                }
            }
        }

        const limitKey = `sig:${senderIds[0] || 'generic'}`;
        const lastLog = spamLogLimiter.get(limitKey) || 0;
        if (now - lastLog > 30 * 1000) {
            setBoundedMap(spamLogLimiter, limitKey, now);
            const out = origConsoleLog || console.log;
            const unverifiedNote = unverifiedIds.length
                ? ` — যাচাই হয়নি: ${unverifiedIds.join(',')} (heal হয়নি)`
                : '';
            out(`⚠️ [SelfHealer] Signal decrypt error (${senderIds.join(',') || 'unknown'}) — auto-healing active.${unverifiedNote}`);
        }
        healerState.suppressedSpamLogs += 1;
        return true;
    }

    return false;
}

function installConsoleInterceptor() {
    if (origConsoleError) return;
    origConsoleError = console.error.bind(console);
    origConsoleWarn = console.warn.bind(console);
    origConsoleLog = console.log.bind(console);
    origConsoleInfo = console.info.bind(console);

    const stringifyArgsCapped = (args) => {
        let out = '';
        for (const a of args) {
            if (out.length >= 500) break;
            if (a instanceof Error) out += `${a.message} ${(a.stack || '').slice(0, 260)} `;
            else if (typeof a === 'string') out += `${a.slice(0, 320)} `;
            else {
                try { out += `${String(a).slice(0, 120)} `; } catch {}
            }
        }
        return out.slice(0, 500);
    };

    const shouldSuppress = (args) => {
        const first = typeof args[0] === 'string' ? args[0].slice(0, 240) : '';
        return handlePotentialBadMacText(stringifyArgsCapped(args), first);
    };

    console.error = (...args) => { if (!shouldSuppress(args)) origConsoleError(...args); };
    console.warn = (...args) => { if (!shouldSuppress(args)) origConsoleWarn(...args); };
    console.info = (...args) => { if (!shouldSuppress(args)) origConsoleInfo(...args); };
    console.log = (...args) => {
        const first = typeof args[0] === 'string' ? args[0].slice(0, 240) : '';
        if (first && (SESSION_NOISE_RX.test(first) || OWNER_LID_NOISE_RX.test(first) || SIGNAL_ERR_RX.test(first) || /Session error:/i.test(first))) {
            if (shouldSuppress(args)) return;
        }
        origConsoleLog(...args);
    };
}

// ==================================================
// ৬. ডায়নামিক অ্যান্টি-থ্র্যাশ RAM গভর্নর, ডিস্ক কোটা ও ইভেন্ট-লুপ মনিটর
// ==================================================
function startEventLoopMonitor() {
    if (loopMonitor) return;
    try {
        loopMonitor = monitorEventLoopDelay({ resolution: 25 });
        loopMonitor.enable();
    } catch {
        loopMonitor = null;
    }
}

function getEventLoopLagMs() {
    if (!loopMonitor) return 0;
    try {
        const p95 = loopMonitor.percentile(95) / 1e6;
        return Number.isFinite(p95) ? Number(p95.toFixed(1)) : 0;
    } catch {
        return 0;
    }
}

function recordRssSample(rssMb) {
    rssSamples.push({ ts: Date.now(), rssMb });
    if (rssSamples.length > 12) rssSamples.shift();
}

function getMemoryTrendText() {
    if (rssSamples.length < 4) return 'স্থিতিশীল';
    const delta = rssSamples[rssSamples.length - 1].rssMb - rssSamples[0].rssMb;
    if (delta >= 25) return `⚠️ বাড়ছে (+${delta} MB)`;
    if (delta <= -12) return `📉 কমছে (${delta} MB)`;
    return '🟢 স্থিতিশীল';
}

function trimVoiceCacheIfNeeded(keepMax = 20) {
    let removed = 0;
    try {
        if (!fs.existsSync(VOICE_CACHE_DIR)) return 0;
        const files = fs.readdirSync(VOICE_CACHE_DIR)
            .filter((f) => f.endsWith('.ogg'))
            .map((f) => ({ full: path.join(VOICE_CACHE_DIR, f), mtime: fs.statSync(path.join(VOICE_CACHE_DIR, f)).mtimeMs }));
        if (files.length <= keepMax) return 0;
        files.sort((a, b) => a.mtime - b.mtime);
        for (const item of files.slice(0, files.length - keepMax)) {
            try { fs.unlinkSync(item.full); removed += 1; } catch {}
        }
    } catch {}
    return removed;
}

function flushAllV3Caches(reason = 'memory') {
    try { flushAllPendingSaves(); } catch {}
    try { memoryEngineMod?.flushMemory?.(); } catch {}
    try { voiceEngineMod?.clearVoiceMemoryCache?.(); } catch {}
    try {
        if (typeof systemOptimizerMod?.emergencyMemoryFlush === 'function') {
            systemOptimizerMod.emergencyMemoryFlush(reason);
        } else {
            systemOptimizerMod?.flushRegisteredHooks?.(reason);
        }
    } catch {}
    pruneInternalMaps();
}

function enforceDiskQuota() {
    const disk = getCachedDiskTelemetry(true);
    const low = getDiskLowState(disk);
    if (!low.low) return { totalMb: disk.diskMb, cleaned: false, diskTotalMb: disk.diskTotalMb ?? null, diskFreeMb: low.freeMb, diskFreePct: low.freePct };

    const res = safeRunCleanup(0);
    const voiceTrimmed = trimVoiceCacheIfNeeded(12);
    const sess = scanAndPruneSessionBloat('memory');
    healerState.diskCleanups += 1;
    cachedDiskTelemetry.ts = 0;
    logHealAction('DISK', `ডিস্ক ফ্রি ${low.freeMb}MB (${low.freePct}%) -> টেম্প:${res.removedCount}, ভয়েস:${voiceTrimmed}, সেশন:${sess.pruned} ক্লিন হয়েছে।`);
    return { totalMb: disk.diskMb, cleaned: true, voiceTrimmed, tempRemoved: res.removedCount, sessionPruned: sess.pruned, diskTotalMb: disk.diskTotalMb ?? null, diskFreeMb: low.freeMb, diskFreePct: low.freePct };
}

async function runMemoryGovernor(forceCleanup = false) {
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / 1024 / 1024);
    const heapMb = Math.round(mem.heapUsed / 1024 / 1024);
    if (rssMb > healerState.peakRssMb) healerState.peakRssMb = rssMb;
    recordRssSample(rssMb);

    const { warnMb, critMb, fatalMb } = getRamThresholds();
    const lagMs = getEventLoopLagMs();
    if (loopMonitor && lagMs > 1200) loopMonitor.reset();
    const now = Date.now();

    // ১. FATAL OOM গার্ড (সেভড ডেটাসহ ক্লিন রিস্টার্ট)
    if (!forceCleanup && rssMb >= fatalMb) {
        flushAllV3Caches('fatal_guard');
        safeRunCleanup(0);
        trimVoiceCacheIfNeeded(8);
        scanAndPruneSessionBloat('memory');
        if (typeof global.gc === 'function') { try { global.gc(); } catch {} }

        const recheckMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
        const inRestartCooldown = now - (healerState.lastOomRestartAt || 0) < OOM_RESTART_COOLDOWN_MS;

        if (recheckMb >= fatalMb && !inRestartCooldown) {
            healerState.lastOomRestartAt = now;
            logHealAction('OOM-GUARD', `RAM ${recheckMb}MB (>=${fatalMb}MB) — ডেটা সেভ করে ভারী ক্যাশ পরিষ্কার করা হয়েছে, বট অনলাইন থাকছে (রিস্টার্ট নয়)।`, true);
            try { persistentDataMod?.backup?.({ force: true }); } catch {}
            await throttledOwnerAlert(
                'ram_fatal',
                'ইমার্জেন্সি RAM প্রটেকশন 🚨',
                `• RAM: *${recheckMb} MB* (লিমিট: ${fatalMb} MB)\n• ভারী ক্যাশ পরিষ্কার করা হয়েছে — বট অনলাইন আছে, অটো-রিস্টার্ট হচ্ছে না।`,
                5 * 60 * 1000
            );
            // HOTFIX: never process.exit — panels like Altare do not
            // auto-restart, so an exit here would leave the bot dead. Keep
            // running on the cleaned state (a kernel OOM-kill remains a
            // platform risk if RAM keeps growing past the limit).
            return { level: 'FATAL', rssMb: recheckMb, heapMb, freedKb: 0 };
        }
        return { level: 'CRITICAL_CLEANED', rssMb: recheckMb, heapMb, freedKb: 0 };
    }

    // ২. CRITICAL ডিপ ক্লিন (অ্যান্টি-থ্র্যাশ ৯০ সেকেন্ড কুলডাউনসহ)
    if (forceCleanup || rssMb >= critMb) {
        if (!forceCleanup && (now - lastCritCleanAt) < CRIT_CLEAN_COOLDOWN_MS) {
            return { level: 'CRITICAL_COOLDOWN', rssMb, heapMb, lagMs };
        }
        lastCritCleanAt = now;

        flushAllV3Caches('memory');
        const res = safeRunCleanup(0);
        const voiceTrimmed = trimVoiceCacheIfNeeded(15);
        const sess = scanAndPruneSessionBloat(forceCleanup ? 'manual' : 'memory');
        if (typeof global.gc === 'function') { try { global.gc(); } catch {} }

        healerState.ramCleanups += 1;
        const afterMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
        logHealAction('RAM', `ডিপ ক্লিন: ${rssMb}MB -> ${afterMb}MB (টেম্প: ${res.removedCount}, ভয়েস: ${voiceTrimmed}, সেশন: ${sess.pruned})`);

        if (!forceCleanup && afterMb >= critMb) {
            throttledOwnerAlert(
                'ram_crit',
                'হাই RAM সতর্কতা ⚠️',
                `• বর্তমান RAM: *${afterMb} MB* | Heap: *${heapMb} MB*\n• ইভেন্ট লুপ ল্যাগ: \`${lagMs}ms\`\n• অটো ডিপ ক্লিন চালানো হয়েছে।`,
                30 * 60 * 1000
            ).catch(() => {});
        }
        return { level: 'CRITICAL_CLEANED', rssMb: afterMb, heapMb, freedKb: res.freedKb, voiceTrimmed, sessionPruned: sess.pruned };
    }

    // ৩. WARN লাইট ক্লিন (অ্যান্টি-থ্র্যাশ ৫ মিনিট কুলডাউন — জিরো লুপ স্প্যাম)
    if (rssMb >= warnMb) {
        if ((now - lastWarnCleanAt) < WARN_CLEAN_COOLDOWN_MS) {
            return { level: 'WARN_COOLDOWN', rssMb, heapMb, lagMs };
        }
        lastWarnCleanAt = now;

        const res = safeRunCleanup(5);
        const voiceTrimmed = trimVoiceCacheIfNeeded(25);
        if (typeof global.gc === 'function') { try { global.gc(); } catch {} }
        if (res.removedCount > 0 || voiceTrimmed > 0) {
            healerState.ramCleanups += 1;
            logHealAction('RAM', `লাইট ক্লিন (${rssMb}MB): ${res.removedCount} টেম্প, ${voiceTrimmed} পুরোনো ভয়েস ক্যাশ মুক্ত।`);
        }
        return { level: 'WARN_CLEANED', rssMb, heapMb, freedKb: res.freedKb, voiceTrimmed };
    }

    return { level: 'HEALTHY', rssMb, heapMb, lagMs };
}

// ==================================================
// ৭. স্ট্যাট-ক্যাশড অ্যাটমিক JSON ইন্টিগ্রিটি গার্ডিয়ান
// ==================================================
function verifyAndSnapshotDataFiles() {
    let checked = 0;
    let repaired = 0;
    let cleanedOrphans = 0;
    const now = Date.now();

    protectAndVerifyCreds();

    try {
        for (const name of fs.readdirSync(DATA_DIR)) {
            const full = path.join(DATA_DIR, name);
            let st;
            try { st = fs.lstatSync(full); } catch { continue; }
            if (!st.isFile() || st.isSymbolicLink()) continue;

            if (/\.tmp(?:[.-]|$)/i.test(name)) {
                if (now - st.mtimeMs > 5 * 60 * 1000) {
                    try { fs.unlinkSync(full); cleanedOrphans += 1; } catch {}
                }
                continue;
            }

            if (!name.endsWith('.json')) continue;
            checked += 1;
            const snapPath = path.join(SNAPSHOT_DIR, `${name}.bak`);
            const statPrefix = `${st.mtimeMs}:${st.size}:`;
            const cachedEntry = snapshotStatCache.get(name) || '';

            if (cachedEntry.startsWith(statPrefix) && fs.existsSync(snapPath)) {
                continue;
            }

            if (st.size > MAX_SNAPSHOT_JSON_BYTES) continue;

            try {
                const raw = fs.readFileSync(full, 'utf8');
                JSON.parse(raw);
                if (st.size > 0) {
                    const hash = md5(raw);
                    const prevHash = cachedEntry.split(':')[2] || '';
                    if (prevHash !== hash || !fs.existsSync(snapPath)) {
                        atomicWriteText(snapPath, raw);
                    }
                    setBoundedMap(snapshotStatCache, name, `${statPrefix}${hash}`);
                }
            } catch {
                if (fs.existsSync(snapPath)) {
                    try {
                        const bakRaw = fs.readFileSync(snapPath, 'utf8');
                        JSON.parse(bakRaw);
                        atomicWriteText(full, bakRaw);
                        const newSt = fs.statSync(full);
                        setBoundedMap(snapshotStatCache, name, `${newSt.mtimeMs}:${newSt.size}:${md5(bakRaw)}`);
                        repaired += 1;
                        healerState.repairedJsonFiles += 1;
                        logHealAction('INTEGRITY', `করাপ্ট "${name}" স্ন্যাপশট থেকে অ্যাটমিকভাবে রিকভার হয়েছে!`, true);
                        throttledOwnerAlert(
                            `json:${name}`,
                            'ডেটা অটো-রিকভারি 🛡️',
                            `• করাপ্ট ফাইল: \`${name}\`\n• অ্যাকশন: স্ন্যাপশট ব্যাকআপ থেকে ১০০% সুরক্ষিতভাবে পুনরুদ্ধার করা হয়েছে।`,
                            15 * 60 * 1000
                        ).catch(() => {});
                    } catch {}
                }
            }
        }
    } catch {}

    return { checked, repaired, cleanedOrphans };
}

// ==================================================
// ৮. লো-RAM কম্প্রেসড (Gzip L6) ব্যাকআপ ও ক্যাশ-সিঙ্কড সুপার-ওনার রিস্টোর
// ==================================================
function createCompressedBackupBundle() {
    let bundle = {
        meta: {
            bot: BOT_NAME,
            version: settings?.version || BOT_VERSION || '3.0.0-ULTRA',
            owner: OWNER_NAME,
            createdAt: new Date().toISOString(),
            dhakaTime: getDhakaTimeInfo().formatted
        },
        files: {}
    };

    const skipFiles = new Set(['maya_live_models_cache.json', 'maya_healer_state.json', 'maya_outbox_queue.json', 'buttonTokenSecret.json']); // D7-2: HMAC secret never in the old vault bundle either
    let fileCount = 0;
    let totalRawBytes = 0;
    const MAX_BUNDLE_RAW_BYTES = 3 * 1024 * 1024;

    for (const name of fs.readdirSync(DATA_DIR)) {
        if (!name.endsWith('.json') || skipFiles.has(name)) continue;
        const full = path.join(DATA_DIR, name);
        try {
            const st = fs.lstatSync(full);
            if (!st.isFile() || st.size === 0 || st.size > MAX_SNAPSHOT_JSON_BYTES) continue;
            if (totalRawBytes + st.size > MAX_BUNDLE_RAW_BYTES) continue;
            bundle.files[name] = JSON.parse(fs.readFileSync(full, 'utf8'));
            totalRawBytes += st.size;
            fileCount += 1;
        } catch {}
    }

    const gzBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'), { level: 6 });
    bundle = null; // দ্রুত মেমোরি মুক্তি

    const nowDhaka = new Date(Date.now() + 6 * 60 * 60 * 1000);
    const stamp = nowDhaka.toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const fileName = `maya_backup_${stamp}.json.gz`;
    const filePath = path.join(BACKUP_DIR, fileName);

    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
        fs.writeFileSync(tmpPath, gzBuffer);
        fs.renameSync(tmpPath, filePath);
    } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        throw err;
    }

    try {
        const archives = fs.readdirSync(BACKUP_DIR)
            .filter((f) => f.endsWith('.json.gz'))
            .map((f) => ({ full: path.join(BACKUP_DIR, f), mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);
        for (const old of archives.slice(MAX_LOCAL_BACKUPS)) {
            try { fs.unlinkSync(old.full); } catch {}
        }
    } catch {}

    cachedDiskTelemetry.ts = 0;
    return {
        fileName,
        filePath,
        buffer: gzBuffer,
        fileCount,
        sizeKb: Number((gzBuffer.length / 1024).toFixed(1))
    };
}

function restoreLatestBackup({ force = false } = {}) {
    try {
        const archives = fs.readdirSync(BACKUP_DIR)
            .filter((f) => f.endsWith('.json.gz'))
            .map((f) => ({ name: f, full: path.join(BACKUP_DIR, f), mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);

        if (!archives.length) return { ok: false, error: 'কোনো লোকাল ব্যাকআপ ফাইল পাওয়া যায়নি।' };

        const latest = archives[0];
        const rawJson = zlib.gunzipSync(fs.readFileSync(latest.full)).toString('utf8');
        const bundle = JSON.parse(rawJson);
        const filesObj = bundle?.files;
        if (!filesObj || typeof filesObj !== 'object') {
            return { ok: false, error: 'ব্যাকআপ ফাইলের ফরম্যাট সঠিক নয়।' };
        }

        // Item 2 — per-file mtime guard: never roll back a live file that is
        // NEWER than the backup bundle. A full overwrite needs force
        // (`.heal restore force`). No createdAt in the bundle -> guard cannot
        // apply, restore as before (logged by the caller-visible result).
        const bundleMs = Date.parse(bundle?.meta?.createdAt || '') || 0;

        let restoredCount = 0;
        let skippedCount = 0;
        const skipped = [];
        for (const [fileName, data] of Object.entries(filesObj)) {
            if (!/^[a-zA-Z0-9._-]+\.json$/.test(fileName)) continue;
            if (!force && bundleMs > 0) {
                try {
                    const liveSt = fs.statSync(path.join(DATA_DIR, fileName));
                    if (liveSt.mtimeMs > bundleMs) {
                        skippedCount += 1;
                        skipped.push(fileName);
                        continue;
                    }
                } catch {}
            }
            atomicWriteText(path.join(DATA_DIR, fileName), JSON.stringify(data, null, 2));
            restoredCount += 1;
        }

        // রিস্টোরের পর সব ইন-মেমোরি ক্যাশ তাৎক্ষণিক রিফ্রেশ
        snapshotStatCache.clear();
        try { userGroupLib?.invalidateUserGroupCache?.(); } catch {}
        try { isOwnerOrSudo?.invalidateOwnerIdentityCache?.(); } catch {}
        flushAllV3Caches('restore');

        logHealAction('RESTORE', `${latest.name} থেকে ${restoredCount}টি ডেটা ফাইল রিস্টোর করা হয়েছে।${skippedCount ? ` ${skippedCount}টি নতুন লাইভ ফাইল স্কিপ করা হয়েছে (${skipped.join(', ')})।` : ''}`, true);
        return { ok: true, fileName: latest.name, restoredCount, skippedCount, skipped, createdAt: bundle?.meta?.dhakaTime || '' };
    } catch (err) {
        return { ok: false, error: `রিস্টোর এরর: ${err?.message || err}` };
    }
}

async function uploadBackupToTelegram(backupObj) {
    const token = (process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = (process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) return false;

    try {
        const ver = settings?.version || BOT_VERSION || '3.0.0-ULTRA';
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', `🛡️ ${BOT_NAME} v${ver} Auto-Backup\n📁 ফাইল: ${backupObj.fileCount}টি (${backupObj.sizeKb} KB)\n🕒 ${getDhakaTimeInfo().formatted}`);
        form.append('document', new Blob([backupObj.buffer], { type: 'application/gzip' }), backupObj.fileName);

        const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(15000)
        });
        return res.ok;
    } catch {
        return false;
    }
}

async function uploadBackupToRemoteWebhook(backupObj) {
    const url = safeGetRemoteUrl();
    if (!url || !/^https?:\/\//i.test(url)) return false;
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                fileName: backupObj.fileName,
                fileCount: backupObj.fileCount,
                sizeKb: backupObj.sizeKb,
                createdAt: Date.now(),
                gzipBase64: backupObj.buffer.toString('base64')
            }),
            signal: AbortSignal.timeout(15000)
        });
        return res.ok;
    } catch {
        return false;
    }
}

async function runFullBackup({ sendToWhatsApp = false, targetChatId = '' } = {}) {
    flushAllPendingSaves();
    try { memoryEngineMod?.flushMemory?.(); } catch {}
    try { persistentDataMod?.backup?.({ force: true }); } catch {}

    const backup = createCompressedBackupBundle();
    const targets = ['Local'];

    const [tgOk, cloudOk] = await Promise.all([
        uploadBackupToTelegram(backup),
        uploadBackupToRemoteWebhook(backup)
    ]);
    if (tgOk) targets.push('Telegram');
    if (cloudOk) targets.push('Cloud');

    if (sendToWhatsApp) {
        const sock = getSock();
        const dest = targetChatId || (sock ? getOwnerJid(sock) : '');
        if (sock && dest) {
            try {
                const ver = settings?.version || BOT_VERSION || '3.0.0-ULTRA';
                const syncList = [...targets, 'WhatsApp'];
                await safeSend(sock, dest, {
                    document: backup.buffer,
                    mimetype: 'application/gzip',
                    fileName: backup.fileName,
                    caption: `🛡️ *${BOT_NAME} v${ver} • সুরক্ষিত ব্যাকআপ*\n──────────────\n• ডেটা ফাইল: *${backup.fileCount}টি* (\`${backup.sizeKb} KB\`)\n• সিঙ্ক: ${syncList.join(' + ')}\n• সময়: \`${getDhakaTimeInfo().formatted}\``
                });
                targets.push('WhatsApp');
            } catch {}
        }
    }

    const dhakaDay = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
    healerState.backupsDone += 1;
    healerState.lastBackupDate = dhakaDay;
    healerState.lastBackupAt = Date.now();
    logHealAction('BACKUP', `${backup.fileName} (${backup.sizeKb} KB, ${backup.fileCount} files) -> ${targets.join(', ')}`, true);

    return { ...backup, targets };
}

// ==================================================
// ৯. জম্বি সকেট ওয়াচডগ, ক্র্যাশ শিল্ড ও ডক্টর ডায়াগনস্টিক
// ==================================================
function recordSocketActivity() {
    healerState.lastActivityAt = Date.now();
    if (pendingOutbox.length > 0 && !isFlushingOutbox) {
        flushPendingOutbox().catch(() => {});
    }
}

function recordSocketDisconnect(reason = '') {
    const now = Date.now();
    healerState.disconnectTimestamps = healerState.disconnectTimestamps.filter((ts) => now - ts < 5 * 60 * 1000);
    healerState.disconnectTimestamps.push(now);

    if (String(reason) === '401' || String(reason).toLowerCase().includes('loggedout')) {
        purgeCredsSnapshots('401_disconnect');
    }

    if (healerState.disconnectTimestamps.length >= 6) {
        logHealAction('SOCKET', `ডিসকানেক্ট স্টর্ম শনাক্ত (${healerState.disconnectTimestamps.length} বার / ৫ মি): ${String(reason).slice(0, 60)}`);
    }
}

function checkSocketHeartbeat() {
    const sock = getSock();
    if (!sock) return;

    const wsState = sock?.ws?.readyState;
    const idleMin = Math.floor((Date.now() - healerState.lastActivityAt) / 60000);

    if (wsState === 1 && pendingOutbox.length > 0) {
        flushPendingOutbox().catch(() => {});
    }

    // U1-7 (W8) — heartbeat-tick reporter-flush: disk-queue-তে আটকে থাকা
    // রিপোর্ট-কার্ড পাঠানো (reconnect-flush-এর পাশাপাশি তৃতীয় পথ)।
    // Fire-and-forget: flushQueue() নিজেই guarded — enabled=false হলে
    // no-op, _sending চললে {busy:true} ফেরত দেয় (দুটোতেই চুপচাপ skip);
    // কখনো throw নয়, tick কখনো ব্লক হয় না। শুধু OPEN সকেটে।
    if (wsState === 1) {
        try {
            const _f = mayaErrorReporterMod?.flushQueue?.();
            if (_f && typeof _f.catch === 'function') _f.catch(() => {});
        } catch {}
    }

    if (wsState === 3 && idleMin >= 3) {
        logHealAction('HEARTBEAT', `জম্বি সকেট শনাক্ত (wsState=CLOSED, ${idleMin}m idle)`);
        if (typeof reconnectCallbackFn === 'function') {
            try { reconnectCallbackFn(); } catch {}
        }
    }
}

// Stage 1 S5 — active heartbeat: checkSocketHeartbeat() শুধু wsState===CLOSED
// ধরে — কিন্তু সকেট OPEN (1) থেকেও WhatsApp সার্ভার অনেকক্ষণ কোনো প্রকৃত
// WA-লেভেল অনুরোধ না গেলে সাইলেন্টলি স্ট্রিম মেরে দিতে পারে। তাই নিয়মিত
// sendPresenceUpdate('available') দিয়ে হালকা প্রকৃত WA-রিকোয়েস্ট পাঠিয়ে
// ack নিশ্চিত করা হয়; পরপর ২ বার ব্যর্থ হলে প্রি-এম্পটিভলি রিকানেক্ট।
async function sendActiveHeartbeatPing() {
    const sock = getSock();
    if (!sock) return;
    const wsState = sock?.ws?.readyState;
    if (wsState !== 1) return; // শুধু OPEN সকেটে প্রোব — CLOSED/CONNECTING আলাদাভাবে checkSocketHeartbeat হ্যান্ডল করে

    if (typeof sock.sendPresenceUpdate !== 'function') return; // Baileys ভার্সন এই মেথড না দিলে চুপচাপ স্কিপ

    const pingPromise = Promise.resolve().then(() => sock.sendPresenceUpdate('available'));
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error('ping_timeout')), 8000); });

    try {
        await Promise.race([pingPromise, timeoutPromise]);
        consecutivePingFailures = 0;
        recordSocketActivity();
    } catch (err) {
        consecutivePingFailures += 1;
        logHealAction('HEARTBEAT', `Active ping ব্যর্থ (#${consecutivePingFailures}): ${(err?.message || 'unknown').slice(0, 60)}`);
        if (consecutivePingFailures >= 2) {
            consecutivePingFailures = 0;
            logHealAction('HEARTBEAT', 'পরপর ২ বার active ping ব্যর্থ — প্রি-এম্পটিভ রিকানেক্ট');
            if (typeof reconnectCallbackFn === 'function') {
                try { reconnectCallbackFn(); } catch {}
            }
        }
    } finally {
        clearTimeout(timeoutId);
    }
}

// ITEM 7a4 — হালকা periodic flush: socket up থাকলেও activity না থাকলে
// flush আটকে না থাকে। শুধু পেন্ডিং থাকলে ও সকেট open হলে চলে।
// flushPendingOutbox-এর isFlushingOutbox single-flight গার্ডের কারণে
// recordSocketActivity / checkSocketHeartbeat-এর flush-এর সাথে লড়ে না।
const OUTBOX_FLUSH_INTERVAL_MS = 5 * 60 * 1000;
function runPeriodicOutboxFlush() {
    if (!pendingOutbox.length || isFlushingOutbox) return;
    const sock = getSock();
    if (!sock || !sock.user || (sock.ws && sock.ws.readyState !== 1)) return;
    flushPendingOutbox().catch(() => {});
}

const TRANSIENT_ERROR_RX = /(Bad MAC|No matching sessions|No session found|Decryption failed|MessageCounterError|Invalid PreKey|InvalidMessageException|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|Stream Errored|Connection Closed|Connection Terminated|rate-overlimit|Timed Out|Aborted|conflict|readline was closed)/i;

function installGlobalCrashShield() {
    if (process.__mayaCrashShieldInstalled) return;
    process.__mayaCrashShieldInstalled = true;

    process.on('unhandledRejection', (reason) => {
        const msg = reason instanceof Error ? `${reason.message}\n${reason.stack || ''}` : String(reason || '');
        if (handlePotentialBadMacText(msg)) return;

        healerState.shieldedCrashes += 1;
        const firstLine = msg.split('\n')[0].slice(0, 90);
        logHealAction('SHIELD', `${TRANSIENT_ERROR_RX.test(msg) ? 'ট্রানজিয়েন্ট' : 'Unhandled'} Rejection আটকানো হয়েছে: ${firstLine}`);
    });

    process.on('uncaughtException', (err) => {
        const msg = err instanceof Error ? `${err.message}\n${err.stack || ''}` : String(err || '');
        if (handlePotentialBadMacText(msg)) return;

        if (TRANSIENT_ERROR_RX.test(msg)) {
            healerState.shieldedCrashes += 1;
            logHealAction('SHIELD', `ট্রানজিয়েন্ট ক্র্যাশ আটকানো হয়েছে: ${msg.split('\n')[0].slice(0, 90)}`);
            return;
        }

        // HOTFIX: never process.exit — log (with stack frames), flush
        // (throttled to one flush per 10s so a flood cannot hot-loop the
        // disk), and KEEP RUNNING. Panels like Altare do not auto-restart,
        // so an exit here would leave the bot dead.
        healerState.shieldedCrashes += 1;
        const stackBits = msg.split('\n').slice(1, 3).join(' | ').slice(0, 200);
        logHealAction('FATAL', `গুরুতর এরর: ${msg.split('\n')[0].slice(0, 100)} — ডেটা ফ্লাশ করে অনলাইন থাকা হচ্ছে${stackBits ? ` | ${stackBits}` : ''}`, true);
        const nowMs = Date.now();
        if (nowMs - lastFatalFlushAt > 10000) {
            lastFatalFlushAt = nowMs;
            flushAllV3Caches('fatal');
            persistOutbox();
            try { persistentDataMod?.backup?.({ force: true }); } catch {}
        }
    });
}

function formatUptime(ms) {
    const sec = Math.floor(ms / 1000);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

function computeHealthScore({ rssMb, lagMs, diskMb, disk, sockConnected, sessionFiles }) {
    const { warnMb, critMb } = getRamThresholds();
    let score = 100;
    if (rssMb >= critMb) score -= 35;
    else if (rssMb >= warnMb) score -= 15;
    if (lagMs > 250) score -= 20;
    else if (lagMs > 100) score -= 8;
    // ITEM 5 — আসল ডিস্ক free কম হলে −10 (আগের app-ব্যবহার > 85MB নিয়ম বাদ)।
    if (getDiskLowState(disk || { diskFreeMb: null, diskFreePct: null }).low) score -= 10;
    if (sessionFiles > 800) score -= 15;
    else if (sessionFiles > SESSION_BLOAT_WARN) score -= 5;
    if (!sockConnected) score -= 25;
    if (healerState.disconnectTimestamps.length >= 4) score -= 10;
    return Math.max(0, Math.min(100, score));
}

function getHealerStatus(forceDiskScan = false) {
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / 1024 / 1024);
    const heapMb = Math.round(mem.heapUsed / 1024 / 1024);
    const heapLimitMb = Math.round(v8.getHeapStatistics().heap_size_limit / 1024 / 1024);
    const lagMs = getEventLoopLagMs();
    const disk = getCachedDiskTelemetry(forceDiskScan);

    const sock = getSock();
    const sockConnected = Boolean(sock && sock.user);
    const healthScore = computeHealthScore({
        rssMb, lagMs, diskMb: disk.diskMb, disk, sockConnected, sessionFiles: disk.sessionFiles
    });

    return {
        healthScore,
        uptime: formatUptime(Date.now() - healerState.startedAt),
        rssMb,
        heapMb,
        heapLimitMb,
        peakRssMb: Math.max(healerState.peakRssMb, rssMb),
        ramTrend: getMemoryTrendText(),
        lagMs,
        diskMb: disk.diskMb,
        diskTotalMb: disk.diskTotalMb ?? null,
        diskFreeMb: disk.diskFreeMb ?? null,
        diskFreePct: disk.diskFreePct ?? null,
        diskLow: getDiskLowState(disk).low,
        sessionFiles: disk.sessionFiles,
        authDirName: disk.authDirName,
        credsVaultReady: fs.existsSync(path.join(SNAPSHOT_DIR, 'creds.json.bak')),
        pendingOutboxCount: pendingOutbox.length,
        outboxRecovered: healerState.outboxRecovered,
        suppressedSpamLogs: healerState.suppressedSpamLogs,
        healedBadMacs: healerState.healedBadMacs,
        shieldedCrashes: healerState.shieldedCrashes,
        repairedJsonFiles: healerState.repairedJsonFiles,
        repairedCreds: healerState.repairedCreds,
        ramCleanups: healerState.ramCleanups,
        diskCleanups: healerState.diskCleanups,
        backupsDone: healerState.backupsDone,
        lastBackupDate: healerState.lastBackupDate || 'এখনো হয়নি',
        telegramReady: Boolean((process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim() && (process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim()),
        recentActions: healerState.recentActions.slice(-8).reverse()
    };
}

function buildHealerReportText() {
    const s = getHealerStatus(false);
    const ver = settings?.version || BOT_VERSION || '3.0.0-ULTRA';
    const scoreIcon = s.healthScore >= 85 ? '🟢' : s.healthScore >= 60 ? '🟡' : '🔴';

    // U1-7 (W9) — additive reporter-সেকশন: শুধু safe aggregate (counts);
    // ledger-পাথ, per-signature state, droppedCounts বা raw error-text
    // কখনো নয় (R2)। reporter না থাকলে / stats ব্যর্থ হলে সেকশন বাদ যায়
    // — পুরোনো রিপোর্ট-আকৃতি অপরিবর্তিত থাকে।
    let reporterSection = '';
    try {
        const rs = mayaErrorReporterMod?.getReporterStats?.();
        if (rs) {
            const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
            reporterSection = `\n\n🚨 *এরর রিপোর্টার*\n──────────────\n• *পাঠানো:* ${n(rs.sent)} | *কিউতে:* ${n(rs.queueLength)} | *ডিডাপ:* ${n(rs.deduped)}\n• *বাদ:* ${n(rs.dropped)} | *সামারি:* ${n(rs.summaries)} | *লেজার:* ${n(rs.ledgerEntries)}টি | *মোট কিউ:* ${n(rs.queued)}`;
        }
    } catch {}

    return (
`> 🩺 *${BOT_NAME} v${ver} • SRE সেলফ-হিলার v3.5*
> হেলথ স্কোর: ${scoreIcon} *${s.healthScore}/100* | আপটাইম: \`${s.uptime}\`

📊 *লাইভ রিসোর্স*
──────────────
• *RAM:* \`${s.rssMb} MB\` (পিক \`${s.peakRssMb} MB\`) — ${s.ramTrend}
• *Heap / ল্যাগ:* \`${s.heapMb} MB\` | \`${s.lagMs}ms\`
• *ডিস্ক:* \`ফ্রি ${s.diskFreeMb ?? '?'}MB / ${s.diskTotalMb ?? '?'}MB\` (অ্যাপ: ${s.diskMb}MB) | *সেশন:* ${s.sessionFiles} ফাইল
• *Creds ভল্ট:* ${s.credsVaultReady ? '🔒 ডুয়াল সুরক্ষিত' : '⚪ পেন্ডিং'} | *আউটবক্স:* ${s.pendingOutboxCount}টি

🛡️ *অটো-প্রটেকশন স্কোরকার্ড*
──────────────
• *Bad MAC ফিক্স:* ${s.healedBadMacs} | *ক্র্যাশ শিল্ড:* ${s.shieldedCrashes}
• *JSON / Creds রিকভারি:* ${s.repairedJsonFiles} / ${s.repairedCreds}
• *মিসড মেসেজ উদ্ধার:* ${s.outboxRecovered} | *স্প্যাম ব্লক:* ${s.suppressedSpamLogs}
• *RAM / ডিস্ক ক্লিন:* ${s.ramCleanups} / ${s.diskCleanups}
• *ব্যাকআপ:* ${s.backupsDone}টি (\`${s.lastBackupDate}\`) | TG: ${s.telegramReady ? '🟢' : '⚪'}

⚡ *কুইক কমান্ড*
──────────────
• \`.doc\` / \`.heal doctor\` — ১০-পয়েন্ট ফুল ডায়াগনস্টিক
• \`.ram\` / \`.heal ram\` — ডিপ র‍্যাম, সেশন ও ক্যাশ ক্লিন
• \`.bk\` / \`.heal backup\` — তাৎক্ষণিক Gzip ব্যাকআপ
• \`.heal restore [force]\` — শেষ ব্যাকআপ রিস্টোর (Super Owner; force ছাড়া নতুন লাইভ ফাইল স্কিপ)
• \`.heal mac <ID>\` — নষ্ট সেশন ফিক্স
• \`.heal logs\` — অটো-হিলিং অ্যাকশন লগ${reporterSection}`
    );
}

function runDoctorDiagnostic() {
    const verify = verifyAndSnapshotDataFiles();
    const disk = enforceDiskQuota();
    const s = getHealerStatus(true);
    const { warnMb, critMb } = getRamThresholds();
    const sock = getSock();
    const sockOk = Boolean(sock && sock.user && (!sock.ws || sock.ws.readyState === 1));
    const aiHealth = aiOrchestratorMod?.getAIHealthStats ? aiOrchestratorMod.getAIHealthStats() : null;
    const vHealth = voiceEngineMod?.getVoiceStats ? voiceEngineMod.getVoiceStats() : null;

    const checks = [
        `${s.credsVaultReady ? '✅' : '⚠️'} *Creds শ্যাডো ভল্ট:* ${s.credsVaultReady ? 'সুরক্ষিত (লগআউট প্রুফ)' : 'অপেক্ষমাণ'}`,
        `${verify.repaired === 0 ? '✅' : '🛠️'} *JSON ডেটাবেজ:* ${verify.checked}টি ভ্যালিড (${verify.repaired}টি রিকভারড)`,
        `${s.sessionFiles <= SESSION_BLOAT_WARN ? '✅' : '🟡'} *সেশন হেলথ:* ${s.sessionFiles} ফাইল (${s.sessionFiles <= SESSION_BLOAT_WARN ? 'ক্লিন' : 'ডিপ ক্লিন প্রয়োজন'})`,
        `${s.rssMb < warnMb ? '✅' : s.rssMb < critMb ? '🟡' : '🔴'} *RAM স্ট্যাটাস:* \`${s.rssMb} MB\` (${s.ramTrend})`,
        `${s.lagMs < 100 ? '✅' : '🟡'} *ইভেন্ট-লুপ স্পিড:* \`${s.lagMs}ms\``,
        `${sockOk ? '✅' : '🔴'} *WhatsApp সকেট:* ${sockOk ? 'লাইভ কানেক্টেড' : 'রিকানেক্টিং'} (আউটবক্স: ${s.pendingOutboxCount})`,
        `${getDiskLowState(disk).low ? '🟡' : '✅'} *ডিস্ক ফ্রি:* \`${disk.diskFreeMb ?? '?'} / ${disk.diskTotalMb ?? '?'} MB\``,
        `${aiHealth ? '✅' : 'ℹ️'} *AI পুল v3.0:* ${aiHealth ? `মোড \`${aiHealth.primaryProvider}\` | Avg \`${aiHealth.avgLatencyMs}ms\` | কুলডাউন: ${aiHealth.coolingSlots.length}` : 'লিগ্যাসি মোড'}`,
        `${vHealth ? '✅' : 'ℹ️'} *ভয়েস স্টুডিও v3:* ${vHealth ? `মোড \`${vHealth.globalMode}\` (${vHealth.voiceName}) | Avg \`${vHealth.avgTtsMs}ms\`` : 'লিগ্যাসি মোড'}`,
        `${s.backupsDone > 0 ? '✅' : 'ℹ️'} *ব্যাকআপ স্ট্যাটাস:* ${s.backupsDone}টি (সর্বশেষ: \`${s.lastBackupDate}\`)`
    ];

    return `> 🔬 *Ishak Ai • ১০-পয়েন্ট আল্ট্রা ডক্টর*\n> ফাইনাল স্কোর: *${s.healthScore}/100*\n\n${checks.join('\n')}`;
}

function initSelfHealer(sockGetter, { onReconnectNeeded = null } = {}) {
    if (sockGetter) sockGetterFn = sockGetter;
    if (typeof onReconnectNeeded === 'function') reconnectCallbackFn = onReconnectNeeded;
    if (initialized) return;
    initialized = true;

    installConsoleInterceptor();
    installGlobalCrashShield();
    startEventLoopMonitor();

    if (systemOptimizerMod?.registerCleanupHook) {
        systemOptimizerMod.registerCleanupHook('selfHealerMaps', pruneInternalMaps);
    }

    const bootCheck = verifyAndSnapshotDataFiles();
    const bootSess = scanAndPruneSessionBloat('boot');
    const ver = settings?.version || BOT_VERSION || '3.0.0-ULTRA';
    const out = origConsoleLog || console.log;
    out(`🩺 Maya v${ver} SelfHealer SRE v3.5 ON [JSON:${bootCheck.checked} ok, ${bootCheck.repaired} fixed | Session:${bootSess.totalFiles} files (pruned:${bootSess.pruned}) | Outbox:${pendingOutbox.length}]`);

    ramTimer = setInterval(() => runMemoryGovernor(false).catch(() => {}), 60 * 1000);
    if (ramTimer.unref) ramTimer.unref();

    integrityTimer = setInterval(() => {
        verifyAndSnapshotDataFiles();
        scanAndPruneSessionBloat('runtime');
        enforceDiskQuota();
        pruneInternalMaps();
    }, 30 * 60 * 1000);
    if (integrityTimer.unref) integrityTimer.unref();

    heartbeatTimer = setInterval(() => checkSocketHeartbeat(), 60 * 1000);
    if (heartbeatTimer.unref) heartbeatTimer.unref();

    // Stage 1 S5 — active heartbeat timer; interval settings থেকে
    // (getActiveHeartbeatIntervalMs), কোডে হার্ডকোড নয়।
    activePingTimer = setInterval(() => sendActiveHeartbeatPing().catch(() => {}), getActiveHeartbeatIntervalMs());
    if (activePingTimer.unref) activePingTimer.unref();

    // ITEM 7a4 — singleton-guarded: initSelfHealer নিজেই initialized
    // গার্ডে একবার চলে, তবু ডাবল-রেজিস্টার কখনো না হয় তা নিশ্চিত করা।
    if (!outboxFlushTimer) {
        outboxFlushTimer = setInterval(() => runPeriodicOutboxFlush(), OUTBOX_FLUSH_INTERVAL_MS);
        if (outboxFlushTimer.unref) outboxFlushTimer.unref();
    }

    backupTimer = setInterval(() => {
        const nowDhaka = new Date(Date.now() + 6 * 60 * 60 * 1000);
        const hour = nowDhaka.getUTCHours();
        const today = nowDhaka.toISOString().slice(0, 10);
        const { critMb } = getRamThresholds();
        const currentRss = Math.round(process.memoryUsage().rss / 1024 / 1024);
        if (hour === 3 && healerState.lastBackupDate !== today && currentRss < critMb) {
            runFullBackup({ sendToWhatsApp: true }).catch(() => {});
        }
    }, 10 * 60 * 1000);
    if (backupTimer.unref) backupTimer.unref();
}

function stopSelfHealer() {
    clearInterval(ramTimer);
    clearInterval(integrityTimer);
    clearInterval(heartbeatTimer);
    clearInterval(activePingTimer);
    clearInterval(backupTimer);
    clearInterval(outboxFlushTimer);
    ramTimer = integrityTimer = heartbeatTimer = activePingTimer = backupTimer = outboxFlushTimer = null;
    try { loopMonitor?.disable?.(); } catch {}
    persistState(true);
    persistOutbox();
    initialized = false;
}

// ==================================================
// ১০. ওনার কমান্ড হ্যান্ডলার (.heal / .health / .doc / .ram / .bk) — 4 & 5 Arg Safe
// ==================================================
async function isAuthorizedHealerCaller(sock, chatId, message) {
    if (message?.key?.fromMe) return true;
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    if (typeof isOwnerOrSudo?.isBlockedIdentity === 'function' && isOwnerOrSudo.isBlockedIdentity(senderId, altId)) {
        return false;
    }
    if (isOwnerMessage(message, senderId, sock)) return true;
    try { return Boolean(await isOwnerOrSudo(senderId, sock, chatId, message)); } catch { return false; }
}

// D1-1 (§1, plan Q7-b — অনুমোদিত ডিফল্ট): পুরোনো isSuperOwnerCaller-এর
// নাম বদল — এটা কখনোই SuperOwner-চেক ছিল না, শুধু fromMe-চেক ছিল
// (`if (message?.key?.fromMe) return true;` — যেকোনো fromMe-কে SuperOwner
// বানাত, ফলে সাব-ওনার নিজের বটে `.heal restore` চালাতে পারত)। নাম এখন
// সত্যি কথা বলে: শুধু self-chat শনাক্তকরণ, কখনোই অথরিটি নয়।
function isSelfChatCaller(message) {
    return Boolean(message?.key?.fromMe);
}

// D1-1 (§1): `.heal restore`-এর আসল Tier-0 গেট — canonical
// lib/isOwner.js:isSuperOwnerSync। fromMe হলেই আর পাস নয়; বটের নিজের
// পরিচয় root (8801869332798 / root LID) হতে হবে, নইলে deny।
function isTier0RestoreCaller(sock, message, chatId = '') {
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    try {
        if (typeof isOwnerOrSudo?.isSuperOwnerSync === 'function') {
            return Boolean(isOwnerOrSudo.isSuperOwnerSync(senderId, altId, message, sock));
        }
    } catch {}
    try {
        if (typeof settings?.isSuperOwnerJid === 'function') {
            return Boolean(settings.isSuperOwnerJid(senderId, altId));
        }
    } catch {}
    return false;
}

async function sendHealerInteractiveCard(sock, chatId, message, bodyText, subtitle = 'SRE SELF-HEALER') {
    const p = settings?.prefix || '.';
    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body: bodyText,
                headerTitle: `${buttonEngine.toSmallCaps(settings?.botName || 'Ishak Ai')} • SRE`,
                headerSubtitle: `🩺 ${buttonEngine.toSmallCaps(subtitle)}`,
                headerType: 'none',
                // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): max 3 quick_reply —
                // ৪র্থ অ্যাকশন ড্রয়ারে (বুট-কার্ডের প্রমাণিত প্যাটার্ন)।
                buttons: [
                    { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '🩺 আরও কাজ', rows: [
                        { header: '', title: '🩺 ʟᴏɢꜱ', description: 'হিলার লগ দেখো', id: `${p}heal logs` }
                    ] }] },
                    { text: '🔬 ᴅᴏᴄᴛᴏʀ', id: `${p}doc`, type: 'quick_reply' },
                    { text: '🧹 ʀᴀᴍ ᴄʟᴇᴀɴ', id: `${p}ram`, type: 'quick_reply' },
                    { text: '🛡️ ʙᴀᴄᴋᴜᴘ', id: `${p}bk`, type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        } catch {}
    }
    return safeSend(sock, chatId, { text: bodyText }, { quoted: message });
}

async function handleSelfHealerCommand(sock, chatId, message, arg4 = '', arg5 = '') {
    if (!(await isAuthorizedHealerCaller(sock, chatId, message))) return;

    // 5-arg (baseCmd, cmdArgs) ও 4-arg (rawArgs) উভয় কলই নির্ভুলভাবে পার্স হবে
    let sub = '';
    let extraArg = '';
    const first = String(arg4 || '').trim();
    const second = String(arg5 || '').trim();

    if (first.startsWith('.')) {
        const cmd = first.toLowerCase();
        if (cmd === '.doc' || cmd === '.doctor') sub = 'doctor';
        else if (cmd === '.ram') sub = 'ram';
        else if (cmd === '.bk' || cmd === '.backup') sub = 'backup';
        else {
            const parts = second.split(/\s+/).filter(Boolean);
            sub = (parts[0] || '').toLowerCase();
            extraArg = parts[1] || '';
        }
    } else {
        const parts = first.split(/\s+/).filter(Boolean);
        sub = (parts[0] || '').toLowerCase();
        extraArg = parts[1] || '';
    }

    if (sub === 'doctor' || sub === 'doc' || sub === 'diag') {
        return sendHealerInteractiveCard(sock, chatId, message, runDoctorDiagnostic(), '10-POINT DOCTOR');
    }

    if (sub === 'ram' || sub === 'clean') {
        const res = await runMemoryGovernor(true);
        return safeSend(sock, chatId, {
            text: `🧹 *RAM, সেশন ও ক্যাশ ডিপ ক্লিন সম্পন্ন!*\n• বর্তমান RAM: *${res.rssMb} MB* | মুক্ত: \`${res.freedKb || 0} KB\`\n• সেশন ক্লিন: *${res.sessionPruned || 0}টি* | ভয়েস ক্যাশ ছাঁটা: *${res.voiceTrimmed || 0}টি*`
        }, { quoted: message });
    }

    if (sub === 'backup' || sub === 'bk') {
        await safeSend(sock, chatId, { text: '⏳ সুরক্ষিত Gzip ব্যাকআপ তৈরি হচ্ছে...' }, { quoted: message });
        const bk = await runFullBackup({ sendToWhatsApp: true, targetChatId: chatId });
        if (!bk.targets.includes('WhatsApp')) {
            return safeSend(sock, chatId, {
                text: `✅ ব্যাকআপ সম্পন্ন: \`${bk.fileName}\` (${bk.sizeKb} KB) — ${bk.targets.join(', ')}`
            }, { quoted: message });
        }
        return;
    }

    if (sub === 'restore') {
        if (!isTier0RestoreCaller(sock, message, chatId)) {
            return safeSend(sock, chatId, { text: '🔐 ব্যাকআপ রিস্টোর শুধু মূল *Super Owner* করতে পারবেন।' }, { quoted: message });
        }
        // Item 2 — `.heal restore force` ছাড়া নতুন লাইভ ফাইল কখনো ওভাররাইট নয়।
        const res = restoreLatestBackup({ force: extraArg === 'force' });
        return safeSend(sock, chatId, {
            text: res.ok
                ? `♻️ *ব্যাকআপ রিস্টোর সম্পন্ন!*\n• ফাইল: \`${res.fileName}\`\n• রিস্টোর হয়েছে: *${res.restoredCount}টি* ডেটা ফাইল (ক্যাশ রিফ্রেশ সম্পন্ন)${res.skippedCount ? `\n• স্কিপ (লাইভ ফাইল নতুন): *${res.skippedCount}টি* — \`${(res.skipped || []).join(', ')}\`\n• সব ফাইল জোর করে রিস্টোর করতে: \`.heal restore force\`` : ''}\n• _পরিবর্তনগুলো পুরোপুরি লোড হতে বট একবার \`.rb\` দিয়ে রিস্টার্ট দাও।_`
                : `❌ ${res.error}`
        }, { quoted: message });
    }

    if (sub === 'verify' || sub === 'check') {
        const r = verifyAndSnapshotDataFiles();
        const s = scanAndPruneSessionBloat('manual');
        pruneInternalMaps();
        return safeSend(sock, chatId, {
            text: `🛡️ *সিস্টেম ইন্টিগ্রিটি চেক সম্পন্ন:*\n• যাচাইকৃত JSON: *${r.checked}টি*\n• অটো-রিকভারি: *${r.repaired}টি*\n• সেশন ও অরফান ক্লিন: *${r.cleanedOrphans + s.pruned}টি* (বাকি সেশন: *${s.totalFiles}টি*)`
        }, { quoted: message });
    }

    if (sub === 'mac' || sub === 'session') {
        const target = extraArg || '';
        if (!target) {
            return safeSend(sock, chatId, { text: '🩺 নিয়ম: `.heal mac 99206060572701` (লগআউট ছাড়াই ওই আইডির Bad MAC সেশন ফিক্স করবে)' }, { quoted: message });
        }
        const res = healSignalSessionById(target, 'Manual Heal');
        return safeSend(sock, chatId, {
            text: res.healed
                ? `✅ আইডি \`${extractBaseSignalId(target)}\`-এর ${res.removed}টি নষ্ট সেশন ফাইল রিসেট হয়েছে!`
                : `ℹ️ আইডি \`${extractBaseSignalId(target)}\`-এর কোনো নষ্ট সেশন ফাইল পাওয়া যায়নি।`
        }, { quoted: message });
    }

    if (sub === 'outbox' || sub === 'flush') {
        const flushed = await flushPendingOutbox();
        return safeSend(sock, chatId, {
            text: `📤 আউটবক্স ফ্লাশ সম্পন্ন: *${flushed}টি* ডেলিভারি হয়েছে (বাকি: ${pendingOutbox.length}টি)।`
        }, { quoted: message });
    }

    if (sub === 'logs' || sub === 'log') {
        const logs = healerState.recentActions.slice(-10).reverse();
        const txt = logs.length
            ? logs.map((l, i) => `${i + 1}. \`[${l.cat}]\` (${l.time}) — ${l.detail}`).join('\n')
            : '✅ এখনো কোনো এরর বা অটো-হিলিংয়ের প্রয়োজন পড়েনি।';
        return safeSend(sock, chatId, {
            text: `📋 *সেলফ-হিলার অ্যাকশন লগ (${logs.length}টি)*\n──────────────\n${txt}`
        }, { quoted: message });
    }

    return sendHealerInteractiveCard(sock, chatId, message, buildHealerReportText(), 'SRE HEALTH PANEL');
}

module.exports = {
    initSelfHealer,
    stopSelfHealer,
    purgeCredsSnapshots,
    quarantineCorruptFile,
    healSignalSessionById,
    runMemoryGovernor,
    verifyAndSnapshotDataFiles,
    runFullBackup,
    restoreLatestBackup,
    enqueueFailedSend,
    flushPendingOutbox,
    // v8.0 U10 — 428 send-retry-এর জন্য বর্তমান (লাইভ) সকেট:
    // index.js রিকানেক্টে সকেট-অবজেক্ট বদলে দেয়, তাই কমান্ড-
    // হ্যান্ডলারের পুরনো sock কখনো ফিরে আসে না — রিট্রাইয়ে এই
    // getter-এর সকেট লাগে। init না হলে null ফেরে।
    getCurrentSock: getSock,
    getOutboxTtlMs,
    recordSocketActivity,
    recordSocketDisconnect,
    sendActiveHeartbeatPing,
    getActiveHeartbeatIntervalMs,
    getHealerStatus,
    getRamThresholds,
    getCachedDiskTelemetry,
    buildHealerReportText,
    runDoctorDiagnostic,
    handleSelfHealerCommand,
    // D1-1 (§1) — canonical SuperOwner parity-টেস্টের জন্য exported।
    isSelfChatCaller,
    isTier0RestoreCaller
};
