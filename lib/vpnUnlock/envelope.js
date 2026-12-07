'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/envelope.js — Dark Tunnel এনভেলপ পার্স/বিল্ড।
 *
 * এনভেলপ: `darktunnel://` + base64url(JSON
 *   {type, name, vlessTunnelConfig, encryptedLockedConfig})।
 * যেকোনো ব্যর্থতা → ERR_SCHEMA_UNRECOGNIZED (কখনো ভুয়া পার্স নয়)।
 *
 * v6.0 Unit 9 (APK golden parity): অ্যাপ ফাইল-ইমপোর্টে `readLine()`-এ
 * শুধু FIRST LINE পড়ে (AbstractC5283.m11336-এর কলার) — তাই পার্সারও
 * প্রথম লাইনটাই নেয়; পরের লাইনের আবর্জনা উপেক্ষিত হয়। Bare
 * base64url-JSON-ও এক লাইনেরই হয়, তাই নিয়মটা সব পথে একই।
 *
 * নোট: ./crypto (Child A) এখনো না থাকলে মডিউল লোড হয়, কিন্তু
 * ফাংশন কল fail-closed হয় (ERR_UNSUPPORTED_DECRYPTOR)।
 */
const errors = require('./errors');

let cryptoMod = null;
try { cryptoMod = require('./crypto'); } catch { cryptoMod = null; }

function getCrypto() {
    if (!cryptoMod || typeof cryptoMod.b64urlDecodeSafe !== 'function' || typeof cryptoMod.b64urlEncode !== 'function') {
        throw errors.unsupportedDecryptor('darktunnel');
    }
    return cryptoMod;
}

/**
 * parseDarkTunnelEnvelope(input) → { envelope, ciphertext: Buffer }
 * input: Buffer | string — `darktunnel://` প্রিফিক্স থাকতেও পারে, নাও পারে।
 */
function parseDarkTunnelEnvelope(input) {
    const crypto = getCrypto();
    try {
        const raw = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
        // v6.0 Unit 9 — অ্যাপের readLine() প্যারিটি: শুধু প্রথম লাইন।
        const trimmed = raw.split('\n', 1)[0].trim();
        const payload = trimmed.startsWith('darktunnel://')
            ? trimmed.slice('darktunnel://'.length).trim()
            : trimmed;
        if (!payload) throw errors.schemaUnrecognized();
        const jsonBuf = crypto.b64urlDecodeSafe(payload);
        if (!jsonBuf || !Buffer.isBuffer(jsonBuf) || jsonBuf.length === 0) throw errors.schemaUnrecognized();
        let env;
        try { env = JSON.parse(jsonBuf.toString('utf8')); } catch { throw errors.schemaUnrecognized(); }
        if (!env || typeof env !== 'object' || Array.isArray(env)) throw errors.schemaUnrecognized();
        const enc = env.encryptedLockedConfig;
        if (typeof enc !== 'string' || !enc) throw errors.schemaUnrecognized();
        const ciphertext = crypto.b64urlDecodeSafe(enc);
        if (!ciphertext || !Buffer.isBuffer(ciphertext) || ciphertext.length === 0) throw errors.schemaUnrecognized();
        return { envelope: env, ciphertext };
    } catch (e) {
        if (e && e.code === 'ERR_SCHEMA_UNRECOGNIZED') throw e;
        if (e && e.code === 'ERR_UNSUPPORTED_DECRYPTOR') throw e;
        throw errors.schemaUnrecognized();
    }
}

/**
 * buildDarkTunnelEnvelope({type, name, vlessTunnelConfig, ciphertextB64})
 * → `darktunnel://...` স্ট্রিং। undefined ফিল্ড JSON থেকে বাদ যায়।
 */
function buildDarkTunnelEnvelope({ type, name, vlessTunnelConfig, ciphertextB64 } = {}) {
    if (typeof ciphertextB64 !== 'string' || !ciphertextB64) throw errors.schemaUnrecognized();
    const crypto = getCrypto();
    const env = { type, name, vlessTunnelConfig, encryptedLockedConfig: ciphertextB64 };
    const json = Buffer.from(JSON.stringify(env), 'utf8');
    try {
        return 'darktunnel://' + crypto.b64urlEncode(json);
    } finally {
        json.fill(0);
    }
}

/**
 * buildUnlockedDarkTunnelEnvelope({type, name, vlessTunnelConfig, shadowsocksTunnelConfig})
 * → `darktunnel://...` স্ট্রিং — ফর্ম (c) আসল আনলকড এক্সপোর্ট।
 * ciphertextB64 লাগে না — `encryptedLockedConfig` কী থাকেই না
 * (গোল্ডেন রেফারেন্সের আকৃতি: type/name/vlessTunnelConfig/
 * shadowsocksTunnelConfig)। কী-অর্ডার গোল্ডেনের মতোই রাখা হয়।
 */
function buildUnlockedDarkTunnelEnvelope({ type, name, vlessTunnelConfig, shadowsocksTunnelConfig } = {}) {
    if (typeof type !== 'string' || !type) throw errors.schemaUnrecognized();
    if (typeof name !== 'string') throw errors.schemaUnrecognized();
    if (!vlessTunnelConfig || typeof vlessTunnelConfig !== 'object') throw errors.schemaUnrecognized();
    if (!shadowsocksTunnelConfig || typeof shadowsocksTunnelConfig !== 'object') throw errors.schemaUnrecognized();
    const crypto = getCrypto();
    const env = { type, name, vlessTunnelConfig, shadowsocksTunnelConfig };
    const json = Buffer.from(JSON.stringify(env), 'utf8');
    try {
        return 'darktunnel://' + crypto.b64urlEncode(json);
    } finally {
        json.fill(0);
    }
}

/** extractVersion(l1Map) → VersionName bin → string, বা null। */
function extractVersion(l1Map) {
    if (!l1Map) return null;
    let v;
    if (l1Map instanceof Map) {
        for (const [k, val] of l1Map) {
            if (String(k).toLowerCase() === 'versionname') { v = val; break; }
        }
    } else if (typeof l1Map === 'object') {
        const key = Object.keys(l1Map).find((k) => k.toLowerCase() === 'versionname');
        if (key !== undefined) v = l1Map[key];
    }
    if (Buffer.isBuffer(v)) return v.toString('utf8');
    if (typeof v === 'string') return v;
    return null;
}

module.exports = { parseDarkTunnelEnvelope, buildDarkTunnelEnvelope, buildUnlockedDarkTunnelEnvelope, extractVersion };
