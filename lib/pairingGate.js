'use strict';
/**
 * Maya Stage 3 Phase B — B7 pairing gate + QR card.
 *
 * Pure gate + QR-card builder. No socket, no I/O, no logging of the
 * pairing code or the QR string — the code/QR NEVER appears in logs
 * (B0). The caller owns the send path and the reporter notice.
 *
 * Gate rules (Q1 deferred: commands/pair.js is NOT touched here):
 *  - A pairing-code request is allowed ONLY while the session is waiting
 *    for a scan: sessionState SCAN_QR_CODE, or STARTING with a QR field
 *    present (Baileys emits qr together with 'connecting').
 *  - Manual cap + recovery cap are SEPARATE counters (default 10 each).
 *  - 60s cooldown between attempts (default attemptCooldownMs 60000):
 *    a request inside the cooldown is denied with remainingMs.
 *  - Cap exceeded => no more auto-attempts until resetGate() (a fresh
 *    .addbot / clean open); the FIRST cap denial sets notifyCap so the
 *    caller sends the owner notice exactly once.
 *  - tryRequestCode() checks AND records atomically (single-threaded,
 *    no check-then-record race).
 *
 * QR card (Q7: the `qrcode` package, already a dependency):
 *  - buildQrCard(qrText) => { buffer (PNG), mime, expiryText, validSeconds }.
 *  - sendQrCard(sendFn, ownerJid, qrText) sends ONLY to the owner's own
 *    chat (the caller passes the owner JID); refuses an empty/invalid JID.
 *  - The real WhatsApp rendering of the card is NOT verifiable here —
 *    never claim it works live (Phase H).
 */

const DEFAULTS = Object.freeze({
    maxAttempts: 10,
    maxRecoveryAttempts: 10,
    attemptCooldownMs: 60000,
    qrTimeoutMs: 45000
});

// sessionId -> { manual: { count, lastAttemptAt, capNotified },
//                recovery: { count, lastAttemptAt, capNotified } }
const _gates = new Map();

function _slot(sessionId, kind) {
    let gate = _gates.get(sessionId);
    if (!gate) {
        gate = {
            manual: { count: 0, lastAttemptAt: 0, capNotified: false },
            recovery: { count: 0, lastAttemptAt: 0, capNotified: false }
        };
        _gates.set(sessionId, gate);
    }
    return kind === 'recovery' ? gate.recovery : gate.manual;
}

function _capFor(kind, opts) {
    if (kind === 'recovery') {
        return Number.isFinite(opts.maxRecoveryAttempts) ? opts.maxRecoveryAttempts : DEFAULTS.maxRecoveryAttempts;
    }
    return Number.isFinite(opts.maxAttempts) ? opts.maxAttempts : DEFAULTS.maxAttempts;
}

/**
 * Check + record one pairing-code request.
 * opts: { kind ('manual'|'recovery'), state, hasQr, maxAttempts,
 *   maxRecoveryAttempts, attemptCooldownMs, nowMs }.
 * Returns { allowed, reason ('ok'|'state'|'cooldown'|'cap'),
 *   remainingMs, attemptsLeft, attemptsUsed, notifyCap }.
 */
