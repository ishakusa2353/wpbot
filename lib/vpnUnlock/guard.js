'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/guard.js — ইনপুট/আকার/ডেপথ গার্ড। সব pure, কোনো I/O নয়।
 *
 * সীমা: ইনপুট ≤512KB, ডিকমপ্রেসড ≤2MB, MessagePack ডেপথ ≤16,
 * টাইমআউট 3s। ব্যর্থতায় UnlockError throw (return নয়)।
 */
const errors = require('./errors');

const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_DECOMPRESSED = 2 * 1024 * 1024;
const DEFAULT_MAX_DEPTH = 16;
const DEFAULT_TIMEOUT_MS = 3000;

function checkInput(buf, opts = {}) {
    const maxBytes = opts.maxBytes != null ? opts.maxBytes : DEFAULT_MAX_BYTES;
    const timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
    const startedAt = opts.startedAt != null ? opts.startedAt : Date.now();
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw errors.schemaUnrecognized();
    if (buf.length > maxBytes) throw errors.inputTooLarge();
    if (Date.now() - startedAt > timeoutMs) throw errors.decryptFailed('timeout');
    return { ok: true, bytes: buf.length };
}

function checkDecompressedSize(n, max = DEFAULT_MAX_DECOMPRESSED) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw errors.decompressionBomb();
    if (n > max) throw errors.decompressionBomb();
    return { ok: true, bytes: n };
}

function checkDepth(d, max = DEFAULT_MAX_DEPTH) {
    if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) throw errors.decompressionBomb();
    if (d > max) throw errors.decompressionBomb();
    return { ok: true, depth: d };
}

module.exports = {
    checkInput, checkDecompressedSize, checkDepth,
    DEFAULT_MAX_BYTES, DEFAULT_MAX_DECOMPRESSED, DEFAULT_MAX_DEPTH, DEFAULT_TIMEOUT_MS
};
