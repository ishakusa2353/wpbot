'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1) + PATCH 24.
 * lib/vpnUnlock/plugins/npv.js — কমন প্লাগইন ইন্টারফেস:
 * { id, name, exts, schemes, status, detect(buf, meta), decode(buf, opts) }.
 * decode → {ok:true, format, unlocked:Buffer, outExt, notes[]} |
 *          {ok:false, code, messageBn}. কখনো ভুয়া ডিকোড নয়।
 *
 * PATCH 24 — ফরম্যাট-সংরক্ষণ:
 *  - আনলকড NPV JSON → আসল বাইট হুবহু, আসল এক্সটেনশন (.npvt/.hjson)।
 *  - NPVO1 টেক্সট এক্সপোর্ট (`.npvs`): `NPVO1` + JSON, string ভ্যালু
 *    `npvs1:<base64>`। ডিকোড করে প্রতি ভ্যালুর round-trip যাচাই
 *    (re-encode == আসল টোকেন) হলে আউটপুট = আসল বাইট হুবহু, `.npvs`।
 *    round-trip প্রমাণ না হলে প্রত্যাখ্যান — অনুমানে ফাইল নয়।
 *  - লকড বাইনারি (NPVT1 / NPVS v5): ডিকোড নেই — BLOCKED/UNKNOWN
 *    (NPVT1 whitebox SPN এনকোডার প্রকাশ্যে নেই; NPVS v5 AppKey-বাঁধা
 *    ChaCha20-Poly1305, creator-র AppKey ছাড়া পুনর্গঠন অসম্ভব)।
 */
const locked = require('../locked');
const plaintext = require('../plaintext');

const { extOf } = locked;

/** NPVO1 টেক্সট ডিকোড → { values, reEncode } বা throw (code-সহ)। */
function decodeNpvo1(text) {
    const src = String(text || '').trim();
    if (!src.startsWith('NPVO1')) {
        const e = new Error('NOT_NPVO1');
        e.code = 'NOT_NPVO1';
        throw e;
    }
    let parsed;
    try { parsed = JSON.parse(src.slice('NPVO1'.length)); }
    catch {
        const e = new Error('BAD_JSON');
        e.code = 'BAD_JSON';
        throw e;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        const e = new Error('BAD_SHAPE');
        e.code = 'BAD_SHAPE';
        throw e;
    }
    const values = {};
    for (const [k, v] of Object.entries(parsed)) {
        if (typeof v !== 'string') { values[k] = v; continue; }
        if (!v.startsWith('npvs1:')) {
            const e = new Error('BAD_VALUE');
            e.code = 'BAD_VALUE';
            throw e;
        }
        let plain;
        try { plain = Buffer.from(v.slice('npvs1:'.length), 'base64').toString('utf8'); }
        catch {
            const e = new Error('BAD_B64');
            e.code = 'BAD_B64';
            throw e;
        }
        // round-trip: আবার এনকোড করলে আসল টোকেনের সমান হতেই হবে।
        if (`npvs1:${Buffer.from(plain, 'utf8').toString('base64')}` !== v) {
            const e = new Error('ROUNDTRIP');
            e.code = 'ROUNDTRIP';
            throw e;
        }
        values[k] = plain;
    }
    return {
        values,
        reEncode: () => {
            const out = {};
            for (const [k, v] of Object.entries(values)) {
                out[k] = typeof v === 'string' ? `npvs1:${Buffer.from(v, 'utf8').toString('base64')}` : v;
            }
            return `NPVO1${JSON.stringify(out)}`;
        }
    };
}

/** আনলকড NPV JSON শেপ — post-decode নিশ্চিতকরণের চিহ্ন (pre-detection নয়)। */
function looksLikeNpvJson(p) {
    if (!p || typeof p !== 'object') return false;
    if (p.payload !== undefined || p.proxy !== undefined || p.sshField !== undefined
        || p.expiryTime !== undefined || p.blockedByPassword !== undefined) return true;
    if (p.sshConfig !== undefined || p.lockConfig !== undefined) return true;
    if (p.type === 'SSH' && p.name !== undefined && p.address !== undefined) return true;
    return false;
}

