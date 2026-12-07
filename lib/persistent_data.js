/**
 * PRIME MONIR • Maya v2.0 ULTRA — Bulletproof Runtime Data & Session Vault
 * Tuned for 256MB RAM (Incremental mtime:size Backup, Zero Event-Loop Thrash, Logout-Safe Session Vault)
 * 100% Backward-Compatible Exports + Dual Rolling Creds Backup & Smart Restore
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SESSION_DIR = path.join(ROOT, 'session');
const STORE_FILE = path.join(ROOT, 'baileys_store.json');

const BACKUP_DIR = path.join(ROOT, '.mahiru-backup');
const BACKUP_DATA_DIR = path.join(BACKUP_DIR, 'data');
const BACKUP_SESSION_DIR = path.join(BACKUP_DIR, 'session');
const BACKUP_STORE_FILE = path.join(BACKUP_DIR, 'baileys_store.json');
const CREDS_LIVE_FILE = path.join(SESSION_DIR, 'creds.json');
const CREDS_VAULT_FILE = path.join(BACKUP_SESSION_DIR, 'creds.json');
const CREDS_PREV_FILE = path.join(BACKUP_SESSION_DIR, 'creds.prev.json');
// Item 2 — 401 logout tombstone (data/.logged_out): written by
// purgeSessionBackup, checked by restoreSession and the SESSION_ID bootstrap
// in index.js. Cleared ONLY when backupSession backs up new registered creds
// (i.e. a successful fresh pairing).
const TOMBSTONE_FILE = path.join(DATA_DIR, '.logged_out');

function writeTombstone(reason = 'loggedOut') {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmp = `${TOMBSTONE_FILE}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify({ reason, at: new Date().toISOString() }), 'utf8');
        fs.renameSync(tmp, TOMBSTONE_FILE);
    } catch {}
}

function clearTombstone() {
    try { if (fs.existsSync(TOMBSTONE_FILE)) fs.unlinkSync(TOMBSTONE_FILE); } catch {}
}

function hasTombstone() {
    try { return fs.existsSync(TOMBSTONE_FILE); } catch { return false; }
}

// ২৫৬MB RAM ফ্রেন্ডলি কনফিগারেশন
const BACKUP_INTERVAL_MS = 45 * 1000;          // প্রতি ৪৫ সেকেন্ডে ইনক্রিমেন্টাল চেক (অপরিবর্তিত ফাইলে ০ms I/O)
const MAX_JSON_PARSE_BYTES = 4 * 1024 * 1024;  // ৪MB-এর বড় ফাইল JSON.parse না করে OOM প্রতিরোধ
const MAX_BACKUP_FILE_BYTES = 6 * 1024 * 1024; // ৬MB-এর বড় ফাইল স্কিপ
const MAX_FINGERPRINT_CACHE = 300;

// যে সেশন ফাইলগুলো লগইন ধরে রাখার জন্য অপরিহার্য (ডিসপোজেবল pre-key/session নয়)
function isCriticalSessionFile(name = '') {
    return (
        name === 'creds.json' ||
        name.startsWith('app-state-sync-') ||
        name.startsWith('lid-mapping-') ||
        name.startsWith('tctoken-') ||
        name.startsWith('device-list-')
    );
}

// ব্যাকআপে বাদ পড়বে যেসব অস্থায়ী ফাইল ও ডিরেক্টরি
function isSkippedEntry(name = '') {
    return (
        !name ||
        name === 'snapshots' ||
        name.startsWith('.') ||
        /\.tmp(?:[.-]|$)/i.test(name) ||
        /\.restore(?:[.-]|$)/i.test(name) ||
        /\.bak$/i.test(name)
    );
}

let backupTimer = null;
let started = false;
let isBackingUp = false;

const fileFingerprints = new Map(); // absPath -> "mtimeMs:size"
const vaultMetrics = {
    lastBackupAt: 0,
    lastRestoreAt: 0,
    filesBackedUp: 0,
    filesRestored: 0,
    sessionCredsProtected: false,
    lastError: ''
};

// ==================================================
// ১. নিরাপদ JSON ও রেজিস্টার্ড সেশন ভ্যালিডেটর
// ==================================================
function safeStat(filePath) {
    try {
        const st = fs.lstatSync(filePath);
        return st.isSymbolicLink() ? null : st;
    } catch {
        return null;
    }
}

function readAndParseJson(filePath) {
    const st = safeStat(filePath);
    if (!st || !st.isFile() || st.size === 0 || st.size > MAX_JSON_PARSE_BYTES) return null;
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

function isValidJson(filePath) {
    return readAndParseJson(filePath) !== null;
}

function isValidRegisteredCreds(filePath) {
    const parsed = readAndParseJson(filePath);
    return Boolean(
        parsed &&
        typeof parsed === 'object' &&
        parsed.registered === true &&
        parsed.me?.id &&
        parsed.noiseKey &&
        parsed.signedIdentityKey
    );
}

function isEssentiallyEmptyJson(parsed) {
    if (parsed === null || parsed === undefined) return true;
    if (Array.isArray(parsed)) return parsed.length === 0;
    if (typeof parsed === 'object') return Object.keys(parsed).length === 0;
    return false;
}

function atomicCopyFile(from, to) {
    let temp = '';
    try {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        temp = `${to}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        fs.copyFileSync(from, temp);
        fs.renameSync(temp, to);
        return true;
    } catch {
        if (temp) { try { fs.unlinkSync(temp); } catch {} }
        return false;
    }
}

function trackFingerprint(key, sig) {
    if (fileFingerprints.size >= MAX_FINGERPRINT_CACHE && !fileFingerprints.has(key)) {
        fileFingerprints.delete(fileFingerprints.keys().next().value);
    }
    fileFingerprints.set(key, sig);
}

// ==================================================
// ২. লগআউট-প্রুফ সেশন ভল্ট (ব্যাকআপ, রিস্টোর ও ৪01 ক্লিনআপ)
// ==================================================
function backupSession({ force = false } = {}) {
    if (!fs.existsSync(SESSION_DIR)) return 0;
    let copied = 0;

    try {
        fs.mkdirSync(BACKUP_SESSION_DIR, { recursive: true });

        // ১. শুধু ভেরিফায়েড ও রেজিস্টার্ড creds.json ব্যাকআপ হবে (ডুয়েল রোলিং ভল্ট)
        const credsSt = safeStat(CREDS_LIVE_FILE);
        if (credsSt && credsSt.isFile()) {
            const sig = `${credsSt.mtimeMs}:${credsSt.size}`;
            if (force || fileFingerprints.get(CREDS_LIVE_FILE) !== sig) {
                if (isValidRegisteredCreds(CREDS_LIVE_FILE)) {
                    // আগের বৈধ ব্যাকআপকে creds.prev.json-এ নিরাপদে সরিয়ে রাখা
                    if (isValidRegisteredCreds(CREDS_VAULT_FILE)) {
                        atomicCopyFile(CREDS_VAULT_FILE, CREDS_PREV_FILE);
                    }
                    if (atomicCopyFile(CREDS_LIVE_FILE, CREDS_VAULT_FILE)) {
                        trackFingerprint(CREDS_LIVE_FILE, sig);
                        vaultMetrics.sessionCredsProtected = true;
                        // Item 2 — a fresh pairing just backed up new
                        // registered creds: clear any 401 tombstone.
                        clearTombstone();
                        copied++;
                    }
                }
            }
        }

        // ২. বাকি ক্রিটিক্যাল সিঙ্ক ও LID ফাইল ব্যাকআপ (যদি বৈধ creds থাকে)
        if (!vaultMetrics.sessionCredsProtected && !isValidRegisteredCreds(CREDS_LIVE_FILE)) {
            return copied;
        }

        for (const entry of fs.readdirSync(SESSION_DIR, { withFileTypes: true })) {
            if (!entry.isFile() || entry.name === 'creds.json') continue;
            if (!isCriticalSessionFile(entry.name) || isSkippedEntry(entry.name)) continue;

            const from = path.join(SESSION_DIR, entry.name);
            const to = path.join(BACKUP_SESSION_DIR, entry.name);
            const st = safeStat(from);
            if (!st || st.size === 0 || st.size > MAX_BACKUP_FILE_BYTES) continue;

            const sig = `${st.mtimeMs}:${st.size}`;
            if (!force && fileFingerprints.get(from) === sig) continue;
            if (entry.name.endsWith('.json') && !isValidJson(from)) continue;

            if (atomicCopyFile(from, to)) {
                trackFingerprint(from, sig);
                copied++;
            }
        }
    } catch (err) {
        vaultMetrics.lastError = `session_backup: ${err?.message || err}`;
    }

    return copied;
}

function restoreSession() {
    if (!fs.existsSync(BACKUP_SESSION_DIR)) return 0;
    let restored = 0;

    try {
        fs.mkdirSync(SESSION_DIR, { recursive: true });

        // ১. Item 2 — লাইভ creds.json missing বা JSON-parse-অযোগ্য (corrupt)
        // হলেই কেবল ভল্ট থেকে রিস্টোর। valid JSON কিন্তু unregistered লাইভ
        // creds (pairing-চলমান) কখনো পুরোনো snapshot দিয়ে ওভাররাইট হবে না।
        // 401 tombstone থাকলে creds রিস্টোর পুরোপুরি স্কিপ।
        const liveParsed = readAndParseJson(CREDS_LIVE_FILE);
        const liveMissingOrCorrupt = liveParsed === null;
        if (hasTombstone()) {
            console.log('🔒 [DATA BACKUP] 401 logout tombstone present — skipping creds restore.');
        } else if (liveMissingOrCorrupt) {
            const sourceVault = isValidRegisteredCreds(CREDS_VAULT_FILE)
                ? CREDS_VAULT_FILE
                : (isValidRegisteredCreds(CREDS_PREV_FILE) ? CREDS_PREV_FILE : '');

            if (sourceVault) {
                const vaultSt = safeStat(sourceVault);
                const liveSt = safeStat(CREDS_LIVE_FILE);
                if (atomicCopyFile(sourceVault, CREDS_LIVE_FILE)) {
                    restored++;
                    vaultMetrics.sessionCredsProtected = true;
                    console.log(`🔒 [DATA BACKUP] Registered session creds.json restored from vault! (vault mtime ${vaultSt ? new Date(vaultSt.mtimeMs).toISOString() : 'unknown'}, live mtime ${liveSt ? new Date(liveSt.mtimeMs).toISOString() : 'missing'})`);
                }
            }
        } else if (isValidRegisteredCreds(CREDS_LIVE_FILE)) {
            vaultMetrics.sessionCredsProtected = true;
        }

        // ২. মিসিং বা নষ্ট ক্রিটিক্যাল সিঙ্ক/LID ফাইল রিস্টোর (নতুন লাইভ ফাইল অক্ষত রেখে)
        if (isValidRegisteredCreds(CREDS_LIVE_FILE)) {
            for (const entry of fs.readdirSync(BACKUP_SESSION_DIR, { withFileTypes: true })) {
                if (!entry.isFile() || entry.name === 'creds.json' || entry.name === 'creds.prev.json') continue;
                if (!isCriticalSessionFile(entry.name) || isSkippedEntry(entry.name)) continue;

                const from = path.join(BACKUP_SESSION_DIR, entry.name);
                const to = path.join(SESSION_DIR, entry.name);
                const liveSt = safeStat(to);
                const liveMissingOrBad = !liveSt || liveSt.size === 0 || (entry.name.endsWith('.json') && !isValidJson(to));

                if (liveMissingOrBad && (!entry.name.endsWith('.json') || isValidJson(from))) {
                    if (atomicCopyFile(from, to)) restored++;
                }
            }
        }
    } catch (err) {
        vaultMetrics.lastError = `session_restore: ${err?.message || err}`;
    }

    return restored;
}

/**
 * সত্যিকারের 401 LoggedOut হলে index.js এটি কল করে স্টেল ভল্ট মুছতে পারবে (401 লুপ চিরতরে বন্ধ)
 */
