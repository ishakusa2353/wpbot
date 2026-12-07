'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/unlockPipeline.js — অর্কেস্ট্রেটর।
 *
 * ধাপ: guard.checkInput → detector.detectFormat → codecRegistry.routeFor
 * → codec.decode (darktunnel হলে decryptDark + stripLocks + দুই ফর্ম
 *   re-encode + verifier.verifyUnlock v2)।
 * কোনো ধাপে UnlockError উঠলে {ok:false, code} ম্যাপ হয়।
 * ERR_PASSWORD_REQUIRED কখনো ফিরতে পারে না — errors.js-এর গার্ড +
 * নিচের sanitizeCode() নেট (প্লাগইন-কোড ম্যাপিং সহ)।
 *
 * UNLOCK v5.0 — আউটপুট-ফর্ম: DEFAULT = ফর্ম (b) re-encrypted envelope
 * (outputB) — index.js-ই সেটা পাঠায়। ফর্ম (a) JSON (outputA) শুধু
 * --json ডিবাগ-প্রিভিউ, কখনো .dark নামে পাঠানো হয় না। ভেরিফায়ার v2
 * (verifier.js) ৬ গেট — গেট ১/৩ ইনপুট-রেফারেন্সড সেলফ-কনসিসটেন্সি
 * (গোল্ডেন প্যারিটি নয় — ডামি unlocked জোড়া আসেনি)।
 */
const errors = require('./errors');
const guard = require('./guard');
const detector = require('./detector');
const codecRegistry = require('./codecRegistry');
const lockAst = require('./lockAst');
const reEncoder = require('./reEncoder');
const verifier = require('./verifier');
const locked = require('./locked');
const links = require('./links');

const FORMAT_TO_CODEC = Object.freeze({
    'darktunnel-link': 'darktunnel',
    'darktunnel-file': 'darktunnel',
    'npvt': 'npvt',
    'npvs': 'npvs',
    'hc': 'httpcustom',
    'nm': 'netmod',
    'uri-link': 'uri'
});

// প্লাগইন-আকৃতির কোড → v3 UnlockError কোড। LOCKED_NO_KEY /
// PASSWORD_REQUIRED কখনো ফেরত যায় না — সৎ কোডে ম্যাপ হয়।
const PLUGIN_CODE_MAP = Object.freeze({
    LOCKED_NO_KEY: 'ERR_UNSUPPORTED_DECRYPTOR',
    PASSWORD_REQUIRED: 'ERR_UNSUPPORTED_DECRYPTOR',
    CORRUPT: 'ERR_SCHEMA_UNRECOGNIZED',
    NOT_A_CONFIG: 'ERR_SCHEMA_UNRECOGNIZED',
    UNSUPPORTED_VERSION: 'ERR_UNSUPPORTED_DECRYPTOR',
    DARKTUNNEL_ENCRYPTED: 'ERR_UNSUPPORTED_DECRYPTOR'
});

const VERSION_RE = /^\d+(\.\d+)*$/;

/** শেষ নেট: ERR_PASSWORD_REQUIRED / PASSWORD_REQUIRED কখনো বেরোবে না। */
function sanitizeCode(code) {
    const c = String(code || 'ERR_DECRYPT_FAILED');
    if (c === 'ERR_PASSWORD_REQUIRED' || c === 'PASSWORD_REQUIRED') return 'ERR_UNSUPPORTED_DECRYPTOR';
    return c;
}

function mapPluginCode(code) {
    const c = String(code || '');
    if (c.startsWith('ERR_')) return sanitizeCode(c);
    if (PLUGIN_CODE_MAP[c]) return PLUGIN_CODE_MAP[c];
    if (c.startsWith('VERIFY_')) return 'ERR_ROUNDTRIP_FAILED';
    return 'ERR_UNSUPPORTED_DECRYPTOR';
}

/** Map → JSON-আকৃতির plain-object (normalizeForJSON না থাকলে ফলব্যাক)। */
function mapToPlain(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Buffer.isBuffer(v)) return 'bin:' + v.toString('base64');
    if (v instanceof Uint8Array) return 'bin:' + Buffer.from(v).toString('base64');
    if (Array.isArray(v)) return v.map(mapToPlain);
    if (v instanceof Map) {
        const out = {};
        for (const [k, val] of v) out[String(k)] = mapToPlain(val);
        return out;
    }
    if (typeof v.ext === 'number' && Buffer.isBuffer(v.data)) {
        return { ext: v.ext, data: 'bin:' + v.data.toString('base64') };
    }
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = mapToPlain(val);
    return out;
}

