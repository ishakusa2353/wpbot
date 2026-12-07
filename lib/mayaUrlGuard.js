'use strict';
/**
 * Maya M3a — shared public-URL guard for fetch/screenshot-class commands.
 * Blocks SSRF targets (localhost / private / link-local ranges) and
 * non-http(s) schemes. Pure, no I-O.
 */

function isSafePublicUrl(raw) {
    if (typeof raw !== 'string') return false;
    let u;
    try {
        u = new URL(raw.trim());
    } catch {
        return false;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = (u.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local')) return false;
    if (host === '::1' || host === '[::1]') return false;
    // IPv4 literal checks.
    const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
        const o = v4.slice(1).map(Number);
        if (o.some((n) => n > 255)) return false;
        if (o[0] === 10) return false; // 10/8
        if (o[0] === 127) return false; // loopback
        if (o[0] === 169 && o[1] === 254) return false; // link-local
        if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return false; // 172.16/12
        if (o[0] === 192 && o[1] === 168) return false; // 192.168/16
        if (o[0] === 0) return false; // 0/8
    }
    return true;
}

function normalizeHttpUrl(raw) {
    const t = String(raw || '').trim();
    if (!t) return '';
    if (/^https?:\/\//i.test(t)) return t;
    return 'https://' + t;
}

module.exports = { isSafePublicUrl, normalizeHttpUrl };
