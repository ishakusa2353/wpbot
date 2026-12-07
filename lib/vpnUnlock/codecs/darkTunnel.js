'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0, CORE CODEC (Child A).
 * lib/vpnUnlock/codecs/darkTunnel.js — Dark Tunnel 1.0.26 কোডেক।
 *
 * ── অ্যাট্রিবিউশন ───────────────────────────────────────────────────
 * স্পেক: Pantegnos (FrontierTM/Pantegnos, AGPL-3.0, কমিট c86a6b5,
 * internal/modules/impl/dark.go) থেকে নেওয়া। লজিক নিজের ভাষায়
 * Node.js-এ লেখা — Go কোড কপি নয়। চাবি/IV অ্যাপের পাবলিক
 * এমবেডেড কনস্ট্যান্ট — প্রাইভেট সিক্রেট নয় (অ্যাপের বাইনারিতে
 * প্রকাশ্যে এমবেড করা মান; এখানে থাকা মানে কোনো গোপন তথ্য ফাঁস
 * নয় — Dark Tunnel অ্যাপ নিজেই এগুলো দিয়ে এনক্রিপ্ট করে)।
 *
 * ── ফরম্যাট (§1 ফরেনসিক) ───────────────────────────────────────────
 * .dark শেয়ার-লিংক = `darktunnel://` + base64url(JSON এনভেলপ
 * {type, name, vlessTunnelConfig, encryptedLockedConfig})
 *   → বাইরে AES-256-CFB → MessagePack
 *     (L1: LockedAppConfig + EncryptedLockedConfig)
 *   → ভেতরে AES-192-CFB → MessagePack
 *     (L2: InjectConfig / SshConfig / V2RayConfig)
 *   → nested `Encrypted*` ফিল্ড raw AES-192-CFB ডিক্রিপ্ট → normalize।
 * চাবি/IV সম্পূর্ণ স্ট্যাটিক, একই IV দুই স্তরে; ডিক্রিপ্টের পর
 * সরাসরি MessagePack, কম্প্রেশন নেই।
 *
 * ── নিরাপত্তা-নিয়ম ─────────────────────────────────────────────────
 *  - আসল স্যাম্পল/ক্রেডেনশিয়াল কখনো এই মডিউলে লগ হয় না;
 *    inventory/strip-এর detail-এ শুধু উপস্থিতি + দৈর্ঘ্য, ভ্যালু নয়।
 *  - নিজের তৈরি ইন্টারমিডিয়েট বাফার finally-তে fill(0);
 *    কলারের ইনপুট বাফার কখনো মোছা হয় না।
 *  - normalizeForJSON Map-এর কী-অর্ডার plain object-এ যথাসম্ভব
 *    বজায় রাখে (ইটারেশন অর্ডারে বানানো হয়); তবে integer-like
 *    কী JS plain object-এ পুনঃসজ্জিত হয় — এটা JS-এর নিয়ম,
 *    কোডেকের দোষ নয়।
 */

const nodeCrypto = require('crypto');
const { decode: msgpackDecode, encode: msgpackEncode } = require('../msgpack');
const {
    aesCfbDecrypt,
    aesCfbEncrypt,
    b64urlDecodeSafe,
    b64urlEncode,
} = require('../crypto');

// ── কনস্ট্যান্ট (dark.go লাইন 17-25 থেকে যাচাই করা) ──────────────────────
// KEY_256 = ASCII "$B&E)H@McQfThWmZq4t7w!z%C*F-JaNd" (32B)
// KEY_192 = ASCII "F)J@NcRfUjXn2r4u7x!A%D*G" (24B)
// IV      = hex "232e39185523184a5723586242200e05" (16B)
const KEY_256 = Buffer.from('$B&E)H@McQfThWmZq4t7w!z%C*F-JaNd', 'utf8');
const KEY_192 = Buffer.from('F)J@NcRfUjXn2r4u7x!A%D*G', 'utf8');
const IV = Buffer.from('232e39185523184a5723586242200e05', 'hex');

// লোড-সময়ে দৈর্ঘ্য assert — ভুল হলে মডিউলই লোড হবে না।
if (KEY_256.length !== 32) throw new Error(`darkTunnel: KEY_256 length ${KEY_256.length}, want 32`);
if (KEY_192.length !== 24) throw new Error(`darkTunnel: KEY_192 length ${KEY_192.length}, want 24`);
if (IV.length !== 16) throw new Error(`darkTunnel: IV length ${IV.length}, want 16`);

