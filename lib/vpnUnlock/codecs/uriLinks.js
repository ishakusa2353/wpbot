'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecs/uriLinks.js — শেয়ার-লিংক অ্যাডাপ্টার।
 *
 * links.js parseLink পথে: vmess/vless/trojan/ss/socks/wireguard
 * লিংক → হুবহু পাস-থ্রু (unlocked = আসল টেক্সট, outExt '.txt')।
 * পার্স না হলে, বা স্কিম এই কোডেকের না হলে →
 * ERR_SCHEMA_UNRECOGNIZED। darktunnel/nm-স্কিম এখানে নয়।
 */
const links = require('../links');
const { WORDS } = require('../words');

const URI_SCHEMES = ['vmess', 'vless', 'trojan', 'ss', 'socks', 'socks5', 'wireguard', 'wg'];
const URI_SCHEME_SET = new Set(URI_SCHEMES);

function decode(buf, opts = {}) {
    void opts;
    const text = buf ? buf.toString('utf8').trim() : '';
    const scheme = links.detectLinkScheme(text);
    if (!scheme || !URI_SCHEME_SET.has(scheme)) {
        return { ok: false, code: 'ERR_SCHEMA_UNRECOGNIZED', messageBn: WORDS.W_UNKNOWN };
    }
    let parsed;
    try {
        parsed = links.parseLink(text);
    } catch {
        return { ok: false, code: 'ERR_SCHEMA_UNRECOGNIZED', messageBn: WORDS.W_UNKNOWN };
    }
    if (!parsed || !parsed.protocol) {
        return { ok: false, code: 'ERR_SCHEMA_UNRECOGNIZED', messageBn: WORDS.W_UNKNOWN };
    }
    return {
        ok: true,
        format: 'link',
        unlocked: Buffer.from(text, 'utf8'),
        outExt: '.txt',
        profile: parsed.profile || null,
        canonical: parsed.canonical || text,
        reEncode: typeof parsed.reEncode === 'function' ? parsed.reEncode : () => text,
        notes: []
    };
}

module.exports = {
    id: 'uri',
    name: 'URI share links',
    exts: ['.txt'],
    schemes: URI_SCHEMES,
    decode
};
