'use strict';
/**
 * Maya Stage 3 Phase B — B5 per-session lock.
 *
 * withTenantLock(id, fn): runs fn serialized per tenant/session id — a
 * concurrent start/stop/restart/remove for the SAME session waits its
 * turn instead of racing (two sockets for one phone). Different ids
 * run in parallel. Complements the process-level PID lock (which
 * guards the process, not the session).
 *
 * Timeout: if fn does not settle within timeoutMs (default 10s, same
 * as mayaAtomicStore), the CALLER gets an error — never a silent
 * pass-through. The lock itself is still held until fn settles, so a
 * timed-out caller cannot let a second fn run concurrently with the
 * first; the next waiter always waits for fn, not for the timeout.
 *
 * Pure module: no socket, no I/O, no requires.
 */

const DEFAULT_TIMEOUT_MS = 10000;

// id -> tail promise (settles when the current holder's fn settles).
const _locks = new Map();

function isLocked(id) {
    return _locks.has(id);
}

async function withTenantLock(id, fn, opts = {}) {
    if (!id || typeof id !== 'string') {
        throw new Error('withTenantLock: id must be a non-empty string');
    }
    if (typeof fn !== 'function') {
        throw new Error('withTenantLock: fn must be a function');
    }
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
        ? Number(opts.timeoutMs)
        : DEFAULT_TIMEOUT_MS;
    const prev = _locks.get(id) || Promise.resolve();
    // The task starts only after the previous holder settles.
    const task = prev.catch(() => {}).then(() => fn());
    // The tail waits for the TASK (not the timeout race) — serialization
    // holds even when a caller times out.
    const tail = task.catch(() => {});
    _locks.set(id, tail);
    tail.then(() => { if (_locks.get(id) === tail) _locks.delete(id); },
        () => { if (_locks.get(id) === tail) _locks.delete(id); });
    let timer = null;
    try {
        return await Promise.race([
            task,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`[sessionLock] timeout (${timeoutMs}ms): ${id}`)), timeoutMs);
                if (timer.unref) timer.unref();
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// Test-only: wipe all lock state (tests run in one process).
function _clearAll() {
    _locks.clear();
}

module.exports = {
    DEFAULT_TIMEOUT_MS,
    withTenantLock,
    isLocked,
    _clearAll
};
