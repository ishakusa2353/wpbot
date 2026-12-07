'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-2 RBAC tests.
 *
 * S4_rbac: Tier-0 all sessions / Tier-1 own session only (tier
 * question only — the caller enforces the session match); Tier-2
 * allowlist-only; unresolvable LID fail-closed; dual-run parity
 * (local helper vs mayaRbac, disagreement fail-closed); router
 * stage-10 parity with the old inline guard.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rbac = require('../lib/mayaRbac');

test('tiers: resolveTierFromFlags maps flags to 0/1/2/3', () => {
    assert.equal(rbac.resolveTierFromFlags({ isSuper: true }), 0);
    assert.equal(rbac.resolveTierFromFlags({ isSession: true }), 1);
    assert.equal(rbac.resolveTierFromFlags({ isDynamic: true }), 1);
    assert.equal(rbac.resolveTierFromFlags({ isSudo: true }), 1);
    assert.equal(rbac.resolveTierFromFlags({ isAllowlisted: true }), 2);
    assert.equal(rbac.resolveTierFromFlags({}), 3);
    assert.equal(rbac.resolveTierFromFlags(), 3);
    // Super wins over everything (fail-open ordering would be a bug).
    assert.equal(rbac.resolveTierFromFlags({ isSuper: true, isSession: true }), 0);
});

test('checkTier: Tier-0 passes every required tier, any command', () => {
    for (const req of [0, 1, 2, 3]) {
        const r = rbac.checkTier({ isSuper: true }, req, '.nuke');
        assert.equal(r.allowed, true, `req ${req}`);
        assert.equal(r.tier, 0);
    }
});

test('checkTier: Tier-1 passes 1+ but never 0', () => {
    assert.equal(rbac.checkTier({ isSession: true }, 0, '.dash').allowed, false);
    assert.equal(rbac.checkTier({ isSession: true }, 1, '.dash').allowed, true);
    assert.equal(rbac.checkTier({ isSession: true }, 2, '.dash').allowed, true);
    assert.equal(rbac.checkTier({ isDynamic: true }, 0, '.x').allowed, false);
    assert.equal(rbac.checkTier({ isSudo: true }, 1, '.x').allowed, true);
});

test('checkTier: Tier-2 only allowlisted commands', () => {
    const ctx = { isAllowlisted: true };
    assert.equal(rbac.checkTier(ctx, 2, '.ping').allowed, true);
    assert.equal(rbac.checkTier(ctx, 2, '.help').allowed, true);
    assert.equal(rbac.checkTier(ctx, 2, '.dash').allowed, true);
    assert.equal(rbac.checkTier(ctx, 2, '.bots').allowed, true);
    assert.equal(rbac.checkTier(ctx, 2, '.ban').allowed, false);
    assert.equal(rbac.checkTier(ctx, 2, '.ban').reason, 'tier2-command-not-allowlisted');
    assert.equal(rbac.checkTier(ctx, 2, '.addbot 8801').allowed, false);
    // Custom allowlist via opts.
    assert.equal(rbac.checkTier(ctx, 2, '.mode', { tier2Commands: ['.mode'] }).allowed, true);
    assert.equal(rbac.checkTier(ctx, 2, '.ping', { tier2Commands: ['.mode'] }).allowed, false);
    // Tier-2 can never pass a Tier-0/1 requirement.
    assert.equal(rbac.checkTier(ctx, 0, '.ping').allowed, false);
    assert.equal(rbac.checkTier(ctx, 1, '.ping').allowed, false);
});

test('checkTier: unresolvable identity fails closed (tier 3, nothing allowed)', () => {
    for (const req of [0, 1, 2]) {
        const r = rbac.checkTier({}, req, '.ping');
        assert.equal(r.allowed, false);
        assert.equal(r.tier, 3);
        assert.equal(r.reason, 'tier-insufficient');
    }
    assert.equal(rbac.checkTier({}, 3, '.ping').allowed, true); // req 3 = anyone
    assert.equal(rbac.checkTier({}, 99, '.ping').allowed, false);
    assert.equal(rbac.checkTier({}, 99, '.ping').reason, 'invalid-required-tier');
});

