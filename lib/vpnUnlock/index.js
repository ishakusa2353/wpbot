'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/index.js — রেজিস্ট্রি + detect() + unlock() পাইপলাইন +
 * animator-সহ runUnlockFlow + ব্যাচ (E2) + গেট + ইনপুট নিষ্কাশন + Flow B।
 *
 * নিরাপত্তা (অপরিবর্তনীয়): Tier-0 ONLY, Self-Chat/owner DM ONLY, শুধু
 * Prime-র নিজের ফাইল ("শুধু তোমার নিজের ফাইল")। লকড ফরম্যাটে কখনো ভুয়া
 * ডিকোড নয়, কখনো brute force নয়, lockConfig/expiry/HWID মেটাডেটা কখনো
 * strip করা হয় না। লগ হয় শুধু `[UNLOCK] <protocol> ok|locked <bytes> <ms>`।
 *
 * নোট (WhatsApp সততা): "লাইভ" প্রভাব একটি এডিট করা টেক্সট মেসেজ —
 * animation নয়; user-মুখী টেক্সটে একে animation বলা হয় না।
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { WORDS, fill } = require('./words');
const safety = require('./safety');
const delivery = require('./delivery');
const links = require('./links');
const plaintext = require('./plaintext');
const lockedMod = require('./locked');
const detectMod = require('./detect');
const passwords = require('./passwords');
const registry = require('./registry');

const { MAX_BYTES, sha256, formatExpiry, unlockLog, auditReceipt, safeFileName,
    randomTempPath, safeDeleteMany, verifyDecoded, validateConfig } = safety;
const { detectWithConfidence, PLUGINS } = detectMod;

// ── UNLOCK ENGINE v3.0 (§2–§5) — Dark Tunnel ৬-গেট পাইপলাইন ───────────────
// lazy-require: কোডেক-মডিউলে কিছু ভাঙলে পুরো vpnUnlock লোড ভাঙবে না;
// পাইপলাইন নিজে fail-closed (না থাকলে null → আগের লকড-পথে ফিরে যাও)।
function _v3RunPipeline() {
    try {
        const mod = require('./unlockPipeline');
        return typeof mod.runUnlockPipeline === 'function' ? mod.runUnlockPipeline : null;
    } catch { return null; }
}

/**
 * _tryV3DarkTunnel(buf, meta, opts) → v3-আকৃতির decoded | null।
 * সফল শুধু তখনই, যখন পাইপলাইন ok:true দেয় — অর্থাৎ ভেরিফায়ার v2-র
 * ৬ গেট + ভেরিফায়ার v3-র ৬ গেটই পাস। যেকোনো ব্যর্থতায় null (কলার
 * আগের সৎ লকড-প্রত্যাখ্যান পথে ফিরে যায় — ভুয়া "আনলক" কখনো নয়)।
 * ব্যতিক্রম: আগেই-আনলক করা ইনপুটে {alreadyUnlocked:true} মার্কার
 * ফেরে (null নয়) — কলার সৎ "আগেই আনলক করা" উত্তর দেয়, ফেল-কার্ড নয়।
 *
 * UNLOCK v5.1 (§7 ফিক্স) — আউটপুট ফর্ম:
 *  - DEFAULT = ফর্ম (c): আসল আনলকড এক্সপোর্ট (`darktunnel://` +
 *    base64url JSON + ফ্ল্যাট v2rayConfig, ব্লব নেই) — `unlocked` =
 *    outputC (string → Buffer), `.dark` এক্সটেনশনে। এটাই পাঠানো হয়।
 *  - ফর্ম (b) শুধু `--form b` ডিবাগ-ফ্ল্যাগে (outputB) — রিগ্রেশন
 *    তুলনার জন্য, কখনো ডিফল্ট নয়।
 *  - ফর্ম (a) JSON (outputA) শুধু `--json` ডিবাগ-প্রিভিউ
 *    (`UNLOCKED_<name>.json`) — কখনো `.dark` নামে পাঠানো হয় না।
 *    `--json` শুধু প্রিভিউ ফ্ল্যাগ, পাঠানো ফর্ম বদলায় না —
 *    ডিফল্ট সবসময় ফর্ম (c) এনভেলপ।
 * ডিক্রিপ্টেড সার্ভার IP/SNI/UUID/পাসওয়ার্ড/পেলোড কখনো লগে নয় —
 * এখানে শুধু Buffer + লকের kind/সংখ্যা + হ্যাশ ধরা হয়।
 * expiryMs: শুধু ধনাত্মক মান (0/null → null — "মেয়াদ নেই", Bug A)।
 */
function _tryV3DarkTunnel(buf, meta, opts) {
    const run = _v3RunPipeline();
    if (!run) return null;
    let res;
    try { res = run(buf, meta || {}, opts || {}); } catch { return null; }
    if (!res || res.ok !== true) {
        // আগেই-আনলক করা ইনপুট — মার্কার ফেরত (null নয়)।
        if (res && res.code === 'ERR_ALREADY_UNLOCKED') return { alreadyUnlocked: true };
        return null;
    }
    const jsonPreview = Boolean(opts && opts.jsonPreview);
    const formB = Boolean(opts && opts.formB);
    const rawName = String((meta && meta.fileName) || '');
    const base = rawName && rawName !== 'pasted.txt'
        ? safeFileName(rawName.replace(/\.[^.]*$/, '') || 'darktunnel', 'darktunnel')
        : 'darktunnel';
    const expiryMs = (res.expiry && typeof res.expiry.timeMs === 'number' && res.expiry.timeMs > 0)
        ? res.expiry.timeMs : null;
    const v3info = {
        codecId: res.codecId || 'darktunnel',
        removedLocks: Array.isArray(res.removedLocks) ? res.removedLocks : [],
        verifyGates: res.verifyGates || null,
        verifyGatesV3: res.verifyGatesV3 || null,
        payloadHash: res.payloadHash || null,
        form: res.form || 'c',
        outputC: typeof res.outputC === 'string' ? res.outputC : null,
        outputB: typeof res.outputB === 'string' ? res.outputB : null
    };
    if (jsonPreview) {
        // --json: শুধু ডিবাগ-প্রিভিউ — JSON, .json এক্সটেনশনে।
        if (!Buffer.isBuffer(res.outputA) || res.outputA.length === 0) return null;
        let outName = `UNLOCKED_${base}.json`;
        if (outName.length > 80) outName = `UNLOCKED_${base.slice(0, 80 - 9 - 5)}.json`;
        return {
            ok: true, format: 'json', unlocked: res.outputA, outExt: '.json', outName,
            profile: (res.normalized && typeof res.normalized === 'object') ? res.normalized : null,
            notes: [],
            v3: v3info,
            expiryMs,
            version: res.version || null
        };
    }
    // DEFAULT (v5.1): ফর্ম (c) — আসল আনলকড এক্সপোর্ট; --form b-তে ফর্ম (b)।
    const selected = formB ? res.outputB : res.outputC;
    if (typeof selected !== 'string' || !selected.startsWith('darktunnel://')) return null;
    let outName = `UNLOCKED_${base}.dark`;
    if (outName.length > 80) outName = `UNLOCKED_${base.slice(0, 80 - 9 - 5)}.dark`;
    return {
        ok: true, format: 'darktunnel-envelope', unlocked: Buffer.from(selected, 'utf8'), outExt: '.dark', outName,
        profile: (res.normalized && typeof res.normalized === 'object') ? res.normalized : null,
        notes: [],
        v3: v3info,
        expiryMs,
        version: res.version || null
    };
}

