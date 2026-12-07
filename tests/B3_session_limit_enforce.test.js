'use strict';
/**
 * Maya Stage 3 Phase B — B3 tri-metric enforcement min(tri-metric, profile cap).
 *
 * Verifies via the A1 vm harness (real sessionManager source, stubbed npm
 * modules, injectable settings + fake scanner + fake mayaProfile):
 *  - Altare shape (4GB/2vCPU) => 14, RAM binds, profile cap 15 does not clamp it.
 *  - LITE shape => profile cap 2 binds (limit 2).
 *  - ULTRA shape (8GB) => profile cap 20 binds below the tri-metric 25.
 *  - Profile cap above tri-metric => tri-metric binds (limit 14).
 *  - Fallback defaults aligned to settings (512/256/0.1, not 768/320/0.25).
 *  - Paused sessions do not consume the admission cap (Q3) — verified by
 *    source contract + counting-expression check: startSubSession itself
 *    needs a live Baileys socket and is NOT started in tests.
 *  - index.js / main.js delegate + safe fallback (no stale RAM-only formula).
 *  - .dash shows the ENFORCED limit.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const settings = require('../settings');

const SESSION_MANAGER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');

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
        process, Buffer, console, setTimeout, clearTimeout, setInterval, clearInterval,
        require: (id) => {
            if (id === 'chalk') return chalkStub;
            if (id === 'pino') return pinoStub;
            if (id === 'node-cache') return NodeCacheStub;
            if (id === '@whiskeysockets/baileys') {
                return { default: () => ({}), useMultiFileAuthState: () => ({}), DisconnectReason: {}, jidDecode: () => null, jidNormalizedUser: (j) => j, makeCacheableSignalKeyStore: () => ({}), delay: async () => {} };
            }
            if (id === '../settings') return settingsObj;
            if (id === './hardwareScanner') return scannerObj;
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

test('B3: Altare shape 4GB/2vCPU => 14 (RAM binds, profile 15 does not clamp)', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK }, 15);
    assert.equal(d.profileCap, 15);
    assert.equal(d.ramCap, 14);
    assert.equal(d.limit, 14);
    assert.equal(d.bindingCap, 'ram');
});

test('B3: LITE shape 2GB/2vCPU + profile cap 2 => limit 2, profile binds', () => {
    const d = detailFor(settings, { ramTotalMb: 2048, vcpu: 2, ...BIG_DISK }, 2);
    assert.equal(d.ramCap, 6, 'RAM (2048-512)/256 = 6');
    assert.equal(d.profileCap, 2);
    assert.equal(d.limit, 2);
    assert.equal(d.bindingCap, 'profile');
});

test('B3: ULTRA shape 8GB/4vCPU + profile cap 20 => limit 20, profile binds', () => {
    const d = detailFor(settings, { ramTotalMb: 8192, vcpu: 4, ...BIG_DISK }, 20);
    assert.equal(d.ramCap, 25, 'RAM capped by upperCap 25');
    assert.equal(d.limit, 20);
    assert.equal(d.bindingCap, 'profile');
});

test('B3: profile cap above tri-metric => tri-metric binds (limit 14)', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK }, 100);
    assert.equal(d.limit, 14);
    assert.equal(d.bindingCap, 'ram');
});

test('B3: fallback defaults aligned (512/256/0.1) when settings knobs absent', () => {
    const bare = { ...settings, maya: { ...settings.maya, multiSession: undefined } };
    const d = detailFor(bare, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK }, 15);
    assert.equal(d.ramCap, 14, 'reserve fallback must be 512, per-session 256');
    assert.equal(d.cpuCap, 15, 'perSessionVcpu fallback must be 0.1');
    assert.equal(d.limit, 14);
});

test('B3: no profile module => settings STANDARD cap (15) is the fallback', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK }, undefined);
    assert.equal(d.profileCap, 15);
    assert.equal(d.limit, 14);
});

test('B3: detail carries profileCap + bindingCap profile exists', () => {
    const d = detailFor(settings, { ramTotalMb: 4096, vcpu: 2, ...BIG_DISK }, 15);
    assert.ok(Number.isFinite(d.profileCap), 'profileCap missing from detail');
    assert.ok(['ram', 'cpu', 'disk', 'upper', 'profile'].includes(d.bindingCap));
});

test('B3: admission excludes paused sessions (Q3) — source contract', () => {
    assert.ok(SESSION_MANAGER_SRC.includes("filter((r) => r.status !== 'paused')"), 'paused-exclusion filter missing');
    assert.ok(SESSION_MANAGER_SRC.includes('const liveSubCount'), 'liveSubCount missing');
    assert.ok(!SESSION_MANAGER_SRC.includes('const activeTotal = (primaryInfo.sock ? 1 : 0) + subSessions.size;'), 'old paused-counting admission still present');
    assert.ok(SESSION_MANAGER_SRC.includes("profile: 'প্রোফাইল'"), 'capacity message must name the profile cap');
    assert.ok(SESSION_MANAGER_SRC.includes('limitDetail.profileCap'), 'capacity message must show the profile cap value');
});

test('B3: stale fallback defaults are gone from sessionManager', () => {
    assert.ok(!SESSION_MANAGER_SRC.includes(': 768,'), 'stale reserve fallback 768 still present');
    assert.ok(!SESSION_MANAGER_SRC.includes(': 320'), 'stale per-session fallback 320 still present');
    assert.ok(!SESSION_MANAGER_SRC.includes('perSessionVcpu, 0.25'), 'stale perSessionVcpu fallback 0.25 still present');
});

test('B3: index.js delegate kept, stale RAM-only fallback gone', () => {
    assert.ok(INDEX_SRC.includes("sessionManager?.getMaxSessionsLimit"), 'index delegate missing');
    assert.ok(!INDEX_SRC.includes('Math.floor((totalMb - reserveMb) / perSessionMb)'), 'stale RAM-only fallback still in index.js');
    assert.ok(INDEX_SRC.includes('maxSubSessions?.standard'), 'fallback must read the profile cap from settings');
});

test('B3: main.js delegate kept, stale RAM-only fallback gone', () => {
    assert.ok(MAIN_SRC.includes("sessionManagerMod?.getMaxSessionsLimit"), 'main delegate missing');
    assert.ok(!MAIN_SRC.includes('Math.floor((totalMb - reserveMb) / perSessionMb)'), 'stale RAM-only fallback still in main.js');
});

test('B3: .dash shows the ENFORCED limit, not the profile cap alone', () => {
    assert.ok(MAIN_SRC.includes('sessionManagerMod?.getMaxSessionsLimit?.() ?? dashProfile?.caps?.maxSubSessions'), '.dash must prefer the enforced limit');
});
