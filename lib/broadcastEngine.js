'use strict';
/**
 * Maya Stage 1 S21 — .bc 2-step safe broadcast engine (plan §3.4, §6 S21, §8 D-3).
 *
 * Claude left NO code for this — only a blueprint — so this module is built
 * fresh. The .bc flow IS the broadcast design (plan §3.3 item 12: the
 * BROADCAST_SEND intent is REJECTED as-is and is NOT wired anywhere).
 *
 * Step 1 — `.bc <message>` → preview + persisted pending state.
 * Step 2 — `.bc confirm`   → rate-limited send loop via safeSend() + honest
 *          report (sent / failed / skipped — never "sent" when safeSend
 *          failed or returned a falsy value).
 * `.bc cancel` discards a pending broadcast. `.bc` with no message refuses
 * with a usage hint.
 *
 * Pending state is persisted per-tenant in
 * `data/tenants/<tenantId>/broadcast_pending.json` (NOT in-memory only, so a
 * restart neither silently loses it nor resurrects a finished one). The
 * pending key/file ALWAYS includes the tenantId (C-16 rule) — a broadcast
 * from one tenant can never reach another tenant's contacts: targets come
 * only from that tenant's own contactDirectory inbox list.
 *
 * D-3 (approved by Prime, non-negotiable): broadcast NEVER goes to
 * .chatbot-off / muted chats. EVERY target is checked with the caller-
 * supplied canSendTo(targetJid) (main.js passes isChatbotReplyAllowed)
 * before sending; muted targets are counted as `skipped` in the honest
 * report — mute is always respected, even for owner broadcasts.
 *
 * Rate limit: the EXISTING broadcast delay pattern from the codebase
 * (lib/ownerAgent.js sendToTargets / ITEM 4): a jittered gap taken from
 * settings.maya.queue.broadcastGapMinMs / broadcastGapMaxMs (defaults
 * 1800ms / 4200ms, env BROADCAST_GAP_MIN_MS / BROADCAST_GAP_MAX_MS) plus a
 * message-length term (min(2200, len*12) ms), between sends — never before
 * the first send. No new aggressive rate is invented.
 *
 * Target cap: the EXISTING settings.maya.ownerAgent.maxBroadcastTargets
 * (default 10, clamped 1–50, env OWNER_MAX_BROADCAST_TARGETS) from
 * lib/ownerAgent.js ITEM 4 is reused. If the inbox list exceeds the cap,
 * step 1 REFUSES (nothing is staged, nothing is sent) and tells the owner
 * to split the list or raise the cap — mirroring executeMultiSendAction.
 *
 * Double-send safety: confirm() first persists status 'sending', then
 * persists per-target progress after every send, and finally persists
 * status 'sent' with the full report. A second `.bc confirm` on the same
 * pending entry is a no-op with an honest reply ("already sent", with the
 * recorded counts) — the same broadcast is never sent twice from one
 * pending entry. A crashed mid-loop run leaves status 'sending' (progress
 * preserved on disk); the owner discards it with `.bc cancel` and
 * re-issues — confirm() never resumes a 'sending' entry on its own.
 *
 * TTL: 5 minutes from step 1. An expired pending entry is refused and
 * cleared on confirm (and a fresh step 1 overwrites a stale entry).
 *
 * No WhatsApp send happens inside this module except through the injected
 * safeSend (main.js passes mayaCore.safeSend). All sends in tests are
 * mocked — NEVER run a live broadcast test against real contacts.
 */

const fs = require('fs');
const path = require('path');

const tenantManager = (() => {
    try { return require('./tenantManager'); } catch { return null; }
})();

const contactDirectory = (() => {
    try { return require('./contactDirectory'); } catch { return null; }
})();

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const PENDING_TTL_MS = 5 * 60 * 1000; // 5 minutes
const PENDING_FILENAME = 'broadcast_pending.json';
const PENDING_VERSION = 1;

// Existing broadcast-delay defaults (settings.js:619-620, ownerAgent ITEM 4).
const GAP_MIN_DEFAULT_MS = 1800;
const GAP_MAX_DEFAULT_MS = 4200;
const LENGTH_MS_PER_CHAR = 12;
const LENGTH_MS_CAP = 2200;
const MAX_TARGETS_DEFAULT = 10;
const MAX_TARGETS_HARD_CAP = 50;