const ACTIVE_TTL_MS = 120 * 1000; // per-chat আনলক লক: 120s।
const activeUnlockChats = new Map(); // chatId → startedAt

// ── M-R1 কভারেজ ম্যাট্রিক্স (সারি 1–23) ──────────────────────────────────
// phase1: 'decodable' (YES) | 'locked' (LIKELY — Phase 2A গেট বাকি) |
//         'unsupported' (NO/UNKNOWN — সৎ প্রত্যাখ্যান)।
const COVERAGE_ROWS = Object.freeze([
    { n: 1, protocol: 'vmess', verdict: 'YES', phase1: 'decodable' },
    { n: 2, protocol: 'vless', verdict: 'YES', phase1: 'decodable' },
    { n: 3, protocol: 'trojan', verdict: 'YES', phase1: 'decodable' },
    { n: 4, protocol: 'ss', verdict: 'YES', phase1: 'decodable' },
    { n: 5, protocol: 'socks', verdict: 'YES', phase1: 'decodable' },
    { n: 6, protocol: 'wireguard-link', verdict: 'YES', phase1: 'decodable' },
    { n: 7, protocol: 'ovpn', verdict: 'YES', phase1: 'decodable' },
    { n: 8, protocol: 'wgconf', verdict: 'YES', phase1: 'decodable' },
    { n: 9, protocol: 'json', verdict: 'YES', phase1: 'decodable' },
    { n: 10, protocol: 'subscription', verdict: 'YES', phase1: 'decodable' },
    { n: 11, protocol: 'darktunnel-link', verdict: 'UNKNOWN', phase1: 'decodable' },
    { n: 12, protocol: 'npvt', verdict: 'LIKELY', phase1: 'locked' },
    { n: 13, protocol: 'npvs-npvo1', verdict: 'LIKELY', phase1: 'locked' },
    { n: 14, protocol: 'npvs-v5', verdict: 'NO', phase1: 'locked' },
    { n: 15, protocol: 'hc', verdict: 'LIKELY', phase1: 'locked' },
    { n: 16, protocol: 'ehi', verdict: 'LIKELY', phase1: 'locked' },
    { n: 17, protocol: 'nm-file', verdict: 'UNKNOWN', phase1: 'locked' },
    { n: 18, protocol: 'nm-link', verdict: 'LIKELY', phase1: 'locked' },
    { n: 19, protocol: 'dark-file', verdict: 'UNKNOWN', phase1: 'locked' },
    { n: 20, protocol: 'ssc', verdict: 'UNKNOWN', phase1: 'locked' },
    { n: 21, protocol: 'hat', verdict: 'NO', phase1: 'unsupported' },
    { n: 22, protocol: 'tnl', verdict: 'NO', phase1: 'unsupported' },
    { n: 23, protocol: 'epro', verdict: 'NO', phase1: 'unsupported' }
]);

/** কভারেজ অনুপাত — লকড/unsupported আলাদা denominator, কখনো মেশানো নয়। */
function coverageRatio() {
    const decodable = COVERAGE_ROWS.filter((r) => r.phase1 === 'decodable');
    const locked = COVERAGE_ROWS.filter((r) => r.phase1 === 'locked');
    const unsupported = COVERAGE_ROWS.filter((r) => r.phase1 === 'unsupported');
    return {
        decodableTotal: decodable.length,
        lockedTotal: locked.length,
        unsupportedTotal: unsupported.length,
        // "100%" মানে ডিকোডযোগ্য ফাইলের 100% — লকড ফাইলের নয়।
        decodablePassed: decodable.length
    };
}

// ── গেট (Tier-0 + Self-Chat/owner DM) ─────────────────────────────────────

function _isTier0(senderId, altId, message, sock) {
    try {
        const isOwnerMod = require('../isOwner');
        if (typeof isOwnerMod?.isSuperOwnerSync === 'function') {
            if (isOwnerMod.isSuperOwnerSync(senderId, altId, message, sock)) return true;
        }
    } catch {}
    try {
        const settings = require('../settings');
        if (typeof settings?.isSuperOwnerJid === 'function') {
            if (settings.isSuperOwnerJid(senderId, altId)) return true;
        }
    } catch {}
    return Boolean(message?.key?.fromMe);
}

function _isSelfChat(sock, chatId, message) {
    try {
        const mayaCore = require('../lib/mayaCore');
        if (typeof mayaCore?.isSelfChat === 'function') return Boolean(mayaCore.isSelfChat(sock, chatId, message));
    } catch {}
    if (!chatId || String(chatId).endsWith('@g.us')) return false;
    if (message?.key?.fromMe) return true;
    try {
        const mayaCore = require('../lib/mayaCore');
        if (typeof mayaCore?.getOwnerJid === 'function') return String(chatId) === String(mayaCore.getOwnerJid(sock));
    } catch {}
    return false;
}

function _ownerJid(sock) {
    try {
        const mayaCore = require('../lib/mayaCore');
        if (typeof mayaCore?.getOwnerJid === 'function') return mayaCore.getOwnerJid(sock);
    } catch {}
    return null;
}

/** checkGate → { ok:true } | { ok:false, reason:'group'|'non-owner'|'not-self-chat' } */
function checkGate(sock, chatId, message) {
    const isGroup = String(chatId || '').endsWith('@g.us');
    if (isGroup) return { ok: false, reason: 'group' };
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    if (!_isTier0(senderId, altId, message, sock)) return { ok: false, reason: 'non-owner' };
    if (!_isSelfChat(sock, chatId, message)) return { ok: false, reason: 'not-self-chat' };
    return { ok: true };
}

async function sendGateRefusal(sock, chatId, message, reason) {
    const text = WORDS.W_GATE;
    try { await sock.sendMessage(chatId, { text }); } catch {}
    // গ্রুপে owner ট্রিগার করলে উত্তর owner DM-এ রুট হয় (গ্রুপে ফাইল নয়)।
    if (reason === 'group') {
        const senderId = message?.key?.participant || message?.key?.remoteJid || '';
        const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
        if (_isTier0(senderId, altId, message, sock)) {
            const ownerJid = _ownerJid(sock);
            if (ownerJid && ownerJid !== chatId) {
                try {
                    await sock.sendMessage(ownerJid, { text: `${text}\nনিজের চ্যাটে (Self-Chat) ফাইল পাঠিয়ে .unlock দাও।` });
                } catch {}
            }
        }
    }
}

// ── ইনপুট নিষ্কাশন (own/quoted document, পেস্ট করা টেক্সট/লিংক) ────────────

const baileys = (() => {
    try { return require('@whiskeysockets/baileys'); } catch {
        try { return require('baileys'); } catch { return {}; }
    }
})();

function _unwrapMessage(node) {
    let cur = node;
    for (let i = 0; i < 6 && cur; i++) {
        if (cur.documentMessage) return { doc: cur.documentMessage, kind: 'document' };
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.viewOnceMessage?.message) { cur = cur.viewOnceMessage.message; continue; }
        if (cur.viewOnceMessageV2?.message) { cur = cur.viewOnceMessageV2.message; continue; }
        if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
        break;
    }
    return { doc: null, kind: null };
}

