/**
 * PRIME MONIR • Maya v2.2 ULTRA — Master WhatsApp Entry Engine (256MB-294MB Cloud Tuned)
 * Fixed:
 *  - Full 6-Layer View-Once Disk Vault Hook (messages.upsert + messages.update + Shutdown Flush)
 *  - Stale History / Append Flood Shield (Prevents Old Messages Re-Running After Reconnect)
 *  - Auto-Healing badSession (500) Recovery from Snapshot Vault + Clean 401 Re-Pair Handling
 *  - Safe Fallback Loaders for Optional Core Modules + Tracked Open-Lifecycle Timers
 *  - True LRU Group Metadata Cache + Tight 100-Key Retry Cache + Live Owner Presence Tracker
 *  - Ref'd reconnectTimer (Zero Silent Node Exit) + Stale-Socket Close Race Guard
 * Upgraded:
 *  - Zero-Dependency Cloud Health HTTP Endpoint (/health when PORT / ENABLE_HEALTH_SERVER set)
 *  - Live View-Once Vault Telemetry in 44-Col Console Dashboard & Real-Banner Boot DM Card
 */
const fs = require('fs');
const zlib = require('zlib');

const settings = require('./settings');
const http = require('http');
const path = require('path');
const chalk = require('chalk');
const pino = require('pino');
const readline = require('readline');
const NodeCache = require('node-cache');
const PhoneNumber = require('awesome-phonenumber');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    jidDecode,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require('@whiskeysockets/baileys');

try { settings.ensureRootEnvBootstrapped?.(); } catch {}

