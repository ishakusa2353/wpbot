/**
 * PRIME MONIR • Maya v1.0.0-ULTRA — Hardware Profile (Stage 3 Phase A, A1)
 *
 * Blueprint §2.1 + Phase A plan §3.1 N-1 / §3.4: reads the tri-metric
 * snapshot from lib/hardwareScanner.js and derives ONE boot-time profile
 * (LITE / STANDARD / ULTRA) by the weakest-link rule. The profile only
 * READS hardware — it never changes anything, writes no state, and never
 * re-decides at runtime (PA-12: a profile change needs a restart).
 *
 * Weakest-link (RAM / disk-free / vCPU — the weakest metric decides):
 *   LITE:     RAM <= 512MB
 *   STANDARD: RAM 1–4GB (anything that is neither LITE nor ULTRA)
 *   ULTRA:    RAM >= 6GB AND disk-free >= 6GB AND vCPU >= 2
 * Disk-null (statfs failed) is NEUTRAL: it never blocks ULTRA by itself
 * and never grants it either — RAM + vCPU decide (PA-12 / §3.4).
 * Scanner missing / throwing => profile 'STANDARD' + loud warn +
 * profileSource 'fallback' (approved Q1 / PA-11: security features are
 * always on, so the fallback loses no safety, and the current host IS
 * STANDARD, so availability is preserved).
 *
 * Dependencies: ONLY hardwareScanner (safeRequire) + settings.
 * No state is written anywhere.
 */
'use strict';

function safeRequireLocal(p) {
    try { return require(p); } catch { return null; }
}

const hardwareScanner = safeRequireLocal('./hardwareScanner');
const settings = safeRequireLocal('../settings') || {};

// --- Profile thresholds (Blueprint §2.1) ---
const LITE_RAM_MAX_MB = 512;
const ULTRA_RAM_MIN_MB = 6144; // 6GB
const ULTRA_DISK_FREE_MIN_MB = 6144; // 6GB free
const ULTRA_VCPU_MIN = 2;

const PROFILE_ORDER = { LITE: 0, STANDARD: 1, ULTRA: 2 };
const VALID_PROFILES = ['LITE', 'STANDARD', 'ULTRA'];

// --- Per-profile caps (Blueprint §2.3 table + plan §3.5) ---
// Values are read from settings.maya.features when present (per-profile
// { lite, standard, ultra } entries); the literals below are the fallback
// so caps stay correct even if settings has no features block yet.
const CAP_DEFAULTS = {
    LITE: {
        maxSubSessions: 2,
        maxTrackedGroups: 60,
        messageStoreCap: 200,
        groupMetadataTtlMs: 5 * 60 * 1000,
        stickerQueueMax: 3,
        stickerConcurrency: 1,
        interactiveMenu: 'plain'
    },
    STANDARD: {
        maxSubSessions: 15, // was 8 (Blueprint §2.3 estimate) — raised to the 4GB RAM-formula ceiling so Phase B min(tri-metric, profile) never clamps the live 14 back down; LITE/ULTRA unchanged
        maxTrackedGroups: 120,
        messageStoreCap: 500,
        groupMetadataTtlMs: 10 * 60 * 1000,
        stickerQueueMax: 10,
        stickerConcurrency: 1,
        interactiveMenu: 'interactive'
    },
    ULTRA: {
        maxSubSessions: 20,
        maxTrackedGroups: 300,
        messageStoreCap: 1500,
        groupMetadataTtlMs: 10 * 60 * 1000,
        stickerQueueMax: 10,
        stickerConcurrency: 2,
        interactiveMenu: 'interactive'
    }
};

// Feature flags (plan §3.5). A mode is anything other than 'off'
// ('on', 'on-demand', 'lazy', 'scheduled', 'on-match', 'critical-only',
// 'interactive'); 'plain' (interactiveMenu on LITE) also means off.
const FEATURE_DEFAULTS = {
    ragQuestionResolution: { lite: 'off', standard: 'on-demand', ultra: 'on' },
    autoCompaction: { lite: 'off', standard: 'on', ultra: 'on' },
    dreamConsolidation: { lite: 'off', standard: 'lazy', ultra: 'scheduled' },
    skillsFull: { lite: 'off', standard: 'on-match', ultra: 'on' },
    subagents: { lite: 'off', standard: 'lazy', ultra: 'on' },
    goalsHeartbeat: { lite: 'critical-only', standard: 'on', ultra: 'on' },
    sourceReceipts: { lite: 'off', standard: 'on', ultra: 'on' },
    interactiveMenu: { lite: 'plain', standard: 'interactive', ultra: 'interactive' }
};
const FEATURE_NAMES = Object.keys(FEATURE_DEFAULTS);

