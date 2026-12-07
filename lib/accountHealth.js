'use strict';
/**
 * Maya Stage 3 Phase B — B8 account health + CAPPED gate.
 *
 * Pure-ish health store + gate. No socket creation, no logging of
 * message content. The Baileys APIs it reads DO exist in the installed
 * Baileys 7.0.0-rc14 (verified in node_modules):
 *   sock.fetchAccountReachoutTimelock() -> { isActive,
 *     timeEnforcementEnds (Date|undefined), enforcementType }
 *     (also emits connection.update { reachoutTimeLock }).
 *   sock.fetchNewChatMessageCap() -> { total_quota, used_quota,
 *     cycle_start/end_timestamp, ote_status, mv_status,
 *     capping_status: NONE | FIRST_WARNING | SECOND_WARNING | CAPPED }
 *   sock.ev 'message-capping.update' -> NewChatMessageCapInfo payload.
 * If a socket lacks these fns (older Baileys), fetchHealth degrades
 * gracefully ({ ok:false, reason:'unsupported' }) and the gate stays
 * FAIL-OPEN — observation off silently, never a crash, never a block.
 *
 * Gate rules (Q5: fail-open when health unknown):
 *  - Owner chat, groups (@g.us), reactions and non-1:1 targets: NEVER
 *    blocked (the cap counts INDIVIDUAL new chats only).
 *  - Health unknown (never fetched / fetch failed): ALLOW.
 *  - Timelock active OR cap status CAPPED, AND the chat is NEW:
 *    BLOCK. Old chats always allowed.
 *  - FIRST/SECOND_WARNING: allow (warnings only).
 *  - A block NEVER silently drops: the caller gets a short Bengali
 *    message back (safeSend returns it); the owner chat is exempt so
 *    owner-facing replies still flow.
 *
 * "New chat" signal: opts.isNewChat when the caller knows, else the
 * in-memory known-chats set (seeded from the Baileys chat store on
 * open via fetchHealth's getKnownChats, then marked on every successful
 * send). HONEST LIMIT: the set is in-memory — after a process restart
 * every chat looks new until the store seed runs on open; the seed runs
 * BEFORE any gate decision can block (health is unknown until the open
 * fetch completes), so the window is fail-open, not over-blocking.
 *
 * fetchHealth throttles itself: re-fetching inside fetchIntervalMs
 * (settings.accountHealth, default 30 min) returns the cached snapshot
 * unless opts.force is true.
 */

const CAPPED_STATUS = 'CAPPED';

// sessionId -> { timelock, cap, lastFetchAt, lastFetchOk, lastNotifiedStatus,
//   knownChats: Set<string> }
const _health = new Map();

function _rec(sessionId) {
    let rec = _health.get(sessionId);
    if (!rec) {
        rec = {
            timelock: null,
            cap: null,
            lastFetchAt: 0,
            lastFetchOk: false,
            lastNotifiedStatus: '',
            knownChats: new Set()
        };
        _health.set(sessionId, rec);
    }
    return rec;
}

function _isTimelockActive(rec, nowMs) {
    const t = rec.timelock;
    if (!t || t.isActive !== true) return false;
    if (t.timeEnforcementEnds) {
        const end = t.timeEnforcementEnds instanceof Date
            ? t.timeEnforcementEnds.getTime()
            : Number(new Date(t.timeEnforcementEnds).getTime());
        if (Number.isFinite(end) && end <= nowMs) return false;
    }
    return true;
}

function _capStatus(rec) {
    const c = rec.cap;
    if (!c || typeof c.capping_status !== 'string') return '';
    return c.capping_status.toUpperCase();
}

/**
 * Fetch timelock + new-chat cap from the socket. Never throws.
 * opts: { fetchIntervalMs, force, nowMs, getKnownChats }.
 * Returns { ok, reason?, timelock, cap } (cached when throttled).
 */
async function fetchHealth(sock, sessionId, opts) {
    const o = opts || {};
    const now = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const intervalMs = Number.isFinite(o.fetchIntervalMs) ? o.fetchIntervalMs : 1800000;
    const rec = _rec(sessionId);
    if (!o.force && rec.lastFetchOk && now - rec.lastFetchAt < intervalMs) {
        return { ok: true, cached: true, timelock: rec.timelock, cap: rec.cap };
    }
    if (!sock || typeof sock.fetchAccountReachoutTimelock !== 'function' || typeof sock.fetchNewChatMessageCap !== 'function') {
        // Graceful degrade: observation off, gate fail-open.
        return { ok: false, reason: 'unsupported', timelock: rec.timelock, cap: rec.cap };
    }
    // Seed known chats from the Baileys chat store (old chats are never
    // "new", even right after a restart).
    try {
        const known = typeof o.getKnownChats === 'function' ? await o.getKnownChats() : null;
        if (Array.isArray(known)) {
            for (const id of known) { if (typeof id === 'string' && id) rec.knownChats.add(id); }
        }
    } catch {}
    const [tl, cp] = await Promise.allSettled([
        sock.fetchAccountReachoutTimelock(),
        sock.fetchNewChatMessageCap()
    ]);
    rec.lastFetchAt = now;
    if (tl.status === 'fulfilled' && tl.value && typeof tl.value === 'object') rec.timelock = tl.value;
    if (cp.status === 'fulfilled' && cp.value && typeof cp.value === 'object') rec.cap = cp.value;
    rec.lastFetchOk = tl.status === 'fulfilled' || cp.status === 'fulfilled';
    return {
        ok: rec.lastFetchOk,
        reason: rec.lastFetchOk ? undefined : 'fetch-failed',
        timelock: rec.timelock,
        cap: rec.cap
    };
}