// HOTFIX: the Asia/Dhaka clock MUST be defined before the first logEvent
// call below (SESSION_ID bootstrap + lock code). It used to live ~100 lines
// further down, so every early-boot log hit the getConsoleTime() catch and
// printed [00:00:00] (TDZ ReferenceError on this const). getConsoleTime /
// logEvent themselves are hoisted function declarations; only this const
// needed to move up.
const DHAKA_TIME_FMT = new Intl.DateTimeFormat('en-US', {
    timeZone: settings.timezone || 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

const SESSION_DIR = path.resolve(process.cwd(), 'session');
const SNAPSHOTS_DIR = path.join(process.cwd(), 'data', 'snapshots');
const CREDS_PATH = path.join(SESSION_DIR, 'creds.json');
const CREDS_BAK_PATH = path.join(SNAPSHOTS_DIR, 'creds.json.bak');
const CREDS_PREV_BAK_PATH = path.join(SNAPSHOTS_DIR, 'creds.json.prev.bak');
// Item 2 — 401 logout tombstone: written on every 401/blocked purge, checked
// by the SESSION_ID bootstrap and every restore path. Cleared only when a
// fresh pairing backs up new registered creds (persistent_data.backupSession).
const LOGGED_OUT_TOMBSTONE = path.join(process.cwd(), 'data', '.logged_out');

// SESSION_ID bootstrap: seeds pairing creds only when no local creds exist.
// Validated registered creds only — invalid input is ignored, never written,
// and a healthy creds.json is never overwritten.
// Item 2 — tombstone: a 401-logged-out session is NEVER re-seeded from
// SESSION_ID until a fresh pairing clears data/.logged_out.
if (process.env.SESSION_ID && !fs.existsSync(CREDS_PATH) && !fs.existsSync(LOGGED_OUT_TOMBSTONE)) {
    try {
        const b64 = process.env.SESSION_ID.split('!').pop().trim();
        const raw = zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
        if (isValidRegisteredCreds(JSON.parse(raw))) {
            fs.mkdirSync(SESSION_DIR, { recursive: true });
            // Item 1b — atomicWriteFile (hoisted function declaration) so a
            // torn SESSION_ID seed can never boot with corrupt creds.
            atomicWriteFile(CREDS_PATH, raw);
        } else {
            logEvent('SESSION', 'SESSION_ID invalid, continuing to pairing', chalk.yellow);
        }
    } catch {
        logEvent('SESSION', 'SESSION_ID invalid, continuing to pairing', chalk.yellow);
    }
} else if (process.env.SESSION_ID && !fs.existsSync(CREDS_PATH) && fs.existsSync(LOGGED_OUT_TOMBSTONE)) {
    logEvent('SESSION', 'SESSION_ID ignored — 401 logout tombstone present (pair again to clear)', chalk.yellow);
}

// --- Primary-instance socket lock (atomic 'wx' create, cwd only — never
// inside SESSION_DIR, which purge deletes wholesale). Content: pid + ISO start.
//
// HOTFIX (production handover): Altare/Pterodactyl deploys start the new
// process BEFORE the old one has fully stopped, so a live-looking lockfile
// is the NORMAL deploy case — never exit on it. Instead: verify the holder
// (kill(pid, 0) + /proc/<pid>/cmdline must be node), wait for a clean
// shutdown, SIGTERM a confirmed-live node holder as a last resort, and
// otherwise take the lockfile over and boot. Never process.exit here.
// The old exitOnLiveLock() instant-exit helper is deleted with this change.
// --- BEGIN PRIMARY LOCK (hotfix) ---
let primaryLockPath = null;
let primaryLockHeld = false;
// Item 1a — lock ownership: pid + ISO start of OUR OWN lock, kept in memory
// so releasePrimaryLock() can prove the on-disk lock is still ours before
// unlinking (an old process must never delete a newer holder's lock).
let primaryLockOwnPid = null;
let primaryLockOwnStarted = '';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getLockCfg() {
    const sess = settings?.maya?.session || {};
    const num = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);
    return {
        handoverWaitMs: num(sess.lockHandoverWaitMs, 15000),
        pollMs: num(sess.lockPollMs, 500),
        sigtermWaitMs: num(sess.lockSigtermWaitMs, 3000)
    };
}

function readLockHolder(lockPath) {
    let holderPid = NaN;
    let holderStarted = '';
    try {
        const [pidLine, startedLine] = String(fs.readFileSync(lockPath, 'utf8') || '').split('\n');
        holderPid = Number.parseInt(pidLine, 10);
        holderStarted = (startedLine || '').trim();
    } catch {}
    return { holderPid, holderStarted };
}

function isPidAlive(pid) {
    if (!Number.isFinite(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (killErr) {
        return killErr?.code !== 'ESRCH'; // EPERM => alive, ESRCH => dead pid
    }
}

// Returns true if /proc/<pid>/cmdline proves a node process, false if it
// proves a non-node process, null when it cannot be determined (non-Linux
// or unreadable). Never throws.
function isNodeProcess(pid) {
    if (process.platform !== 'linux') return null;
    try {
        const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        const argv0 = String(cmdline || '').split('\0')[0] || '';
        if (!argv0) return null;
        const base = argv0.split('/').pop().toLowerCase();
        return base === 'node' || base.startsWith('node');
    } catch {
        return null;
    }
}

function tryCreateLock(lockPath) {
    const startedAt = new Date().toISOString();
    const lockContent = `${process.pid}\n${startedAt}\n`;
    try {
        fs.writeFileSync(lockPath, lockContent, { flag: 'wx' });
        primaryLockPath = lockPath;
        primaryLockHeld = true;
        primaryLockOwnPid = process.pid;
        primaryLockOwnStarted = startedAt;
        return true;
    } catch (err) {
        if (err?.code !== 'EEXIST') throw err;
        return false;
    }
}

function takeStaleLock(lockPath, holderPid) {
    logEvent('SESSION', `Stale primary lock found (pid ${Number.isFinite(holderPid) ? holderPid : 'unknown'}) — removing and continuing`, chalk.yellow);
    try { fs.unlinkSync(lockPath); } catch {}
    return tryCreateLock(lockPath);
}

async function waitForLockRelease(lockPath, handoverWaitMs, pollMs) {
    const deadline = Date.now() + handoverWaitMs;
    while (Date.now() < deadline) {
        await sleep(pollMs);
        if (!fs.existsSync(lockPath)) return true;
    }
    return !fs.existsSync(lockPath);
}

async function acquirePrimaryLock(lockFile = '.maya-primary.lock') {
    const lockPath = path.isAbsolute(lockFile) ? lockFile : path.join(process.cwd(), lockFile);
    const cfg = getLockCfg();
    if (tryCreateLock(lockPath)) return true;
    // Lock file already exists — verify the holder before doing anything.
    for (let attempt = 0; attempt < 3; attempt++) {
        const { holderPid, holderStarted } = readLockHolder(lockPath);
        if (!Number.isFinite(holderPid) || holderPid <= 0) {
            if (takeStaleLock(lockPath, holderPid)) return true;
            continue;
        }
        const alive = isPidAlive(holderPid);
        const nodeCheck = alive ? isNodeProcess(holderPid) : false;
        if (!alive || nodeCheck === false) {
            // Dead pid, or pid belongs to a non-node process: stale lock.
            if (takeStaleLock(lockPath, holderPid)) return true;
            continue;
        }
        // Live node holder — most likely the previous deploy still shutting
        // down. Wait for it to release the lockfile cleanly.
        logEvent('SESSION', `Previous Maya instance still running (pid ${holderPid}, started ${holderStarted || 'unknown'}) — waiting up to ${(cfg.handoverWaitMs / 1000).toFixed(0)}s for clean shutdown...`, chalk.yellow);
        if (await waitForLockRelease(lockPath, cfg.handoverWaitMs, cfg.pollMs)) {
            if (tryCreateLock(lockPath)) return true;
            continue;
        }
        // Still held after the wait. Never touch a different holder than the
        // one we waited on (pid reuse / fresh process raced in).
        const current = readLockHolder(lockPath);
        if (current.holderPid !== holderPid) continue;
        // Last resort. SIGTERM ONLY a cmdline-confirmed node process.
        const nodeConfirmed = isNodeProcess(holderPid);
        if (nodeConfirmed === true) {
            logEvent('SESSION', `Previous instance (pid ${holderPid}) did not exit in time — SIGTERM, then taking over`, chalk.yellow);
            try { process.kill(holderPid, 'SIGTERM'); } catch {}
            await sleep(cfg.sigtermWaitMs);
        } else {
            // cmdline unreadable (permission) or non-Linux: NEVER signal a
            // pid we could not confirm — take over the lockfile itself
            // (unlink + re-acquire). The lockfile is ours; deleting it
            // harms no other process.
            logEvent('SESSION', `Previous instance (pid ${holderPid}) did not exit in time — cmdline unverified, taking over lockfile without signaling`, chalk.yellow);
        }
        try { fs.unlinkSync(lockPath); } catch {}
        if (tryCreateLock(lockPath)) return true;
        // Lost a race to another fresh process — re-read the new holder.
    }
    // Defensive fallback: never exit — take the lockfile over so the bot can
    // boot. A stale/orphaned lock must not keep Maya dead.
    logEvent('SESSION', 'Primary lock handover did not settle — taking over lockfile and booting', chalk.red);
    try { fs.unlinkSync(lockPath); } catch {}
    tryCreateLock(lockPath);
    return primaryLockHeld;
}

function releasePrimaryLock() {
    if (!primaryLockHeld || !primaryLockPath) return false;
    const p = primaryLockPath;
    const ownPid = primaryLockOwnPid;
    primaryLockHeld = false;
    primaryLockPath = null;
    primaryLockOwnPid = null;
    primaryLockOwnStarted = '';
    try {
        // Item 1a — ownership check: unlink ONLY when the on-disk holder pid
        // is still ours. A rolling-deploy handover may have replaced this
        // lockfile with a newer process's lock; deleting that would let two
        // live processes run and re-create the 3–5x duplicate-SIGINT storm.
        // Missing/unreadable/garbage content also means "do not touch".
        const current = readLockHolder(p);
        if (current.holderPid !== ownPid) {
            if (Number.isFinite(current.holderPid) && current.holderPid > 0) {
                logEvent('SESSION', `Primary lock now held by pid ${current.holderPid} (ours ${ownPid}) — keeping it`, chalk.yellow);
            }
            return false;
        }
        fs.unlinkSync(p);
        return true;
    } catch { return false; }
}

// Health probe FIRST (before the lock handover, so the panel sees the
// process alive while a deploy handover is in progress), then the async
// lock handover, then WhatsApp connect. The bot boots ONLY after the lock
// is held — startPrimeMonirBot() is driven by bootAfterLock(), NOT by a
// direct call at the bottom of this file anymore.
// NOTE: `healthServer` is declared here (not at the health-server definition
// further down) so this early startOptionalHealthServer() call does not hit
// TDZ on that binding; startOptionalHealthServer itself is a hoisted
// function declaration.
let healthServer = null;
startOptionalHealthServer();

let lockBootAttempts = 0;
function bootAfterLock() {
    lockBootAttempts += 1;
    return acquirePrimaryLock(settings?.maya?.session?.lockFile || '.maya-primary.lock')
        .then((held) => {
            if (!held) logEvent('SESSION', 'Primary lock not held — booting anyway (handover fallback)', chalk.red);
            startPrimeMonirBot().catch((error) => {
                logEvent('FATAL', String(error?.message || error).slice(0, 160), chalk.red);
                scheduleReconnect('fatal_boot', { delayOverrideMs: 5000 });
            });
        })
        .catch((err) => {
            logEvent('FATAL', `Primary lock error: ${err?.message || err} (attempt ${lockBootAttempts})`, chalk.red);
            if (lockBootAttempts < 5) {
                setTimeout(() => { bootAfterLock(); }, 5000);
            } else {
                logEvent('FATAL', 'Primary lock unavailable after 5 attempts — process stays up for health probes; manual intervention needed', chalk.red);
            }
        });
}
bootAfterLock();
// --- END PRIMARY LOCK (hotfix) ---

const SILENT_LOGGER = pino({ level: 'silent' });
const FATAL_LOGGER = pino({ level: 'fatal' }).child({ level: 'fatal' });

// ২৫৬MB কন্টেইনার-সেফ টাইট বাউন্ডেড ক্যাশ লিমিটসমূহ
const MAX_STORE_CONTACTS = 320;
const MAX_GROUP_META_CACHE = 16;
const GROUP_META_TTL_MS = 5 * 60 * 1000;
// .movie লাইভ-টেস্ট ফিক্স P1-5 (2026-12-05) — 150টি id-র FIFO উইন্ডো
// ব্যস্ত চ্যাটে / 439 MB ডাউনলোডের কয়েক মিনিটে উছলে যেত (অডিট F2):
// 1000টি id ≈ 30 KB; RAM-গার্ডের clear-লজিক অপরিবর্তিত (আলাদা ইউনিটের কাজ)।
const MAX_PROCESSED_IDS = 1000;
// Fix 8 (Item 4) — retry-cache-full লগ থ্রটল: ৬০ সেকেন্ডে সর্বোচ্চ একবার।
const RETRY_CACHE_FULL_LOG_THROTTLE_MS = 60 * 1000;
const STALE_APPEND_MAX_AGE_SEC = 120;
// M10 (Phase 5 F2) — notify বয়স-গার্ড: append-এর ১২০ সেকেন্ড গার্ড শুধু append-এ
// ছিল; notify-তে কোনো বয়স-চেক না থাকায় রিকানেক্টে ঘণ্টা আগের জমা কমান্ড
// (যেমন ৫ ঘণ্টা আগের .restart) এক্সিকিউট হতো। অফলাইন ক্যাচ-আপের জন্য
// notify-তে ১০ মিনিট (৬০০ সেকেন্ড) দেওয়া হলো; append গার্ড অপরিবর্তিত।
const STALE_NOTIFY_MAX_AGE_SEC = 600;
const VV_APPEND_MAX_AGE_SEC = 600;

const PAIRING_PROMPT_MS = (Number(settings.pairing?.promptTimeoutSec) || 55) * 1000;
const PAIRING_VALID_WINDOW_MS = (Number(settings.pairing?.codeValidWindowSec) || 180) * 1000;
// B7 — pairing attempts/cap/cooldown now live in lib/pairingGate
// (settings.pairing: maxAttempts 10, attemptCooldownMs 60000); the old
// 3-attempt local counters are removed.
const MAX_PAIRING_CODE_ATTEMPTS = Number(settings.pairing?.maxAttempts) || 10;
const PAIRING_CODE_COOLDOWN_MS = Number(settings.pairing?.attemptCooldownMs) || 60000;
// Fix 6 (Item 4) — pairing countdown: console tick every 15s; non-TTY logs
// only when the remaining time crosses 60/30/10s (each threshold once).
const PAIRING_COUNTDOWN_TICK_MS = 15 * 1000;
const PAIRING_COUNTDOWN_WARN_SECONDS = Object.freeze([60, 30, 10]);
// Module-level on purpose: startPairingCountdown/stopPairingCountdown are
// module-level helpers, so this timer must NOT live inside startPrimeMonirBot.
let pairingCountdownTimer = null;
const BANGLA_DIGITS = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });

// ==================================================
// ১. মোবাইল-পারফেক্ট (৪৪-কলাম) হাই-FPS কনসোল UI ও ড্যাশবোর্ড
// ==================================================
const BOX_INNER_W = 42;
const IS_TTY = Boolean(process.stdout && process.stdout.isTTY);

function getConsoleTime() {
    try { return DHAKA_TIME_FMT.format(new Date()); } catch { return '00:00:00'; }
}

function logEvent(tag, msg, colorFn = chalk.cyan) {
    const t = chalk.gray(`[${getConsoleTime()}]`);
    const badge = colorFn(String(tag || 'INFO').toUpperCase().padEnd(8));
    console.log(`${t} ${badge} ${chalk.gray('|')} ${msg}`);
}

function padBoxLine(text = '', width = BOX_INNER_W) {
    const clean = String(text || '').replace(/[\r\n]+/g, ' ');
    if (clean.length > width) return clean.slice(0, width - 1) + '~';
    return clean + ' '.repeat(width - clean.length);
}

function centerBoxLine(text = '', width = BOX_INNER_W) {
    const clean = String(text || '').trim().slice(0, width);
    const totalPad = Math.max(0, width - clean.length);
    const left = Math.floor(totalPad / 2);
    const right = totalPad - left;
    return ' '.repeat(left) + clean + ' '.repeat(right);
}

function buildConsoleRamGauge(rssMb, limitMb = null) {
    // ITEM 5 — ডিফল্ট লিমিট স্ক্যানারের আসল RAM (আগের 256 বাদ)।
    // getScannerRamMb() ফাংশন-ডিক্লারেশন হিসেবে hoisted; গেজ শুধু বুট
    // ড্যাশবোর্ড থেকে (মডিউল লোডের পরে) ডাকা হয়।
    const safeLim = Math.max(1, Number(limitMb) || getScannerRamMb());
    const pct = Math.min(100, Math.max(4, Math.round((rssMb / safeLim) * 100)));
    const filled = Math.min(6, Math.max(1, Math.round((pct / 100) * 6)));
    return `${rssMb}/${safeLim}MB [${'#'.repeat(filled)}${'-'.repeat(6 - filled)}] ${pct}%`;
}

async function playConsoleBootSequence(verClean = '2.2.0-ULTRA') {
    const stages = [
        [25, 'Verifying Immutable Root & .env Lock'],
        [52, 'Healing JSON & View-Once Disk Vault'],
        [78, 'Caching HD Brand Banners & Engines'],
        [100, `Maya OS v${verClean} Core Armed`]
    ];

    if (!IS_TTY) {
        logEvent('BOOT', `Ishak Ai * Maya OS v${verClean} initializing...`, chalk.cyanBright);
        return;
    }

    const frames = ['|', '/', '-', '\\'];
    let fIdx = 0;
    for (const [pct, label] of stages) {
        const ticks = 4;
        for (let i = 0; i < ticks; i++) {
            const curPct = Math.min(100, Math.max(8, pct - (ticks - 1 - i) * 5));
            const filled = Math.round((curPct / 100) * 12);
            const bar = '#'.repeat(filled) + '-'.repeat(12 - filled);
            const spin = frames[fIdx++ % frames.length];
            process.stdout.write(`\r${chalk.cyanBright(`[${spin}]`)} ${chalk.white(`[${bar}] ${String(curPct).padStart(3)}%`)} ${chalk.gray(label.padEnd(36))}`);
            await delay(70);
        }
    }
    process.stdout.write('\n');
}

function printPairingPromptBox(waitSec) {
    const top = chalk.cyanBright(`+${'='.repeat(BOX_INNER_W)}+`);
    const sep = chalk.cyan(`+${'-'.repeat(BOX_INNER_W)}+`);
    console.log(`\n${top}`);
    console.log(chalk.cyanBright('|') + chalk.bold.white(centerBoxLine('* WHATSAPP DEVICE PAIRING *')) + chalk.cyanBright('|'));
    console.log(sep);
    console.log(chalk.cyanBright('|') + chalk.yellowBright(padBoxLine('  > Enter WhatsApp number & press ENTER')) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.gray(padBoxLine('  > Example : 88017XXXXXXXX')) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.gray(padBoxLine(`  > Timeout : ${waitSec}s -> pairing cancelled`)) + chalk.cyanBright('|'));
    console.log(`${top}\n`);
}

function printPairingCodeBox(phoneNum, formattedCode, validMins) {
    const spaced = String(formattedCode || '').split('').join(' ');
    const top = chalk.cyanBright(`+${'='.repeat(BOX_INNER_W)}+`);
    const sep = chalk.cyan(`+${'-'.repeat(BOX_INNER_W)}+`);
    console.log(`\n${top}`);
    console.log(chalk.cyanBright('|') + chalk.bold.yellowBright(centerBoxLine('* LINK PAIRING CODE *')) + chalk.cyanBright('|'));
    console.log(sep);
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine(`  > TARGET : +${phoneNum}`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.black.bgGreenBright.bold(centerBoxLine(`  ${spaced}  `)) + chalk.cyanBright('|'));
    console.log(sep);
    console.log(chalk.cyanBright('|') + chalk.gray(padBoxLine('  1. Open WhatsApp > Linked Devices')) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.gray(padBoxLine('  2. Tap "Link with Phone Number"')) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.greenBright(padBoxLine(`  3. Enter code (Valid: ${validMins} mins)`)) + chalk.cyanBright('|'));
    console.log(`${top}\n`);
}

// Fix 6 (Item 4) — real pairing countdown, driven by pairingWindowUntil.
// TTY: overwrite one line with \r every tick. Non-TTY: log only when the
// remaining time crosses a PAIRING_COUNTDOWN_WARN_SECONDS threshold (once
// each). stopPairingCountdown({ newline: true }) ends the TTY line cleanly.
function startPairingCountdown() {
    stopPairingCountdown();
    const warned = new Set();
    pairingCountdownTimer = setInterval(() => {
        const remainingSec = Math.max(0, Math.ceil((pairingWindowUntil - Date.now()) / 1000));
        if (remainingSec <= 0) { stopPairingCountdown(); return; }
        if (IS_TTY) {
            process.stdout.write(`\r${chalk.yellowBright(`  > Pairing code valid for ${remainingSec}s — enter it in WhatsApp`)}        `);
        } else {
            for (const threshold of PAIRING_COUNTDOWN_WARN_SECONDS) {
                if (remainingSec <= threshold && !warned.has(threshold)) {
                    warned.add(threshold);
                    logEvent('PAIRING', `Pairing code expires in ${remainingSec}s`, chalk.yellow);
                }
            }
        }
    }, PAIRING_COUNTDOWN_TICK_MS);
    if (pairingCountdownTimer.unref) pairingCountdownTimer.unref();
}

function stopPairingCountdown({ newline = false } = {}) {
    if (pairingCountdownTimer) {
        clearInterval(pairingCountdownTimer);
        pairingCountdownTimer = null;
        if (newline && IS_TTY) process.stdout.write('\n');
    }
}

function printBootDashboard({ version, rootOwner, totalOwners, loginNum, isRoot, apiMode, aiCounts, rssMb, limitMb, subCount, maxSess, vvStats, ffmpeg, ytdlp, headerMax, cookies }) {
    const top = chalk.cyanBright(`+${'='.repeat(BOX_INNER_W)}+`);
    const sep = chalk.cyan(`+${'-'.repeat(BOX_INNER_W)}+`);
    const roleTag = isRoot ? 'ROOT' : 'SESSION';
    const ramStr = buildConsoleRamGauge(rssMb, limitMb);
    const aiStr = `${apiMode} | G:${aiCounts.g} Q:${aiCounts.q} OR:${aiCounts.or}`;
    const hostLabel = settings.maya?.ui?.runtimeLabel || 'PRIME CLOUD';
    const sessStr = `${1 + subCount}/${maxSess} Active (${hostLabel})`;
    const vvStr = `${vvStats.diskReadyCount}/${vvStats.totalEntries} Disk | Auto:${vvStats.autoForward ? 'ON' : 'OFF'}`;

    console.log(`\n${top}`);
    console.log(chalk.cyanBright('|') + chalk.bold.cyanBright(centerBoxLine(`Ishak Ai * MAYA OS v${version}`)) + chalk.cyanBright('|'));
    console.log(sep);
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine('  > DEV   : Ishak Nayeem')) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.magentaBright(padBoxLine(`  > ROOT  : +${rootOwner} (Total:${totalOwners})`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.cyan(padBoxLine(`  > LOGIN : +${loginNum} (${roleTag})`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.yellowBright(padBoxLine(`  > API   : ${aiStr}`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine(`  > RAM   : ${ramStr}`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.green(padBoxLine(`  > VAULT : ${vvStr}`)) + chalk.cyanBright('|'));
    console.log(chalk.cyanBright('|') + chalk.gray(padBoxLine(`  > NODE  : ${process.version} | ${sessStr}`)) + chalk.cyanBright('|'));
    // AUDIT-FIX (2026-12-01, item 2) — ffmpeg স্ট্যাটাস সবসময় দেখাবে
    // (version বা NOT FOUND — কখনো silent নয়; বক্স ৪২ অক্ষর, তাই শুধু
    // version টোকেন দেখানো হয়, পুরো লাইন BOOT লগে যায়)।
    const ffmpegShort = ffmpeg?.available
        ? (String(ffmpeg.version || '').match(/ffmpeg version (\S+)/)?.[1] || 'ffmpeg')
        : null;
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine(`  > FFMPEG: ${ffmpegShort ? `${ffmpegShort} ✅` : 'NOT FOUND (degrade)'}`)) + chalk.cyanBright('|'));
    // v6.0 Unit 2 — বুট গেটের বাকি ২ লাইন (§7 proof 1): YT-DLP ভার্সন +
    // কার্যকর header ceiling (✅ শুধু 131072-এই — অন্য মান হলে সত্যিটাই দেখাবে)।
    const ytdlpShort = ytdlp?.available ? (ytdlp.version || 'yt-dlp') : null;
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine(`  > YT-DLP: ${ytdlpShort ? `${ytdlpShort} ✅` : 'NOT FOUND (degrade)'}`)) + chalk.cyanBright('|'));
    // v7.5 U2 — YT_COOKIES লাইন: YT_COOKIES_B64 সেট থাকলেই দেখাবে
    // (§5.1 proof 1); না থাকলে লাইনটাই থাকবে না — মান/দৈর্ঘ্য কখনো নয়।
    if (cookies) console.log(chalk.cyanBright('|') + chalk.white(padBoxLine('  > YT_COOKIES: ✅')) + chalk.cyanBright('|'));
    const headerMaxOk = Number(headerMax?.value) === 131072;
    console.log(chalk.cyanBright('|') + chalk.white(padBoxLine(`  > HTTP_HEADER_MAX: ${headerMax?.value ? `${headerMax.value}${headerMaxOk ? ' ✅' : ' (expected 131072)'}` : 'unknown'}`)) + chalk.cyanBright('|'));
    console.log(sep);
    console.log(chalk.cyanBright('|') + chalk.bold.greenBright(centerBoxLine('* ONLINE * FIREWALL & VAULT READY *')) + chalk.cyanBright('|'));
    console.log(`${top}\n`);
}

// ==================================================
// ২. গ্লোবাল সেশন-ওনার, View-Once ভল্ট ও আউটগোয়িং ট্র্যাকার
// ==================================================
global.__MAYA_OWNER_PRESENCE__ = { status: 'unknown', at: 0 };
global.__MAYA_SESSION_OWNER__ = Object.freeze({ phone: '', lid: '', isRoot: false });
if (!global.__MAYA_BOT_SENT_IDS__) global.__MAYA_BOT_SENT_IDS__ = new Set();
if (!global.__MAYA_BOT_INFLIGHT__) global.__MAYA_BOT_INFLIGHT__ = new Map();
if (!global.__MAYA_VV_VAULT__) global.__MAYA_VV_VAULT__ = new Map();

let viewOnceVault = null;
try { viewOnceVault = require('./lib/viewOnceVault'); } catch {}
// AUDIT-FIX (2026-12-01, item 2) — বুটে ffmpeg -version লগ + ড্যাশবোর্ড লাইন।
let ffmpegMod = null;
try { ffmpegMod = require('./lib/media/ffmpeg'); } catch {}
// v6.0 Unit 2 — বুট ব্যানারের জন্য yt-dlp ভার্সন + কার্যকর header ceiling।
let ytdlpMod = null;
try { ytdlpMod = require('./lib/ytdlp'); } catch {}
let netGuardMod = null;
try { netGuardMod = require('./lib/core/netGuard'); } catch {}
// D4-5 (Final Directive §4) — per-session crash isolation: the primary
// socket's handlers run behind the guard (same pattern as the sub-sockets).
let sessionCrashGuard = null;
try { sessionCrashGuard = require('./lib/sessionCrashGuard'); } catch {}

function cacheIncomingViewOnce(sockRef, mek) {
    if (!mek?.key?.id || !mek?.message) return;
    // ১. প্রাইমারি: ৬-লেয়ার শ্যাডো-ইন্টারসেপ্ট ডিস্ক ভল্ট (জিরো-RAM স্ট্রিমিং + ৩x রিট্রাই)
    if (typeof viewOnceVault?.captureIncomingViewOnce === 'function') {
        try {
            viewOnceVault.captureIncomingViewOnce(sockRef, mek);
            return;
        } catch {}
    }

    // ২. লেগ্যাসি ফলব্যাক (যদি lib/viewOnceVault.js না থাকে)
    try {
        const id = mek.key.id;
        let cur = mek.message;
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
        const isVV = mayaUnwrapMod?.isViewOnceMessage
            ? mayaUnwrapMod.isViewOnceMessage(cur)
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
        // VV-FIX D1 — arrival diagnostics (booleans/metadata only).
        try {
            const _diag = require('./lib/viewOnceDiagnostics');
            if (typeof _diag?.logArrivalFromMessage === 'function') _diag.logArrivalFromMessage(mek, cur);
        } catch {}
        global.__MAYA_VV_VAULT__.set(id, { key: mek.key, message: cur, ts: Date.now() });
        while (global.__MAYA_VV_VAULT__.size > 40) {
            global.__MAYA_VV_VAULT__.delete(global.__MAYA_VV_VAULT__.keys().next().value);
        }
    } catch {}
}

function trackBotSentId(id) {
    if (!id) return;
    global.__MAYA_BOT_SENT_IDS__.add(id);
    if (global.__MAYA_BOT_SENT_IDS__.size > 220) {
        global.__MAYA_BOT_SENT_IDS__.delete(global.__MAYA_BOT_SENT_IDS__.values().next().value);
    }
}

global.__MAYA_TRACK_BOT_OUTGOING__ = (_jid, msgId) => {
    if (msgId) trackBotSentId(msgId);
};

function markInFlightSend(jid) {
    const key = String(jid || '').split('@')[0].split(':')[0];
    if (!key) return () => {};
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

global.__MAYA_IS_BOT_OUTGOING__ = (jid, msgId, text) => {
    if (msgId && global.__MAYA_BOT_SENT_IDS__.has(msgId)) return true;
    // v8.0 U6 (§3) — fromMe ডট-কমান্ড কখনো JID-কাউন্টার ফলব্যাকে একা
    // ড্রপ হবে না। কাউন্টারটি ঐ চ্যাটে বটের যেকোনো সেন্ড in-flight
    // থাকলেই যেকোনো fromMe মেসেজকে সত্য বলে, তাই ওনার টাইপ করা কমান্ড
    // (যেমন অন্যের ইনবক্সে `.apk Snapseed`) বটের স্ট্যাটাস মেসেজের ঠিক
    // পরেই এলে চুপচাপ হারিয়ে যেত। text ডট-কমান্ড হলে কাউন্টার বাদ
    // যায় — id-ম্যাচ (ওপরে, প্রথমে) তখনো প্রযোজ্য, আর সিগনেচার-ম্যাচ
    // (isBotOwnOutgoing) আলাদা লেগ হিসেবে থাকে। text না দিলে
    // (presence ট্র্যাকিং) আগের আচরণই থাকে। গার্ড মুছে ফেলা হয়নি —
    // শুধু সরু করা হয়েছে: id মিস হলে সেলফ-রিপ্লাই লুপের ঝুঁকি থাকে।
    // (ডট-কমান্ডের সংজ্ঞা main.js normalizeIncomingCommand-এর সঙ্গে
    // মিলিয়ে: '.' দিয়ে শুরু, '..' দিয়ে নয়।)
    if (typeof text === 'string') {
        const t = text.trim();
        if (t.startsWith('.') && !t.startsWith('..')) return false;
    }
    const key = String(jid || '').split('@')[0].split(':')[0];
    if (!key) return false;
    if ((global.__MAYA_BOT_INFLIGHT__.get(key) || 0) > 0) return true;
    // Fix 3.4 — sub-session in-flight keys are `${phone}:${bareJid}`
    // (see markInFlightSend in lib/sessionManager.js). The callers here
    // and in main.js do not pass a phone, so match any phone-prefixed key
    // for this JID. The msgId set above stays the precise check; this JID
    // counter is only the fallback for sends without a captured id.
    for (const [k, v] of global.__MAYA_BOT_INFLIGHT__) {
        if (v > 0 && k.endsWith(`:${key}`)) return true;
    }
    return false;
};

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function withTimeout(promise, ms = 4000, fallback = null) {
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

function safeRequireOpt(modPath, fallback = null) {
    try { return require(modPath); } catch (err) {
        if (err?.code !== 'MODULE_NOT_FOUND') {
            logEvent('MOD-WARN', `${modPath}: ${String(err?.message || 'err').slice(0, 60)}`, chalk.yellow);
        }
        return fallback;
    }
}

let persistentDataMod = safeRequireOpt('./lib/persistent_data', null);
try { persistentDataMod?.start?.(); } catch {}

// ==================================================
// ৩. সেশন ভল্ট গার্ড (স্ন্যাপশট রিস্টোর + ৪0১/৫00 অটো-হিলিং)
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

function purgeAllSessionArtifacts(reason = 'loggedOut') {
    try { fs.rmSync(SESSION_DIR, { recursive: true, force: true }); } catch {}
    try { if (fs.existsSync(CREDS_BAK_PATH)) fs.unlinkSync(CREDS_BAK_PATH); } catch {}
    try {
        if (fs.existsSync(SNAPSHOTS_DIR)) {
            for (const f of fs.readdirSync(SNAPSHOTS_DIR)) {
                if (/^creds/i.test(f)) {
                    try { fs.unlinkSync(path.join(SNAPSHOTS_DIR, f)); } catch {}
                }
            }
        }
    } catch {}
    // Item 2 — purge completeness must NEVER depend on the
    // recordSocketDisconnect side-channel: call both vault purges DIRECTLY.
    // This closes the blocked_account resurrection path (recordSocketDisconnect
    // is never called there) and the selfHealer/persistent_data load-failure
    // path (a null module simply no-ops via ?. and the other still runs).
    try { persistentDataMod?.purgeSessionBackup?.(reason); } catch {}
    try { selfHealerMod?.purgeCredsSnapshots?.(reason); } catch {}
    // Item 2 — 401 tombstone + SESSION_ID env removal, so dead creds can
    // never be re-seeded on the next process restart.
    try {
        fs.mkdirSync(path.join(process.cwd(), 'data'), { recursive: true });
        atomicWriteFile(LOGGED_OUT_TOMBSTONE, JSON.stringify({ reason, at: new Date().toISOString() }));
    } catch {}
    try { delete process.env.SESSION_ID; } catch {}
    logEvent('SESSION', `Cleared auth & vault snapshots (${reason})`, chalk.yellow);
}

function backupHealthyCreds() {
    try {
        if (!fs.existsSync(CREDS_PATH)) return false;
        const raw = fs.readFileSync(CREDS_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (!isValidRegisteredCreds(parsed)) return false;
        // Item 2 — .prev.bak rotation (no longer only selfHealer's job):
        // keep the previous good snapshot before overwriting .bak.
        if (fs.existsSync(CREDS_BAK_PATH)) {
            try {
                const prevRaw = fs.readFileSync(CREDS_BAK_PATH, 'utf8');
                if (isValidRegisteredCreds(JSON.parse(prevRaw))) {
                    atomicWriteFile(CREDS_PREV_BAK_PATH, prevRaw);
                }
            } catch {}
        }
        atomicWriteFile(CREDS_BAK_PATH, raw);
        return true;
    } catch {
        return false;
    }
}

function quarantineCorruptFile(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = `${filePath}.corrupt-${stamp}`;
    try { fs.renameSync(filePath, dest); return dest; } catch { return null; }
}

function tryRestoreCredsFromBackup() {
    // Item 2 — live-valid guard: never overwrite living valid creds with an
    // older snapshot. This also makes the 500 badSession path safe.
    if (fs.existsSync(CREDS_PATH)) {
        try {
            const liveRaw = fs.readFileSync(CREDS_PATH, 'utf8');
            if (isValidRegisteredCreds(JSON.parse(liveRaw))) {
                logEvent('SESSION', 'Live creds.json still valid — skipping snapshot restore', chalk.green);
                return false;
            }
        } catch {}
    }
    for (const candidate of [CREDS_BAK_PATH, CREDS_PREV_BAK_PATH]) {
        if (!fs.existsSync(candidate)) continue;
        try {
            const raw = fs.readFileSync(candidate, 'utf8');
            const parsed = JSON.parse(raw);
            if (isValidRegisteredCreds(parsed)) {
                const vaultMtime = fs.statSync(candidate).mtimeMs;
                atomicWriteFile(CREDS_PATH, raw);
                logEvent('SESSION', `Restored valid creds.json from snapshot vault (${path.basename(candidate)}, vault mtime ${new Date(vaultMtime).toISOString()})`, chalk.green);
                return true;
            }
            quarantineCorruptFile(candidate);
        } catch {
            quarantineCorruptFile(candidate);
        }
    }
    return false;
}

function ensureCleanOrRestoredSession() {
    if (fs.existsSync(CREDS_PATH)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(CREDS_PATH, 'utf8'));
            // Item 2 — boot validity gate now EQUALS isValidRegisteredCreds
            // (registered === true && me?.id && noiseKey && signedIdentityKey).
            if (isValidRegisteredCreds(parsed)) return;
        } catch {}
        // B2 — restore BEFORE unlink, and never delete: a corrupt live file
        // is quarantined to .corrupt-<ts> (forensics), then .bak restores.
        try { quarantineCorruptFile(CREDS_PATH); } catch {}
    }

    if (tryRestoreCredsFromBackup()) return;

    if (fs.existsSync(SESSION_DIR)) {
        try {
            const files = fs.readdirSync(SESSION_DIR);
            if (files.length > 0) {
                fs.rmSync(SESSION_DIR, { recursive: true, force: true });
                fs.mkdirSync(SESSION_DIR, { recursive: true });
                logEvent('SESSION', `Cleaned ${files.length} stale files for fresh pairing`, chalk.yellow);
            }
        } catch {}
    }
}

ensureCleanOrRestoredSession();

// ==================================================
// ৪. অপটিমাইজার, মাল্টি-সেশন ও কোর মডিউল লোডিং
// ==================================================
const systemOptimizer = safeRequireOpt('./lib/systemOptimizer', null);
const hardwareScanner = safeRequireOpt('./lib/hardwareScanner', null);
// Stage 3 Phase A (A1) — hardware profile (memoized inside mayaProfile;
// a profile failure can never break boot — see logMayaProfileOnce).
const mayaProfile = safeRequireOpt('./lib/mayaProfile', null);
function logMayaProfileOnce() {
    try {
        const rep = mayaProfile?.getProfileReport?.();
        if (!rep) return;
        logEvent('PROFILE', `Hardware profile: ${rep.profile} (RAM ${rep.ramTotalMb ?? '?'}MB • vCPU ${rep.vcpu ?? '?'} • Disk free ${rep.diskFreeMb ?? '?'}MB • source: ${rep.profileSource})`, chalk.cyan);
    } catch {}
}

// ITEM 5 — স্ক্যানারের আসল RAM / dynamic সেশন লিমিট (বুট ড্যাশবোর্ডের ফলব্যাক)।
function getScannerRamMb() {
    try {
        const v = hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    try {
        const v = systemOptimizer?.getEffectiveRamLimits?.()?.containerLimitMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    return Math.max(1, Math.round(require('os').totalmem() / (1024 * 1024)));
}
function getDynamicMaxSessions() {
    try {
        if (typeof sessionManager?.getMaxSessionsLimit === 'function') return sessionManager.getMaxSessionsLimit();
    } catch {}
    // B3 — fallback (sessionManager failed to load): the old RAM-only
    // formula is gone — it silently dropped the limit 14 -> 10 when the
    // delegate failed. Safe value = profile cap from the settings
    // features table (STANDARD 15), clamped to [2, 25]. This path only
    // feeds display numbers; admission itself needs sessionManager.
    const std = Number(settings.maya?.features?.maxSubSessions?.standard);
    return Number.isFinite(std) && std > 0 ? Math.max(2, Math.min(25, Math.floor(std))) : 15;
}
const chatQueueMod = safeRequireOpt('./lib/chatQueue', null);
// v8.0 U16 A1.8 — inbound-drop visibility (ড্রপ-কাউন্টার + সকেট-গ্যাপ)।
const inboundStatsMod = safeRequireOpt('./lib/inboundStats', null);
const memoryEngineMod = safeRequireOpt('./lib/memoryEngine', null);
const ownerAgentMod = safeRequireOpt('./lib/ownerAgent', null);
const styleLearnerMod = safeRequireOpt('./lib/styleLearner', null);
const userGroupLib = safeRequireOpt('./lib/index', null);
const buttonEngine = safeRequireOpt('./lib/buttonEngine', null);
const sessionManager = safeRequireOpt('./lib/sessionManager', null);
// B1 (Phase B) — session state machine (pure module; null if absent).
const sessionStateMod = safeRequireOpt('./lib/sessionState', null);
// D3-2 (Final Directive §3) — warm-up gate (pure module; null if absent).
const sessionWarmupMod = safeRequireOpt('./lib/sessionWarmup', null);
// D3-3 (Final Directive §3) — per-session desktop fingerprint (pure module; null if absent).
const sessionFingerprintMod = safeRequireOpt('./lib/sessionFingerprint', null);
// D3-4 (Final Directive §3) — session risk score, shadow-only (pure module; null if absent).
const sessionRiskMod = safeRequireOpt('./lib/sessionRisk', null);
// D3-6 (Final Directive §3) — tenant-scoped message store + socket lock (pure module; null if absent).
const mayaMessageStoreMod = safeRequireOpt('./lib/mayaMessageStore', null);
// D4-1 (Final Directive §4) — canonical deep unwrapper (pure module; null if absent).
const mayaUnwrapMod = safeRequireOpt('./lib/mayaUnwrap', null);
// B7 (Phase B) — pairing gate (pure module; null if absent).
const pairingGateMod = safeRequireOpt('./lib/pairingGate', null);
// B8 (Phase B) — account health + CAPPED gate (pure module; null if absent).
const accountHealthMod = safeRequireOpt('./lib/accountHealth', null);
// B2 (Phase B) — atomic auth wrapper (pure module; null if absent).
const atomicAuthMod = safeRequireOpt('./lib/atomicAuth', null);
// D3-1 (Final Directive §3) — false-401 quarantine + 3-snapshot rotation.
const authQuarantineMod = safeRequireOpt('./lib/authQuarantine', null);
// B4 (Phase B) — disconnect policy (pure module; null if absent).
const disconnectPolicyMod = safeRequireOpt('./lib/disconnectPolicy', null);
// B5 (Phase B) — restart debouncer (pure module; null if absent).
const restartDebouncerMod = safeRequireOpt('./lib/restartDebouncer', null);
const isAdminMod = safeRequireOpt('./lib/isAdmin', null);
// Stage 1 S10 — primary contact sync (contact search + .bc): per-tenant
// contactDirectory index. safeRequireOpt => null when the module is absent,
// so boot never fails on it; every call site below is try/catch-guarded.
const contactDirectoryMod = safeRequireOpt('./lib/contactDirectory', null);

if (systemOptimizer?.startOptimizer) {
    systemOptimizer.startOptimizer(settings.maya?.optimizer || {});
}

function getEffectiveRamCfg() {
    if (typeof systemOptimizer?.getEffectiveRamLimits === 'function') {
        return systemOptimizer.getEffectiveRamLimits();
    }
    // ITEM 5 — optimizer না থাকলে স্ক্যানারের আসল RAM থেকে: soft 80%, crit 90%।
    const container = getScannerRamMb();
    const opt = settings.maya?.optimizer || {};
    const soft = Number(opt.ramSoftLimitMb);
    const critical = Number(opt.ramCriticalLimitMb);
    const softMb = (Number.isFinite(soft) && soft > 0 && soft < container) ? Math.round(soft) : Math.round(container * 0.80);
    const critMb = (Number.isFinite(critical) && critical > 0 && critical < container && critical > softMb) ? Math.round(critical) : Math.round(container * 0.90);
    return { containerLimitMb: container, softLimitMb: softMb, criticalLimitMb: critMb };
}

const store = require('./lib/lightweight_store');
const { resolveWaVersion, clearMemoryCache: clearWaVersionMemoryCache } = require('./lib/waVersion');
const { smsg } = require('./lib/myfunc');
const mayaCore = require('./lib/mayaCore');
const {
    BOT_NAME,
    OWNER_NAME,
    OWNER_WEBSITE,
    flushAllPendingSaves,
    repairDataVault,
    safeSend,
    isDeliveredSendResult,
    buildPremiumRichCard,
    getDhakaTimeInfo,
    syncUltraEngines
} = mayaCore;

try {
    const vRep = repairDataVault?.();
    if (vRep?.repaired > 0) {
        logEvent('VAULT', `Auto-repaired ${vRep.repaired} corrupt JSON file(s)`, chalk.green);
    }
} catch {}

const selfHealerMod = safeRequireOpt('./lib/selfHealer', {});
const {
    initSelfHealer = () => {},
    recordSocketActivity = () => {},
    recordSocketDisconnect = () => {},
    getHealerStatus = () => ({ healthScore: 100 })
} = selfHealerMod;

const mainMod = require('./main');
const { handleMessages, handleGroupParticipantUpdate, handleStatus } = mainMod;
// HOTFIX: in-process soft .restart — index.js owns the socket + reconnect,
// main.js owns the .restart command. The hook lets triggerGracefulRestart()
// (main.js) ask index.js to close the socket and reconnect in-process
// instead of process.exit(1). Registered here (not in main.js) to avoid a
// circular require; the hook body runs only after module load, so the `let`
// bindings below (activeSock, ...) are initialized by then.
try {
    mainMod.setSoftRestartHook?.(() => {
        try { cleanupOldSocket(activeSock); } catch {}
        activeSock = null;
        // B5 — flag sync: a deliberate soft restart re-arms restartability.
        shouldRestartPrimary = true;
        try { restartDebouncerMod?.markSessionActive?.('root'); } catch {}
        scheduleReconnect('soft_restart', { fast: true });
    });
} catch {}
const callBlockerMod = safeRequireOpt('./lib/callBlocker', {});
const handleIncomingCall = callBlockerMod?.handleIncomingCall || (async () => false);
const schedulerMod = safeRequireOpt('./lib/scheduler', {});
const { startScheduler = () => {}, stopScheduler = () => {} } = schedulerMod;

try { syncUltraEngines?.(true); } catch {}
try { store.readFromFile(); } catch {}

function scrubAndTrimStoreContacts() {
    try {
        if (!store?.contacts) return;
        const keys = Object.keys(store.contacts);
        if (typeof settings.isBlockedSudoJid === 'function') {
            for (const jid of keys) {
                const lid = store.contacts[jid]?.lid || '';
                if (settings.isBlockedSudoJid(jid, lid)) delete store.contacts[jid];
            }
        }
        const remaining = Object.keys(store.contacts);
        if (remaining.length > MAX_STORE_CONTACTS) {
            for (let i = 0; i < remaining.length - MAX_STORE_CONTACTS; i++) {
                delete store.contacts[remaining[i]];
            }
        }
    } catch {}
}
scrubAndTrimStoreContacts();

const storeInterval = setInterval(() => {
    try { store.writeToFile(); } catch {}
}, settings.storeWriteInterval || 30000);
if (storeInterval.unref) storeInterval.unref();

const toEnDigits = (s = '') => String(s || '').replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] || d);
const normalizePhoneSafe = (n) => {
    const eng = toEnDigits(n);
    return typeof settings.normalizePhone === 'function'
        ? settings.normalizePhone(eng)
        : eng.replace(/\D/g, '');
};

// D2 (H4) — no hardcoded root number here any more: the only source is
// settings (env-first, one default fallback in settings.js). Empty string
// when settings failed to load — uses below guard on truthiness.
const ROOT_OWNER_NUM = String(settings.rootSuperOwner || settings.ownerNumber || '').replace(/\D/g, '');

// U1-6 (W1) — mayaErrorReporter wiring (three-upgrades-plan.md §2.2):
// safeRequireOpt + setSockGetter + setSenders; লোড ব্যর্থ হলে null —
// reporter ছাড়া বুট আগের মতোই চলে (fail-OPEN)। টার্গেট সবসময়
// settings-রুট-JID (ROOT_OWNER_NUM); transport জীবিত primary sock
// (activeSock — getter, তাই বুট-সময়ে null থাকলেও send-সময়ে ঠিক sock
// পাওয়া যায়; sender-রাও send-সময়ে activeSock পড়ে)। main.js U1-5-এর
// sender-স্টাইলই পুনঃব্যবহার: sendInteractiveCard -> safeSend ফলব্যাক,
// বাটন সর্বোচ্চ 2টি (.dash + .heal logs)। Send-loop গার্ড (R1):
// senders কখনো report()/execMod() ডাকে না (যাচাই করা)।
const mayaErrorReporterMod = safeRequireOpt('./lib/mayaErrorReporter', null);
// D1-2 (§1, Q3-modified): ভুল .env রুট-গার্ডের one-shot Self-Chat
// অ্যালার্ট — primary open-এ takeEnvRootAlert() দিয়ে একবারই পাঠানো হয়।
const superOwnerLockMod = safeRequireOpt('./lib/superOwnerLock', null);
try {
    if (mayaErrorReporterMod && typeof mayaErrorReporterMod.setSockGetter === 'function') {
        mayaErrorReporterMod.setSockGetter(() => activeSock);
    }
    if (mayaErrorReporterMod && typeof mayaErrorReporterMod.setSenders === 'function') {
        mayaErrorReporterMod.setSenders({
            // কার্ড: sendInteractiveCard (boot-card প্যাটার্ন); ব্যর্থ হলে
            // throw — reporter নিজে sendText-ফলব্যাকে যায় (R6)।
            sendCard: async (card) => {
                const s = activeSock;
                const target = ROOT_OWNER_NUM ? `${ROOT_OWNER_NUM}@s.whatsapp.net` : '';
                if (!s || !target) throw new Error('reporter: no transport/target');
                const body = String(card || '');
                if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                    await buttonEngine.sendInteractiveCard(s, target, {
                        body,
                        headerTitle: 'Ishak Ai • এরর রিপোর্ট',
                        headerSubtitle: '🔧 স্মার্ট কনসোল',
                        headerType: 'image',
                        buttons: [
                            { text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ', id: '.dash', type: 'quick_reply' },
                            { text: '🩺 ʜᴇᴀʟ ʟᴏɢꜱ', id: '.heal logs', type: 'quick_reply' }
                        ]
                    });
                    return;
                }
                await safeSend(s, target, { text: body });
            },
            // Plain-ফলব্যাক: safeSend (DLP + outbox পথ)।
            sendText: async (card) => {
                const s = activeSock;
                const target = ROOT_OWNER_NUM ? `${ROOT_OWNER_NUM}@s.whatsapp.net` : '';
                if (!s || !target) throw new Error('reporter: no transport/target');
                await safeSend(s, target, { text: String(card || '') });
            }
        });
    }
} catch {}

function getLiveAIKeyCounts() {
    let g = 0, q = 0, or = 0;
    try {
        if (typeof settings.getAIKeys === 'function') {
            const k = settings.getAIKeys(true);
            g = Array.isArray(k?.geminiKeys) ? k.geminiKeys.length : 0;
            q = Array.isArray(k?.groqKeys) ? k.groqKeys.length : 0;
            or = Array.isArray(k?.openrouterKeys) ? k.openrouterKeys.length : 0;
        }
    } catch {}
    if (!g && typeof mayaCore.getKeysByFamily === 'function') g = mayaCore.getKeysByFamily('gemini', true).length;
    if (!q && typeof mayaCore.getKeysByFamily === 'function') q = mayaCore.getKeysByFamily('groq', true).length;
    if (!or && typeof mayaCore.getKeysByFamily === 'function') or = mayaCore.getKeysByFamily('openrouter', true).length;
    return { g, q, or };
}

function getSafeVvStats() {
    if (typeof viewOnceVault?.getVaultStats === 'function') {
        try { return viewOnceVault.getVaultStats(); } catch {}
    }
    const sz = global.__MAYA_VV_VAULT__ instanceof Map ? global.__MAYA_VV_VAULT__.size : 0;
    return { totalEntries: sz, diskReadyCount: 0, diskMb: 0, autoForward: false };
}

function isProtectedOwnerCall(callerJid = '') {
    if (!callerJid) return false;
    try {
        if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(callerJid, callerJid)) return true;
        if (typeof settings.isOwnerJid === 'function' && settings.isOwnerJid(callerJid, callerJid)) return true;
        if (typeof settings.isSessionOwnerJid === 'function' && settings.isSessionOwnerJid(callerJid, callerJid)) return true;
        if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function' && global.__PRIME_IS_DYNAMIC_OWNER__(callerJid, callerJid)) return true;
    } catch {}
    const phone = normalizePhoneSafe(callerJid);
    const sessPhone = global.__MAYA_SESSION_OWNER__?.phone || '';
    return Boolean(phone && ((ROOT_OWNER_NUM && phone === ROOT_OWNER_NUM) || (sessPhone && phone === sessPhone)));
}

global.botname = settings.botName || 'Ishak Ai';
global.themeemoji = '⚡';

const useQrMode = process.env.USE_QR === 'true' || process.argv.includes('--qr');
const pairingCode = !useQrMode;
const useMobile = process.argv.includes('--mobile');

// ==================================================
// ৫. জিরো-ডিপেন্ডেন্সি ক্লাউড হেলথ সার্ভার (ঐচ্ছিক: PORT সেট থাকলে)
// ==================================================
function startOptionalHealthServer() {
    const rawPort = process.env.PORT || (process.env.ENABLE_HEALTH_SERVER === 'true' ? '3000' : '');
    const port = Number(rawPort);
    if (!Number.isFinite(port) || port <= 0 || healthServer) return;

    try {
        healthServer = http.createServer((req, res) => {
            if (req.url === '/' || req.url === '/health' || req.url === '/status') {
                const { containerLimitMb } = getEffectiveRamCfg();
                // Item 1c — rich health fields (ADDITIVE ONLY: every existing
                // field below is untouched). Any failure here degrades to
                // safe fallbacks so the probe can never break liveness.
                // Status is 'degraded' (still HTTP 200, never 503) only when
                // the socket is fully closed or the process is shutting down;
                // 'connecting' during boot still reports 'ok' (liveness).
                let healthExtra = {};
                let healthStatus = 'ok';
                try {
                    const uptimeSec = Math.floor(process.uptime());
                    const primaryOnline = Boolean(activeSock?.user);
                    let subCount = 0;
                    let maxSessions = null;
                    try {
                        const stats = sessionManager?.getSessionManagerStats?.();
                        if (stats && Number.isFinite(stats.subCount)) subCount = stats.subCount;
                        if (stats && Number.isFinite(stats.maxSessions)) maxSessions = stats.maxSessions;
                    } catch {}
                    // B1 (Q11) — per-session list in /health (additive only).
                    try {
                        const snap = sessionManager?.getSessionsSnapshot?.();
                        if (Array.isArray(snap)) healthExtra.subSessions = snap;
                    } catch {}
                    // B8 (Phase B) — account health snapshot in /health
                    // (additive only; safe aggregates, never raw payloads).
                    try {
                        const hs = accountHealthMod?.getHealthSnapshot?.('root');
                        if (hs) healthExtra.accountHealth = hs;
                    } catch {}
                    if (maxSessions == null) {
                        try { const m = sessionManager?.getMaxSessionsLimit?.(); if (Number.isFinite(m)) maxSessions = m; } catch {}
                    }
                    const rssMb = getRssMb();
                    const heapUsedMb = Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
                    let snap = null;
                    try { snap = hardwareScanner?.getHardwareSnapshot?.() || null; } catch {}
                    const socketState = primaryOnline ? 'open' : (isShuttingDown ? 'closing' : (isStarting ? 'connecting' : 'closed'));
                    if (socketState === 'closed' || socketState === 'closing') healthStatus = 'degraded';
                    healthExtra = {
                        uptime: uptimeSec,
                        socketState,
                        activeSessions: (primaryOnline ? 1 : 0) + subCount,
                        maxSessions,
                        memoryMB: {
                            rssMb,
                            heapUsedMb,
                            limitMb: containerLimitMb,
                            pct: containerLimitMb ? Math.round((rssMb / containerLimitMb) * 100) : null
                        },
                        cpuQuota: snap
                            ? { vcpu: snap.vcpu ?? null, unlimited: Boolean(snap.vcpuUnlimited), source: snap.vcpuSource || 'unknown' }
                            : { vcpu: null, unlimited: true, source: 'unknown' },
                        disk: snap
                            ? { freeMb: snap.diskFreeMb ?? null, freePct: snap.diskFreePct ?? null }
                            : { freeMb: null, freePct: null }
                    };
                    // Stage 3 Phase A (A1) — profile fields (ADDITIVE ONLY).
                    try {
                        const profRep = mayaProfile?.getProfileReport?.() || null;
                        if (profRep) {
                            healthExtra.profile = profRep.profile;
                            healthExtra.profileCaps = {
                                maxSubSessions: profRep.caps.maxSubSessions,
                                maxTrackedGroups: profRep.caps.maxTrackedGroups,
                                messageStoreCap: profRep.caps.messageStoreCap,
                                groupMetadataTtlMs: profRep.caps.groupMetadataTtlMs,
                                stickerQueueMax: profRep.caps.stickerQueueMax,
                                stickerConcurrency: profRep.caps.stickerConcurrency
                            };
                            healthExtra.profileSource = profRep.profileSource;
                        }
                    } catch {}
                    // U1-7 (W3 — U1-6-এ মিস হওয়া) — /health-এ additive
                    // `reporter:` ফিল্ড: শুধু safe aggregate (counts);
                    // ledger-পাথ, per-signature state, droppedCounts বা
                    // raw error-text কখনো নয় (R2: /health-mask)।
                    // reporter না থাকলে / stats ব্যর্থ হলে ফিল্ড বাদ যায়
                    // — /health কখনো ভাঙে না।
                    try {
                        const rs = mayaErrorReporterMod?.getReporterStats?.();
                        if (rs) {
                            const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
                            healthExtra.reporter = {
                                sent: n(rs.sent),
                                queued: n(rs.queued),
                                deduped: n(rs.deduped),
                                dropped: n(rs.dropped),
                                summaries: n(rs.summaries),
                                queueLength: n(rs.queueLength),
                                ledgerEntries: n(rs.ledgerEntries),
                                hasSenders: Boolean(rs.hasSenders)
                            };
                        }
                    } catch {}
                    // D6-1 (§6, Q19) — /health `viewOnce:` field: safe
                    // aggregates only (counts + rates, 24h window); no
                    // keys, URLs, JIDs or captions ever leave the process.
                    try {
                        const vd = viewOnceVault?.getViewOnceDiagnostics?.();
                        if (vd) {
                            healthExtra.viewOnce = {
                                total: vd.total,
                                mediaKeyRate: vd.mediaKeyRate,
                                directPathRate: vd.directPathRate,
                                withNeither: vd.withNeither,
                                windowHours: vd.windowHours,
                                windowsCompleted: vd.windowsCompleted
                            };
                        }
                    } catch {}
                } catch {}
                const payload = JSON.stringify({
                    status: healthStatus,
                    ok: true,
                    service: `${settings.botName || 'Ishak Ai'} - ${BOT_NAME}`,
                    version: String(settings.version || '2.2.0-ULTRA').replace(/^v/i, ''),
                    online: Boolean(activeSock?.user),
                    uptimeSec: Math.floor(process.uptime()),
                    rssMb: getRssMb(),
                    limitMb: containerLimitMb,
                    vvVault: getSafeVvStats().diskReadyCount,
                    ...healthExtra
                });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(payload);
                return;
            }
            res.writeHead(404);
            res.end('Not Found');
        });
        healthServer.listen(port, '0.0.0.0', () => {
            logEvent('HEALTH', `HTTP health probe ready on :${port}/health`, chalk.green);
        });
        // Port taken (or any listen error): log and CONTINUE without a probe
        // — never crash the bot over the health endpoint. healthServer is
        // nulled so a later startOptionalHealthServer() call may retry.
        healthServer.on('error', (err) => {
            logEvent('HEALTH', `Health probe listen failed (${err?.message || err}) — continuing without probe`, chalk.yellow);
            healthServer = null;
        });
        if (healthServer.unref) healthServer.unref();
    } catch {
        healthServer = null;
    }
}
// NOTE: startOptionalHealthServer() is called once near the top of this file
// (before the lock handover); the guard above makes a second call a no-op.

// ==================================================
// ৬. স্মার্ট লগইন নম্বর প্রম্পট (বাংলা ডিজিট সাপোর্টসহ)
// ==================================================
// Fix 2 (Item 4): NO silent fallback to the root owner number anymore.
// Returns { ok: true, number } on success, { ok: false, error } on any
// failure (invalid env number, non-interactive shell, bad typed input,
// prompt timeout). The caller must stop boot on { ok: false }.
function askPairingNumberSmart(timeoutMs = PAIRING_PROMPT_MS) {
    const envPairingRaw = String(process.env.PAIRING_NUMBER || process.env.LOGIN_NUMBER || '').trim();
    const envPairingNum = normalizePhoneSafe(envPairingRaw);
    if (envPairingRaw) {
        if (envPairingNum && PhoneNumber('+' + envPairingNum).isValid()) {
            logEvent('PAIRING', `Using env PAIRING_NUMBER: +${envPairingNum}`, chalk.cyan);
            return Promise.resolve({ ok: true, number: envPairingNum });
        }
        return Promise.resolve({ ok: false, error: 'PAIRING_NUMBER / LOGIN_NUMBER is set but not a valid WhatsApp number — fix it or unset it, then try again, or start with --qr.' });
    }

    if (!process.stdin || process.stdin.destroyed || process.stdin.readableEnded) {
        return Promise.resolve({ ok: false, error: 'Non-interactive shell and no valid PAIRING_NUMBER set — set PAIRING_NUMBER env, or start with --qr to pair.' });
    }

    const waitSec = Math.round(timeoutMs / 1000);
    printPairingPromptBox(waitSec);

    return new Promise((resolve) => {
        let done = false;
        let rl = null;

        const finish = (rawVal, timedOut = false) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { rl?.close(); } catch {}
            const cleaned = normalizePhoneSafe(rawVal);
            if (!timedOut && cleaned && PhoneNumber('+' + cleaned).isValid()) {
                logEvent('PAIRING', `Selected login number: +${cleaned}`, chalk.green);
                resolve({ ok: true, number: cleaned });
            } else if (timedOut) {
                console.log('');
                logEvent('PAIRING', `Timeout (${waitSec}s) — no valid number entered`, chalk.yellow);
                resolve({ ok: false, error: `Pairing timed out after ${waitSec}s with no valid number — try again, or start with --qr.` });
            } else {
                logEvent('PAIRING', 'Invalid number format — pairing cancelled', chalk.yellow);
                resolve({ ok: false, error: 'Invalid WhatsApp number format — try again with a valid number, or start with --qr.' });
            }
        };

        const timer = setTimeout(() => finish('', true), timeoutMs);
        if (timer.unref) timer.unref();

        try {
            rl = readline.createInterface({ input: process.stdin, output: process.stdout });
            rl.on('close', () => finish('', false));
            rl.on('error', () => finish('', false));
            rl.question(chalk.greenBright(`  > WhatsApp Number (${waitSec}s): `), (ans) => finish(ans, false));
        } catch {
            finish('', false);
        }
    });
}

// ==================================================
// ৭. সিঙ্গেল-ফ্লাইট রিকানেক্ট ও Cgroup-অ্যাওয়্যার ক্যাশ রক্ষণাবেক্ষণ
// ==================================================
let activeSock = null;
let activeCredsChain = Promise.resolve();
let isStarting = false;
let isShuttingDown = false;
let bootAnimPlayed = false;
let reconnectTimer = null;
// B5 — stop means never restart (gracefulShutdown sets it false).
let shouldRestartPrimary = true;
// B6 — STARTING-stuck autoFail (opt-in): set by _checkPrimaryStartingStuck;
// the close handler then skips reconnects until a process restart.
let primaryStartingStuckFailed = false;
// D3-1 — consecutive primary 401s since the last clean open (false-401
// streak; reset on 'open', purge only at maxFalse401s).
let primaryFalse401Count = 0;
let subBootTimer = null;
let credsBackupTimer = null;
let reconnectAttempts = 0;
let conflictAttempts = 0;
let lastConflictAt = 0;
let badSessionAttempts = 0;
// 405-recovery — consecutive 405 closes since the last clean open
// (reset on 'open'; at 3 the socket halts + notifies instead of
// looping forever on a stale WA version).
let consecutive405Count = 0;
let lastConnectNoticeAt = 0;
let lastHealthyBackupAt = 0;
let pairingWindowUntil = 0;

const msgRetryCounterCache = new NodeCache({
    // B10 (Phase B) — retry-counter TTL 3600s (Q6 table), from settings.
    stdTTL: Number(settings.maya?.socket?.msgRetryCacheTtlSec) || 3600,
    checkperiod: 60,
    maxKeys: 100,
    useClones: false
});

// Fix 8 (Item 4) — evicting retry cache + flush protection + heal hook।
// node-cache 5.x-এর যাচাই করা আচরণ: maxKeys পূর্ণ হলে set() false ফেরত দেয় না,
// ECACHEFULL (errorcode/name) throw করে — এমনকি আগের key আপডেট করলেও। getTtl(key)
// লাইভ key-এর জন্য absolute expiry (ms) দেয়, মেয়াদোত্তীর্ণ/অনুপস্থিত key-এর জন্য
// undefined দেয়; keys() মেয়াদোত্তীর্ণ কিন্তু এখনো sweep হয়নি এমন key-ও ফেরত দেয়,
// তাই লাইভ-গণনা getTtl() দিয়ে করতে হয়। Baileys এই ক্যাশ অবজেক্টের set/get-ই
// ডাকে, তাই interception ক্যাশ-অবজেক্ট স্তরে (instance set override) — Baileys-এ
// কোনো পরিবর্তন নেই। eviction groupMetaCache-এর LRU প্যাটার্ন অনুসরণ করে:
// প্রথমে মেয়াদোত্তীর্ণ key মুছে, তারপরও ভরা থাকলে সবচেয়ে পুরনো (প্রথমে বসানো) key।
let lastRetryCacheFullLogAt = 0;
function logRetryCacheFullThrottled() {
    const now = Date.now();
    if (now - lastRetryCacheFullLogAt < RETRY_CACHE_FULL_LOG_THROTTLE_MS) return;
    lastRetryCacheFullLogAt = now;
    logEvent('CACHE', 'msgRetryCounterCache full — evicting oldest key', chalk.yellow);
}
function pruneExpiredRetryKeys(cache) {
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
function countLiveRetryKeys(cache) {
    let n = 0;
    try {
        for (const k of cache.keys()) {
            if (cache.getTtl(k) !== undefined) n++;
        }
    } catch {}
    return n;
}
const _retryCacheOrigSet = msgRetryCounterCache.set.bind(msgRetryCounterCache);
msgRetryCounterCache.set = function (key, value, ttl) {
    try {
        return _retryCacheOrigSet(key, value, ttl);
    } catch (err) {
        if (err?.errorcode !== 'ECACHEFULL' && err?.name !== 'ECACHEFULL') throw err;
        logRetryCacheFullThrottled();
        pruneExpiredRetryKeys(msgRetryCounterCache);
        try {
            return _retryCacheOrigSet(key, value, ttl);
        } catch {}
        const keys = msgRetryCounterCache.keys();
        if (!keys.length) throw err;
        try { msgRetryCounterCache.del(keys[0]); } catch {}
        return _retryCacheOrigSet(key, value, ttl);
    }
};
function isPrimarySocketLive() {
    // connecting: বুট চলছে; open: সকেটে user আছে।
    return Boolean(isStarting || activeSock?.user);
}
function isPrimaryRetryActive() {
    return countLiveRetryKeys(msgRetryCounterCache) > 0;
}

const groupMetaCache = new Map();
const processedMsgIds = new Set();
const antiCallNotified = new Set();

function getCachedGroupMetaLru(jid) {
    const hit = groupMetaCache.get(jid);
    if (!hit) return undefined;
    if (Date.now() - hit.ts >= GROUP_META_TTL_MS) {
        groupMetaCache.delete(jid);
        return undefined;
    }
    groupMetaCache.delete(jid);
    groupMetaCache.set(jid, hit);
    return hit.meta;
}

function setCachedGroupMetaLru(jid, meta) {
    if (!jid || !meta) return;
    if (groupMetaCache.has(jid)) groupMetaCache.delete(jid);
    groupMetaCache.set(jid, { meta, ts: Date.now() });
    while (groupMetaCache.size > MAX_GROUP_META_CACHE) {
        groupMetaCache.delete(groupMetaCache.keys().next().value);
    }
}

function flushSocketCaches() {
    // Fix 8 — সকেট connecting/open + retry সক্রিয় থাকলে পুরো flush নয়: শুধু
    // মেয়াদোত্তীর্ণ key মুছো, লাইভ retry counter বাঁচাও। পুরো flushAll() শুধু
    // শাটডাউন/close-এ (isShuttingDown) বা retry নিষ্ক্রিয় থাকলে।
    if (!isShuttingDown && isPrimarySocketLive() && isPrimaryRetryActive()) {
        pruneExpiredRetryKeys(msgRetryCounterCache);
    } else {
        try { msgRetryCounterCache.flushAll(); } catch {}
    }
    processedMsgIds.clear();
    antiCallNotified.clear();
    groupMetaCache.clear();
    if (global.__MAYA_BOT_SENT_IDS__.size > 100) global.__MAYA_BOT_SENT_IDS__.clear();
    try { viewOnceVault?.pruneVaultQuota?.(false); } catch {}
    scrubAndTrimStoreContacts();
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('indexSocketCaches', flushSocketCaches);
}

const cacheMaintenanceTimer = setInterval(() => {
    if (isShuttingDown) return;
    const now = Date.now();
    for (const [k, v] of groupMetaCache.entries()) {
        if (now - v.ts > GROUP_META_TTL_MS) groupMetaCache.delete(k);
    }
    try { viewOnceVault?.pruneVaultQuota?.(false); } catch {}

    const rss = getRssMb();
    const { softLimitMb, criticalLimitMb } = getEffectiveRamCfg();
    if (rss >= softLimitMb) {
        // Fix 8 — RAM-গার্ড ফ্লাশেও একই retry-সুরক্ষা: লাইভ retry থাকলে prune মাত্র।
        if (!isShuttingDown && isPrimarySocketLive() && isPrimaryRetryActive()) {
            pruneExpiredRetryKeys(msgRetryCounterCache);
        } else {
            try { msgRetryCounterCache.flushAll(); } catch {}
        }
        if (processedMsgIds.size > 50) processedMsgIds.clear();
        if (groupMetaCache.size > 6) groupMetaCache.clear();
        scrubAndTrimStoreContacts();
    }
    if (rss >= criticalLimitMb) {
        flushSocketCaches();
        try { if (typeof global.gc === 'function') global.gc(); } catch {}
    }
}, 60 * 1000);
if (cacheMaintenanceTimer.unref) cacheMaintenanceTimer.unref();

// Fix 8 (Item 4) — Fix 4-এর heal হুক রেজিস্ট্রেশন (প্রাইমারি ক্যাশ)।
// সীমাবদ্ধতা (সৎ নোট): msgRetryCounterCache-এর key হলো message ID, contact id নয় —
// তাই healed contact id দিয়ে একটি এন্ট্রি নিখুঁতভাবে বাছা যায় না। best effort:
// id-টি ধারণ করে এমন key মুছি + মেয়াদোত্তীর্ণ key prune করি; পুরো ক্যাশ কখনো
// flushAll() করি না। আগে রেজিস্টার করা হুক থাকলে চেইন করে তাকেও ডাকি, যাতে
// sessionManager.js-এর রেজিস্ট্রেশন লোড-অর্ডার নির্বিশেষে বেঁচে থাকে।
function flushPrimaryRetryCacheForId(cleanId) {
    const id = String(cleanId || '').trim();
    if (!id) return false;
    let deleted = false;
    try {
        for (const k of msgRetryCounterCache.keys()) {
            if (String(k).includes(id)) {
                try { if (msgRetryCounterCache.del(k)) deleted = true; } catch {}
            }
        }
    } catch {}
    pruneExpiredRetryKeys(msgRetryCounterCache);
    return deleted;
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
        if (flushPrimaryRetryCacheForId(cleanId)) flushed = true;
    } catch {}
    return flushed;
};
logEvent('CACHE', 'Retry-cache heal hook registered (primary)', chalk.gray);

function isDuplicateMessageId(id) {
    if (!id) return false;
    if (processedMsgIds.has(id)) return true;
    processedMsgIds.add(id);
    if (processedMsgIds.size > MAX_PROCESSED_IDS) {
        processedMsgIds.delete(processedMsgIds.values().next().value);
    }
    return false;
}

function getMessageEpochSec(mek) {
    const raw = mek?.messageTimestamp;
    if (!raw) return 0;
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'object' && Number.isFinite(raw.low)) return raw.low;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
}