function normalizeProfile(p) {
    const v = String(p || '').trim().toUpperCase();
    return VALID_PROFILES.includes(v) ? v : 'STANDARD';
}

function profileKey(profile) {
    return normalizeProfile(profile).toLowerCase();
}

// Read one per-profile value from settings.maya.features (shape:
// { flagName: { lite, standard, ultra } }); fall back to `fallback`.
function settingsProfileValue(name, profile, fallback) {
    try {
        const entry = settings?.maya?.features?.[name];
        if (entry && typeof entry === 'object') {
            const v = entry[profileKey(profile)];
            if (v !== undefined && v !== null) return v;
        }
        // Legacy flat shape (a plain value, not per-profile): use as-is.
        if (entry !== undefined && entry !== null && typeof entry !== 'object') return entry;
    } catch {}
    return fallback;
}

function deriveProfileFromSnapshot(snap) {
    // RAM tier decides the base; disk + vCPU can only downgrade ULTRA.
    const ram = Number(snap?.ramTotalMb);
    if (!Number.isFinite(ram) || ram <= 0) return null; // caller => fallback
    let tier;
    if (ram <= LITE_RAM_MAX_MB) tier = 'LITE';
    else if (ram >= ULTRA_RAM_MIN_MB) tier = 'ULTRA';
    else tier = 'STANDARD';
    if (tier === 'ULTRA') {
        // Disk: null is neutral (skipped); a real value below 6GB blocks ULTRA.
        const diskFree = snap?.diskFreeMb;
        if (diskFree !== null && diskFree !== undefined) {
            const d = Number(diskFree);
            if (!Number.isFinite(d) || d < ULTRA_DISK_FREE_MIN_MB) tier = 'STANDARD';
        }
        // vCPU: below 2 blocks ULTRA (unknown vCPU never blocks).
        const vcpu = Number(snap?.vcpu);
        if (Number.isFinite(vcpu) && vcpu > 0 && vcpu < ULTRA_VCPU_MIN) tier = 'STANDARD';
    }
    return tier;
}

// --- Scanner injection (tests only) ---
// `undefined` = use the real scanner; `null` = pretend it is missing;
// an object with getHardwareSnapshot = fake scanner.
let scannerOverride;
let scannerOverridden = false;

function activeScanner() {
    if (scannerOverridden) return scannerOverride;
    return hardwareScanner;
}

function readSnapshot() {
    const scanner = activeScanner();
    if (!scanner || typeof scanner.getHardwareSnapshot !== 'function') return null;
    return scanner.getHardwareSnapshot(true);
}

let cachedProfile = null;

function computeProfile() {
    let snap = null;
    let source = 'hardwareScanner';
    try {
        snap = readSnapshot();
    } catch (err) {
        // Loud warn + fallback (PA-11) — a throwing scanner must never
        // break boot or any caller.
        try { console.warn(`[PROFILE] hardwareScanner failed (${String(err?.message || err).slice(0, 120)}) — falling back to STANDARD profile`); } catch {}
        snap = null;
        source = 'fallback';
    }
    const tier = snap ? deriveProfileFromSnapshot(snap) : null;
    if (!tier) {
        if (source !== 'fallback') {
            try { console.warn('[PROFILE] hardwareScanner unavailable or returned no usable snapshot — falling back to STANDARD profile'); } catch {}
        }
        return {
            profile: 'STANDARD',
            ramTotalMb: Number.isFinite(Number(snap?.ramTotalMb)) ? Number(snap.ramTotalMb) : null,
            vcpu: Number.isFinite(Number(snap?.vcpu)) ? Number(snap.vcpu) : null,
            diskFreeMb: snap?.diskFreeMb ?? null,
            diskTotalMb: snap?.diskTotalMb ?? null,
            source: 'fallback',
            profileSource: 'fallback',
            at: Date.now()
        };
    }
    return {
        profile: tier,
        ramTotalMb: Number(snap.ramTotalMb),
        vcpu: Number.isFinite(Number(snap?.vcpu)) ? Number(snap.vcpu) : null,
        diskFreeMb: snap?.diskFreeMb ?? null,
        diskTotalMb: snap?.diskTotalMb ?? null,
        source,
        profileSource: source,
        at: Date.now()
    };
}