const DT_CONSTANTS = Object.freeze({
    key256Len: 32,
    key192Len: 24,
    ivLen: 16,
    version: '1.0.26',
});

// ── ছোট হেল্পার ─────────────────────────────────────────────────────────

function _fail(code, message) {
    return { ok: false, code, message };
}

function _err(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
}

function _isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function _maxDepthOf(opts) {
    if (opts && Number.isInteger(opts.maxDepth) && opts.maxDepth >= 0) return opts.maxDepth;
    return 16;
}

/**
 * L1-এর ফিল্ড খোঁজা: প্রথমে L1 রুটে, না পেলে LockedAppConfig
 * নেস্টেড ম্যাপে। (স্পেকে ফিল্ডগুলো "L1-এ" বলা হয়েছে; বাস্তব
 * পেলোডে VersionName/Password/Message/ExpiredAtTimestamp/
 * HardwareIdList LockedAppConfig-এর ভেতরে থাকে — দুই জায়গাতেই
 * দেখা হয়, যাতে কোনো লেআউটেই মিস না হয়।)
 */
function _l1Field(l1, name) {
    if (!(l1 instanceof Map)) return undefined;
    if (l1.has(name)) return l1.get(name);
    const app = l1.get('LockedAppConfig');
    if (app instanceof Map && app.has(name)) return app.get(name);
    return undefined;
}

// ── canonical stringify (payloadHash-এর জন্য) ───────────────────────────
// কী সর্ট করা রিকার্সিভ JSON; Map → সর্টেড-কী অবজেক্ট,
// Buffer → `bin:<base64>`, BigInt → String(v)+'n'।

function _canonicalKey(key) {
    if (typeof key === 'string') return key;
    return canonicalStringify(key);
}

