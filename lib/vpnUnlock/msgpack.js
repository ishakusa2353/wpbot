'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0, CORE CODEC (Child A).
 * lib/vpnUnlock/msgpack.js — ডিপেন্ডেন্সি-ছাড়া MessagePack কোডেক।
 *
 * MessagePack স্পেক অনুযায়ী নিজের ভাষায় লেখা (কোনো লাইব্রেরি নেই —
 * repo-তে msgpack প্যাকেজ নেই)। Dark Tunnel-এর L1/L2 স্তর এই
 * কোডেক দিয়ে ডিকোড/এনকোড হয় (lib/vpnUnlock/codecs/darkTunnel.js)।
 *
 * সিদ্ধান্ত (ডকুমেন্টেড):
 *  - decode: ম্যাপ → `Map` (কী-অর্ডার ১০০% বজায়), bin → Buffer,
 *    ext → `{ext, data}`, int/uint → safe হলে Number নইলে BigInt।
 *  - encode: Map → ম্যাপ (ইটারেশন অর্ডার বজায়); plain object →
 *    ম্যাপ (Object.keys অর্ডার)। অর্ডার-সংবেদনশীল ডেটায় Map
 *    ব্যবহার করতে হবে — integer-like কী plain object-এ JS-এর
 *    নিয়মে পুনঃসজ্জিত হয় (আগে সংখ্যা-কী, পরে স্ট্রিং-কী), তাই
 *    plain object দিয়ে অর্ডার ধরে রাখা যায় না।
 *  - ট্রেইলিং বাইট: decode থামে না — bytesConsumed ফেরত দেয়,
 *    কলার সিদ্ধান্ত নেবে (Dark Tunnel-এ ট্রেইলিং থাকা মানেই
 *    সন্দেহজনক পেলোড, কিন্তু এখানে শুধু জানানো হয়)।
 *  - ডেপথ সীমা: decode/encode দুটোতেই maxDepth (ডিফল্ট 16);
 *    ছাড়ালে code `ERR_DECOMPRESSION_BOMB`-সহ Error।
 *  - ট্রাঙ্কেটেড বাফার / অচেনা মার্কার → code
 *    `ERR_MSGPACK_MALFORMED`-সহ Error।
 */

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

function _err(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
}

function _malformed(message) {
    return _err('ERR_MSGPACK_MALFORMED', message);
}

function _bomb(message) {
    return _err('ERR_DECOMPRESSION_BOMB', message);
}

function isMap(value) {
    return value instanceof Map;
}

function isBin(value) {
    return Buffer.isBuffer(value);
}

// ── decode ───────────────────────────────────────────────────────────────

function _need(buf, off, n) {
    if (!Number.isInteger(off) || off < 0 || off + n > buf.length) {
        throw _malformed(`truncated MessagePack at offset ${off} (need ${n} bytes, have ${buf.length - off})`);
    }
}

function _readUint(buf, off, n) {
    _need(buf, off, n);
    if (n === 1) return buf[off];
    if (n === 2) return buf.readUInt16BE(off);
    if (n === 4) return buf.readUInt32BE(off);
    // n === 8
    const v = buf.readBigUInt64BE(off);
    return v <= MAX_SAFE ? Number(v) : v;
}

function _readInt(buf, off, n) {
    _need(buf, off, n);
    if (n === 1) return buf.readInt8(off);
    if (n === 2) return buf.readInt16BE(off);
    if (n === 4) return buf.readInt32BE(off);
    // n === 8
    const v = buf.readBigInt64BE(off);
    return (v >= MIN_SAFE && v <= MAX_SAFE) ? Number(v) : v;
}

