'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/safety.js — redaction, temp-file guard, verify() (E3-র ভ্যালিডেটর
 * সহ), audit receipt (E5)।
 *
 * কঠোর নিয়ম: এই মডিউল কখনো buffer কনটেন্ট, ডিকোডেড JSON, host, UUID,
 * password বা temp পাথ লগ করে না। লগ হয় শুধু
 * `[UNLOCK] <protocol> ok|locked <bytes> <ms>` আকারে।
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 512 * 1024; // 512 KB সাইজ গার্ড (পড়ার আগে)।
const DHAKA_TZ = 'Asia/Dhaka';

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256Short(buf) {
    return sha256(buf).slice(0, 8);
}

function dhakaNow(date = new Date()) {
    try {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: DHAKA_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hour12: false
        }).format(date).replace(',', '');
    } catch {
        return date.toISOString();
    }
}

function dhakaDate(date) {
    try {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: DHAKA_TZ, year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(date);
    } catch {
        return '';
    }
}

/**
 * formatExpiry(ms) — মেয়াদ-ফরম্যাটের একমাত্র জায়গা (UNLOCK v5.0, Bug A /
 * Epoch-0 ফিক্স)। dhakaDate শুধু ফরম্যাটার — এখানে কখনো 0 ফরম্যাট করা হয় না।
 *  - null / undefined / NaN / <= 0 → "মেয়াদ: নেই (Unlimited)",
 *    expired:false, timeMs:null (0 = "মেয়াদ নেই", Dark Tunnel সেমান্টিক;
 *    0-কে তারিখ ধরলে new Date(0) → 1970-01-01 + ভুয়া expired-ওয়ার্নিং)।
 *  - v5.5-A §4 — seconds→ms normalization FIRST (কোডবেসের নিজের
 *    convention (<1e12 → ×1000) — formatExpiry-ই একমাত্র normalizer।
 *  - v5.5-A §4 — Epoch-0 / pre-2000 threshold: normalize-করা মান
 *    946684800000 ms (2000-01-01)-এর নিচে হলে মেয়াদ-নেই sentinel —
 *    Unlimited, কখনো 1970-01-01 নয়।
 *  - 0 < ms < now (আসল অতীত-তারিখ) হলেই expired:true।
 * ফেরত: { text, date, expired, timeMs } — date null মানে মেয়াদ নেই।
 */
function formatExpiry(ms) {
    let n = typeof ms === 'bigint' ? Number(ms) : Number(ms);
    if (ms == null || !Number.isFinite(n) || n <= 0) {
        return { text: 'মেয়াদ: নেই (Unlimited)', date: null, expired: false, timeMs: null };
    }
    // v5.5-A §4 — seconds→ms FIRST: raw ExpiredAtTimestamp সেকেন্ডে
    // থাকলে (1700000000) 1970-01-20 হিসেবে ফরম্যাট হতো — এখন আসল
    // 2023-11-15 তারিখ। formatExpiry-ই একমাত্র normalizer
    // (validateConfig raw মান পাঠায় — ডাবল-গুণ এড়াতে আর কোথাও
    // <1e12 → ×1000 করা হয় না)।
    if (n < 1e12) n *= 1000;
    // v5.5-A §4 — Epoch-0 threshold: 2000-01-01-এর আগের কোনো মান আসল
    // মেয়াদ নয় (DarkTunnel 0 লেখে "মেয়াদ নেই"-এর জন্য) — Unlimited।
    // Known edge: (946684800, 1e12) রেঞ্জে আসল pre-2001 ms-তারিখ
    // সেকেন্ড ধরে ভুল হবে — কোনো লাইভ কনফিগে এমন তারিখ নেই।
    if (n < 946684800000) {
        return { text: 'মেয়াদ: নেই (Unlimited)', date: null, expired: false, timeMs: null };
    }
    const date = dhakaDate(new Date(n));
    return { text: `মেয়াদ: ${date}`, date, expired: n < Date.now(), timeMs: n };
}