function canonicalStringify(value) {
    if (value === undefined) return 'null';
    if (value === null) return 'null';
    if (typeof value === 'number' || typeof value === 'boolean') {
        const s = JSON.stringify(value);
        return s === undefined ? 'null' : s;
    }
    if (typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'bigint') return JSON.stringify(`${String(value)}n`);
    if (Buffer.isBuffer(value)) return JSON.stringify(`bin:${value.toString('base64')}`);
    if (Array.isArray(value)) {
        return `[${value.map((el) => canonicalStringify(el)).join(',')}]`;
    }
    if (value instanceof Map) {
        const entries = [...value.entries()]
            .map(([k, v]) => [_canonicalKey(k), v])
            .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
    }
    if (_isPlainObject(value)) {
        const keys = Object.keys(value).sort();
        return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(String(value));
}

// ── normalizeForJSON (Pantegnos সেমান্টিক) ──────────────────────────────

// Go-র utf8PrintableRe: ^[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]*$
// (খালি নয়)। বাইট-স্তরে যাচাই Go-র আচরণের সমতুল্য — অবৈধ UTF-8
// বাইটও Go-তে printable ধরা হয় (RuneError ওই সেটে পড়ে না), আর
// এখানেও সেই বাইট printable গণ্য হয়, পরে utf8-এ U+FFFD হয়।
function _isPrintableBuffer(buf) {
    if (buf.length === 0) return false;
    for (let i = 0; i < buf.length; i++) {
        const b = buf[i];
        if ((b >= 0x00 && b <= 0x08) || b === 0x0b || b === 0x0c
            || (b >= 0x0e && b <= 0x1f) || b === 0x7f) return false;
    }
    return true;
}

const _BARE_VAR_RE = /(:\s*)(\$[A-Za-z0-9_]+)/g;

function _tryParseJSONString(value) {
    const trimmed = value.trim();
    const isObj = trimmed.startsWith('{') && trimmed.endsWith('}');
    const isArr = trimmed.startsWith('[') && trimmed.endsWith(']');
    if (!isObj && !isArr) return value;
    // bare `$VAR` ফিক্স: `:"$VAR"` — Go-র bareJsonKeyRe-এর হুবহু নিয়ম।
    const fixed = trimmed.replace(_BARE_VAR_RE, '$1"$2"');
    try {
        const parsed = JSON.parse(fixed);
        return normalizeForJSON(parsed);
    } catch {
        return value;
    }
}

/**
 * normalizeForJSON(value) — Pantegnos সেমান্টিক:
 * Map → plain object ("Password" কী বাদ), Array → array,
 * Buffer printable → string (+ tryParseJSONString),
 * Buffer non-printable → int array, string → tryParseJSONString,
 * বাকি as-is। plain object-কে Go-র map[string]any-এর সমতুল্য ধরে
 * একইভাবে normalize করা হয় — তা না হলে JSON-পার্স করা envelope
 * (plain object) normalize করা যেত না।
 */
function normalizeForJSON(value) {
    if (value instanceof Map) {
        const out = {};
        for (const [k, v] of value) {
            const key = typeof k === 'string' ? k : String(k);
            if (key === 'Password') continue;
            out[key] = normalizeForJSON(v);
        }
        return out;
    }
    if (_isPlainObject(value)) {
        const out = {};
        for (const k of Object.keys(value)) {
            if (k === 'Password') continue;
            out[k] = normalizeForJSON(value[k]);
        }
        return out;
    }
    if (Array.isArray(value)) {
        return value.map((el) => normalizeForJSON(el));
    }
    if (Buffer.isBuffer(value)) {
        if (_isPrintableBuffer(value)) {
            return _tryParseJSONString(value.toString('utf8'));
        }
        const ints = new Array(value.length);
        for (let i = 0; i < value.length; i++) ints[i] = value[i];
        return ints;
    }
    if (typeof value === 'string') {
        return _tryParseJSONString(value);
    }
    return value;
}

// ── cleanEncrypted (Pantegnos সেমান্টিক) ────────────────────────────────

/**
 * cleanEncrypted(value, key=KEY_192, iv=IV) → নতুন Map/Array/অন্যান্য।
 * ম্যাপ/অ্যারে রিকার্স; `Encrypted` প্রিফিক্সের কী + খালি-নয় Buffer →
 * AES-192-CFB raw ডিক্রিপ্ট (ডিক্রিপ্ট ব্যর্থ হলে আসল Buffer-ই থাকে)।
 * ডিক্রিপ্ট করা বাইট আর msgpack-ডিকোড করা হয় না (Go-র মতো raw-ই
 * থাকে — normalize ধাপে printable হলে স্ট্রিং হয়)। ইনপুট মিউটেট নয়।
 */
function cleanEncrypted(value, key = KEY_192, iv = IV) {
    if (value instanceof Map) {
        const out = new Map();
        for (const [k, v] of value) {
            if (typeof k === 'string' && k.startsWith('Encrypted')
                && Buffer.isBuffer(v) && v.length > 0) {
                try {
                    out.set(k, aesCfbDecrypt(v, key, iv));
                } catch {
                    out.set(k, v);
                }
            } else {
                out.set(k, cleanEncrypted(v, key, iv));
            }
        }
        return out;
    }
    if (Array.isArray(value)) {
        return value.map((el) => cleanEncrypted(el, key, iv));
    }
    if (_isPlainObject(value)) {
        const out = {};
        for (const k of Object.keys(value)) {
            const v = value[k];
            if (k.startsWith('Encrypted') && Buffer.isBuffer(v) && v.length > 0) {
                try {
                    out[k] = aesCfbDecrypt(v, key, iv);
                } catch {
                    out[k] = v;
                }
            } else {
                out[k] = cleanEncrypted(v, key, iv);
            }
        }
        return out;
    }
    return value;
}

// ── inventoryLocks / stripLocks ─────────────────────────────────────────
// UNLOCK v5.0 — একটাই সংজ্ঞা: lockAst (../lockAst.js)।
// এই ফাইলের আগের নিজস্ব কপি সরানো হয়েছে — দুই সংজ্ঞা মতবিরোধ করত:
// কোডেকের কপি সবসময় 'encryption' kind রাখত (ফাইল এনক্রিপ্টেড বলেই),
// lockAst শুধু লক-ফিল্ডের উপস্থিতি + লক-ফ্ল্যাগ true গোনে —
// afterLocks===0-র অর্থ তাই শুধু lockAst-সংজ্ঞাতেই ("কোনো লক-ফিল্ড/
// ফ্ল্যাগ নেই", "ফাইল আর এনক্রিপ্টেড নয়" নয় — ফর্ম (b) এখনো
// AES-256+AES-192 এনক্রিপ্টেড)। decryptDark-এর beforeLocks-ও lockAst দিয়ে।

const lockAst = require('../lockAst');

/**
 * inventoryLocks(l1, l2) → beforeLocks অ্যারে — lockAst-এর একক সংজ্ঞা।
 * detail-এ কোনো ভ্যালু নয় — শুধু উপস্থিতি + দৈর্ঘ্য।
 */
function inventoryLocks(l1, l2) {
    return lockAst.inventoryLocks(l1, l2);
}

/**
 * stripLocks(l1, l2) → {l1, l2, removed} — lockAst-এর একক সংজ্ঞা।
 * (সার্জিক্যাল AST ট্রান্সফর্মার — lockAst.stripLocks-এর ডক দেখো।)
 */
function stripLocks(l1, l2) {
    return lockAst.stripLocks(l1, l2);
}

// ── decryptDark ─────────────────────────────────────────────────────────

/**
 * decryptDark(input, opts={maxDepth:16}) →
 *   {ok:true, envelope, l1: Map, l2: Map, normalized, version, expiry,
 *    beforeLocks, payloadHash}
 * | {ok:false, code, message}
 *
 * l1 = ডিকোড করা L1 Map (EncryptedLockedConfig = আসল bin);
 * l2 = cleanEncrypted-করা L2 Map; normalized = পুরো envelope-এর
 * normalizeForJSON রূপ (Go-র DecryptDark-এর JSON আউটপুটের সমতুল্য)।
 * version = L1 VersionName bin → UTF-8 স্ট্রিং বা null;
 * expiry = L1 ExpiredAtTimestamp number → {timeMs} বা null
 *   (0 → null — "মেয়াদ নেই", কখনো {timeMs: 0} নয়; UNLOCK v5.0 Bug A);
 * l1Bytes/l2Bytes = {consumed, total} — ভেরিফায়ার v2 গেট ২-র
 *   স্ট্রিক্ট MessagePack যাচাই (নিখুঁত বাইট-খরচ)।
 * payloadHash = sha256(canonical stringify of {InjectConfig,
 * SshConfig, V2RayConfig} — normalized L2-র এই তিন ম্যাপ)।
 */
function decryptDark(input, opts = {}) {
    const maxDepth = _maxDepthOf(opts);
    let outerJsonBytes = null;
    let cipherBuf = null;
    let plainL1 = null;
    let plainL2 = null;
    try {
        let text;
        if (typeof input === 'string') {
            text = input;
        } else if (Buffer.isBuffer(input)) {
            text = input.toString('utf8');
        } else {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'decryptDark expects a string or Buffer');
        }
        text = text.split('\n', 1)[0].trim(); // v6.0 Unit 9 — অ্যাপের readLine() প্যারিটি: শুধু প্রথম লাইন।
        if (text.startsWith('darktunnel://')) {
            text = text.slice('darktunnel://'.length).trim();
        }
        if (!text) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'empty Dark Tunnel payload');
        }

        try {
            outerJsonBytes = b64urlDecodeSafe(text);
        } catch (e) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', `outer base64url decode failed: ${e.message}`);
        }

        let envelope;
        try {
            envelope = JSON.parse(outerJsonBytes.toString('utf8'));
        } catch {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'outer payload is not valid JSON');
        }
        if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'outer payload is not a JSON object');
        }

        const encStr = envelope.encryptedLockedConfig;
        if (typeof encStr !== 'string' || encStr.length === 0) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'missing or invalid encryptedLockedConfig key');
        }
        try {
            cipherBuf = b64urlDecodeSafe(encStr.trim());
        } catch (e) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', `encryptedLockedConfig base64url decode failed: ${e.message}`);
        }

        try {
            plainL1 = aesCfbDecrypt(cipherBuf, KEY_256, IV);
        } catch (e) {
            return _fail('ERR_DECRYPT_FAILED', `L1 AES-256-CFB decrypt failed: ${e.message}`);
        }

        let l1;
        let l1Bytes = null;
        try {
            const l1Dec = msgpackDecode(plainL1, { maxDepth });
            l1 = l1Dec.value;
            // ভেরিফায়ার v2 গেট ২ (স্ট্রিক্ট MessagePack): নিখুঁত বাইট-খরচ —
            // bytesConsumed !== total মানে trailing garbage।
            l1Bytes = { consumed: l1Dec.bytesConsumed, total: plainL1.length };
        } catch (e) {
            return _fail(e.code || 'ERR_MSGPACK_MALFORMED', `L1 MessagePack decode failed: ${e.message}`);
        }
        if (!(l1 instanceof Map)) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'L1 is not a MessagePack map');
        }
        if (!l1.has('LockedAppConfig') || !l1.has('EncryptedLockedConfig')) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'L1 missing LockedAppConfig or EncryptedLockedConfig');
        }
        const encInner = l1.get('EncryptedLockedConfig');
        if (!Buffer.isBuffer(encInner)) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'L1 EncryptedLockedConfig is not bin');
        }

        try {
            plainL2 = aesCfbDecrypt(encInner, KEY_192, IV);
        } catch (e) {
            return _fail('ERR_DECRYPT_FAILED', `L2 AES-192-CFB decrypt failed: ${e.message}`);
        }

        let l2raw;
        let l2Bytes = null;
        try {
            const l2Dec = msgpackDecode(plainL2, { maxDepth });
            l2raw = l2Dec.value;
            // গেট ২: L2-তেও নিখুঁত বাইট-খরচ।
            l2Bytes = { consumed: l2Dec.bytesConsumed, total: plainL2.length };
        } catch (e) {
            return _fail(e.code || 'ERR_MSGPACK_MALFORMED', `L2 MessagePack decode failed: ${e.message}`);
        }
        if (!(l2raw instanceof Map)) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'L2 is not a MessagePack map');
        }
        if (!['InjectConfig', 'SshConfig', 'V2RayConfig'].some((k) => l2raw.has(k))) {
            return _fail('ERR_SCHEMA_UNRECOGNIZED', 'L2 has none of InjectConfig/SshConfig/V2RayConfig');
        }

        const l2 = cleanEncrypted(l2raw, KEY_192, IV);

        // normalize-এর জন্য L1-এর EncryptedLockedConfig-কে cleaned L2
        // দিয়ে বদলানো শ্যালো কপি (Go-তে unpackedOuter-এ বসানো হয়)।
        const l1ForNorm = new Map(l1);
        l1ForNorm.set('EncryptedLockedConfig', l2);
        const normalized = normalizeForJSON({ ...envelope, encryptedLockedConfig: l1ForNorm });

        // version / expiry — L1 রুট বা LockedAppConfig-এর ভেতর থেকে।
        let version = null;
        const versionRaw = _l1Field(l1, 'VersionName');
        if (Buffer.isBuffer(versionRaw)) version = versionRaw.toString('utf8');
        else if (typeof versionRaw === 'string') version = versionRaw;

        let expiry = null;
        const expiryRaw = _l1Field(l1, 'ExpiredAtTimestamp');
        // UNLOCK v5.0 (Bug A): ExpiredAtTimestamp === 0 মানে "মেয়াদ নেই" —
        // কখনো {timeMs: 0} ফেরত নয় (0 → new Date(0) → 1970-01-01 +
        // ভুয়া expired-ওয়ার্নিং)। 0 → expiry null (অনুপস্থিত)।
        if (typeof expiryRaw === 'number' && Number.isFinite(expiryRaw) && expiryRaw > 0) {
            expiry = { timeMs: expiryRaw };
        } else if (typeof expiryRaw === 'bigint'
            && expiryRaw > 0n
            && expiryRaw >= BigInt(Number.MIN_SAFE_INTEGER)
            && expiryRaw <= BigInt(Number.MAX_SAFE_INTEGER)) {
            expiry = { timeMs: Number(expiryRaw) };
        }

        const beforeLocks = inventoryLocks(l1, l2);

        // payloadHash: normalized L2-র তিন ম্যাপের canonical stringify।
        const normL2 = normalized
            && typeof normalized === 'object'
            && normalized.encryptedLockedConfig
            && typeof normalized.encryptedLockedConfig === 'object'
            ? normalized.encryptedLockedConfig.EncryptedLockedConfig : null;
        const payloadObj = {
            InjectConfig: normL2 && typeof normL2 === 'object' ? (normL2.InjectConfig ?? null) : null,
            SshConfig: normL2 && typeof normL2 === 'object' ? (normL2.SshConfig ?? null) : null,
            V2RayConfig: normL2 && typeof normL2 === 'object' ? (normL2.V2RayConfig ?? null) : null,
        };
        const payloadHash = nodeCrypto.createHash('sha256')
            .update(canonicalStringify(payloadObj), 'utf8')
            .digest('hex');

        return { ok: true, envelope, l1, l2, normalized, version, expiry, beforeLocks, payloadHash, l1Bytes, l2Bytes };
    } finally {
        // নিজের তৈরি ইন্টারমিডিয়েট বাফার মোছা; কলারের ইনপুট নয়।
        if (outerJsonBytes) outerJsonBytes.fill(0);
        if (cipherBuf) cipherBuf.fill(0);
        if (plainL1) plainL1.fill(0);
        if (plainL2) plainL2.fill(0);
    }
}