/**
 * Boot-time profile (memoized — computed once, then cached; PA-12).
 * Returns { profile, ramTotalMb, vcpu, diskFreeMb, diskTotalMb,
 *           source, profileSource, at }.
 */
function getProfile() {
    if (!cachedProfile) cachedProfile = computeProfile();
    return cachedProfile;
}

function getProfileCaps(profile) {
    const p = normalizeProfile(profile || getProfile().profile);
    const defs = CAP_DEFAULTS[p];
    const caps = {};
    for (const key of Object.keys(defs)) {
        caps[key] = settingsProfileValue(key, p, defs[key]);
    }
    return caps;
}

// camelCase flag name -> MAYA_FEATURE_<SNAKE_UPPER> env key.
function featureEnvKey(name) {
    const snake = String(name || '')
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[\s-]+/g, '_')
        .toUpperCase();
    return `MAYA_FEATURE_${snake}`;
}

/**
 * Raw mode string for a feature on a profile ('off' | 'on' |
 * 'on-demand' | 'lazy' | 'scheduled' | 'on-match' | 'critical-only' |
 * 'interactive' | 'plain'). Env MAYA_FEATURE_<NAME>=on/off/auto wins:
 * 'on'/'off' force the mode, 'auto' (or unset/unknown) uses the
 * per-profile default from settings.maya.features.
 */
function getFeatureMode(name, profile) {
    const p = normalizeProfile(profile || getProfile().profile);
    const fallback = (FEATURE_DEFAULTS[name] || { standard: 'off' })[profileKey(p)];
    let mode = settingsProfileValue(name, p, fallback);
    const envRaw = process.env[featureEnvKey(name)];
    if (envRaw !== undefined && envRaw !== null && String(envRaw).trim() !== '') {
        const env = String(envRaw).trim().toLowerCase();
        if (env === 'on') return 'on';
        if (env === 'off') return 'off';
        // 'auto' or anything unrecognised => profile default.
    }
    return String(mode ?? 'off');
}

/**
 * Boolean gate for a feature: enabled unless its resolved mode is
 * 'off' (or 'plain' for interactiveMenu on LITE).
 */
function isFeatureEnabled(name, profile) {
    const mode = String(getFeatureMode(name, profile) || 'off').trim().toLowerCase();
    return mode !== 'off' && mode !== 'plain' && mode !== '';
}

/**
 * One object for the boot log, /health and .dash: profile + snapshot
 * numbers + caps + the resolved boolean state of every feature flag.
 */
function getProfileReport() {
    const prof = getProfile();
    const caps = getProfileCaps(prof.profile);
    const features = {};
    for (const name of FEATURE_NAMES) {
        try { features[name] = isFeatureEnabled(name, prof.profile); } catch { features[name] = false; }
    }
    return {
        profile: prof.profile,
        profileSource: prof.profileSource || prof.source,
        ramTotalMb: prof.ramTotalMb,
        vcpu: prof.vcpu,
        diskFreeMb: prof.diskFreeMb,
        diskTotalMb: prof.diskTotalMb,
        caps,
        features,
        at: prof.at
    };
}

// Tests only: clear the memoized profile (the next getProfile() re-reads).
function _clearCacheForTests() {
    cachedProfile = null;
}

// Tests only: inject a fake scanner (object / null = missing) or pass
// `undefined` to restore the real scanner.
function _setScannerForTests(scanner) {
    scannerOverride = scanner;
    scannerOverridden = true;
    cachedProfile = null;
    if (scanner === undefined) scannerOverridden = false;
}

module.exports = {
    getProfile,
    getProfileCaps,
    getFeatureMode,
    isFeatureEnabled,
    getProfileReport,
    deriveProfileFromSnapshot,
    PROFILE_ORDER,
    _clearCacheForTests,
    _setScannerForTests
};