function purgeSessionBackup(reason = 'loggedOut') {
    try {
        if (fs.existsSync(BACKUP_SESSION_DIR)) {
            fs.rmSync(BACKUP_SESSION_DIR, { recursive: true, force: true });
        }
        fileFingerprints.delete(CREDS_LIVE_FILE);
        vaultMetrics.sessionCredsProtected = false;
        // Item 2 — 401 tombstone so no restore path resurrects these creds
        // until a fresh pairing backs up new registered creds.
        writeTombstone(reason);
        console.log(`🧹 [DATA BACKUP] Session vault purged (${reason}).`);
        return true;
    } catch {
        return false;
    }
}

// ==================================================
// ৩. ইনক্রিমেন্টাল ডেটা ও স্টোর ব্যাকআপ / স্মার্ট রিস্টোর
// ==================================================
function copyDirectoryIncremental(source, destination, { force = false, depth = 0 } = {}) {
    if (depth > 3 || !fs.existsSync(source)) return 0;
    let copied = 0;

    try {
        fs.mkdirSync(destination, { recursive: true });
        for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
            if (isSkippedEntry(entry.name)) continue;

            const from = path.join(source, entry.name);
            const to = path.join(destination, entry.name);

            if (entry.isDirectory()) {
                copied += copyDirectoryIncremental(from, to, { force, depth: depth + 1 });
                continue;
            }
            if (!entry.isFile()) continue;

            const st = safeStat(from);
            if (!st || st.size === 0 || st.size > MAX_BACKUP_FILE_BYTES) continue;

            const sig = `${st.mtimeMs}:${st.size}`;
            if (!force && fileFingerprints.get(from) === sig) continue;

            // .json ফাইল হলে করাপ্ট ফাইল দিয়ে ভালো ব্যাকআপ নষ্ট হওয়া ঠেকানো
            if (entry.name.endsWith('.json') && !isValidJson(from)) continue;

            if (atomicCopyFile(from, to)) {
                trackFingerprint(from, sig);
                copied++;
            }
        }
    } catch {}
    return copied;
}