function sleep(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (t.unref) t.unref();
    });
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getBroadcastGapMs() {
    const q = settings?.maya?.queue || {};
    const min = Number(q.broadcastGapMinMs);
    const max = Number(q.broadcastGapMaxMs);
    const gapMin = Number.isFinite(min) ? Math.max(0, min) : GAP_MIN_DEFAULT_MS;
    const gapMax = Number.isFinite(max) ? Math.max(gapMin, max) : GAP_MAX_DEFAULT_MS;
    return { min: gapMin, max: gapMax };
}

function getMaxBroadcastTargets() {
    const v = Number(settings?.maya?.ownerAgent?.maxBroadcastTargets);
    if (!Number.isFinite(v)) return MAX_TARGETS_DEFAULT;
    return Math.min(MAX_TARGETS_HARD_CAP, Math.max(1, v));
}

// tenantId is path-safe by construction (resolveTenantIdentity returns
// digits / lid-with-underscores / 'root'), but sanitize defensively so a
// caller-supplied tenantId can never escape the tenants dir.
function sanitizeTenantId(tenantId) {
    const clean = String(tenantId || 'root').replace(/[^A-Za-z0-9_-]/g, '_');
    return clean || 'root';
}

function getPendingPath(tenantId) {
    const safeId = sanitizeTenantId(tenantId);
    if (typeof tenantManager?.getTenantDir === 'function') {
        return path.join(tenantManager.getTenantDir(safeId), PENDING_FILENAME);
    }
    return path.join(process.cwd(), 'data', 'tenants', safeId, PENDING_FILENAME);
}

function loadPending(tenantId) {
    const p = getPendingPath(tenantId);
    let data = null;
    try {
        if (typeof tenantManager?.readJsonSafe === 'function') data = tenantManager.readJsonSafe(p, null);
        else if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch { return null; }
    if (!data || typeof data !== 'object') return null;
    if (data.version !== PENDING_VERSION) return null;
    if (data.tenantId !== sanitizeTenantId(tenantId)) return null; // never trust a foreign tenant's file
    return data;
}

function savePending(tenantId, pending) {
    const p = getPendingPath(tenantId);
    if (typeof tenantManager?.atomicWriteJson === 'function') {
        return tenantManager.atomicWriteJson(p, pending);
    }
    try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(pending, null, 2), 'utf8');
        fs.renameSync(tmp, p);
        return true;
    } catch { return false; }
}

function clearPending(tenantId) {
    const p = getPendingPath(tenantId);
    try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
        return true;
    } catch { return false; }
}

function isExpired(pending, nowMs) {
    if (!pending || typeof pending.expiresAt !== 'number') return true;
    return nowMs >= pending.expiresAt;
}

function previewReply(pending, targetCount) {
    const names = (pending.targets || []).slice(0, 10).map((t) => t.name || t.phone || t.jid).filter(Boolean);
    const more = targetCount > names.length ? ` (+আরও ${targetCount - names.length} জন)` : '';
    return `📣 *ব্রডকাস্ট প্রিভিউ* (${targetCount} জন পাবে):\n> ${pending.message.slice(0, 500)}${pending.message.length > 500 ? '…' : ''}\n\n👥 ${names.join(', ')}${more}\n\nপাঠাতে: \`.bc confirm\` (৫ মিনিটের মধ্যে)\nবাতিল করতে: \`.bc cancel\`\n⚠️ মিউট / .chatbot off চ্যাটে যাবে না — তারা রিপোর্টে skipped হিসেবে দেখাবে।`;
}