/**
 * isExpiredByAppRule(rawMs) → boolean — অ্যাপের কঠোর নিয়ম (v6.0 Unit 9,
 * APK golden parity — `IsConfigExpired` @ 0x10c0640 ডিসঅ্যাসেম্বলি-প্রমাণিত)।
 *  - ExpiredAtTimestamp মিলিসেকেন্ডে, period; expired iff `0 < raw <= nowMs`।
 *  - 0/null/<=0 → NOT expired (মেয়াদ নেই) — formatExpiry-র সাথেই মেলে।
 *  - formatExpiry-র সেকেন্ড-নরমালাইজেশন (<1e12 → ×1000) ও pre-2000
 *    থ্রেশহোল্ড এখানে নেই — এটা ডিসপ্লে-সুবিধা, অ্যাপের নিয়ম নয়।
 *    সেকেন্ড-মান (যেমন 1796200000) অ্যাপের চোখে ~1970 ms বলে expired।
 *  - আনলক-সিদ্ধান্তে (মেয়াদোত্তীর্ণ সতর্কতা) এই নিয়মই মানদণ্ড; formatExpiry
 *    শুধু ডিসপ্লে ফরম্যাটার হিসেবে থাকে।
 */
function isExpiredByAppRule(rawMs) {
    const n = typeof rawMs === 'bigint' ? Number(rawMs) : Number(rawMs);
    if (rawMs == null || !Number.isFinite(n) || n <= 0) return false;
    return n <= Date.now();
}

/** লগ লাইন: শুধু প্রোটোকল + ফলাফল + বাইট + ms — কখনো ভ্যালু নয়। */
function unlockLog(protocol, result, bytes, ms) {
    const line = `[UNLOCK] ${String(protocol || 'unknown')} ${result} ${Number(bytes) || 0} ${Math.round(ms || 0)}ms`;
    try { console.log(line); } catch {}
    return line;
}

/**
 * E5 — audit receipt লাইন (secret-মুক্ত):
 * `unlock <result> <protocol|unknown> <size-B> <file-sha256-8> <dhaka-time>`
 * sink দেওয়া থাকলে সেখানে যায় (টেস্ট), নইলে server লগে (console.log)।
 * ফাইলনাম কখনো লাইনে ঢোকে না — ফাইলনামে পাসওয়ার্ড থাকতে পারে।
 */
function auditReceipt({ result, protocol, size, fileHash, sink } = {}) {
    const line = `unlock ${String(result || 'unknown')} ${String(protocol || 'unknown')} ${Number(size) || 0} ${String(fileHash || '').slice(0, 8)} ${dhakaNow()}`;
    if (typeof sink === 'function') {
        try { sink(line); } catch {}
    } else {
        try { console.log(`[UNLOCK-RECEIPT] ${line}`); } catch {}
    }
    return line;
}

/** ফাইলনাম sanitize — basename মাত্র, `..`/`/` কখনো পথ হয় না। */
function safeFileName(name, fallback = 'config') {
    const base = path.basename(String(name || fallback)).replace(/[^\w.\-]+/g, '_').slice(0, 80);
    return base && base !== '.' && base !== '..' ? base : fallback;
}

/** temp/ -এ random নাম — কখনো আসল ফাইলনাম নয়। */
function randomTempPath(tempDir, ext) {
    const dir = String(tempDir || path.join(process.cwd(), 'temp'));
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const name = crypto.randomBytes(8).toString('hex') + (ext || '.txt');
    return path.join(dir, name);
}

function safeDelete(p) {
    if (!p) return false;
    try { fs.unlinkSync(p); return true; } catch { return false; }
}

function safeDeleteMany(paths) {
    let n = 0;
    for (const p of Array.isArray(paths) ? paths : []) {
        if (safeDelete(p)) n++;
    }
    return n;
}

/**
 * verify() — ডিকোডেড আউটপুট যাচাই (E3-র অংশ নয়, পাইপলাইনের ধাপ 3)।
 *  - JSON আউটপুট: parse হতেই হবে AND চেনা প্রোফাইল শেপ থাকতে হবে।
 *  - লিংক ইনপুট: পুনরায় এনকোড করলে ইনপুটের সমান হতে হবে (round-trip)।
 * ভ্যালু কখনো ফেরত/লগ করা হয় না — শুধু ok + কারণ-কোড।
 */
