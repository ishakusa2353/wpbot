'use strict';
/**
 * Maya Stage 3 Phase B — B2 atomic auth (creds write wrapper).
 *
 * Wraps Baileys' saveCreds() with: per-file lock -> save -> fsync ->
 * read-back JSON verify -> .bak restore + report on failure.
 *
 * HONEST LIMIT (PB-2 — read this before trusting this module):
 * Baileys writes creds.json INSIDE saveCreds(); no fsync can go inside
 * that call. A crash mid-write can still leave a torn file — this module
 * cannot prevent that. What it DOES guarantee: after every save the file
 * is fsynced and read-back verified, and a failed verify restores the
 * last good .bak instead of leaving torn creds in place. The auth-state
 * provider itself is NOT swapped (out of scope, §3.3-10).
 *
 * Functions:
 *  - fsyncFile(filePath): open + fsyncSync + close (best-effort false on error).
 *  - atomicWriteFileSync(filePath, content): tmp -> write -> fsync -> rename.
 *  - saveCredsAtomic(saveCredsFn, credsPath, opts): lock -> saveCredsFn()
 *      -> fsync -> read-back JSON.parse verify; verify/save failure ->
 *      restore from .bak (if valid) + opts.onReport(msg) -> boolean.
 *  - backupCredsThrottled(credsPath, opts): at most once per minGapMs
 *      (default 6h); rotates .bak -> .prev.bak (valid only); returns
 *      { backedUp | skipped, reason }.
 *  - restoreCredsQuarantine(credsPath, opts): corrupt live file is NEVER
 *      deleted — it is renamed to `.corrupt-<ts>`; then .bak is restored
 *      (valid only). Returns { alreadyValid | restored | quarantined |
 *      freshPairing }.
 *
 * opts.isValid(parsed): creds validator (callers pass their
 * isValidRegisteredCreds); default = "parses as a JSON object".
 * opts.onReport(msg): optional reporter callback (sessionManager passes a
 * throttled log/reporter hook; default no-op).
 *
 * Dependency: fs/path + mayaAtomicStore.withFileLock (guarded — a local
 * promise-chain fallback is used if it cannot load, so tests and vm-based
 * callers never break on it).
 */

const fs = require('fs');
const path = require('path');

const mayaAtomicStore = (() => {
    try { return require('./mayaAtomicStore'); } catch { return null; }
})();

const DEFAULT_MIN_GAP_MS = 6 * 60 * 60 * 1000; // 6 hours
const _lastBackupAt = new Map(); // credsPath -> epoch ms
const _localLocks = new Map(); // fallback promise chain per file

function _defaultIsValid(parsed) {
    return Boolean(parsed && typeof parsed === 'object');
}

function _isValidWith(opts, parsed) {
    try {
        return typeof opts?.isValid === 'function' ? Boolean(opts.isValid(parsed)) : _defaultIsValid(parsed);
    } catch {
        return false;
    }
}

function _report(opts, msg) {
    try { if (typeof opts?.onReport === 'function') opts.onReport(msg); } catch {}
}

function fsyncFile(filePath) {
    let fd = null;
    try {
        fd = fs.openSync(filePath, 'r');
        fs.fsyncSync(fd);
        return true;
    } catch {
        return false;
    } finally {
        try { if (fd !== null) fs.closeSync(fd); } catch {}
    }
}

function atomicWriteFileSync(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        fsyncFile(tmp);
        fs.renameSync(tmp, filePath);
        fsyncFile(filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

function _withLock(filePath, fn) {
    if (mayaAtomicStore?.withFileLock) {
        return mayaAtomicStore.withFileLock(filePath, fn);
    }
    // Local fallback: per-file promise chain (same serialize semantics).
    const key = path.resolve(String(filePath));
    const prev = _localLocks.get(key) || Promise.resolve();
    const task = prev.catch(() => {}).then(fn);
    const settled = task.catch(() => {});
    _localLocks.set(key, settled);
    task.then(() => { if (_localLocks.get(key) === settled) _localLocks.delete(key); },
        () => { if (_localLocks.get(key) === settled) _localLocks.delete(key); });
    return task;
}

function _readValidJson(filePath, opts) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        return _isValidWith(opts, parsed) ? { ok: true, raw, parsed } : { ok: false, raw, parsed };
    } catch {
        return { ok: false, raw: null, parsed: null };
    }
}

