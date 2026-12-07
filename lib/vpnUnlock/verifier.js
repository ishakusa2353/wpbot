'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v5.0 (§5) — ভেরিফায়ার v2।
 * lib/vpnUnlock/verifier.js — ৬-গেট ফেইল-ক্লোজড ভেরিফায়ার।
 *
 * গেট-ব্যর্থতায় return {ok:false, failedGate, code, message} —
 * throw নয়। throw শুধু প্রোগ্রামার-এররে।
 *
 * ── v5.0 গেট (v3-র সার্কুলার গেটের জায়গায়) ─────────────────────────
 * গেট ১ — এনভেলপ প্যারিটি (ERR_ENVELOPE_PARITY_FAILED): আউটপুট-B-র
 *   বাইরের আকৃতি (darktunnel:// প্রিফিক্স, base64url, JSON কী-সেট,
 *   type/name/vlessTunnelConfig, লেয়ার-সংখ্যা, IV-দৈর্ঘ্য, প্যাডিং)
 *   ইনপুট এনভেলপের সাথে মিলতে হবে — না মিললে অটো-অ্যাবর্ট।
 * গেট ২ — ইনার ডিক্রিপ্ট + স্ট্রিক্ট MessagePack: outputB ডিক্রিপ্ট
 *   হয়ে L1/L2 Map দিতে হবে, দুই স্তরেই নিখুঁত বাইট-খরচ
 *   (bytesConsumed === total — trailing garbage নয়)।
 * গেট ৩ — রুট স্কিমা: ডিকোডেড রুটে রেফারেন্সের বাধ্যতামূলক রুট-কী
 *   সঠিক টাইপে থাকতে হবে (L1: LockedAppConfig Map +
 *   EncryptedLockedConfig bin; L2: ইনপুটের কনফিগ-কী Map হিসেবে)।
 * গেট ৪ — লক রিমুভাল: afterLocks.length === 0 (lockAst-এর একক
 *   সংজ্ঞা — stripped ম্যাপে ও re-ডিকোডেড আউটপুটে, দুই জায়গাতেই)।
 * গেট ৫ — টানেল পেলোড SHA-256 ইনভ্যারিয়েন্স: ইনপুটের টানেল ডেটা
 *   বনাম re-ডিকোডেড আউটপুটের ক্যানোনিকাল হ্যাশ হুবহু মিলতে হবে।
 * গেট ৬ — সাইজ ও স্যানিটি অ্যালার্ম (ERR_ENVELOPE_PARITY_FAILED):
 *   আউটপুট সাইজ ইনপুট-এনভেলপ থেকে বের করা ব্যান্ডের ভেতরে থাকতে হবে।
 *
 * ── নন-সার্কুলারিটি নিয়ে সৎ স্বীকারোক্তি ───────────────────────────
 * ডামি unlocked .dark জোড়া এখনো আসেনি — তাই গেট ১/৩-এর "রেফারেন্স"
 * গোল্ডেন আনলকড ফাইল নয়, ইনপুট এনভেলপ নিজেই। এই দুই গেট
 * SELF-CONSISTENCY (ইনপুট-রেফারেন্সড), গোল্ডেন প্যারিটি নয় — কোডে
 * এটা স্পষ্ট লেখা আছে, আর ডামি জোড়া এলে এই দুই গেটই গোল্ডেন
 * রেফারেন্সে বাঁধতে হবে। গেট ২/৪/৫/৬ ইনপুট-বনাম-আউটপুট তুলনা —
 * নিজের এনকোডার দিয়ে নিজের আউটপুট যাচাই নয় (গেট ৫-এর হ্যাশ
 * ইনপুটের ডিকোডেড ডেটা থেকে, গেট ৬-এর ব্যান্ড ইনপুট সাইজ থেকে)।
 * v3-র মতো "Round-Trip Verify: PASS" ক্যাপশন-দাবি এখান থেকে আর
 * বেরোয় না — delivery.js সেই লাইন বাদ দিয়েছে।
 *
 * গেট ৫/৬ darktunnel-ছাড়া codecId-তে শুধু outputB non-empty যাচাই করে
 * (পাইপলাইন verifier শুধু darktunnel-এই ডাকে)।
 */
const nodeCrypto = require('crypto');
const errors = require('./errors');
const guard = require('./guard');
const lockAst = require('./lockAst');
const codecRegistry = require('./codecRegistry');
const envelopeMod = require('./envelope');
const msgpackMod = require('./msgpack');

const GATE_NAMES = Object.freeze({
    1: 'envelope-parity',
    2: 'inner-decrypt',
    3: 'root-schema',
    4: 'lock-removal',
    5: 'payload-hash',
    6: 'size-sanity'
});

