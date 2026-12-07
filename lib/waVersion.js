/**
 * PRIME MONIR • Maya v2.2 ULTRA — Shared WA Web version resolver (Item 4, Fix 5)
 *
 * Single source of truth for the WhatsApp Web client version used by both
 * the primary boot (index.js) and the first sub-session boot
 * (lib/sessionManager.js). Previously each file had its own memory-only
 * `cachedWaVersion` and its own `withTimeout` fetch, so the version was
 * fetched twice per boot, died on restart, never expired, and the
 * sub-session fallback was completely silent.
 *
 * Fallback chain (every step logs which source was used):
 *   1. memory cache (this process)
 *   2. network fetchLatestWaWebVersion — the live client_revision
 *      WhatsApp itself serves (web.whatsapp.com/sw.js), aborted for
 *      real after 6s. Tried BEFORE the disk cache: a fresh-looking
 *      cache can still hold a version WhatsApp has since rejected
 *      (HTTP 405 — Baileys#2731: the Baileys-repo version lags behind
 *      the live WaWeb version), so the live fetch must win.
 *   3. disk cache data/baileys-version.json, if fresh (TTL below)
 *   4. network fetchLatestBaileysVersion, aborted for real after 6s
 *   5. stale disk copy (TTL expired but present) when the network fails
 *   6. pinned fallback from settings.waVersionFallback (array or null)
 *   7. undefined — Baileys uses its bundled default version
 *
 * The resolver NEVER contains a hardcoded version triple: the pinned
 * fallback lives only in settings (default null) and is set by the operator
 * from the last known-good version, never guessed in code.
 *
 * Standalone-requireable: only fs/path are required at the top level.
 * Baileys and settings are loaded lazily inside the functions that need
 * them, so unit tests can require this module (and inject stubs) without
 * booting the bot.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// Disk-cache TTL: 24h. Overridable via settings.waVersionCacheTtlSec
// (seconds) or opts.ttlMs (tests / callers).
const WA_VERSION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Network budget for the version fetch. Enforced with a REAL abort
// (AbortSignal.timeout), not a Promise.race that leaves the fetch running.
const WA_VERSION_FETCH_TIMEOUT_MS = 6000;
const WA_VERSION_CACHE_FILENAME = 'baileys-version.json';

let cachedWaVersion = null;

function isValidVersion(v) {
    return Array.isArray(v)
        && v.length === 3
        && v.every((n) => Number.isInteger(n) && n >= 0);
}

function defaultLog(line) {
    try { console.log(`[WA-VER] ${line}`); } catch {}
}

function getSettings(opts) {
    if (opts && opts.settings && typeof opts.settings === 'object') return opts.settings;
    try { return require('../settings'); } catch { return null; }
}

function getTtlMs(opts, settings) {
    if (opts && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0) return opts.ttlMs;
    const sec = Number(settings && settings.waVersionCacheTtlSec);
    if (Number.isFinite(sec) && sec > 0) return sec * 1000;
    return WA_VERSION_CACHE_TTL_MS;
}

function getDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    return path.join(process.cwd(), 'data');
}

function getCachePath(opts) {
    return path.join(getDataDir(opts), WA_VERSION_CACHE_FILENAME);
}

function getPinnedFallback(settings) {
    const v = settings && settings.waVersionFallback;
    return isValidVersion(v) ? [...v] : null;
}

// Same tmp + rename pattern as sessionManager.js atomicWriteFile.
// Implemented here (not imported) so this module never imports
// sessionManager — that would be a require cycle.
function atomicWriteFile(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        fs.renameSync(tmp, filePath);
    } catch (err) {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        throw err;
    }
}

// Returns { version, fetchedAt, fresh } or null when there is no usable
// disk cache at all (missing file, corrupt JSON, bad shape).
function readDiskCache(cachePath, ttlMs) {
    let raw;
    try { raw = fs.readFileSync(cachePath, 'utf8'); } catch { return null; }
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return null; }
    if (!parsed || typeof parsed !== 'object') return null;
    if (!isValidVersion(parsed.version)) return null;
    if (!Number.isFinite(parsed.fetchedAt)) return null;
    return {
        version: [...parsed.version],
        fetchedAt: parsed.fetchedAt,
        fresh: (Date.now() - parsed.fetchedAt) < ttlMs
    };
}

function writeDiskCache(cachePath, version) {
    try {
        atomicWriteFile(cachePath, JSON.stringify({ version: [...version], fetchedAt: Date.now() }));
        return true;
    } catch {
        return false;
    }
}

function getDefaultFetchFn() {
    try {
        const baileys = require('@whiskeysockets/baileys');
        return typeof baileys.fetchLatestBaileysVersion === 'function'
            ? baileys.fetchLatestBaileysVersion
            : null;
    } catch { return null; }
}

// Same lazy load for the WaWeb fetch: it reads the client_revision
// WhatsApp itself serves at web.whatsapp.com/sw.js, so it tracks the
// live version instead of the Baileys repo's (lagging) copy. When this
// Baileys has no such export, the resolver skips it and behaves as
// before (disk cache, then the Baileys fetch).
function getDefaultWaWebFetchFn() {
    try {
        const baileys = require('@whiskeysockets/baileys');
        return typeof baileys.fetchLatestWaWebVersion === 'function'
            ? baileys.fetchLatestWaWebVersion
            : null;
    } catch { return null; }
}

// REAL ABORT — how it works (verified against the Baileys API):
// fetchLatestBaileysVersion(options) spreads `options` straight into the
// underlying HTTP request config (Baileys generics.js:
// `axios.get(URL, { ...options, responseType: 'text' })`), so passing
// `{ signal }` hands the abort signal to the real HTTP request — both
// axios and the global fetch honour a `signal` option and cancel the
// in-flight request when it fires. That is what the old withTimeout
// Promise.race could not do: the slow fetch kept running in the background.
// Caveat, stated honestly: this relies on the installed Baileys honouring
// the options-spread contract. It holds for the axios-based lineage
// (verified from published generics.js source); the 7.0.0-rc.9 line's exact
// transport could not be inspected locally (no node_modules in this tree),
// so if a future Baileys drops the spread the 6s abort degrades to "no
// abort" and the await can outlive the timeout — the disk cache + pinned
// fallback still bound the damage to boots with an expired/empty cache.
//
// Baileys never throws here: on failure it returns
// `{ version: <bundled>, isLatest: false, error }`. A result is therefore
// trusted ONLY when isLatest is not false — isLatest:false means "the
// bundled fallback, not a fresh fetch", and accepting it would silently
// pin the bot to the stale bundled version (the old callers did exactly
// that by checking only Array.isArray(version)). A missing isLatest field
// (older stubs) is accepted when the version array itself is valid.
async function fetchNetworkVersion(fetchFn, timeoutMs) {
    const signal = AbortSignal.timeout(timeoutMs);
    const res = await fetchFn({ signal });
    if (!isValidVersion(res && res.version)) return { ok: false, reason: 'bad version shape' };
    if (res.isLatest === false) return { ok: false, reason: 'isLatest:false (bundled fallback, not a fresh fetch)' };
    return { ok: true, version: [...res.version] };
}

// Shared resolver. Returns a [major, minor, patch] array, or undefined when
// no version could be determined (callers then leave socketOpts.version
// unset and Baileys uses its bundled default).
// opts: { log, settings, dataDir, fetchLatestWaWebVersion, fetchLatestBaileysVersion, timeoutMs, ttlMs }
async function resolveWaVersion(opts = {}) {
    const log = typeof opts.log === 'function' ? opts.log : defaultLog;
    const settings = getSettings(opts);
    const ttlMs = getTtlMs(opts, settings);
    const timeoutMs = (Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0)
        ? opts.timeoutMs
        : WA_VERSION_FETCH_TIMEOUT_MS;
    const cachePath = getCachePath(opts);

    // 1. Memory cache.
    if (cachedWaVersion) {
        log(`WA version from memory cache: ${cachedWaVersion.join('.')}`);
        return cachedWaVersion;
    }

    // 2. WaWeb network FIRST — the live client_revision WhatsApp
    // itself serves. A fresh-looking disk cache can still hold a
    // version WhatsApp has since rejected (HTTP 405), so the live
    // fetch must win over the cache; only when WaWeb fails or is
    // unavailable do we fall through to the cache. Same trust rule
    // as the Baileys fetch: isLatest:false is a bundled fallback,
    // not a fresh fetch, and is rejected (see fetchNetworkVersion).
    const waWebFn = (typeof opts.fetchLatestWaWebVersion === 'function')
        ? opts.fetchLatestWaWebVersion
        : getDefaultWaWebFetchFn();
    if (waWebFn) {
        try {
            const wa = await fetchNetworkVersion(waWebFn, timeoutMs);
            if (wa.ok) {
                cachedWaVersion = wa.version;
                const saved = writeDiskCache(cachePath, cachedWaVersion);
                log(`WA version from WaWeb network: ${cachedWaVersion.join('.')}${saved ? ' (disk cache updated)' : ' (disk cache write failed)'}`);
                return cachedWaVersion;
            }
            log(`WA version: WaWeb fetch failed (${wa.reason}), trying disk cache`);
        } catch (err) {
            log(`WA version: WaWeb fetch errored (${err && err.message ? err.message : 'unknown error'}), trying disk cache`);
        }
    } else {
        log('WA version: WaWeb fetch unavailable (no fetchLatestWaWebVersion), trying disk cache');
    }

    // 3. Disk cache (fresh only at this step; stale is kept for step 5).
    const disk = readDiskCache(cachePath, ttlMs);
    if (disk && disk.fresh) {
        cachedWaVersion = disk.version;
        log(`WA version from disk cache (fresh): ${cachedWaVersion.join('.')}`);
        return cachedWaVersion;
    }
    if (disk) log('WA version: disk cache is stale, trying Baileys network');

    // 4. Baileys network, with a real abort.
    const fetchFn = (typeof opts.fetchLatestBaileysVersion === 'function')
        ? opts.fetchLatestBaileysVersion
        : getDefaultFetchFn();
    if (fetchFn) {
        try {
            const net = await fetchNetworkVersion(fetchFn, timeoutMs);
            if (net.ok) {
                cachedWaVersion = net.version;
                const saved = writeDiskCache(cachePath, cachedWaVersion);
                log(`WA version from Baileys network: ${cachedWaVersion.join('.')}${saved ? ' (disk cache updated)' : ' (disk cache write failed)'}`);
                return cachedWaVersion;
            }
            log(`WA version: Baileys network fetch failed (${net.reason})`);
        } catch (err) {
            log(`WA version: Baileys network fetch errored (${err && err.message ? err.message : 'unknown error'})`);
        }
    } else {
        log('WA version: Baileys network fetch unavailable (Baileys not loaded)');
    }

    // 5. Stale disk copy — better than nothing when the network is down.
    if (disk) {
        cachedWaVersion = disk.version;
        log(`WA version from stale disk cache: ${cachedWaVersion.join('.')}`);
        return cachedWaVersion;
    }

    // 6. Pinned fallback from settings (never a hardcoded triple in code).
    const pinned = getPinnedFallback(settings);
    if (pinned) {
        cachedWaVersion = pinned;
        log(`WA version from pinned fallback (settings.waVersionFallback): ${cachedWaVersion.join('.')}`);
        return cachedWaVersion;
    }

    // 7. Nothing worked — Baileys uses its bundled default.
    log('WA version: using Baileys bundled default (memory/disk/network/pinned all unavailable)');
    return undefined;
}

function clearMemoryCache() {
    cachedWaVersion = null;
}

module.exports = {
    resolveWaVersion,
    clearMemoryCache,
    isValidVersion,
    WA_VERSION_CACHE_TTL_MS,
    WA_VERSION_FETCH_TIMEOUT_MS,
    WA_VERSION_CACHE_FILENAME
};