test('dualRun: agreement returns the shared tier', () => {
    assert.deepEqual(rbac.dualRunCheck(0, 0), { agree: true, tier: 0 });
    assert.deepEqual(rbac.dualRunCheck(1, 1), { agree: true, tier: 1 });
    assert.deepEqual(rbac.dualRunCheck(3, 3), { agree: true, tier: 3 });
});

test('dualRun: disagreement fails CLOSED to the more restrictive tier', () => {
    assert.deepEqual(rbac.dualRunCheck(0, 1), { agree: false, tier: 1 });
    assert.deepEqual(rbac.dualRunCheck(1, 0), { agree: false, tier: 1 });
    assert.deepEqual(rbac.dualRunCheck(0, 3), { agree: false, tier: 3 });
    assert.deepEqual(rbac.dualRunCheck(3, 0), { agree: false, tier: 3 });
    assert.deepEqual(rbac.dualRunCheck(1, 2), { agree: false, tier: 2 });
});

test('dualRun parity: local flag mapping vs mayaRbac agree on every flag combination', () => {
    // main.js local mapping: 0 if isSuper, 1 if session/dynamic/sudo,
    // 3 otherwise (Tier-2 allowlisted users are not in the local flags
    // yet — the module is the authority for them; parity covers 0/1/3).
    const localTier = (f) => (f.isSuper ? 0 : (f.isSession || f.isDynamic || f.isSudo ? 1 : 3));
    const combos = [];
    for (const isSuper of [false, true]) {
        for (const isSession of [false, true]) {
            for (const isDynamic of [false, true]) {
                for (const isSudo of [false, true]) {
                    combos.push({ isSuper, isSession, isDynamic, isSudo });
                }
            }
        }
    }
    assert.equal(combos.length, 16);
    for (const flags of combos) {
        const local = localTier(flags);
        const viaModule = rbac.resolveTierFromFlags(flags);
        const d = rbac.dualRunCheck(local, viaModule);
        assert.equal(d.agree, true, `disagreement on ${JSON.stringify(flags)}: local ${local} vs module ${viaModule}`);
        assert.equal(d.tier, local);
    }
});

test('router parity: checkRouterPermission == old inline stage-10 guard', () => {
    // Old inline guard (lib/mayaCommandRouter.js defaultPermissionGuard).
    const oldGuard = (ctx, entry) => {
        if (!entry) return undefined;
        const permission = entry.permission || 'any';
        if (permission === 'any') return undefined;
        if (permission === 'owner' && ctx.isOwner) return undefined;
        if (permission === 'admin' && (ctx.isAdmin || ctx.isOwner)) return undefined;
        if (permission === 'bot-admin' && (ctx.isBotAdmin || ctx.isOwner)) return undefined;
        return { stop: true, reason: 'permission-denied' };
    };
    const ctxs = [
        {}, { isOwner: true }, { isAdmin: true }, { isBotAdmin: true },
        { isOwner: true, isAdmin: true }, { isAdmin: true, isBotAdmin: true }
    ];
    const perms = ['any', 'owner', 'admin', 'bot-admin', undefined];
    for (const ctx of ctxs) {
        for (const p of perms) {
            const entry = p === undefined ? {} : { permission: p };
            const oldPass = oldGuard(ctx, entry) === undefined;
            const newPass = rbac.checkRouterPermission(ctx, entry);
            assert.equal(newPass, oldPass, `router parity: ctx ${JSON.stringify(ctx)} perm ${p}`);
        }
    }
    assert.equal(rbac.checkRouterPermission({}, null), true);
});

test('settings: rbac.tier2Commands knob exists with safe defaults', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /rbac:\s*\{/);
    assert.match(src, /RBAC_TIER2_COMMANDS/);
    assert.match(src, /\.ping/);
    assert.match(src, /\.help/);
});

test('wiring: main.js dual-runs the tier + router stage 10 delegates to mayaRbac', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const router = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaCommandRouter.js'), 'utf8');
    assert.match(main, /mayaRbac\?\.resolveTierFromFlags\?/);
    assert.match(main, /mayaRbac\.dualRunCheck\(/);
    assert.match(main, /__MAYA_RBAC_DUALRUN__/);
    assert.match(router, /mayaRbacMod\.checkRouterPermission\(ctx, entry\)/);
    assert.match(router, /D4-2/);
});
