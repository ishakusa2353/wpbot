/**
 * PRIME MONIR • Maya v2.0 ULTRA — Smart Chat Queue, Global Semaphore, Coalescer & Anti-Spam Engine
 * v8.0 U16 A2.1/A2.2/A2.3 — LANES + REAL QUEUEING (was: drop on overflow).
 *   Caps were tuned for 256MB RAM; the Railway plan is 8 GB / 8 vCPU
 *   (live usage UNVERIFIED — the disk gate + RSS backpressure below are
 *   the binding guards, not the counts alone):
 *     heavy lane (media/apk/video downloads + sends): 10 concurrent
 *     light lane (everything else + small sends < 50 MB): 6 concurrent
 *     owner priority lane: 2 concurrent (unchanged — U2 zero-flood)
 *   A light job NEVER waits for a heavy slot; a heavy job waits only
 *   for heavy slots. The drop survives ONLY as a last resort (a lane's
 *   wait queue full — 120 deep); a waiting job gets ONE position
 *   message ("⏳ লাইনে আছো — তোমার আগে Nটা কাজ চলছে…") after ~10s,
 *   once per job. No chat holds more than 2 heavy slots at once.
 *   When RSS crosses 75% of the container limit (the governor's
 *   RSS-watchdog pattern), new heavy jobs WAIT with a position message
 *   instead of starting — backpressure by memory, not by count alone.
 * 100% Backward-Compatible Exports + Dynamic Owner / LID Bypass Parity
 */

let settings = null;
try { settings = require('../settings'); } catch {}

let chalk;
try {
    chalk = require('chalk');
} catch {
    chalk = { cyan: (s) => s, yellow: (s) => s, green: (s) => s, red: (s) => s };
}

let registerCleanupHook = null;
try { ({ registerCleanupHook } = require('./systemOptimizer')); } catch {}

// v8.0 U16 A2.2 — memory backpressure (governor RSS-watchdog pattern):
// a heavy job starts only when RSS is under 75% of the container limit.
// The governor is optional here (safe-IIFE) — without it, no pressure.
let resourceGovernor = null;
try { resourceGovernor = require('./media/resourceGovernor'); } catch {}

const queueCfg = settings?.maya?.queue || {};

const DEFAULT_CONFIG = {
    // মেসেজ কোয়ালেসিং (পরপর ছোট মেসেজ একত্রিত করা)
    coalesceEnabled: queueCfg.coalesceEnabled !== false,
    coalesceWindowMs: Number(queueCfg.coalesceWindowMs || 2000),
    coalesceMaxWaitMs: Number(queueCfg.coalesceMaxWaitMs || 5500),
    coalesceMaxMessages: 6,
    coalesceMaxChars: 1600,
    maxCoalesceBuffers: 80,              // ২৫৬MB RAM: বাউন্ডেড কোয়ালেস বাফার
    commandPrefixes: ['.', '/', '!'],

    // গ্লোবাল কনকারেন্সি ও পার-চ্যাট সিরিয়াল লক (৫০+ ইউজারে OOM প্রিভেনশন)
    // v8.0 U16 A2.2 — 4→10 normal (heavy), 60→120 wait queue, 5→8 per-chat.
    // (settings.js maya.queue থেকে env-override-যোগ্য; ডিফল্ট A2 মান।)
    maxGlobalConcurrent: Number(queueCfg.maxGlobalConcurrent || 10), // HEAVY লেন: একসাথে সর্বোচ্চ ১০টি ভারী কাজ
    maxLightConcurrent: Number(queueCfg.maxLightConcurrent || 6), // LIGHT লেন: একসাথে সর্বোচ্চ ৬টি হালকা কাজ
    maxPriorityConcurrent: Number(queueCfg.maxPriorityConcurrent || 2), // ওনার কমান্ডের জন্য আলাদা ২টি রিজার্ভ ফাস্ট-স্লট (অপরিবর্তিত)
    maxGlobalWaitQueue: Number(queueCfg.maxGlobalWaitQueue || 120), // HEAVY লেনের অপেক্ষা-কিউ (ড্রপ শুধু এখানে পূর্ণ হলে)
    maxLightWaitQueue: Number(queueCfg.maxLightWaitQueue || 120), // LIGHT লেনের অপেক্ষা-কিউ
    maxHeavyPerChat: Number(queueCfg.maxHeavyPerChat || 2), // এক চ্যাট একসাথে সর্বোচ্চ ২টি ভারী স্লট ধরে
    waitNoticeMs: Number(queueCfg.waitNoticeMs || 10000), // ~১০ সেকেন্ড অপেক্ষার পর ONE position-বার্তা
    taskTimeoutMs: Number(queueCfg.taskTimeoutMs || 65000),
    maxPendingPerChat: Number(queueCfg.maxPendingPerChat || 8),

    // অ্যান্টি-স্প্যাম রেট লিমিটার (স্লাইডিং উইন্ডো + বাউন্ডেড ম্যাপ)
    rateLimitEnabled: queueCfg.rateLimitEnabled !== false,
    rateWindowMs: 60 * 1000,
    maxMessagesPerMinPrivate: Number(queueCfg.maxMessagesPerMinPrivate || 14),
    maxMessagesPerMinGroup: Number(queueCfg.maxMessagesPerMinGroup || 8),
    floodCooldownMs: 45 * 1000,
    warnCooldownMs: 5 * 60 * 1000,
    maxRateMapSize: 250,

    // হিউম্যান প্রেজেন্স ও অ্যান্টি-ব্যান ডিলে
    humanPresenceEnabled: queueCfg.humanPresenceEnabled !== false,
    readReceiptMinMs: 350,
    readReceiptMaxMs: 1100,
    typingHeartbeatMs: 9000,
    maxPresenceDurationMs: 45 * 1000,    // ফরগটেন প্রেজেন্স অটো-স্টপ গার্ড
    minHumanDelayMs: 600,
    maxHumanDelayMs: 2200,
    // ITEM 4 — ব্রডকাস্ট/মাল্টি-সেন্ডে প্রতি প্রাপকের মাঝে বিরতি (settings থেকে)
    broadcastGapMinMs: Number(queueCfg.broadcastGapMinMs || 1800),
    broadcastGapMaxMs: Number(queueCfg.broadcastGapMaxMs || 4200),

    // মেমোরি সেফটি
    sweepIntervalMs: 10 * 60 * 1000,
    staleEntryTtlMs: 20 * 60 * 1000
};

