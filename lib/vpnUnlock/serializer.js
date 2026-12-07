'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/serializer.js — msgpack.js-এর উপর সীমা-সহ র‍্যাপার +
 * decompressIfNeeded।
 *
 * সীমা: MessagePack ডেপথ ≤16, মোট বাইট ≤2MB। msgpack.js-এর এরর
 * (ERR_MSGPACK_MALFORMED / ERR_DECOMPRESSION_BOMB) 그대로 যায়।
 * এই ফরম্যাটে কম্প্রেশন নেই (Pantegnos-এ ডিকমপ্রেশন ধাপ নেই) —
 * শুধু gzip ম্যাজিক (1f 8b) থাকলে gunzip চালানো হয়, নইলে buf হুবহু।
 *
 * নোট: ./msgpack (Child A) এখনো না থাকলে মডিউল লোড হয়, কিন্তু
 * ডিকোড/এনকোড কল fail-closed হয় (ERR_UNSUPPORTED_DECRYPTOR)।
 */
const zlib = require('zlib');
const errors = require('./errors');

const DEFAULT_MAX_DEPTH = 16;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

let msgpackMod = null;
try { msgpackMod = require('./msgpack'); } catch { msgpackMod = null; }

function getMsgpack() {
    if (!msgpackMod || typeof msgpackMod.decode !== 'function' || typeof msgpackMod.encode !== 'function') {
        throw errors.unsupportedDecryptor('darktunnel');
    }
    return msgpackMod;
}

function decodeMessagePack(buf, opts = {}) {
    const maxBytes = opts.maxBytes != null ? opts.maxBytes : DEFAULT_MAX_BYTES;
    const maxDepth = opts.maxDepth != null ? opts.maxDepth : DEFAULT_MAX_DEPTH;
    if (!Buffer.isBuffer(buf)) throw errors.msgpackMalformed();
    if (buf.length > maxBytes) throw errors.decompressionBomb();
    const msgpack = getMsgpack();
    try {
        return msgpack.decode(buf, { maxDepth });
    } catch (e) {
        if (e && (e.code === 'ERR_MSGPACK_MALFORMED' || e.code === 'ERR_DECOMPRESSION_BOMB')) throw e;
        throw errors.msgpackMalformed();
    }
}

function encodeMessagePack(value, opts = {}) {
    const maxBytes = opts.maxBytes != null ? opts.maxBytes : DEFAULT_MAX_BYTES;
    const maxDepth = opts.maxDepth != null ? opts.maxDepth : DEFAULT_MAX_DEPTH;
    const msgpack = getMsgpack();
    let out;
    try {
        out = msgpack.encode(value, { maxDepth });
    } catch (e) {
        if (e && (e.code === 'ERR_MSGPACK_MALFORMED' || e.code === 'ERR_DECOMPRESSION_BOMB')) throw e;
        throw errors.msgpackMalformed();
    }
    if (!Buffer.isBuffer(out)) throw errors.msgpackMalformed();
    if (out.length > maxBytes) throw errors.decompressionBomb();
    return out;
}

function decompressIfNeeded(buf) {
    if (!Buffer.isBuffer(buf)) throw errors.msgpackMalformed();
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
        let out;
        try {
            out = zlib.gunzipSync(buf, { maxOutputLength: DEFAULT_MAX_BYTES });
        } catch {
            throw errors.decompressionBomb();
        }
        if (out.length > DEFAULT_MAX_BYTES) throw errors.decompressionBomb();
        return out;
    }
    return buf;
}

module.exports = {
    decodeMessagePack, encodeMessagePack, decompressIfNeeded,
    DEFAULT_MAX_DEPTH, DEFAULT_MAX_BYTES
};