function _decodeValue(buf, off, depth, maxDepth) {
    if (depth > maxDepth) {
        throw _bomb(`MessagePack depth ${depth} exceeds maxDepth ${maxDepth}`);
    }
    _need(buf, off, 1);
    const b = buf[off];

    // positive fixint
    if (b <= 0x7f) return [b, off + 1];
    // negative fixint
    if (b >= 0xe0) return [b - 256, off + 1];
    // fixmap
    if (b >= 0x80 && b <= 0x8f) return _decodeMap(buf, off + 1, b & 0x0f, depth, maxDepth);
    // fixarray
    if (b >= 0x90 && b <= 0x9f) return _decodeArray(buf, off + 1, b & 0x0f, depth, maxDepth);
    // fixstr
    if (b >= 0xa0 && b <= 0xbf) {
        const n = b & 0x1f;
        _need(buf, off + 1, n);
        return [buf.toString('utf8', off + 1, off + 1 + n), off + 1 + n];
    }

    switch (b) {
        case 0xc0: return [null, off + 1];
        case 0xc2: return [false, off + 1];
        case 0xc3: return [true, off + 1];
        // bin 8/16/32
        case 0xc4: {
            const n = _readUint(buf, off + 1, 1);
            _need(buf, off + 2, n);
            return [Buffer.from(buf.subarray(off + 2, off + 2 + n)), off + 2 + n];
        }
        case 0xc5: {
            const n = _readUint(buf, off + 1, 2);
            _need(buf, off + 3, n);
            return [Buffer.from(buf.subarray(off + 3, off + 3 + n)), off + 3 + n];
        }
        case 0xc6: {
            const n = _readUint(buf, off + 1, 4);
            _need(buf, off + 5, n);
            return [Buffer.from(buf.subarray(off + 5, off + 5 + n)), off + 5 + n];
        }
        // ext 8/16/32
        case 0xc7: {
            const n = _readUint(buf, off + 1, 1);
            _need(buf, off + 3, n);
            return [{ ext: buf[off + 2], data: Buffer.from(buf.subarray(off + 3, off + 3 + n)) }, off + 3 + n];
        }
        case 0xc8: {
            const n = _readUint(buf, off + 1, 2);
            _need(buf, off + 4, n);
            return [{ ext: buf[off + 3], data: Buffer.from(buf.subarray(off + 4, off + 4 + n)) }, off + 4 + n];
        }
        case 0xc9: {
            const n = _readUint(buf, off + 1, 4);
            _need(buf, off + 6, n);
            return [{ ext: buf[off + 5], data: Buffer.from(buf.subarray(off + 6, off + 6 + n)) }, off + 6 + n];
        }
        // float 32/64
        case 0xca: _need(buf, off + 1, 4); return [buf.readFloatBE(off + 1), off + 5];
        case 0xcb: _need(buf, off + 1, 8); return [buf.readDoubleBE(off + 1), off + 9];
        // uint 8/16/32/64
        case 0xcc: return [_readUint(buf, off + 1, 1), off + 2];
        case 0xcd: return [_readUint(buf, off + 1, 2), off + 3];
        case 0xce: return [_readUint(buf, off + 1, 4), off + 5];
        case 0xcf: return [_readUint(buf, off + 1, 8), off + 9];
        // int 8/16/32/64
        case 0xd0: return [_readInt(buf, off + 1, 1), off + 2];
        case 0xd1: return [_readInt(buf, off + 1, 2), off + 3];
        case 0xd2: return [_readInt(buf, off + 1, 4), off + 5];
        case 0xd3: return [_readInt(buf, off + 1, 8), off + 9];
        // fixext 1/2/4/8/16
        case 0xd4: _need(buf, off + 2, 1); return [{ ext: buf[off + 1], data: Buffer.from(buf.subarray(off + 2, off + 3)) }, off + 3];
        case 0xd5: _need(buf, off + 2, 2); return [{ ext: buf[off + 1], data: Buffer.from(buf.subarray(off + 2, off + 4)) }, off + 4];
        case 0xd6: _need(buf, off + 2, 4); return [{ ext: buf[off + 1], data: Buffer.from(buf.subarray(off + 2, off + 6)) }, off + 6];
        case 0xd7: _need(buf, off + 2, 8); return [{ ext: buf[off + 1], data: Buffer.from(buf.subarray(off + 2, off + 10)) }, off + 10];
        case 0xd8: _need(buf, off + 2, 16); return [{ ext: buf[off + 1], data: Buffer.from(buf.subarray(off + 2, off + 18)) }, off + 18];
        // str 8/16/32
        case 0xd9: {
            const n = _readUint(buf, off + 1, 1);
            _need(buf, off + 2, n);
            return [buf.toString('utf8', off + 2, off + 2 + n), off + 2 + n];
        }
        case 0xda: {
            const n = _readUint(buf, off + 1, 2);
            _need(buf, off + 3, n);
            return [buf.toString('utf8', off + 3, off + 3 + n), off + 3 + n];
        }
        case 0xdb: {
            const n = _readUint(buf, off + 1, 4);
            _need(buf, off + 5, n);
            return [buf.toString('utf8', off + 5, off + 5 + n), off + 5 + n];
        }
        // array 16/32
        case 0xdc: return _decodeArray(buf, off + 3, _readUint(buf, off + 1, 2), depth, maxDepth);
        case 0xdd: return _decodeArray(buf, off + 5, _readUint(buf, off + 1, 4), depth, maxDepth);
        // map 16/32
        case 0xde: return _decodeMap(buf, off + 3, _readUint(buf, off + 1, 2), depth, maxDepth);
        case 0xdf: return _decodeMap(buf, off + 5, _readUint(buf, off + 1, 4), depth, maxDepth);
        default:
            // 0xc1 (never used) সহ সব অচেনা মার্কার।
            throw _malformed(`unknown MessagePack marker 0x${b.toString(16)} at offset ${off}`);
    }
}