const CONFIG_KEYS = ['InjectConfig', 'SshConfig', 'V2RayConfig'];
// ইনপুট এনভেলপের JSON কী-সেট (ফরেনসিক §1.2: type/name/
// vlessTunnelConfig/encryptedLockedConfig)।
const ENVELOPE_KEYS = Object.freeze(['type', 'name', 'vlessTunnelConfig', 'encryptedLockedConfig']);

function fail(gate, code, message) {
    return { ok: false, failedGate: gate, code, message };
}

function getDarkCodec() {
    try {
        const entry = codecRegistry.CODECS.find((c) => c.id === 'darktunnel');
        const codec = entry && entry.codec;
        if (codec && typeof codec.decryptDark === 'function') return codec;
        return null;
    } catch (e) {
        if (e && e.code === 'MODULE_NOT_FOUND') return null;
        throw e;
    }
}

/** L2 Map-কে normalizeForJSON দিয়ে JSON-আকৃতিতে নাও (না থাকলে Map-ই)। */
function normalizeL2(l2) {
    try {
        const codec = getDarkCodec();
        if (codec && typeof codec.normalizeForJSON === 'function') return codec.normalizeForJSON(l2);
    } catch {}
    return l2;
}

/**
 * ফ্ল্যাগ-সহ কাঁচা পেলোড-হ্যাশ (গেট ৬-এর acceptance-set-এর জন্য) —
 * Child A-র payloadHash-এর হুবহু রূপ: তিন কনফিগই থাকে, অনুপস্থিত
 * কনফিগ null।
 */