function reportReply(report, message) {
    const bits = [];
    if (report.sent) bits.push(`✅ ${report.sent} জনকে পাঠানো হয়েছে`);
    if (report.failed) bits.push(`❌ ${report.failed} জন ব্যর্থ`);
    if (report.skipped) bits.push(`⏭️ ${report.skipped} জন skipped (মিউট/off)`);
    const head = bits.length ? bits.join(' • ') : '❌ কাউকে পাঠানো যায়নি।';
    const failedNamesArr = (report.failedNames || []).slice(0, 10);
    const skippedNamesArr = (report.skippedNames || []).slice(0, 10);
    const failedMore = Math.max(0, (report.failed || 0) - failedNamesArr.length);
    const skippedMore = Math.max(0, (report.skipped || 0) - skippedNamesArr.length);
    const failedNames = failedNamesArr.join(', ');
    const skippedNames = skippedNamesArr.join(', ');
    let out = `📣 *ব্রডকাস্ট রিপোর্ট* — মোট ${report.total} জন\n${head}`;
    if (failedNames) out += `\nব্যর্থ: ${failedNames}${failedMore > 0 ? ` (+আরও ${failedMore} জন)` : ''}`;
    if (skippedNames) out += `\nSkipped: ${skippedNames}${skippedMore > 0 ? ` (+আরও ${skippedMore} জন)` : ''}`;
    out += `\n> ${String(message || '').slice(0, 120)}`;
    return out;
}

/**
 * Step 1 — stage a broadcast. Returns { ok, reason, reply, pending? }.
 * deps: { contactDirectory?, now? } — injected in tests.
 */
function startBroadcast({ tenantId = 'root', message = '', sock = null, deps = {} } = {}) {
    const now = typeof deps.now === 'function' ? deps.now() : Date.now();
    const text = String(message || '').trim();
    if (!text) {
        return { ok: false, reason: 'empty', reply: '❌ ব্যবহার: `.bc <মেসেজ>` — খালি মেসেজ ব্রডকাস্ট করা যায় না।' };
    }

    // A live pending entry must be confirmed/cancelled first — never silently
    // overwrite a staged broadcast the owner may still confirm.
    const existing = loadPending(tenantId);
    if (existing && !isExpired(existing, now) && existing.status === 'pending') {
        return {
            ok: false,
            reason: 'already_pending',
            reply: '⚠️ একটি ব্রডকাস্ট ইতিমধ্যে অপেক্ষায় আছে — আগে `.bc confirm` দিয়ে পাঠাও, অথবা `.bc cancel` দিয়ে বাতিল করো।'
        };
    }

    const dir = deps.contactDirectory || contactDirectory;
    if (!dir || typeof dir.listInboxContacts !== 'function') {
        return { ok: false, reason: 'no_directory', reply: '❌ কন্টাক্ট ডিরেক্টরি লোড হয়নি — পরে আবার চেষ্টা করো।' };
    }
    let targets = [];
    try {
        targets = dir.listInboxContacts(sock) || [];
    } catch {
        return { ok: false, reason: 'no_directory', reply: '❌ কন্টাক্ট তালিকা পড়া যায়নি — পরে আবার চেষ্টা করো।' };
    }

    // Defensive skips (counted, never sent): the bot's own JID, groups,
    // status broadcast. listInboxContacts already filters groups/status,
    // but never trust a single layer on a bulk-send path.
    const selfJid = sock?.user?.id || '';
    const clean = [];
    let selfSkipped = 0;
    for (const t of targets) {
        const jid = String(t?.jid || '');
        if (!jid || jid === selfJid || jid.endsWith('@g.us') || jid === 'status@broadcast') { selfSkipped++; continue; }
        clean.push({ jid, phone: String(t.phone || ''), name: String(t.name || '') });
    }
    if (!clean.length) {
        return { ok: false, reason: 'no_targets', reply: '📭 ইনবক্সে কোনো কন্টাক্ট পাওয়া যায়নি — কাউকে ব্রডকাস্ট পাঠানো যাবে না।' };
    }

    // Existing anti-ban cap (ownerAgent ITEM 4): refuse instead of silently
    // truncating — the owner decides to split or raise the cap (max 50).
    const cap = getMaxBroadcastTargets();
    if (clean.length > cap) {
        return {
            ok: false,
            reason: 'over_cap',
            reply: `❌ একবারে সর্বোচ্চ ${cap} জনকে ব্রডকাস্ট করা যায় (ইনবক্সে ${clean.length} জন) — ভাগ করে পাঠাও, অথবা OWNER_MAX_BROADCAST_TARGETS বাড়াও (সর্বোচ্চ ৫০)।`
        };
    }

    const pending = {
        version: PENDING_VERSION,
        tenantId: sanitizeTenantId(tenantId),
        message: text,
        targets: clean,
        createdAt: now,
        expiresAt: now + PENDING_TTL_MS,
        status: 'pending',
        selfSkipped,
        progress: { sent: [], failed: [], skipped: [] }
    };
    if (!savePending(tenantId, pending)) {
        return { ok: false, reason: 'save_failed', reply: '❌ ব্রডকাস্ট সাজাতে পারিনি (pending সেভ ব্যর্থ) — পরে আবার চেষ্টা করো।' };
    }
    return { ok: true, reason: 'pending', reply: previewReply(pending, clean.length), pending };
}