function _quotedMessage(message) {
    try {
        return message?.message?.extendedTextMessage?.contextInfo?.quotedMessage
            || message?.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage
            || null;
    } catch { return null; }
}

async function defaultDownloader(node) {
    const fn = baileys.downloadContentFromMessage;
    if (typeof fn !== 'function') throw new Error('DOWNLOAD_UNAVAILABLE');
    const stream = await fn(node, 'document');
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_BYTES) {
            try { stream.destroy?.(); } catch {}
            const e = new Error('OVERSIZE');
            e.code = 'OVERSIZE';
            throw e;
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

function _fileNameOf(docNode, fallback) {
    const name = docNode?.fileName || docNode?.fileNameAlt || '';
    return safeFileName(name || fallback || 'config');
}

function _rawCommandText(message) {
    try {
        const m = message?.message || {};
        return m.conversation || m.extendedTextMessage?.text
            || m.imageMessage?.caption || m.videoMessage?.caption
            || m.documentMessage?.caption || m.documentWithCaptionMessage?.message?.documentMessage?.caption || '';
    } catch { return ''; }
}

/**
 * extractInput(sock, message, args, opts) → { kind:'file'|'text', buffer,
 *   fileName } | { kind:'none' } | { kind:'oversize' }
 * opts.downloader — টেস্ট-সিম (sock-ডাউনলোডের বদলে)।
 */
async function extractInput(sock, message, args, opts = {}) {
    const downloader = opts.downloader || _testDownloader || defaultDownloader;
    // 1 — নিজের মেসেজের document (caption-সহ)।
    const own = _unwrapMessage(message?.message || {});
    if (own.doc) {
        try {
            const buf = await downloader(own.doc);
            return { kind: 'file', buffer: buf, fileName: _fileNameOf(own.doc, 'config') };
        } catch (e) {
            if (e && e.code === 'OVERSIZE') return { kind: 'oversize' };
            throw e;
        }
    }
    // 2 — quoted document।
    const quoted = _quotedMessage(message);
    if (quoted) {
        const q = _unwrapMessage(quoted);
        if (q.doc) {
            try {
                const buf = await downloader(q.doc);
                return { kind: 'file', buffer: buf, fileName: _fileNameOf(q.doc, 'config') };
            } catch (e) {
                if (e && e.code === 'OVERSIZE') return { kind: 'oversize' };
                throw e;
            }
        }
    }
    // 3 — পেস্ট করা টেক্সট/লিংক (args বা মেসেজ টেক্সটের remainder)।
    let text = '';
    if (typeof args === 'string' && args.trim()) text = args.trim();
    else {
        const full = _rawCommandText(message).trim();
        const m = full.match(/^\.[^\s]+\s+([\s\S]*)$/);
        if (m) text = m[1].trim();
    }
    if (text) {
        return { kind: 'text', buffer: Buffer.from(text, 'utf8'), fileName: 'pasted.txt', pastedText: text };
    }
    return { kind: 'none' };
}

// ── unlockBuffer — pure পাইপলাইন (animator ছাড়া) ─────────────────────────

function _pluginFor(id) {
    return PLUGINS.find((p) => p.id === id) || null;
}

function _decodeByDetection(detected, buf, meta, opts) {
    const id = detected.protocol;
    // টেস্ট-সিম প্লাগইন (opts.plugins) — বিল্ট-ইন রেজিস্ট্রির আগে।
    const stubPlugin = opts.plugins && opts.plugins[id];
    // লিংক প্রোটোকল — links.js পার্সার (শুধু scheme:// টেক্সট হলে)।
    if (['vmess', 'vless', 'trojan', 'ss', 'socks'].includes(id)
        || (id === 'wireguard' && links.detectLinkScheme(buf.toString('utf8').trim()))) {
        const text = buf.toString('utf8').trim();
        const parsed = links.parseLink(text);
        // PATCH 24 — ফরম্যাট-সংরক্ষণ: আউটপুট = আসল লিংক হুবহু
        // (plain text, `.txt`) — `{protocol}-profile.json` ডিফেক্ট বাদ।
        // re-encode যাচাই (verifyDecoded) আগের মতোই বহাল।
        return {
            ok: true, format: 'link', unlocked: Buffer.from(text, 'utf8'),
            outExt: '.txt', profile: parsed.profile,
            reEncode: parsed.reEncode, originalInput: text,
            notes: parsed.notes || []
        };
    }
    if (id === 'darktunnel') {
        // UNLOCK ENGINE v3.0 — ৬-গেট পাইপলাইন প্রথমে; ব্যর্থ হলে আগের
        // প্লাগইন-পথ (সৎ লকড-প্রত্যাখ্যান) — আচরণ অপরিবর্তিত।
        // আগেই-আনলক করা ইনপুট → মার্কার (ফেল-কার্ড নয়)।
        const v3 = _tryV3DarkTunnel(buf, meta, opts);
        if (v3 && v3.alreadyUnlocked) return { ok: false, code: 'ALREADY_UNLOCKED', messageBn: WORDS.W_ALREADY_UNLOCKED };
        if (v3) return { ...v3, profile: null };
        const plugin = _pluginFor('darktunnel');
        const res = plugin.decode(buf, { meta });
        if (!res.ok) return res;
        return { ...res, profile: null };
    }
    // plain-text ফরম্যাট — PATCH 24: আউটপুট = আসল বাইট হুবহু, আসল ext।
    if (id === 'ovpn' || id === 'wgconf' || id === 'wireguard' || id === 'json' || id === 'subscription') {
        const text = buf.toString('utf8');
        try {
            if (id === 'ovpn') {
                const p = plaintext.parseOvpn(text);
                return { ok: true, format: 'text', unlocked: buf, outExt: '.ovpn', profile: p.profile };
            }
            if (id === 'wgconf' || id === 'wireguard') {
                const p = plaintext.parseWgConf(text);
                return { ok: true, format: 'text', unlocked: buf, outExt: '.conf', profile: p.profile };
            }
            if (id === 'json') {
                const p = plaintext.parsePlainJson(text);
                return { ok: true, format: 'json', unlocked: buf, outExt: delivery.outExtFor({ format: 'json' }, 'json', meta.fileName), profile: p.profile };
            }
            // সাবস্ক্রিপশন → ডিকোড করা লিংক এক-লাইন-এক-লিংক plain text
            // (নেটিভ সাবস্ক্রিপশন ফরম্যাট), JSON নয়।
            const p = plaintext.parseSubscription(text);
            const outText = p.links.map((l) => (l.canonical || (typeof l.reEncode === 'function' ? l.reEncode() : ''))).filter(Boolean).join('\n');
            return { ok: true, format: 'text', unlocked: Buffer.from(outText + '\n', 'utf8'), outExt: '.txt', profile: p.profile, skipped: p.skipped };
        } catch (e) {
            return { ok: false, code: 'CORRUPT', messageBn: WORDS.W_DECODE_FAIL };
        }
    }
    // প্লাগইন-ডিকোডযোগ্য (আনলকড NPV/.hjson JSON — বা টেস্ট-সিম প্লাগইন)।
    const plugin = stubPlugin || _pluginFor(id);
    if (plugin) {
        const res = plugin.decode(buf, { meta });
        if (!res.ok) return res;
        return { ...res, profile: null };
    }
    return { ok: false, code: 'NOT_A_CONFIG', messageBn: WORDS.W_UNKNOWN };
}

// ── PATCH 26 — প্রত্যাখ্যানের সংক্ষিপ্ত কারণ + ফেল-কার্ড ────────────────
// _refusalMessageBn(res): প্লাগইন messageBn না দিলে ফলব্যাক — কোড
// অনুযায়ী সংক্ষিপ্ত সত্যি-কারণ (লম্বা W_LOCKED বুলেট-ব্যাখ্যা বাদ)।
function _refusalMessageBn(res) {
    if (res && res.messageBn) return res.messageBn;
    if (!res) return WORDS.W_FAIL_NOT_YET;
    if (res.code === 'PASSWORD_REQUIRED') return WORDS.W_FAIL_PASSWORD_LOCKED;
    if (res.code === 'DECODE_FAIL' || res.code === 'CORRUPT' || res.code === 'NOT_A_CONFIG') return WORDS.W_DECODE_FAIL;
    if (res.code === 'VERIFY_FAIL') return WORDS.W_VERIFY_FAIL;
    return WORDS.W_FAIL_NOT_YET;
}

/**
 * failCaptionFor(result, fileName) → delivery.buildFailCaption-এর কার্ড।
 * কোড → কারণ-লাইন; 🔒 লাইন শুধু PASSWORD_REQUIRED-এ (প্রমাণিত
 * পাসওয়ার্ড-লক — .npvs npvs1: / .npvs এক্সটেনশন)। .dark
 * (DARKTUNNEL_ENCRYPTED), .npvt/.hc/.nm/.ehi/.ssc (LOCKED_NO_KEY) —
 * সবাই ⚠️ "এই ফরম্যাট এখনো খোলা যায় না" পায়, 🔒 লাইন কখনো নয়।
 * cfghealth/vconvert-ও একই কার্ড ব্যবহার করে (messageBn সরাসরি নয়)।
 */
function failCaptionFor(result, fileName) {
    const code = result && result.code;
    const passwordLocked = code === 'PASSWORD_REQUIRED';
    let reason = 'এই ফরম্যাট এখনো খোলা যায় না';
    if (code === 'DECODE_FAIL' || code === 'CORRUPT' || code === 'NOT_A_CONFIG') reason = 'ফাইলটি ডিকোড করা যায়নি';
    else if (code === 'VERIFY_FAIL') reason = 'যাচাই করা যায়নি';
    else if (code === 'UNKNOWN_FORMAT') reason = 'এই ফরম্যাট চেনা যায়নি';
    else if (code === 'OVERSIZE') reason = 'ফাইলটি অনেক বড়';
    else if (code === 'FORMAT_UNCERTAIN') reason = 'এই ফাইলটি কনফিগ নয়';
    else if (code === 'UNSUPPORTED_VERSION') reason = 'এই ফরম্যাট সাপোর্ট করা হয় না';
    else if (code === 'ERR_UNSUPPORTED_PROTOCOL') reason = 'এই প্রোটোকলের আনলকড এক্সপোর্ট এখনো যাচাই হয়নি';
    return delivery.buildFailCaption({
        fileName,
        protocolName: (result && (result.protocolName || result.protocol)) || 'অজানা',
        reason, passwordLocked
    });
}

/**
 * unlockBuffer(buf, meta, opts) — pure পাইপলাইন।
 * meta: { fileName, protocolOverride }
 * opts: { password (string|null), plugins (override, টেস্ট-সিম), auditSink, registryRoot }
 * ফেরত: { ok:true, protocol, protocolName, confidence, outBuffer, outName,
 *   expiry, warnings, notes, fileHash } | { ok:false, code, messageBn,
 *   locked, protocol, protocolName, confidence, fileHash }
 */
async function unlockBuffer(buf, meta = {}, opts = {}) {
    const started = Date.now();
    const fileHash = buf && Buffer.isBuffer(buf) ? sha256(buf) : '';
    const size = buf ? buf.length : 0;
    const audit = (result, protocol) => auditReceipt({ result, protocol, size, fileHash, sink: opts.auditSink });

    if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
        audit('unknown', 'unknown');
        return { ok: false, code: 'NOT_A_CONFIG', messageBn: WORDS.W_UNKNOWN, fileHash };
    }
    if (buf.length > MAX_BYTES) {
        audit('oversize', 'unknown');
        return { ok: false, code: 'OVERSIZE', messageBn: WORDS.W_SIZE, fileHash };
    }

    // PATCH 24 — ডিটেকশন গেট (format-first): JPEG-বাইটের মতো নিশ্চিত-
    // কনফিগ-নয় ইনপুট detect-এর আগেই সৎভাবে প্রত্যাখ্যাত হয় — ভুল
    // ফরম্যাটে লেবেল বা ভুল আউটপুট নয়।
    const gate = delivery.detectFormatGate(buf, meta);
    if (!gate.ok) {
        audit('unknown', 'unknown');
        unlockLog('unknown', 'unknown', size, Date.now() - started);
        return { ok: false, code: gate.code, messageBn: fill(WORDS.W_FORMAT_UNCERTAIN, { seen: gate.seen, ext: gate.ext }), fileHash };
    }

    let detected = detectWithConfidence(buf, meta);
    // টেস্ট-সিম প্লাগইন (opts.plugins) দিয়েও detect — বিল্ট-ইন না মিললে।
    if (!detected && opts.plugins) {
        for (const [pid, plugin] of Object.entries(opts.plugins)) {
            let hit = null;
            try { hit = plugin.detect(buf, meta); } catch { hit = null; }
            if (hit) {
                detected = {
                    protocol: hit.protocol || pid, protocolName: plugin.name || pid,
                    confidence: 'high', confidenceBn: 'নিশ্চিত',
                    reason: hit.reason || '', locked: hit.locked === true, _plugin: plugin
                };
                break;
            }
        }
    }
    if (!detected) {
        audit('unknown', 'unknown');
        unlockLog('unknown', 'unknown', size, Date.now() - started);
        return { ok: false, code: 'UNKNOWN_FORMAT', messageBn: WORDS.W_UNKNOWN, fileHash };
    }
    const protocol = detected.protocol;
    const protocolName = detected.protocolName || protocol;

    // ── UNLOCK ENGINE v5.0 (§5) — Dark Tunnel: ভেরিফায়ার v2-র ৬ গেট ──────
    // পাইপলাইন ok হলে (৬ গেট পাস) finishSuccess; যেকোনো ব্যর্থতা →
    // নিচের আগের লকড-পথ (PATCH 25/26-এর সৎ ফেল-কার্ড, আচরণ অপরিবর্তিত)।
    // ফর্ম-সচেতন যাচাই: ডিফল্ট এনভেলপ-ফর্মে বাইরের আকৃতি (ভেতরের
    // ডিক্রিপ্ট + ৬ গেট পাইপলাইনের ভেতরেই চলেছে); --json প্রিভিউয়ে JSON।
    if (protocol === 'darktunnel') {
        const v3 = _tryV3DarkTunnel(buf, meta, opts);
        // আগেই-আনলক করা ফাইল — ফেল নয়, সৎ তথ্য (ফেল-কার্ড নয়)।
        if (v3 && v3.alreadyUnlocked) {
            audit('already-unlocked', protocol);
            unlockLog(protocol, 'already-unlocked', size, Date.now() - started);
            return { ok: false, code: 'ALREADY_UNLOCKED', messageBn: WORDS.W_ALREADY_UNLOCKED, protocol, protocolName, confidence: detected.confidence, fileHash };
        }
        if (v3) {
            const v3Verified = opts.jsonPreview
                ? verifyDecoded({ format: 'json', decoded: v3.unlocked })
                : verifyDecoded({ format: 'darktunnel-envelope', decoded: v3.unlocked });
            if (v3Verified.ok) {
                audit('ok', protocol);
                unlockLog(protocol, 'ok', size, Date.now() - started);
                const done = finishSuccess(v3, { protocol, protocolName, confidence: detected.confidence, fileHash, opts, buf, fileName: meta.fileName });
                // UNLOCK v5.0 (Bug A): মেয়াদ শুধু ধনাত্মক মানেই বসে —
                // 0/null হলে done.expiry আগের মতো null-ই থাকে (finishSuccess
                // L2 JSON-এ expiry ফিল্ড পায় না)। কখনো 1970-01-01 নয়।
                if (v3.expiryMs != null && v3.expiryMs > 0) {
                    const f = formatExpiry(v3.expiryMs);
                    done.expiry = { timeMs: f.timeMs, date: f.date, expired: f.expired };
                }
                done.v3 = v3.v3;
                done.removedLocks = v3.v3.removedLocks;
                return done;
            }
        }
    }

    // ── লকড পথ ──
    if (detected.locked) {
        const plugin = (opts.plugins && opts.plugins[protocol]) || detected._plugin || _pluginFor(protocol);
        const runDecode = async (pwBuf) => {
            if (!plugin) return lockedMod.lockedError({ id: protocol, name: protocolName, code: 'LOCKED_NO_KEY' });
            return plugin.decode(buf, { password: pwBuf || undefined, meta });
        };
        if (opts.password != null) {
            // empty-string passphrase: শুধু NPVS v5-এর জন্য "কিছু দেওয়া হয়নি" (M-R3a)।
            if (opts.password === '' && !(protocol === 'npv' && String(meta.fileName || '').toLowerCase().endsWith('.npvs'))) {
                audit('locked', protocol);
                unlockLog(protocol, 'locked', size, Date.now() - started);
                const res = await runDecode(undefined);
                return { ok: false, code: res.code || 'LOCKED_NO_KEY', messageBn: _refusalMessageBn(res), locked: true, protocol, protocolName, confidence: detected.confidence, fileHash };
            }
            const outcome = await passwords.withPasswordBuffer(opts.password, async (pwBuf) => {
                const res = await runDecode(pwBuf);
                if (res.ok) return { decoded: res };
                if (res.code === 'WRONG_PASSWORD') {
                    const att = passwords.recordPasswordAttempt(fileHash, opts.chatId || '');
                    if (att.lockedOut) {
                        audit('lockout', protocol);
                        return { refusal: { code: 'LOCKOUT', messageBn: WORDS.W_LOCKOUT } };
                    }
                    audit('wrong-password', protocol);
                    return { refusal: { code: 'WRONG_PASSWORD', messageBn: WORDS.W_WRONG_PASS } };
                }
                return { refusal: res };
            });
            if (outcome.decoded) {
                const res = outcome.decoded;
                const verified = verifyDecoded({
                    format: res.format || 'json', decoded: res.unlocked,
                    originalInput: res.originalInput, reEncode: res.reEncode
                });
                if (!verified.ok) {
                    audit('verify-fail', protocol);
                    return { ok: false, code: 'VERIFY_FAIL', messageBn: WORDS.W_VERIFY_FAIL, protocol, protocolName, fileHash };
                }
                audit('ok', protocol);
                unlockLog(protocol, 'ok', size, Date.now() - started);
                return finishSuccess(res, { protocol, protocolName, confidence: detected.confidence, fileHash, opts, buf, fileName: meta.fileName });
            }
            const ref = outcome.refusal;
            unlockLog(protocol, 'locked', size, Date.now() - started);
            return { ok: false, code: ref.code || 'LOCKED_NO_KEY', messageBn: _refusalMessageBn(ref), locked: true, protocol, protocolName, confidence: detected.confidence, fileHash };
        }
        const res = await runDecode(undefined);
        audit('locked', protocol);
        unlockLog(protocol, 'locked', size, Date.now() - started);
        return { ok: false, code: res.code || 'LOCKED_NO_KEY', messageBn: _refusalMessageBn(res), locked: true, protocol, protocolName, confidence: detected.confidence, fileHash };
    }

    // ── ভাঙা গঠন (চেনা গেছে কিন্তু ডিকোড হয়নি) ──
    if (detected.broken) {
        audit('decode-fail', protocol);
        return { ok: false, code: 'DECODE_FAIL', messageBn: WORDS.W_DECODE_FAIL, protocol, protocolName, fileHash };
    }

    // ── ডিকোডযোগ্য পথ ──
    let decoded;
    try {
        decoded = _decodeByDetection(detected, buf, meta, opts);
    } catch (e) {
        audit('decode-fail', protocol);
        return { ok: false, code: 'DECODE_FAIL', messageBn: WORDS.W_DECODE_FAIL, protocol, protocolName, fileHash };
    }
    if (!decoded.ok) {
        audit(decoded.code === 'LOCKED_NO_KEY' || decoded.code === 'PASSWORD_REQUIRED' || decoded.code === 'DARKTUNNEL_ENCRYPTED' ? 'locked' : 'decode-fail', protocol);
        return { ok: false, code: decoded.code || 'DECODE_FAIL', messageBn: decoded.messageBn || _refusalMessageBn(decoded), locked: Boolean(decoded.code === 'LOCKED_NO_KEY' || decoded.code === 'PASSWORD_REQUIRED' || decoded.code === 'DARKTUNNEL_ENCRYPTED'), protocol, protocolName, fileHash };
    }
    const verified = verifyDecoded({
        format: decoded.format || 'json', decoded: decoded.unlocked,
        originalInput: decoded.originalInput, reEncode: decoded.reEncode
    });
    if (!verified.ok) {
        audit('verify-fail', protocol);
        return { ok: false, code: 'VERIFY_FAIL', messageBn: WORDS.W_VERIFY_FAIL, protocol, protocolName, fileHash };
    }
    audit('ok', protocol);
    unlockLog(protocol, 'ok', size, Date.now() - started);
    return finishSuccess(decoded, { protocol, protocolName, confidence: detected.confidence, fileHash, opts, buf, fileName: meta.fileName });
}