/**
 * Handle a 'message-capping.update' event payload. Stores the new cap
 * info. Returns { changed, status, notify } — notify is true only when
 * the status just became CAPPED (or worsened to CAPPED) and notifyOnce
 * has not already fired for this CAPPED episode.
 */
function onCapUpdate(sessionId, payload, opts) {
    const o = opts || {};
    const notifyOnce = o.notifyOnce !== false;
    const rec = _rec(sessionId);
    const prev = _capStatus(rec);
    if (payload && typeof payload === 'object') rec.cap = payload;
    const status = _capStatus(rec);
    const changed = status !== prev;
    let notify = false;
    if (status === CAPPED_STATUS && changed && (!notifyOnce || rec.lastNotifiedStatus !== CAPPED_STATUS)) {
        notify = true;
        rec.lastNotifiedStatus = CAPPED_STATUS;
    }
    if (status !== CAPPED_STATUS && prev === CAPPED_STATUS) rec.lastNotifiedStatus = '';
    return { changed, status, notify };
}

/** Handle a connection.update reachoutTimeLock payload (same store). */
function onTimelockUpdate(sessionId, timelock) {
    if (!timelock || typeof timelock !== 'object') return { changed: false, active: false };
    const rec = _rec(sessionId);
    const prev = _isTimelockActive(rec, Date.now());
    rec.timelock = timelock;
    const active = _isTimelockActive(rec, Date.now());
    return { changed: active !== prev, active };
}

/**
 * The gate. chatInfo: { isNew (bool|undefined), isOwner (bool) }.
 * Returns { blocked, reason ('timelock'|'capped'|null), detail }.
 * Unknown health => allow (Q5 fail-open).
 */
function isNewChatBlocked(sessionId, chatInfo, opts) {
    const info = chatInfo || {};
    const now = Number.isFinite(opts?.nowMs) ? opts.nowMs : Date.now();
    const base = { blocked: false, reason: null, detail: '' };
    if (info.isOwner) return base;
    if (info.isNew === false) return base;
    const rec = _health.get(sessionId);
    if (!rec || (!rec.timelock && !rec.cap)) return base; // unknown => fail-open
    const isNew = info.isNew === true;
    if (!isNew) return base;
    if (_isTimelockActive(rec, now)) {
        return { blocked: true, reason: 'timelock', detail: `reachout timelock active${rec.timelock?.enforcementType ? ` (${rec.timelock.enforcementType})` : ''}` };
    }
    if (_capStatus(rec) === CAPPED_STATUS) {
        const used = Number.isFinite(rec.cap?.used_quota) ? rec.cap.used_quota : null;
        const total = Number.isFinite(rec.cap?.total_quota) ? rec.cap.total_quota : null;
        return { blocked: true, reason: 'capped', detail: `new-chat cap CAPPED${used !== null && total !== null ? ` (${used}/${total})` : ''}` };
    }
    return base;
}

/** Short Bengali message for a blocked send (never a silent drop). */
function blockedMessage(reason) {
    if (reason === 'timelock') {
        return '⚠️ অ্যাকাউন্টে সাময়িক সীমাবদ্ধতা (timelock) চলছে — নতুন চ্যাটে মেসেজ পাঠানো এখন বন্ধ আছে।';
    }
    return '⚠️ নতুন চ্যাটে মেসেজের সীমা (CAPPED) শেষ — নতুন চ্যাটে মেসেজ পাঠানো এখন বন্ধ আছে।';
}

/** Mark a chat as messaged (no longer "new"). */
function markSent(sessionId, chatId) {
    if (!chatId || typeof chatId !== 'string') return;
    _rec(sessionId).knownChats.add(chatId);
}

/** Has this session messaged this chat before (in-memory set)? */
function hasSentTo(sessionId, chatId) {
    return _health.get(sessionId)?.knownChats.has(chatId) || false;
}

/** Seed the known-chats set (e.g. from the Baileys chat store). */
function seedKnownChats(sessionId, chatIds) {
    if (!Array.isArray(chatIds)) return 0;
    const rec = _rec(sessionId);
    let added = 0;
    for (const id of chatIds) {
        if (typeof id === 'string' && id && !rec.knownChats.has(id)) { rec.knownChats.add(id); added++; }
    }
    return added;
}

/** Read-only snapshot for /health / .dash (safe aggregates only). */
function getHealthSnapshot(sessionId) {
    const rec = _health.get(sessionId);
    if (!rec) return { known: false, timelockActive: false, capStatus: '', usedQuota: null, totalQuota: null };
    return {
        known: Boolean(rec.timelock || rec.cap),
        timelockActive: _isTimelockActive(rec, Date.now()),
        capStatus: _capStatus(rec),
        usedQuota: Number.isFinite(rec.cap?.used_quota) ? rec.cap.used_quota : null,
        totalQuota: Number.isFinite(rec.cap?.total_quota) ? rec.cap.total_quota : null,
        lastFetchAt: rec.lastFetchAt || 0
    };
}

function isHealthKnown(sessionId) {
    const rec = _health.get(sessionId);
    return Boolean(rec && (rec.timelock || rec.cap));
}

// Test-only: wipe all health state.
function _clearAll() {
    _health.clear();
}

module.exports = {
    CAPPED_STATUS,
    fetchHealth,
    onCapUpdate,
    onTimelockUpdate,
    isNewChatBlocked,
    blockedMessage,
    markSent,
    hasSentTo,
    seedKnownChats,
    getHealthSnapshot,
    isHealthKnown,
    _clearAll
};
