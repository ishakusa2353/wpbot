'use strict';
/**
 * Maya Stage 3 Phase B — B5 restart debouncer.
 *
 * One pending restart job per session id. Multiple restart calls for the
 * same id collapse into ONE socket (no thundering herd after a shared
 * outage); a 'high' priority job (401_repair) preempts a pending slow
 * timer and reschedules sooner.
 *
 * shouldRestart flag (Blueprint stop semantics): stopSession(id) sets
 * shouldRestart=false AND cancels any pending job — a stopped session
 * never restarts itself. markSessionActive(id) re-arms it (called when
 * a session is deliberately (re)started, e.g. the soft-restart hook).
 *
 * Timers are NOT unref'd by default: the primary reconnect timer must
 * keep the process alive until it fires (index.js Fix: reconnectTimer
 * is never unref'd). Callers may pass { unref: true } for background
 * jobs that must not hold the loop open.
 *
 * Timer injection: pass { setTimeout, clearTimeout } in opts (or via
 * _setTimerFns) for deterministic tests. Defaults are the globals.
 * Pure module: no socket, no I/O, no requires.
 */

const _jobs = new Map(); // id -> { timer, fn, priority, delayMs, createdAt }
const _shouldRestart = new Map(); // id -> bool (default true)
let _setTimeoutFn = setTimeout;
let _clearTimeoutFn = clearTimeout;

function _getTimerFns(opts) {
    return {
        setTimeout: opts?.timer?.setTimeout || _setTimeoutFn,
        clearTimeout: opts?.timer?.clearTimeout || _clearTimeoutFn
    };
}

function shouldRestart(id) {
    if (!id) return false;
    return _shouldRestart.get(id) !== false;
}

function markSessionActive(id) {
    if (!id) return;
    _shouldRestart.set(id, true);
}

function isRestartPending(id) {
    return _jobs.has(id);
}

function scheduleRestart(id, fn, delayMs, opts = {}) {
    if (!id || typeof fn !== 'function') {
        throw new Error('scheduleRestart: id and fn are required');
    }
    const delay = Number.isFinite(Number(delayMs)) && Number(delayMs) >= 0
        ? Number(delayMs)
        : 4000;
    const priority = opts.priority === 'high' ? 'high' : 'normal';
    if (!shouldRestart(id)) {
        return { scheduled: false, reason: 'stopped' };
    }
    const existing = _jobs.get(id);
    if (existing) {
        if (priority !== 'high') {
            return { scheduled: false, reason: 'already-pending' };
        }
        // High priority preempts the pending slow timer (same clear fn
        // the job was scheduled with).
        try { (existing.clearTimeout || _clearTimeoutFn)(existing.timer); } catch {}
        _jobs.delete(id);
    }
    const { setTimeout, clearTimeout } = _getTimerFns(opts);
    const timer = setTimeout(() => {
        _jobs.delete(id);
        try { fn(); } catch {}
    }, delay);
    if (timer && typeof timer.unref === 'function' && opts.unref === true) {
        try { timer.unref(); } catch {}
    }
    // Store the clear fn WITH the job: cancel/preempt must use the same
    // timer implementation the job was scheduled with (tests inject fakes).
    _jobs.set(id, { timer, clearTimeout, fn, priority, delayMs: delay, createdAt: Date.now() });
    return { scheduled: true, preempted: Boolean(existing), delayMs: delay };
}

function cancelRestart(id) {
    const job = _jobs.get(id);
    if (!job) return false;
    try { (job.clearTimeout || _clearTimeoutFn)(job.timer); } catch {}
    _jobs.delete(id);
    return true;
}

function stopSession(id) {
    if (!id) return { cancelled: false };
    _shouldRestart.set(id, false);
    return { cancelled: cancelRestart(id) };
}

// Test-only: wipe all jobs + flags; restore real timer fns.
function _clearAll() {
    for (const job of _jobs.values()) {
        try { (job.clearTimeout || _clearTimeoutFn)(job.timer); } catch {}
    }
    _jobs.clear();
    _shouldRestart.clear();
    _setTimeoutFn = setTimeout;
    _clearTimeoutFn = clearTimeout;
}

function _setTimerFns(setTimeoutFn, clearTimeoutFn) {
    if (typeof setTimeoutFn === 'function') _setTimeoutFn = setTimeoutFn;
    if (typeof clearTimeoutFn === 'function') _clearTimeoutFn = clearTimeoutFn;
}

module.exports = {
    scheduleRestart,
    cancelRestart,
    stopSession,
    markSessionActive,
    shouldRestart,
    isRestartPending,
    _clearAll,
    _setTimerFns
};