/**
 * Cancel a pending (or stale/sending) broadcast. Returns { ok, reason, reply }.
 */
function cancelBroadcast({ tenantId = 'root', deps = {} } = {}) {
    const now = typeof deps.now === 'function' ? deps.now() : Date.now();
    const pending = loadPending(tenantId);
    if (!pending) {
        return { ok: false, reason: 'none', reply: 'ℹ️ বাতিল করার মতো কোনো pending ব্রডকাস্ট নেই।' };
    }
    if (pending.status === 'sent') {
        return { ok: false, reason: 'already_sent', reply: `ℹ️ এই ব্রডকাস্ট ইতিমধ্যে পাঠানো হয়ে গেছে (${pending.progress?.sent?.length || 0} জন) — বাতিল করার কিছু নেই।` };
    }
    clearPending(tenantId);
    return { ok: true, reason: 'cancelled', reply: `🗑️ ব্রডকাস্ট বাতিল করা হয়েছে (${isExpired(pending, now) ? 'মেয়াদ শেষ হয়েছিল' : `${pending.targets?.length || 0} জন টার্গেট ছিল`}) — কাউকে কিছু পাঠানো হয়নি।` };
}

/**
 * Step 2 — confirm + send the pending broadcast. Returns
 * { ok, reason, reply, report? }. The report counts are HONEST: only a
 * truthy safeSend return counts as sent; a falsy return or a throw counts
 * as failed; a canSendTo()=false target counts as skipped (D-3).
 * deps: { sleep?, randomInt?, now? } — injected in tests.
 */