function clearLifecycleTimers() {
    clearTimeout(subBootTimer); subBootTimer = null;
    clearTimeout(credsBackupTimer); credsBackupTimer = null;
}

function cleanupOldSocket(sock) {
    if (!sock) return;
    try { sock.ev?.removeAllListeners?.(); } catch {}
    try { sock.ws?.close?.(); } catch {}
}

// ফিক্সড: reconnectTimer কখনো .unref() করা হবে না, যাতে রিকানেক্টের আগেই Node এক্সিট না করে!
// B6 (Phase B) — primary STARTING-stuck check (Q2: LOG + NOTICE ONLY by
// default). autoFail=false NEVER marks FAILED; autoFail=true (opt-in)
// marks FAILED + sets primaryStartingStuckFailed (no-retry gate below).
function _checkPrimaryStartingStuck() {
    const knobs = settings?.maya?.session?.startingStuck || {};
    const thresholdCount = Number(knobs.thresholdCount) || 10;
    const thresholdMs = Number(knobs.thresholdMs) || 300000;
    const autoFail = knobs.autoFail === true;
    let chk = { stuck: false, reason: null, observations: 0, elapsedMs: 0, alreadyNotified: false, action: 'none' };
    try { chk = sessionStateMod?.checkStartingStuck?.('root', { thresholdCount, thresholdMs, autoFail }) || chk; } catch {}
    if (!chk.stuck || chk.alreadyNotified) return chk;
    try { sessionStateMod?.markStartingStuckNotified?.('root'); } catch {}
    const detail = chk.reason === 'count'
        ? `${chk.observations} consecutive STARTING observations (threshold ${thresholdCount})`
        : `${Math.round(chk.elapsedMs / 1000)}s in STARTING (threshold ${thresholdMs / 1000}s)`;
    if (chk.action === 'fail') {
        try { sessionStateMod?.setSessionState?.('root', 'FAILED', { startingStuck: true, reason: chk.reason }); } catch {}
        primaryStartingStuckFailed = true;
        logEvent('STARTING-STUCK', `Primary stuck in STARTING: ${detail} — autoFail ON: marked FAILED, no more reconnects.`, chalk.red);
    } else {
        logEvent('STARTING-STUCK', `Primary stuck in STARTING: ${detail} — autoFail OFF (default): log + notice only, reconnect continues.`, chalk.yellow);
    }
    try {
        const _p = mayaErrorReporterMod?.report?.({
            type: 'session',
            message: `প্রাইমারি সেশন STARTING-এ আটকে গেছে (${detail})${chk.action === 'fail' ? ' — autoFail অন থাকায় FAILED করা হয়েছে, আর রিকানেক্ট হবে না।' : ' — এখনো রিকানেক্ট চলছে।'}`,
            file: 'index.js',
            function: '_checkPrimaryStartingStuck',
            sessionLabel: 'primary'
        });
        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
    } catch {}
    return chk;
}

