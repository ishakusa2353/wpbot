'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/detector.js — বাইনারি-ফরম্যাট প্রোবার।
 *
 * বিদ্যমান detect.js-এর detectWithConfidence()-এর উপর ভিত্তি করে —
 * ডুপ্লিকেট ডিটেকশন-লজিক নয়, শুধু v3 ফরম্যাট-নামে ম্যাপিং।
 * format: 'darktunnel-link' | 'darktunnel-file' | 'npvt' | 'npvs' |
 *         'hc' | 'nm' | 'uri-link' | 'unknown'।
 * shannonEntropy() ডায়াগনস্টিক মাত্র — কোনো গেট নয়।
 */
const detect = require('./detect');
const links = require('./links');
const locked = require('./locked');

const URI_SCHEMES = new Set(['vmess', 'vless', 'trojan', 'ss', 'socks', 'socks5', 'wireguard', 'wg']);
const VERSION_RE = /^\d+(\.\d+)*$/;

function tryB64urlJson(text) {
    try {
        const parsed = JSON.parse(links.b64urlDecode(String(text)).toString('utf8'));
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function cleanVersion(v) {
    if (typeof v === 'string' && VERSION_RE.test(v.trim())) return v.trim();
    return undefined;
}

/**
 * detectFormat(buf, meta) → { format, confidence, reason, version? }
 * confidence: 'high' | 'medium' | 'low' (detect.js-এর লেবেল)।
 */
function detectFormat(buf, meta = {}) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
        return { format: 'unknown', confidence: 'low', reason: 'empty or non-buffer input' };
    }
    const text = detect.isProbablyText(buf) ? buf.toString('utf8').trim() : '';

    // darktunnel:// প্রিফিক্স → লিংক।
    if (text.startsWith('darktunnel://')) {
        return { format: 'darktunnel-link', confidence: 'high', reason: 'darktunnel:// prefix' };
    }
    // b64url-JSON পার্স করে encryptedLockedConfig কী থাকলে → dark ফাইল।
    if (text) {
        const parsed = tryB64urlJson(text);
        if (parsed && typeof parsed.encryptedLockedConfig === 'string') {
            return { format: 'darktunnel-file', confidence: 'high', reason: 'base64url JSON with encryptedLockedConfig' };
        }
    }
    // npvs1: প্রিফিক্স → npvs (একক এনক্রিপ্টেড ভ্যালু)।
    if (text.startsWith('npvs1:')) {
        return { format: 'npvs', confidence: 'high', reason: 'npvs1: prefix' };
    }
    // NPVO1 টেক্সট এক্সপোর্ট → npvs (npv প্লাগইনের NPVO1 পথ)।
    if (text.startsWith('NPVO1')) {
        return { format: 'npvs', confidence: 'medium', reason: 'NPVO1 text export' };
    }
    // vmess/vless/trojan/ss/socks/wireguard লিংক → uri-link।
    if (text) {
        const scheme = links.detectLinkScheme(text);
        if (scheme && URI_SCHEMES.has(scheme)) {
            return { format: 'uri-link', confidence: 'high', reason: `${scheme}:// link` };
        }
    }

    // বাকি .npvt/.hc/.nm/.dark → detect.js-এর ফল (প্লাগইন + locked ফলব্যাক)।
    const hit = detect.detectWithConfidence(buf, meta);
    if (hit) {
        const ext = locked.extOf(meta.fileName || '');
        switch (hit.protocol) {
            case 'darktunnel':
                return { format: 'darktunnel-file', confidence: hit.confidence, reason: hit.reason, version: cleanVersion(hit.version) };
            case 'npv':
                return { format: ext === '.npvs' ? 'npvs' : 'npvt', confidence: hit.confidence, reason: hit.reason, version: cleanVersion(hit.version) };
            case 'httpcustom':
                return { format: 'hc', confidence: hit.confidence, reason: hit.reason, version: cleanVersion(hit.version) };
            case 'netmod':
                return { format: 'nm', confidence: hit.confidence, reason: hit.reason, version: cleanVersion(hit.version) };
            case 'vmess': case 'vless': case 'trojan': case 'ss': case 'socks': case 'wireguard':
                return { format: 'uri-link', confidence: hit.confidence, reason: hit.reason };
            default:
                break;
        }
    }

    // locked.detectLocked + ext — শেষ ফলব্যাক।
    const lockedHit = locked.detectLocked(buf, meta);
    if (lockedHit) {
        const ext = locked.extOf(meta.fileName || '');
        const byId = {
            darktunnel: 'darktunnel-file',
            npv: ext === '.npvs' ? 'npvs' : 'npvt',
            httpcustom: 'hc',
            netmod: 'nm'
        };
        const format = byId[lockedHit.id];
        if (format) return { format, confidence: lockedHit.confidence, reason: lockedHit.reason };
    }

    return { format: 'unknown', confidence: 'low', reason: 'no known format matched' };
}

/** Shannon entropy (bits/byte, 0–8) — ডায়াগনস্টিক মাত্র, গেট নয়। */
function shannonEntropy(buf) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return 0;
    const counts = new Array(256).fill(0);
    for (let i = 0; i < buf.length; i++) counts[buf[i]]++;
    let h = 0;
    for (const c of counts) {
        if (c === 0) continue;
        const p = c / buf.length;
        h -= p * Math.log2(p);
    }
    return h;
}

module.exports = { detectFormat, shannonEntropy, URI_SCHEMES };