function _corruptStamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * save -> fsync -> read-back verify; on failure restore .bak + report.
 * Returns true when the live file verifies after the save, false otherwise.
 * Never throws for save/verify failures (returns false); only a missing
 * saveCredsFn or missing credsPath throws (programmer error).
 */
async function saveCredsAtomic(saveCredsFn, credsPath, opts = {}) {
    if (typeof saveCredsFn !== 'function') throw new Error('saveCredsAtomic: saveCredsFn must be a function');
    if (!credsPath) throw new Error('saveCredsAtomic: credsPath is required');
    const bakPath = `${credsPath}.bak`;
    return _withLock(credsPath, async () => {
        try {
            await saveCredsFn();
        } catch (err) {
            _report(opts, `saveCreds failed (${String(err?.message || 'err').slice(0, 80)}) — verifying live file`);
        }
        fsyncFile(credsPath);
        if (_readValidJson(credsPath, opts).ok) return true;
        // Live file torn/invalid after save — restore last good .bak.
        const bak = _readValidJson(bakPath, opts);
        if (bak.ok) {
            if (atomicWriteFileSync(credsPath, bak.raw)) {
                _report(opts, 'creds.json failed read-back verify after save — restored from .bak');
                return false;
            }
        }
        _report(opts, 'creds.json failed read-back verify after save — NO valid .bak to restore');
        return false;
    });
}

/**
 * Backup at most once per minGapMs. Rotates valid .bak -> .prev.bak first.
 * Returns { backedUp: true } | { skipped: true, reason }.
 */
function backupCredsThrottled(credsPath, opts = {}) {
    const minGapMs = Number(opts.minGapMs ?? DEFAULT_MIN_GAP_MS);
    const now = Date.now();
    const last = _lastBackupAt.get(credsPath) || 0;
    if (now - last < minGapMs) return { skipped: true, reason: 'throttled' };
    const live = _readValidJson(credsPath, opts);
    if (!live.ok) return { skipped: true, reason: 'live-invalid' };
    const bakPath = `${credsPath}.bak`;
    const prevBakPath = `${credsPath}.prev.bak`;
    try {
        if (fs.existsSync(bakPath)) {
            const prev = _readValidJson(bakPath, opts);
            if (prev.ok) atomicWriteFileSync(prevBakPath, prev.raw);
        }
        if (!atomicWriteFileSync(bakPath, live.raw)) return { skipped: true, reason: 'write-failed' };
        _lastBackupAt.set(credsPath, now);
        return { backedUp: true };
    } catch {
        return { skipped: true, reason: 'error' };
    }
}

/**
 * Corrupt live file -> `.corrupt-<ts>` (NEVER deleted), then restore .bak.
 * Live valid => { alreadyValid: true }. No valid .bak => fresh pairing is
 * needed ({ restored: false, freshPairing: true }) — purge is never done.
 */
function restoreCredsQuarantine(credsPath, opts = {}) {
    const bakPath = `${credsPath}.bak`;
    if (_readValidJson(credsPath, opts).ok) return { alreadyValid: true, restored: false, quarantined: null, freshPairing: false };
    let quarantined = null;
    if (fs.existsSync(credsPath)) {
        const dest = `${credsPath}.corrupt-${_corruptStamp()}`;
        try {
            fs.renameSync(credsPath, dest);
            quarantined = dest;
        } catch {
            return { alreadyValid: false, restored: false, quarantined: null, freshPairing: false, error: 'quarantine-failed' };
        }
    }
    const bak = _readValidJson(bakPath, opts);
    if (bak.ok && atomicWriteFileSync(credsPath, bak.raw)) {
        _report(opts, `corrupt creds quarantined (${path.basename(quarantined || '')}) — restored from .bak`);
        return { alreadyValid: false, restored: true, quarantined, freshPairing: false };
    }
    _report(opts, 'corrupt creds quarantined — NO valid .bak; fresh pairing needed');
    return { alreadyValid: false, restored: false, quarantined, freshPairing: true };
}

// Test-only: reset throttle state (tests run in one process).
function _clearThrottle() {
    _lastBackupAt.clear();
}

module.exports = {
    DEFAULT_MIN_GAP_MS,
    fsyncFile,
    atomicWriteFileSync,
    saveCredsAtomic,
    backupCredsThrottled,
    restoreCredsQuarantine,
    _clearThrottle
};