function scheduleReconnect(reason = 'closed', { fast = false, delayOverrideMs = null } = {}) {
    // B5 — shared shutdown: stop when EITHER flag says stopping.
    if (isShuttingDown || sessionManager?.isSessionManagerShuttingDown?.()) return;
    if (!shouldRestartPrimary) return;
    if (reason === 'zombie_socket' && Date.now() < pairingWindowUntil) return;

    const nextAttempts = fast ? 1 : Math.min(reconnectAttempts + 1, 7);
    const sess = settings?.maya?.session || {};
    const baseWaitMs = delayOverrideMs !== null
        ? delayOverrideMs
        : (fast ? (sess.fastReconnectMs ?? 1500)
        : Math.min((sess.reconnectBaseMs ?? 5000) * Math.pow(sess.reconnectFactor ?? 3, nextAttempts - 1), sess.reconnectCapMs ?? 45000));
    // Fix 3.7 — jitter the final wait (the delayOverrideMs path included):
    // sessionManager exports the shared helper; if it failed to load, the
    // un-jittered wait is used instead of breaking reconnects.
    const waitMs = typeof sessionManager?.jitteredDelay === 'function'
        ? sessionManager.jitteredDelay(baseWaitMs)
        : baseWaitMs;

    // B5 — one pending job per id ('root'); 'high' (401_repair) preempts
    // a pending slow timer. A dropped duplicate does NOT advance the
    // backoff counter.
    if (restartDebouncerMod?.scheduleRestart) {
        const res = restartDebouncerMod.scheduleRestart('root', () => { startPrimeMonirBot(); }, waitMs, { priority: reason === '401_repair' ? 'high' : 'normal' });
        if (!res.scheduled) {
            logEvent('RECONN', `${reason} -> restart already pending (${res.reason}), dropping duplicate`, chalk.gray);
            return;
        }
    } else {
        // Fallback when the module failed to load: old direct timer.
        if (reconnectTimer) return;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            startPrimeMonirBot();
        }, waitMs);
    }
    reconnectAttempts = nextAttempts;
    logEvent('RECONN', `${reason} -> retry #${reconnectAttempts} in ${(waitMs / 1000).toFixed(1)}s`, chalk.yellow);
}

