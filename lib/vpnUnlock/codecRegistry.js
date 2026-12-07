'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecRegistry.js — ভার্সনড কোডেক রাউটার।
 *
 * ⚠️ নাম-সতর্কতা: `registry.js` আগেই E4 হ্যাশ-রেজিস্ট্রির (শুধু
 * sha256 + protocol + expiry রেকর্ড) দখলে — সেটা ছুঁবে না।
 * এই ফাইল শুধু কোডেক-রাউটার: কোন ইনপুট কোন ডিকোডারে যাবে।
 *
 * codec ফিল্ড lazy-getter — Child A-র codecs/darkTunnel.js এখনো
 * না থাকলে মডিউল লোড হয়; অ্যাক্সেস করলে require() চলে।
 * decodeWithCodec: codec.decode থাকলে সেটা, নইলে darktunnel-এর
 * decryptDark (তার native রেজাল্ট-আকৃতিতেই ফেরত)।
 */
const errors = require('./errors');

const CODECS = Object.freeze([
    {
        id: 'darktunnel', name: 'Dark Tunnel', versions: ['1.0.26'],
        exts: ['.dark', '.darl', '.dt'], schemes: ['darktunnel'],
        get codec() { return require('./codecs/darkTunnel'); }
    },
    {
        id: 'npvt', name: 'NPV Tunnel (.npvt)', versions: ['1'],
        exts: ['.npvt', '.npv', '.npv4', '.inpv'], schemes: [],
        aliases: ['npv'],
        get codec() { return require('./codecs/npvt'); }
    },
    {
        id: 'npvs', name: 'NPV Tunnel (.npvs)', versions: ['1'],
        exts: ['.npvs'], schemes: [],
        get codec() { return require('./codecs/npvs'); }
    },
    {
        id: 'httpcustom', name: 'HTTP Custom', versions: ['1'],
        exts: ['.hc', '.hjson'], schemes: [],
        get codec() { return require('./codecs/httpCustom'); }
    },
    {
        id: 'netmod', name: 'NetMod', versions: ['1'],
        exts: ['.nm'], schemes: ['nm-vmess', 'nm-vless', 'ssh'],
        get codec() { return require('./codecs/netmod'); }
    },
    {
        id: 'uri', name: 'URI share links', versions: ['1'],
        exts: ['.txt'], schemes: ['vmess', 'vless', 'trojan', 'ss', 'socks', 'socks5', 'wireguard', 'wg'],
        get codec() { return require('./codecs/uriLinks'); }
    }
]);

const SUPPORTED_VERSIONS = Object.freeze({
    darktunnel: ['1.0.26'],
    npvt: ['1'],
    npvs: ['1'],
    httpcustom: ['1'],
    netmod: ['1'],
    uri: ['1']
});

/**
 * routeFor({protocol, ext, scheme, version}) → codec এন্ট্রি বা null।
 * অগ্রাধিকার: protocol (id/alias) → ext → scheme। version দেওয়া
 * থাকলে এন্ট্রির versions-এ না থাকলে null (fail-closed)।
 */
function routeFor({ protocol, ext, scheme, version } = {}) {
    const normExt = ext ? String(ext).toLowerCase() : '';
    const normScheme = scheme ? String(scheme).toLowerCase() : '';
    let entry = null;
    if (protocol) {
        entry = CODECS.find((c) => c.id === protocol || (c.aliases || []).includes(protocol));
    }
    if (!entry && normExt) {
        entry = CODECS.find((c) => (c.exts || []).includes(normExt));
    }
    if (!entry && normScheme) {
        entry = CODECS.find((c) => (c.schemes || []).includes(normScheme));
    }
    if (!entry) return null;
    if (version !== undefined && version !== null && entry.versions && !entry.versions.includes(String(version))) {
        return null;
    }
    return entry;
}

/**
 * decodeWithCodec(codecId, buf, opts) → codec.decode-এ ডিসপ্যাচ।
 * অচেনা id → ERR_KEY_SPEC_UNKNOWN (throw)। darktunnel-এর decode
 * এন্ট্রি decryptDark — তার native {ok,...} আকৃতিতেই ফেরত যায়।
 */
function decodeWithCodec(codecId, buf, opts = {}) {
    const entry = CODECS.find((c) => c.id === codecId);
    if (!entry) throw errors.keySpecUnknown(codecId);
    let codec;
    try {
        codec = entry.codec;
    } catch (e) {
        if (e && e.code === 'MODULE_NOT_FOUND') throw errors.unsupportedDecryptor(codecId);
        throw e;
    }
    if (codec && typeof codec.decode === 'function') return codec.decode(buf, opts);
    if (codec && typeof codec.decryptDark === 'function') return codec.decryptDark(buf, opts);
    throw errors.unsupportedDecryptor(codecId);
}

module.exports = { CODECS, SUPPORTED_VERSIONS, routeFor, decodeWithCodec };