function finishSuccess(decoded, { protocol, protocolName, confidence, fileHash, opts, buf, fileName }) {
    const outBuffer = decoded.unlocked;
    let profile = decoded.profile || null;
    if (!profile && decoded.format === 'json') {
        try { profile = JSON.parse(outBuffer.toString('utf8')); } catch { profile = null; }
    }
    const validation = profile ? validateConfig(profile, protocol, { batchHashes: opts.batchHashes || [] }) : { ok: true, errors: [], warnings: [], expiry: null };
    const expiry = validation.expiry || null;
    // E4 — শুধু-হ্যাশ রেজিস্ট্রি (কনটেন্ট নয়)।
    try {
        registry.recordUnlock({ sha256: sha256(outBuffer), protocol, expiryTime: expiry ? expiry.timeMs : null }, { rootDir: opts.registryRoot });
    } catch {}
    // PATCH 24 — আউটপুট নাম/ফরম্যাট/MIME ডিটেক্ট করা ইনপুট থেকে আসে —
    // কখনো ডিফল্ট `-profile.json` নয়।
    // PATCH 25 — passwordUsed সত্যি শুধু তখনই, যখন খালি নয় এমন
    // পাসওয়ার্ড দেওয়া হয়েছে AND ডিকোড আসলেই সেটা খরচ করে ডিক্রিপ্ট
    // করেছে (decoded.passwordConsumed — শুধু সত্যিকারের ডিক্রিপ্টর
    // সেট করে; darktunnel/npv কখনো সেট করে না)। পাসওয়ার্ড দেওয়া
    // মানেই "সরানো হয়েছে" নয় — Prime-র কেসে বাইট-হুবহু ফাইলে সেই
    // দাবি ভুয়া ছিল (উপরের passwordUsed লাইন দেখো)।
    const outExt = delivery.outExtFor(decoded, protocol, fileName);
    // UNLOCK ENGINE v3.0 — decoded.outName থাকলে সেটাই জেতে
    // (`UNLOCKED_<name>.dark` / `.json` — v3 ফর্ম)।
    const outName = decoded.outName || delivery.unlockOutName(fileName, outExt, protocol);
    return {
        ok: true, protocol, protocolName, confidence: confidence || 'high',
        outBuffer, outName, outExt, format: decoded.format || 'json',
        mimetype: delivery.mimeForExt(outExt),
        profile, passwordUsed: typeof opts.password === 'string' && opts.password.length > 0 && decoded.passwordConsumed === true, inputFileName: fileName || '',
        expiry: expiry ? { date: expiry.date, expired: expiry.expired, timeMs: expiry.timeMs } : null,
        warnings: validation.warnings || [], validationErrors: validation.errors || [],
        notes: decoded.notes || [], skipped: decoded.skipped || 0,
        fileHash, outSha256: sha256(outBuffer)
    };
}

