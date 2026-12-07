/**
 * PRIME MONIR • Maya v2.2 ULTRA — Auto-Cgroup System Optimizer, Multi-Session Pruner,
 * Predictive RAM Trend Guard & Anti-Thrash Watchdog (256MB-294MB Cloud Tuned)
 * Fixed:
 *  - True Cgroup Auto-Scaling (Honors Explicit .env RAM Overrides Only; Stops 294MB Idle Watchdog Spam)
 *  - Multi-Session Disk Pruner (Safely Prunes ./session AND ./sessions/* Without Touching creds/app-state)
 *  - Proactive Runtime Hook Flush + Async Hook Rejection Shield (Zero UnhandledRejections)
 *  - V8 Heap Limit + Native External Memory Telemetry + ./logs Directory Rotation
 *  - Faster Manual Temp Cleanup (30s Safe Age) + Zero-Circular Theme-Synced Health & Clean Cards
 * Upgraded:
 *  - 6-Sample Predictive RAM Trend Engine (Pre-Emptive Flush Before Hitting Critical OOM)
 *  - Peak Event-Loop Lag Tracker + Full Diagnostics API (getMemoryTrend & getOptimizerDiagnostics)
 * 100% Backward-Compatible Exports
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');

let settings = null;
try { settings = require('../settings'); } catch {}

let hardwareScanner = null;
try { hardwareScanner = require('./hardwareScanner'); } catch {}

let chalk;
try {
    chalk = require('chalk');
} catch {
    chalk = { cyan: (s) => s, yellow: (s) => s, green: (s) => s, red: (s) => s };
}

function getButtonEngineCached() {
    try {
        const p = require.resolve('./buttonEngine');
        return require.cache[p]?.exports || null;
    } catch {
        return null;
    }
}

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
const SEC = 1000;

const optCfg = settings?.maya?.optimizer || {};
const multiSessRoot = settings?.maya?.multiSession?.sessionsRootDir || './sessions';

// ==================================================
// ১. আসল কন্টেইনার Cgroup RAM ডিটেকশন ও অটো-স্কেলিং লিমিট
// ==================================================
function detectContainerMemoryLimitMb() {
    try {
        if (hardwareScanner?.detectContainerMemoryLimitMb) {
            return hardwareScanner.detectContainerMemoryLimitMb();
        }
    } catch {}
    return Math.max(1, Math.round(os.totalmem() / (1024 * 1024)));
}

// মডিউল-লোডের মান নয় — স্ক্যানারের ৩০–৬০ সেকেন্ড ক্যাশ থেকে refresh হয়,
// যাতে কন্টেইনার লিমিট বদলালে (বা হোস্ট বদলালে) মান আপডেট থাকে।
let CONTAINER_LIMIT_MB = detectContainerMemoryLimitMb();
function refreshContainerLimitMb() {
    try {
        const fresh = hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(fresh) && fresh > 0) CONTAINER_LIMIT_MB = fresh;
    } catch {}
    return CONTAINER_LIMIT_MB;
}

function getHostCpuCountFallback() {
    try { return Math.max(1, os.cpus()?.length || 1); } catch { return 1; }
}

function computeSafeRamLimits() {
    refreshContainerLimitMb();
    // ITEM 5 — শুধু শতাংশে: soft 80%, crit 90% আসল RAM-এর। পুরোনো
    // floor/clamp (234/210/232/208/22/24/18) বাদ — সেগুলো 256MB-এর
    // absolute সংখ্যা ছিল, 4GB-তে ভুল সীমা দিত।
    const autoSoft = Math.round(CONTAINER_LIMIT_MB * 0.80);
    const autoCrit = Math.round(CONTAINER_LIMIT_MB * 0.90);

    // শুধুমাত্র ইউজার স্পষ্টভাবে .env-এ RAM_SOFT_LIMIT_MB / RAM_CRITICAL_LIMIT_MB সেট করলেই ওভাররাইড নেবে —
    // বৈধ শুধু 0 < মান < কন্টেইনার লিমিট হলে (আগের >=190/>=160 গেট বাদ)।
    const envSoft = Number(String(process.env.RAM_SOFT_LIMIT_MB || '').trim());
    const envCrit = Number(String(process.env.RAM_CRITICAL_LIMIT_MB || '').trim());

    const crit = (Number.isFinite(envCrit) && envCrit > 0 && envCrit < CONTAINER_LIMIT_MB) ? Math.round(envCrit) : autoCrit;
    let soft = (Number.isFinite(envSoft) && envSoft > 0 && envSoft < CONTAINER_LIMIT_MB) ? Math.round(envSoft) : autoSoft;
    if (soft >= crit) soft = Math.max(1, crit - 1);

    return {
        softLimitMb: soft,
        criticalLimitMb: crit
    };
}

const AUTO_RAM_LIMITS = computeSafeRamLimits();

const DEFAULT_CONFIG = {
    sessionDir: optCfg.sessionDir || './session',
    sessionsRootDir: multiSessRoot,
    dataDir: './data',
    tempDirs: ['./temp', './tmp', './cache', './.cache', './media/temp', './downloads/temp'],
    logDirs: ['.', './logs'],
    keepPreKeys: Math.min(Number(optCfg.keepPreKeys || 30), 70),
    keepSessions: Math.min(Number(optCfg.keepSessions || 65), 130),
    keepSenderKeys: Math.min(Number(optCfg.keepSenderKeys || 42), 90),
    keepLidMappings: 95,
    keepDeviceLists: 70,
    keepTcTokens: 45,
    // Stage 1 S5 — floor-age fix: ২ দিনের নীরব কন্টাক্টের Signal session
    // মুছে গেলে পরের মেসেজে Bad MAC হয় — তাই floor বড় ও মেয়াদ লম্বা।
    minPreKeysFloor: 25,
    minSessionsFloor: 40,
    minSenderKeysFloor: 20,
    minAuxMappingFloor: 20,
    maxSessionAgeMs: 30 * 24 * HOUR,
    maxPreKeyAgeMs: 14 * 24 * HOUR,
    maxAuxMappingAgeMs: 7 * 24 * HOUR,
    maxOtherSessionAgeMs: 7 * 24 * HOUR,
    runtimeTempMinAgeMs: 15 * MIN,
    manualTempMinAgeMs: 30 * SEC,
    orphanTmpMinAgeMs: 5 * MIN,
    sysTmpBootMinAgeMs: 3 * MIN,
    sysTmpRuntimeMinAgeMs: 25 * MIN,
    maxLogSizeBytes: 1.5 * 1024 * 1024,
    maxLogAgeMs: 36 * HOUR,
    autoCleanIntervalMs: Number(optCfg.autoCleanIntervalMs || 40 * MIN),
    ramCheckIntervalMs: 40 * SEC,
    ramSoftLimitMb: AUTO_RAM_LIMITS.softLimitMb,
    ramCriticalLimitMb: AUTO_RAM_LIMITS.criticalLimitMb,
    ramSweepCooldownMs: Number(optCfg.ramWatchdogCooldownMs || 5 * MIN),
    criticalSweepCooldownMs: 60 * SEC,
    maxSoftBackoffMs: 15 * MIN,
    maxCriticalBackoffMs: 3 * MIN,
    memoryModeDiskSkipMs: 15 * MIN
};

function isStrictlyProtectedSessionFile(filename) {
    return (
        filename === 'creds.json' ||
        filename === 'creds.json.bak' ||
        filename.startsWith('creds.') ||
        filename.startsWith('creds-') ||
        filename.startsWith('app-state-sync-')
    );
}

const SAFE_SYS_TMP_EXTS = new Set([
    '.tmp', '.temp', '.part', '.crdownload',
    '.webp', '.mp4', '.mp3', '.ogg', '.opus',
    '.m4a', '.wav', '.aac', '.jpg', '.jpeg', '.png'
]);

const ROOT_JUNK_EXTS = new Set(['.tmp', '.temp', '.part', '.crdownload']);
const ORPHAN_TMP_RE = /\.tmp(?:[.-]|$)/i;

const MAX_VERIFIED_JSON_CACHE = 160;
const MAX_RSS_SAMPLES = 6;
const STATS_CACHE_TTL_MS = 10 * SEC;

class SystemOptimizer {
    constructor(customConfig = {}) {
        this.config = { ...DEFAULT_CONFIG, ...customConfig };
        this.isCleaning = false;
        this.autoCleanTimer = null;
        this.ramWatchdogTimer = null;
        this.lagProbeTimer = null;
        this.usageLogTimer = null;

        this.lastRamSweepAt = 0;
        this.lastDiskCleanAt = 0;
        this.noGainStreak = 0;
        this.cleanupHooks = new Map();
        this.verifiedJsonCache = new Map();
        this.credsHealthCache = { sig: '', valid: false };

        this.cachedSessionHealth = null;
        this.cachedSessionHealthAt = 0;
        this.cachedTempSizeMb = 0;
        this.cachedTempSizeAt = 0;

        this.lastCleanReport = null;
        this.totalFreedBytesSession = 0;
        this.totalFilesRemovedSession = 0;
        this.gcRuns = 0;
        this.criticalFlushes = 0;
        this.preemptiveFlushes = 0;

        const initRss = Math.round(process.memoryUsage().rss / (1024 * 1024));
        this.peakRssMb = initRss;
        this.rssSamples = [{ rssMb: initRss, ts: Date.now() }];
        this.eventLoopLagMs = 0;
        this.peakEventLoopLagMs = 0;
    }

    registerCleanupHook(name, fn) {
        if (name && typeof fn === 'function') this.cleanupHooks.set(name, fn);
    }

    unregisterCleanupHook(name) {
        this.cleanupHooks.delete(name);
    }

    getEffectiveRamLimits() {
        refreshContainerLimitMb();
        return {
            containerLimitMb: CONTAINER_LIMIT_MB,
            softLimitMb: this.config.ramSoftLimitMb,
            criticalLimitMb: this.config.ramCriticalLimitMb
        };
    }

    recordRssSample(rssMb) {
        if (rssMb > this.peakRssMb) this.peakRssMb = rssMb;
        this.rssSamples.push({ rssMb, ts: Date.now() });
        if (this.rssSamples.length > MAX_RSS_SAMPLES) {
            this.rssSamples.shift();
        }
    }

    getMemoryTrend() {
        if (this.rssSamples.length < 2) {
            return { direction: 'stable', deltaMb: 0, samples: this.rssSamples.length };
        }
        const first = this.rssSamples[0].rssMb;
        const last = this.rssSamples[this.rssSamples.length - 1].rssMb;
        const deltaMb = last - first;
        // ITEM 5 — trend থ্রেশহোল্ড শতাংশে: কন্টেইনারের 0.5% (আগের +10MB বাদ)।
        const trendMb = Math.max(1, Math.round(refreshContainerLimitMb() * 0.005));
        const direction = deltaMb >= trendMb ? 'rising' : (deltaMb <= -trendMb ? 'falling' : 'stable');
        return { direction, deltaMb, samples: this.rssSamples.length };
    }

    getRamPressureLevel() {
        const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
        if (rssMb > this.peakRssMb) this.peakRssMb = rssMb;
        if (rssMb >= this.config.ramCriticalLimitMb) return { level: 'critical', rssMb };
        if (rssMb >= this.config.ramSoftLimitMb) return { level: 'elevated', rssMb };
        return { level: 'normal', rssMb };
    }

    getTargetSize(targetPath, depth = 0) {
        if (depth > 5) return 0;
        try {
            const st = fs.lstatSync(targetPath);
            if (st.isSymbolicLink()) return 0;
            if (!st.isDirectory()) return st.size;
            let total = 0;
            for (const entry of fs.readdirSync(targetPath)) {
                total += this.getTargetSize(path.join(targetPath, entry), depth + 1);
            }
            return total;
        } catch {
            return 0;
        }
    }

    isCorruptJson(filePath, size, mtimeMs = 0) {
        if (size === 0) return true;
        if (size > 256 * 1024) return false;

        const sig = `${mtimeMs}:${size}`;
        if (mtimeMs && this.verifiedJsonCache.get(filePath) === sig) return false;

        try {
            const raw = fs.readFileSync(filePath, 'utf8');
            if (!raw || !raw.trim()) return true;
            JSON.parse(raw);
            if (mtimeMs) {
                if (this.verifiedJsonCache.size >= MAX_VERIFIED_JSON_CACHE) {
                    this.verifiedJsonCache.delete(this.verifiedJsonCache.keys().next().value);
                }
                this.verifiedJsonCache.set(filePath, sig);
            }
            return false;
        } catch {
            this.verifiedJsonCache.delete(filePath);
            return true;
        }
    }

    isCredsHealthy(filePath, size, mtimeMs = 0) {
        if (!size || size > 512 * 1024) return false;
        const sig = `${mtimeMs}:${size}`;
        if (mtimeMs && this.credsHealthCache.sig === sig) return this.credsHealthCache.valid;
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            const valid = Boolean(parsed && typeof parsed === 'object' && parsed.noiseKey && parsed.signedIdentityKey);
            if (mtimeMs) this.credsHealthCache = { sig, valid };
            return valid;
        } catch {
            return false;
        }
    }

    pruneCategory(items, keepCount, minFloor, maxAgeMs, now, verifyJson) {
        let removed = 0, corrupt = 0, freed = 0;
        if (!items.length) return { removed, corrupt, freed };

        items.sort((a, b) => b.mtimeMs - a.mtimeMs);
        const safeFloor = Math.min(keepCount, Math.max(0, minFloor));

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const overCap = i >= keepCount;
            const tooOld = (now - item.mtimeMs) > maxAgeMs;

            if (overCap || (tooOld && i >= safeFloor)) {
                try {
                    fs.rmSync(item.fullPath, { force: true });
                    this.verifiedJsonCache.delete(item.fullPath);
                    removed++;
                    freed += item.size;
                } catch {}
                continue;
            }

            if (verifyJson && item.name.endsWith('.json') && this.isCorruptJson(item.fullPath, item.size, item.mtimeMs)) {
                try {
                    fs.rmSync(item.fullPath, { force: true });
                    corrupt++;
                    freed += item.size;
                } catch {}
            }
        }
        return { removed, corrupt, freed };
    }

    pruneSingleSessionDir(dirPath, now, verifyJson, scaleFactor = 1) {
        let sessionRemoved = 0, corruptRemoved = 0, freedBytes = 0;
        if (!dirPath || !fs.existsSync(dirPath)) return { sessionRemoved, corruptRemoved, freedBytes };

        try {
            const files = fs.readdirSync(dirPath);
            const preKeys = [], sessions = [], senderKeys = [], lidMappings = [], deviceLists = [], tcTokens = [];

            for (const file of files) {
                if (isStrictlyProtectedSessionFile(file)) continue;
                const fullPath = path.join(dirPath, file);
                let st;
                try {
                    st = fs.lstatSync(fullPath);
                    if (st.isDirectory() || st.isSymbolicLink()) continue;
                } catch { continue; }

                if (st.size === 0) {
                    try {
                        fs.rmSync(fullPath, { force: true });
                        this.verifiedJsonCache.delete(fullPath);
                        corruptRemoved++;
                    } catch {}
                    continue;
                }

                const entry = { name: file, fullPath, mtimeMs: st.mtimeMs, size: st.size };
                if (file.startsWith('pre-key-')) preKeys.push(entry);
                else if (file.startsWith('session-')) sessions.push(entry);
                else if (file.startsWith('sender-key-')) senderKeys.push(entry);
                else if (file.startsWith('lid-mapping-')) lidMappings.push(entry);
                else if (file.startsWith('device-list-')) deviceLists.push(entry);
                else if (file.startsWith('tctoken-')) tcTokens.push(entry);
                else if ((now - st.mtimeMs) > this.config.maxOtherSessionAgeMs) {
                    try {
                        fs.rmSync(fullPath, { force: true });
                        this.verifiedJsonCache.delete(fullPath);
                        sessionRemoved++;
                        freedBytes += st.size;
                    } catch {}
                }
            }

            const cap = (n, floor) => Math.max(floor, Math.round(n * scaleFactor));
            const results = [
                this.pruneCategory(preKeys, cap(this.config.keepPreKeys, 12), this.config.minPreKeysFloor, this.config.maxPreKeyAgeMs, now, verifyJson),
                this.pruneCategory(sessions, cap(this.config.keepSessions, 18), this.config.minSessionsFloor, this.config.maxSessionAgeMs, now, verifyJson),
                this.pruneCategory(senderKeys, cap(this.config.keepSenderKeys, 12), this.config.minSenderKeysFloor, this.config.maxSessionAgeMs, now, verifyJson),
                this.pruneCategory(lidMappings, cap(this.config.keepLidMappings, 20), this.config.minAuxMappingFloor, this.config.maxAuxMappingAgeMs, now, false),
                this.pruneCategory(deviceLists, cap(this.config.keepDeviceLists, 20), this.config.minAuxMappingFloor, this.config.maxAuxMappingAgeMs, now, false),
                this.pruneCategory(tcTokens, cap(this.config.keepTcTokens, 15), this.config.minAuxMappingFloor, this.config.maxAuxMappingAgeMs, now, false)
            ];

            for (const r of results) {
                sessionRemoved += r.removed;
                corruptRemoved += r.corrupt;
                freedBytes += r.freed;
            }
        } catch {}

        return { sessionRemoved, corruptRemoved, freedBytes };
    }

    cleanDataOrphanTemps(now, minAgeMs) {
        let removed = 0, freed = 0;
        const dirs = [this.config.dataDir, path.join(this.config.dataDir, 'snapshots')];

        for (const dir of dirs) {
            if (!dir || !fs.existsSync(dir)) continue;
            try {
                for (const entry of fs.readdirSync(dir)) {
                    if (!ORPHAN_TMP_RE.test(entry)) continue;
                    const fullPath = path.join(dir, entry);
                    try {
                        const st = fs.lstatSync(fullPath);
                        if (st.isDirectory() || st.isSymbolicLink()) continue;
                        if ((now - st.mtimeMs) < minAgeMs) continue;
                        fs.rmSync(fullPath, { force: true });
                        removed++;
                        freed += st.size;
                    } catch {}
                }
            } catch {}
        }
        return { removed, freed };
    }

    deepClean(mode = 'manual') {
        if (this.isCleaning) {
            return {
                skipped: true, mode, reason: 'already_running',
                sessionRemoved: 0, corruptRemoved: 0, tempRemoved: 0, logsRemoved: 0, totalRemoved: 0, freedMb: 0
            };
        }

        this.isCleaning = true;
        const startedAt = Date.now();
        const isBoot = mode === 'boot';
        const isMemoryMode = mode === 'memory';
        const verifyJson = isBoot || mode === 'manual';
        const now = Date.now();

        let sessionRemoved = 0, corruptRemoved = 0, tempRemoved = 0, logsRemoved = 0, freedBytes = 0, hooksFlushed = 0;

        try {
            // runtime মোডেও প্রো-অ্যাক্টিভ হুক ফ্লাশ, যাতে র‍্যাম বাড়ার আগেই শান্ত থাকে
            if (isMemoryMode || mode === 'manual' || mode === 'runtime') {
                hooksFlushed = this.flushRegisteredHooks(mode);
                // Phase 5 B3 (Item 7b3) — verifiedJsonCache শুধু memory মোডে নয়,
                // manual/runtime-এও clear করা হয় (শুধু ভেরিফিকেশন ক্যাশ — মুছলে
                // পরের ভেরিফিকেশনে আবার যাচাই হবে, ডেটা হারাবে না)।
                this.verifiedJsonCache.clear();
            }

            const skipDiskScan = isMemoryMode && ((now - this.lastDiskCleanAt) < this.config.memoryModeDiskSkipMs);

            if (!skipDiskScan) {
                // ১) প্রাইমারি ./session প্রুন
                const primaryRes = this.pruneSingleSessionDir(this.config.sessionDir, now, verifyJson, 1);
                sessionRemoved += primaryRes.sessionRemoved;
                corruptRemoved += primaryRes.corruptRemoved;
                freedBytes += primaryRes.freedBytes;

                // ২) মাল্টি-সেশন ./sessions/* নিরাপদে প্রুন (সাব-সেশন ডিস্ক ব্লোট প্রতিরোধ)
                const subRoot = this.config.sessionsRootDir;
                if (subRoot && fs.existsSync(subRoot)) {
                    try {
                        for (const d of fs.readdirSync(subRoot, { withFileTypes: true })) {
                            if (!d.isDirectory()) continue;
                            const subRes = this.pruneSingleSessionDir(path.join(subRoot, d.name), now, verifyJson, 0.7);
                            sessionRemoved += subRes.sessionRemoved;
                            corruptRemoved += subRes.corruptRemoved;
                            freedBytes += subRes.freedBytes;
                        }
                    } catch {}
                }

                // ৩) টেম্প ফোল্ডার ক্লিন
                const scannedDirs = new Set();
                const tempMinAge = isBoot
                    ? 0
                    : (mode === 'manual' || isMemoryMode)
                        ? this.config.manualTempMinAgeMs
                        : this.config.runtimeTempMinAgeMs;

                for (const dir of this.config.tempDirs) {
                    if (!dir) continue;
                    const absDir = path.resolve(dir);
                    if (scannedDirs.has(absDir) || !fs.existsSync(absDir)) continue;
                    scannedDirs.add(absDir);

                    try {
                        for (const entry of fs.readdirSync(absDir)) {
                            if (entry === '.gitkeep' || entry === '.keep') continue;
                            const fullPath = path.join(absDir, entry);
                            try {
                                const st = fs.lstatSync(fullPath);
                                if (st.isSymbolicLink()) continue;
                                if (tempMinAge > 0 && (now - st.mtimeMs) < tempMinAge) continue;
                                const size = this.getTargetSize(fullPath);
                                fs.rmSync(fullPath, { recursive: true, force: true });
                                tempRemoved++;
                                freedBytes += size;
                            } catch {}
                        }
                    } catch {}
                }

                // ৪) সিস্টেম /tmp নিরাপদ মিডিয়া/টেম্প ক্লিন
                const sysTmp = os.tmpdir();
                const absSysTmp = sysTmp ? path.resolve(sysTmp) : '';
                if (absSysTmp && !scannedDirs.has(absSysTmp) && fs.existsSync(absSysTmp)) {
                    try {
                        const minAge = isBoot ? this.config.sysTmpBootMinAgeMs : this.config.sysTmpRuntimeMinAgeMs;
                        for (const entry of fs.readdirSync(absSysTmp)) {
                            const ext = path.extname(entry).toLowerCase();
                            if (!SAFE_SYS_TMP_EXTS.has(ext)) continue;
                            const fullPath = path.join(absSysTmp, entry);
                            try {
                                const st = fs.lstatSync(fullPath);
                                if (st.isDirectory() || st.isSymbolicLink()) continue;
                                if ((now - st.mtimeMs) < minAge) continue;
                                fs.rmSync(fullPath, { force: true });
                                tempRemoved++;
                                freedBytes += st.size;
                            } catch {}
                        }
                    } catch {}
                }

                // ৫) data/ ও data/snapshots/ অরফ্যান .tmp ক্লিন (.bak কখনো স্পর্শ করবে না)
                const dataTmpRes = this.cleanDataOrphanTemps(now, isBoot ? 0 : this.config.orphanTmpMinAgeMs);
                tempRemoved += dataTmpRes.removed;
                freedBytes += dataTmpRes.freed;

                // ৬) রুট ও ./logs ফোল্ডারের পুরোনো/বড় .log এবং জাঙ্ক ফাইল ক্লিন
                const seenLogDirs = new Set();
                for (const relLogDir of this.config.logDirs) {
                    const absLogDir = path.resolve(relLogDir);
                    if (seenLogDirs.has(absLogDir) || !fs.existsSync(absLogDir)) continue;
                    seenLogDirs.add(absLogDir);
                    try {
                        for (const entry of fs.readdirSync(absLogDir)) {
                            const ext = path.extname(entry).toLowerCase();
                            if (!ROOT_JUNK_EXTS.has(ext) && ext !== '.log') continue;
                            const fullPath = path.join(absLogDir, entry);
                            try {
                                const st = fs.lstatSync(fullPath);
                                if (st.isDirectory() || st.isSymbolicLink()) continue;
                                if (tempMinAge > 0 && (now - st.mtimeMs) < tempMinAge) continue;

                                if (ext === '.log') {
                                    const isBigOrOld = st.size > this.config.maxLogSizeBytes || (now - st.mtimeMs) > this.config.maxLogAgeMs;
                                    if (!isBigOrOld) continue;
                                    fs.rmSync(fullPath, { force: true });
                                    logsRemoved++;
                                    freedBytes += st.size;
                                } else {
                                    fs.rmSync(fullPath, { force: true });
                                    tempRemoved++;
                                    freedBytes += st.size;
                                }
                            } catch {}
                        }
                    } catch {}
                }

                this.lastDiskCleanAt = now;
                this.cachedSessionHealthAt = 0;
                this.cachedTempSizeAt = 0;
            }

            const totalRemoved = sessionRemoved + corruptRemoved + tempRemoved + logsRemoved;
            const freedMb = Number((freedBytes / (1024 * 1024)).toFixed(2));
            const durationMs = Date.now() - startedAt;

            this.totalFreedBytesSession += freedBytes;
            this.totalFilesRemovedSession += totalRemoved;

            const report = {
                skipped: false, mode, diskScanSkipped: skipDiskScan,
                at: new Date().toISOString(), durationMs,
                sessionRemoved, corruptRemoved, tempRemoved, logsRemoved,
                totalRemoved, hooksFlushed, freedBytes, freedMb
            };
            this.lastCleanReport = report;

            if (totalRemoved > 0 || mode === 'manual' || isBoot) {
                console.log(
                    chalk.cyan(
                        `[OPT:${mode}] Session:${sessionRemoved} Corrupt:${corruptRemoved} Temp:${tempRemoved} Logs:${logsRemoved} | Freed ${freedMb}MB (${durationMs}ms)`
                    )
                );
            }

            return report;
        } finally {
            this.isCleaning = false;
        }
    }

    flushRegisteredHooks(reason = 'memory') {
        let flushed = 0;
        for (const [name, fn] of this.cleanupHooks.entries()) {
            try {
                const res = fn(reason);
                if (res && typeof res.catch === 'function') {
                    res.catch((err) => console.warn(chalk.yellow(`[OPT-HOOK:${name}]`), err?.message || 'err'));
                }
                flushed++;
            } catch (err) {
                console.warn(chalk.yellow(`[OPT-HOOK:${name}]`), err?.message || 'err');
            }
        }
        return flushed;
    }

    triggerGc(passes = 1) {
        if (typeof global.gc === 'function') {
            try {
                for (let i = 0; i < Math.min(passes, 2); i++) {
                    global.gc();
                    this.gcRuns++;
                }
                return true;
            } catch {}
        }
        return false;
    }

    emergencyMemoryFlush(reason = 'emergency') {
        const beforeMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
        const hooksFlushed = this.flushRegisteredHooks(reason);
        this.verifiedJsonCache.clear();
        const gcRan = this.triggerGc(2);
        const afterMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
        return { beforeMb, afterMb, freedMb: Math.max(0, beforeMb - afterMb), hooksFlushed, gcRan };
    }

    checkMemoryPressure() {
        const mem = process.memoryUsage();
        const rssMb = Math.round(mem.rss / (1024 * 1024));
        this.recordRssSample(rssMb);

        const { softLimitMb, criticalLimitMb } = this.getEffectiveRamLimits();
        const trend = this.getMemoryTrend();
        const now = Date.now();

        // প্রি-এম্পটিভ ট্রেন্ড গার্ড: সফট লিমিটের কাছাকাছি থেকে র‍্যাম দ্রুত বাড়তে থাকলে (কন্টেইনারের 0.5%) চুপচাপ আগেভাগেই ক্যাশ সাফ করবে
        const trendGuardMb = Math.max(1, Math.round(refreshContainerLimitMb() * 0.005));
        if (rssMb < softLimitMb) {
            this.noGainStreak = 0;
            if (trend.deltaMb >= trendGuardMb && rssMb >= (softLimitMb - trendGuardMb) && (now - this.lastRamSweepAt) >= this.config.ramSweepCooldownMs) {
                this.lastRamSweepAt = now;
                this.preemptiveFlushes++;
                this.flushRegisteredHooks('preemptive');
                this.triggerGc(1);
            }
            return { elevated: false, rssMb, trend };
        }

        const isCritical = rssMb >= criticalLimitMb;
        const baseCd = isCritical ? this.config.criticalSweepCooldownMs : this.config.ramSweepCooldownMs;
        const maxCd = isCritical ? this.config.maxCriticalBackoffMs : this.config.maxSoftBackoffMs;
        const effectiveCooldown = Math.min(maxCd, baseCd * Math.pow(2, Math.min(this.noGainStreak, 3)));

        if (now - this.lastRamSweepAt < effectiveCooldown) {
            return { elevated: true, rssMb, cooledDown: true, isCritical, backoffSec: Math.round(effectiveCooldown / 1000) };
        }

        this.lastRamSweepAt = now;
        const abMb = Math.round((mem.arrayBuffers || 0) / (1024 * 1024));

        if (isCritical) {
            this.criticalFlushes++;
            this.emergencyMemoryFlush('critical');
        } else {
            this.flushRegisteredHooks('memory');
            this.verifiedJsonCache.clear();
            this.triggerGc(1);
        }

        const afterMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
        const deltaMb = rssMb - afterMb;

        if (deltaMb < 3) this.noGainStreak = Math.min(this.noGainStreak + 1, 4);
        else this.noGainStreak = 0;

        if (isCritical || deltaMb >= 2) {
            console.log(
                chalk.yellow(`[RAM-GUARD] ${isCritical ? 'CRITICAL' : 'HIGH'} (${rssMb}->${afterMb}/${CONTAINER_LIMIT_MB}MB | Buf:${abMb}MB)`)
            );
        }

        return { elevated: true, beforeMb: rssMb, afterMb, isCritical };
    }

    inspectSessionHealth(force = false) {
        const now = Date.now();
        if (!force && this.cachedSessionHealth && (now - this.cachedSessionHealthAt) < STATS_CACHE_TTL_MS) {
            return this.cachedSessionHealth;
        }

        const stats = {
            exists: false, credsValid: false, totalFiles: 0, protectedFiles: 0,
            preKeys: 0, sessions: 0, senderKeys: 0, lidMappings: 0, deviceLists: 0, tcTokens: 0,
            otherFiles: 0, sizeMb: 0, subSessionCount: 0, subSessionFiles: 0
        };

        const { sessionDir, sessionsRootDir } = this.config;
        let totalBytes = 0;

        if (sessionDir && fs.existsSync(sessionDir)) {
            stats.exists = true;
            try {
                for (const file of fs.readdirSync(sessionDir)) {
                    const fullPath = path.join(sessionDir, file);
                    try {
                        const st = fs.lstatSync(fullPath);
                        if (st.isDirectory() || st.isSymbolicLink()) continue;
                        stats.totalFiles++;
                        totalBytes += st.size;

                        if (file === 'creds.json') stats.credsValid = this.isCredsHealthy(fullPath, st.size, st.mtimeMs);
                        if (isStrictlyProtectedSessionFile(file)) stats.protectedFiles++;
                        else if (file.startsWith('pre-key-')) stats.preKeys++;
                        else if (file.startsWith('session-')) stats.sessions++;
                        else if (file.startsWith('sender-key-')) stats.senderKeys++;
                        else if (file.startsWith('lid-mapping-')) stats.lidMappings++;
                        else if (file.startsWith('device-list-')) stats.deviceLists++;
                        else if (file.startsWith('tctoken-')) stats.tcTokens++;
                        else stats.otherFiles++;
                    } catch {}
                }
            } catch {}
        }

        if (sessionsRootDir && fs.existsSync(sessionsRootDir)) {
            try {
                for (const d of fs.readdirSync(sessionsRootDir, { withFileTypes: true })) {
                    if (!d.isDirectory()) continue;
                    stats.subSessionCount++;
                    const subDir = path.join(sessionsRootDir, d.name);
                    try {
                        for (const f of fs.readdirSync(subDir)) {
                            const st = fs.lstatSync(path.join(subDir, f));
                            if (!st.isDirectory() && !st.isSymbolicLink()) {
                                stats.subSessionFiles++;
                                totalBytes += st.size;
                            }
                        }
                    } catch {}
                }
            } catch {}
        }

        stats.sizeMb = Number((totalBytes / (1024 * 1024)).toFixed(2));
        this.cachedSessionHealth = stats;
        this.cachedSessionHealthAt = now;
        return stats;
    }

    getCachedTempSizeMb(force = false) {
        const now = Date.now();
        if (!force && (now - this.cachedTempSizeAt) < STATS_CACHE_TTL_MS) return this.cachedTempSizeMb;
        let tempBytes = 0;
        const seen = new Set();
        for (const dir of this.config.tempDirs) {
            if (!dir) continue;
            const abs = path.resolve(dir);
            if (seen.has(abs) || !fs.existsSync(abs)) continue;
            seen.add(abs);
            tempBytes += this.getTargetSize(abs);
        }
        this.cachedTempSizeMb = Number((tempBytes / (1024 * 1024)).toFixed(2));
        this.cachedTempSizeAt = now;
        return this.cachedTempSizeMb;
    }

    formatUptimeBn(seconds) {
        const s = Math.floor(seconds);
        const days = Math.floor(s / 86400);
        const hours = Math.floor((s % 86400) / 3600);
        const mins = Math.floor((s % 3600) / 60);
        const parts = [];
        if (days > 0) parts.push(`${days} দিন`);
        if (hours > 0) parts.push(`${hours} ঘণ্টা`);
        parts.push(`${mins} মিনিট`);
        return parts.join(' ');
    }

    getMemorySnapshot() {
        refreshContainerLimitMb();
        const mem = process.memoryUsage();
        const rssMb = Math.round(mem.rss / (1024 * 1024));
        if (rssMb > this.peakRssMb) this.peakRssMb = rssMb;
        let heapLimitMb = 0;
        try {
            heapLimitMb = Math.round((v8.getHeapStatistics().heap_size_limit || 0) / (1024 * 1024));
        } catch {}
        return {
            rssMb,
            peakRssMb: this.peakRssMb,
            containerLimitMb: CONTAINER_LIMIT_MB,
            usagePct: Math.min(100, Math.round((rssMb / CONTAINER_LIMIT_MB) * 100)),
            heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
            heapTotalMb: Math.round(mem.heapTotal / (1024 * 1024)),
            heapLimitMb,
            externalMb: Math.round((mem.external || 0) / (1024 * 1024)),
            arrayBuffersMb: Math.round((mem.arrayBuffers || 0) / (1024 * 1024))
        };
    }

    getSystemStats(force = false) {
        const memSnap = this.getMemorySnapshot();
        // ITEM 5 — কন্টেইনারের মান, হোস্টের নয়: total = কন্টেইনার লিমিট,
        // free = লিমিট − বর্তমান RSS।
        const totalSysMb = memSnap.containerLimitMb;
        const freeSysMb = Math.max(0, memSnap.containerLimitMb - memSnap.rssMb);
        const hwSnap = hardwareScanner?.getHardwareSnapshot?.() || null;
        const vcpuCount = hwSnap?.vcpu || getHostCpuCountFallback();
        const rawLoad1m = Number(os.loadavg()[0] || 0);
        const uptimeSec = process.uptime();
        const session = this.inspectSessionHealth(force);
        const tempSizeMb = this.getCachedTempSizeMb(force);
        const { softLimitMb, criticalLimitMb } = this.getEffectiveRamLimits();
        const trend = this.getMemoryTrend();

        let healthScore = 100;
        if (!session.credsValid) healthScore -= 35;
        if (memSnap.rssMb >= criticalLimitMb) healthScore -= 30;
        else if (memSnap.rssMb >= softLimitMb) healthScore -= 15;
        else if (memSnap.rssMb >= Math.round(softLimitMb * 0.88)) healthScore -= 5;

        if (session.totalFiles > 700) healthScore -= 20;
        else if (session.totalFiles > 420) healthScore -= 10;

        if (tempSizeMb > 40) healthScore -= 10;
        if (this.eventLoopLagMs > 250) healthScore -= 10;

        healthScore = Math.max(0, Math.min(100, healthScore));
        const statusEmoji = healthScore >= 85 ? '🟢' : healthScore >= 60 ? '🟡' : '🔴';

        return {
            healthScore, statusEmoji,
            rssMb: memSnap.rssMb, peakRssMb: memSnap.peakRssMb,
            containerLimitMb: memSnap.containerLimitMb, ramUsagePct: memSnap.usagePct,
            softLimitMb, criticalLimitMb, trend,
            heapUsedMb: memSnap.heapUsedMb, heapTotalMb: memSnap.heapTotalMb,
            heapLimitMb: memSnap.heapLimitMb, externalMb: memSnap.externalMb,
            arrayBuffersMb: memSnap.arrayBuffersMb,
            eventLoopLagMs: this.eventLoopLagMs, peakEventLoopLagMs: this.peakEventLoopLagMs,
            gcRuns: this.gcRuns, criticalFlushes: this.criticalFlushes, preemptiveFlushes: this.preemptiveFlushes,
            totalSysMb, freeSysMb, uptimeSec: Math.floor(uptimeSec), uptimeBn: this.formatUptimeBn(uptimeSec),
            nodeVersion: process.version, platform: `${os.platform()}/${os.arch()}`,
            cpuLoad1m: Number((rawLoad1m / Math.max(1, vcpuCount)).toFixed(2)),
            cpuLoadRaw1m: Number(rawLoad1m.toFixed(2)),
            vcpuCount, vcpuUnlimited: Boolean(hwSnap?.vcpuUnlimited),
            diskTotalMb: hwSnap?.diskTotalMb ?? null, diskFreeMb: hwSnap?.diskFreeMb ?? null, diskFreePct: hwSnap?.diskFreePct ?? null,
            session, tempSizeMb, registeredHooks: this.cleanupHooks.size,
            lastClean: this.lastCleanReport,
            totalFreedMbSinceBoot: Number((this.totalFreedBytesSession / (1024 * 1024)).toFixed(2)),
            totalRemovedSinceBoot: this.totalFilesRemovedSession
        };
    }

    // v8.0 U16 A3.6 — usage visibility (RSS + disk, so the next sizing is
    // evidence, not a guess — §1.5: live memory/disk was UNVERIFIED).
    // One cheap snapshot: process memory + disk free where media lands +
    // active downloads + queue depth. Never throws — a missing figure is
    // null, never a crash in the 5-min timer or .dash.
    getUsageSnapshot() {
        let snap = null;
        try {
            const mem = process.memoryUsage();
            const rssMb = Math.round(mem.rss / (1024 * 1024));
            const heapUsedMb = Math.round(mem.heapUsed / (1024 * 1024));
            let diskFreeMb = null;
            try {
                const st = fs.statfsSync(process.cwd());
                if (st && Number(st.bavail) >= 0 && Number(st.bsize) > 0) {
                    diskFreeMb = Math.round((Number(st.bavail) * Number(st.bsize)) / (1024 * 1024));
                }
            } catch {}
            if (diskFreeMb === null) {
                try { diskFreeMb = this.getSystemStats()?.diskFreeMb ?? null; } catch {}
            }
            let activeDownloads = null;
            try {
                const apkEngine = require('./media/apkEngine');
                if (typeof apkEngine?._flightSize === 'function') activeDownloads = apkEngine._flightSize();
            } catch {}
            let queueDepth = null;
            let waitingGlobalTasks = null;
            try {
                const q = global.chatQueue;
                if (q) {
                    if (typeof q.getStats === 'function') {
                        const qs = q.getStats() || {};
                        waitingGlobalTasks = typeof qs.waitingGlobalTasks === 'number' ? qs.waitingGlobalTasks : null;
                    }
                    let pending = 0;
                    if (q.locks instanceof Map) {
                        for (const st of q.locks.values()) pending += Number(st?.pendingCount || 0);
                    }
                    queueDepth = pending + (waitingGlobalTasks || 0);
                }
            } catch {}
            snap = {
                rssMb, heapUsedMb, diskFreeMb, activeDownloads,
                queueDepth, waitingGlobalTasks,
                uptimeSec: Math.floor(process.uptime()),
            };
            snap.line = this.formatUsageLine(snap);
        } catch {}
        return snap;
    }

    formatUsageLine(snap = {}) {
        const s = snap && typeof snap === 'object' ? snap : {};
        const num = (v, unit = '') => (typeof v === 'number' && Number.isFinite(v) ? `${v}${unit}` : '?');
        const disk = typeof s.diskFreeMb === 'number'
            ? (s.diskFreeMb >= 1024 ? `${(s.diskFreeMb / 1024).toFixed(1)}GB` : `${s.diskFreeMb}MB`)
            : '?';
        const up = typeof s.uptimeSec === 'number'
            ? `${Math.floor(s.uptimeSec / 3600)}ঘ ${Math.floor((s.uptimeSec % 3600) / 60)}মি`
            : '?';
        return `RAM ${num(s.rssMb, 'MB')} • হিপ ${num(s.heapUsedMb, 'MB')} • ডিস্ক খালি ${disk} • ডাউনলোড ${num(s.activeDownloads)}টি • কিউ ${num(s.queueDepth)}টি • আপটাইম ${up}`;
    }

    // Fix 3.3 (Item 3 §2.2) — small admission-time snapshot for the
    // multi-session CPU-load guard: normalized 1-minute load + disk
    // figures, reused from getSystemStats() (no new measurement here).
    // Returns null when the stats cannot be read (the caller then never
    // blocks admission on missing data).
    getCpuLoadSnapshot() {
        try {
            const s = this.getSystemStats();
            if (!s || !Number.isFinite(s.cpuLoad1m)) return null;
            return {
                cpuLoad1m: s.cpuLoad1m,
                cpuLoadRaw1m: s.cpuLoadRaw1m,
                vcpuCount: s.vcpuCount,
                vcpuUnlimited: Boolean(s.vcpuUnlimited),
                diskTotalMb: s.diskTotalMb ?? null,
                diskFreeMb: s.diskFreeMb ?? null,
                diskFreePct: s.diskFreePct ?? null
            };
        } catch { return null; }
    }

    formatCleanReport(report) {
        if (!report || report.skipped) return '🧹 ক্লিনিং এখন চলছে, কয়েক সেকেন্ড পর আবার চেষ্টা করো।';
        const stats = this.getSystemStats(true);
        const be = getButtonEngineCached();
        const th = be?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };
        const gauge = be?.buildProgressBar ? be.buildProgressBar(stats.rssMb, stats.containerLimitMb, 8) : `${stats.ramUsagePct}%`;

        return [
            `${th.topLeft} 🧹 *Ishak Ai • ডিপ ক্লিন রিপোর্ট*`,
            `${th.side} ${th.bullet} সেশন ফাইল ক্লিন: *${report.sessionRemoved}টি* | নষ্ট: *${report.corruptRemoved}টি*`,
            `${th.side} ${th.bullet} টেম্প/লগ ক্লিন: *${report.tempRemoved + report.logsRemoved}টি* | হুক ফ্লাশ: *${report.hooksFlushed || 0}টি*`,
            `${th.side} ${th.bullet} ফ্রি স্পেস: *${report.freedMb} MB* (\`${report.durationMs}ms\`)`,
            `${th.side} 📂 সেশন: *${stats.session.totalFiles}টি*${stats.session.subSessionCount ? ` + ${stats.session.subSessionCount} সাব` : ''} (${stats.session.sizeMb} MB)`,
            `${th.side} ⚡ র‍্যাম: *${stats.rssMb}/${stats.containerLimitMb} MB* \`${gauge}\` | হেলথ: ${stats.statusEmoji} *${stats.healthScore}/100*`,
            th.bot
        ].join('\n');
    }

    formatHealthReport(extraLines = []) {
        const s = this.getSystemStats();
        const ver = String(settings?.version || '2.2.0-ULTRA').replace(/^v/i, '');
        const be = getButtonEngineCached();
        const th = be?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };
        const gauge = be?.buildProgressBar ? be.buildProgressBar(s.rssMb, s.containerLimitMb, 8) : `${s.ramUsagePct}%`;
        const trendIcon = s.trend?.direction === 'rising' ? '📈' : (s.trend?.direction === 'falling' ? '📉' : '➖');

        const lines = [
            `${th.topLeft} 🩺 *Ishak Ai v${ver} হেলথ*`,
            `${th.side} ${th.bullet} স্কোর: ${s.statusEmoji} *${s.healthScore}/100* (Lag: \`${s.eventLoopLagMs}ms\`)`,
            `${th.side} ${th.bullet} র‍্যাম: *${s.rssMb}/${s.containerLimitMb} MB* \`${gauge}\` ${trendIcon}`,
            `${th.side} ${th.bullet} ডিটেইল: Peak \`${s.peakRssMb}MB\` | Heap \`${s.heapUsedMb}MB\` | Buf \`${s.arrayBuffersMb}MB\``,
            `${th.side} ${th.bullet} গার্ড: Soft \`${s.softLimitMb}MB\` | Crit \`${s.criticalLimitMb}MB\` | GC: ${s.gcRuns}x`,
            `${th.side} ${th.bullet} আপটাইম: *${s.uptimeBn}* | Node \`${s.nodeVersion}\``,
            `${th.side} ${th.bullet} সেশন: *${s.session.totalFiles}টি*${s.session.subSessionCount ? ` (+${s.session.subSessionCount} সাব)` : ''} (${s.session.sizeMb} MB | Creds: ${s.session.credsValid ? '✅' : '❌'})`,
            `${th.side} ${th.bullet} টেম্প: *${s.tempSizeMb} MB* | হুক: *${s.registeredHooks}টি*`
        ];

        if (Array.isArray(extraLines) && extraLines.length) {
            lines.push(...extraLines.map((l) => `${th.side} ${l}`));
        }
        if (s.lastClean) {
            lines.push(`${th.side} 🧹 শেষ ক্লিন (${s.lastClean.mode}): *${s.lastClean.totalRemoved}টি* (${s.lastClean.freedMb} MB)`);
        }
        lines.push(th.bot);
        return lines.join('\n');
    }

    getOptimizerDiagnostics() {
        return {
            limits: this.getEffectiveRamLimits(),
            memory: this.getMemorySnapshot(),
            trend: this.getMemoryTrend(),
            eventLoopLagMs: this.eventLoopLagMs,
            peakEventLoopLagMs: this.peakEventLoopLagMs,
            gcRuns: this.gcRuns,
            criticalFlushes: this.criticalFlushes,
            preemptiveFlushes: this.preemptiveFlushes,
            hooks: Array.from(this.cleanupHooks.keys())
        };
    }

    start(overrideConfig = {}) {
        const safeOverride = { ...(overrideConfig || {}) };
        // কন্টেইনারের আসল Cgroup লিমিটের চেয়ে ছোট পুরোনো মান ইগনোর করা (যেন ২৯৪MB কন্টেইনারে স্প্যাম না হয়)
        if (!process.env.RAM_SOFT_LIMIT_MB && safeOverride.ramSoftLimitMb && safeOverride.ramSoftLimitMb < AUTO_RAM_LIMITS.softLimitMb) {
            delete safeOverride.ramSoftLimitMb;
        }
        if (!process.env.RAM_CRITICAL_LIMIT_MB && safeOverride.ramCriticalLimitMb && safeOverride.ramCriticalLimitMb < AUTO_RAM_LIMITS.criticalLimitMb) {
            delete safeOverride.ramCriticalLimitMb;
        }
        this.config = { ...this.config, ...safeOverride };
        this.stop();

        if (process.env.CI !== 'true' && process.env.GITHUB_ACTIONS !== 'true') {
            this.deepClean('boot');
        }

        this.autoCleanTimer = setInterval(() => {
            this.deepClean('runtime');
        }, this.config.autoCleanIntervalMs);
        if (this.autoCleanTimer.unref) this.autoCleanTimer.unref();

        this.ramWatchdogTimer = setInterval(() => {
            this.checkMemoryPressure();
        }, this.config.ramCheckIntervalMs);
        if (this.ramWatchdogTimer.unref) this.ramWatchdogTimer.unref();

        let lastNs = process.hrtime.bigint();
        this.lagProbeTimer = setInterval(() => {
            const nowNs = process.hrtime.bigint();
            const elapsedMs = Number(nowNs - lastNs) / 1e6;
            const lag = Math.max(0, Math.round(elapsedMs - 30000));
            this.eventLoopLagMs = lag;
            if (lag > this.peakEventLoopLagMs && lag < 60000) this.peakEventLoopLagMs = lag;
            lastNs = nowNs;
        }, 30 * SEC);
        if (this.lagProbeTimer.unref) this.lagProbeTimer.unref();

        // v8.0 U16 A3.6 — usage-visibility log line every 5 min (RSS +
        // disk + downloads + queue). Unref'd — never keeps the process
        // alive; the snapshot never throws, so the timer cannot crash
        // the bot.
        this.usageLogTimer = setInterval(() => {
            try {
                const snap = this.getUsageSnapshot();
                if (snap && snap.line) console.log('[USAGE]', snap.line);
            } catch {}
        }, 5 * MIN);
        if (this.usageLogTimer.unref) this.usageLogTimer.unref();

        global.systemOptimizer = this;
        global.deepCleanBot = (mode = 'manual') => this.deepClean(mode);
        return this;
    }

    stop() {
        if (this.autoCleanTimer) { clearInterval(this.autoCleanTimer); this.autoCleanTimer = null; }
        if (this.ramWatchdogTimer) { clearInterval(this.ramWatchdogTimer); this.ramWatchdogTimer = null; }
        if (this.lagProbeTimer) { clearInterval(this.lagProbeTimer); this.lagProbeTimer = null; }
        if (this.usageLogTimer) { clearInterval(this.usageLogTimer); this.usageLogTimer = null; }
    }
}

const optimizer = new SystemOptimizer();

module.exports = {
    SystemOptimizer,
    optimizer,
    detectContainerMemoryLimitMb,
    startOptimizer: (cfg) => optimizer.start(cfg),
    stopOptimizer: () => optimizer.stop(),
    deepClean: (mode) => optimizer.deepClean(mode),
    checkMemoryPressure: () => optimizer.checkMemoryPressure(),
    emergencyMemoryFlush: (reason) => optimizer.emergencyMemoryFlush(reason),
    getEffectiveRamLimits: () => optimizer.getEffectiveRamLimits(),
    getRamPressureLevel: () => optimizer.getRamPressureLevel(),
    getMemorySnapshot: () => optimizer.getMemorySnapshot(),
    getUsageSnapshot: () => optimizer.getUsageSnapshot(),
    formatUsageLine: (snap) => optimizer.formatUsageLine(snap),
    getMemoryTrend: () => optimizer.getMemoryTrend(),
    getOptimizerDiagnostics: () => optimizer.getOptimizerDiagnostics(),
    inspectSessionHealth: (force) => optimizer.inspectSessionHealth(force),
    flushRegisteredHooks: (reason) => optimizer.flushRegisteredHooks(reason),
    runAllCleanupHooks: (reason) => optimizer.flushRegisteredHooks(reason || 'manual'),
    getSystemStats: (force) => optimizer.getSystemStats(force),
    getCpuLoadSnapshot: () => optimizer.getCpuLoadSnapshot(),
    formatCleanReport: (r) => optimizer.formatCleanReport(r),
    formatHealthReport: (extra) => optimizer.formatHealthReport(extra),
    registerCleanupHook: (name, fn) => optimizer.registerCleanupHook(name, fn),
    unregisterCleanupHook: (name) => optimizer.unregisterCleanupHook(name)
};