initSelfHealer(() => activeSock, {
    onReconnectNeeded: () => scheduleReconnect('zombie_socket')
});

// Item 4 Fix 5 — thin wrapper over the shared resolver (lib/waVersion.js).
// Kept so the boot call site and its return contract (version array or
// undefined = Baileys bundled default) stay unchanged; the memory/disk
// cache, real-abort network fetch, stale-disk and pinned fallbacks, and
// the per-step logging all live in the shared module now.
async function resolveSafeBaileysVersion() {
    return resolveWaVersion({
        log: (line) => logEvent('WA-VER', line),
        settings
    });
}

function syncContactsToMemory(primeSock, contacts = []) {
    if (!Array.isArray(contacts) || !contacts.length) return;
    const storeContacts = store?.contacts;
    let storeCount = storeContacts ? Object.keys(storeContacts).length : 0;

    const slice = contacts.slice(0, 80);
    for (const contact of slice) {
        if (!contact?.id) continue;
        const id = primeSock.decodeJid(contact.id);
        if (!id || id.endsWith('@newsletter') || id === 'status@broadcast') continue;
        if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(id, contact.lid || '')) continue;

        const name = contact.name || contact.notify || contact.verifiedName || '';
        if (storeContacts) {
            const exists = Boolean(storeContacts[id]);
            if (exists || storeCount < MAX_STORE_CONTACTS) {
                storeContacts[id] = {
                    ...(storeContacts[id] || {}),
                    id,
                    lid: contact.lid || storeContacts[id]?.lid || '',
                    name: name || storeContacts[id]?.name || ''
                };
                if (!exists) storeCount += 1;
            }
        }
        if (memoryEngineMod?.ensureProfile && name && storeCount <= MAX_STORE_CONTACTS) {
            memoryEngineMod.ensureProfile(id, {
                savedName: contact.name || '',
                pushName: contact.notify || contact.verifiedName || ''
            });
        }
    }
}

async function sendOnlineBootCard(primeSock, { verClean, connectedNum, isRootSession, apiMode, aiCounts, totalOwners, rssMb, limitMb, vvStats }) {
    const botNumber = jidNormalizedUser(primeSock.user?.id || '');
    if (!botNumber) return;

    // ITEM 6 — brand-assets warm-up outcome is logged now (was a silent
    // catch {}: a 4000ms timeout left no trace in the logs).
    if (typeof buttonEngine?.ensureBrandAssetsReady === 'function') {
        try {
            let warmupTimer = null;
            const warmupTimeout = new Promise((resolve) => {
                warmupTimer = setTimeout(() => resolve('ITEM6_WARMUP_TIMEOUT'), 4000);
                if (warmupTimer.unref) warmupTimer.unref();
            });
            const warmupResult = await Promise.race([
                Promise.resolve(buttonEngine.ensureBrandAssetsReady())
                    .then(() => 'ok', (e) => `error:${e?.message || 'error'}`),
                warmupTimeout
            ]);
            if (warmupTimer) clearTimeout(warmupTimer);
            if (warmupResult === 'ITEM6_WARMUP_TIMEOUT') {
                logEvent('BOOT', 'Brand assets warm-up timed out after 4000ms — continuing with fallback banner', chalk.yellow);
            } else if (typeof warmupResult === 'string' && warmupResult.startsWith('error:')) {
                logEvent('BOOT', `Brand assets warm-up failed (${warmupResult.slice(6)}) — continuing with fallback banner`, chalk.yellow);
            }
        } catch (err) {
            logEvent('BOOT', `Brand assets warm-up skipped (${err?.message || 'unknown'}) — continuing with fallback banner`, chalk.yellow);
        }
    }

    const heal = getHealerStatus?.() || { healthScore: 100 };
    const th = buttonEngine?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const p = settings.prefix || '.';
    const gauge = buttonEngine?.buildProgressBar ? buttonEngine.buildProgressBar(rssMb, limitMb, 8) : `${rssMb}/${limitMb}MB`;

    // ITEM 6 — one formatting type per row (was bold + code + italic mixed
    // in a single row, which WhatsApp renders unreliably): labels plain,
    // values in `code` where they are values.
    // Stage 3 Phase A (A1) — one profile line on the boot card (additive).
    const bootProfile = (() => { try { return mayaProfile?.getProfileReport?.() || null; } catch { return null; } })();
    const bootProfileLine = bootProfile
        ? `${th.side} 🖥️ প্রোফাইল: \`${bootProfile.profile}\` (RAM \`${bootProfile.ramTotalMb ?? '?'}MB\` • vCPU \`${bootProfile.vcpu ?? '?'}\` • Disk free \`${bootProfile.diskFreeMb ?? '?'}MB\`)`
        : `${th.side} 🖥️ প্রোফাইল: \`?\``;
    const bootCardBody = [
        `${th.topLeft} ⚡ *${toSC(`${settings.botName || 'Ishak Ai'} v${verClean}`)}*`,
        `${th.side} 👑 রুট ওনার: ${OWNER_NAME} (\`+${ROOT_OWNER_NUM}\`)`,
        `${th.side} 📱 সেশন: \`+${connectedNum}\` (${isRootSession ? 'Tier-0 Root' : 'Tier-1 Session'})`,
        `${th.side} ⚡ ইঞ্জিন: \`${apiMode}\` | G:${aiCounts.g} Q:${aiCounts.q} OR:${aiCounts.or}`,
        `${th.side} 🩺 হেলথ: 🟢 ${heal.healthScore}/100 | RAM \`${gauge}\``,
        bootProfileLine,
        `${th.side} 👁️ ভল্ট: \`${vvStats.diskReadyCount} ফাইল\` (Auto-Save: \`${vvStats.autoForward ? 'ON' : 'OFF'}\`)`,
        `${th.side} 🛡️ অ্যাক্সেস: ${totalOwners} ওনার • ফায়ারওয়াল সক্রিয়`,
        `${th.side} 🕒 সময়: \`${getDhakaTimeInfo().formatted}\``,
        `${th.side} 🌐 পোর্টাল: ${OWNER_WEBSITE}`,
        th.bot
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            await buttonEngine.sendInteractiveCard(primeSock, botNumber, {
                body: bootCardBody,
                headerTitle: `${toSC(settings.botName || 'Ishak Ai')} • ONLINE`,
                headerSubtitle: `⚡ ${BOT_NAME} v${verClean} • READY`,
                headerType: 'image',
                useVerifiedQuote: true,
                // BUTTONS-PREMIUM (U16): max 3 quick_reply per card (WhatsApp's
                // reply-button shape — Nobita's 3-chip premium look); the 4th
                // action lives in the single_select drawer FIRST (the
                // settings/.play proven pattern). No ↩ prefix, no ALL-CAPS.
                buttons: [
                    { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '⚡ আরও কাজ', rows: [
                        { header: '', title: '🩺 ʜᴇᴀʟᴛʜ', description: 'স্ট্যাটাস দেখো', id: `${p}st` },
                        { header: '', title: '🚀 ᴘɪɴɢ', description: 'স্পিড চেক', id: `${p}p` },
                        { header: '', title: '📋 ᴍᴇɴᴜ', description: 'সব কমান্ড', id: `${p}m` }
                    ] }] },
                    { text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ', id: `${p}dash`, type: 'quick_reply' },
                    { text: '👁️ ᴠᴠ ᴠᴀᴜʟᴛ', id: `${p}vv status`, type: 'quick_reply' },
                    { text: '🌐 ꜱᴇꜱꜱɪᴏɴꜱ', id: `${p}bots`, type: 'quick_reply' }
                ]
            });
            return;
        } catch {}
    }

    await safeSend(primeSock, botNumber, {
        text: bootCardBody,
        contextInfo: buildPremiumRichCard('welcome')
    });
}

// ITEM 6d — রিকানেক্ট-পরবর্তী মিসড ডাইজেস্ট: কিউ খালি থাকলে কোনো DM
// নয় (dedup/no-spam); L2 P1+P3 — take-then-restore + শুধু নিশ্চিত
// ডেলিভারিতে (sent.key.id) কিউ চলে যায়। safeSend null ফেরে
// (retryable → outbox) বা {blocked:true} ফেরে (CAPPED গেট, throw
// ছাড়া) বা throw করে — তিন ক্ষেত্রেই snapshot restore হয়, digest
// পরের reconnect-এ আবার যাবে। take-এর পরে রেকর্ড হওয়া নতুন মিসড
// মেসেজ restore-এ merge হয় — clear-এ হারায় না। টার্গেট সবসময়
// ROOT_OWNER_NUM DM; sub-session 'open' এই ফাংশন ডাকে না
// (sessionManager.js-এ কোনো digest-ফ্লাশ নেই) — tenant-isolation।
// 'open' একই সকেটে একবারই ফায়ার করে — প্রতি reconnect-এ সর্বোচ্চ একবার।
async function sendMissedDigestOnReconnect(sock) {
    if (!sock?.user) return;
    // U1-6 (b) reconnect-flush (plan §2.2 W2): 'open'-এর পর queue-তে থাকা
    // রিপোর্ট-কার্ড পাঠানো — digest খালি হলেও flush চলবে (তাই শুরুতেই);
    // sender না থাকলে queue-তেই থাকে, flushQueue() কখনো throw করে না।
    try {
        const _f = mayaErrorReporterMod?.flushQueue?.();
        if (_f && typeof _f.catch === 'function') _f.catch(() => {});
    } catch {}
    // L2 P3 — take: snapshot নিয়ে কিউ খালি করো (build-এর আগেই)।
    let snapshot = null;
    let tookEntries = false;
    let text = '';
    try {
        if (typeof memoryEngineMod?.takeMissedDigestEntries === 'function') {
            snapshot = memoryEngineMod.takeMissedDigestEntries() || {};
            tookEntries = true;
            if (typeof memoryEngineMod?.buildMissedDigestFullText === 'function') {
                text = memoryEngineMod.buildMissedDigestFullText('reconnect', snapshot) || '';
            }
        } else if (typeof memoryEngineMod?.buildMissedDigestText === 'function') {
            text = memoryEngineMod.buildMissedDigestText('reconnect') || '';
        }
    } catch {}
    if (!text) {
        // খালি digest → শূন্য send; নেওয়া কিছু থাকলে ফেরত দাও।
        try { if (tookEntries && snapshot && typeof memoryEngineMod?.restoreMissedEntries === 'function') memoryEngineMod.restoreMissedEntries(snapshot); } catch {}
        return;
    }
    // L2 P1 — শুধু নিশ্চিত ডেলিভারিতে (sent.key.id) clear; নইলে restore।
    let delivered = false;
    try {
        const sent = await safeSend(sock, `${ROOT_OWNER_NUM}@s.whatsapp.net`, { text });
        delivered = typeof isDeliveredSendResult === 'function'
            ? isDeliveredSendResult(sent)
            : Boolean(sent && sent.key && sent.key.id);
    } catch (err) {
        delivered = false;
        try { console.warn('[missed-digest] reconnect DM ব্যর্থ — কিউ রাখা হলো:', String(err?.message || err).slice(0, 120)); } catch {}
    }
    if (delivered) {
        // take-পথে কিউ আগেই খালি হয়েছে; পুরনো peek-পথে এখানে clear।
        if (!tookEntries) { try { memoryEngineMod?.clearMissedDigest?.(); } catch {} }
        return;
    }
    try { console.warn('[missed-digest] reconnect DM ডেলিভার হয়নি — কিউ restore করা হলো'); } catch {}
    try { if (tookEntries && snapshot && typeof memoryEngineMod?.restoreMissedEntries === 'function') memoryEngineMod.restoreMissedEntries(snapshot); } catch {}
}