function runDarkTunnel(buf, meta, opts, detected, entry) {
    // ফর্ম (c) ইনপুট? আগেই আনলক করা ফাইল — ডিক্রিপ্ট করার কিছু নেই,
    // সৎ উত্তর (ERR_ALREADY_UNLOCKED) — ফেল-কার্ড নয়।
    const flatConfig = require('./flatConfig');
    if (flatConfig.parseUnlockedEnvelope(buf)) {
        return { ok: false, code: 'ERR_ALREADY_UNLOCKED', message: 'input is already an unlocked export' };
    }
    const codec = entry.codec;
    if (!codec || typeof codec.decryptDark !== 'function') {
        return { ok: false, code: 'ERR_UNSUPPORTED_DECRYPTOR', message: 'darktunnel codec unavailable' };
    }
    const decoded = codec.decryptDark(buf, { ...opts, meta });
    if (!decoded || decoded.ok !== true) {
        return {
            ok: false,
            code: sanitizeCode(mapPluginCode(decoded && decoded.code)),
            message: (decoded && decoded.message) || 'darktunnel decrypt failed'
        };
    }
    // ভার্সন-গেট: চেনা ভার্সন (1.0.26) ছাড়া অন্য কিছু এলে রুট নেই।
    if (typeof decoded.version === 'string' && decoded.version) {
        const supported = codecRegistry.SUPPORTED_VERSIONS.darkTunnel || codecRegistry.SUPPORTED_VERSIONS.darktunnel;
        if (supported && !supported.includes(decoded.version)) {
            return { ok: false, code: 'ERR_KEY_SPEC_UNKNOWN', message: `unsupported darktunnel version ${decoded.version}` };
        }
    }
    const beforeLocks = Array.isArray(decoded.beforeLocks)
        ? decoded.beforeLocks
        : lockAst.inventoryLocks(decoded.l1, decoded.l2);
    const decodedForVerify = beforeLocks.length === 0
        ? { ...decoded, alreadyUnlocked: true }
        : decoded;
    const stripped = lockAst.stripLocks(decoded.l1, decoded.l2);
    const normalizedStripped = (typeof codec.normalizeForJSON === 'function')
        ? codec.normalizeForJSON(stripped.l2)
        : mapToPlain(stripped.l2);
    const outputA = reEncoder.reEncodeJson(normalizedStripped);
    const envelopeMeta = (decoded.envelope && typeof decoded.envelope === 'object') ? decoded.envelope : {};
    const outputB = reEncoder.reEncodeEnvelope({
        l1Stripped: stripped.l1,
        l2Stripped: stripped.l2,
        envelopeMeta
    });
    // ফর্ম (c) — ডিফল্ট আউটপুট (আসল আনলকড এক্সপোর্ট)। অসমর্থিত
    // টেমপ্লেট-প্রোটোকল → সৎ ব্যর্থতা (ভুল ফর্ম পাঠানো হয় না)।
    let outputC = null;
    try {
        outputC = reEncoder.reEncodeUnlockedExport({ decoded, envelopeMeta });
    } catch (e) {
        if (e && e.code === 'ERR_UNSUPPORTED_PROTOCOL') {
            return { ok: false, code: 'ERR_UNSUPPORTED_PROTOCOL', message: e.message || 'template protocol has no verified unlocked export' };
        }
        return { ok: false, code: 'ERR_DECRYPT_FAILED', message: `unlocked export failed: ${e && e.message ? e.message : 'unknown'}` };
    }
    const verify = verifier.verifyUnlock({
        codecId: 'darktunnel',
        originalInput: buf,
        detected,
        decoded: decodedForVerify,
        stripped,
        outputA,
        outputB,
        opts
    });
    if (!verify.ok) {
        return { ok: false, code: sanitizeCode(verify.code), failedGate: verify.failedGate, message: verify.message };
    }
    // ভেরিফায়ার v3 — ফর্ম (c)-র ৬ গেট (রিগ্রেশন হিসেবে v2-ও চলেছে)।
    const verify3 = verifier.verifyUnlockV3({
        originalInput: buf,
        detected,
        decoded: decodedForVerify,
        stripped,
        outputC,
        opts
    });
    if (!verify3.ok) {
        return { ok: false, code: sanitizeCode(verify3.code), failedGate: verify3.failedGate, message: verify3.message };
    }
    // ডিফল্ট ফর্ম (c); ফর্ম (b) শুধু --form b ডিবাগ-ফ্ল্যাগে।
    const form = opts && opts.formB ? 'b' : 'c';
    return {
        ok: true,
        codecId: 'darktunnel',
        protocol: 'darktunnel',
        format: 'darktunnel-unlocked',
        outputA,
        outputB,
        outputC,
        form,
        normalized: normalizedStripped,
        beforeLocks,
        removedLocks: stripped.removed,
        payloadHash: verify.payloadHashAfter,
        verifyGates: verify.gates,
        verifyGatesV3: verify3.gates,
        expiry: decoded.expiry != null ? decoded.expiry : null,
        version: decoded.version != null ? decoded.version : null
    };
}

