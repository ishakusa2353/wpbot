'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-3 per-session desktop fingerprint.
 *
 * Every session gets ONE stable desktop fingerprint, created on first
 * boot and persisted (sessions/<phone>/fingerprint.json for subs,
 * ./session/fingerprint.json for the primary) so WhatsApp always sees
 * the same client identity for that session. A fresh pairing builds
 * ['Mac OS', 'Chrome', '159.0.8154.34'], so WhatsApp Linked Devices
 * shows "Chrome (Mac OS)" — the most premium standard display for a
 * WA Web client (WhatsApp shows '<Browser> (<OS>)'; a phone-model
 * name is NOT possible for a web client). An EXISTING session keeps
 * its persisted fingerprint (the Ubuntu/20.0.0x legacy triple is
 * grandfathered by isDesktopFingerprint) so its identity stays
 * stable across restarts — only fresh pairings get the new identity.
 *
 * DESKTOP ONLY — NEVER a mobile OS: platform is always 'Mac OS',
 * browser always 'Chrome', version always the pinned current Chrome
 * stable (159.0.8154.34, verified 2026-12-01 via the Google
 * versionhistory API — update when Chrome ships a new stable major;
 * a stale-looking version is what made WhatsApp reject the socket
 * with 405 in Dec 2026). No Android / iOS / iPhone / Mobile string
 * can ever appear (isDesktopFingerprint enforces it, and the builder
 * has no mobile branch at all). Faking a mobile OS is forbidden
 * (plan §3.7-12) — this module cannot do it.
 *
 * waVersion resolution is untouched: the caller still resolves the WA
 * version from the shared cache (lib/waVersion.js) as before; this
 * module only owns the `browser` socket option.
 *
 * Functions:
 *  - buildFingerprint(sessionId): pure deterministic { platform,
 *      browser, version, socketBrowser }.
 *  - isDesktopFingerprint(fp): shape + desktop-only validation.
 *  - loadOrCreate(sessionId, opts): read <dir>/fingerprint.json when
 *      valid, else build + write atomically. Never throws (falls back
 *      to the in-memory build).
 *  - getSocketBrowser(sessionId, opts): [platform, browser, version]
 *      for the Baileys socket opts.
 */

const fs = require('fs');
const path = require('path');

const PLATFORM = 'Mac OS';
const BROWSER = 'Chrome';
// Current Chrome stable on Mac (verified 2026-12-01 via the Google
// versionhistory API: Mac stable channel 159.0.8154.34). Every fresh
// fingerprint carries this exact version — no per-session variation,
// so all sessions present one consistent, current client identity.
// Update when Chrome ships a new stable major.
const CHROME_VERSION = '159.0.8154.34';
// Legacy triple (pre-Dec-2026) kept ONLY as a grandfathered value in
// isDesktopFingerprint, so existing persisted fingerprints stay valid.
const LEGACY_PLATFORM = 'Ubuntu';
const LEGACY_VERSION_RE = /^20\.0\.0[4-9]$/;

const MOBILE_TOKENS = ['android', 'ios', 'iphone', 'ipad', 'mobile', 'darwin', 'windows'];

function buildFingerprint(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') {
        throw new Error('buildFingerprint: sessionId must be a non-empty string');
    }
    // One fixed triple for every fresh session — no per-session hash
    // variation: a version that differs per session is exactly what
    // made the old identity look stale/fake.
    return {
        platform: PLATFORM,
        browser: BROWSER,
        version: CHROME_VERSION,
        socketBrowser: [PLATFORM, BROWSER, CHROME_VERSION]
    };
}

function isDesktopFingerprint(fp) {
    if (!fp || typeof fp !== 'object') return false;
    if (fp.browser !== BROWSER) return false;
    // Current triple OR the legacy Ubuntu triple (grandfathered so an
    // existing session keeps its stable identity across restarts).
    const isCurrent = fp.platform === PLATFORM && fp.version === CHROME_VERSION;
    const isLegacy = fp.platform === LEGACY_PLATFORM && typeof fp.version === 'string' && LEGACY_VERSION_RE.test(fp.version);
    if (!isCurrent && !isLegacy) return false;
    const joined = [fp.platform, fp.browser, fp.version].join(' ').toLowerCase();
    for (const token of MOBILE_TOKENS) {
        if (joined.includes(token)) return false;
    }
    if (Array.isArray(fp.socketBrowser)) {
        if (fp.socketBrowser.length !== 3) return false;
        if (fp.socketBrowser[0] !== fp.platform || fp.socketBrowser[1] !== fp.browser || fp.socketBrowser[2] !== fp.version) return false;
    }
    return true;
}

function _writeAtomic(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

function loadOrCreate(sessionId, opts = {}) {
    const built = buildFingerprint(sessionId);
    const dir = opts.dir;
    if (!dir || typeof dir !== 'string') return built;
    const filePath = path.join(dir, 'fingerprint.json');
    try {
        if (fs.existsSync(filePath)) {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (isDesktopFingerprint(parsed)) {
                return {
                    platform: parsed.platform,
                    browser: parsed.browser,
                    version: parsed.version,
                    socketBrowser: [parsed.platform, parsed.browser, parsed.version]
                };
            }
            // Corrupt / non-desktop file on disk: rebuild below (the
            // stale file is overwritten, never trusted).
        }
    } catch {}
    try { _writeAtomic(filePath, JSON.stringify(built, null, 2)); } catch {}
    return built;
}

function getSocketBrowser(sessionId, opts = {}) {
    try {
        return loadOrCreate(sessionId, opts).socketBrowser;
    } catch {
        return [PLATFORM, BROWSER, CHROME_VERSION];
    }
}

module.exports = {
    PLATFORM,
    BROWSER,
    CHROME_VERSION,
    MOBILE_TOKENS,
    buildFingerprint,
    isDesktopFingerprint,
    loadOrCreate,
    getSocketBrowser
};