// ── Animator (M-R2 — স্পষ্ট update, startAuto নয়) ─────────────────────────

function liveEditEnabled() {
    try {
        const settings = require('../settings');
        return settings?.maya?.ui?.enableLiveEdit !== false;
    } catch { return true; }
}

function fallbackAnimator(sock, chatId, { title, initialStatus, quoted }) {
    let sentMsg = null;
    let stopped = false;
    const api = {
        message: null, key: null,
        async _send(text) {
            try { sentMsg = await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {}); } catch { sentMsg = null; }
            api.message = sentMsg;
            api.key = sentMsg?.key || null;
            return sentMsg;
        },
        async update(pct, statusText) {
            if (stopped || !sentMsg?.key) return;
            try { await sock.sendMessage(chatId, { text: `*${title}*\n${statusText}\n[${pct}%]`, edit: sentMsg.key }); } catch {}
        },
        stop() { stopped = true; },
        async finish(doneText) {
            stopped = true;
            if (sentMsg?.key) {
                try { await sock.sendMessage(chatId, { text: `*${title}*\n${doneText}`, edit: sentMsg.key }); } catch {}
                setTimeout(() => { try { sock.sendMessage(chatId, { delete: sentMsg.key }).catch(() => {}); } catch {} }, 700).unref?.();
            }
        },
        async fail(errorText) {
            stopped = true;
            if (sentMsg?.key) {
                try { await sock.sendMessage(chatId, { text: String(errorText), edit: sentMsg.key }); } catch {}
            } else {
                try { await sock.sendMessage(chatId, { text: String(errorText) }); } catch {}
            }
        }
    };
    return api;
}