function shouldRestoreDataFile(backupPath, targetPath, isJson) {
    const targetSt = safeStat(targetPath);
    if (!targetSt || !targetSt.isFile() || targetSt.size === 0) return true;

    const backupSt = safeStat(backupPath);
    if (!backupSt || !backupSt.isFile() || backupSt.size === 0) return false;

    if (!isJson) return false;

    const liveParsed = readAndParseJson(targetPath);
    if (liveParsed === null) return true; // লাইভ ফাইল নষ্ট -> ব্যাকআপ বসাও

    const backupParsed = readAndParseJson(backupPath);
    if (backupParsed === null) return false;

    // গিট পুল বা ডিপ্লয়ে ট্র্যাকড ফাইল খালি `{}` বা `[]` হয়ে রিসেট হলে ব্যাকআপ রিস্টোর করবে
    if (isEssentiallyEmptyJson(liveParsed) && !isEssentiallyEmptyJson(backupParsed)) {
        return true;
    }

    // ব্যাকআপ যদি লাইভ ফাইলের চেয়ে নতুন হয়, তবেই রিস্টোর (ম্যানুয়াল এডিট অক্ষত থাকবে)
    return backupSt.mtimeMs > targetSt.mtimeMs + 1000;
}

function restoreDirectorySmart(backupDir, targetDir, depth = 0) {
    if (depth > 3 || !fs.existsSync(backupDir)) return 0;
    let restored = 0;

    try {
        fs.mkdirSync(targetDir, { recursive: true });
        for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
            if (isSkippedEntry(entry.name)) continue;

            const backupPath = path.join(backupDir, entry.name);
            const targetPath = path.join(targetDir, entry.name);

            if (entry.isDirectory()) {
                restored += restoreDirectorySmart(backupPath, targetPath, depth + 1);
                continue;
            }
            if (!entry.isFile()) continue;

            const isJson = entry.name.endsWith('.json');
            if (isJson && !isValidJson(backupPath)) continue;

            if (shouldRestoreDataFile(backupPath, targetPath, isJson)) {
                if (atomicCopyFile(backupPath, targetPath)) restored++;
            }
        }
    } catch {}
    return restored;
}

