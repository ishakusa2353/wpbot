'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/plaintext.js — plain-text পার্সার: .ovpn, WireGuard .conf,
 * plain JSON প্রোফাইল (Xray/sing-box/NPV JSON), Mihomo YAML / subscription .txt।
 * শুধু dummy ফিক্সচার দিয়ে প্রমাণিত। credential ভ্যালু কখনো ফেরত টেক্সটে নয়।
 */
const links = require('./links');

function fail(code) {
    const e = new Error(code);
    e.code = code;
    return e;
}

/** inline <ca>/<cert>/<key> ব্লক বাইট-সংরক্ষিতসহ .ovpn পার্স। */
function parseOvpn(text) {
    const src = String(text || '');
    if (!src.trim()) throw fail('EMPTY');
    const hasRemote = /^remote\s+\S+/m.test(src);
    if (!hasRemote) throw fail('OVPN_NO_REMOTE');
    const blocks = {};
    for (const tag of ['ca', 'cert', 'key', 'tls-auth', 'tls-crypt']) {
        const m = src.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
        if (m) blocks[tag] = m[1];
    }
    const inlineCreds = /^auth-user-pass\s*$/m.test(src) || /<auth-user-pass>/m.test(src);
    const lines = src.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith(';'));
    return {
        protocol: 'ovpn', format: 'text', text: src,
        hasRemote, inlineBlocks: Object.keys(blocks), inlineCreds,
        lineCount: lines.length,
        profile: { protocol: 'ovpn', remote: true, inlineCreds, blocks: Object.keys(blocks) }
    };
}

/** WireGuard .conf — [Interface]/[Peer], PrivateKey আবশ্যক। */
function parseWgConf(text) {
    const src = String(text || '');
    if (!src.trim()) throw fail('EMPTY');
    const sections = {};
    let cur = '';
    for (const rawLine of src.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) continue;
        const sec = line.match(/^\[([^\]]+)\]$/);
        if (sec) { cur = sec[1]; sections[cur] = sections[cur] || {}; continue; }
        const kv = line.match(/^([^=]+)=(.*)$/);
        if (kv && cur) sections[cur][kv[1].trim()] = kv[2].trim();
    }
    const iface = sections.Interface || {};
    const peer = sections.Peer || {};
    if (!iface.PrivateKey) throw fail('WG_NO_PRIVATE_KEY');
    const profile = {
        protocol: 'wireguard',
        privateKey: iface.PrivateKey,
        address: iface.Address || '',
        dns: iface.DNS || '',
        endpoint: peer.Endpoint || '',
        publicKey: peer.PublicKey || '',
        allowedIps: peer.AllowedIPs || ''
    };
    return { protocol: 'wireguard', format: 'text', text: src, profile };
}

/**
 * duplicate-key-সহ JSON প্রত্যাখ্যান — ছোট স্ক্যানার (string/escape সচেতন,
 * প্রতি object-স্তরে key-Set)। JSON.parse একা duplicate ধরতে পারে না।
 */