// ==================================================
// ৮. মেইন বুট ও ওয়েবসকেট ইঞ্জিন
// ==================================================
async function startPrimeMonirBot() {
    if (isStarting || isShuttingDown) return;
    isStarting = true;

    try {
        const verClean = String(settings.version || '2.2.0-ULTRA').replace(/^v/i, '');
        if (!bootAnimPlayed) {
            bootAnimPlayed = true;
            await playConsoleBootSequence(verClean);
        }
        logMayaProfileOnce();

        clearLifecycleTimers();
        if (activeSock) {
            cleanupOldSocket(activeSock);
            activeSock = null;
        }
        global.__MAYA_SESSION_OWNER__ = Object.freeze({ phone: '', lid: '', isRoot: false });
        try { sessionManager?.unregisterPrimarySession?.(); } catch {}
        msgRetryCounterCache.flushAll();

        try { buttonEngine?.ensureBrandAssetsReady?.().catch(() => {}); } catch {}

        const version = await resolveSafeBaileysVersion();
        const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
        const needsPairing = pairingCode && !state.creds.registered;

        const safeSaveCreds = () => {
            // B2 — saveCreds wrapped: lock -> save -> fsync -> read-back
            // verify -> .bak restore on failure (PB-2 honest limit: fsync
            // cannot go INSIDE Baileys' saveCreds — see lib/atomicAuth.js).
            activeCredsChain = activeCredsChain
                .then(() => {
                    if (atomicAuthMod?.saveCredsAtomic) {
                        return atomicAuthMod.saveCredsAtomic(saveCreds, CREDS_PATH, {
                            isValid: isValidRegisteredCreds,
                            onReport: (msg) => { try { logEvent('CREDS', `atomicAuth: ${msg}`, chalk.yellow); } catch {} }
                        }).catch(() => false);
                    }
                    return saveCreds();
                })
                .catch((err) => logEvent('CREDS', `Save warning: ${err?.message || 'err'}`, chalk.yellow));
            return activeCredsChain;
        };

        let pairingTargetNum = '';
        if (needsPairing) {
            if (useMobile) throw new Error('Cannot use pairing code with mobile api');
            const pairingRes = await askPairingNumberSmart(PAIRING_PROMPT_MS);
            if (!pairingRes || !pairingRes.ok) {
                logEvent('ERROR', pairingRes?.error || 'Pairing number not provided — boot stopped.', chalk.red);
                return;
            }
            pairingTargetNum = pairingRes.number;
            if (!pairingTargetNum || !PhoneNumber('+' + pairingTargetNum).isValid()) {
                logEvent('ERROR', `Invalid phone number (${pairingTargetNum || 'empty'})`, chalk.red);
                return;
            }
        }

        const socketOpts = {
            logger: SILENT_LOGGER,
            printQRInTerminal: !pairingCode,
            browser: (() => {
                // D3-3 — per-session desktop fingerprint (stable per
                // session, persisted in SESSION_DIR; desktop only).
                try {
                    if (settings?.maya?.session?.fingerprint?.enabled === false) return ['Mac OS', 'Chrome', '159.0.8154.34'];
                    return sessionFingerprintMod?.getSocketBrowser?.('root', { dir: SESSION_DIR }) || ['Mac OS', 'Chrome', '159.0.8154.34'];
                } catch { return ['Mac OS', 'Chrome', '159.0.8154.34']; }
            })(),
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, FATAL_LOGGER)
            },
            // B10 (Phase B) — socket opts from settings.maya.socket (Q6).
            markOnlineOnConnect: settings.maya?.socket?.markOnlineOnConnect === true,
            qrTimeout: Number(settings.maya?.socket?.qrTimeout) || 45000,
            generateHighQualityLinkPreview: Boolean(settings.maya?.sanitizer?.generateHighQualityLinkPreview),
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
            cachedGroupMetadata: async (jid) => getCachedGroupMetaLru(jid),
            getMessage: async (key) => {
                // D3-6 — tenant-scoped ring buffer first (decryption
                // retries), shared lightweight_store stays the fallback.
                try {
                    const hit = await mayaMessageStoreMod?.getMessage?.('root', key);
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
            msgRetryCounterCache,
            defaultQueryTimeoutMs: 45000,
            // B10 — connectTimeoutMs is the handshake timeout only; the
            // pairing code-entry window (PAIRING_VALID_WINDOW_MS, enforced
            // by pairingExpiryTimer) is untouched.
            connectTimeoutMs: Number(settings.maya?.socket?.connectTimeoutMs) || 30000,
            keepAliveIntervalMs: Number(settings.maya?.socket?.keepAliveIntervalMs) || 30000
        };
        if (version) socketOpts.version = version;

        const primeSock = makeWASocket(socketOpts);
        activeSock = primeSock;

        if (typeof primeSock.sendMessage === 'function') {
            const origSendMessage = primeSock.sendMessage.bind(primeSock);
            primeSock.sendMessage = async (jid, content, options = {}) => {
                const release = markInFlightSend(jid);
                let gotId = false;
                try {
                    const sent = await origSendMessage(jid, content, options);
                    if (sent?.key?.id) {
                        trackBotSentId(sent.key.id);
                        gotId = true;
                    }
                    return sent;
                } finally {
                    release(gotId);
                }
            };
        }

        if (typeof primeSock.relayMessage === 'function') {
            const origRelayMessage = primeSock.relayMessage.bind(primeSock);
            primeSock.relayMessage = async (jid, message, options = {}) => {
                let gotId = false;
                if (options?.messageId) {
                    trackBotSentId(options.messageId);
                    gotId = true;
                }
                const release = markInFlightSend(jid);
                try {
                    const resId = await origRelayMessage(jid, message, options);
                    if (typeof resId === 'string' && resId) {
                        trackBotSentId(resId);
                        gotId = true;
                    }
                    return resId;
                } finally {
                    release(gotId);
                }
            };
        }

        primeSock.store = store;
        primeSock.contacts = store.contacts || {};
        primeSock.isSubSession = false;

        primeSock.ev.on('creds.update', safeSaveCreds);
        store.bind(primeSock.ev);

        primeSock.decodeJid = (jid) => {
            if (!jid) return jid;
            if (/:\d+@/gi.test(jid)) {
                const decode = jidDecode(jid) || {};
                return (decode.user && decode.server) ? `${decode.user}@${decode.server}` : jid;
            }
            return jid;
        };

        primeSock.getName = (jid, withoutContact = false) => {
            const id = primeSock.decodeJid(jid || '');
            if (!id) return 'Unknown';
            withoutContact = primeSock.withoutContact || withoutContact;

            const safePhoneFallback = (rawId) => {
                if (rawId.includes('@lid') || rawId.endsWith('@g.us')) return rawId.split('@')[0];
                try {
                    const num = PhoneNumber('+' + rawId.replace(/@.+$/, '')).getNumber('international');
                    if (num) return num;
                } catch {}
                return rawId.split('@')[0];
            };

            if (id.endsWith('@g.us')) {
                return (async () => {
                    let v = store.contacts?.[id] || getCachedGroupMetaLru(id) || {};
                    if (!(v.name || v.subject)) {
                        const meta = await withTimeout(primeSock.groupMetadata(id), 5000, {});
                        if (meta?.id) setCachedGroupMetaLru(id, meta);
                        v = meta || {};
                    }
                    return v.name || v.subject || safePhoneFallback(id);
                })();
            }

            const v = id === '0@s.whatsapp.net'
                ? { id, name: 'WhatsApp' }
                : id === primeSock.decodeJid(primeSock.user?.id)
                    ? primeSock.user
                    : (store.contacts?.[id] || {});
            return (withoutContact ? '' : v?.name) || v?.subject || v?.verifiedName || safePhoneFallback(id);
        };

        primeSock.public = true;
        primeSock.serializeM = (m) => smsg(primeSock, m, store);

        // ইনকামিং মেসেজ + শ্যাডো-ইন্টারসেপ্ট View-Once ডিস্ক ক্যাপচার + Append শিল্ড
        // D4-5 — primary upsert handler behind the crash guard ('root'
        // session id; the inner try/catch stays as belt-and-braces).
        const _primeUpsertHandler = async (chatUpdate) => {
            try {
                if (activeSock !== primeSock) return;
                recordSocketActivity();
                const list = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : [];
                if (!list.length) return;

                const isAppend = chatUpdate?.type && chatUpdate.type !== 'notify';
                const nowSec = Math.floor(Date.now() / 1000);
                const nonStatus = [];

                for (const mek of list) {
                    // v8.0 U16 A1.8 — undecryptable inbound (decrypt fail /
                    // retry exhaustion): Baileys delivers a stub with no
                    // .message — the content never arrives, and the old
                    // code silently skipped it (MSk-র ".apk lite"
                    // 2026-12-03: লগে কোনো লাইনই ছিল না). Log it (chat
                    // JID + id + ts only — NO content, it never arrived)
                    // so a dropped command is visible instead of invisible.
                    if (!mek?.message) {
                        try {
                            inboundStatsMod?.recordDropped?.({ chatJid: mek?.key?.remoteJid || '', id: mek?.key?.id || '', type: chatUpdate?.type || '' });
                            logEvent('WARN', `[inbound] undecryptable message dropped type=${chatUpdate?.type || ''} chat=${mek?.key?.remoteJid || ''} id=${mek?.key?.id || ''}`, chalk.yellow);
                        } catch {}
                        continue;
                    }
                    const remoteJid = mek.key?.remoteJid || '';
                    if (remoteJid.endsWith('@newsletter')) continue;
                    // v8.0 U16 A1.8 — every inbound chat message that
                    // arrived (decrypted) counts toward the .dash line.
                    try { inboundStatsMod?.recordReceived?.(); } catch {}

                    const msgTs = getMessageEpochSec(mek);
                    const ageSec = msgTs > 0 ? Math.max(0, nowSec - msgTs) : 0;

                    // ধাপ ১: সবার আগে অক্ষত মেসেজ থেকে View-Once ডিস্ক ভল্ট ক্যাপচার
                    if (remoteJid !== 'status@broadcast' && (!isAppend || ageSec <= VV_APPEND_MAX_AGE_SEC)) {
                        cacheIncomingViewOnce(primeSock, mek);
                    }
                    // D3-6 — feed the tenant-scoped message store (best
                    // effort; the shared store stays the fallback).
                    try { mayaMessageStoreMod?.put?.('root', mek.key?.id, mek, { profile: settings.ramProfile || 'standard' }); } catch {}

                    // ওনারের লাইভ ম্যানুয়াল অ্যাক্টিভিটি ট্র্যাকিং
                    if (mek.key?.fromMe && !global.__MAYA_IS_BOT_OUTGOING__(remoteJid, mek.key?.id)) {
                        global.__MAYA_OWNER_PRESENCE__ = { status: 'active', at: Date.now() };
                    }

                    // ধাপ ২: রিকানেক্টের পুরোনো 'append' হিস্ট্রি মেসেজ কমান্ড হিসেবে চালানো বন্ধ
                    if (isAppend && ageSec > STALE_APPEND_MAX_AGE_SEC) continue;
                    // ধাপ ২ক (M10): রিকানেক্টের পুরোনো 'notify' মেসেজও (১০ মিনিটের বেশি
                    // পুরোনো) কমান্ড হিসেবে চালানো বন্ধ। View-Once ভল্ট ক্যাপচার (ধাপ ১)
                    // আগেই হয়ে গেছে, তাই এটি শুধু এক্সিকিউশন আটকায়।
                    if (!isAppend && ageSec > STALE_NOTIFY_MAX_AGE_SEC) continue;
                    if (isDuplicateMessageId(mek.key?.id)) continue;

                    // D4-1 — canonical unwrapper (was a 1-layer
                    // ephemeral-only strip; deeper unwrap is intended).
                    if (mayaUnwrapMod?.unwrapMessage) mek.message = mayaUnwrapMod.unwrapMessage(mek.message);
                    else if (mek.message?.ephemeralMessage?.message) {
                        mek.message = mek.message.ephemeralMessage.message;
                    }

                    if (remoteJid === 'status@broadcast') {
                        await handleStatus(primeSock, { ...chatUpdate, messages: [mek] });
                        continue;
                    }

                    if (mek.key?.id?.startsWith('BAE5') && mek.key.id.length === 16) continue;
                    nonStatus.push(mek);
                }

                if (!nonStatus.length) return;
                await handleMessages(primeSock, { ...chatUpdate, messages: nonStatus }, true);
            } catch (err) {
                logEvent('ERROR', `messages.upsert: ${err?.message || 'err'}`, chalk.red);
            }
        };
        primeSock.ev.on('messages.upsert', sessionCrashGuard?.guardEventHandler?.('root', _primeUpsertHandler) || _primeUpsertHandler);

        // দেরিতে ডিক্রিপ্ট হওয়া View-Once মেসেজও যেন মিস না হয়
        primeSock.ev.on('messages.update', (updates) => {
            try {
                if (activeSock !== primeSock || !Array.isArray(updates)) return;
                for (const u of updates) {
                    if (u?.key?.id && u?.update?.message) {
                        cacheIncomingViewOnce(primeSock, { key: u.key, message: u.update.message });
                        // মেগা-ল্যান্ডিং M5 W4 — webhook message.edited (metadata-only)।
                        try {
                            const _wh = (() => { try { return require('./lib/mayaWebhook'); } catch { return null; } })();
                            if (typeof _wh?.emitForTenant === 'function') {
                                _wh.emitForTenant(primeSock, 'message.edited', { chatId: u.key.remoteJid || '', messageId: u.key.id, timestamp: Date.now() }).catch(() => {});
                            }
                        } catch {}
                    }
                }
            } catch {}
        });

        primeSock.ev.on('presence.update', (pres) => {
            try {
                if (!pres?.id || !pres.presences) return;
                const presPhone = normalizePhoneSafe(pres.id);
                if (presPhone && presPhone === ROOT_OWNER_NUM) {
                    const entry = Object.values(pres.presences)[0];
                    if (entry?.lastKnownPresence) {
                        global.__MAYA_OWNER_PRESENCE__ = { status: entry.lastKnownPresence, at: Date.now() };
                    }
                }
            } catch {}
        });

        primeSock.ev.on('contacts.upsert', (contacts) => {
            recordSocketActivity();
            syncContactsToMemory(primeSock, contacts);
            // Stage 1 S10 — primary contact sync: feed the primary tenant's
            // contactDirectory index (contact search + .bc). Same guarded
            // pattern as the sub-session wiring; never breaks the socket flow.
            try { contactDirectoryMod?.indexFromContactsEvent?.(primeSock, contacts); } catch {}
        });

        primeSock.ev.on('contacts.update', (update) => {
            recordSocketActivity();
            syncContactsToMemory(primeSock, update);
            try { contactDirectoryMod?.indexFromContactsEvent?.(primeSock, update); } catch {}
        });

        // Stage 1 S10 — primary contact sync: initial history sync seeds the
        // primary tenant's index (contacts + chats) at connect time.
        primeSock.ev.on('messaging-history.set', ({ contacts, chats } = {}) => {
            recordSocketActivity();
            try { contactDirectoryMod?.indexFromHistorySync?.(primeSock, { contacts, chats }); } catch {}
        });

        primeSock.ev.on('groups.update', (updates) => {
            if (!Array.isArray(updates)) return;
            for (const u of updates) {
                if (u?.id) {
                    groupMetaCache.delete(u.id);
                    isAdminMod?.clearAdminCache?.(u.id);
                }
            }
        });

        let pairingRequested = false;
        // Fix 11 (Item 4) — QR fallback proposal guard: log the USE_QR/--qr
        // restart proposal once per pairing attempt, not on every failure.
        let qrFallbackProposed = false;
        let pairingExpiryTimer = null;

        // D4-5 — primary connection.update handler behind the crash guard.
        const _primeConnHandler = async (s) => {
            if (activeSock !== primeSock) return;
            const { connection, lastDisconnect, qr, reachoutTimeLock } = s;
            // B8 — Baileys emits reachoutTimeLock via connection.update
            // (also right after fetchAccountReachoutTimelock): keep the
            // health store live without another fetch.
            if (reachoutTimeLock) { try { accountHealthMod?.onTimelockUpdate?.('root', reachoutTimeLock); } catch {} }
            // B1 — primary state observation (state layer only).
            try {
                if (qr) sessionStateMod?.setSessionState?.('root', 'SCAN_QR_CODE', { qrAt: Date.now() });
                else if (connection === 'connecting') {
                    sessionStateMod?.setSessionState?.('root', 'STARTING');
                    // B6 — 'connecting' observation (stuck check).
                    try { sessionStateMod?.noteStartingObservation?.('root'); } catch {}
                    _checkPrimaryStartingStuck();
                }
            } catch {}

            if (needsPairing && pairingTargetNum && !pairingRequested && (connection === 'connecting' || qr)) {
                pairingRequested = true;
                (async () => {
                    try {
                        // B7 — pairing gate: code requests only while the
                        // session waits for a scan (SCAN_QR_CODE / STARTING
                        // + QR), max 10 attempts, 60s cooldown between
                        // attempts. Denied => pairingRequested reset so a
                        // later (gated) retry is still possible.
                        const _gate = pairingGateMod?.tryRequestCode?.('root', 'manual', {
                            state: sessionStateMod?.getSessionState?.('root')?.state || '',
                            hasQr: Boolean(qr),
                            maxAttempts: MAX_PAIRING_CODE_ATTEMPTS,
                            maxRecoveryAttempts: Number(settings.pairing?.maxRecoveryAttempts) || 10,
                            attemptCooldownMs: PAIRING_CODE_COOLDOWN_MS
                        }) || { allowed: true };
                        if (!_gate.allowed) {
                            pairingRequested = false;
                            if (_gate.reason === 'state') {
                                logEvent('PAIRING', 'Pairing code request denied — session is not waiting for a scan (state gate).', chalk.yellow);
                            } else if (_gate.reason === 'cooldown') {
                                logEvent('PAIRING', `Pairing code request denied — cooldown (${Math.ceil(_gate.remainingMs / 1000)}s left). Try --qr.`, chalk.yellow);
                            } else if (_gate.reason === 'cap') {
                                logEvent('PAIRING', 'Pairing code cap reached (10 attempts) — no more auto-attempts. Restart with --qr to pair with a QR code.', chalk.red);
                                if (_gate.notifyCap) {
                                    try {
                                        const _p = mayaErrorReporterMod?.report?.({
                                            type: 'pairing',
                                            message: 'প্রাইমারি পেয়ারিং কোড চাওয়ার সীমা (10) শেষ — আর অটো-চেষ্টা হবে না। QR দিয়ে পেয়ার করতে --qr দিয়ে আবার চালু করো।',
                                            file: 'index.js',
                                            function: 'connection.update',
                                            sessionLabel: 'primary'
                                        });
                                        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                                    } catch {}
                                }
                            }
                            return;
                        }
                        // Fix 12 (Item 4) — settle delay before the pairing-code
                        // request is now settings.pairing.codeRequestDelayMs
                        // (PAIRING_CODE_DELAY_MS, default 2200), not hardcoded.
                        await delay(Number(settings.pairing?.codeRequestDelayMs) || 2200);
                        if (isShuttingDown || activeSock !== primeSock) return;
                        let code = await primeSock.requestPairingCode(pairingTargetNum);
                        code = code?.match(/.{1,4}/g)?.join('-') || code;
                        qrFallbackProposed = false;
                        pairingWindowUntil = Date.now() + PAIRING_VALID_WINDOW_MS;
                        const mins = Math.round(PAIRING_VALID_WINDOW_MS / 60000);

                        printPairingCodeBox(pairingTargetNum, code, mins);
                        startPairingCountdown();

                        clearTimeout(pairingExpiryTimer);
                        pairingExpiryTimer = setTimeout(() => {
                            // Fix 6 — the countdown must never tick past expiry.
                            stopPairingCountdown({ newline: true });
                            if (activeSock === primeSock && !primeSock.user && !isShuttingDown) {
                                logEvent('PAIRING', `Code expired (${mins}m). Restart to generate a fresh code.`, chalk.yellow);
                                // B4 — pairing-expiry owner notice (reporter
                                // queues until a sender exists; log alone
                                // was invisible to the owner).
                                try {
                                    const _p = mayaErrorReporterMod?.report?.({
                                        type: 'pairing',
                                        message: `প্রাইমারি পেয়ারিং কোডের মেয়াদ শেষ (${mins} মিনিট) — নতুন কোডের জন্য আবার চালু করো।`,
                                        file: 'index.js',
                                        function: 'pairingExpiryTimer',
                                        sessionLabel: 'primary'
                                    });
                                    if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                                } catch {}
                            }
                        }, PAIRING_VALID_WINDOW_MS);
                        if (pairingExpiryTimer.unref) pairingExpiryTimer.unref();
                    } catch (error) {
                        pairingRequested = false;
                        // B7 — attempts/cap/cooldown now live in pairingGate
                        // (counted at request time); a failed request only
                        // proposes the QR fallback once (until a success).
                        // Fix 11 (Item 4) — QR fallback: printQRInTerminal is a
                        // socket option, so it cannot be switched on
                        // mid-flight. Propose a single restart in USE_QR mode
                        // instead. Proposal only — no auto-restart, no socket
                        // close, and the retry guard above is untouched.
                        if (!qrFallbackProposed) {
                            qrFallbackProposed = true;
                            logEvent('PAIRING', 'Pairing code failed — restart once with USE_QR=true or --qr to pair with a QR code instead (QR cannot be switched on mid-flight).', chalk.yellow);
                        }
                        logEvent('ERROR', `Pairing code request failed: ${error?.message || 'err'}`, chalk.red);
                    }
                })();
            }

            if (qr && !pairingCode) logEvent('QR', 'QR Code generated. Scan from WhatsApp.', chalk.yellow);
            if (connection === 'connecting') logEvent('CONNECT', 'Connecting to WhatsApp...', chalk.cyan);

            // মেগা-ল্যান্ডিং M5 W4 — webhook session.status (metadata-only):
            // connection পরিবর্তনে (open/close/connecting) একবার।
            if (connection) {
                try {
                    const _wh2 = (() => { try { return require('./lib/mayaWebhook'); } catch { return null; } })();
                    if (typeof _wh2?.emitForTenant === 'function') {
                        _wh2.emitForTenant(primeSock, 'session.status', { status: String(connection), timestamp: Date.now() }).catch(() => {});
                    }
                } catch {}
            }

            if (connection === 'open') {
                // v8.0 U16 A1.8 — socket-gap end: the reconnect closes the
                // gap window the 'close' branch opened (17s of total log
                // silence 2026-12-03 18:18:30→18:18:47 is now explainable).
                try {
                    const _gapSec = inboundStatsMod?.recordReconnect?.();
                    if (_gapSec !== null && _gapSec !== undefined) logEvent('WARN', `[inbound] socket gap closed after ${_gapSec}s`, chalk.yellow);
                } catch {}
                // B1 — primary open => WORKING.
                try { sessionStateMod?.setSessionState?.('root', 'WORKING'); } catch {}
                // D3-2 — warm-up starts on open (second call merges the
                // warmup flag into the WORKING payload; B1 call above
                // keeps its exact shape for the B1 wiring test).
                try {
                    const _wu = sessionWarmupMod?.startWarmup?.('root', {
                        warmupMinutes: Number(settings?.maya?.session?.warmupMinutes) || 45
                    });
                    if (_wu?.warmupUntil) sessionStateMod?.setSessionState?.('root', 'WORKING', { warmup: true, warmupUntil: _wu.warmupUntil });
                } catch {}
                // D3-4 — clean open resets the risk event score.
                try { sessionRiskMod?.resetOnOpen?.('root'); } catch {}
                // B6 — clean connect clears the stuck-fail marker.
                primaryStartingStuckFailed = false;
                // D3-1 — a clean open clears the false-401 streak.
                primaryFalse401Count = 0;
                // B7 — clean connect resets the pairing gate.
                try { pairingGateMod?.resetGate?.('root'); } catch {}
                // AINCRAD APEX (payload 94, stream 3) — বুট-স্ক্যান:
                // নামে AINCRAD থাকা গ্রুপে welcome/autofaq/growth/
                // antilink অটো-এনাবল; বাকি সব গ্রুপে ডিফল্ট OFF।
                // Fire-and-forget — স্ক্যান ব্যর্থ হলেও বুট থামে না।
                try {
                    const _wh = (() => { try { return require('./lib/group/welcomeHandler'); } catch { return null; } })();
                    if (typeof _wh?.scanAincradGroups === 'function') {
                        const _p = _wh.scanAincradGroups(primeSock);
                        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                    }
                } catch {}
                // m-5: ব্যানার বেস প্রি-ওয়ার্ম বুট-পাথে — প্রথম জয়েনেই
                // প্রি-রেন্ডারড বেস প্রস্তুত থাকে (composeWelcome-এর
                // lazy-প্রি-ওয়ার্মের অপেক্ষা নয়)। Fire-and-forget;
                // ব্যর্থ হলেও বুট/ওয়েলকাম থামে না (DP ফলব্যাক আছে)।
                // নোট: prewarmBase ব্যর্থতা স্থায়ীভাবে ক্যাশে থাকে
                // (welcomeCardGen.js-এর prewarmPromise) — রিট্রাই-ফিক্স
                // ওই ফাইলের (stream 1) কাজ, এখানে শুধু বুট-কল।
                try {
                    const _cg = (() => { try { return require('./lib/group/welcomeCardGen'); } catch { return null; } })();
                    if (typeof _cg?.prewarmBase === 'function') {
                        const _pp = _cg.prewarmBase();
                        if (_pp && typeof _pp.catch === 'function') _pp.catch(() => {});
                    }
                } catch {}
                // B8 — account health: fetch timelock + new-chat cap on
                // open (throttled to fetchIntervalMs inside the module);
                // the 'message-capping.update' listener is attached once
                // per socket. WORKING payload carries the health summary
                // when the fetch completes.
                try {
                    if (primeSock && !primeSock.__mayaCapListenerAttached && typeof primeSock.ev?.on === 'function') {
                        primeSock.__mayaCapListenerAttached = true;
                        primeSock.ev.on('message-capping.update', (payload) => {
                            try {
                                const upd = accountHealthMod?.onCapUpdate?.('root', payload, { notifyOnce: settings.accountHealth?.notifyOnce !== false }) || { notify: false };
                                if (upd.notify) {
                                    const _p = mayaErrorReporterMod?.report?.({
                                        type: 'session',
                                        message: `অ্যাকাউন্টে নতুন চ্যাটে মেসেজের সীমা (CAPPED) চালু হয়েছে — নতুন চ্যাটে মেসেজ পাঠানো এখন বন্ধ থাকবে, পুরোনো চ্যাট চলবে।`,
                                        file: 'index.js',
                                        function: 'message-capping.update',
                                        sessionLabel: 'primary'
                                    });
                                    if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                                }
                            } catch {}
                        });
                    }
                    const _hp = accountHealthMod?.fetchHealth?.(primeSock, 'root', {
                        fetchIntervalMs: Number(settings.accountHealth?.fetchIntervalMs) || 1800000,
                        getKnownChats: async () => { try { return Object.keys(store?.chats || {}); } catch { return []; } }
                    });
                    if (_hp && typeof _hp.then === 'function') {
                        _hp.then((res) => {
                            try {
                                if (res?.ok) {
                                    const snap = accountHealthMod.getHealthSnapshot('root');
                                    sessionStateMod?.setSessionState?.('root', 'WORKING', { health: { known: snap.known, capped: snap.capStatus === 'CAPPED', timelockActive: snap.timelockActive } });
                                }
                            } catch {}
                        }).catch(() => {});
                    }
                } catch {}
                clearTimeout(pairingExpiryTimer);
                stopPairingCountdown({ newline: true });
                clearLifecycleTimers();
                pairingWindowUntil = 0;
                reconnectAttempts = 0;
                conflictAttempts = 0;
                lastConflictAt = 0;
                badSessionAttempts = 0;
                consecutive405Count = 0;
                recordSocketActivity();

                // D1-2 (§1, Q3-modified) — ভুল .env ROOT_SUPER_OWNER
                // উপেক্ষিত হলে Self-Chat অ্যালার্ট (বুটে loud warn ইতিমধ্যে
                // settings.js-এ গেছে)। takeEnvRootAlert() one-shot:
                // reconnect-এ আর পাঠায় না।
                try {
                    const _envAlert = superOwnerLockMod?.takeEnvRootAlert?.();
                    if (_envAlert) {
                        const _p = mayaErrorReporterMod?.report?.({
                            type: 'session',
                            message: _envAlert,
                            file: 'index.js',
                            function: 'connection.update',
                            sessionLabel: 'primary'
                        });
                        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                    }
                } catch {}

                const sessionOwnerPhone = normalizePhoneSafe(primeSock.user?.id || '');
                const botBareJid = jidNormalizedUser(primeSock.user?.id || '');
                const storeLid = (botBareJid && store?.contacts?.[botBareJid]?.lid) || '';
                const rawSessionLid = primeSock.user?.lid || storeLid || '';
                const sessionOwnerLid = typeof settings.normalizeLid === 'function'
                    ? settings.normalizeLid(rawSessionLid)
                    : '';

                const isBlockedSession = typeof settings.isBlockedSudoJid === 'function'
                    ? settings.isBlockedSudoJid(sessionOwnerPhone, sessionOwnerLid)
                    : false;

                if (isBlockedSession) {
                    logEvent('BLOCKED', `Blocked account rejected: +${sessionOwnerPhone}`, chalk.red);
                    await withTimeout(primeSock.logout(), 3500, null);
                    purgeAllSessionArtifacts('blocked_account');
                    return;
                }

                const isRootSession = typeof settings.isRootSuperOwner === 'function'
                    ? settings.isRootSuperOwner(sessionOwnerPhone, sessionOwnerLid)
                    : Boolean(ROOT_OWNER_NUM && sessionOwnerPhone === ROOT_OWNER_NUM);

                global.__MAYA_SESSION_OWNER__ = Object.freeze({
                    phone: sessionOwnerPhone || '',
                    lid: sessionOwnerLid || '',
                    isRoot: Boolean(isRootSession)
                });

                try {
                    sessionManager?.registerPrimarySession?.(primeSock, {
                        phone: sessionOwnerPhone,
                        lid: sessionOwnerLid,
                        isRoot: isRootSession
                    });
                } catch {}

                try { startScheduler(primeSock); } catch {}
                // RYZE অটো-ক্লেইম টিকার (D1 পূর্ণ অটো; payload 89) —
                // 'open'-এ একবারই চালু হয় (claimExecutor নিজে once-গার্ড
                // করে); due-job না থাকলে কিছুই করে না; বুট কখনো এতে
                // আটকায় না (guarded try/catch)।
                try {
                    const claimExecutorMod = safeRequireOpt('./lib/rewards/claimExecutor', null);
                    claimExecutorMod?.startRewardsTicker?.({
                        notify: async (text) => {
                            try { await safeSend(primeSock, `${ROOT_OWNER_NUM}@s.whatsapp.net`, { text }); } catch {}
                        }
                    });
                } catch {}
                try { ownerAgentMod?.startOwnerScheduler?.(primeSock, safeSend); } catch {}
                try { selfHealerMod?.flushOutbox?.(); } catch {}

                // ৫ সেকেন্ড পর স্ট্যাগার্ড সাব-সেশন বুট (২৫৬MB স্পাইক এড়াতে)
                subBootTimer = setTimeout(() => {
                    subBootTimer = null;
                    if (!isShuttingDown && activeSock === primeSock) {
                        sessionManager?.bootSavedSubSessions?.().catch(() => {});
                    }
                }, 5000);
                if (subBootTimer.unref) subBootTimer.unref();

                const now = Date.now();
                if (now - lastHealthyBackupAt > 30 * 60 * 1000) {
                    credsBackupTimer = setTimeout(() => {
                        credsBackupTimer = null;
                        if (!isShuttingDown && activeSock === primeSock && backupHealthyCreds()) {
                            lastHealthyBackupAt = Date.now();
                        }
                    }, 4000);
                    if (credsBackupTimer.unref) credsBackupTimer.unref();
                }

                const connectedNum = sessionOwnerPhone || ROOT_OWNER_NUM;
                const aiCounts = getLiveAIKeyCounts();
                const apiMode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';
                const totalOwners = typeof settings.getAllOwnerNumbers === 'function' ? settings.getAllOwnerNumbers().length : 1;
                const { containerLimitMb } = getEffectiveRamCfg();
                const rssMb = getRssMb();
                const sessStats = sessionManager?.getSessionManagerStats?.() || { subCount: 0, maxSessions: getDynamicMaxSessions() };
                const vvStats = getSafeVvStats();

                if (now - lastConnectNoticeAt > 15 * 60 * 1000) {
                    lastConnectNoticeAt = now;
                    try {
                        await sendOnlineBootCard(primeSock, {
                            verClean,
                            connectedNum,
                            isRootSession,
                            apiMode,
                            aiCounts,
                            totalOwners,
                            rssMb,
                            limitMb: containerLimitMb,
                            vvStats
                        });
                    } catch (error) {
                        logEvent('WARN', `Boot DM card skipped: ${error?.message || 'err'}`, chalk.yellow);
                    }
                }

                await delay(300);
                // AUDIT-FIX (2026-12-01, item 2) — বুটে `ffmpeg -version` প্রোব
                // (cached; ব্যর্থ হলে NOT FOUND — কখনো silent নয়, কখনো throw নয়)।
                let ffmpegBootInfo = { available: false, version: null };
                try { ffmpegBootInfo = await ffmpegMod?.getFfmpegVersion?.() || ffmpegBootInfo; } catch {}
                // v6.0 Unit 2 — বুটে `yt-dlp --version` প্রোব (cached, no download)
                // + কার্যকর header ceiling (execArgv/env থেকে পড়া)।
                let ytdlpBootInfo = { available: false, version: null };
                try { ytdlpBootInfo = await ytdlpMod?.getYtDlpVersion?.() || ytdlpBootInfo; } catch {}
                let headerMaxInfo = { value: 16384, source: 'default' };
                try { headerMaxInfo = netGuardMod?.getEffectiveMaxHeaderSize?.() || headerMaxInfo; } catch {}
                // v7.5 U2 — YT_COOKIES presence (boolean only — value/length never logged).
                let cookiesBoot = false;
                try { cookiesBoot = Boolean(ytdlpMod?.hasYtCookies?.() ?? String(process.env.YT_COOKIES_B64 || '').trim()); } catch {}
                printBootDashboard({
                    version: verClean,
                    rootOwner: ROOT_OWNER_NUM,
                    totalOwners,
                    loginNum: connectedNum,
                    isRoot: isRootSession,
                    apiMode,
                    aiCounts,
                    rssMb: getRssMb(),
                    limitMb: containerLimitMb,
                    subCount: sessStats.subCount || 0,
                    maxSess: sessStats.maxSessions || getDynamicMaxSessions(),
                    vvStats,
                    ffmpeg: ffmpegBootInfo,
                    ytdlp: ytdlpBootInfo,
                    headerMax: headerMaxInfo,
                    cookies: cookiesBoot
                });

                // একবারের BOOT লগ (gc লগের প্যাটার্নে) — ড্যাশবোর্ড লাইনের পাশাপাশি।
                if (!global.__MAYA_FFMPEG_BOOT_LOGGED__) {
                    global.__MAYA_FFMPEG_BOOT_LOGGED__ = true;
                    if (ffmpegBootInfo.available) logEvent('BOOT', `ffmpeg ${ffmpegBootInfo.version || ''} — video/Opus ready`, chalk.green);
                    else logEvent('BOOT', 'ffmpeg NOT FOUND — video/Opus degrade gracefully (nixpacks.toml-এ ffmpeg আছে)', chalk.yellow);
                }

                // v6.0 Unit 2 — একবারের BOOT লগ: YT-DLP + header ceiling
                // (§7 proof 1-এর grep-সাবস্ট্রিং ঠিক এই লাইনগুলোতেই থাকে)।
                if (!global.__MAYA_YTDLP_BOOT_LOGGED__) {
                    global.__MAYA_YTDLP_BOOT_LOGGED__ = true;
                    if (ytdlpBootInfo.available) logEvent('BOOT', `YT-DLP ✅ ${ytdlpBootInfo.version || ''} — audio/video ready`, chalk.green);
                    else logEvent('BOOT', 'YT-DLP NOT FOUND — audio/video degrade gracefully', chalk.yellow);
                    // v7.5 U2 — YT_COOKIES ✅ শুধু কুকি সেট থাকলে (§5.1
                    // proof 1-এর grep-সাবস্ট্রিং); না থাকলে লাইন নেই।
                    if (cookiesBoot) logEvent('BOOT', 'YT_COOKIES ✅', chalk.green);
                    if (Number(headerMaxInfo.value) === 131072) logEvent('BOOT', 'HTTP_HEADER_MAX: 131072 ✅', chalk.green);
                    else logEvent('BOOT', `HTTP_HEADER_MAX: ${headerMaxInfo.value} (expected 131072 — NODE_OPTIONS দেখো)`, chalk.yellow);
                }

                // Phase 5 B1 (Item 7b1) — one-time boot log: global.gc exposed?
                // --expose-gc ছাড়া production-এ global.gc() no-op, FLUSH RAM heap ছাড়তে পারে না।
                if (!global.__MAYA_GC_BOOT_LOGGED__) {
                    global.__MAYA_GC_BOOT_LOGGED__ = true;
                    if (typeof global.gc === 'function') logEvent('BOOT', 'gc: exposed (--expose-gc ON) — FLUSH RAM heap ছাড়তে পারবে', chalk.green);
                    else logEvent('BOOT', 'gc NOT exposed — FLUSH RAM heap ছাড়বে না (--expose-gc নেই)', chalk.yellow);
                }

                // ITEM 6d — রিকানেক্টের পর মিসড ডাইজেস্ট (খালি হলে DM নয়)।
                // printBootDashboard-এর পরে, sendOnlineBootCard-এর ১৫-মিনিট
                // throttle-এর বাইরে — প্রতি 'open'-এ সর্বোচ্চ একবার।
                await sendMissedDigestOnReconnect(primeSock).catch(() => {});
            }

            if (connection === 'close') {
                // v8.0 U16 A1.8 — socket-gap start: a disconnect opens a
                // gap window (reconnect closes it with the duration).
                try { inboundStatsMod?.recordDisconnect?.(); } catch {}
                // B1 — primary close => FAILED (STOPPED while shutting down).
                try { sessionStateMod?.setSessionState?.('root', isShuttingDown ? 'STOPPED' : 'FAILED', { statusCode: lastDisconnect?.error?.output?.statusCode ?? null }); } catch {}
                clearTimeout(pairingExpiryTimer);
                stopPairingCountdown({ newline: true });
                clearLifecycleTimers();
                global.__MAYA_SESSION_OWNER__ = Object.freeze({ phone: '', lid: '', isRoot: false });
                try { sessionManager?.unregisterPrimarySession?.(); } catch {}

                await withTimeout(activeCredsChain, 2000, null);
                if (activeSock !== primeSock) return;

                const statusCode = lastDisconnect?.error?.output?.statusCode;
                // D3-4 — feed the disconnect kind into the (shadow-only)
                // risk score. No decision is taken here in this phase.
                try {
                    const _riskKind = statusCode === 401 ? '401' : statusCode === 440 ? '440' : statusCode === 515 ? '515' : statusCode === 428 ? '428' : null;
                    if (_riskKind) sessionRiskMod?.recordEvent?.('root', _riskKind);
                } catch {}
                // B4 — loggedOut/401 + 440-halt are decided by the policy
                // below (purge-401 / halt-notify); isTransient is deleted.
                const isReplaced = statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
                const isBadSession = statusCode === DisconnectReason.badSession || statusCode === 500;

                recordSocketDisconnect(statusCode || 'unknown');
                logEvent('SOCKET', `Closed (code=${statusCode || 'ERR'})`, chalk.red);

                cleanupOldSocket(primeSock);
                if (activeSock === primeSock) activeSock = null;

                // B4 — 440 decay runs BEFORE the policy call so the policy
                // sees the fresh conflict count.
                const sess440 = settings?.maya?.session || {};
                if (isReplaced) {
                    const nowMs = Date.now();
                    if (nowMs - lastConflictAt > (sess440.conflictWindowMs ?? 900000)) conflictAttempts = 1;
                    else conflictAttempts += 1;
                    lastConflictAt = nowMs;
                }
                // 405-recovery — track the streak BEFORE the policy
                // call (mirrors the 440 conflict counter above).
                if (statusCode === 405) consecutive405Count += 1;
                else consecutive405Count = 0;
                const _rootState = (() => { try { return sessionStateMod?.getSessionState?.('root')?.state || ''; } catch { return ''; } })();
                const policy = disconnectPolicyMod?.classifyDisconnect?.({
                    statusCode, state: _rootState, connection: 'close',
                    conflicts: conflictAttempts, maxConflicts: Number(sess440.maxConflicts ?? 4),
                    retries: 0, maxRetries: 5,
                    consecutive405: consecutive405Count
                }) || { action: 'retry-backoff', reason: 'policy-unavailable', haltKind: null };
                logEvent('DISC', `Primary disconnect policy: ${policy.action} (${policy.reason})`, chalk.gray);

                if (policy.action === 'purge-401') {
                    // D3-1 — a single 401 NEVER purges the primary either.
                    // Quarantine + restore from the newest valid snapshot
                    // first; only repeated 401s (no clean open in between)
                    // take the old purge path below.
                    primaryFalse401Count += 1;
                    const _qKnobs = settings?.maya?.auth?.quarantine || {};
                    const _q = authQuarantineMod?.handle401?.(CREDS_PATH, {
                        isValid: isValidRegisteredCreds,
                        consecutive401s: primaryFalse401Count,
                        maxFalse401s: Number(_qKnobs.maxFalse401s) || 2,
                        snapshots: Number(_qKnobs.snapshots) || 3,
                        onReport: (msg) => { try { logEvent('AUTH-Q', msg, chalk.yellow); } catch {} }
                    });
                    if (_q?.action === 'quarantine-restore') {
                        logEvent('AUTH-Q', `Primary 401 #${primaryFalse401Count} — creds quarantined + restored from ${_q.restoredFrom} (false-401 suspected, NOT purged)`, chalk.yellow);
                        const sess401q = settings?.maya?.session || {};
                        if (IS_TTY || (sess401q.autoRepairOn401 === true && !IS_TTY)) {
                            scheduleReconnect('401_repair', { delayOverrideMs: sess401q.reconnectBaseMs ?? 5000 });
                        } else {
                            logEvent('AUTH', 'Primary 401 quarantined + restored — restart panel to reconnect.', chalk.yellow);
                        }
                        return;
                    }
                    primaryFalse401Count = 0;
                    purgeAllSessionArtifacts('401_loggedOut');
                    const sess401 = settings?.maya?.session || {};
                    const baseMs = sess401.reconnectBaseMs ?? 5000;
                    if (IS_TTY || (sess401.autoRepairOn401 === true && !IS_TTY)) {
                        logEvent('AUTH', `Logged out -> restarting fresh pairing in ${(baseMs / 1000).toFixed(0)}s...`, chalk.yellow);
                        scheduleReconnect('401_repair', { delayOverrideMs: baseMs });
                    } else {
                        logEvent('AUTH', 'Logged out & session cleared. Restart panel to pair.', chalk.yellow);
                    }
                    return;
                }

                if (isBadSession) {
                    badSessionAttempts += 1;
                    if (badSessionAttempts >= 2) {
                        const restored = tryRestoreCredsFromBackup();
                        logEvent('HEAL', restored ? '500 badSession -> restored backup creds' : '500 badSession -> retrying', chalk.yellow);
                        // U1-6 (W3) — connection error (500 badSession,
                        // backup-restore ব্যর্থ): 401/440/515/reconnect
                        // এখানে নয় — শুধু restore-ব্যর্থতাই রিপোর্ট হয়।
                        if (!restored) {
                            try {
                                const _p = mayaErrorReporterMod?.report?.({
                                    type: 'connection',
                                    message: `প্রাইমারি সেশন 500 badSession (${badSessionAttempts}x) — backup-restore ব্যর্থ`,
                                    file: 'index.js',
                                    function: 'connection.update',
                                    sessionLabel: 'primary'
                                });
                                if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                            } catch {}
                        }
                    }
                }

                if (isReplaced) {
                    if (policy.action === 'halt-notify') {
                        logEvent('CONFLICT', `440 conflict (${conflictAttempts}x). Auto-reconnect halted.`, chalk.red);
                        try {
                            await safeSend(primeSock, `${ROOT_OWNER_NUM}@s.whatsapp.net`, {
                                text: `🛑 প্রাইমারি সেশন 440 কনফ্লিক্ট (${conflictAttempts}x) — অটো-রিকানেক্ট বন্ধ করা হয়েছে।`
                            });
                        } catch {}
                        // B4 — 440-halt U1 report (DM-ব্যর্থতার backup):
                        // reporter queues until a sender exists.
                        try {
                            const _p = mayaErrorReporterMod?.report?.({
                                type: 'connection',
                                message: `প্রাইমারি সেশন 440 কনফ্লিক্ট (${conflictAttempts}x) — অটো-রিকানেক্ট বন্ধ`,
                                file: 'index.js',
                                function: 'connection.update',
                                sessionLabel: 'primary'
                            });
                            if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                        } catch {}
                        return;
                    }
                    scheduleReconnect('code_440_conflict', { delayOverrideMs: sess440.conflictReconnectMs ?? 45000 });
                    return;
                }

                // 405-recovery — stale WA Web version: drop the cached
                // version so the next connect re-resolves the LIVE one,
                // then reconnect. After 3 fresh-version 405s the socket
                // halts + notifies the owner instead of looping forever.
                if (policy.action === 'refresh-version-retry') {
                    try { clearWaVersionMemoryCache?.(); } catch {}
                    logEvent('WA-VER', `405 stale WA version (${consecutive405Count}/3) — version cache cleared, reconnecting with fresh live version.`, chalk.yellow);
                    scheduleReconnect('code_405_refresh', { fast: false });
                    return;
                }
                if (policy.action === 'halt-notify' && policy.haltKind === 'version-405') {
                    logEvent('WA-VER', `405 persisted after ${consecutive405Count} fresh-version refresh(es) — auto-reconnect halted.`, chalk.red);
                    try {
                        const _p = mayaErrorReporterMod?.report?.({
                            type: 'connection',
                            message: `প্রাইমারি সেশন 405 — নতুন WA ভার্সন দিয়েও ${consecutive405Count} বার কানেক্ট ব্যর্থ; অটো-রিকানেক্ট বন্ধ করা হয়েছে।`,
                            file: 'index.js',
                            function: 'connection.update',
                            sessionLabel: 'primary'
                        });
                        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
                    } catch {}
                    return;
                }

                // B4 — failed-no-retry (QR-close) is a sub-session rule:
                // the primary is a single-process bot, so a QR-close still
                // reconnects (backoff) instead of stranding the whole bot.
                if (policy.action === 'failed-no-retry') {
                    logEvent('PAIRING', 'Primary closed while waiting for QR scan — reconnecting (primary never strands itself on QR-close).', chalk.yellow);
                }
                if (policy.action === 'restart-fast' || policy.action === 'retry-backoff' || policy.action === 'restart' || policy.action === 'failed-no-retry') {
                    // B6 — STARTING-stuck autoFail: no reconnect until a
                    // process restart (only set when autoFail is ON).
                    if (primaryStartingStuckFailed) {
                        logEvent('STARTING-STUCK', 'Primary STARTING-stuck (autoFail) — no reconnect until manual restart.', chalk.red);
                    } else {
                        scheduleReconnect(`code_${statusCode || 'drop'}`, { fast: policy.action === 'restart-fast' });
                    }
                }
            }
        };
        primeSock.ev.on('connection.update', sessionCrashGuard?.guardEventHandler?.('root', _primeConnHandler) || _primeConnHandler);

        primeSock.ev.on('call', async (calls) => {
            try {
                if (activeSock !== primeSock) return;
                recordSocketActivity();
                if (!Array.isArray(calls) || !calls.length) return;

                const handledByMaya = await handleIncomingCall(primeSock, calls);
                if (handledByMaya) return;

                const anticallMod = safeRequireOpt('./commands/anticall', null);
                const state = anticallMod?.readState ? anticallMod.readState() : { enabled: false };
                if (!state.enabled) return;

                for (const call of calls) {
                    const callerJid = call.from || call.peerJid || call.chatId;
                    if (!callerJid || isProtectedOwnerCall(callerJid)) continue;

                    try {
                        if (typeof primeSock.rejectCall === 'function' && call.id) {
                            await primeSock.rejectCall(call.id, callerJid);
                        } else if (typeof primeSock.sendCallOfferAck === 'function' && call.id) {
                            await primeSock.sendCallOfferAck(call.id, callerJid, 'reject');
                        }
                        if (!antiCallNotified.has(callerJid)) {
                            if (antiCallNotified.size >= 50) {
                                antiCallNotified.delete(antiCallNotified.values().next().value);
                            }
                            antiCallNotified.add(callerJid);
                            const t = setTimeout(() => antiCallNotified.delete(callerJid), 60000);
                            if (t.unref) t.unref();

                            await safeSend(primeSock, callerJid, {
                                text: '📵 এখন কল রিসিভ বন্ধ আছে। অনুগ্রহ করে মেসেজ দিন।'
                            });
                        }
                    } catch {}
                    const bt = setTimeout(async () => {
                        try { await primeSock.updateBlockStatus(callerJid, 'block'); } catch {}
                    }, 800);
                    if (bt.unref) bt.unref();
                }
            } catch {}
        });

        primeSock.ev.on('group-participants.update', async (update) => {
            if (activeSock !== primeSock) return;
            recordSocketActivity();
            if (update?.id) {
                groupMetaCache.delete(update.id);
                isAdminMod?.clearAdminCache?.(update.id);
            }
            await handleGroupParticipantUpdate(primeSock, update);
        });

        primeSock.ev.on('status.update', async (status) => {
            if (activeSock !== primeSock) return;
            recordSocketActivity();
            await handleStatus(primeSock, status);
        });

        primeSock.ev.on('messages.reaction', async (status) => {
            if (activeSock !== primeSock) return;
            recordSocketActivity();
            await handleStatus(primeSock, status);
        });

        return primeSock;
    } catch (error) {
        logEvent('ERROR', `Boot error: ${error?.message || 'unknown'}`, chalk.red);
        scheduleReconnect('boot_error');
    } finally {
        isStarting = false;
    }
}

