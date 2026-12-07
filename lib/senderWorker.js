'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A2.3 — sender worker (giant sends).
 *
 * Live 2026-12-03 18:14–18:16: PUBG (1.48 GB) hit 100% at 18:14:02,
 * the "document sent" line came 112s/132s later — and the WHOLE
 * per-chat chain sat behind the send (a `.apk lite` + `.ping` in the
 * same chat could not answer until the giant upload finished).
 *
 * The worker detaches the SEND from the per-chat chain: a command
 * hands its giant send over (sendFn + onDone/onError/onTick) and
 * RETURNS immediately — the chain advances when the download is done
 * and the send is handed over. The worker runs at most
 * MAX_CONCURRENT_GIANT_SENDS (2) giant sends at once, FIFO, and
 * keeps refreshing the progress card's elapsed time (onTick, 10s)
 * so the giant upload's card keeps updating while it runs.
 *
 * A giant send is any send >= GIANT_SEND_BYTES (50 MB — the same
 * threshold as the governor's BIG_JOB_BYTES). Small sends (< 50 MB)
 * stay INLINE in the command (they are fast; the worker would only
 * add a hop). The worker never drops a handed-over send except as a
 * last resort (queue full — MAX_QUEUE); the caller falls back to an
 * inline send when enqueueSend returns accepted:false.
 *
 * Per-chat fairness (A2.1): no chat may hold more than
 * MAX_PER_CHAT (2) giant sends at once. The pump prefers the oldest
 * queued send whose chat holds < 2 active sends; when no queued send
 * qualifies it takes the oldest anyway (no starvation). With the
 * default maxConcurrent=2 the cap is automatically satisfied — the
 * rule exists so it still holds if the concurrency is ever raised.
 *
 * Pure Node — no Baileys, no command imports (no cycles). The caller
 * owns the send (sendFn), the progress card (onTick) and the cleanup
 * (onDone/onError); the worker only schedules + logs.
 */

const MAX_CONCURRENT_GIANT_SENDS = 2;
const MAX_PER_CHAT = 2;
const GIANT_SEND_BYTES = 50 * 1024 * 1024; // >50MB = giant (governor BIG_JOB_BYTES)
const MAX_QUEUE = 50;
const TICK_MS = 10000; // onTick interval while a send runs (elapsed refresh)

function log(...args) {
    try { console.log('[sender]', ...args); } catch {}
}

class SenderWorker {
    constructor({ maxConcurrent = MAX_CONCURRENT_GIANT_SENDS, maxPerChat = MAX_PER_CHAT, maxQueue = MAX_QUEUE, tickMs = TICK_MS } = {}) {
        this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent) || MAX_CONCURRENT_GIANT_SENDS);
        this.maxPerChat = Math.max(1, Math.floor(maxPerChat) || MAX_PER_CHAT);
        this.maxQueue = Math.max(1, Math.floor(maxQueue) || MAX_QUEUE);
        this.tickMs = Math.max(1, Math.floor(tickMs) || TICK_MS);
        this.active = 0;
        this.queue = []; // FIFO: { sendFn, label, sizeBytes, chatId, onDone, onError, onTick, enqueuedAt, _resolveDone }
        this.activeByChat = new Map(); // chatId -> running giant sends
        this.stats = { totalAccepted: 0, totalCompleted: 0, totalFailed: 0, totalRejected: 0, peakActive: 0 };
    }

    /** Giant sends (running) held by one chat right now. Never throws. */
    activeCountFor(chatId) {
        try { return Number(this.activeByChat.get(String(chatId || '')) || 0); } catch { return 0; }
    }

    /** Giant sends (running + queued) held by one chat right now. Never throws. */
    giantCountFor(chatId) {
        try {
            const id = String(chatId || '');
            let n = Number(this.activeByChat.get(id) || 0);
            for (const j of this.queue) if (j.chatId === id) n += 1;
            return n;
        } catch { return 0; }
    }

    /**
     * Hand a giant send over. Returns { accepted:true, queued, position, done }
     * synchronously — the caller does NOT await the send (that is the
     * point: the chain advances). `done` is a promise resolving to
     * { ok:true, result } / { ok:false, error } for tests/observability.
     * Returns { accepted:false, reason:'worker-queue-full' } only when the
     * queue is full — the caller then sends inline instead.
     */
    enqueueSend({ sendFn, label = 'send', sizeBytes = 0, chatId = '', onDone = null, onError = null, onTick = null } = {}) {
        if (typeof sendFn !== 'function') return { accepted: false, reason: 'no-sendFn' };
        if (this.queue.length >= this.maxQueue) {
            this.stats.totalRejected += 1;
            log(`reject label=${label} queue-full=${this.queue.length}`);
            return { accepted: false, reason: 'worker-queue-full' };
        }
        let resolveDone = null;
        const done = new Promise((resolve) => { resolveDone = resolve; });
        // A rejected `done` would be an unhandled rejection for callers
        // that ignore it — it always resolves (with ok:false on failure).
        const job = {
            sendFn, label: String(label || 'send'), sizeBytes: Math.max(0, Number(sizeBytes) || 0),
            chatId: String(chatId || ''), onDone, onError, onTick,
            enqueuedAt: Date.now(), _resolveDone: resolveDone,
        };
        this.queue.push(job);
        this.stats.totalAccepted += 1;
        const position = this.queue.length; // 1-based, incl. this job
        log(`queued label=${job.label} size=${job.sizeBytes} position=${position} active=${this.active}/${this.maxConcurrent}`);
        this._pump();
        return { accepted: true, queued: position > 1 || this.active >= this.maxConcurrent, position, done };
    }

    /** Pick the next job: oldest queued whose chat holds < maxPerChat active sends.
     * STRICT (A2.1): a chat may NEVER hold more than maxPerChat giant sends —
     * a job whose chat is at its cap stays queued even when it is the only
     * one waiting (a slot finishing re-pumps, so it starts then — no
     * starvation, and no idle-slot waste beyond the cap itself). Returns -1
     * when no queued job may start right now. */
    _pickNextIndex() {
        for (let i = 0; i < this.queue.length; i++) {
            if (this.activeCountFor(this.queue[i].chatId) < this.maxPerChat) return i;
        }
        return -1;
    }

    _pump() {
        while (this.active < this.maxConcurrent && this.queue.length) {
            const idx = this._pickNextIndex();
            if (idx < 0) return;
            const job = this.queue.splice(idx, 1)[0];
            this._run(job);
        }
    }

    async _run(job) {
        this.active += 1;
        if (this.active > this.stats.peakActive) this.stats.peakActive = this.active;
        const prev = this.activeCountFor(job.chatId);
        this.activeByChat.set(job.chatId, prev + 1);
        const startedAt = Date.now();
        log(`start label=${job.label} size=${job.sizeBytes} active=${this.active}/${this.maxConcurrent}`);
        let tickTimer = null;
        if (typeof job.onTick === 'function') {
            tickTimer = setInterval(() => { try { job.onTick(); } catch {} }, this.tickMs);
            if (tickTimer.unref) tickTimer.unref();
        }
        try {
            const result = await job.sendFn();
            this.stats.totalCompleted += 1;
            log(`done label=${job.label} ms=${Date.now() - startedAt}`);
            try { if (typeof job.onDone === 'function') await job.onDone(result); } catch {}
            try { job._resolveDone && job._resolveDone({ ok: true, result }); } catch {}
        } catch (err) {
            this.stats.totalFailed += 1;
            log(`fail label=${job.label} ms=${Date.now() - startedAt} err=${String((err && err.message) || err || 'unknown').slice(0, 120)}`);
            try { if (typeof job.onError === 'function') await job.onError(err); } catch {}
            try { job._resolveDone && job._resolveDone({ ok: false, error: err }); } catch {}
        } finally {
            if (tickTimer) clearInterval(tickTimer);
            this.active = Math.max(0, this.active - 1);
            const cur = this.activeCountFor(job.chatId);
            if (cur <= 1) this.activeByChat.delete(job.chatId);
            else this.activeByChat.set(job.chatId, cur - 1);
            this._pump();
        }
    }

    getStats() {
        return {
            active: this.active,
            queued: this.queue.length,
            maxConcurrent: this.maxConcurrent,
            ...this.stats,
        };
    }

    /** Test hook: forget all state (running jobs are NOT cancelled). */
    _resetForTests() {
        this.active = 0;
        this.queue = [];
        this.activeByChat = new Map();
        this.stats = { totalAccepted: 0, totalCompleted: 0, totalFailed: 0, totalRejected: 0, peakActive: 0 };
    }
}

const senderWorker = new SenderWorker();

module.exports = {
    SenderWorker,
    senderWorker,
    GIANT_SEND_BYTES,
    MAX_CONCURRENT_GIANT_SENDS,
    MAX_PER_CHAT,
    MAX_QUEUE,
    TICK_MS,
    enqueueSend: (job) => senderWorker.enqueueSend(job),
};