function parseJsonNoDupes(text) {
    const src = String(text || '');
    const stack = []; // প্রতিটি { : key-Set
    let i = 0;
    const n = src.length;
    const isWs = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';
    function readString() {
        // src[i] === '"' ধরে
        let out = '';
        i++;
        while (i < n) {
            const c = src[i];
            if (c === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
            if (c === '"') { i++; return out; }
            out += c; i++;
        }
        throw fail('BAD_JSON');
    }
    function skipValue() {
        while (i < n && isWs(src[i])) i++;
        if (i >= n) return;
        const c = src[i];
        if (c === '"') { readString(); return; }
        if (c === '{') {
            stack.push(new Set());
            i++;
            while (i < n) {
                while (i < n && isWs(src[i])) i++;
                if (i < n && src[i] === '}') { stack.pop(); i++; return; }
                if (i < n && src[i] === ',') { i++; continue; }
                if (i < n && src[i] === '"') {
                    const key = readString();
                    const top = stack[stack.length - 1];
                    if (top.has(key)) throw fail('DUP_KEY');
                    top.add(key);
                    while (i < n && isWs(src[i])) i++;
                    if (src[i] === ':') i++;
                    skipValue();
                    continue;
                }
                i++;
            }
            return;
        }
        if (c === '[') {
            i++;
            while (i < n) {
                while (i < n && isWs(src[i])) i++;
                if (i < n && src[i] === ']') { i++; return; }
                if (i < n && src[i] === ',') { i++; continue; }
                skipValue();
            }
            return;
        }
        while (i < n && !',}]'.includes(src[i])) i++;
    }
    skipValue();
    let parsed;
    try { parsed = JSON.parse(src); } catch { throw fail('BAD_JSON'); }
    return parsed;
}

/** plain JSON প্রোফাইল — Xray/sing-box/NPV JSON + শেপ যাচাই। */
function parsePlainJson(text) {
    const src = String(text || '').trim();
    if (!src) throw fail('EMPTY');
    let parsed;
    try { parsed = parseJsonNoDupes(src); } catch (e) { throw e; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw fail('BAD_JSON_SHAPE');
    const keys = Object.keys(parsed);
    const known = ['protocol', 'outbounds', 'inbounds', 'proxies', 'servers', 'v', 'ps',
        'add', 'port', 'id', 'payload', 'proxy', 'sni', 'ssh', 'expiryTime', 'server',
        'server_port', 'method', 'password', 'uuid', 'host', 'remarks', 'type', 'tls'];
    if (!keys.some((k) => known.includes(k))) throw fail('BAD_JSON_SHAPE');
    return { protocol: 'json', format: 'json', profile: parsed, text: src };
}

/**
 * Mihomo YAML / subscription .txt — প্রতি লাইন base64-লিংক বা সরাসরি লিংক।
 * একটা খারাপ লাইন → স্কিপ + কাউন্ট, পুরো ফাইল ব্যর্থ নয়।
 */
function parseSubscription(text) {
    const src = String(text || '');
    const lines = src.split('\n').map((l) => l.trim()).filter(Boolean);
    const parsed = [];
    let skipped = 0;
    for (const line of lines) {
        if (line.startsWith('#') || line.startsWith('proxies:') || line.startsWith('- ') && !links.detectLinkScheme(line)) {
            // YAML হেডার/নন-লিংক লাইন — লিংক খুঁজে দেখো, না পেলে স্কিপ।
            const found = line.match(/[a-z0-9-]+:\/\//i);
            if (!found) { skipped++; continue; }
        }
        let candidate = line;
        if (!links.detectLinkScheme(candidate)) {
            // base64 লাইন?
            try {
                const decoded = links.b64urlDecode(candidate).toString('utf8').trim();
                if (links.detectLinkScheme(decoded)) candidate = decoded;
                else { skipped++; continue; }
            } catch { skipped++; continue; }
        }
        try {
            const p = links.parseLink(candidate);
            if (p && p.protocol && !p.locked) parsed.push(p);
            else if (p && p.locked) skipped++;
            else skipped++;
        } catch { skipped++; }
    }
    if (parsed.length === 0) throw fail('NO_LINKS');
    return {
        protocol: 'subscription', format: 'text',
        links: parsed, count: parsed.length, skipped,
        profile: { protocol: 'subscription', links: parsed.length, skipped }
    };
}

/** টেক্সট বাফার কোন plain ফরম্যাট? (detect.js থেকে ডাকা হয়) */
function sniffPlainText(text, fileName = '') {
    const src = String(text || '');
    const trimmed = src.trim();
    if (!trimmed) return null;
    const lowerName = String(fileName || '').toLowerCase();
    if (lowerName.endsWith('.ovpn') || /^client\b/m.test(src) && /^remote\s/m.test(src)) {
        try { return parseOvpn(src); } catch { return { protocol: 'ovpn', format: 'text', text: src, broken: true }; }
    }
    if (lowerName.endsWith('.conf') || /^\[Interface\]/m.test(src)) {
        try { return parseWgConf(src); } catch { return { protocol: 'wireguard', format: 'text', text: src, broken: true }; }
    }
    if (trimmed.startsWith('{')) {
        try { return parsePlainJson(src); } catch (e) { return { protocol: 'json', format: 'json', text: src, broken: true, error: e.code }; }
    }
    if (links.detectLinkScheme(trimmed)) {
        try { return links.parseLink(trimmed); } catch { return null; }
    }
    // subscription: একাধিক base64/লিংক লাইন
    const lines = trimmed.split('\n').filter((l) => l.trim());
    if (lines.length >= 2) {
        try { return parseSubscription(src); } catch { return null; }
    }
    return null;
}

module.exports = { parseOvpn, parseWgConf, parseJsonNoDupes, parsePlainJson, parseSubscription, sniffPlainText };