function restore() {
    let totalRestored = 0;
    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });

        // ১. ডেটা ফোল্ডার স্মার্ট রিস্টোর (dynamic_owners, memory, profiles, rules, config)
        totalRestored += restoreDirectorySmart(BACKUP_DATA_DIR, DATA_DIR);

        // ২. baileys_store.json স্মার্ট রিস্টোর
        if (isValidJson(BACKUP_STORE_FILE) && shouldRestoreDataFile(BACKUP_STORE_FILE, STORE_FILE, true)) {
            if (atomicCopyFile(BACKUP_STORE_FILE, STORE_FILE)) totalRestored++;
        }

        // ৩. সেশন ভল্ট স্মার্ট রিস্টোর (লগইন সুরক্ষা)
        totalRestored += restoreSession();

        vaultMetrics.lastRestoreAt = Date.now();
        vaultMetrics.filesRestored += totalRestored;

        if (totalRestored > 0) {
            console.log(`[DATA BACKUP] Restored ${totalRestored} protected file(s) from vault.`);
        }
    } catch (error) {
        vaultMetrics.lastError = `restore: ${error?.message || error}`;
        console.error('[DATA BACKUP] Restore failed:', error?.message || error);
    }
    return totalRestored;
}

function backup({ force = false } = {}) {
    if (isBackingUp) return 0;
    isBackingUp = true;
    let copied = 0;

    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });

        // ১. data/ ইনক্রিমেন্টাল ব্যাকআপ
        if (fs.existsSync(DATA_DIR)) {
            copied += copyDirectoryIncremental(DATA_DIR, BACKUP_DATA_DIR, { force });
        }

        // ২. baileys_store.json ইনক্রিমেন্টাল ব্যাকআপ (বদলালেই শুধু কপি)
        const storeSt = safeStat(STORE_FILE);
        if (storeSt && storeSt.isFile() && storeSt.size > 0 && storeSt.size <= MAX_BACKUP_FILE_BYTES) {
            const sig = `${storeSt.mtimeMs}:${storeSt.size}`;
            if (force || fileFingerprints.get(STORE_FILE) !== sig) {
                if (isValidJson(STORE_FILE) && atomicCopyFile(STORE_FILE, BACKUP_STORE_FILE)) {
                    trackFingerprint(STORE_FILE, sig);
                    copied++;
                }
            }
        }

        // ৩. ক্রিটিক্যাল সেশন ভল্ট ব্যাকআপ
        copied += backupSession({ force });

        if (copied > 0 || force) {
            vaultMetrics.lastBackupAt = Date.now();
            vaultMetrics.filesBackedUp += copied;
        }
    } catch (error) {
        vaultMetrics.lastError = `backup: ${error?.message || error}`;
        console.error('[DATA BACKUP] Backup failed:', error?.message || error);
    } finally {
        isBackingUp = false;
    }
    return copied;
}