// ==================================================
// ৯. গ্লোবাল ক্র্যাশ শিল্ড ও গ্রেসফুল অ্যাসিঙ্ক শাটডাউন
// ==================================================
const BENIGN_ERROR_RE = /conflict|Stream Errored|Connection Closed|Timed Out|ETIMEDOUT|ECONNRESET|ENOTFOUND|Bad MAC|No sessions|SessionError|rate-overlimit/i;

process.on('unhandledRejection', (reason) => {
    const msg = String(reason?.message || reason || '');
    if (BENIGN_ERROR_RE.test(msg)) return;
    // U1-6 (W2) — NEVER-তালিকা: 401/logout-রুটিন এখানে রিপোর্ট নয়
    // (সেগুলো connection.update-এ handled হয়) — শুধু আসল crash।
    if (/\b401\b|logged ?out/i.test(msg)) return;
    const stack = reason?.stack ? String(reason.stack).split('\n').slice(1, 4).join(' | ').slice(0, 240) : '';
    logEvent('REJECT', `${msg.slice(0, 160)}${stack ? ` | ${stack}` : ''}`, chalk.red);
    // U1-6 (W2) — আসল crash ওনারকে জানানো (fire-and-forget: await নয়;
    // report() কখনো throw করে না, তবু guarded)।
    try {
        const _p = mayaErrorReporterMod?.report?.({
            type: 'crash',
            message: msg,
            file: 'index.js',
            function: 'unhandledRejection',
            stack: reason?.stack ? String(reason.stack) : '',
            sessionLabel: 'primary'
        });
        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
    } catch {}
});

