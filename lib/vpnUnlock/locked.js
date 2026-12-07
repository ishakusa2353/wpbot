'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/locked.js — লকড-ফরম্যাট ডিটেক্টর + সৎ-এরর ক্যাটালগ।
 * ডিকোড নেই — শুধু শনাক্ত + সৎ প্রত্যাখ্যান। কখনো ভুয়া ডিকোড নয়।
 */
const { WORDS, fill } = require('./words');

// এক্সটেনশন → প্রোটোকল/প্লাগইন id + Phase-1 রায়।
const LOCKED_EXTS = Object.freeze({
    '.dark': { id: 'darktunnel', name: 'Dark Tunnel', code: 'LOCKED_NO_KEY' },
    '.darl': { id: 'darktunnel', name: 'Dark Tunnel', code: 'LOCKED_NO_KEY' },
    '.dt': { id: 'darktunnel', name: 'Dark Tunnel', code: 'LOCKED_NO_KEY' },
    '.npvt': { id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY' },
    '.npv': { id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY' },
    '.npv4': { id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY' },
    '.inpv': { id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY' },
    '.npvs': { id: 'npv', name: 'NPV Tunnel', code: 'PASSWORD_REQUIRED' },
    '.hc': { id: 'httpcustom', name: 'HTTP Custom', code: 'LOCKED_NO_KEY' },
    '.hjson': { id: 'httpcustom', name: 'HTTP Custom', code: 'LOCKED_NO_KEY' },
    '.nm': { id: 'netmod', name: 'NetMod', code: 'LOCKED_NO_KEY' },
    '.hat': { id: 'hatunnel', name: 'HA Tunnel Plus', code: 'UNSUPPORTED_VERSION' },
    '.tnl': { id: 'tlstunnel', name: 'TLS Tunnel', code: 'UNSUPPORTED_VERSION' },
    '.tls': { id: 'tlstunnel', name: 'TLS Tunnel', code: 'UNSUPPORTED_VERSION' },
    '.epro': { id: 'eproxy', name: 'eProxy', code: 'UNSUPPORTED_VERSION' },
    '.ehi': { id: 'ehi', name: 'HTTP Injector', code: 'LOCKED_NO_KEY' },
    '.ssc': { id: 'ssc', name: 'SSC Custom', code: 'LOCKED_NO_KEY' }
});

// পাবলিক spec নেই — W-UNSUPPORTED বার্তা পায় এমন প্রোটোকল।
const UNSUPPORTED_IDS = new Set(['hatunnel', 'tlstunnel', 'eproxy']);

function extOf(fileName) {
    const base = String(fileName || '').toLowerCase();
    const idx = base.lastIndexOf('.');
    return idx >= 0 ? base.slice(idx) : '';
}

/** বাফার কি opaque (high-entropy / non-UTF8)? লকড-হিউরিস্টিকের অংশ। */
function looksOpaque(buf) {
    if (!buf || buf.length === 0) return false;
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    let nonUtf8 = 0;
    let nul = 0;
    for (let i = 0; i < sample.length; i++) {
        if (sample[i] === 0) nul++;
        if (sample[i] > 0x7f) nonUtf8++;
    }
    if (nul > 0) return true;
    // 25%+ high-byte → binary/opaque (UTF-8 টেক্সটে এত হয় না, ছোট স্যাম্পলে)।
    if (sample.length >= 64 && nonUtf8 / sample.length > 0.25) return true;
    return false;
}

/**
 * detectLocked(buf, meta) → { protocol, id, name, code, confidence, reason } | null
 * শুধু এক্সটেনশন + opacity + magic-হেডার (NPVT1/NPVTSUB1/npvs1:)।
 */
function detectLocked(buf, meta = {}) {
    const ext = extOf(meta.fileName || '');
    const entry = LOCKED_EXTS[ext];
    const head = buf && buf.length >= 4 ? buf.subarray(0, 16).toString('latin1') : '';
    const textHead = buf ? buf.subarray(0, 64).toString('utf8') : '';
    // NPVT1 / NPVTSUB1 magic হেডার — এক্সটেনশন ছাড়াও শনাক্ত।
    // high = হেডার + এক্সটেনশন মিল; medium = হেডার মেলে, এক্সটেনশন নেই/ভুল।
    if (head.startsWith('NPVT1') || head.startsWith('NPVTSUB1')) {
        const extMatch = ['.npvt', '.npv', '.npv4', '.inpv'].includes(ext);
        return { protocol: 'npv', id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY', confidence: extMatch ? 'high' : 'medium', reason: 'NPVT1 হেডার' };
    }
    if (textHead.startsWith('npvs1:')) {
        return { protocol: 'npv', id: 'npv', name: 'NPV Tunnel', code: 'PASSWORD_REQUIRED', confidence: ext === '.npvs' ? 'high' : 'medium', reason: 'npvs1: হেডার' };
    }
    if (!entry) return null;
    // এক্সটেনশন মিলেছে — কিন্তু ভেতরে plain JSON/.ovpn থাকলে সেটা আনলকড কপি।
    if (buf && buf.length > 0 && !looksOpaque(buf)) {
        const t = buf.toString('utf8').trim();
        if (t.startsWith('NPVO1') || t.startsWith('{') || /^client\b/m.test(t) || /^\[Interface\]/m.test(t)) return null;
    }
    // শুধু এক্সটেনশন, হেডার অস্পষ্ট → low (E1)।
    return {
        protocol: entry.id, id: entry.id, name: entry.name, code: entry.code,
        confidence: 'low',
        reason: 'শুধু লকড এক্সটেনশন'
    };
}

/** লকড-ফরম্যাটের সৎ এরর — user মেসেজে কখনো ভ্যালু নয়।
 * PATCH 26 — messageBn এখন সংক্ষিপ্ত সত্যি-কারণ: PASSWORD_REQUIRED
 * (প্রমাণিত পাসওয়ার্ড-লক) হলে W_FAIL_PASSWORD_LOCKED, বাকি সব লকড
 * (W_LOCKED) বাদ — user-মুখী কার্ড বানায় delivery.buildFailCaption। */
function lockedError(info) {
    if (!info) return { ok: false, code: 'NOT_A_CONFIG', messageBn: WORDS.W_UNKNOWN };
    if (UNSUPPORTED_IDS.has(info.id)) {
        return { ok: false, code: info.code || 'UNSUPPORTED_VERSION', messageBn: fill(WORDS.W_UNSUPPORTED, { name: info.name }) };
    }
    if (info.code === 'PASSWORD_REQUIRED' || info.code === 'LOCKED_NO_KEY') {
        return { ok: false, code: info.code, messageBn: info.code === 'PASSWORD_REQUIRED' ? WORDS.W_FAIL_PASSWORD_LOCKED : WORDS.W_FAIL_NOT_YET };
    }
    return { ok: false, code: info.code || 'LOCKED_NO_KEY', messageBn: WORDS.W_FAIL_NOT_YET };
}

module.exports = { LOCKED_EXTS, UNSUPPORTED_IDS, extOf, looksOpaque, detectLocked, lockedError };