function tryRequestCode(sessionId, kind, opts) {
    const o = opts || {};
    const now = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const state = typeof o.state === 'string' ? o.state : '';
    const hasQr = o.hasQr === true;
    const cooldownMs = Number.isFinite(o.attemptCooldownMs) ? o.attemptCooldownMs : DEFAULTS.attemptCooldownMs;
    const cap = _capFor(kind, o);

    // State gate: only while waiting for a scan.
    if (state !== 'SCAN_QR_CODE' && !(state === 'STARTING' && hasQr)) {
        return { allowed: false, reason: 'state', remainingMs: 0, attemptsLeft: cap, attemptsUsed: 0, notifyCap: false };
    }
    const slot = _slot(sessionId, kind);
    // Cap gate (sticky until resetGate).
    if (slot.count >= cap) {
        const notifyCap = !slot.capNotified;
        slot.capNotified = true;
        return { allowed: false, reason: 'cap', remainingMs: 0, attemptsLeft: 0, attemptsUsed: slot.count, notifyCap };
    }
    // Cooldown gate: at most one request per cooldown window.
    if (slot.lastAttemptAt && now - slot.lastAttemptAt < cooldownMs) {
        return { allowed: false, reason: 'cooldown', remainingMs: cooldownMs - (now - slot.lastAttemptAt), attemptsLeft: cap - slot.count, attemptsUsed: slot.count, notifyCap: false };
    }
    slot.count += 1;
    slot.lastAttemptAt = now;
    return { allowed: true, reason: 'ok', remainingMs: 0, attemptsLeft: cap - slot.count, attemptsUsed: slot.count, notifyCap: false };
}

/** Read-only gate stats (for .dash / diagnostics). */
function getGateStats(sessionId) {
    const gate = _gates.get(sessionId);
    if (!gate) return { manual: 0, recovery: 0, manualCapNotified: false, recoveryCapNotified: false };
    return {
        manual: gate.manual.count,
        recovery: gate.recovery.count,
        manualCapNotified: gate.manual.capNotified,
        recoveryCapNotified: gate.recovery.capNotified
    };
}

/** Clear a session's counters (clean open / fresh .addbot). */
function resetGate(sessionId) {
    _gates.delete(sessionId);
}

/**
 * Build the QR card: PNG buffer + expiry text. The qrText is NEVER
 * logged and never returned as text — only the image buffer leaves.
 * Throws a clear error when the `qrcode` package is unavailable.
 */
async function buildQrCard(qrText, opts) {
    if (!qrText || typeof qrText !== 'string') {
        throw new Error('buildQrCard: qrText must be a non-empty string');
    }
    const o = opts || {};
    const validSeconds = Number.isFinite(o.validSeconds) && o.validSeconds > 0
        ? Math.round(o.validSeconds)
        : Math.round((Number.isFinite(o.qrTimeoutMs) ? o.qrTimeoutMs : DEFAULTS.qrTimeoutMs) / 1000);
    let QRCode;
    try {
        QRCode = require('qrcode');
    } catch {
        throw new Error('buildQrCard: qrcode package unavailable');
    }
    const buffer = await QRCode.toBuffer(qrText, {
        type: 'png',
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'M'
    });
    const expiryText = `📷 QR কোডটি ${validSeconds} সেকেন্ডের মধ্যে স্ক্যান করো — মেয়াদ শেষ হলে নতুন কোড চাইতে হবে।`;
    return { buffer, mime: 'image/png', expiryText, validSeconds };
}

/**
 * Send the QR card ONLY to the session owner's own chat.
 * sendFn(jid, message) is the caller's sender (Baileys sendMessage or
 * the safeSend wrapper). Returns { sent, reason?, bytes? }.
 */
async function sendQrCard(sendFn, ownerJid, qrText, opts) {
    if (typeof sendFn !== 'function') return { sent: false, reason: 'no-sender' };
    if (!ownerJid || typeof ownerJid !== 'string' || !ownerJid.includes('@')) {
        return { sent: false, reason: 'bad-owner-jid' };
    }
    let card;
    try {
        card = await buildQrCard(qrText, opts);
    } catch (e) {
        return { sent: false, reason: e?.message || 'qr-build-failed' };
    }
    try {
        await sendFn(ownerJid, { image: card.buffer, caption: card.expiryText });
    } catch (e) {
        return { sent: false, reason: e?.message || 'send-failed' };
    }
    return { sent: true, bytes: card.buffer.length, validSeconds: card.validSeconds };
}

// Test-only: wipe all gate state.
function _clearAll() {
    _gates.clear();
}

module.exports = {
    DEFAULTS,
    tryRequestCode,
    getGateStats,
    resetGate,
    buildQrCard,
    sendQrCard,
    _clearAll
};
