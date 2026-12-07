'use strict';
/**
 * movielinkbd crypto — the two page-embedded obfuscations, in one module.
 *
 * 1. LCG-XOR (`dec`) — the /file/ token: seed = parseInt(data-ds, 16),
 *    `data-dr` warm-up rounds of the glibc LCG, then per byte advance
 *    once more and XOR bits 16–23. Plaintext is `/file/<107-char token>`.
 *    Proven live 2026-12-03 (deep trace) and unchanged Dec 4 (deep audit §2).
 * 2. Repeating-key XOR (`dc`) — the /go/ token: the /file/ page embeds
 *    `var K="<24 hex chars>"` and sets cookie `mlbd_gk=<K>`; every
 *    `a[data-g]` anchor is base64url(XOR(plaintext, K)). The key is
 *    extracted from the page PER RENDER — never hardcoded, never stored.
 *    Proven live 2026-12-03 20:14 (tricks audit, Trick 1).
 *
 * No secrets in this file: no token, no key, no credential of any kind.
 * The LCG constants below are the page script's OWN constants (public
 * JavaScript served to every visitor), not credentials.
 */

const LCG_A = 1103515245;
const LCG_C = 12345;

/** LCG-XOR decode (page's `dec`). Returns the `/file/<token>` path or ''.
 * Anything that does not start with '/file/' is garbage (wrong seed /
 * bad base64) — '' is returned instead of a fake path. */
function decodeFileToken(dataDl, dataDs, dataDr) {
    try {
        const b = String(dataDl || '');
        if (!b) return '';
        let x = (parseInt(String(dataDs || ''), 16) >>> 0) || 0;
        const rounds = Number(dataDr) || 0;
        for (let i = 0; i < rounds; i++) x = (Math.imul(x, LCG_A) + LCG_C) >>> 0;
        const raw = Buffer.from(b, 'base64').toString('latin1');
        let out = '';
        for (let j = 0; j < raw.length; j++) {
            x = (Math.imul(x, LCG_A) + LCG_C) >>> 0;
            out += String.fromCharCode(raw.charCodeAt(j) ^ ((x >>> 16) & 255));
        }
        return out.startsWith('/file/') ? out : '';
    } catch {
        return '';
    }
}

/** base64url → Buffer (the page's `dc` does the same `-`/`_` swap + pad). */
function base64UrlDecode(s) {
    let b = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    const m = b.length % 4;
    if (m) b += '===='.slice(m);
    return Buffer.from(b, 'base64');
}

/**
 * Repeating-key XOR decode (page's `dc`). Returns the `/go/<token>` URL
 * or ''. `key` must come from `extractGoKey` on the SAME page render.
 */
function decodeGoToken(dataG, key) {
    try {
        const k = String(key || '');
        const g = String(dataG || '');
        if (!g || !k) return '';
        const raw = base64UrlDecode(g);
        let out = '';
        for (let i = 0; i < raw.length; i++) {
            out += String.fromCharCode(raw[i] ^ k.charCodeAt(i % k.length));
        }
        return out;
    } catch {
        return '';
    }
}

/** Extract the page's `var K="..."` (24 hex chars, per render). '' when absent. */
function extractGoKey(html) {
    const m = /var\s+K\s*=\s*"([0-9a-fA-F]{16,})"/.exec(String(html || ''));
    return m ? m[1] : '';
}

module.exports = {
    LCG_A,
    LCG_C,
    decodeFileToken,
    decodeGoToken,
    extractGoKey,
    base64UrlDecode,
};
