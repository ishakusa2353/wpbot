'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-1 false-401 quarantine.
 *
 * Built ON Phase B B2 (lib/atomicAuth.js): B2 verifies + backs up creds
 * (.bak/.prev.bak); this module adds the 3-snapshot rotation
 * (.bak.1/.bak.2/.bak.3) and the false-401 quarantine decision.
 *
 * RULE (plan §3.3 D3-1): a single 401 NEVER deletes auth. On 401 the
 * live creds are moved into a timestamped `.quarantine-<ts>/` directory
 * (never deleted) and the newest VALID snapshot is restored in their
 * place, so the session reconnects instead of being purged. Only when
 * the same session 401s repeatedly (consecutive401s >= maxFalse401s,
 * default 2 — no successful open in between) is the 401 treated as a
 * CONFIRMED logout and the caller may purge. A corrupt live file is
 * renamed to `.corrupt-<ts>` (B2 behaviour) and restored the same way.
 *
 * This module NEVER deletes anything itself: it returns a decision
 * ({ action: 'quarantine-restore' | 'purge-confirmed' | 'fresh-pairing' })
 * and the caller (sessionManager / index.js close-handler) acts on it.
 * The purge itself stays in the caller's existing code path.
 *
 * Snapshot source order for restore: .bak.1 -> .bak.2 -> .bak.3 ->
 * legacy .bak (B2). Only snapshots that pass opts.isValid are used.
 *
 * Functions:
 *  - verifyLiveCreds(credsPath, opts): { ok, parsed }.
 *  - rotateSnapshots(credsPath, opts): shift valid .bak.(n-1) -> .bak.n,
 *      copy valid live -> .bak.1. Throttled (minGapMs, default 6h).
 *  - handle401(credsPath, opts): the 401 decision (see above).
 *
 * opts.isValid(parsed): creds validator (callers pass their
 * isValidRegisteredCreds); default = "parses as a JSON object".
 * opts.onReport(msg): optional reporter callback; default no-op.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_SNAPSHOTS = 3;
const DEFAULT_MAX_FALSE_401 = 2;
const DEFAULT_MIN_GAP_MS = 6 * 60 * 60 * 1000; // 6 hours
const _lastRotateAt = new Map(); // credsPath -> epoch ms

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

function _stamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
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