function rawPayloadHash(normalizedL2) {
    const raw = {};
    for (const name of CONFIG_KEYS) {
        const cfg = lockAst.getField(normalizedL2, name);
        raw[name] = cfg === undefined ? null : cfg;
    }
    const s = lockAst.canonicalStringify(raw) || 'null';
    return nodeCrypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

/** টাইপ-ট্রি: map{keys}/array/bin/str/num/bool/nil/ext — ভ্যালু নয়, আকৃতি। */
function typeTree(v) {
    if (v === null || v === undefined) return 'nil';
    if (Buffer.isBuffer(v)) return `bin:${v.length}`;
    if (v instanceof Uint8Array) return `bin:${v.length}`;
    if (typeof v === 'string') return 'str';
    if (typeof v === 'number') return 'num';
    if (typeof v === 'boolean') return 'bool';
    if (typeof v === 'bigint') return 'bigint';
    if (Array.isArray(v)) return `array[${v.map(typeTree).join(',')}]`;
    if (v instanceof Map) {
        const entries = [...v.entries()]
            .map(([k, val]) => ({ k: String(k), t: typeTree(val) }))
            .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
        return `map{${entries.map((e) => `${JSON.stringify(e.k)}:${e.t}`).join(',')}}`;
    }
    if (typeof v === 'object') {
        if (typeof v.ext === 'number' && Buffer.isBuffer(v.data)) return `ext:${v.ext}:bin:${v.data.length}`;
        const keys = Object.keys(v).sort();
        return `map{${keys.map((k) => `${JSON.stringify(k)}:${typeTree(v[k])}`).join(',')}}`;
    }
    return typeof v;
}

const B64URL_RE = /^[A-Za-z0-9_-]+$/;

/** base64url-ডিকোড (প্যাডিং-বর্জিত); ব্যর্থ হলে null। */
function b64urlDecodeStrict(s) {
    if (typeof s !== 'string' || !B64URL_RE.test(s)) return null;
    try {
        const padded = s.replace(/-/g, '+').replace(/_/g, '/')
            + '='.repeat((4 - (s.length % 4)) % 4);
        return Buffer.from(padded, 'base64');
    } catch { return null; }
}

function sortedKeys(obj) {
    return Object.keys(obj || {}).sort();
}

function sameKeySet(a, b) {
    const ka = sortedKeys(a);
    const kb = sortedKeys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

/** MessagePack-এনকোড করা Map-এর বাইট-দৈর্ঘ্য (সাইজ-ব্যান্ডের হিসাবের জন্য)। */
function mpLen(value) {
    try {
        const buf = msgpackMod.encode(value, {});
        return Buffer.isBuffer(buf) ? buf.length : 0;
    } catch { return -1; }
}

/**
 * sizeBandFor(inputLen, l1DeltaBytes) → { expected, min, max }।
 * CFB স্ট্রিম-সাইফার বলে সাইফার-দৈর্ঘ্য = প্লেইন-দৈর্ঘ্য; ভেতরের
 * সাইফার base64url হয় (×4/3), তারপর পুরো JSON আবার base64url হয়
 * (আরেক ×4/3) — তাই আউটপুট-ডেল্টা ≈ (16/9) × L1-প্লেইন-ডেল্টা।
 * ব্যান্ড: প্রত্যাশার ±25%, তবে [0.2×ইনপুট, ইনপুট]-এর ভেতরে ক্ল্যাম্প।
 * (ফরেনসিকের আসল নমুনায়: ইনপুট 6053, আউটপুট-B 2931 — এই হিসাবে
 * প্রত্যাশা ~2978, অর্থাৎ ~1.6% ভুল — ব্যান্ডের অনেক ভেতরে।)
 */
function sizeBandFor(inputLen, l1DeltaBytes) {
    const expected = Math.max(0, Math.round(inputLen - (16 / 9) * Math.max(0, l1DeltaBytes)));
    const min = Math.max(Math.floor(inputLen * 0.2), Math.floor(expected * 0.75));
    const max = Math.min(inputLen, Math.ceil(expected * 1.25));
    return { expected, min, max };
}

function verifyUnlock({ codecId, originalInput, detected, decoded, stripped, outputA, outputB, opts = {} } = {}) {
    const gates = { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false };

    // ── গেট ১: ইনপুট গার্ড + এনভেলপ প্যারিটি (ইনপুট-রেফারেন্সড) ────────
    // SELF-CONSISTENCY — গোল্ডেন প্যারিটি নয়: রেফারেন্স ইনপুট এনভেলপ
    // নিজেই (ডামি unlocked জোড়া আসেনি বলে গোল্ডেন রেফারেন্স নেই)।
    try {
        guard.checkInput(originalInput, (opts && opts.guard) || {});
    } catch (e) {
        return fail(1, (e && e.code) || 'ERR_INPUT_TOO_LARGE', (e && e.message) || 'input guard failed');
    }
    if (!detected || !detected.format || detected.format === 'unknown') {
        return fail(1, 'ERR_SCHEMA_UNRECOGNIZED', 'input format not recognized');
    }
    let inputEnv = null;
    let inputCipher = null;
    try {
        const parsed = envelopeMod.parseDarkTunnelEnvelope(originalInput);
        inputEnv = parsed.envelope;
        inputCipher = parsed.ciphertext;
    } catch {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'input is not a darktunnel envelope');
    }
    if (codecId && codecId !== 'darktunnel') {
        if (outputB === null || outputB === undefined
            || (Buffer.isBuffer(outputB) ? outputB.length === 0 : String(outputB).length === 0)) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputB empty');
        }
        gates[1] = true;
    } else {
        if (typeof outputB !== 'string' || !outputB.startsWith('darktunnel://')) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output is not a darktunnel:// envelope');
        }
        let outParsed;
        try {
            outParsed = envelopeMod.parseDarkTunnelEnvelope(outputB);
        } catch {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output envelope does not parse');
        }
        const outEnv = outParsed.envelope;
        // JSON কী-সেট হুবহু ইনপুটের মতো (type/name/vlessTunnelConfig/
        // encryptedLockedConfig — বাড়তি বা কমতি কী নয়)।
        if (!sameKeySet(outEnv, inputEnv)) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output envelope key-set differs from input');
        }
        if (outEnv.type !== inputEnv.type || outEnv.name !== inputEnv.name) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output envelope type/name differs from input');
        }
        const vIn = lockAst.canonicalStringify(inputEnv.vlessTunnelConfig);
        const vOut = lockAst.canonicalStringify(outEnv.vlessTunnelConfig);
        if (vIn !== vOut) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output vlessTunnelConfig differs from input');
        }
        // base64url ফ্রেমিং: প্যাডিং ('=') নেই, শুধু url-অ্যালফাবেট।
        const outPayload = outputB.slice('darktunnel://'.length).trim();
        if (!B64URL_RE.test(outPayload) || !B64URL_RE.test(String(outEnv.encryptedLockedConfig))) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output envelope is not clean base64url (padding or bad alphabet)');
        }
        // IV-দৈর্ঘ্য: স্ট্যাটিক IV 16 বাইট হতেই হবে (কোডেক কনস্ট্যান্ট)।
        const codec = getDarkCodec();
        const ivLen = codec && codec.IV ? codec.IV.length : null;
        if (ivLen !== 16) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'IV length is not 16 bytes');
        }
        // সাইফার ছোট বা সমান (লক মোছা হয়েছে) — বড় কখনো নয়।
        if (!Buffer.isBuffer(outParsed.ciphertext) || outParsed.ciphertext.length === 0
            || outParsed.ciphertext.length > inputCipher.length) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output ciphertext is empty or larger than input');
        }
        // আউটপুট-লিংক ইনপুট-লিংকের চেয়ে লম্বা নয়।
        if (outputB.length > Buffer.from(originalInput).length) {
            return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'output envelope is longer than input');
        }
        gates[1] = true;
    }

    // ── গেট ২: ডিকোড সফল + L1/L2 Map + স্ট্রিক্ট MessagePack ───────────
    if (!decoded || decoded.ok !== true || !(decoded.l1 instanceof Map) || !(decoded.l2 instanceof Map)) {
        return fail(2, 'ERR_DECRYPT_FAILED', 'decoded L1/L2 maps missing');
    }
    // --json প্রিভিউ (outputA) পার্স হতেই হবে + আবশ্যক কনফিগ-কী থাকতে
    // হবে — এটা ডিবাগ-প্রিভিউয়ের স্যানিটি চেক, ডেলিভারির প্রমাণ নয়।
    try {
        const textA = Buffer.isBuffer(outputA) ? outputA.toString('utf8') : String(outputA);
        const parsedA = JSON.parse(textA);
        if (!parsedA || typeof parsedA !== 'object' || !CONFIG_KEYS.some((k) => parsedA[k] !== undefined)) {
            return fail(2, 'ERR_ROUNDTRIP_FAILED', 'outputA preview lacks required config keys');
        }
    } catch {
        return fail(2, 'ERR_ROUNDTRIP_FAILED', 'outputA preview is not valid JSON');
    }
    let reDecoded = null;
    if (codecId && codecId !== 'darktunnel') {
        gates[2] = true;
    } else {
        const codec = getDarkCodec();
        if (!codec) {
            return fail(2, 'ERR_ROUNDTRIP_FAILED', 'darktunnel codec unavailable for round-trip check');
        }
        try {
            reDecoded = codec.decryptDark(outputB, opts);
        } catch (e) {
            if (e && e.code === 'MODULE_NOT_FOUND') {
                return fail(2, 'ERR_ROUNDTRIP_FAILED', 'darktunnel codec unavailable for round-trip check');
            }
            return fail(2, 'ERR_ROUNDTRIP_FAILED', 'outputB could not be decrypted');
        }
        if (!reDecoded || reDecoded.ok !== true || !(reDecoded.l1 instanceof Map) || !(reDecoded.l2 instanceof Map)) {
            return fail(2, 'ERR_ROUNDTRIP_FAILED', 'outputB decrypt failed');
        }
        // স্ট্রিক্ট MessagePack: দুই স্তরেই নিখুঁত বাইট-খরচ —
        // trailing garbage থাকলে ডিক্রিপ্ট "সফল" হলেও ফেল।
        for (const [label, bytes] of [['L1', reDecoded.l1Bytes], ['L2', reDecoded.l2Bytes]]) {
            if (!bytes || typeof bytes.consumed !== 'number' || typeof bytes.total !== 'number'
                || bytes.consumed !== bytes.total) {
                return fail(2, 'ERR_MSGPACK_MALFORMED', `${label} MessagePack has trailing garbage or unreported byte consumption`);
            }
        }
        gates[2] = true;
    }

    // ── গেট ৩: রুট স্কিমা (ইনপুট-রেফারেন্সড সেলফ-কনসিসটেন্সি) ──────────
    // গোল্ডেন স্কিমা নয় — ডামি unlocked জোড়া না আসা পর্যন্ত রেফারেন্স
    // ইনপুটের ডিকোডেড রুট-কী (বাধ্যতামূলক কী + সঠিক টাইপ)।
    const beforeLocks = Array.isArray(decoded.beforeLocks)
        ? decoded.beforeLocks
        : lockAst.inventoryLocks(decoded.l1, decoded.l2);
    if (!stripped || !(stripped.l1 instanceof Map) || !(stripped.l2 instanceof Map)) {
        return fail(3, 'ERR_DECRYPT_FAILED', 'stripped L1/L2 maps missing');
    }
    if (codecId && codecId !== 'darktunnel') {
        gates[3] = true;
    } else {
        const l1Out = reDecoded.l1;
        const l2Out = reDecoded.l2;
        const appOut = l1Out.get('LockedAppConfig');
        if (!(appOut instanceof Map)) {
            return fail(3, 'ERR_SCHEMA_UNRECOGNIZED', 're-decoded L1 lacks LockedAppConfig map');
        }
        if (!Buffer.isBuffer(l1Out.get('EncryptedLockedConfig'))) {
            return fail(3, 'ERR_SCHEMA_UNRECOGNIZED', 're-decoded L1 EncryptedLockedConfig is not bin');
        }
        // ইনপুট L2-তে থাকা প্রতিটি কনফিগ আউটপুটেও Map হিসেবে থাকতে হবে।
        for (const cfgName of CONFIG_KEYS) {
            if (decoded.l2.has(cfgName) && !(l2Out.get(cfgName) instanceof Map)) {
                return fail(3, 'ERR_SCHEMA_UNRECOGNIZED', `re-decoded L2 lacks ${cfgName} map`);
            }
        }
        gates[3] = true;
    }

    // ── গেট ৪: লক রিমুভাল — afterLocks === 0 (lockAst-এর একক সংজ্ঞা) ───
    if (beforeLocks.length === 0 && decoded.alreadyUnlocked !== true) {
        return fail(4, 'ERR_SCHEMA_UNRECOGNIZED', 'no locks found and input not marked already-unlocked');
    }
    const afterLocks = lockAst.inventoryLocks(stripped.l1, stripped.l2);
    if (afterLocks.length !== 0) {
        return fail(4, 'ERR_DECRYPT_FAILED', 'locks remain after strip');
    }
    if (codecId && codecId !== 'darktunnel') {
        gates[4] = true;
    } else {
        const reLocks = lockAst.inventoryLocks(reDecoded.l1, reDecoded.l2);
        if (reLocks.length !== 0) {
            return fail(4, 'ERR_DECRYPT_FAILED', 're-decoded output still contains locks');
        }
        gates[4] = true;
    }

    // ── গেট ৫: পেলোড-হ্যাশ অপরিবর্তিত (ইনপুট বনাম re-ডিকোডেড আউটপুট) ───
    // দুই পক্ষই L2 Map → normalizeForJSON (একই ফাংশন, একই আকৃতি)।
    let payloadBefore;
    let payloadAfter;
    let payloadRe;
    let strippedNormalized;
    try {
        payloadBefore = lockAst.payloadSha256(normalizeL2(decoded.l2));
        strippedNormalized = normalizeL2(stripped.l2);
        payloadAfter = lockAst.payloadSha256(strippedNormalized);
    } catch (e) {
        return fail(5, 'ERR_PAYLOAD_MUTATED', 'payload hash could not be derived');
    }
    if (payloadBefore !== payloadAfter) {
        return fail(5, 'ERR_PAYLOAD_MUTATED', 'payload changed during unlock');
    }
    if (codecId && codecId !== 'darktunnel') {
        gates[5] = true;
    } else {
        try {
            payloadRe = lockAst.payloadSha256(normalizeL2(reDecoded.l2));
        } catch {
            return fail(5, 'ERR_PAYLOAD_MUTATED', 're-decoded payload hash could not be derived');
        }
        if (payloadRe !== payloadBefore) {
            return fail(5, 'ERR_PAYLOAD_MUTATED', 're-decoded payload differs from input payload');
        }
        // টাইপ-ট্রি: re-ডিকোডেড ম্যাপের আকৃতি stripped ম্যাপের আকৃতির
        // সাথে মেলে (EncryptedLockedConfig bin বাদ — ওটা re-encode-এ
        // নতুন করে তৈরি হয়: লক সরালে L2 ছোট হয় → সাইফার ছোট হয় →
        // bin-length বদলায়; বাকি সব bin length-সহ মেলে)।
        const withoutCipherBin = (m) => {
            if (m instanceof Map) {
                const out = new Map(m);
                out.delete('EncryptedLockedConfig');
                return out;
            }
            if (m && typeof m === 'object' && !Array.isArray(m) && !Buffer.isBuffer(m)) {
                const out = { ...m };
                delete out.EncryptedLockedConfig;
                return out;
            }
            return m;
        };
        const treeRe = typeTree({ l1: withoutCipherBin(reDecoded.l1), l2: reDecoded.l2 });
        const treeStripped = typeTree({ l1: withoutCipherBin(stripped.l1), l2: stripped.l2 });
        if (treeRe !== treeStripped) {
            return fail(5, 'ERR_PAYLOAD_MUTATED', 're-decoded type tree differs from stripped maps');
        }
        if (typeof reDecoded.payloadHash === 'string' && reDecoded.payloadHash) {
            const accepted = new Set(
                [payloadAfter, decoded.payloadHash, rawPayloadHash(strippedNormalized)]
                    .filter((h) => typeof h === 'string' && h)
            );
            if (!accepted.has(reDecoded.payloadHash)) {
                return fail(5, 'ERR_PAYLOAD_MUTATED', 're-decoded payloadHash differs from stripped payload');
            }
        }
        if (reDecoded.normalized !== undefined && reDecoded.normalized !== null) {
            const sRe = lockAst.canonicalStringify(lockAst.canonicalPayload(normalizeL2(reDecoded.l2)));
            const sStripped = lockAst.canonicalStringify(lockAst.canonicalPayload(strippedNormalized));
            if (sRe !== sStripped) {
                return fail(5, 'ERR_PAYLOAD_MUTATED', 're-decoded payload differs from stripped payload');
            }
        }
        gates[5] = true;
    }

    // ── গেট ৬: সাইজ ও স্যানিটি অ্যালার্ম (ইনপুট-থেকে-বের-করা ব্যান্ড) ──────
    let sizeBand = null;
    if (codecId && codecId !== 'darktunnel') {
        gates[6] = true;
    } else {
        const inputLen = Buffer.isBuffer(originalInput) ? originalInput.length : Buffer.from(String(originalInput || '')).length;
        const outLen = String(outputB).length;
        // L1-প্লেইন-ডেল্টা = মোছা L1-ফিল্ড + L2-প্লেইন-ডেল্টা (L1-এর
        // EncryptedLockedConfig bin-এ L2 সাইফার থাকে — L2 ছোট হলে L1-ও
        // ছোট হয়)। হিসাব ব্যর্থ হলে সরল ব্যান্ডে ফিরে যাও (fail-open নয়:
        // সরল ব্যান্ড [0.2×ইনপুট, ইনপুট] এখনো অ্যালার্ম দেয়)।
        let band;
        const l1FieldsDelta = mpLen(decoded.l1) - mpLen(stripped.l1);
        const l2Delta = mpLen(decoded.l2) - mpLen(stripped.l2);
        if (l1FieldsDelta >= 0 && l2Delta >= 0) {
            band = sizeBandFor(inputLen, l1FieldsDelta + l2Delta);
        } else {
            band = { expected: inputLen, min: Math.floor(inputLen * 0.2), max: inputLen };
        }
        sizeBand = { inputLen, outLen, expected: band.expected, min: band.min, max: band.max };
        if (outLen < band.min || outLen > band.max) {
            return fail(6, 'ERR_ENVELOPE_PARITY_FAILED', `output size ${outLen} outside input-derived band [${band.min}, ${band.max}] (expected ~${band.expected})`);
        }
        gates[6] = true;
    }

    return {
        ok: true,
        gates: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
        payloadHashBefore: payloadBefore,
        payloadHashAfter: (typeof payloadRe === 'string' && payloadRe) ? payloadRe : payloadAfter,
        afterLocks: [],
        sizeBand
    };
}