function _decodeArray(buf, off, n, depth, maxDepth) {
    const arr = new Array(n);
    let o = off;
    for (let i = 0; i < n; i++) {
        const [v, no] = _decodeValue(buf, o, depth + 1, maxDepth);
        arr[i] = v;
        o = no;
    }
    return [arr, o];
}

function _decodeMap(buf, off, n, depth, maxDepth) {
    const map = new Map();
    let o = off;
    for (let i = 0; i < n; i++) {
        const [k, o2] = _decodeValue(buf, o, depth + 1, maxDepth);
        const [v, o3] = _decodeValue(buf, o2, depth + 1, maxDepth);
        map.set(k, v);
        o = o3;
    }
    return [map, o];
}

/**
 * decode(buffer, opts={maxDepth:16}) → {value, bytesConsumed}
 * buffer Buffer হতে হবে; খালি/অ-Buffer → ERR_MSGPACK_MALFORMED।
 */
function decode(buffer, opts = {}) {
    if (!Buffer.isBuffer(buffer)) {
        throw _malformed('decode expects a Buffer');
    }
    if (buffer.length === 0) {
        throw _malformed('empty MessagePack buffer');
    }
    const maxDepth = Number.isInteger(opts.maxDepth) && opts.maxDepth >= 0 ? opts.maxDepth : 16;
    const [value, bytesConsumed] = _decodeValue(buffer, 0, 0, maxDepth);
    return { value, bytesConsumed };
}

// ── encode ───────────────────────────────────────────────────────────────

function _isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function _isExtObject(value) {
    if (!_isPlainObject(value)) return false;
    const keys = Object.keys(value);
    return keys.length === 2
        && Object.prototype.hasOwnProperty.call(value, 'ext')
        && Object.prototype.hasOwnProperty.call(value, 'data')
        && Number.isInteger(value.ext) && value.ext >= 0 && value.ext <= 127
        && Buffer.isBuffer(value.data);
}

function _u8(n) {
    const b = Buffer.alloc(1);
    b[0] = n;
    return b;
}

function _header(marker, n, width) {
    // width: 1/2/4 — big-endian দৈর্ঘ্য।
    const b = Buffer.alloc(1 + width);
    b[0] = marker;
    if (width === 1) b.writeUInt8(n, 1);
    else if (width === 2) b.writeUInt16BE(n, 1);
    else b.writeUInt32BE(n, 1);
    return b;
}

function _encodeInt(value, out) {
    // value: safe integer (Number)।
    if (value >= 0) {
        if (value <= 0x7f) { out.push(_u8(value)); return; }
        if (value <= 0xff) { out.push(Buffer.from([0xcc, value])); return; }
        if (value <= 0xffff) { out.push(_header(0xcd, value, 2)); return; }
        if (value <= 0xffffffff) { out.push(_header(0xce, value, 4)); return; }
        const b = Buffer.alloc(9);
        b[0] = 0xcf;
        b.writeBigUInt64BE(BigInt(value), 1);
        out.push(b);
        return;
    }
    if (value >= -32) { out.push(_u8(value & 0xff)); return; }
    if (value >= -128) { const b = Buffer.alloc(2); b[0] = 0xd0; b.writeInt8(value, 1); out.push(b); return; }
    if (value >= -32768) { const b = Buffer.alloc(3); b[0] = 0xd1; b.writeInt16BE(value, 1); out.push(b); return; }
    if (value >= -2147483648) { const b = Buffer.alloc(5); b[0] = 0xd2; b.writeInt32BE(value, 1); out.push(b); return; }
    const b = Buffer.alloc(9);
    b[0] = 0xd3;
    b.writeBigInt64BE(BigInt(value), 1);
    out.push(b);
}

function _encodeBigInt(value, out) {
    if (value >= 0n) {
        if (value <= 0xffffffffffffffffn) {
            const b = Buffer.alloc(9);
            b[0] = 0xcf;
            b.writeBigUInt64BE(value, 1);
            out.push(b);
            return;
        }
        throw new RangeError(`bigint ${value} does not fit in uint64`);
    }
    if (value >= -9223372036854775808n) {
        const b = Buffer.alloc(9);
        b[0] = 0xd3;
        b.writeBigInt64BE(value, 1);
        out.push(b);
        return;
    }
    throw new RangeError(`bigint ${value} does not fit in int64`);
}