function _fsyncFile(filePath) {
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

function _writeAtomic(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        _fsyncFile(tmp);
        fs.renameSync(tmp, filePath);
        _fsyncFile(filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

function snapshotPath(credsPath, i) {
    return `${credsPath}.bak.${i}`;
}

/**
 * Read-back verify of the live creds file. Never throws.
 */
function verifyLiveCreds(credsPath, opts = {}) {
    if (!credsPath || !fs.existsSync(credsPath)) return { ok: false, parsed: null };
    const r = _readValidJson(credsPath, opts);
    return { ok: r.ok, parsed: r.ok ? r.parsed : null };
}

/**
 * Rotate the N-snapshot chain: valid .bak.(n-1) -> .bak.n, then valid
 * live creds -> .bak.1. Invalid snapshots are left in place (never
 * promoted, never deleted). Throttled by minGapMs (default 6h).
 * Returns { rotated: true, count } | { rotated: false, reason }.
 */
function rotateSnapshots(credsPath, opts = {}) {
    if (!credsPath) return { rotated: false, reason: 'no-path' };
    const snapshots = Math.max(1, Math.min(5, Number(opts.snapshots ?? DEFAULT_SNAPSHOTS) || DEFAULT_SNAPSHOTS));
    const minGapMs = Number(opts.minGapMs ?? DEFAULT_MIN_GAP_MS);
    const now = Date.now();
    const last = _lastRotateAt.get(credsPath) || 0;
    if (now - last < minGapMs) return { rotated: false, reason: 'throttled' };
    const live = _readValidJson(credsPath, opts);
    if (!live.ok) return { rotated: false, reason: 'live-invalid' };
    try {
        for (let i = snapshots; i >= 2; i--) {
            const src = snapshotPath(credsPath, i - 1);
            if (!fs.existsSync(src)) continue;
            const prev = _readValidJson(src, opts);
            if (!prev.ok) continue; // invalid snapshot: never promoted
            _writeAtomic(snapshotPath(credsPath, i), prev.raw);
        }
        if (!_writeAtomic(snapshotPath(credsPath, 1), live.raw)) {
            return { rotated: false, reason: 'write-failed' };
        }
        _lastRotateAt.set(credsPath, now);
        return { rotated: true, count: snapshots };
    } catch {
        return { rotated: false, reason: 'error' };
    }
}

/**
 * Find the newest valid snapshot (.bak.1 -> .bak.2 -> .bak.3 -> .bak).
 * Returns { ok, raw, restoredFrom } or { ok: false }.
 */
function _newestValidSnapshot(credsPath, opts, snapshots) {
    for (let i = 1; i <= snapshots; i++) {
        const p = snapshotPath(credsPath, i);
        if (!fs.existsSync(p)) continue;
        const r = _readValidJson(p, opts);
        if (r.ok) return { ok: true, raw: r.raw, restoredFrom: `.bak.${i}` };
    }
    const legacy = `${credsPath}.bak`;
    if (fs.existsSync(legacy)) {
        const r = _readValidJson(legacy, opts);
        if (r.ok) return { ok: true, raw: r.raw, restoredFrom: '.bak' };
    }
    return { ok: false, raw: null, restoredFrom: null };
}

/**
 * The 401 decision. See the module header: quarantine + restore first,
 * purge-confirmed only on repeated 401s, fresh-pairing when nothing
 * valid can be restored. NEVER deletes a file.
 */
function handle401(credsPath, opts = {}) {
    if (!credsPath) return { action: 'fresh-pairing', reason: 'no-path' };
    const snapshots = Math.max(1, Math.min(5, Number(opts.snapshots ?? DEFAULT_SNAPSHOTS) || DEFAULT_SNAPSHOTS));
    const maxFalse401s = Math.max(1, Number(opts.maxFalse401s ?? DEFAULT_MAX_FALSE_401) || DEFAULT_MAX_FALSE_401);
    const consecutive401s = Math.max(1, Number(opts.consecutive401s ?? 1) || 1);
    const sessionDir = path.dirname(credsPath);
    const live = _readValidJson(credsPath, opts);
    const liveExists = fs.existsSync(credsPath);

    // Repeated 401 with still-valid live creds: the logout is now
    // treated as CONFIRMED — the caller may purge. Nothing is moved.
    if (live.ok && consecutive401s >= maxFalse401s) {
        _report(opts, `401 #${consecutive401s} (>= ${maxFalse401s}) with valid live creds — confirmed logout`);
        return { action: 'purge-confirmed', reason: 'repeated-401', consecutive401s };
    }

    // Quarantine dir: live creds (if any) move here, plus the snapshot
    // chain, so the original bytes are always recoverable by hand.
    const quarantineDir = path.join(sessionDir, `.quarantine-${_stamp()}`);
    let quarantined = null;
    try { fs.mkdirSync(quarantineDir, { recursive: true }); } catch {}
    if (liveExists) {
        const dest = path.join(quarantineDir, 'creds.json');
        try {
            fs.copyFileSync(credsPath, dest);
            quarantined = dest;
        } catch {}
        for (let i = 1; i <= snapshots; i++) {
            const p = snapshotPath(credsPath, i);
            if (fs.existsSync(p)) {
                try { fs.copyFileSync(p, path.join(quarantineDir, `creds.json.bak.${i}`)); } catch {}
            }
        }
        if (fs.existsSync(`${credsPath}.bak`)) {
            try { fs.copyFileSync(`${credsPath}.bak`, path.join(quarantineDir, 'creds.json.bak')); } catch {}
        }
    }

    if (!live.ok && liveExists) {
        // Corrupt live file: rename out of the way (B2 behaviour) so a
        // torn file can never be re-read as live creds.
        const corruptDest = `${credsPath}.corrupt-${_stamp()}`;
        try { fs.renameSync(credsPath, corruptDest); } catch {}
    } else if (liveExists) {
        // Valid live creds on a first/second 401: move them aside too —
        // the restored snapshot is the known-good copy; the quarantined
        // original stays recoverable in the quarantine dir.
        try { fs.renameSync(credsPath, path.join(quarantineDir, 'creds.json.live')); } catch {}
        // The plain copy at creds.json (made above) holds the same bytes.
    }

    const snap = _newestValidSnapshot(credsPath, opts, snapshots);
    if (snap.ok && _writeAtomic(credsPath, snap.raw)) {
        _report(opts, `401 #${consecutive401s} — creds quarantined to ${path.basename(quarantineDir)}, restored from ${snap.restoredFrom}`);
        return { action: 'quarantine-restore', restoredFrom: snap.restoredFrom, quarantineDir, consecutive401s, quarantined };
    }
    // No snapshot to restore from, but the live creds were valid: put
    // the quarantined copy back — losing working creds for lack of a
    // snapshot would be strictly worse than retrying with them.
    if (live.ok && quarantined && fs.existsSync(quarantined)) {
        try {
            const raw = fs.readFileSync(quarantined, 'utf8');
            if (_writeAtomic(credsPath, raw)) {
                _report(opts, `401 #${consecutive401s} — no snapshot; quarantined live creds put back, retrying`);
                return { action: 'quarantine-restore', restoredFrom: 'quarantined-live', quarantineDir, consecutive401s, quarantined };
            }
        } catch {}
    }
    _report(opts, `401 #${consecutive401s} — creds quarantined, NO valid snapshot; fresh pairing needed`);
    return { action: 'fresh-pairing', quarantineDir, consecutive401s, quarantined };
}

// Test-only: reset rotation throttle state (tests run in one process).
function _clearThrottle() {
    _lastRotateAt.clear();
}

module.exports = {
    DEFAULT_SNAPSHOTS,
    DEFAULT_MAX_FALSE_401,
    DEFAULT_MIN_GAP_MS,
    snapshotPath,
    verifyLiveCreds,
    rotateSnapshots,
    handle401,
    _clearThrottle
};
