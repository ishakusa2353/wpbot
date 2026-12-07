'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/links.js — শেয়ার-লিংক পার্সার (vmess/vless/trojan/ss/socks/
 * wireguard/darktunnel/nm-লিংক)। শুধু dummy/synthetic ফিক্সচার দিয়ে প্রমাণিত।
 *
 * কোনো পার্সারই credential ভ্যালু লগ/প্রিন্ট করে না — profile অবজেক্ট শুধু
 * ফাইলে (owner DM-এ document) যায়, চ্যাট টেক্সটে নয়।
 */
const KNOWN_SS_METHODS = new Set([
    'aes-128-gcm', 'aes-256-gcm', 'chacha20-poly1305', 'chacha20-ietf-poly1305',
    'aes-128-ctr', 'aes-256-ctr', 'aes-128-cfb', 'aes-256-cfb', 'xchacha20-poly1305',
    '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305',
    'plain', 'none', 'rc4-md5'
]);

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function b64urlDecode(s) {
    const norm = String(s || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    return Buffer.from(padded, 'base64');
}

function b64urlEncode(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isValidPort(p) {
    const n = Number(p);
    return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function fail(code, detail) {
    const e = new Error(code);
    e.code = code;
    if (detail) e.detail = detail;
    return e;
}

/** vmess:// → { protocol, profile, canonical, reEncode } */
function parseVmess(link) {
    const raw = String(link || '').trim();
    if (!raw.startsWith('vmess://')) throw fail('NOT_VMESS');
    const payload = raw.slice('vmess://'.length).trim();
    if (!payload) throw fail('NOT_VMESS');
    let jsonText;
    try { jsonText = b64urlDecode(payload).toString('utf8'); }
    catch { throw fail('NOT_VMESS', 'bad-base64'); }
    let profile;
    try { profile = JSON.parse(jsonText); }
    catch { throw fail('NOT_VMESS', 'non-json'); }
    if (!profile || typeof profile !== 'object') throw fail('NOT_VMESS', 'shape');
    if (!profile.add || !isValidPort(profile.port) || !profile.id) {
        throw fail('NOT_VMESS', 'missing-fields');
    }
    const canonical = 'vmess://' + b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'));
    return {
        protocol: 'vmess', profile,
        canonical,
        reEncode: () => 'vmess://' + b64urlEncode(Buffer.from(JSON.stringify(profile), 'utf8'))
    };
}

function _parseUserinfoUrl(link, scheme) {
    // vless://uuid@host:port?query#name — WHATWG URL পার্সার (userinfo-সহ)।
    let u;
    try { u = new URL(String(link)); } catch { throw fail('BAD_URL'); }
    if (u.protocol !== scheme + ':') throw fail('BAD_URL');
    return u;
}

function parseVless(link) {
    const u = _parseUserinfoUrl(link, 'vless');
    const uuid = decodeURIComponent(u.username || '');
    if (!UUID_RE.test(uuid)) throw fail('BAD_UUID');
    if (!u.hostname || !isValidPort(u.port)) throw fail('BAD_HOST_PORT');
    const q = Object.fromEntries(u.searchParams.entries());
    const profile = {
        protocol: 'vless', uuid, host: u.hostname, port: Number(u.port),
        query: q, remarks: u.hash ? decodeURIComponent(u.hash.slice(1)) : '',
        encryption: q.encryption || 'none', security: q.security || '',
        allowInsecure: q.allowInsecure === '1' || q.insecure === '1'
    };
    return { protocol: 'vless', profile, canonical: String(link).trim(), reEncode: () => String(link).trim() };
}

function parseTrojan(link) {
    const u = _parseUserinfoUrl(link, 'trojan');
    const password = decodeURIComponent(u.username || '');
    if (!password) throw fail('BAD_PASSWORD');
    if (!u.hostname || !isValidPort(u.port)) throw fail('BAD_HOST_PORT');
    const q = Object.fromEntries(u.searchParams.entries());
    const profile = {
        protocol: 'trojan', password, host: u.hostname, port: Number(u.port),
        query: q, remarks: u.hash ? decodeURIComponent(u.hash.slice(1)) : '',
        security: q.security || '', sni: q.sni || ''
    };
    return { protocol: 'trojan', profile, canonical: String(link).trim(), reEncode: () => String(link).trim() };
}

function parseSs(link) {
    const raw = String(link || '').trim();
    if (!raw.startsWith('ss://')) throw fail('NOT_SS');
    const rest = raw.slice('ss://'.length);
    const hashIdx = rest.indexOf('#');
    const remarks = hashIdx >= 0 ? decodeURIComponent(rest.slice(hashIdx + 1)) : '';
    const body = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
    let method, password, host, port;
    // ফর্ম A: ss://base64(method:password@host:port)
    // ফর্ম B: ss://base64(method:password)@host:port
    // ফর্ম C: ss://method:password@host:port (plain)
    const atIdx = body.lastIndexOf('@');
    if (atIdx >= 0 && /^[A-Za-z0-9+/=_-]+$/.test(body.slice(0, atIdx)) && !body.slice(0, atIdx).includes(':')) {
        // ফর্ম B
        let decoded;
        try { decoded = b64urlDecode(body.slice(0, atIdx)).toString('utf8'); } catch { throw fail('BAD_SS'); }
        const cIdx = decoded.indexOf(':');
        if (cIdx < 0) throw fail('BAD_SS');
        method = decoded.slice(0, cIdx);
        password = decoded.slice(cIdx + 1);
        const hp = body.slice(atIdx + 1);
        const m = hp.match(/^(.+):(\d+)$/);
        if (!m) throw fail('BAD_SS');
        host = m[1]; port = Number(m[2]);
    } else if (body.includes('@')) {
        const m = body.match(/^([^:]+):([^@]*)@(.+):(\d+)$/);
        if (m) {
            method = m[1]; password = m[2]; host = m[3]; port = Number(m[4]);
        } else {
            // ফর্ম A: পুরোটা base64
            let decoded;
            try { decoded = b64urlDecode(body).toString('utf8'); } catch { throw fail('BAD_SS'); }
            const m2 = decoded.match(/^([^:]+):([^@]*)@(.+):(\d+)$/);
            if (!m2) throw fail('BAD_SS');
            method = m2[1]; password = m2[2]; host = m2[3]; port = Number(m2[4]);
        }
    } else {
        let decoded;
        try { decoded = b64urlDecode(body).toString('utf8'); } catch { throw fail('BAD_SS'); }
        const m2 = decoded.match(/^([^:]+):([^@]*)@(.+):(\d+)$/);
        if (!m2) throw fail('BAD_SS');
        method = m2[1]; password = m2[2]; host = m2[3]; port = Number(m2[4]);
    }
    if (!KNOWN_SS_METHODS.has(String(method).toLowerCase())) throw fail('BAD_SS_METHOD');
    if (!host || !isValidPort(port)) throw fail('BAD_SS');
    const profile = { protocol: 'ss', method, password, host, port, remarks };
    return { protocol: 'ss', profile, canonical: raw, reEncode: () => raw };
}

function parseSocks(link) {
    const raw = String(link || '').trim();
    const m = raw.match(/^socks5?:\/\/(?:([^:@\/]+)(?::([^@\/]*))?@)?([^:\/]+):(\d+)(?:[/?#].*)?$/i);
    if (!m) throw fail('BAD_SOCKS');
    const port = Number(m[4]);
    if (!m[3] || !isValidPort(port)) throw fail('BAD_SOCKS');
    const profile = {
        protocol: 'socks', host: m[3], port,
        user: m[1] ? decodeURIComponent(m[1]) : '',
        password: m[2] ? decodeURIComponent(m[2]) : ''
    };
    return { protocol: 'socks', profile, canonical: raw, reEncode: () => raw };
}

function parseWireguardLink(link) {
    const raw = String(link || '').trim();
    let u;
    try { u = new URL(raw); } catch { throw fail('BAD_WG'); }
    if (u.protocol !== 'wireguard:' && u.protocol !== 'wg:') throw fail('BAD_WG');
    const q = Object.fromEntries(u.searchParams.entries());
    let profile = null;
    // base64-JSON বডি (wg://<base64>) অথবা query-param ফর্ম।
    const body = (u.hostname + u.pathname).replace(/^\//, '');
    if (body && !q.privateKey) {
        try {
            const parsed = JSON.parse(b64urlDecode(body).toString('utf8'));
            if (parsed && typeof parsed === 'object') profile = parsed;
        } catch {}
    }
    if (!profile) {
        profile = {
            protocol: 'wireguard',
            privateKey: q.privateKey || q.private_key || '',
            address: q.address || '',
            endpoint: q.endpoint || q.peer || '',
            publicKey: q.publicKey || q.public_key || '',
            allowedIps: q.allowedIps || q.allowed_ips || ''
        };
    }
    if (!profile.privateKey) throw fail('BAD_WG_NO_KEY');
    return { protocol: 'wireguard', profile, canonical: raw, reEncode: () => raw };
}

/**
 * darktunnel:// — শুধু অনুমান-ভিত্তিক চেষ্টা (base64-JSON)। ব্যর্থতা →
 * NOT_A_CONFIG, কখনো ভুয়া ডিকোড নয়।
 */
function parseDarkTunnel(link) {
    const raw = String(link || '').trim();
    if (!raw.startsWith('darktunnel://')) throw fail('NOT_DARKTUNNEL');
    const payload = raw.slice('darktunnel://'.length).trim();
    if (!payload) throw fail('NOT_A_CONFIG');
    let parsed;
    try { parsed = JSON.parse(b64urlDecode(payload).toString('utf8')); }
    catch { throw fail('NOT_A_CONFIG'); }
    if (!parsed || typeof parsed !== 'object') throw fail('NOT_A_CONFIG');
    return {
        protocol: 'darktunnel', profile: parsed, canonical: raw, reEncode: () => raw,
        notes: ['darktunnel:// ডিকোড অনুমান-ভিত্তিক — আসল অ্যাপে যাচাই করো']
    };
}

/** NetMod লিংক (nm-vmess/nm-vless/ssh) — Phase 1-এ শুধু শনাক্ত, ডিকোড নয়। */
function parseNetModLink(link) {
    const raw = String(link || '').trim();
    const scheme = raw.split('://')[0].toLowerCase();
    if (!['nm-vmess', 'nm-vless', 'ssh'].includes(scheme)) throw fail('NOT_NETMOD');
    return { protocol: 'netmod', scheme, raw, locked: true };
}

const SCHEME_PARSERS = Object.freeze({
    'vmess': parseVmess,
    'vless': parseVless,
    'trojan': parseTrojan,
    'ss': parseSs,
    'socks': parseSocks,
    'socks5': parseSocks,
    'wireguard': parseWireguardLink,
    'wg': parseWireguardLink,
    'darktunnel': parseDarkTunnel
});

/** লিংক টেক্সট → পার্সড ফলাফল বা throw (code-সহ Error)। */
function parseLink(link) {
    const raw = String(link || '').trim();
    const m = raw.match(/^([a-z0-9-]+):\/\//i);
    if (!m) throw fail('NOT_A_LINK');
    const scheme = m[1].toLowerCase();
    if (scheme === 'nm-vmess' || scheme === 'nm-vless' || scheme === 'ssh') {
        return parseNetModLink(raw);
    }
    const parser = SCHEME_PARSERS[scheme];
    if (!parser) throw fail('UNKNOWN_SCHEME');
    return parser(raw);
}

function detectLinkScheme(text) {
    const m = String(text || '').trim().match(/^([a-z0-9-]+):\/\//i);
    return m ? m[1].toLowerCase() : null;
}

module.exports = {
    KNOWN_SS_METHODS, UUID_RE, b64urlDecode, b64urlEncode, isValidPort,
    parseVmess, parseVless, parseTrojan, parseSs, parseSocks,
    parseWireguardLink, parseDarkTunnel, parseNetModLink, parseLink, detectLinkScheme
};
