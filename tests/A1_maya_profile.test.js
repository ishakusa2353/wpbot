'use strict';
/**
 * Maya Stage 3 Phase A — A1: hardware profile + feature flags
 * (plan §3.1 N-1, §3.4 mayaProfile contract, §3.5 flag table, §6 A1 row).
 *
 * Verifies:
 *  T1 weakest-link matrix: each of RAM / disk-free / vCPU as the binding
 *     constraint (injected fake snapshots — never the live host).
 *  T2 Altare-shaped snapshot (4096MB RAM / 40GB disk) => STANDARD;
 *     ULTRA conditions pass; 4GB RAM => NEVER ULTRA even with huge
 *     disk + many vCPUs.
 *  T3 disk-null => neutral (decided by RAM/vCPU only).
 *  T4 scanner missing / throwing => STANDARD + loud warn +
 *     profileSource 'fallback' (approved Q1 / PA-11).
 *  T5 env override MAYA_FEATURE_<NAME>=on/off/auto respected.
 *  T6 getTierMaxGroups mapping: LITE 60 / STANDARD 120 / ULTRA 300.
 *  T7 live limit unchanged: getMaxSessionsLimitDetail() still returns
 *     the tri-metric formula values for a fixed synthetic snapshot
 *     (PA-1 — formula untouched).
 *  T8 real scanner via env-override cgroup stubs (4096MB => STANDARD,
 *     6GB + 4 vCPU + big disk => ULTRA).
 *  T9 static wiring: settings.maya.features block, index.js boot log +
 *     boot-card line + /health fields, main.js .dash line, no
 *     adaptationEngine reference left in tenantStateStore.js.
 *
 * Plain node:test + node:assert/strict. tmpDir isolation; no repo writes
 * except the throwaway temp dir under the work tree (removed in finally).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mayaProfile = require('../lib/mayaProfile');
const tenantStateStore = require('../lib/tenantStateStore');
const hardwareScanner = require('../lib/hardwareScanner');
const settings = require('../settings');

// NOTE (S6 pattern): lib/sessionManager.js cannot be required directly —
// work/ has no node_modules (chalk/pino/node-cache/@whiskeysockets/baileys
// are absent). So the real source is loaded in a vm with stubbed npm
// modules, delegating the real settings + hardwareScanner instances so
// the tri-metric formula reads the same snapshot the test controls.
const SESSION_MANAGER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
function loadSessionManagerVm() {
    const identityFn = (s) => s;
    const chalkStub = new Proxy({}, { get: () => identityFn });
    const pinoStub = () => ({ child: () => ({ info: () => {}, warn: () => {}, error: () => {} }), info: () => {}, warn: () => {}, error: () => {} });
    class NodeCacheStub { constructor() { this._m = new Map(); } get(k) { return this._m.get(k); } set(k, v) { this._m.set(k, v); return true; } del(k) { this._m.delete(k); } keys() { return [...this._m.keys()]; } flushAll() { this._m.clear(); } }
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(APP_ROOT, 'lib'),
        __filename: path.join(APP_ROOT, 'lib', 'sessionManager.js'),
        process,
        Buffer,
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        require: (id) => {
            if (id === 'chalk') return chalkStub;
            if (id === 'pino') return pinoStub;
            if (id === 'node-cache') return NodeCacheStub;
            if (id === '@whiskeysockets/baileys') {
                return { default: () => ({}), useMultiFileAuthState: () => ({}), DisconnectReason: {}, jidDecode: () => null, jidNormalizedUser: (j) => j, makeCacheableSignalKeyStore: () => ({}), delay: async () => {} };
            }
            if (id === '../settings') return settings;
            if (id === './hardwareScanner') return hardwareScanner;
            if (id === './waVersion') return { resolveWaVersion: () => ({}) };
            if (id === './lightweight_store') return {};
            if (id === './myfunc') return { smsg: () => ({}) };
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            // Optional deps (systemOptimizer, contactDirectory, buttonEngine,
            // callBlocker, isAdmin, awesome-phonenumber) are all loaded
            // inside try/catch in sessionManager — throwing here makes them
            // null, exactly like a missing module on the host.
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SESSION_MANAGER_SRC, sandbox, { filename: 'sessionManager.vm.js' });
    return sandbox.module.exports;
}
const sessionManager = loadSessionManagerVm();

const MB = 1024 * 1024;

function fakeScanner(snap) {
    return { getHardwareSnapshot: () => ({ ...snap }) };
}

// Inject a fake snapshot, return the computed profile, restore the real
// scanner afterwards (memoization cleared on both sides).
function profileFor(snap) {
    mayaProfile._setScannerForTests(fakeScanner(snap));
    try {
        return mayaProfile.getProfile();
    } finally {
        mayaProfile._setScannerForTests(undefined);
        mayaProfile._clearCacheForTests();
    }
}

function restoreEnv(saved) {
    for (const key of Object.keys(saved)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
}

// ---------------- T1: weakest-link matrix ----------------
test('T1 weakest-link matrix — each metric can bind', () => {
    const cases = [
        // RAM binds (LITE).
        [{ ramTotalMb: 512, diskFreeMb: 100000, vcpu: 8 }, 'LITE', 'RAM 512 => LITE'],
        [{ ramTotalMb: 256, diskFreeMb: 100000, vcpu: 8 }, 'LITE', 'RAM 256 => LITE'],
        [{ ramTotalMb: 513, diskFreeMb: 100000, vcpu: 8 }, 'STANDARD', 'RAM 513 => STANDARD (just above LITE)'],
        // RAM binds (STANDARD middle band).
        [{ ramTotalMb: 1024, diskFreeMb: 100, vcpu: 1 }, 'STANDARD', 'RAM 1GB => STANDARD (small disk never forces LITE)'],
        [{ ramTotalMb: 4096, diskFreeMb: 40000, vcpu: 4 }, 'STANDARD', 'Altare shape => STANDARD'],
        [{ ramTotalMb: 5120, diskFreeMb: 100000, vcpu: 8 }, 'STANDARD', 'RAM 5GB => STANDARD (below ULTRA RAM)'],
        // Disk binds (blocks ULTRA).
        [{ ramTotalMb: 6144, diskFreeMb: 6143, vcpu: 4 }, 'STANDARD', 'disk 6143MB blocks ULTRA'],
        [{ ramTotalMb: 8192, diskFreeMb: 1000, vcpu: 4 }, 'STANDARD', 'disk 1GB blocks ULTRA'],
        // vCPU binds (blocks ULTRA).
        [{ ramTotalMb: 6144, diskFreeMb: 100000, vcpu: 1 }, 'STANDARD', 'vCPU 1 blocks ULTRA'],
        [{ ramTotalMb: 8192, diskFreeMb: 100000, vcpu: 1.5 }, 'STANDARD', 'vCPU 1.5 blocks ULTRA'],
        // ULTRA passes.
        [{ ramTotalMb: 6144, diskFreeMb: 6144, vcpu: 2 }, 'ULTRA', 'exact ULTRA minimums'],
        [{ ramTotalMb: 8192, diskFreeMb: 20000, vcpu: 4 }, 'ULTRA', 'comfortable ULTRA']
    ];
    for (const [snap, expected, label] of cases) {
        assert.equal(profileFor(snap).profile, expected, label);
    }
});

// ---------------- T2: 4GB RAM never ULTRA ----------------
test('T2 4GB RAM is NEVER ULTRA, even with huge disk + many vCPUs', () => {
    const p = profileFor({ ramTotalMb: 4096, diskFreeMb: 500000, vcpu: 32 });
    assert.equal(p.profile, 'STANDARD');
    assert.equal(p.ramTotalMb, 4096);
    assert.equal(p.profileSource, 'hardwareScanner');
});

// ---------------- T3: disk-null neutral ----------------
test('T3 disk-null is neutral — RAM/vCPU decide', () => {
    assert.equal(profileFor({ ramTotalMb: 6144, diskFreeMb: null, vcpu: 2 }).profile, 'ULTRA', 'null disk does not block ULTRA');
    assert.equal(profileFor({ ramTotalMb: 4096, diskFreeMb: null, vcpu: 2 }).profile, 'STANDARD', 'null disk does not grant ULTRA');
    assert.equal(profileFor({ ramTotalMb: 6144, diskFreeMb: null, vcpu: 1 }).profile, 'STANDARD', 'null disk + weak vCPU => STANDARD');
    assert.equal(profileFor({ ramTotalMb: 512, diskFreeMb: null, vcpu: 1 }).profile, 'LITE', 'null disk + weak RAM => LITE');
});

// ---------------- T4: scanner missing / throwing ----------------
test('T4 scanner missing/throwing => STANDARD + loud warn + fallback source', () => {
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...args) => { warns.push(args.join(' ')); };
    try {
        mayaProfile._setScannerForTests(null); // missing
        let p = mayaProfile.getProfile();
        assert.equal(p.profile, 'STANDARD');
        assert.equal(p.profileSource, 'fallback');
        assert.equal(p.source, 'fallback');
        assert.ok(warns.some((w) => /PROFILE/.test(w) && /STANDARD/.test(w)), 'missing scanner logs a loud PROFILE warn');

        warns.length = 0;
        mayaProfile._setScannerForTests({ getHardwareSnapshot() { throw new Error('boom-test'); } });
        p = mayaProfile.getProfile();
        assert.equal(p.profile, 'STANDARD');
        assert.equal(p.profileSource, 'fallback');
        assert.ok(warns.some((w) => /PROFILE/.test(w)), 'throwing scanner logs a loud PROFILE warn');
    } finally {
        console.warn = origWarn;
        mayaProfile._setScannerForTests(undefined);
        mayaProfile._clearCacheForTests();
    }
});

// ---------------- T5: env override ----------------
test('T5 MAYA_FEATURE_<NAME>=on/off/auto is respected', () => {
    const saved = {
        MAYA_FEATURE_RAG_QUESTION_RESOLUTION: process.env.MAYA_FEATURE_RAG_QUESTION_RESOLUTION,
        MAYA_FEATURE_AUTO_COMPACTION: process.env.MAYA_FEATURE_AUTO_COMPACTION,
        MAYA_FEATURE_SUBAGENTS: process.env.MAYA_FEATURE_SUBAGENTS
    };
    try {
        // LITE default for ragQuestionResolution is 'off'.
        process.env.MAYA_FEATURE_RAG_QUESTION_RESOLUTION = 'on';
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'LITE'), true, 'env on forces on even on LITE');
        process.env.MAYA_FEATURE_RAG_QUESTION_RESOLUTION = 'off';
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'ULTRA'), false, 'env off forces off even on ULTRA');
        process.env.MAYA_FEATURE_RAG_QUESTION_RESOLUTION = 'auto';
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'LITE'), false, 'env auto follows LITE default (off)');
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'ULTRA'), true, 'env auto follows ULTRA default (on)');
        delete process.env.MAYA_FEATURE_RAG_QUESTION_RESOLUTION;
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'STANDARD'), true, 'unset env follows STANDARD default (on-demand => enabled)');
        assert.equal(mayaProfile.isFeatureEnabled('ragQuestionResolution', 'LITE'), false, 'unset env follows LITE default (off)');

        // Unrecognised env value behaves like auto.
        process.env.MAYA_FEATURE_AUTO_COMPACTION = 'banana';
        assert.equal(mayaProfile.isFeatureEnabled('autoCompaction', 'LITE'), false, 'unknown env value => profile default');
        assert.equal(mayaProfile.isFeatureEnabled('autoCompaction', 'STANDARD'), true, 'unknown env value => profile default');

        // Per-profile mode strings are visible via getFeatureMode.
        assert.equal(mayaProfile.getFeatureMode('subagents', 'LITE'), 'off');
        assert.equal(mayaProfile.getFeatureMode('subagents', 'STANDARD'), 'lazy');
        assert.equal(mayaProfile.getFeatureMode('subagents', 'ULTRA'), 'on');
        assert.equal(mayaProfile.getFeatureMode('interactiveMenu', 'LITE'), 'plain');
        assert.equal(mayaProfile.isFeatureEnabled('interactiveMenu', 'LITE'), false, 'plain menu => interactive disabled on LITE');
        assert.equal(mayaProfile.isFeatureEnabled('interactiveMenu', 'STANDARD'), true);
    } finally {
        restoreEnv(saved);
    }
});

// ---------------- T6: caps + getTierMaxGroups ----------------
test('T6 profile caps table + getTierMaxGroups mapping 60/120/300', () => {
    const lite = mayaProfile.getProfileCaps('LITE');
    const std = mayaProfile.getProfileCaps('STANDARD');
    const ultra = mayaProfile.getProfileCaps('ULTRA');
    assert.equal(lite.maxTrackedGroups, 60);
    assert.equal(std.maxTrackedGroups, 120);
    assert.equal(ultra.maxTrackedGroups, 300);
    assert.equal(lite.maxSubSessions, 2);
    assert.equal(std.maxSubSessions, 15); // capacity fix 2026-11-29: was 8 (Blueprint estimate) — 4GB RAM-formula ceiling is 14, profile must not clamp it
    assert.equal(ultra.maxSubSessions, 20);
    assert.equal(lite.messageStoreCap, 200);
    assert.equal(std.messageStoreCap, 500);
    assert.equal(ultra.messageStoreCap, 1500);
    assert.equal(lite.groupMetadataTtlMs, 5 * 60 * 1000);
    assert.equal(std.groupMetadataTtlMs, 10 * 60 * 1000);
    assert.equal(lite.stickerQueueMax, 3);
    assert.equal(std.stickerQueueMax, 10);
    assert.equal(lite.stickerConcurrency, 1);
    assert.equal(ultra.stickerConcurrency, 2);
    // Unknown profile normalizes to STANDARD.
    assert.equal(mayaProfile.getProfileCaps('nonsense').maxTrackedGroups, 120);

    // getTierMaxGroups follows the live profile (injected snapshots).
    for (const [snap, expected] of [
        [{ ramTotalMb: 512, diskFreeMb: 100000, vcpu: 8 }, 60],
        [{ ramTotalMb: 4096, diskFreeMb: 40000, vcpu: 4 }, 120],
        [{ ramTotalMb: 8192, diskFreeMb: 20000, vcpu: 4 }, 300]
    ]) {
        mayaProfile._setScannerForTests(fakeScanner(snap));
        try {
            assert.equal(tenantStateStore.getTierMaxGroups(), expected, `tier cap for ${JSON.stringify(snap)}`);
        } finally {
            mayaProfile._setScannerForTests(undefined);
            mayaProfile._clearCacheForTests();
        }
    }
    // STANDARD (the live host shape) still returns the old value 120.
    mayaProfile._setScannerForTests(fakeScanner({ ramTotalMb: 4096, diskFreeMb: 40000, vcpu: 4 }));
    try {
        assert.equal(tenantStateStore.getTierMaxGroups(), 120, 'STANDARD cap unchanged from the old dead-tier default');
    } finally {
        mayaProfile._setScannerForTests(undefined);
        mayaProfile._clearCacheForTests();
    }
});

// ---------------- T7: live tri-metric limit, RETUNED sizing (capacity fix 2026-11-29) ----------------
test('T7 getMaxSessionsLimitDetail() retuned sizing for a fixed snapshot', () => {
    // Fixed synthetic host: 4096MB RAM, 2 vCPU, big disk (tmp dir under
    // the work tree — /tmp itself is a 512MB tmpfs here, so never use it
    // as the disk path). Expected from the RETUNED defaults
    // (reserve 512 / perSession 256 / perSessionVcpu 0.1):
    //   ramCap  = floor((4096-512)/256) = 14
    //   cpuCap  = floor((2-0.5)/0.1)    = 15
    //   diskCap = huge (150GB free)     => limit = min(25, 14, 15, huge) = 14
    const tmpDir = fs.mkdtempSync(path.join(APP_ROOT, '.a1-test-'));
    const saved = {
        MAYA_CGROUP_MEMORY_MAX: process.env.MAYA_CGROUP_MEMORY_MAX,
        MAYA_CGROUP_CPU_MAX: process.env.MAYA_CGROUP_CPU_MAX,
        MAYA_DISK_PATH: process.env.MAYA_DISK_PATH
    };
    try {
        fs.writeFileSync(path.join(tmpDir, 'memory.max'), String(4096 * MB));
        fs.writeFileSync(path.join(tmpDir, 'cpu.max'), '200000 100000');
        process.env.MAYA_CGROUP_MEMORY_MAX = path.join(tmpDir, 'memory.max');
        process.env.MAYA_CGROUP_CPU_MAX = path.join(tmpDir, 'cpu.max');
        process.env.MAYA_DISK_PATH = tmpDir;
        hardwareScanner.clearHardwareCache();
        mayaProfile._clearCacheForTests();

        const d = sessionManager.getMaxSessionsLimitDetail();
        assert.equal(d.ramCap, 14, 'ramCap retuned (was 10)');
        assert.equal(d.cpuCap, 15, 'cpuCap retuned (was 6)');
        assert.ok(d.diskCap >= 15, `diskCap must not bind (got ${d.diskCap})`);
        assert.equal(d.limit, 14, 'live limit retuned (was 6)');
        assert.equal(d.bindingCap, 'ram', 'ram binds for this snapshot (was cpu)');
        assert.equal(d.upperCap, 25, 'upper cap unchanged (MAX_SESSIONS default)');
    } finally {
        restoreEnv(saved);
        hardwareScanner.clearHardwareCache();
        mayaProfile._clearCacheForTests();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------- T8: real scanner via cgroup stubs ----------------
test('T8 real hardwareScanner via env-override cgroup stubs', () => {
    const tmpDir = fs.mkdtempSync(path.join(APP_ROOT, '.a1-test-'));
    const saved = {
        MAYA_CGROUP_MEMORY_MAX: process.env.MAYA_CGROUP_MEMORY_MAX,
        MAYA_CGROUP_CPU_MAX: process.env.MAYA_CGROUP_CPU_MAX,
        MAYA_DISK_PATH: process.env.MAYA_DISK_PATH
    };
    try {
        // 4096MB RAM + 2 vCPU + big disk => STANDARD (Altare shape).
        fs.writeFileSync(path.join(tmpDir, 'memory.max'), String(4096 * MB));
        fs.writeFileSync(path.join(tmpDir, 'cpu.max'), '200000 100000');
        process.env.MAYA_CGROUP_MEMORY_MAX = path.join(tmpDir, 'memory.max');
        process.env.MAYA_CGROUP_CPU_MAX = path.join(tmpDir, 'cpu.max');
        process.env.MAYA_DISK_PATH = tmpDir;
        mayaProfile._clearCacheForTests();
        assert.equal(mayaProfile.getProfile().profile, 'STANDARD');
        assert.equal(mayaProfile.getProfile().profileSource, 'hardwareScanner');

        // 6GB RAM + 4 vCPU + big disk => ULTRA.
        fs.writeFileSync(path.join(tmpDir, 'memory.max'), String(6144 * MB));
        fs.writeFileSync(path.join(tmpDir, 'cpu.max'), '400000 100000');
        mayaProfile._clearCacheForTests();
        const ultra = mayaProfile.getProfile();
        assert.equal(ultra.profile, 'ULTRA');
        assert.equal(ultra.ramTotalMb, 6144);
        assert.equal(ultra.vcpu, 4);
        assert.ok(ultra.diskFreeMb >= 6144, 'stub disk has >= 6GB free');
    } finally {
        restoreEnv(saved);
        hardwareScanner.clearHardwareCache();
        mayaProfile._clearCacheForTests();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------- T9: static wiring ----------------
test('T9 settings features block + index/main wiring present', () => {
    const features = settings.maya?.features;
    assert.ok(features, 'settings.maya.features exists');
    for (const name of ['ragQuestionResolution', 'autoCompaction', 'dreamConsolidation', 'skillsFull', 'subagents', 'goalsHeartbeat', 'sourceReceipts', 'interactiveMenu']) {
        assert.ok(features[name], `features.${name} exists`);
        assert.equal(typeof features[name].lite, 'string', `${name}.lite is a mode string`);
        assert.equal(typeof features[name].standard, 'string', `${name}.standard is a mode string`);
        assert.equal(typeof features[name].ultra, 'string', `${name}.ultra is a mode string`);
    }
    for (const name of ['messageStoreCap', 'groupMetadataTtlMs', 'stickerQueueMax', 'stickerConcurrency', 'maxSubSessions', 'maxTrackedGroups']) {
        assert.ok(Number.isFinite(features[name]?.standard), `features.${name}.standard is numeric`);
    }
    // No existing value was touched: version + the PA-5 inconsistency stay.
    assert.equal(settings.version, '2.2.0-ULTRA');
    assert.equal(settings.maya.intent.enableSmartReactions, true);
    assert.equal(settings.maya.emoji.reactOnChat, false);

    const indexSrc = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
    assert.ok(indexSrc.includes("logEvent('PROFILE'"), 'index.js logs the PROFILE line at boot');
    assert.ok(indexSrc.includes('mayaProfile'), 'index.js loads mayaProfile');
    assert.ok(indexSrc.includes('প্রোফাইল:'), 'boot card has a profile line');
    assert.ok(indexSrc.includes('healthExtra.profile ='), '/health carries profile');
    assert.ok(indexSrc.includes('healthExtra.profileCaps ='), '/health carries profileCaps');
    assert.ok(indexSrc.includes('healthExtra.profileSource ='), '/health carries profileSource');

    const mainSrc = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('mayaProfileMod'), 'main.js loads mayaProfile');
    assert.ok(mainSrc.includes('*প্রোফাইল:*'), '.dash has a profile line');

    const tssSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'tenantStateStore.js'), 'utf8');
    assert.ok(!tssSrc.includes("require('./adaptationEngine')"), 'dead adaptationEngine require is gone');
    assert.ok(!tssSrc.includes('adaptationEngine?.'), 'dead adaptationEngine call path is gone');
    assert.ok(tssSrc.includes('mayaProfile'), 'tenantStateStore reads mayaProfile');

    // getProfileReport shape (live host — profile itself is host-dependent).
    const rep = mayaProfile.getProfileReport();
    assert.ok(['LITE', 'STANDARD', 'ULTRA'].includes(rep.profile), 'report profile is valid');
    assert.ok(['hardwareScanner', 'fallback'].includes(rep.profileSource), 'report source is valid');
    assert.ok(Number.isFinite(rep.caps.maxSubSessions), 'report caps present');
    assert.equal(typeof rep.features.ragQuestionResolution, 'boolean', 'report features resolved to booleans');

    // Memoization: same object until the cache is cleared.
    const a = mayaProfile.getProfile();
    const b = mayaProfile.getProfile();
    assert.equal(a, b, 'getProfile() is memoized');
    mayaProfile._clearCacheForTests();
    assert.notEqual(mayaProfile.getProfile(), a, 'cache clear recomputes');
});