async function confirmBroadcast({ tenantId = 'root', sock = null, safeSend = null, canSendTo = null, deps = {} } = {}) {
    const now = typeof deps.now === 'function' ? deps.now() : Date.now();
    const pending = loadPending(tenantId);
    if (!pending) {
        return { ok: false, reason: 'none', reply: 'ℹ️ কোনো pending ব্রডকাস্ট নেই — প্রথমে `.bc <মেসেজ>` দিয়ে সাজাও।' };
    }
    if (isExpired(pending, now) && pending.status === 'pending') {
        clearPending(tenantId);
        return { ok: false, reason: 'expired', reply: '⌛ ব্রডকাস্টের মেয়াদ শেষ (৫ মিনিট) — pending মুছে দেওয়া হয়েছে। আবার `.bc <মেসেজ>` দিয়ে সাজাও।' };
    }
    if (pending.status === 'sent') {
        const r = pending.report || { sent: pending.progress?.sent?.length || 0, failed: pending.progress?.failed?.length || 0, skipped: pending.progress?.skipped?.length || 0, total: pending.targets?.length || 0 };
        return { ok: false, reason: 'already_sent', reply: `ℹ️ এই ব্রডকাস্ট ইতিমধ্যে পাঠানো হয়েছে — আবার পাঠানো হয়নি।\n${reportReply(r, pending.message)}`, report: r };
    }
    if (pending.status === 'sending') {
        return { ok: false, reason: 'already_sending', reply: '⚠️ এই ব্রডকাস্ট ইতিমধ্যে পাঠানো হচ্ছে/মাঝপথে থেমেছে — আবার পাঠানো হয়নি। বাতিল করতে `.bc cancel` লিখো, তারপর নতুন করে সাজাও।' };
    }

    // Mark 'sending' BEFORE the first send so a concurrent/duplicate
    // confirm can never start a second loop over the same entry.
    pending.status = 'sending';
    savePending(tenantId, pending);

    const gap = getBroadcastGapMs();
    const lengthMs = Math.min(LENGTH_MS_CAP, Math.max(0, Math.round(String(pending.message || '').length * LENGTH_MS_PER_CHAR)));
    const doSleep = typeof deps.sleep === 'function' ? deps.sleep : sleep;
    const doRandom = typeof deps.randomInt === 'function' ? deps.randomInt : randomInt;
    const sendFn = typeof safeSend === 'function'
        ? safeSend
        : async (s, jid, payload) => s?.sendMessage?.(jid, payload);

    const sent = [];
    const failed = [];
    const skipped = [];
    const targets = Array.isArray(pending.targets) ? pending.targets : [];
    for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        // D-3: EVERY target is mute/off-checked before sending — no exception
        // for owner broadcasts. A throwing guard fails closed (skipped).
        let allowed = false;
        try {
            allowed = typeof canSendTo === 'function' ? await canSendTo(t.jid) : true;
        } catch { allowed = false; }
        if (!allowed) {
            skipped.push(t);
            pending.progress.skipped.push(t.jid);
            savePending(tenantId, pending);
            continue;
        }
        if (i > 0) {
            try { await doSleep(doRandom(gap.min, gap.max) + lengthMs); } catch {}
        }
        try {
            const res = await sendFn(sock, t.jid, { text: pending.message });
            if (res) {
                sent.push(t);
                pending.progress.sent.push(t.jid);
            } else {
                // safeSend returns null on failure (e.g. queued to outbox) —
                // honest counting: NOT sent.
                failed.push(t);
                pending.progress.failed.push(t.jid);
            }
        } catch {
            failed.push(t);
            pending.progress.failed.push(t.jid);
        }
        savePending(tenantId, pending);
    }

    const report = {
        sent: sent.length,
        failed: failed.length,
        skipped: skipped.length,
        total: targets.length,
        failedNames: failed.map((t) => t.name || t.phone || t.jid),
        skippedNames: skipped.map((t) => t.name || t.phone || t.jid)
    };
    pending.status = 'sent';
    pending.report = report;
    pending.sentAt = typeof deps.now === 'function' ? deps.now() : Date.now();
    savePending(tenantId, pending);
    return { ok: true, reason: 'sent', reply: reportReply(report, pending.message), report };
}

/**
 * Dot-command entry point (called from main.js, owner-only, after the
 * ITEM 6a mute/negation guard). args is the raw text after `.bc`.
 * Returns { handled: true, reply }.
 */
async function handleBcCommand(sock, chatId, message, args = '', { tenantId = 'root', canSendTo = null, safeSend = null, deps = {} } = {}) {
    const argText = String(args || '').trim();
    // Only an EXACT 'confirm'/'cancel' is a subcommand — a broadcast message
    // that merely starts with those words (e.g. ".bc confirm your booking")
    // must still be staged as a message, never executed as a command.
    const sub = argText.toLowerCase();
    if (sub === 'confirm') {
        const res = await confirmBroadcast({ tenantId, sock, safeSend, canSendTo, deps });
        return { handled: true, reply: res.reply };
    }
    if (sub === 'cancel') {
        const res = cancelBroadcast({ tenantId, deps });
        return { handled: true, reply: res.reply };
    }
    if (!argText) {
        return {
            handled: true,
            reply: '📣 *ব্রডকাস্ট (.bc)*\n`.bc <মেসেজ>` — প্রিভিউ + pending সাজাও\n`.bc confirm` — ৫ মিনিটের মধ্যে কনফার্ম করে পাঠাও\n`.bc cancel` — pending বাতিল করো\n\nইনবক্সের কন্টাক্টদের কাছে যায়; মিউট / .chatbot off চ্যাটে কখনো যায় না।'
        };
    }
    const res = startBroadcast({ tenantId, message: argText, sock, deps });
    return { handled: true, reply: res.reply };
}

module.exports = {
    PENDING_TTL_MS,
    PENDING_FILENAME,
    getBroadcastGapMs,
    getMaxBroadcastTargets,
    getPendingPath,
    loadPending,
    clearPending,
    startBroadcast,
    cancelBroadcast,
    confirmBroadcast,
    handleBcCommand
};
