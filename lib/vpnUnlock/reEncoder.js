'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/reEncoder.js — আনলকড আউটপুটের দুই ফর্ম।
 *
 * (a) reEncodeJson(normalized) → Buffer (JSON, 2-space indent, utf8)।
 * (b) reEncodeEnvelope({l1Stripped, l2Stripped, envelopeMeta}) →
 *     `darktunnel://...` স্ট্রিং: encryptDark → ciphertextB64 →
 *     buildDarkTunnelEnvelope।
 * নিজের তৈরি ইন্টারমিডিয়েট বাফার finally-তে fill(0) করা হয়
 * (reEncodeJson-এ আউটপুট বাফারটিই ফেরত যায়, তাই সেখানে মোছার
 * মতো আলাদা ইন্টারমিডিয়েট নেই — শুধু JSON স্ট্রিং)।
 *
 * ⚠️ nested Encrypted* পুনঃ-এনক্রিপশন: decryptDark L2-র `Encrypted*`
 * ফিল্ড cleanEncrypted দিয়ে ডিক্রিপ্ট করে (plaintext Buffer থাকে)।
 * encryptDark সেগুলো আবার এনক্রিপ্ট করে না — তাই reEncodeEnvelope
 * encryptDark ডাকার আগে L2 ক্লোনের `Encrypted*` Buffer-ফিল্ড
 * AES-192-CFB-তে আবার এনক্রিপ্ট করে (cleanEncrypted-এর রিকার্সনের
 * হুবহু উল্টো)। CFB স্ট্রিম-সাইফার বলে E(D(v)) = v — আসল বাইট
 * হুবহু ফিরে আসে, তা আসল ভ্যালু সাইফারটেক্সট হোক বা প্লেইনটেক্সট।
 * এটা না করলে outputB-কে আবার ডিকোড করলে nested ফিল্ড ডাবল-
 * ডিক্রিপ্ট হয়ে গেট ৬ ফেল করত, আর অ্যাপও ভুল ভ্যালু দেখত।
 * অনুমান: encryptDark নিজে nested পুনঃ-এনক্রিপ্ট করে না — ও কোনোদিন
 * করলে এই ধাপ তুলে ফেলতে হবে (নইলে ডাবল-এনক্রিপ্ট হবে)।
 *
 * নোট: ./codecs/darkTunnel + ./crypto (Child A) lazy-require —
 * ফাইল না থাকলে মডিউল লোড হয়, কিন্তু reEncodeEnvelope fail-closed হয়।
 */
const envelope = require('./envelope');

function _isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * reEncryptNested(value, key, iv, encryptFn) — cleanEncrypted-এর উল্টো।
 * `Encrypted` প্রিফিক্সের কী + খালি-নয় Buffer → AES এনক্রিপ্ট;
 * বাকি Map/Array/plain-object রিকার্স। ইনপুট মিউটেট নয় — নতুন
 * স্ট্রাকচার ফেরত যায় (অপরিবর্তিত Buffer রেফারেন্স শেয়ার হয়)।
 */
function reEncryptNested(value, key, iv, encryptFn) {
    if (value instanceof Map) {
        const out = new Map();
        for (const [k, v] of value) {
            if (typeof k === 'string' && k.startsWith('Encrypted')
                && Buffer.isBuffer(v) && v.length > 0) {
                out.set(k, encryptFn(v, key, iv));
            } else {
                out.set(k, reEncryptNested(v, key, iv, encryptFn));
            }
        }
        return out;
    }
    if (Array.isArray(value)) {
        return value.map((el) => reEncryptNested(el, key, iv, encryptFn));
    }
    if (_isPlainObject(value)) {
        const out = {};
        for (const k of Object.keys(value)) {
            const v = value[k];
            if (k.startsWith('Encrypted') && Buffer.isBuffer(v) && v.length > 0) {
                out[k] = encryptFn(v, key, iv);
            } else {
                out[k] = reEncryptNested(v, key, iv, encryptFn);
            }
        }
        return out;
    }
    return value;
}

function reEncodeJson(normalized) {
    const text = JSON.stringify(normalized, null, 2);
    return Buffer.from(text, 'utf8');
}

function reEncodeEnvelope({ l1Stripped, l2Stripped, envelopeMeta } = {}) {
    let scratch = null;
    try {
        const darkTunnel = require('./codecs/darkTunnel');
        if (!darkTunnel || typeof darkTunnel.encryptDark !== 'function') {
            throw new Error('darktunnel codec unavailable (encryptDark missing)');
        }
        const cryptoMod = require('./crypto');
        // L2-র nested Encrypted* ফিল্ড আবার এনক্রিপ্ট করো (উপরের নোট দেখো)।
        const l2Ready = reEncryptNested(
            l2Stripped, darkTunnel.KEY_192, darkTunnel.IV, cryptoMod.aesCfbEncrypt
        );
        const res = darkTunnel.encryptDark(l1Stripped, l2Ready);
        if (!res || typeof res.ciphertextB64 !== 'string' || !res.ciphertextB64) {
            throw new Error('encryptDark did not return ciphertextB64');
        }
        const meta = envelopeMeta && typeof envelopeMeta === 'object' ? envelopeMeta : {};
        const link = envelope.buildDarkTunnelEnvelope({
            type: meta.type,
            name: meta.name,
            vlessTunnelConfig: meta.vlessTunnelConfig,
            ciphertextB64: res.ciphertextB64
        });
        scratch = Buffer.from(link, 'utf8');
        return link;
    } finally {
        if (scratch) scratch.fill(0);
    }
}

/**
 * reEncodeUnlockedExport({ decoded, envelopeMeta }) → ফর্ম (c) স্ট্রিং।
 * ফর্ম (c) — আসল আনলকড এক্সপোর্ট (অডিট §7 + §11 সংশোধন):
 * L2 টেমপ্লেট → ফ্ল্যাট v2rayConfig (flatConfig.templateToFlat) +
 * ডিক্রিপ্টেড InjectConfig → `darktunnel://` + base64url(JSON
 * {type, name, vlessTunnelConfig, shadowsocksTunnelConfig}) —
 * `encryptedLockedConfig` কী নেই, `LockedAppConfig` ম্যাপ নেই।
 * decoded: decryptDark-এর CLEANED L2-সহ ফলাফল (stripped নয় —
 * ফ্ল্যাট রূপান্তরে আসল টেমপ্লেট/পেলোড লাগে; strip-এর পরেও একই
 * বাইট থাকে, তবে এখানে decoded-ই ক্যাননিকাল ইনপুট)।
 * অসমর্থিত প্রোটোকল → ERR_UNSUPPORTED_PROTOCOL (সৎ ব্যর্থতা)।
 */
function reEncodeUnlockedExport({ decoded, envelopeMeta } = {}) {
    const flatConfig = require('./flatConfig');
    if (!decoded || decoded.ok !== true || !(decoded.l2 instanceof Map)) {
        throw new Error('reEncodeUnlockedExport needs decoded L2 map');
    }
    const meta = envelopeMeta && typeof envelopeMeta === 'object' ? envelopeMeta : {};
    const flat = flatConfig.templateToFlat(decoded.l2);
    const link = envelope.buildUnlockedDarkTunnelEnvelope({
        type: meta.type || flat.protocol.toUpperCase(),
        name: typeof meta.name === 'string' ? meta.name : '',
        vlessTunnelConfig: flat.vlessTunnelConfig,
        shadowsocksTunnelConfig: flat.shadowsocksTunnelConfig
    });
    return link;
}

module.exports = { reEncodeJson, reEncodeEnvelope, reEncodeUnlockedExport, reEncryptNested };