// ── encryptDark (b পথ) ───────────────────────────────────────────────────

/**
 * encryptDark(l1Map, l2Map, opts) → {ciphertextB64}
 * L2 Map → msgpack এনকোড → AES-192-CFB এনক্রিপ্ট → bin;
 * L1 Map-এর `EncryptedLockedConfig` = সেই bin (L1 ক্লোন করে) →
 * msgpack এনকোড → AES-256-CFB এনক্রিপ্ট → b64url।
 * ফেরত শুধু সাইফারটেক্সট — envelope বানানো reEncoder-এর কাজ।
 * ইনপুট ম্যাপ মিউটেট হয় না।
 */
function encryptDark(l1Map, l2Map, opts = {}) {
    if (!(l1Map instanceof Map)) {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', 'encryptDark expects l1 as a Map');
    }
    if (!(l2Map instanceof Map)) {
        throw _err('ERR_SCHEMA_UNRECOGNIZED', 'encryptDark expects l2 as a Map');
    }
    const maxDepth = _maxDepthOf(opts);
    let l2Plain = null;
    let l2Cipher = null;
    let l1Plain = null;
    let l1Cipher = null;
    try {
        l2Plain = msgpackEncode(l2Map, { maxDepth });
        l2Cipher = aesCfbEncrypt(l2Plain, KEY_192, IV);
        const l1Clone = new Map(l1Map);
        l1Clone.set('EncryptedLockedConfig', l2Cipher);
        l1Plain = msgpackEncode(l1Clone, { maxDepth });
        l1Cipher = aesCfbEncrypt(l1Plain, KEY_256, IV);
        return { ciphertextB64: b64urlEncode(l1Cipher) };
    } finally {
        if (l2Plain) l2Plain.fill(0);
        if (l2Cipher) l2Cipher.fill(0);
        if (l1Plain) l1Plain.fill(0);
        if (l1Cipher) l1Cipher.fill(0);
    }
}

