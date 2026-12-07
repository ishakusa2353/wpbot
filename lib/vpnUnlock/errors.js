'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/errors.js — আনলক পাইপলাইনের একমাত্র এরর-টাইপ।
 *
 * অপরিবর্তনীয় নিয়ম: ERR_PASSWORD_REQUIRED .dark/.npvt-এর জন্য
 * গাণিতিকভাবে অসম্ভব (Dark Tunnel-এ পাসওয়ার্ড-এক্সপোর্টের অপশনই নেই,
 * NPV লকড বাইনারি AppKey-বাঁধা) — তাই এই কোড darktunnel/npv
 * পরিবারের কোনো protocol-এ কনস্ট্রাকশনেই throw করে (fail-closed)।
 * কনস্ট্রাক্টর + createUnlockError — দুই পথেই গার্ড।
 */
const GUARDED_PROTOCOLS = new Set(['darktunnel', 'npv', 'npvt', 'npvs']);

class UnlockError extends Error {
    constructor(code, message, context = {}) {
        const protocol = String((context && context.protocol) || '').toLowerCase();
        if (code === 'ERR_PASSWORD_REQUIRED' && GUARDED_PROTOCOLS.has(protocol)) {
            throw new Error(
                `Unreachable Invariant: ERR_PASSWORD_REQUIRED cannot be constructed ` +
                `for protocol '${protocol}' — .dark/.npvt files have no password mechanism`
            );
        }
        super(message || code);
        this.name = 'UnlockError';
        this.code = code;
        this.context = context || {};
        if (context && context.failedGate != null) this.failedGate = context.failedGate;
    }
}

function createUnlockError(code, message, context = {}) {
    return new UnlockError(code, message, context);
}

function isUnlockError(e) {
    return e instanceof UnlockError;
}

// ── প্রতিটি কোডের ফ্যাক্টরি (সংক্ষিপ্ত ইংরেজি message) ────────────────────
function inputTooLarge() {
    return new UnlockError('ERR_INPUT_TOO_LARGE', 'input exceeds 512KB limit');
}
function decompressionBomb() {
    return new UnlockError('ERR_DECOMPRESSION_BOMB', 'decompressed output exceeds 2MB limit');
}
function keySpecUnknown(protocol) {
    return new UnlockError(
        'ERR_KEY_SPEC_UNKNOWN',
        `unknown key spec for protocol: ${String(protocol || 'unknown')}`,
        { protocol }
    );
}
function decryptFailed(message) {
    return new UnlockError('ERR_DECRYPT_FAILED', message || 'decryption failed');
}
function msgpackMalformed() {
    return new UnlockError('ERR_MSGPACK_MALFORMED', 'malformed MessagePack data');
}
function schemaUnrecognized() {
    return new UnlockError('ERR_SCHEMA_UNRECOGNIZED', 'unrecognized config schema');
}
function payloadMutated() {
    return new UnlockError('ERR_PAYLOAD_MUTATED', 'payload changed during unlock');
}
function roundtripFailed(message) {
    return new UnlockError('ERR_ROUNDTRIP_FAILED', message || 'round-trip verification failed');
}
function unsupportedDecryptor(protocol) {
    return new UnlockError(
        'ERR_UNSUPPORTED_DECRYPTOR',
        `no decryptor available for protocol: ${String(protocol || 'unknown')}`,
        { protocol }
    );
}
function envelopeParityFailed(message) {
    return new UnlockError(
        'ERR_ENVELOPE_PARITY_FAILED',
        message || 'output envelope does not match input envelope shape'
    );
}

module.exports = {
    UnlockError, createUnlockError, isUnlockError,
    inputTooLarge, decompressionBomb, keySpecUnknown, decryptFailed,
    msgpackMalformed, schemaUnrecognized, payloadMutated, roundtripFailed,
    unsupportedDecryptor, envelopeParityFailed, GUARDED_PROTOCOLS
};