function runPipelineInner(buf, meta, opts) {
    guard.checkInput(buf, (opts && opts.guard) || {});
    const detected = detector.detectFormat(buf, meta);
    if (!detected || detected.format === 'unknown') {
        return { ok: false, code: 'ERR_SCHEMA_UNRECOGNIZED', message: 'input format not recognized' };
    }
    const codecId = FORMAT_TO_CODEC[detected.format];
    if (!codecId) {
        return { ok: false, code: 'ERR_SCHEMA_UNRECOGNIZED', message: `no codec for format ${detected.format}` };
    }
    const ext = locked.extOf(meta.fileName || '');
    let scheme = null;
    try {
        const t = buf.toString('utf8').trim();
        scheme = links.detectLinkScheme(t);
    } catch {}
    // version ফিল্টার শুধু আসল সংখ্যা-ভার্সনে (প্লাগইনের reason-টেক্সট নয়)।
    const version = (typeof detected.version === 'string' && VERSION_RE.test(detected.version))
        ? detected.version
        : undefined;
    const entry = codecRegistry.routeFor({ protocol: codecId, ext, scheme, version });
    if (!entry) {
        return { ok: false, code: 'ERR_KEY_SPEC_UNKNOWN', message: `no codec route for protocol ${codecId}` };
    }

    if (codecId === 'darktunnel') {
        return runDarkTunnel(buf, meta, opts, detected, entry);
    }

    // অন্য codecId → decodeWithCodec-এ ডিসপ্যাচ, একই আকৃতিতে মোড়ানো।
    const res = codecRegistry.decodeWithCodec(codecId, buf, { ...opts, meta });
    if (!res || res.ok !== true) {
        return {
            ok: false,
            code: mapPluginCode(res && res.code),
            message: (res && (res.messageBn || res.message)) || 'decode failed'
        };
    }
    return {
        ok: true,
        codecId,
        protocol: codecId,
        format: res.format || codecId,
        outputA: res.unlocked || null,
        outputB: null,
        normalized: res.normalized || res.profile || null,
        beforeLocks: [],
        removedLocks: [],
        payloadHash: res.payloadHash || null,
        verifyGates: null,
        expiry: res.expiry || null,
        version: res.version || null
    };
}

/**
 * runUnlockPipeline(buf, meta, opts) → সফল আকৃতি | {ok:false, code, failedGate?, message}
 * UnlockError → {ok:false, code}; অচেনা এরর → ERR_DECRYPT_FAILED।
 */
function runUnlockPipeline(buf, meta = {}, opts = {}) {
    try {
        return runPipelineInner(buf, meta, opts);
    } catch (e) {
        if (e && typeof e.code === 'string' && e.code.startsWith('ERR_')) {
            const out = { ok: false, code: sanitizeCode(e.code), message: e.message || 'unlock failed' };
            if (e.failedGate != null) out.failedGate = e.failedGate;
            return out;
        }
        if (e && typeof e.code === 'string' && PLUGIN_CODE_MAP[e.code]) {
            return { ok: false, code: PLUGIN_CODE_MAP[e.code], message: e.message || 'unlock failed' };
        }
        if (errors.isUnlockError(e)) {
            return { ok: false, code: sanitizeCode(e.code), message: e.message || 'unlock failed' };
        }
        return { ok: false, code: 'ERR_DECRYPT_FAILED', message: `unexpected pipeline error: ${e && e.message ? e.message : 'unknown'}` };
    }
}

module.exports = { runUnlockPipeline, FORMAT_TO_CODEC, PLUGIN_CODE_MAP, sanitizeCode, mapPluginCode };