// ── decodeDarkTunnelForJson / isDarkTunnelEnvelopeText ────────────────────

/**
 * decodeDarkTunnelForJson(input) → decryptDark(input).normalized (ok হলে)
 * বা {ok:false, code, message} — --json প্রিভিউয়ের জন্য।
 */
function decodeDarkTunnelForJson(input) {
    const res = decryptDark(input);
    if (!res.ok) return { ok: false, code: res.code, message: res.message };
    return res.normalized;
}

/**
 * isDarkTunnelEnvelopeText(text) → boolean
 * trim করে `darktunnel://` দিয়ে শুরু, বা b64url-JSON পার্স করে
 * `encryptedLockedConfig` কী আছে।
 */
function isDarkTunnelEnvelopeText(text) {
    if (Buffer.isBuffer(text)) text = text.toString('utf8');
    if (typeof text !== 'string') return false;
    // v6.0 Unit 9 — অ্যাপের readLine() প্যারিটি: শুধু প্রথম লাইন।
    const t = text.split('\n', 1)[0].trim();
    if (!t) return false;
    if (t.startsWith('darktunnel://')) return true;
    try {
        const bytes = b64urlDecodeSafe(t);
        const obj = JSON.parse(bytes.toString('utf8'));
        return !!obj && typeof obj === 'object' && !Array.isArray(obj)
            && typeof obj.encryptedLockedConfig === 'string';
    } catch {
        return false;
    }
}

module.exports = {
    KEY_256,
    KEY_192,
    IV,
    DT_CONSTANTS,
    decryptDark,
    cleanEncrypted,
    normalizeForJSON,
    inventoryLocks,
    stripLocks,
    encryptDark,
    decodeDarkTunnelForJson,
    isDarkTunnelEnvelopeText,
    canonicalStringify,
};
