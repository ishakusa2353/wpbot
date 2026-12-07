'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0, CORE CODEC (Child A).
 * lib/vpnUnlock/crypto.js — AES-CFB + base64url হেল্পার (Node `crypto`)।
 *
 * Pantegnos-সেমান্টিক: AES-CFB-তে প্যাডিং নেই (setAutoPadding(false)),
 * কী-দৈর্ঘ্যই মোড ঠিক করে — 16B → aes-128-cfb, 24B → aes-192-cfb,
 * 32B → aes-256-cfb। base64url-ডিকোড: `-`→`+`, `_`→`/`, 4-এর
 * গুণিতকে প্যাড, তারপর StdEncoding — Go-র base64DecodeSafe-এর
 * হুবহু নিয়ম (কঠোর যাচাই-সহ; Node-র lenient base64 নয়)।
 *
 * এরর কোড: ভুল কী/IV দৈর্ঘ্য বা সাইফার ব্যর্থতা →
 * `ERR_DECRYPT_FAILED` (encrypt-এও একই নিয়ম); অবৈধ base64url →
 * `ERR_SCHEMA_UNRECOGNIZED`।
 */

function _err(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
}

function _algoForKeyLen(len) {
    if (len === 16) return 'aes-128-cfb';
    if (len === 24) return 'aes-192-cfb';
    if (len === 32) return 'aes-256-cfb';
    return null;
}

function _checkKeyIv(key, iv) {
    if (!Buffer.isBuffer(key) || !_algoForKeyLen(key.length)) {
        throw _err('ERR_DECRYPT_FAILED', `invalid AES key length ${Buffer.isBuffer(key) ? key.length : typeof key} (want 16, 24 or 32 bytes)`);
    }
    if (!Buffer.isBuffer(iv) || iv.length !== 16) {
        throw _err('ERR_DECRYPT_FAILED', `invalid AES-CFB IV length ${Buffer.isBuffer(iv) ? iv.length : typeof iv} (want 16 bytes)`);
    }
    return _algoForKeyLen(key.length);
}

/**
 * aesCfbDecrypt(data: Buffer, key: Buffer, iv: Buffer) → Buffer
 * CFB-তে প্যাডিং নেই — setAutoPadding(false)।
 */
function aesCfbDecrypt(data, key, iv) {
    if (!Buffer.isBuffer(data)) {
        throw _err('ERR_DECRYPT_FAILED', 'aesCfbDecrypt expects data as a Buffer');
    }
    const algo = _checkKeyIv(key, iv);
    try {
        const decipher = require('crypto').createDecipheriv(algo, key, iv);
        decipher.setAutoPadding(false);
        return Buffer.concat([decipher.update(data), decipher.final()]);
    } catch (e) {
        if (e && e.code === 'ERR_DECRYPT_FAILED') throw e;
        throw _err('ERR_DECRYPT_FAILED', `AES-CFB decrypt failed (${algo}): ${e && e.message ? e.message : String(e)}`);
    }
}

/**
 * aesCfbEncrypt(data, key, iv) → Buffer (decrypt-এর উল্টো, একই নিয়ম)।
 */
function aesCfbEncrypt(data, key, iv) {
    if (!Buffer.isBuffer(data)) {
        throw _err('ERR_DECRYPT_FAILED', 'aesCfbEncrypt expects data as a Buffer');
    }
    const algo = _checkKeyIv(key, iv);
    try {
        const cipher = require('crypto').createCipheriv(algo, key, iv);
        cipher.setAutoPadding(false);
        return Buffer.concat([cipher.update(data), cipher.final()]);
    } catch (e) {
        if (e && e.code === 'ERR_DECRYPT_FAILED') throw e;
        throw _err('ERR_DECRYPT_FAILED', `AES-CFB encrypt failed (${algo}): ${e && e.message ? e.message : String(e)}`);
    }
}

/**
 * b64urlDecodeSafe(s) → Buffer
 * Pantegnos base64DecodeSafe: `-`→`+`, `_`→`/`, প্যাড, StdEncoding।
 * Go-র StdEncoding কঠোর — অবৈধ অক্ষর / ভুল প্যাডিং / 4-এ ভাগশেষ
 * 1 হলে এখানেও ERR_SCHEMA_UNRECOGNIZED (Node-র base64 lenient
 * পার্সের ওপর ভরসা করা হয় না)।
 */
function b64urlDecodeSafe(s) {
    if (typeof s !== 'string') {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', 'b64urlDecodeSafe expects a string');
    }
    const clean = s.replace(/-/g, '+').replace(/_/g, '/');
    if (clean.length % 4 === 1) {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', 'invalid base64url length (remainder 1 after padding)');
    }
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded) || padded.length % 4 !== 0) {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', 'invalid base64url characters or padding');
    }
    try {
        return Buffer.from(padded, 'base64');
    } catch (e) {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', `base64url decode failed: ${e && e.message ? e.message : String(e)}`);
    }
}

/**
 * b64urlEncode(buf) → string (base64url, প্যাডিং ছাড়া)।
 */
function b64urlEncode(buf) {
    if (!Buffer.isBuffer(buf)) {
        throw new TypeError('b64urlEncode expects a Buffer');
    }
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * zeroBuffer(buf) → buf.fill(0) করে ফেরত (ইন-প্লেস)।
 */
function zeroBuffer(buf) {
    if (!Buffer.isBuffer(buf)) {
        throw new TypeError('zeroBuffer expects a Buffer');
    }
    return buf.fill(0);
}

module.exports = { aesCfbDecrypt, aesCfbEncrypt, b64urlDecodeSafe, b64urlEncode, zeroBuffer };
