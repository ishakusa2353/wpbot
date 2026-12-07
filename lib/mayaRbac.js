'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-2 RBAC Tier-0/1/2 enforcement.
 *
 * Tiers (lower number = more privilege):
 *   0 — Tier-0 super owner (root; isSuperOwner).
 *   1 — Tier-1 session owner / dynamic owner / sudo (own session only
 *       for remote control; see below).
 *   2 — Tier-2 allowlisted user: may run ONLY the commands in
 *       settings.rbac.tier2Commands (read-only safe commands).
 *   3 — nobody / ordinary user (fail-closed: no tier at all).
 *
 * Rules:
 *  - Tier-0 may remote-control ALL sessions; Tier-1 only their OWN
 *    session (the caller enforces the session match — checkTier only
 *    answers the tier question; cross-session checks belong to the
 *    caller, which knows the target session).
 *  - checkTier(ctx, requiredTier, command): passes when the caller's
 *    tier is AT LEAST as privileged as requiredTier (tier number <=
 *    requiredTier). For requiredTier 2 the command must ALSO be in
 *    the Tier-2 allowlist (opts.tier2Commands) — a Tier-2 user with
 *    an unlisted command fails even though their tier number matches.
 *  - Unresolvable identity (no flags at all) -> tier 3, fail-closed.
 *
 * DUAL-RUN (this step): main.js handleSingleMessage computes the tier
 * TWICE — its existing local flags AND mayaRbac.resolveTierFromFlags
 * — and compares them. dualRunCheck() returns { agree, tier }: on
 * disagreement it FAILS CLOSED to the MORE RESTRICTIVE tier (higher
 * number) and the caller logs it. The switch to mayaRbac-only happens
 * when the disagreement rate is 0 (a later step, not this one).
 *
 * Pure module: no Maya requires, no I/O. The router's stage-10
 * permission guard delegates to checkRouterPermission() (same rules
 * as the old inline guard — 'any'/'owner'/'admin'/'bot-admin' — so
 * A5 router tests still pass unchanged).
 *
 * Functions:
 *  - resolveTierFromFlags(flags): 0 | 1 | 2 | 3.
 *  - checkTier(ctx, requiredTier, command, opts): { allowed, tier, reason }.
 *  - dualRunCheck(localTier, rbacTier): { agree, tier }.
 *  - checkRouterPermission(ctx, entry): boolean (stage-10 delegate).
 */

const TIERS = Object.freeze({
    SUPER_OWNER: 0,
    SESSION_OWNER: 1,
    ALLOWLISTED: 2,
    NONE: 3
});

const DEFAULT_TIER2_COMMANDS = Object.freeze(['.help', '.ping', '.dash', '.bots']);

function resolveTierFromFlags(flags = {}) {
    if (flags.isSuper) return TIERS.SUPER_OWNER;
    if (flags.isSession || flags.isDynamic || flags.isSudo) return TIERS.SESSION_OWNER;
    if (flags.isAllowlisted) return TIERS.ALLOWLISTED;
    return TIERS.NONE;
}

function _allowlist(opts) {
    if (Array.isArray(opts?.tier2Commands) && opts.tier2Commands.length) return opts.tier2Commands;
    return DEFAULT_TIER2_COMMANDS;
}

function checkTier(ctx = {}, requiredTier = 0, command = '', opts = {}) {
    const tier = resolveTierFromFlags(ctx);
    const req = Number(requiredTier);
    if (!Number.isFinite(req) || req < 0 || req > 3) {
        return { allowed: false, tier, reason: 'invalid-required-tier' };
    }
    if (tier > req) {
        return { allowed: false, tier, reason: 'tier-insufficient' };
    }
    // Tier-2 callers need the command on the allowlist (Tier-0/1 pass
    // any command once their tier qualifies).
    if (tier === TIERS.ALLOWLISTED && req >= TIERS.ALLOWLISTED) {
        const list = _allowlist(opts);
        const base = String(command || '').trim().split(/\s+/)[0];
        if (!list.includes(base)) {
            return { allowed: false, tier, reason: 'tier2-command-not-allowlisted' };
        }
    }
    return { allowed: true, tier, reason: 'ok' };
}

/**
 * Dual-run comparison: agree when both tiers match; on disagreement
 * FAIL CLOSED to the more restrictive (higher-numbered) tier.
 */
function dualRunCheck(localTier, rbacTier) {
    const local = Number(localTier);
    const rbac = Number(rbacTier);
    if (local === rbac) return { agree: true, tier: local };
    return { agree: false, tier: Math.max(local, rbac) };
}

/**
 * Router stage-10 delegate: same rules as the old inline guard.
 *  'any' -> pass; 'owner' -> ctx.isOwner; 'admin' -> ctx.isAdmin ||
 *  ctx.isOwner; 'bot-admin' -> ctx.isBotAdmin || ctx.isOwner.
 * NOTE: 'admin' and 'bot-admin' are DISTINCT roles in the router —
 * an admin is NOT a bot-admin (and vice versa) — so this is NOT
 * routed through the tier map (which lumps both into Tier-1 for the
 * main.js tier question). The booleans are checked directly, exactly
 * like the old guard.
 */
function checkRouterPermission(ctx = {}, entry = null) {
    if (!entry) return true;
    const permission = entry.permission || 'any';
    if (permission === 'any') return true;
    if (permission === 'owner') return Boolean(ctx.isOwner);
    if (permission === 'admin') return Boolean(ctx.isAdmin || ctx.isOwner);
    if (permission === 'bot-admin') return Boolean(ctx.isBotAdmin || ctx.isOwner);
    return false;
}

module.exports = {
    TIERS,
    DEFAULT_TIER2_COMMANDS,
    resolveTierFromFlags,
    checkTier,
    dualRunCheck,
    checkRouterPermission
};