function _encodeExt(ext, data, out) {
    const n = data.length;
    if (n === 1) { out.push(Buffer.from([0xd4, ext]), data); return; }
    if (n === 2) { out.push(Buffer.from([0xd5, ext]), data); return; }
    if (n === 4) { out.push(Buffer.from([0xd6, ext]), data); return; }
    if (n === 8) { out.push(Buffer.from([0xd7, ext]), data); return; }
    if (n === 16) { out.push(Buffer.from([0xd8, ext]), data); return; }
    if (n <= 0xff) { out.push(Buffer.from([0xc7, n, ext]), data); return; }
    if (n <= 0xffff) { out.push(_header(0xc8, n, 2), _u8(ext), data); return; }
    out.push(_header(0xc9, n, 4), _u8(ext), data);
}

function _encodeValue(value, out, depth, maxDepth) {
    if (depth > maxDepth) {
        throw _bomb(`MessagePack depth ${depth} exceeds maxDepth ${maxDepth}`);
    }

    if (value === null || value === undefined) {
        // undefined-কে nil ধরা হয় (JSON-এর মতো); আলাদা টাইপ নেই।
        out.push(_u8(0xc0));
        return;
    }
    if (value === false) { out.push(_u8(0xc2)); return; }
    if (value === true) { out.push(_u8(0xc3)); return; }

    if (typeof value === 'number') {
        if (Number.isInteger(value) && Number.isSafeInteger(value)) {
            _encodeInt(value, out);
        } else {
            // ভগ্নাংশ, NaN, ±Infinity, বা safe-সীমার বাইরের integer → float64।
            const b = Buffer.alloc(9);
            b[0] = 0xcb;
            b.writeDoubleBE(value, 1);
            out.push(b);
        }
        return;
    }
    if (typeof value === 'bigint') {
        _encodeBigInt(value, out);
        return;
    }
    if (typeof value === 'string') {
        const bytes = Buffer.from(value, 'utf8');
        const n = bytes.length;
        if (n <= 31) { out.push(_u8(0xa0 | n), bytes); return; }
        if (n <= 0xff) { out.push(_header(0xd9, n, 1), bytes); return; }
        if (n <= 0xffff) { out.push(_header(0xda, n, 2), bytes); return; }
        out.push(_header(0xdb, n, 4), bytes);
        return;
    }
    if (Buffer.isBuffer(value)) {
        const n = value.length;
        if (n <= 0xff) { out.push(_header(0xc4, n, 1), value); return; }
        if (n <= 0xffff) { out.push(_header(0xc5, n, 2), value); return; }
        out.push(_header(0xc6, n, 4), value);
        return;
    }
    if (Array.isArray(value)) {
        const n = value.length;
        if (n <= 15) out.push(_u8(0x90 | n));
        else if (n <= 0xffff) out.push(_header(0xdc, n, 2));
        else out.push(_header(0xdd, n, 4));
        for (const el of value) _encodeValue(el, out, depth + 1, maxDepth);
        return;
    }
    if (value instanceof Map) {
        const n = value.size;
        if (n <= 15) out.push(_u8(0x80 | n));
        else if (n <= 0xffff) out.push(_header(0xde, n, 2));
        else out.push(_header(0xdf, n, 4));
        for (const [k, v] of value) {
            _encodeValue(k, out, depth + 1, maxDepth);
            _encodeValue(v, out, depth + 1, maxDepth);
        }
        return;
    }
    if (_isExtObject(value)) {
        _encodeExt(value.ext, value.data, out);
        return;
    }
    if (_isPlainObject(value)) {
        const keys = Object.keys(value);
        const n = keys.length;
        if (n <= 15) out.push(_u8(0x80 | n));
        else if (n <= 0xffff) out.push(_header(0xde, n, 2));
        else out.push(_header(0xdf, n, 4));
        for (const k of keys) {
            _encodeValue(k, out, depth + 1, maxDepth);
            _encodeValue(value[k], out, depth + 1, maxDepth);
        }
        return;
    }

    throw new TypeError(`cannot MessagePack-encode value of type ${typeof value} (${Object.prototype.toString.call(value)})`);
}

/**
 * encode(value, opts={maxDepth:16}) → Buffer
 */
function encode(value, opts = {}) {
    const maxDepth = Number.isInteger(opts.maxDepth) && opts.maxDepth >= 0 ? opts.maxDepth : 16;
    const out = [];
    _encodeValue(value, out, 0, maxDepth);
    return Buffer.concat(out);
}

module.exports = { decode, encode, isMap, isBin };