function verifyDecoded({ format, decoded, originalInput, reEncode } = {}) {
    if (!decoded || !Buffer.isBuffer(decoded) || decoded.length === 0) {
        return { ok: false, code: 'VERIFY_EMPTY' };
    }
    if (format === 'json' || format === 'profile-json') {
        let parsed;
        try { parsed = JSON.parse(decoded.toString('utf8')); }
        catch { return { ok: false, code: 'VERIFY_BAD_JSON' }; }
        if (!parsed || typeof parsed !== 'object') return { ok: false, code: 'VERIFY_SHAPE' };
        const keys = Object.keys(parsed);
        const known = ['v', 'ps', 'add', 'port', 'id', 'aid', 'net', 'type', 'tls',
            'protocol', 'outbounds', 'inbounds', 'proxies', 'servers', 'host', 'uuid',
            'password', 'method', 'payload', 'proxy', 'sni', 'ssh', 'expiryTime',
            'server', 'server_port', 'local_port', 'remarks', 'name', 'address',
            'sshConfig', 'lockConfig',
            // UNLOCK ENGINE v3.0 — Dark Tunnel L2 কনফিগ-কী (ডিক্রিপ্টেড JSON)।
            'InjectConfig', 'SshConfig', 'V2RayConfig'];
        const hit = keys.some((k) => known.includes(k));
        if (!hit) return { ok: false, code: 'VERIFY_SHAPE' };
        return { ok: true, parsed };
    }
    if (format === 'npvo1') {
        // NPVO1 টেক্সট এক্সপোর্ট: `NPVO1` + JSON, প্রতিটি string ভ্যালু
        // `npvs1:<base64>`। যাচাই = প্রতি ভ্যালুর base64 round-trip —
        // ডিকোড করে আবার এনকোড করলে আসল টোকেনের সমান হতেই হবে।
        let parsed;
        try {
            const text = decoded.toString('utf8').trim();
            if (!text.startsWith('NPVO1')) return { ok: false, code: 'VERIFY_SHAPE' };
            parsed = JSON.parse(text.slice('NPVO1'.length));
        } catch { return { ok: false, code: 'VERIFY_BAD_JSON' }; }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, code: 'VERIFY_SHAPE' };
        for (const v of Object.values(parsed)) {
            if (typeof v !== 'string') continue;
            if (!v.startsWith('npvs1:')) return { ok: false, code: 'VERIFY_SHAPE' };
            try {
                const plain = Buffer.from(v.slice('npvs1:'.length), 'base64').toString('utf8');
                if (`npvs1:${Buffer.from(plain, 'utf8').toString('base64')}` !== v) return { ok: false, code: 'VERIFY_ROUNDTRIP' };
            } catch { return { ok: false, code: 'VERIFY_ROUNDTRIP' }; }
        }
        return { ok: true, parsed };
    }
    if (format === 'darktunnel-envelope') {
        // UNLOCK v5.0 — ডেলিভার করা ফর্ম (b): `darktunnel://` + base64url(JSON),
        // যাতে encryptedLockedConfig স্ট্রিং আছে। শুধু বাইরের আকৃতি যাচাই —
        // ভেতরের ডিক্রিপ্ট + ৬ গেট ভেরিফায়ার v2-র কাজ (পাইপলাইনেই চলে)।
        // ফর্ম (c) (UNLOCK v5.1): `encryptedLockedConfig` কী নেই —
        // বদলে vlessTunnelConfig.v2rayConfig ফ্ল্যাট আকৃতি + injectConfig।
        // ডিফল্ট ডেলিভারি ফর্ম (c); ফর্ম (b) শুধু --form b ডিবাগ-পথে —
        // তাই দুই আকৃতিই গৃহীত হয়, তবে (c)-ই প্রথমে যাচাই হয়।
        try {
            const text = decoded.toString('utf8').trim();
            if (!text.startsWith('darktunnel://')) return { ok: false, code: 'VERIFY_SHAPE' };
            const payload = text.slice('darktunnel://'.length).trim();
            if (!/^[A-Za-z0-9_-]+$/.test(payload)) return { ok: false, code: 'VERIFY_SHAPE' };
            const padded = payload.replace(/-/g, '+').replace(/_/g, '/')
                + '='.repeat((4 - (payload.length % 4)) % 4);
            const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, code: 'VERIFY_SHAPE' };
            // ফর্ম (c): ব্লব নেই + ফ্ল্যাট v2rayConfig বৈধ।
            if (!('encryptedLockedConfig' in parsed)) {
                try {
                    const flatConfig = require('./flatConfig');
                    if (flatConfig.parseUnlockedEnvelope(decoded)) return { ok: true, parsed };
                } catch {}
                return { ok: false, code: 'VERIFY_SHAPE' };
            }
            // ফর্ম (b): ব্লব স্ট্রিং থাকতেই হবে (আগের নিয়ম)।
            if (typeof parsed.encryptedLockedConfig !== 'string' || !parsed.encryptedLockedConfig) return { ok: false, code: 'VERIFY_SHAPE' };
            return { ok: true, parsed };
        } catch { return { ok: false, code: 'VERIFY_BAD_JSON' }; }
    }
    if (format === 'link') {
        if (typeof reEncode === 'function') {
            try {
                const again = reEncode();
                const norm = (s) => String(s || '').replace(/=+$/, '');
                if (norm(again) !== norm(originalInput)) {
                    return { ok: false, code: 'VERIFY_ROUNDTRIP' };
                }
            } catch {
                return { ok: false, code: 'VERIFY_ROUNDTRIP' };
            }
        }
        return { ok: true };
    }
    // text ফরম্যাট (.ovpn / .conf / subscription): খালি নয় + NUL বাইট নেই।
    const text = decoded.toString('utf8');
    if (text.includes('\0')) return { ok: false, code: 'VERIFY_BINARY' };
    return { ok: true };
}