const PLUGIN = {
    id: 'npv',
    name: 'NPV Tunnel',
    exts: ['.npvt', '.npv', '.npv4', '.npvs', '.inpv'],
    schemes: [],
    status: 'locked-needs-key',
    detect(buf, meta = {}) {
        const hit = locked.detectLocked(buf, meta);
        if (hit && hit.id === 'npv') return { protocol: 'npv', confidence: hit.confidence === 'high' ? 0.95 : hit.confidence === 'medium' ? 0.6 : 0.3, locked: true, version: hit.reason, reason: hit.reason };
        if (buf && buf.length > 0 && !locked.looksOpaque(buf)) {
            const t = buf.toString('utf8').trim();
            // NPVO1 টেক্সট এক্সপোর্ট — আনলকড (round-trip যাচাই decode-এ)।
            if (t.startsWith('NPVO1')) {
                const ext = extOf(meta.fileName || '');
                return { protocol: 'npv', confidence: ext === '.npvs' ? 0.95 : 0.6, locked: false, reason: 'NPVO1 টেক্সট এক্সপোর্ট' };
            }
            // আনলকড NPV JSON প্রোফাইল (plain-text এক্সপোর্ট)।
            if (t.startsWith('{')) {
                try {
                    const p = JSON.parse(t);
                    if (looksLikeNpvJson(p)) {
                        return { protocol: 'npv', confidence: 0.6, locked: false, reason: 'আনলকড NPV JSON' };
                    }
                } catch {}
            }
        }
        return null;
    },
    decode(buf, opts = {}) {
        const meta = opts.meta || {};
        const inputExt = extOf(meta.fileName || '');
        const keepExt = ['.npvt', '.npv', '.npv4', '.inpv', '.npvs', '.hjson', '.json'].includes(inputExt) ? inputExt : '.json';
        if (buf && buf.length > 0 && !locked.looksOpaque(buf)) {
            const t = buf.toString('utf8').trim();
            // NPVO1 — ডিকোড + round-trip যাচাই, আউটপুট আসল বাইট হুবহু।
            if (t.startsWith('NPVO1')) {
                try {
                    const d = decodeNpvo1(t);
                    return { ok: true, format: 'npvo1', unlocked: buf, outExt: '.npvs', profile: d.values, notes: ['NPVO1: প্রতি ভ্যালুর round-trip যাচাই হয়েছে'] };
                } catch {
                    return { ok: false, code: 'CORRUPT', messageBn: require('../words').WORDS.W_DECODE_FAIL };
                }
            }
            // আনলকড JSON → যেমন আছে তেমন, আসল এক্সটেনশন (শেপ যাচাই index-এ verify করে)।
            if (t.startsWith('{')) {
                try {
                    const p = plaintext.parsePlainJson(t);
                    return { ok: true, format: 'json', unlocked: buf, outExt: keepExt, profile: p.profile, notes: [] };
                } catch (e) {
                    return { ok: false, code: 'CORRUPT', messageBn: require('../words').WORDS.W_DECODE_FAIL };
                }
            }
        }
        // লকড বাইনারি — Phase 1-এ ডিকোড নেই (Phase 2A গেট বাকি)।
        const hit = locked.detectLocked(buf, opts.meta || {});
        const info = hit || { id: 'npv', name: 'NPV Tunnel', code: 'LOCKED_NO_KEY' };
        // .npvs v5: empty-string passphrase মানে "কিছু দেওয়া হয়নি" (M-R3a)।
        void opts.password;
        return locked.lockedError(info);
    }
};
module.exports = PLUGIN;
module.exports.decodeNpvo1 = decodeNpvo1;
module.exports.looksLikeNpvJson = looksLikeNpvJson;