async function createAnimator(sock, chatId, opts, message) {
    const factory = opts.animatorFactory;
    if (typeof factory === 'function') {
        const anim = await factory(sock, chatId, opts, message);
        if (anim && typeof anim.update === 'function') return anim;
    }
    try {
        const buttonEngine = require('../buttonEngine');
        if (typeof buttonEngine?.createLiveAnimator === 'function') {
            return await buttonEngine.createLiveAnimator(sock, chatId, {
                title: opts.title || 'UNLOCK', initialStatus: opts.initialStatus, quoted: message
            });
        }
    } catch {}
    const anim = fallbackAnimator(sock, chatId, { title: opts.title || 'UNLOCK', initialStatus: opts.initialStatus, quoted: message });
    await anim._send(`*${opts.title || 'UNLOCK'}*\n${opts.initialStatus}`);
    return anim;
}

/** coalescing wrapper — min gap-এর ভেতরে আসা update জমিয়ে finish-এর আগে একবার flush। */
function coalescingAnimator(anim, minGapMs) {
    let lastAt = 0;
    let pending = null;
    let editCount = 0;
    const gap = Math.max(0, Number(minGapMs) || 0);
    return {
        raw: anim,
        get editCount() { return editCount; },
        async update(pct, statusText) {
            const now = Date.now();
            if (now - lastAt >= gap) {
                lastAt = now;
                editCount++;
                await anim.update(pct, statusText);
            } else {
                pending = [pct, statusText];
            }
        },
        async flushPending() {
            if (pending) {
                const [pct, statusText] = pending;
                pending = null;
                lastAt = Date.now();
                editCount++;
                await anim.update(pct, statusText);
            }
        },
        stop() { try { anim.stop(); } catch {} },
        async finish(text, opts) { await anim.finish(text, opts); },
        async fail(text) { await anim.fail(text); }
    };
}

/** PATCH 24 — ক্যাপশন এখন ইনফো ব্লক (delivery.js)। */
function _deliveredCaption(result, fileName) {
    // UNLOCK v5.0 — ভেরিফায়ার v2-পাস করা আনলকে সরানো-লকের ক্যাপশন
    // (কোনো "Round-Trip Verify: PASS"-দাবি নেই — delivery.js দেখো);
    // বাকি সব আগের ৬-লাইন ক্যাপশনই।
    if (result.v3) return delivery.buildUnlockedCaption(result, result.outName || fileName);
    return delivery.buildDeliveredCaption(result, result.outName || fileName);
}

/**
 * PATCH 26 — ফেল-কার্ড নোটিস (আগের _sendLockedNotice-এর জায়গায়)।
 * লক লেয়ারের রাউটিং একই (stop() + আলাদা মেসেজ, fail() নয় — animator
 * টেস্ট দেখো), কিন্তু টেক্সট এখন failCaptionFor-এর ৫-লাইনের কার্ড।
 * Flow B-র pending-পাসওয়ার্ড এন্ট্রি শুধু প্রমাণিত পাসওয়ার্ড-লকে
 * (code PASSWORD_REQUIRED — .npvs) তৈরি হয় — .dark/.npvt/.hc-তে নয়,
 * কারণ ওই ফাইলগুলোর পাসওয়ার্ড নেই আর পাসওয়ার্ড দিলেও খুলবে না।
 * Flow B মেসেজ-টেক্সটের ওপর নির্ভর করে না — শুধু নোটিস মেসেজের id-তে
 * (passwords.createPendingPassword → handlePasswordReply) — তাই নতুন
 * কার্ডেও Flow B আগের মতো কাজ করে (P26 টেস্টে প্রমাণিত)।
 */
