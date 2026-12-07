'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — Persistent media button tokens
 * (Media v4.0 §3.4).
 *
 * .play / .video card buttons used to embed the raw YouTube URL in the
 * button id. That works, but a restart-safe, short, expirable token is
 * what the directive asks for: `M4.<16-hex>` ids resolve to the exact
 * track/video for 24h, across bot restarts, because the store is a JSON
 * file on disk (atomic tmp+rename writes, same pattern as
 * lib/buttonToken.js).
 *
 * Why not lib/buttonToken.js? Its HMAC tokens are ONE-TIME (the nonce is
 * marked used on verify), so clicking the SAME button twice fails with
 * 'replay'. Media buttons must be multi-use within their TTL. The
 * existing HMAC system stays for sensitive owner/admin buttons.
 *
 * Media v5.0 §2 — FULL metadata in the payload: issuers store
 * { kind, url, title, channel, duration, views, uploadDate, thumbnail,
 *   sizeBytes, quality } so a button tap never loses the title/channel/
 *   date the card showed (v4.0 stored { kind, url, title } only, and
 *   the title often arrived as the 'YouTube Video' placeholder). TTL
 *   is 48h (was 24h); 500-token LRU cap unchanged.
 *
 * No new dependencies. No SQLite (not a dependency of this repo).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // v5.0 §2 — 48h (was 24h)
const MAX_TOKENS = 500;
const TOKEN_PREFIX = 'M4.';

function tokenFilePath() {
    if (process.env.MEDIA_TOKEN_FILE) return process.env.MEDIA_TOKEN_FILE;
    return path.join(__dirname, '..', '..', 'data', 'mediaTokens.json');
}

function readStore() {
    try {
        const raw = JSON.parse(fs.readFileSync(tokenFilePath(), 'utf8'));
        if (raw && typeof raw === 'object' && Array.isArray(raw.tokens)) return raw;
    } catch {}
    return { tokens: [] };
}

function writeStore(store) {
    const file = tokenFilePath();
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch {}
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmp, JSON.stringify(store), 'utf8');
        fs.renameSync(tmp, file);
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
    }
}

function prune(store, now = Date.now()) {
    store.tokens = store.tokens.filter((t) => t && (Number(t.expiresAt) || 0) > now);
    // LRU cap: drop the oldest-issued first.
    store.tokens.sort((a, b) => (Number(a.issuedAt) || 0) - (Number(b.issuedAt) || 0));
    while (store.tokens.length > MAX_TOKENS) store.tokens.shift();
    return store;
}

/**
 * Issue a token for `payload` (plain JSON: { kind, url, title, ... }).
 * Returns the short id, e.g. `M4.9f2c...`.
 */
function issueToken(payload, { ttlMs = TOKEN_TTL_MS } = {}) {
    const store = prune(readStore());
    const id = TOKEN_PREFIX + crypto.randomBytes(8).toString('hex');
    const now = Date.now();
    store.tokens.push({
        id,
        payload: payload && typeof payload === 'object' ? payload : {},
        issuedAt: now,
        expiresAt: now + Math.max(60000, Number(ttlMs) || TOKEN_TTL_MS),
    });
    writeStore(store);
    return id;
}

/**
 * Resolve a token id to its payload, or null when unknown/expired.
 * Multi-use within the TTL (no nonce, no one-time use).
 */
function resolveToken(id) {
    if (typeof id !== 'string' || !id.startsWith(TOKEN_PREFIX)) return null;
    const store = prune(readStore());
    const entry = store.tokens.find((t) => t.id === id);
    if (!entry) {
        writeStore(store); // persist the prune
        return null;
    }
    return entry.payload || null;
}

/** True when `s` looks like a media token id. */
function isMediaToken(s) {
    return typeof s === 'string' && s.startsWith(TOKEN_PREFIX) && s.length === TOKEN_PREFIX.length + 16;
}

module.exports = {
    TOKEN_TTL_MS,
    MAX_TOKENS,
    TOKEN_PREFIX,
    tokenFilePath,
    issueToken,
    resolveToken,
    isMediaToken,
};