// ── E3 — কনফিগ ভ্যালিডেটর: শুধু ফিল্ডের *নাম* + কাউন্ট + expiry তারিখ ──────
// ভ্যালু (host/UUID/password/PrivateKey) কখনো আউটপুটে আসে না।

const REQUIRED_FIELDS = Object.freeze({
    vmess: ['add', 'port', 'id'],
    vless: ['uuid', 'host', 'port'],
    trojan: ['password', 'host', 'port'],
    ss: ['method', 'password', 'host', 'port'],
    socks: ['host', 'port'],
    wireguard: ['privateKey', 'endpoint'],
    ovpn: ['remote'],
    wgconf: ['privateKey', 'endpoint'],
    json: ['protocol'],
    subscription: ['links']
});

function _fieldNamesOf(profile) {
    if (!profile || typeof profile !== 'object') return [];
    return Object.keys(profile);
}

/**
 * validateConfig(profile, protocol, opts) → { ok, errors[], warnings[], expiry, fieldNames }
 *  - errors: অনুপস্থিত required ফিল্ডের *নাম*।
 *  - warnings: allowInsecure ফ্ল্যাগ, অজানা/অতিরিক্ত ফিল্ডের নাম, duplicate হ্যাশ।
 *  - expiry: { timeMs, date, expired } বা null।
 */