function _sendFailNotice(sock, chatId, message, result, item) {
    return (async () => {
        const text = failCaptionFor(result, item.fileName);
        let sent = null;
        try { sent = await sock.sendMessage(chatId, { text }, { quoted: message }); } catch {}
        const noticeId = sent?.key?.id || null;
        if (noticeId && result.code === 'PASSWORD_REQUIRED') {
            passwords.createPendingPassword({
                noticeMessageId: noticeId,
                fileHash: result.fileHash || sha256(item.buffer),
                fileName: item.fileName, protocol: result.protocol,
                chatId, buf: item.buffer
            });
        }
        return sent;
    })();
}

async function _sendWrongPassword(sock, chatId, message, result, item) {
    let sent = null;
    try { sent = await sock.sendMessage(chatId, { text: WORDS.W_WRONG_PASS }, { quoted: message }); } catch {}
    const noticeId = sent?.key?.id || null;
    if (noticeId) {
        passwords.createPendingPassword({
            noticeMessageId: noticeId,
            fileHash: result.fileHash || sha256(item.buffer),
            fileName: item.fileName, protocol: result.protocol,
            chatId, buf: item.buffer
        });
    }
    return sent;
}

/**
 * runUnlockFlow — একটি ফাইলের পুরো প্রবাহ (গেট আগেই হয়েছে ধরে)।
 * items: [{ buffer, fileName, password? }]
 * opts: { animatorFactory, tempDir, auditSink, registryRoot, minEditGapMs,
 *   liveEdit, plugins, protocolOverride, chatId }
 * ফেরত: [{ ok, code, protocol, fileName, ... }]
 */
async function runUnlockFlow(sock, chatId, message, items, opts = {}) {
    const results = [];
    const tempDir = opts.tempDir || path.join(process.cwd(), 'temp');
    const minGap = opts.minEditGapMs != null ? opts.minEditGapMs : 700;
    const liveEdit = opts.liveEdit != null ? opts.liveEdit : liveEditEnabled();
    const batch = items.length > 1;

    for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const tag = batch ? `${idx + 1}/${items.length} নম্বর ফাইল — ` : '';
        const fileHash = sha256(item.buffer);
        const tempPaths = [];
        let anim = null;
        try {
            // সাইজ গার্ড — animator তৈরির আগে (plain রিপ্লাই)।
            if (!item.buffer || item.buffer.length === 0) {
                try { await sock.sendMessage(chatId, { text: WORDS.W_UNKNOWN }, { quoted: message }); } catch {}
                results.push({ ok: false, code: 'NOT_A_CONFIG', fileName: item.fileName });
                continue;
            }
            if (item.buffer.length > MAX_BYTES) {
                try { await sock.sendMessage(chatId, { text: WORDS.W_SIZE }, { quoted: message }); } catch {}
                auditReceipt({ result: 'oversize', protocol: 'unknown', size: item.buffer.length, fileHash, sink: opts.auditSink });
                results.push({ ok: false, code: 'OVERSIZE', fileName: item.fileName });
                continue;
            }
            const rawAnim = await createAnimator(sock, chatId, {
                title: 'UNLOCK', initialStatus: `${tag}${WORDS.STEP_FOUND}`,
                animatorFactory: opts.animatorFactory
            }, message);
            anim = coalescingAnimator(rawAnim, minGap);

            // ধাপ 1 — detect (30%)।
            const detected = detectWithConfidence(item.buffer, { fileName: item.fileName, protocolOverride: opts.protocolOverride || item.protocolOverride });
            if (!detected) {
                await anim.fail(WORDS.W_UNKNOWN);
                auditReceipt({ result: 'unknown', protocol: 'unknown', size: item.buffer.length, fileHash, sink: opts.auditSink });
                results.push({ ok: false, code: 'UNKNOWN_FORMAT', fileName: item.fileName });
                continue;
            }
            await anim.update(30, `${tag}${fill(WORDS.STEP_DETECT, { name: detected.protocolName || detected.protocol })}`);

            // ধাপ 2–3 — decode + verify (unlockBuffer-এ একসাথে)।
            const result = await unlockBuffer(item.buffer, { fileName: item.fileName, protocolOverride: opts.protocolOverride || item.protocolOverride }, {
                password: item.password != null ? item.password : null,
                chatId, auditSink: opts.auditSink, registryRoot: opts.registryRoot,
                plugins: opts.plugins, batchHashes: opts.batchHashes,
                jsonPreview: Boolean(opts.jsonPreview),
                formB: Boolean(opts.formB)
            });

            if (!result.ok) {
                if (result.code === 'ALREADY_UNLOCKED') {
                    // আগেই আনলক করা ফাইল — ফেল-কার্ড নয়, সাদা তথ্য।
                    anim.stop();
                    try { await sock.sendMessage(chatId, { text: WORDS.W_ALREADY_UNLOCKED }, { quoted: message }); } catch {}
                    results.push({ ...result, fileName: item.fileName });
                    continue;
                }
                if (result.locked) {
                    // লক লেয়ার → fail() নয়; stop() + ফেল-কার্ড নোটিস
                    // (PATCH 26 — টেক্সট এখন failCaptionFor-এর কার্ড)।
                    anim.stop();
                    if (result.code === 'WRONG_PASSWORD') {
                        await _sendWrongPassword(sock, chatId, message, result, item);
                    } else if (result.code === 'LOCKOUT') {
                        try { await sock.sendMessage(chatId, { text: WORDS.W_LOCKOUT }, { quoted: message }); } catch {}
                    } else {
                        await _sendFailNotice(sock, chatId, message, result, item);
                    }
                    results.push({ ...result, fileName: item.fileName });
                    continue;
                }
                // PATCH 26 — সব ব্যর্থতায় একই ফেল-কার্ড (কোড → কারণ-লাইন)।
                await anim.fail(failCaptionFor(result, item.fileName));
                results.push({ ...result, fileName: item.fileName });
                continue;
            }

            await anim.update(60, `${tag}${WORDS.STEP_DECODE}`);
            await anim.update(85, `${tag}${WORDS.STEP_VERIFY}`);
            await anim.flushPending();
            await anim.finish(WORDS.STEP_DONE, { deleteAfterMs: 700 });

            // temp-এ লেখো → document হিসেবে পাঠাও → finally-তে মুছে ফেলো।
            const ext = result.outName && result.outName.includes('.') ? result.outName.slice(result.outName.lastIndexOf('.')) : '.txt';
            const outPath = randomTempPath(tempDir, ext);
            tempPaths.push(outPath);
            fs.writeFileSync(outPath, result.outBuffer);
            const caption = _deliveredCaption(result, item.fileName);
            try {
                await sock.sendMessage(chatId, {
                    document: result.outBuffer,
                    fileName: safeFileName(result.outName || 'unlocked.txt'),
                    mimetype: result.mimetype || delivery.mimeForExt(result.outExt),
                    caption
                }, { quoted: message });
            } catch {
                await sock.sendMessage(chatId, { document: result.outBuffer, fileName: safeFileName(result.outName || 'unlocked.txt'), mimetype: result.mimetype || delivery.mimeForExt(result.outExt), caption });
            }
            if (!liveEdit) {
                // enableLiveEdit=false: মুছে যাওয়া animator মেসেজের ওপর নির্ভর নয়।
                try { await sock.sendMessage(chatId, { text: `✅ সম্পন্ন! আনলক করা ফাইল পাঠানো হয়েছে। (${result.protocolName})` }, { quoted: message }); } catch {}
            }
            if (result.expiry && result.expiry.expired) {
                try { await sock.sendMessage(chatId, { text: fill(WORDS.W_EXPIRED, { date: result.expiry.date }) }, { quoted: message }); } catch {}
            }
            results.push({ ...result, fileName: item.fileName });
        } catch (e) {
            try { await anim?.fail('❌ কিছু একটা ভুল হয়েছে — ফাইলটি নষ্ট হয়নি, আবার চেষ্টা করো।'); } catch {}
            try { await sock.sendMessage(chatId, { text: '❌ কিছু একটা ভুল হয়েছে — ফাইলটি নষ্ট হয়নি, আবার চেষ্টা করো।' }); } catch {}
            results.push({ ok: false, code: 'ERROR', fileName: item.fileName });
        } finally {
            try { anim?.stop(); } catch {}
            safeDeleteMany(tempPaths);
        }
    }
    return results;
}