process.on('uncaughtException', (err) => {
    const msg = String(err?.message || err || '');
    if (BENIGN_ERROR_RE.test(msg)) return;
    // U1-6 (W2) — NEVER-তালিকা: 401/logout-রুটিন এখানে রিপোর্ট নয়।
    if (/\b401\b|logged ?out/i.test(msg)) return;
    const stack = err?.stack ? String(err.stack).split('\n').slice(1, 4).join(' | ').slice(0, 240) : '';
    logEvent('CRASH', `${msg.slice(0, 180)}${stack ? ` | ${stack}` : ''}`, chalk.red);
    // U1-6 (W2) — আসল crash ওনারকে জানানো (fire-and-forget)।
    try {
        const _p = mayaErrorReporterMod?.report?.({
            type: 'crash',
            message: msg,
            file: 'index.js',
            function: 'uncaughtException',
            stack: err?.stack ? String(err.stack) : '',
            sessionLabel: 'primary'
        });
        if (_p && typeof _p.catch === 'function') _p.catch(() => {});
    } catch {}
});
// HOTFIX: these handlers intentionally NEVER call process.exit — the process
// keeps running after any rejection/exception (Altare/Pterodactyl does not
// auto-restart on exit, so an exit here would leave the bot dead).

async function gracefulShutdown(signal = 'SIGTERM') {
    if (isShuttingDown) return;
    isShuttingDown = true;
    // B5 — stop means never restart: cancel any pending reconnect job.
    shouldRestartPrimary = false;
    try { restartDebouncerMod?.stopSession?.('root'); } catch {}
    console.log('');
    logEvent('SHUTDOWN', `Signal ${signal} (pid ${process.pid}) -> flushing all vaults & sessions...`, chalk.yellow);

    const forceTimer = setTimeout(() => process.exit(0), 4000);
    if (forceTimer.unref) forceTimer.unref();

    clearTimeout(reconnectTimer);
    try { restartDebouncerMod?.cancelRestart?.('root'); } catch {}
    clearLifecycleTimers();
    clearInterval(storeInterval);
    clearInterval(cacheMaintenanceTimer);

    await withTimeout(activeCredsChain, 1800, null);

    try { healthServer?.close?.(); } catch {}
    try { viewOnceVault?.flushVaultIndex?.(); } catch {}
    try { stopScheduler?.(); } catch {}
    try { ownerAgentMod?.stopOwnerScheduler?.(); } catch {}
    try { sessionManager?.shutdownAllSubSessions?.(); } catch {}
    try { systemOptimizer?.stopOptimizer?.(); } catch {}
    try { chatQueueMod?.shutdownChatQueue?.(); } catch {}
    try { selfHealerMod?.stopSelfHealer?.(); } catch {}
    try { msgRetryCounterCache.close(); } catch {}
    try { flushSocketCaches(); } catch {}
    try { cleanupOldSocket(activeSock); } catch {}
    try { (store.flush || store.writeToFile)?.call(store); } catch {}
    try { userGroupLib?.flushUserGroupData?.(); } catch {}
    try { memoryEngineMod?.flushMemory?.(); } catch {}
    try { styleLearnerMod?.flushStyleLearner?.(); } catch {}
    try { flushAllPendingSaves(); } catch {}
    try { persistentDataMod?.backup?.({ force: true }); } catch {}
    try { releasePrimaryLock(); } catch {}

    process.exit(0);
}

// Item 1a — dedup guard (defense-in-depth): install the signal handlers
// at most once even if this module is ever double-loaded. The
// isShuttingDown guard inside gracefulShutdown stays as-is.
if (!process.__mayaSignalHandlersInstalled) {
    process.__mayaSignalHandlersInstalled = true;
    for (const sig of ['SIGINT', 'SIGTERM']) {
        process.on(sig, () => { gracefulShutdown(sig).catch(() => process.exit(0)); });
    }
}

process.on('beforeExit', () => { try { releasePrimaryLock(); } catch {} });

// HOTFIX: no direct boot call here anymore — startPrimeMonirBot() is driven
// by bootAfterLock() near the top of this file, only after the primary lock
// handover completes (health server first, then lock, then WhatsApp).