function validateConfig(profile, protocol, opts = {}) {
    const errors = [];
    const warnings = [];
    const fields = _fieldNamesOf(profile);
    const required = REQUIRED_FIELDS[protocol] || [];
    // profile ফিল্ডের নাম normalize: vless/trojan-এ host/port আলাদা কী-তে আসে।
    const present = new Set(fields.map((f) => String(f).toLowerCase()));
    const alias = { uuid: ['id'], host: ['add', 'server', 'address'], port: ['server_port'] };
    for (const req of required) {
        const alts = [req, ...(alias[req] || [])];
        if (!alts.some((a) => present.has(String(a).toLowerCase()))) {
            errors.push(`missing:${req}`);
        }
    }
    // allowInsecure — ভ্যালু নয়, ফ্ল্যাগের *নাম* মাত্র।
    const flat = JSON.stringify(Object.keys(profile || {}));
    if (profile && (profile.allowInsecure === true || profile.allowInsecure === '1' ||
        profile.insecure === true || profile.insecure === '1' || /allowinsecure/i.test(flat))) {
        warnings.push('allowInsecure: অনিরাপদ সংযোগের ফ্ল্যাগ আছে — আধুনিক ক্লায়েন্ট এটা বাতিল করতে পারে');
    }
    // expiry — ঢাকা সময়ের সাথে তুলনা, শুধু তারিখ ফেরত।
    // UNLOCK v5.0 (Bug A): 0/null/<=0 → মেয়াদ নেই (formatExpiry) —
    // কখনো 1970-01-01 নয়, কখনো ভুয়া expired-ওয়ার্নিং নয়।
    // v5.5-A §4 — seconds→ms normalization formatExpiry-ই করে (একমাত্র
    // জায়গা): এখানে আগে <1e12 → ×1000 করা হতো, আর formatExpiry-ও
    // ×1000 করত — ছোট সেকেন্ড-মানে (946684799) ডাবল-গুণ হয়ে 31969
    // সাল হতো। এখন raw মানই formatExpiry-তে যায়।
    let expiry = null;
    const rawExp = profile && (profile.expiryTime || profile.expiry || profile.expireTime || profile.exp);
    if (rawExp != null) {
        const ms = typeof rawExp === 'number'
            ? rawExp
            : Date.parse(String(rawExp));
        if (Number.isFinite(ms)) {
            const f = formatExpiry(ms);
            expiry = f.timeMs == null ? null : { timeMs: f.timeMs, date: f.date, expired: f.expired };
            if (expiry && expiry.expired) warnings.push('expired: মেয়াদ শেষ');
        }
    }
    // duplicate UUID/password — শুধু হ্যাশ দিয়ে তুলনা, ভ্যালু কখনো নয়।
    if (Array.isArray(opts.batchHashes)) {
        const mine = [];
        if (profile && profile.id) mine.push(sha256(String(profile.id)));
        if (profile && profile.uuid) mine.push(sha256(String(profile.uuid)));
        if (profile && profile.password) mine.push(sha256(String(profile.password)));
        for (const h of mine) {
            if (opts.batchHashes.includes(h)) warnings.push('duplicate: একই পরিচয় ব্যাচে আগেও আছে');
        }
    }
    // অজানা/অতিরিক্ত ফিল্ড — নাম মাত্র।
    const known = new Set([...required, 'v', 'ps', 'aid', 'net', 'type', 'tls', 'sni', 'flow', 'security', 'encryption', 'allowinsecure', 'allowInsecure', 'insecure', 'alpn', 'fp', 'pbk', 'sid', 'spx', 'path', 'host', 'query', 'fragment', 'remarks', 'method', 'plugin', 'address', 'publicKey', 'allowedIps', 'endpoint', 'dns', 'mtu', 'persistentKeepalive', 'presharedKey', 'protocol', 'outbounds', 'inbounds', 'proxies', 'servers', 'payload', 'proxy', 'ssh', 'expiryTime', 'blockedByPassword', 'lockAllConfig', 'local_port', 'server_port', 'server', 'uuid', 'password', 'privateKey', 'publickey', 'allowedips', 'user', 'auth']);
    const extra = fields.filter((f) => !known.has(String(f)) && !known.has(String(f).toLowerCase()));
    for (const f of extra.slice(0, 10)) warnings.push(`extra-field:${f}`);
    return { ok: errors.length === 0, errors, warnings, expiry, fieldNames: fields };
}

module.exports = {
    MAX_BYTES, DHAKA_TZ, sha256, sha256Short, dhakaNow, dhakaDate, formatExpiry,
    isExpiredByAppRule,
    unlockLog, auditReceipt, safeFileName, randomTempPath, safeDelete, safeDeleteMany,
    verifyDecoded, validateConfig, REQUIRED_FIELDS
};
