'use strict';
/**
 * Maya capacity fix (2026-11-29, Prime's order): the multi-session hub
 * showed 2/3 on a 4GB host while 2 sessions used only ~192MB (4%) RSS.
 * Root cause was NOT one hardcoded "3" — the tri-metric formula's
 * defaults were far too conservative for measured usage:
 *   reserve 768MB / perSession 320MB / perSessionVcpu 0.25
 * gave RAM 10, CPU 6 on 4GB/2vCPU (CPU bound at 6; on a ~1.25-vCPU
 * host it binds at 3 — the live 2/3). Retuned to measured usage:
 *   reserve 512MB / perSession 256MB / perSessionVcpu 0.1
 * => RAM 14, CPU 15 on 4GB/2vCPU => limit 14.
 *
 * Verifies:
 *  T1 Altare shape (4GB RAM / 2 vCPU / big disk) => limit 14, RAM binds.
 *  T2 Small vCPU (1.25) => CPU binds at 7 — the honest caveat: on a
 *     host with less vCPU the limit is lower, and the hub now shows why.
 *  T3 1GB host => floor 2 (never below 2, never 0/negative).
 *  T4 6GB/4vCPU => limit 22 (RAM binds; upper cap 25 does not).
 *  T5 .env overrides move the limit: SESSION_RESERVE_MB /
 *     SESSION_PER_SESSION_MB / MAX_SESSIONS (fresh settings require).
 *  T6 Profile caps: STANDARD maxSubSessions 15 (was 8) so Phase B
 *     min(tri-metric, profile) never clamps the live 14; LITE 2,
 *     ULTRA 20 unchanged; settings features block agrees.
 *  T7 Static wiring: hub capacity line + card subtitle carry the
 *     RAM/CPU/disk breakdown; new defaults present in settings.js.
 *
 * Plain node:test + node:assert/strict. The sessionManager vm harness
 * is the A1 pattern (no node_modules in work/): real source in a vm
 * with stubbed npm modules, injectable settings + fake scanner.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mayaProfile = require('../lib/mayaProfile');
const settings = require('../settings');

const SESSION_MANAGER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');

function loadSessionManagerVm(settingsObj, scannerObj, profileCap) {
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
            if (id === '../settings') return settingsObj;
            if (id === './hardwareScanner') return scannerObj;
            // B3 — injectable profile cap: when given, mayaProfile reports
            // it; when omitted the guarded require falls back to the
            // settings STANDARD cap (15), like the old no-profile path.
            if (id === './mayaProfile') {
                if (profileCap === undefined) throw new Error('unexpected require ./mayaProfile');
                return { getProfileReport: () => ({ profile: 'TEST', caps: { maxSubSessions: profileCap } }) };
            }
            if (id === './waVersion') return { resolveWaVersion: () => ({}) };
            if (id === './lightweight_store') return {};
            if (id === './myfunc') return { smsg: () => ({}) };
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SESSION_MANAGER_SRC, sandbox, { filename: 'sessionManager.vm.js' });
    return sandbox.module.exports;
}

function fakeScanner(snap) {
    return { getHardwareSnapshot: () => ({ ...snap }) };
}

function detailFor(settingsObj, snap, profileCap) {
    return loadSessionManagerVm(settingsObj, fakeScanner(snap), profileCap).getMaxSessionsLimitDetail();
}

const BIG_DISK = { diskFreeMb: 30000, diskTotalMb: 40000 };

// Fresh settings object with the given env vars applied (settings.js
// reads env at require time). Restores env + cache afterwards; each
// test file runs in its own process, so nothing leaks across files.
function freshSettingsWithEnv(env) {
    const saved = {};
    for (const key of Object.keys(env)) {
        saved[key] = process.env[key];
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
    }
    delete require.cache[require.resolve('../settings')];
    const fresh = require('../settings');
    for (const key of Object.keys(saved)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
    delete require.cache[require.resolve('../settings')];
    return fresh;
}

// ---------------- T1: Altare shape => 14, RAM binds ----------------
test('T1 4GB/2vCPU host => limit 14 (RAM binds)', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK });
    assert.equal(d.ramCap, 14, 'RAM (4096-512)/256 = 14');
    assert.equal(d.cpuCap, 15, 'CPU (2-0.5)/0.1 = 15');
    assert.equal(d.diskCap, 520, 'disk (30000-4000)/50 = 520');
    assert.equal(d.upperCap, 25, 'MAX_SESSIONS default 25');
    assert.equal(d.limit, 14, 'limit is 14, not 3');
    assert.equal(d.bindingCap, 'ram', 'RAM binds');
});

// ---------------- T2: small vCPU binds (honest caveat) ----------------
test('T2 1.25 vCPU host => CPU binds at 7', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 1.25, ...BIG_DISK });
    assert.equal(d.cpuCap, 7, 'CPU (1.25-0.5)/0.1 = 7');
    assert.equal(d.limit, 7, 'limit is 7 on a 1.25-vCPU host');
    assert.equal(d.bindingCap, 'cpu', 'CPU binds — the hub shows this, not a silent 3');
});

// ---------------- T3: 1GB host floors at 2 ----------------
test('T3 1GB host => floor 2', () => {
    const d = detailFor(settings, { ramTotalMb: 1024, vcpu: 2, ...BIG_DISK });
    assert.equal(d.ramCap, 2, 'RAM (1024-512)/256 = 2');
    assert.equal(d.limit, 2, 'limit never drops below 2');
});

// ---------------- T4: 6GB/4vCPU => 20 (B3: ULTRA profile cap 20 binds) ----------------
test('T4 6GB/4vCPU host => limit 20 (ULTRA profile cap binds)', () => {
    const d = detailFor(settings, { ramTotalMb: 6144, vcpu: 4, ...BIG_DISK }, 20);
    assert.equal(d.ramCap, 22, 'RAM (6144-512)/256 = 22');
    assert.equal(d.cpuCap, 35, 'CPU (4-0.5)/0.1 = 35');
    assert.equal(d.profileCap, 20, 'ULTRA profile cap is 20');
    assert.equal(d.limit, 20, 'profile cap binds below the tri-metric 22');
    assert.equal(d.bindingCap, 'profile', 'profile binds');
});

// ---------------- T5: .env overrides ----------------
test('T5 .env overrides move the limit (MAX_SESSIONS / sizing knobs)', () => {
    // Sizing override: reserve 0 + 128MB/session + ceiling lifted to 100
    // => RAM (4096-0)/128 = 32 (ramCap itself is clamped by upperCap in
    // the formula, so the ceiling must be lifted to see the raw 32).
    const s1 = freshSettingsWithEnv({ SESSION_RESERVE_MB: '0', SESSION_PER_SESSION_MB: '128', MAX_SESSIONS: '100' });
    assert.equal(s1.maya.multiSession.sessionReserveMb, 0, 'SESSION_RESERVE_MB read');
    assert.equal(s1.maya.multiSession.perSessionMb, 128, 'SESSION_PER_SESSION_MB read');
    const d1 = detailFor(s1, { ramTotalMb: 4096, vcpu: 8, ...BIG_DISK }, 100);
    assert.equal(d1.ramCap, 32, 'RAM (4096-0)/128 = 32');
    assert.equal(d1.limit, 32, 'limit follows the sizing override (profile cap lifted to 100 for this check)');
    assert.equal(d1.bindingCap, 'ram', 'ram binds');

    // Ceiling override: MAX_SESSIONS=5 caps everything at 5.
    const s2 = freshSettingsWithEnv({ MAX_SESSIONS: '5' });
    assert.equal(s2.maya.multiSession.maxSessions, 5, 'MAX_SESSIONS read');
    const d2 = detailFor(s2, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK });
    assert.equal(d2.upperCap, 5, 'upper cap is 5');
    assert.equal(d2.limit, 5, 'limit is 5 with MAX_SESSIONS=5');
});

// ---------------- T6: profile caps ----------------
test('T6 STANDARD profile cap is 15 (LITE 2, ULTRA 20 unchanged)', () => {
    assert.equal(mayaProfile.getProfileCaps('LITE').maxSubSessions, 2);
    assert.equal(mayaProfile.getProfileCaps('STANDARD').maxSubSessions, 15);
    assert.equal(mayaProfile.getProfileCaps('ULTRA').maxSubSessions, 20);
    assert.equal(settings.maya.features.maxSubSessions.standard, 15, 'settings features block agrees');
    assert.equal(settings.maya.features.maxSubSessions.lite, 2);
    assert.equal(settings.maya.features.maxSubSessions.ultra, 20);
});

// ---------------- T7: static wiring ----------------
test('T7 hub shows the breakdown + new defaults are in settings.js', () => {
    const smSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
    assert.ok(smSrc.includes('বাঁধছে:'), 'text report names the binding cap');
    assert.ok(smSrc.includes('RAM ${limitDetail.ramCap}'), 'text report shows RAM cap');
    assert.ok(smSrc.includes('RAM ${hubLimit.ramCap}/CPU ${hubLimit.cpuCap}'), 'card subtitle shows RAM/CPU/disk caps');

    const settingsSrc = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');
    assert.ok(settingsSrc.includes("envNum('SESSION_RESERVE_MB', 512"), 'reserve default 512');
    assert.ok(settingsSrc.includes("envNum('SESSION_PER_SESSION_MB', 256"), 'per-session default 256');
    assert.ok(settingsSrc.includes("envNum('SESSION_PER_SESSION_VCPU', 0.1"), 'per-session vCPU default 0.1');
    assert.ok(settingsSrc.includes("envNum('MAX_SESSIONS', 25"), 'MAX_SESSIONS upper cap 25 (the .env override)');
});