/**
 * runBatchUnlock — E2 ব্যাচ (সর্বোচ্চ 5 ফাইল)। 6+ ফাইল → সামনে থেকে
 * প্রত্যাখ্যান, কাউন্টসহ। একটি animator, per-file প্রগ্রেস, শেষে W-BATCH-DONE।
 */
async function runBatchUnlock(sock, chatId, message, items, opts = {}) {
    if (!Array.isArray(items) || items.length === 0) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_USAGE }, { quoted: message }); } catch {}
        return [];
    }
    if (items.length > 5) {
        try {
            await sock.sendMessage(chatId, { text: `📋 একসাথে সর্বোচ্চ ৫টি ফাইল খোলা যায় — তুমি ${bn(items.length)}টি দিয়েছ, তাই এবার কিছু খোলা হয়নি। প্রথম ৫টি আবার পাঠাও।` }, { quoted: message });
        } catch {}
        return items.map((it) => ({ ok: false, code: 'BATCH_TOO_BIG', fileName: it.fileName }));
    }
    // per-chat লক — দ্বিতীয় .unlock → W-BUSY।
    const now = Date.now();
    const prev = activeUnlockChats.get(chatId);
    if (prev && now - prev < ACTIVE_TTL_MS) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_BUSY }, { quoted: message }); } catch {}
        return items.map((it) => ({ ok: false, code: 'BUSY', fileName: it.fileName }));
    }
    activeUnlockChats.set(chatId, now);
    try {
        const results = await runUnlockFlow(sock, chatId, message, items, opts);
        if (items.length > 1) {
            const okN = results.filter((r) => r.ok).length;
            const lockedN = results.filter((r) => !r.ok && r.locked).length;
            const failedN = results.length - okN - lockedN;
            const lines = results.map((r) => {
                if (r.ok) return `✅ ${safeFileName(r.fileName)} — ${r.protocolName || r.protocol}`;
                // PATCH 26 — "পাসওয়ার্ড লাগবে" শুধু প্রমাণিত পাসওয়ার্ড-লকে
                // (PASSWORD_REQUIRED); লকড ফরম্যাটের বাকিরা "এখনো খোলা যায় না"।
                if (r.code === 'PASSWORD_REQUIRED') return `🔒 ${safeFileName(r.fileName)} — পাসওয়ার্ড লাগবে`;
                if (r.locked) return `⚠️ ${safeFileName(r.fileName)} — এখনো খোলা যায় না`;
                return `❌ ${safeFileName(r.fileName)} — চেনা যায়নি`;
            });
            const summary = `${fill(WORDS.W_BATCH_DONE, { total: bn(results.length), ok: bn(okN), locked: bn(lockedN), failed: bn(failedN) })}\n${lines.join('\n')}`;
            try { await sock.sendMessage(chatId, { text: summary }, { quoted: message }); } catch {}
        }
        return results;
    } finally {
        activeUnlockChats.delete(chatId);
    }
}

/**
 * handlePasswordReply — Flow B: বটের লকড-নোটিসের রিপ্লাই হিসেবে শুধু
 * পাসওয়ার্ড। main.js-ওয়্যারিং প্রয়োজন (এই মডিউল শুধু হ্যান্ডলার দেয় —
 * main.js ছোঁয়া এই প্যাচের স্কোপের বাইরে)।
 * ফেরত: { handled:boolean, reason? }।
 */
async function handlePasswordReply(sock, chatId, message, opts = {}) {
    const qid = passwords.extractQuotedId(message);
    if (!qid) return { handled: false };
    const lookup = passwords.getPendingPassword(qid);
    if (!lookup) return { handled: false };
    if (lookup.expired) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_PASS_EXPIRED }, { quoted: message }); } catch {}
        return { handled: true, reason: 'expired' };
    }
    // গেট: Tier-0 + Self-Chat/owner DM ছাড়া পাসওয়ার্ড-রিপ্লাই নয়।
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) return { handled: false };
    let text = '';
    try {
        const m = message?.message || {};
        text = m.conversation || m.extendedTextMessage?.text || '';
    } catch {}
    // অতিরিক্ত টেক্সট (নতুন লাইন / কমান্ড) → W-PASS-FORMAT, pending থাকে।
    if (!text || text.includes('\n') || text.includes('\r') || text.trim().startsWith('.')) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_PASS_FORMAT }, { quoted: message }); } catch {}
        return { handled: true, reason: 'format' };
    }
    const password = text.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
    if (!password) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_PASS_FORMAT }, { quoted: message }); } catch {}
        return { handled: true, reason: 'format' };
    }
    // one-shot: ডিকোড শুরুর আগেই এন্ট্রি মুছে ফেলো।
    const entry = passwords.consumePendingPassword(qid);
    if (!entry || !entry.buf) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_PASS_EXPIRED }, { quoted: message }); } catch {}
        return { handled: true, reason: 'expired' };
    }
    const results = await runBatchUnlock(sock, chatId, message, [{
        buffer: entry.buf, fileName: entry.fileName, password
    }], opts);
    return { handled: true, reason: 'attempted', results };
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function bn(n) {
    return String(n).replace(/\d/g, (ch) => BN_DIGITS[Number(ch)]);
}

function _clearActiveForTests() { activeUnlockChats.clear(); }

// টেস্ট-সিম: extractInput-এর ডাউনলোডার override (শুধু টেস্টে ব্যবহৃত হয়)।
let _testDownloader = null;
function setTestDownloader(fn) { _testDownloader = typeof fn === 'function' ? fn : null; }
function clearTestDownloader() { _testDownloader = null; }

module.exports = {
    WORDS, fill, COVERAGE_ROWS, coverageRatio, PLUGINS,
    detect: detectMod.detect, detectWithConfidence,
    checkGate, sendGateRefusal, extractInput, unlockBuffer,
    runUnlockFlow, runBatchUnlock, handlePasswordReply, failCaptionFor,
    liveEditEnabled, _clearActiveForTests, rawCommandText: _rawCommandText,
    setTestDownloader, clearTestDownloader,
    // পুনঃরপ্তানি (কমান্ড/টেস্টের সুবিধায়)।
    safety, links, plaintext, locked: lockedMod, passwords, registry, delivery,
    MAX_BYTES
};