function getBackupStats() {
    return {
        started,
        backupDir: BACKUP_DIR,
        trackedFiles: fileFingerprints.size,
        credsVaultReady: isValidRegisteredCreds(CREDS_VAULT_FILE),
        credsPrevReady: isValidRegisteredCreds(CREDS_PREV_FILE),
        ...vaultMetrics
    };
}

function start() {
    if (started) return;
    started = true;

    // বুটেই আগে স্মার্ট রিস্টোর, তারপর প্রাথমিক ইনক্রিমেন্টাল ব্যাকআপ
    restore();
    backup({ force: false });

    backupTimer = setInterval(() => backup({ force: false }), BACKUP_INTERVAL_MS);
    if (typeof backupTimer.unref === 'function') backupTimer.unref();

    // SIGINT/SIGTERM হাইজ্যাক না করে শুধু beforeExit/exit-এ ফাইনাল ফ্লাশ (index.js gracefulShutdown সুরক্ষিত থাকবে)
    process.once('beforeExit', () => backup({ force: false }));
    process.once('exit', () => backup({ force: false }));

    global.persistentVault = { backup, restore, backupSession, restoreSession, purgeSessionBackup, getBackupStats };
    console.log('[DATA BACKUP] Runtime data & session vault protection enabled (45s incremental).');
}

function stop() {
    if (backupTimer) {
        clearInterval(backupTimer);
        backupTimer = null;
    }
    started = false;
}

module.exports = {
    start,
    stop,
    backup,
    restore,
    backupSession,
    restoreSession,
    purgeSessionBackup,
    getBackupStats
};