/**
 * ── ভেরিফায়ার v3 (ফর্ম (c) — আসল আনলকড এক্সপোর্ট) ───────────────────────
 * v2-র মতো ৬ গেট, তবে ফর্ম (c)-র আকৃতিতে — v2-র গেট ১/৩-এর
 * "ব্লব থাকতেই হবে" দাবি এখানে উল্টো (ব্লব থাকলে ফেল)।
 * গেট ১ — এনভেলপ প্যারিটি (গোল্ডেন আকৃতি): outputC darktunnel:// +
 *   clean base64url; JSON কী-সেট হুবহু {type, name,
 *   vlessTunnelConfig, shadowsocksTunnelConfig}; type/name ইনপুটের
 *   মতো; `encryptedLockedConfig` কী নেই।
 * গেট ২ — ফ্ল্যাট কনফিগ বৈধ: v2rayConfig ফ্ল্যাট আকৃতি (প্রোটোকল
 *   অনুযায়ী ক্রেডেনশিয়াল ফিল্ড-সহ) + injectConfig {enabled, payload}
 *   + shadowsocks injectConfig {mode, payloadEnhanced}।
 * গেট ৩ — ক্রেডেনশিয়াল উপস্থিত + খালি নয় (প্রোটোকল অনুযায়ী:
 *   vless/vmess → uuid; trojan → password)।
 * গেট ৪ — লক রিমুভাল: stripped ম্যাপে afterLocks === 0 + আউটপুট
 *   এনভেলপে কোনো লক-সংকেত কী নেই (LockedAppConfig /
 *   EncryptedLockedConfig / encryptedLockedConfig — কোথাও নয়)।
 * গেট ৫ — টেমপ্লেট/পেলোড ইনভ্যারিয়েন্স: ইনপুটের ডিকোডেড L2 থেকে
 *   ফ্ল্যাট রূপ আবার বের করে (flatConfig.templateToFlat) আউটপুটের
 *   ফ্ল্যাট অংশের সাথে ক্যাননিকাল-তুলনা — এক বাইটের পার্থক্যও ফেল।
 * গেট ৬ — সাইজ স্যানিটি: 0 < outputC.length < inputLen (ফ্ল্যাট
 *   এক্সপোর্ট সবসময় লকড ইনপুটের চেয়ে ছোট)।
 * গোল্ডেন রেফারেন্সের আসল ভ্যালু এই ফাইলে নেই — গেট (d) আকৃতি-প্যারিটি
 * (কী-সেট + ফিল্ড-সেট), ভ্যালু-প্যারিটি নয়; ভ্যালু-স্তরের প্রমাণ
 * টেস্টের ডামি ফিক্সচার + Prime-র লাইভ ইমপোর্ট।
 */