// v8.0 U16 A3.7-12 — duplicate-command coalescing: one chat may hold at
// most this many pending dedupe keys (bounded — a flood of distinct
// commands never grows the map without limit).
const MAX_DEDUPE_KEYS_PER_CHAT = 5;

function sleep(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (t.unref) t.unref();
    });
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function normalizePhoneDigits(raw = '') {
    if (typeof settings?.normalizePhone === 'function') {
        return settings.normalizePhone(raw);
    }
    const str = String(raw || '').trim();
    if (!str || str.includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

class ChatQueueEngine {
    constructor(customConfig = {}) {
        this.config = { ...DEFAULT_CONFIG, ...customConfig };

        // পার-চ্যাট সিরিয়াল লক (chatId -> { chain, pendingCount, lastUsedAt })
        this.locks = new Map();

        // গ্লোবাল কনকারেন্সি সেমাফোর স্টেট — v8.0 U16 A2.1/A2.3 LANES:
        // heavy (media/apk/video) / light (everything else) / priority
        // (owner). A light job never waits for a heavy slot.
        this.activeHeavySlots = 0;
        this.activeLightSlots = 0;
        this.activePrioritySlots = 0;
        this.heavyWaitQueue = []; // { lane, chatId, resolve, onWait, onWaitTimer, waitNoticed, enqueuedAt }
        this.lightWaitQueue = [];
        this.priorityWaitQueue = [];
        // v8.0 U16 A2.1 — per-chat heavy holders (chain tasks): a chat
        // holds at most maxHeavyPerChat heavy slots at once. (The chain
        // is serial so this is at most 1 per chat; the sender worker
        // enforces the same cap for detached giant sends.)
        this.heavyByChat = new Map(); // chatId -> count
        // v8.0 U16 A2.2 — memory-pressure re-pump timer (5s, unref).
        this._memoryRepumpTimer = null;

        // মেসেজ কোয়ালেসিং বাফার
        this.coalesceBuffers = new Map();

        // v8.0 U16 A3.7-12 — duplicate-command coalescing (chatId ->
        // Map<dedupeKey, { promise, notified }>): an identical dot-command
        // re-sent while its twin is still queued/running joins the twin
        // instead of queueing a second job (rate limiter + queue: a queued
        // job's user re-sends and double-queues — §4.7 row 12).
        this.dedupeMap = new Map();

        // বাউন্ডেড রেট লিমিটার
        this.rateMap = new Map();

        // অ্যাক্টিভ প্রেজেন্স সেশন (chatId -> stopFn)
        this.activePresences = new Map();

        // v5.0 §2 — overflow-drop রেকর্ড (chatId -> { count, lastAt }):
        // enqueue() আগে overflow-তে শুধু warn-লগ দিয়ে Promise.resolve(null)
        // ফেরত দিত — dropped কমান্ড আর সফল null-রেজাল্ট আলাদা করা যেত না,
        // আর main.js-ও জানত না কমান্ডটি আদৌ চলেনি (Railway 23:36: FormatAPI
        // ok-র পর trail cold — ওই সময় এই চ্যাটের কমান্ডগুলো overflow-তে
        // পড়ছিল)। এখন drop-এ sentinel ফেরে + রেকর্ড থাকে।
        this.overflowDrops = new Map();

        // ওনার ও VIP বাইপাস সেট
        this.bypassNumbers = new Set();

        this.metrics = {
            totalEnqueued: 0,
            totalCompleted: 0,
            totalTimedOut: 0,
            totalErrors: 0,
            totalCoalescedBatches: 0,
            totalSavedCalls: 0,
            totalRateLimited: 0,
            totalDroppedOverflow: 0,
            totalWaitNotices: 0,
            totalCoalescedDuplicates: 0,
            peakConcurrent: 0
        };

        this.isShuttingDown = false;

        // বুটেই সুপার ও ডায়নামিক ওনার নম্বর বাইপাসে লোড
        try {
            if (typeof settings?.getAllOwnerNumbers === 'function') {
                this.setBypassNumbers(settings.getAllOwnerNumbers());
            } else if (Array.isArray(settings?.ownerNumbers)) {
                this.setBypassNumbers(settings.ownerNumbers);
            }
        } catch {}

        this.sweepTimer = setInterval(() => this.sweepStaleState(), this.config.sweepIntervalMs);
        if (this.sweepTimer.unref) this.sweepTimer.unref();

        if (typeof registerCleanupHook === 'function') {
            registerCleanupHook('chatQueue', () => this.sweepStaleState(true));
        }

        global.chatQueue = this;
    }

    configure(overrides = {}) {
        this.config = { ...this.config, ...overrides };
        return this;
    }

    setBypassNumbers(numbers = []) {
        this.bypassNumbers.clear();
        for (const n of numbers || []) {
            const digits = normalizePhoneDigits(n);
            if (digits) this.bypassNumbers.add(digits);
        }
    }

    isBypassUser(senderJid = '', isOwner = false) {
        if (isOwner) return true;
        if (!senderJid) return false;

        if (typeof global.__PRIME_IS_DYNAMIC_OWNER__ === 'function') {
            try { if (global.__PRIME_IS_DYNAMIC_OWNER__(senderJid, '', null)) return true; } catch {}
        }
        if (typeof settings?.isOwnerJid === 'function') {
            try { if (settings.isOwnerJid(senderJid)) return true; } catch {}
        }

        const digits = normalizePhoneDigits(senderJid);
        return Boolean(digits && this.bypassNumbers.has(digits));
    }

    // --- লেন-ভিত্তিক গ্লোবাল কনকারেন্সি সেমাফোর (v8.0 U16 A2.1/A2.2/A2.3) ---
    // heavy = media/apk/video (cap 10), light = everything else (cap 6),
    // priority = owner reserve (cap 2, never drops). A light job never
    // waits for a heavy slot; a heavy job waits only for heavy slots.
    _laneQueue(lane) {
        if (lane === 'light') return this.lightWaitQueue;
        if (lane === 'priority') return this.priorityWaitQueue;
        return this.heavyWaitQueue;
    }

    _laneCap(lane) {
        if (lane === 'light') return this.config.maxLightConcurrent;
        if (lane === 'priority') return this.config.maxPriorityConcurrent;
        return this.config.maxGlobalConcurrent;
    }

    _laneActive(lane) {
        if (lane === 'light') return this.activeLightSlots;
        if (lane === 'priority') return this.activePrioritySlots;
        return this.activeHeavySlots;
    }

    /** v8.0 U16 A2.2 — RSS 75%-এর উপরে কি না (governor-এর pattern)। */
    _memoryPressured() {
        try {
            if (resourceGovernor && typeof resourceGovernor.memoryPressure === 'function') {
                return resourceGovernor.memoryPressure().pressured === true;
            }
        } catch {}
        return false;
    }

    /** v8.0 U16 A2.1 — এই চ্যাট ইতিমধ্যে ২টি heavy স্লট ধরে আছে কি না। */
    _heavyChatBlocked(chatId) {
        if (!chatId) return false;
        return (this.heavyByChat.get(chatId) || 0) >= this.config.maxHeavyPerChat;
    }

    _grantSlot(lane, chatId) {
        if (lane === 'heavy') {
            this.activeHeavySlots++;
            if (chatId) this.heavyByChat.set(chatId, (this.heavyByChat.get(chatId) || 0) + 1);
        } else if (lane === 'light') {
            this.activeLightSlots++;
        } else {
            this.activePrioritySlots++;
        }
        this.updatePeakConcurrent();
    }

    _releaseSlot(lane, chatId) {
        if (lane === 'heavy') {
            this.activeHeavySlots = Math.max(0, this.activeHeavySlots - 1);
            if (chatId) {
                const n = (this.heavyByChat.get(chatId) || 0) - 1;
                if (n <= 0) this.heavyByChat.delete(chatId);
                else this.heavyByChat.set(chatId, n);
            }
        } else if (lane === 'light') {
            this.activeLightSlots = Math.max(0, this.activeLightSlots - 1);
        } else {
            this.activePrioritySlots = Math.max(0, this.activePrioritySlots - 1);
        }
        // প্রতিটি লেন নিজের ক্যাপে পাম্প হয় (priority সবার আগে)।
        this._pumpLane('priority');
        this._pumpLane('heavy');
        this._pumpLane('light');
    }

    /** এই waiter-এর আগে কত কাজ আছে (চলমান + কিউতে আগে) — position-বার্তার N। */
    _waitPosition(lane, waiter) {
        const q = this._laneQueue(lane);
        const ahead = q.indexOf(waiter);
        return this._laneActive(lane) + (ahead > 0 ? ahead : 0);
    }

    /** ~10s অপেক্ষার পর ONE position-বার্তা (once per job)। */
    _armWaitNotice(waiter) {
        if (typeof waiter.onWait !== 'function') return;
        const delay = Math.max(1000, Number(this.config.waitNoticeMs) || 10000);
        waiter.onWaitTimer = setTimeout(() => {
            waiter.onWaitTimer = null;
            if (waiter.waitNoticed) return;
            waiter.waitNoticed = true;
            this.metrics.totalWaitNotices++;
            try { waiter.onWait(this._waitPosition(waiter.lane, waiter)); } catch {}
        }, delay);
        if (waiter.onWaitTimer.unref) waiter.onWaitTimer.unref();
    }

    _clearWaitNotice(waiter) {
        if (waiter && waiter.onWaitTimer) {
            try { clearTimeout(waiter.onWaitTimer); } catch {}
            waiter.onWaitTimer = null;
        }
    }

    /**
     * লেন-স্লট নেওয়া: সঙ্গে সঙ্গে মিললে resolve(lane); নইলে লেনের
     * FIFO অপেক্ষা-কিউতে যায় (position-বার্তা ~10s-এ, একবার)। কিউ
     * পূর্ণ হলে resolve(null) — ড্রপ শুধু এই last resort-এ। Priority
     * কখনো drop হয় না (U2 zero-flood)।
     */
    acquireSlot(lane, chatId = '', { onWait = null } = {}) {
        const l = lane === 'light' ? 'light' : lane === 'priority' ? 'priority' : 'heavy';
        const queue = this._laneQueue(l);
        const canStart = () => {
            if (this._laneActive(l) >= this._laneCap(l)) return false;
            if (l === 'heavy') {
                if (this._heavyChatBlocked(chatId)) return false;
                if (this._memoryPressured()) return false;
            }
            return true;
        };
        if (canStart()) {
            this._grantSlot(l, chatId);
            return Promise.resolve(l);
        }
        const maxWait = l === 'light' ? this.config.maxLightWaitQueue : this.config.maxGlobalWaitQueue;
        if (l !== 'priority' && queue.length >= maxWait) {
            return Promise.resolve(null); // ওভারফ্লো প্রটেকশন (last resort)
        }
        return new Promise((resolve) => {
            const waiter = { lane: l, chatId, resolve, onWait, onWaitTimer: null, waitNoticed: false, enqueuedAt: Date.now() };
            queue.push(waiter);
            this._armWaitNotice(waiter);
            // v8.0 U16 A2.2 — a heavy job waiting on memory pressure needs
            // a re-pump timer NOW: no slot release may ever come (the lane
            // can be EMPTY while every heavy job waits on RSS), so without
            // this the job would wait forever. The pump re-checks memory
            // and re-arms while still pressured.
            if (l === 'heavy' && this._memoryPressured()) this._scheduleMemoryRepump();
        });
    }

    releaseSlot(lane, chatId = '') {
        const l = lane === 'light' ? 'light' : lane === 'priority' ? 'priority' : 'heavy';
        this._releaseSlot(l, chatId);
    }

    /** লেনের কিউ পাম্প: প্রথম grantable waiter-কে স্লট দাও (ব্লকডদের skip)। */
    _pumpLane(lane) {
        const queue = this._laneQueue(lane);
        const cap = this._laneCap(lane);
        let blockedByMemory = false;
        while (this._laneActive(lane) < cap && queue.length) {
            let idx = -1;
            for (let i = 0; i < queue.length; i++) {
                const w = queue[i];
                if (lane === 'heavy') {
                    if (this._heavyChatBlocked(w.chatId)) continue;
                    if (this._memoryPressured()) { blockedByMemory = true; continue; }
                }
                idx = i;
                break;
            }
            if (idx < 0) break;
            const [waiter] = queue.splice(idx, 1);
            this._clearWaitNotice(waiter);
            this._grantSlot(lane, waiter.chatId);
            try { waiter.resolve(lane); } catch {}
        }
        // মেমোরি-চাপে আটকে থাকলে ৫ সেকেন্ড পর আবার চেষ্টা (RSS নামলে শুরু)।
        if (blockedByMemory) this._scheduleMemoryRepump();
    }

    _scheduleMemoryRepump() {
        if (this._memoryRepumpTimer) return;
        this._memoryRepumpTimer = setTimeout(() => {
            this._memoryRepumpTimer = null;
            this._pumpLane('heavy');
        }, 5000);
        if (this._memoryRepumpTimer.unref) this._memoryRepumpTimer.unref();
    }

    // Backward-compat wrappers (old names; 'normal' = today's 'heavy').
    acquireGlobalSlot(priority = false) {
        return this.acquireSlot(priority ? 'priority' : 'heavy', '').then((l) => (l === 'heavy' ? 'normal' : l));
    }

    releaseGlobalSlot(lane) {
        const l = lane === 'priority' ? 'priority' : lane === 'light' ? 'light' : 'heavy';
        this._releaseSlot(l, '');
    }

    updatePeakConcurrent() {
        const total = this.activeHeavySlots + this.activeLightSlots + this.activePrioritySlots;
        if (total > this.metrics.peakConcurrent) this.metrics.peakConcurrent = total;
    }

    // --- অ্যান্টি-স্প্যাম রেট লিমিটার (বাউন্ডেড LRU ম্যাপ) ---
    checkRateLimit(chatId, senderJid = '', { isGroup = false, isOwner = false } = {}) {
        if (!this.config.rateLimitEnabled || this.isBypassUser(senderJid, isOwner)) {
            return { allowed: true, shouldWarn: false, retryAfterSec: 0 };
        }

        const now = Date.now();
        const key = isGroup ? `${chatId}::${senderJid || 'unknown'}` : chatId;
        let entry = this.rateMap.get(key);

        if (!entry) {
            if (this.rateMap.size >= this.config.maxRateMapSize) {
                this.rateMap.delete(this.rateMap.keys().next().value);
            }
            entry = { timestamps: [], blockedUntil: 0, lastWarnAt: 0, lastSeenAt: now };
        } else {
            this.rateMap.delete(key); // LRU রিফ্রেশ
        }
        entry.lastSeenAt = now;
        this.rateMap.set(key, entry);

        if (entry.blockedUntil > now) {
            this.metrics.totalRateLimited++;
            return {
                allowed: false,
                shouldWarn: false,
                retryAfterSec: Math.ceil((entry.blockedUntil - now) / 1000)
            };
        }

        const cutoff = now - this.config.rateWindowMs;
        entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);
        entry.timestamps.push(now);

        const limit = isGroup
            ? this.config.maxMessagesPerMinGroup
            : this.config.maxMessagesPerMinPrivate;

        if (entry.timestamps.length > limit) {
            entry.blockedUntil = now + this.config.floodCooldownMs;
            this.metrics.totalRateLimited++;

            const shouldWarn = (now - entry.lastWarnAt) > this.config.warnCooldownMs;
            if (shouldWarn) entry.lastWarnAt = now;

            return {
                allowed: false,
                shouldWarn,
                retryAfterSec: Math.ceil(this.config.floodCooldownMs / 1000)
            };
        }

        return { allowed: true, shouldWarn: false, retryAfterSec: 0 };
    }

    resetRateLimit(chatId, senderJid = '') {
        if (chatId) this.rateMap.delete(chatId);
        if (chatId && senderJid) this.rateMap.delete(`${chatId}::${senderJid}`);
        if (senderJid) this.rateMap.delete(senderJid);
    }

    shouldBypassCoalesce(item = {}) {
        if (!this.config.coalesceEnabled) return true;
        if (item.bypassCoalesce || item.hasMedia || item.isVoice || item.isCommand) return true;

        const text = String(item.text || '').trim();
        if (!text) return true;
        if (this.config.commandPrefixes.some((p) => text.startsWith(p))) return true;
        if (text.length >= 250) return true;
        return false;
    }

    /**
     * v5.0 §2 — overflow-drop রেকর্ড (bounded, সর্বোচ্চ 100 চ্যাট)।
     * main.js-এর মতো caller-রা getOverflowDrops(chatId) দিয়ে জানতে পারে
     * এই চ্যাটের কমান্ড overflow-তে বাদ পড়েছে কি না — আর ইউজারকে সৎ
     * retry-বার্তা দিতে পারে ("কিউ ভরে গিয়েছিল, আবার চেষ্টা করো")।
     */
    recordOverflowDrop(chatId, reason) {
        const prev = this.overflowDrops.get(chatId) || { count: 0, lastAt: 0, reason: '' };
        if (this.overflowDrops.has(chatId)) this.overflowDrops.delete(chatId);
        this.overflowDrops.set(chatId, { count: prev.count + 1, lastAt: Date.now(), reason });
        while (this.overflowDrops.size > 100) {
            this.overflowDrops.delete(this.overflowDrops.keys().next().value);
        }
    }

    getOverflowDrops(chatId) {
        if (chatId) {
            const rec = this.overflowDrops.get(chatId);
            return rec ? { ...rec } : { count: 0, lastAt: 0, reason: '' };
        }
        return Array.from(this.overflowDrops.entries()).map(([id, rec]) => ({ chatId: id, ...rec }));
    }

    /**
     * পার-চ্যাট সিরিয়াল লক + লেন-কনকারেন্সি সেমাফোর + ডেডলক গার্ড
     * v5.0 §2 — overflow-তে আর নীরব null নয়: { dropped: true, reason }
     * sentinel ফেরে, যাতে caller (main.js) বুঝতে পারে কমান্ডটি চলেনি।
     * v8.0 U16 A2.1 — drop শুধু last resort (লেনের কিউ পূর্ণ হলে);
     * তার আগে REAL queueing + ~10s-এ ONE position-বার্তা (onWait)।
     * v8.0 U16 A2.3 — heavy=true (media/apk/video) → heavy লেন;
     * নইলে light লেন (light job কখনো heavy স্লটের জন্য অপেক্ষা করে না)।
     */
    enqueue(chatId, taskFn, { priority = false, timeoutMs, lease, heavy = false, onWait = null, dedupeKey, onGuardFire = null } = {}) {
        if (this.isShuttingDown || !chatId || typeof taskFn !== 'function') {
            return Promise.resolve(null);
        }

        // v5.0 fix-up (2026-12-02) — per-task timeout override: media jobs
        // (resolve 90s + download 90s) outlive the 65s global default.
        // Invalid values fall back to the global default; capped at 10 min
        // so a caller bug can never wedge a queue slot for hours.
        const taskTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
            ? Math.min(Math.floor(timeoutMs), 600000)
            : this.config.taskTimeoutMs;

        let state = this.locks.get(chatId);
        if (!state) {
            state = { chain: Promise.resolve(), pendingCount: 0, lastUsedAt: Date.now() };
            this.locks.set(chatId, state);
        }

        // v8.0 U16 A3.7-12 — duplicate coalescing, looked up BEFORE the
        // per-chat cap (a twin never counts toward pendingCount and never
        // drops): the twin promise resolves to the SAME value as the
        // original job. `.coalesced` marks the twin for the caller;
        // `.coalescedNotify` is set only on the FIRST coalesce so the
        // caller sends the "already queued" notice exactly once. A twin
        // that arrives after the original settled finds no entry and
        // enqueues normally.
        const _dedupeKey = typeof dedupeKey === 'string' && dedupeKey ? dedupeKey : '';
        if (_dedupeKey) {
            const twin = this.dedupeMap.get(chatId)?.get(_dedupeKey);
            if (twin) {
                this.metrics.totalCoalescedDuplicates++;
                const wrapped = twin.promise.then((v) => v, () => null);
                wrapped.coalesced = true;
                if (!twin.notified) {
                    twin.notified = true;
                    wrapped.coalescedNotify = true;
                }
                console.log(chalk.cyan(`ℹ️ [ChatQueue] Coalesced duplicate "${_dedupeKey}" for ${chatId} (total ${this.metrics.totalCoalescedDuplicates}).`));
                return wrapped;
            }
        }

        // v8.0 U2 — VERIFIED owner zero-flood guarantee (do not weaken):
        // a priority task (Tier-0 owner / fromMe, set at main.js's
        // enqueue site) NEVER drops here — the per-chat cap (8) applies
        // to non-priority tasks only. Progress-edit messages never enter
        // this queue at all (progressEngine edits via direct
        // sock.sendMessage); a fromMe echo that re-enters via upsert
        // arrives with priority:true from the same enqueue site.
        if (!priority && state.pendingCount >= this.config.maxPendingPerChat) {
            this.metrics.totalDroppedOverflow++;
            this.recordOverflowDrop(chatId, 'per-chat-overflow');
            console.log(chalk.yellow(`⚠️ [ChatQueue] Per-chat overflow for ${chatId}, dropping excess.`));
            return Promise.resolve({ dropped: true, reason: 'per-chat-overflow', chatId });
        }

        // v8.0 U16 A3.7-12 — register the dedupe entry ONLY after the cap
        // check passed (a dropped job must never leave a stale key behind
        // — a later twin would await a promise that never settles).
        // Bounded: 5 keys per chat — the oldest key is evicted so a flood
        // of distinct commands cannot grow the map.
        let _dedupeEntry = null;
        if (_dedupeKey) {
            let perChat = this.dedupeMap.get(chatId);
            if (!perChat) { perChat = new Map(); this.dedupeMap.set(chatId, perChat); }
            if (perChat.size >= MAX_DEDUPE_KEYS_PER_CHAT) {
                const oldest = perChat.keys().next().value;
                if (oldest !== undefined) perChat.delete(oldest);
            }
            _dedupeEntry = { promise: null, notified: false };
            perChat.set(_dedupeKey, _dedupeEntry);
        }

        state.pendingCount++;
        state.lastUsedAt = Date.now();
        this.metrics.totalEnqueued++;

        // v8.0 U16 A2.3 — lane: owner → priority, media/apk/video → heavy,
        // everything else → light (small sends < 50 MB are light too).
        const laneName = priority ? 'priority' : (heavy ? 'heavy' : 'light');

        const runWithGuards = async () => {
            if (this.isShuttingDown) return null;

            const lane = await this.acquireSlot(laneName, chatId, { onWait });
            if (!lane) {
                this.metrics.totalDroppedOverflow++;
                this.recordOverflowDrop(chatId, 'global-saturated');
                console.log(chalk.yellow(`⚠️ [ChatQueue] ${laneName} queue saturated, dropping non-priority task for ${chatId}.`));
                return { dropped: true, reason: 'global-saturated', chatId };
            }

            let timer = null;
            let watchdogTimer = null;
            let released = false;
            const releaseOnce = () => {
                if (released) return;
                released = true;
                this.releaseSlot(lane, chatId);
            };

            // M11 (Phase 5 F3) — টাইমআউটে চেইন স্লট ধরে রাখা: taskPromise-কে
            // নাম দিয়ে রাখা হলো যাতে টাইমআউটের পরেও তার settle-এর জন্য অপেক্ষা
            // করা যায়। আগে Promise.race টাইমআউটে ফিরত আর finally স্লট ছেড়ে
            // দিত, অথচ taskFn ব্যাকগ্রাউন্ডে চলত — একই চ্যাটে দুটি হ্যান্ডলার।
            const taskPromise = Promise.resolve().then(() => taskFn());

            try {
                const result = await Promise.race([
                    taskPromise,
                    new Promise((_, reject) => {
                        timer = setTimeout(() => {
                            const err = new Error(`ChatQueue task timeout (${taskTimeoutMs}ms)`);
                            err.code = 'QUEUE_TIMEOUT';
                            reject(err);
                        }, taskTimeoutMs);
                        if (timer.unref) timer.unref();
                    })
                ]);
                this.metrics.totalCompleted++;
                return result;
            } catch (err) {
                if (err?.code === 'QUEUE_TIMEOUT') {
                    this.metrics.totalTimedOut++;
                    console.error(chalk.red(`⏱️ [ChatQueue] Deadlock guard triggered for ${chatId}`));
                    // U-M7c (D-M7) — গার্ড ফায়ার করলে লিজ abort-এর আগেই
                    // নোট: প্রগ্রেস-রেন্ডারার পরের পোলে লাইন দেখাবে
                    // ("কিউ-গার্ড ছেড়ে দিয়েছে, ফাইল আসছে")। কলব্যাক
                    // না থাকলে কিছুই নয় — গার্ডের আচরণ বদলায় না।
                    // নোট: ব্যাকগ্রাউন্ড টাস্ক তখনো চলছে (ওয়াচডগ তার
                    // settle-এর অপেক্ষা করে); লিজ-abort ডাউনলোড মারলে
                    // fail-মেসেজই প্রগ্রেসের জায়গা নেবে।
                    try { if (typeof onGuardFire === 'function') onGuardFire(chatId); } catch {}
                    // v5.5-A §3 — heartbeat lease: the queue race alone
                    // never cancelled the background download (the 1.5GB
                    // PUBG symptom). Abort the job's lease FIRST, so the
                    // engines' streams + yt-dlp child actually stop —
                    // then the watchdog wait below settles fast instead
                    // of waiting out a second full timeout.
                    try { if (lease && typeof lease.abort === 'function') lease.abort('queue-timeout'); } catch {}
                    // চেইন স্লট ধরে রাখা: পরের মেসেজ শুরু হবে না যতক্ষণ টাইমআউট
                    // হওয়া টাস্ক settle না হয়। হার্ড ওয়াচডগ: মোট 2× timeout
                    // (টাইমআউটের পর আরও এক timeout) পেরোলে জোর করে ছাড়া + লগ।
                    // গ্লোবাল স্লটও ওয়াচডগ পর্যন্ত ধরে থাকে (bounded)।
                    await Promise.race([
                        taskPromise.then(() => {}, () => {}),
                        new Promise((resolve) => {
                            watchdogTimer = setTimeout(() => {
                                console.error(chalk.red(`⏱️ [ChatQueue] Watchdog force-released stuck task for ${chatId} after ${2 * taskTimeoutMs}ms`));
                                resolve();
                            }, taskTimeoutMs);
                            if (watchdogTimer.unref) watchdogTimer.unref();
                        })
                    ]);
                } else {
                    this.metrics.totalErrors++;
                    console.error(chalk.red(`⚠️ [ChatQueue:${chatId}] Task error:`), err?.message || err);
                }
                return null;
            } finally {
                if (timer) clearTimeout(timer);
                if (watchdogTimer) clearTimeout(watchdogTimer);
                releaseOnce();
            }
        };

        const nextPromise = state.chain.then(runWithGuards, runWithGuards);
        // v8.0 U16 A3.7-12 — the dedupe entry lives only while its job is
        // pending: settle (run / drop / timeout) deletes the key so the
        // NEXT identical command enqueues fresh instead of joining a dead
        // twin.
        if (_dedupeEntry) {
            _dedupeEntry.promise = nextPromise;
            const _cleanupDedupe = () => {
                try {
                    const perChat = this.dedupeMap.get(chatId);
                    if (perChat?.get(_dedupeKey) === _dedupeEntry) {
                        perChat.delete(_dedupeKey);
                        if (perChat.size === 0) this.dedupeMap.delete(chatId);
                    }
                } catch {}
            };
            nextPromise.then(_cleanupDedupe, _cleanupDedupe);
        }
        state.chain = nextPromise.finally(() => {
            state.pendingCount = Math.max(0, state.pendingCount - 1);
            state.lastUsedAt = Date.now();
            if (state.pendingCount === 0 && this.locks.get(chatId) === state) {
                this.locks.delete(chatId);
            }
        });

        return nextPromise;
    }

    /**
     * স্মার্ট ইনবাউন্ড এন্ট্রি পয়েন্ট (র‍্যাম-সাশ্রয়ী কোয়ালেসার + ডুপ্লিকেট লাইন ফিল্টার)
     */
    submitMessage(params, handler) {
        if (this.isShuttingDown || !params?.chatId || typeof handler !== 'function') return;

        const {
            chatId,
            senderId = chatId,
            isGroup = chatId.endsWith('@g.us'),
            priority = false
        } = params;

        const coalesceKey = isGroup ? `${chatId}::${senderId}` : chatId;

        if (this.shouldBypassCoalesce(params)) {
            if (this.coalesceBuffers.has(coalesceKey)) {
                this.flushCoalesceKey(coalesceKey);
            }

            this.enqueue(chatId, () =>
                handler({
                    chatId,
                    senderId,
                    isGroup,
                    combinedText: String(params.text || '').trim(),
                    messages: [params],
                    lastMessage: params.raw || null,
                    isCoalesced: false
                }),
            { priority });
            return;
        }

        const now = Date.now();
        let buf = this.coalesceBuffers.get(coalesceKey);

        if (!buf) {
            // বাফার লিমিট পূর্ণ হলে সবচেয়ে পুরোনো বাফার আগে ফ্লাশ করে RAM বাঁচানো
            if (this.coalesceBuffers.size >= this.config.maxCoalesceBuffers) {
                const oldestKey = this.coalesceBuffers.keys().next().value;
                if (oldestKey) this.flushCoalesceKey(oldestKey);
            }
            buf = {
                chatId,
                senderId,
                isGroup,
                priority,
                items: [],
                lastRaw: null,
                totalChars: 0,
                firstAt: now,
                timer: null,
                handler
            };
            this.coalesceBuffers.set(coalesceKey, buf);
        }

        const cleanText = String(params.text || '').trim();
        // ভারী raw Baileys অবজেক্ট শুধু সর্বশেষটির জন্য রাখা (মেমোরি সাশ্রয়)
        buf.items.push({ chatId, senderId, isGroup, text: cleanText, ts: now });
        buf.lastRaw = params.raw || buf.lastRaw;
        buf.totalChars += cleanText.length;
        buf.handler = handler;

        if (buf.timer) {
            clearTimeout(buf.timer);
            buf.timer = null;
        }

        const elapsed = now - buf.firstAt;
        const remainingMax = this.config.coalesceMaxWaitMs - elapsed;

        if (
            buf.items.length >= this.config.coalesceMaxMessages ||
            buf.totalChars >= this.config.coalesceMaxChars ||
            remainingMax <= 100
        ) {
            this.flushCoalesceKey(coalesceKey);
            return;
        }

        const delayMs = Math.min(this.config.coalesceWindowMs, remainingMax);
        buf.timer = setTimeout(() => this.flushCoalesceKey(coalesceKey), delayMs);
        if (buf.timer.unref) buf.timer.unref();
    }

    flushCoalesceKey(coalesceKey) {
        const buf = this.coalesceBuffers.get(coalesceKey);
        if (!buf) return;

        if (buf.timer) clearTimeout(buf.timer);
        this.coalesceBuffers.delete(coalesceKey);
        if (!buf.items.length) return;

        const isCoalesced = buf.items.length > 1;
        if (isCoalesced) {
            this.metrics.totalCoalescedBatches++;
            this.metrics.totalSavedCalls += buf.items.length - 1;
        }

        // পরপর হুবহু একই টেক্সট (যেমন ডাবল ট্যাপ "হাই", "হাই") ডি-ডুপ্লিকেট করা
        const dedupedLines = [];
        for (const it of buf.items) {
            const line = String(it.text || '').trim();
            if (!line) continue;
            if (!dedupedLines.length || dedupedLines[dedupedLines.length - 1].toLowerCase() !== line.toLowerCase()) {
                dedupedLines.push(line);
            }
        }

        const combinedText = dedupedLines.join('\n');
        const lastMessage = buf.lastRaw || null;
        buf.lastRaw = null;

        this.enqueue(buf.chatId, () =>
            buf.handler({
                chatId: buf.chatId,
                senderId: buf.senderId,
                isGroup: buf.isGroup,
                combinedText,
                messages: buf.items,
                lastMessage,
                isCoalesced
            }),
        { priority: Boolean(buf.priority) });
    }

    flushAllCoalesce() {
        for (const key of Array.from(this.coalesceBuffers.keys())) {
            this.flushCoalesceKey(key);
        }
    }

    async markReadNaturally(sock, messageKey) {
        if (!this.config.humanPresenceEnabled || !sock || !messageKey) return;
        try {
            await sleep(randomInt(this.config.readReceiptMinMs, this.config.readReceiptMaxMs));
            if (typeof sock.readMessages === 'function') {
                await sock.readMessages([messageKey]);
            }
        } catch {}
    }

    /**
     * হিউম্যান প্রেজেন্স হার্টবিট + ৪৫ সেকেন্ডের অটো-স্টপ মেমোরি শিল্ড
     */
    startPresence(sock, chatId, mode = 'composing') {
        if (!this.config.humanPresenceEnabled || !sock || !chatId) {
            return async () => {};
        }

        const prevStop = this.activePresences.get(chatId);
        if (prevStop) {
            try { prevStop(true); } catch {}
        }

        let stopped = false;
        const sendState = async (state) => {
            try {
                if (typeof sock.sendPresenceUpdate === 'function') {
                    await sock.sendPresenceUpdate(state, chatId);
                }
            } catch {}
        };

        sendState(mode);
        const interval = setInterval(() => {
            if (!stopped) sendState(mode);
        }, this.config.typingHeartbeatMs);
        if (interval.unref) interval.unref();

        const autoStopTimer = setTimeout(() => {
            stop(false).catch(() => {});
        }, this.config.maxPresenceDurationMs);
        if (autoStopTimer.unref) autoStopTimer.unref();

        const stop = async (silent = false) => {
            if (stopped) return;
            stopped = true;
            clearInterval(interval);
            clearTimeout(autoStopTimer);
            if (this.activePresences.get(chatId) === stop) {
                this.activePresences.delete(chatId);
            }
            if (!silent) await sendState('paused');
        };

        this.activePresences.set(chatId, stop);
        return stop;
    }

    async withPresence(sock, chatId, mode, fn) {
        const stop = this.startPresence(sock, chatId, mode);
        try {
            return await fn();
        } finally {
            await stop();
        }
    }

    async humanReplyDelay(replyText = '', alreadyElapsedMs = 0) {
        if (!this.config.humanPresenceEnabled) return;
        const len = String(replyText || '').length;
        // ITEM 4 — deterministic len*12-এ jitter: প্রথমে min..max-এ clamp করা
        // base-এ jitter যোগ করে আবার clamp করা হয় — নাহলে ছোট মেসেজে min
        // clamp jitter-কে পুরো গিলে ফেলত (সবসময় ঠিক 600ms)।
        const baseMs = Math.min(
            this.config.maxHumanDelayMs,
            Math.max(this.config.minHumanDelayMs, Math.round(len * 12))
        );
        const targetMs = Math.min(
            this.config.maxHumanDelayMs,
            Math.max(this.config.minHumanDelayMs, baseMs + randomInt(-150, 250))
        );
        const remaining = targetMs - alreadyElapsedMs;
        if (remaining > 150) await sleep(remaining);
    }

    sweepStaleState(aggressive = false) {
        const now = Date.now();
        const ttl = aggressive ? 4 * 60 * 1000 : this.config.staleEntryTtlMs;

        for (const [key, entry] of this.rateMap.entries()) {
            if (entry.blockedUntil <= now && (now - entry.lastSeenAt) > ttl) {
                this.rateMap.delete(key);
            }
        }
        while (this.rateMap.size > this.config.maxRateMapSize) {
            this.rateMap.delete(this.rateMap.keys().next().value);
        }

        for (const [chatId, state] of this.locks.entries()) {
            if (state.pendingCount === 0 && (now - state.lastUsedAt) > ttl) {
                this.locks.delete(chatId);
            }
        }

        if (aggressive) {
            for (const [key, buf] of this.coalesceBuffers.entries()) {
                if (now - buf.firstAt > this.config.coalesceMaxWaitMs * 2) {
                    this.flushCoalesceKey(key);
                }
            }
        }
    }

    getStats() {
        return {
            activeChats: this.locks.size,
            // v8.0 U16 A2.1/A2.2 — lane breakdown (old aggregate fields kept).
            activeGlobalSlots: this.activeHeavySlots + this.activeLightSlots + this.activePrioritySlots,
            activeHeavySlots: this.activeHeavySlots,
            activeLightSlots: this.activeLightSlots,
            activePrioritySlots: this.activePrioritySlots,
            waitingGlobalTasks: this.heavyWaitQueue.length + this.lightWaitQueue.length + this.priorityWaitQueue.length,
            waitingHeavy: this.heavyWaitQueue.length,
            waitingLight: this.lightWaitQueue.length,
            waitingPriority: this.priorityWaitQueue.length,
            pendingCoalesceBuffers: this.coalesceBuffers.size,
            trackedRateUsers: this.rateMap.size,
            activePresences: this.activePresences.size,
            // v5.0 §2 — কত চ্যাটে overflow-drop রেকর্ড আছে (getOverflowDrops দেখো)।
            overflowDroppedChats: this.overflowDrops.size,
            coalesceEnabled: this.config.coalesceEnabled,
            rateLimitEnabled: this.config.rateLimitEnabled,
            ...this.metrics
        };
    }

    shutdown() {
        this.isShuttingDown = true;
        clearInterval(this.sweepTimer);
        if (this._memoryRepumpTimer) {
            try { clearTimeout(this._memoryRepumpTimer); } catch {}
            this._memoryRepumpTimer = null;
        }

        for (const [, buf] of this.coalesceBuffers.entries()) {
            if (buf.timer) clearTimeout(buf.timer);
            buf.lastRaw = null;
        }
        this.coalesceBuffers.clear();

        // v8.0 U16 A2.1 — all three lane wait queues resolve (null = dropped).
        for (const queue of [this.priorityWaitQueue, this.heavyWaitQueue, this.lightWaitQueue]) {
            while (queue.length) {
                const w = queue.shift();
                this._clearWaitNotice(w);
                try { w.resolve(null); } catch {}
            }
        }

        for (const [, stop] of this.activePresences.entries()) {
            try { stop(true); } catch {}
        }
        this.activePresences.clear();
    }
}

const chatQueue = new ChatQueueEngine();

module.exports = {
    ChatQueueEngine,
    chatQueue,
    enqueueChat: (chatId, fn, opts) => chatQueue.enqueue(chatId, fn, opts),
    submitMessage: (params, handler) => chatQueue.submitMessage(params, handler),
    checkRateLimit: (chatId, senderJid, opts) => chatQueue.checkRateLimit(chatId, senderJid, opts),
    resetRateLimit: (chatId, senderJid) => chatQueue.resetRateLimit(chatId, senderJid),
    setBypassNumbers: (nums) => chatQueue.setBypassNumbers(nums),
    startPresence: (sock, chatId, mode) => chatQueue.startPresence(sock, chatId, mode),
    withPresence: (sock, chatId, mode, fn) => chatQueue.withPresence(sock, chatId, mode, fn),
    markReadNaturally: (sock, key) => chatQueue.markReadNaturally(sock, key),
    humanReplyDelay: (text, elapsed) => chatQueue.humanReplyDelay(text, elapsed),
    getOverflowDrops: (chatId) => chatQueue.getOverflowDrops(chatId),
    getQueueStats: () => chatQueue.getStats(),
    shutdownChatQueue: () => chatQueue.shutdown()
};