const V3_GATE_NAMES = Object.freeze({
    1: 'envelope-parity-v3',
    2: 'flat-config-valid',
    3: 'credential-present',
    4: 'lock-removal-v3',
    5: 'template-invariance',
    6: 'size-sanity-v3'
});

function _hasForbiddenKey(value, depth = 0) {
    if (depth > 8) return false;
    if (Array.isArray(value)) return value.some((el) => _hasForbiddenKey(el, depth + 1));
    if (value && typeof value === 'object') {
        for (const k of Object.keys(value)) {
            if (k === 'LockedAppConfig' || k === 'EncryptedLockedConfig' || k === 'encryptedLockedConfig') return true;
            if (_hasForbiddenKey(value[k], depth + 1)) return true;
        }
    }
    return false;
}

function verifyUnlockV3({ originalInput, detected, decoded, stripped, outputC, opts = {} } = {}) {
    const gates = { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false };
    const flatConfig = require('./flatConfig');

    // ── গেট ১: এনভেলপ প্যারিটি (গোল্ডেন আকৃতি) ────────────────────────
    try {
        guard.checkInput(originalInput, (opts && opts.guard) || {});
    } catch (e) {
        return fail(1, (e && e.code) || 'ERR_INPUT_TOO_LARGE', (e && e.message) || 'input guard failed');
    }
    if (!detected || !detected.format || detected.format === 'unknown') {
        return fail(1, 'ERR_SCHEMA_UNRECOGNIZED', 'input format not recognized');
    }
    let inputEnv = null;
    try {
        inputEnv = envelopeMod.parseDarkTunnelEnvelope(originalInput).envelope;
    } catch {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'input is not a darktunnel envelope');
    }
    if (typeof outputC !== 'string' || !outputC.startsWith('darktunnel://')) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC is not a darktunnel:// envelope');
    }
    const outPayload = outputC.slice('darktunnel://'.length).trim();
    if (!B64URL_RE.test(outPayload)) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC is not clean base64url (padding or bad alphabet)');
    }
    let outEnv = null;
    try {
        const decoded_bytes = b64urlDecodeStrict(outPayload);
        if (!decoded_bytes) throw new Error('bad base64url');
        outEnv = JSON.parse(decoded_bytes.toString('utf8'));
    } catch {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC envelope does not parse');
    }
    if (!outEnv || typeof outEnv !== 'object' || Array.isArray(outEnv)) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC envelope is not a JSON object');
    }
    // গোল্ডেন কী-সেট হুবহু — বাড়তি বা কমতি কী নয়, ব্লব কী নয়।
    if (!sameKeySet(outEnv, Object.fromEntries(flatConfig.UNLOCKED_ENVELOPE_KEYS.map((k) => [k, 0])))) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC envelope key-set differs from golden unlocked shape');
    }
    if ('encryptedLockedConfig' in outEnv) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC still carries encryptedLockedConfig');
    }
    if (outEnv.type !== inputEnv.type || outEnv.name !== inputEnv.name) {
        return fail(1, 'ERR_ENVELOPE_PARITY_FAILED', 'outputC envelope type/name differs from input');
    }
    gates[1] = true;

    // ── গেট ২: ফ্ল্যাট কনফিগ বৈধ ───────────────────────────────────────
    const protocol = String(outEnv.type || '').toLowerCase();
    const vtc = outEnv.vlessTunnelConfig;
    if (!vtc || typeof vtc !== 'object') {
        return fail(2, 'ERR_SCHEMA_UNRECOGNIZED', 'outputC vlessTunnelConfig missing');
    }
    if (!flatConfig.isFlatV2RayConfig(vtc.v2rayConfig, protocol)) {
        return fail(2, 'ERR_SCHEMA_UNRECOGNIZED', 'outputC v2rayConfig is not a valid flat config');
    }
    if (!vtc.injectConfig || typeof vtc.injectConfig !== 'object'
        || typeof vtc.injectConfig.enabled !== 'boolean'
        || typeof vtc.injectConfig.payload !== 'string') {
        return fail(2, 'ERR_SCHEMA_UNRECOGNIZED', 'outputC injectConfig shape invalid');
    }
    const sst = outEnv.shadowsocksTunnelConfig;
    if (!sst || typeof sst !== 'object' || !sst.injectConfig || typeof sst.injectConfig !== 'object'
        || typeof sst.injectConfig.mode !== 'string' || !sst.injectConfig.mode
        || typeof sst.injectConfig.payloadEnhanced !== 'boolean') {
        return fail(2, 'ERR_SCHEMA_UNRECOGNIZED', 'outputC shadowsocksTunnelConfig shape invalid');
    }
    gates[2] = true;

    // ── গেট ৩: ক্রেডেনশিয়াল উপস্থিত + খালি নয় ─────────────────────────
    const credField = flatConfig.credentialFieldFor(protocol);
    if (!credField) {
        return fail(3, 'ERR_UNSUPPORTED_PROTOCOL', `no credential field for protocol ${protocol}`);
    }
    const credValue = vtc.v2rayConfig[credField];
    if (typeof credValue !== 'string' || !credValue) {
        return fail(3, 'ERR_SCHEMA_UNRECOGNIZED', `outputC v2rayConfig ${credField} is empty`);
    }
    gates[3] = true;

    // ── গেট ৪: লক রিমুভাল ──────────────────────────────────────────────
    if (!decoded || decoded.ok !== true || !(decoded.l1 instanceof Map) || !(decoded.l2 instanceof Map)) {
        return fail(4, 'ERR_DECRYPT_FAILED', 'decoded L1/L2 maps missing');
    }
    if (!stripped || !(stripped.l1 instanceof Map) || !(stripped.l2 instanceof Map)) {
        return fail(4, 'ERR_DECRYPT_FAILED', 'stripped L1/L2 maps missing');
    }
    const afterLocks = lockAst.inventoryLocks(stripped.l1, stripped.l2);
    if (afterLocks.length !== 0) {
        return fail(4, 'ERR_DECRYPT_FAILED', 'locks remain after strip');
    }
    if (_hasForbiddenKey(outEnv)) {
        return fail(4, 'ERR_DECRYPT_FAILED', 'outputC still contains lock-container keys');
    }
    gates[4] = true;

    // ── গেট ৫: টেমপ্লেট/পেলোড ইনভ্যারিয়েন্স ───────────────────────────
    let payloadBefore;
    let expectedFlat;
    try {
        payloadBefore = lockAst.payloadSha256(normalizeL2(decoded.l2));
        expectedFlat = flatConfig.templateToFlat(decoded.l2);
    } catch (e) {
        return fail(5, 'ERR_PAYLOAD_MUTATED', 'expected flat config could not be derived from input');
    }
    const sExpectedVtc = lockAst.canonicalStringify(expectedFlat.vlessTunnelConfig);
    const sOutVtc = lockAst.canonicalStringify(vtc);
    if (sExpectedVtc !== sOutVtc) {
        return fail(5, 'ERR_PAYLOAD_MUTATED', 'outputC vlessTunnelConfig differs from template-derived flat config');
    }
    const sExpectedSs = lockAst.canonicalStringify(expectedFlat.shadowsocksTunnelConfig);
    const sOutSs = lockAst.canonicalStringify(sst);
    if (sExpectedSs !== sOutSs) {
        return fail(5, 'ERR_PAYLOAD_MUTATED', 'outputC shadowsocksTunnelConfig differs from template-derived flat config');
    }
    gates[5] = true;

    // ── গেট ৬: সাইজ স্যানিটি ───────────────────────────────────────────
    const inputLen = Buffer.isBuffer(originalInput) ? originalInput.length : Buffer.from(String(originalInput || '')).length;
    const outLen = String(outputC).length;
    if (outLen <= 0 || outLen >= inputLen) {
        return fail(6, 'ERR_ENVELOPE_PARITY_FAILED', `outputC size ${outLen} not inside (0, ${inputLen})`);
    }
    gates[6] = true;

    return {
        ok: true,
        gates: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
        payloadHashBefore: payloadBefore,
        payloadHashAfter: payloadBefore,
        flatProtocol: protocol,
        gateNames: V3_GATE_NAMES
    };
}

module.exports = { verifyUnlock, verifyUnlockV3, typeTree, GATE_NAMES, CONFIG_KEYS, sizeBandFor };
