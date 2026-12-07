// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — Command Router (Stage 3 Phase A, A5)
// Registry + pipeline order (Blueprint §3.4 / plan §4 — the order is the contract).
//
// Pipeline stages (fixed order, never change):
//   (1) tenant resolve + kill-switch
//   (2) mode check (precedence: kill-switch > mode > chatbot-off — K-10)
//   (3) mute/negation firewall
//   (4) fake-owner firewall
//   (5) pingPongGuard
//   (6) onMessage hook
//   (7) dedup            (stub in Phase A — real in Phase B)
//   (8) rate-limit token bucket (stub in Phase A — real in Phase C)
//   (9) prefix + dispatch (match registered name/alias)
//   (10) permission guard (after match, BEFORE execute)
//   (11) execute + per-command try/catch + short error to owner
//
// Phase A: every stage is injectable via createRouter({ stages }) — tests put
// mock stages in and verify the order. Stubs are pass-through (do nothing,
// move on). A stage function returning { stop: true } stops the pipeline
// there (hook-consumed semantics). dispatch() NEVER throws: an execute throw
// becomes { ok:false, error }, an unknown command returns null (legacy path
// in Phase C — main.js keeps running the old branches until then).
// Phase A-তে main.js থেকে কেউ dispatch ডাকে না — শুধু মডিউল + টেস্ট।
//
// D-6: command names are English only: /^\.[a-z0-9-]{1,28}$/.
// One dependency: the pure ./dedup module (stage 7, Phase B B9) —
// guarded, so the router still loads if it is absent; no load-order
// cycles (dedup requires nothing).
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

// Command name: a leading dot + 1–28 lowercase English letters/digits/dashes.
const NAME_RE = /^\.[a-z0-9-]{1,28}$/;

// B9 (Phase B) — dedup module (pure; null if absent — stage 7 then
// passes through, never crashes dispatch).
const dedupMod = (() => {
    try { return require('./dedup'); } catch { return null; }
})();

// D3-5 (Final Directive §3) — outbound token bucket (pure; null if
// absent — stage 8 then passes through, never crashes dispatch).
const mayaRateLimitMod = (() => {
    try { return require('./mayaRateLimit'); } catch { return null; }
})();

// D4-2 (Final Directive §4) — RBAC Tier-0/1/2 (pure; null if absent —
// stage 10 then uses the inline guard, never crashes dispatch).
const mayaRbacMod = (() => {
    try { return require('./mayaRbac'); } catch { return null; }
})();

// Stage numbers (plan §4 — fixed order).
const STAGE = Object.freeze({
    TENANT_RESOLVE: 1,
    MODE_CHECK: 2,
    MUTE_FIREWALL: 3,
    FAKE_OWNER_FIREWALL: 4,
    PING_PONG_GUARD: 5,
    ON_MESSAGE_HOOK: 6,
    DEDUP: 7,
    RATE_LIMIT: 8,
    PREFIX_DISPATCH: 9,
    PERMISSION_GUARD: 10,
    EXECUTE: 11
});
const STAGE_COUNT = 11;

// Permission levels (stage 10). 'any' (default) = everyone may run it.
const PERMISSIONS = Object.freeze(['any', 'owner', 'admin', 'bot-admin']);

function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateName(name, what = 'name') {
    if (typeof name !== 'string' || !NAME_RE.test(name)) {
        throw new Error(
            `[mayaCommandRouter] invalid ${what}: ${JSON.stringify(name)} ` +
            '(D-6: English command names only, /^\\.[a-z0-9-]{1,28}$/")'
        );
    }
    return name;
}

function validatePermission(permission) {
    if (permission === undefined || permission === null) return 'any';
    if (typeof permission !== 'string' || !PERMISSIONS.includes(permission)) {
        throw new Error(
            `[mayaCommandRouter] invalid permission: ${JSON.stringify(permission)} ` +
            `(expected one of: ${PERMISSIONS.join(', ')})`
        );
    }
    return permission;
}

// Pass-through stub: does nothing, pipeline moves on.
function passThrough() {
    return undefined;
}

// B9 — default stage 7 (dedup): same tenant+message inside the 5-min
// TTL => { stop:true } (already processed). A message without an id
// passes through (fail-open — never stop what cannot be identified).
// The tenant is ctx.tenant (string) or ctx.tenantId; default 'root'.
function defaultDedupStage(ctx) {
    const m = ctx?.m;
    const messageId = m?.key?.id || ctx?.messageId || ctx?.id || '';
    if (!messageId || typeof messageId !== 'string') return undefined;
    const tenant = typeof ctx?.tenant === 'string' ? ctx.tenant
        : (typeof ctx?.tenant?.id === 'string' ? ctx.tenant.id
        : (typeof ctx?.tenantId === 'string' ? ctx.tenantId : 'root'));
    try {
        if (dedupMod?.isDuplicate?.(tenant, messageId)) {
            return { stop: true, reason: 'duplicate' };
        }
    } catch {}
    return undefined;
}

// D3-5 — default stage 8 (rate-limit): warn-only token-bucket check
// on the raw message (matching has not happened yet at stage 8, so
// there is no command entry — the kind comes from ctx.rateKind when
// the caller knows it, else 'text' which is never bucketed). NEVER
// stops the pipeline in this phase: the warn is logged and dispatch
// continues. Tier-0 admin/control is exempt inside the module.
function defaultRateLimitStage(ctx) {
    try {
        const sessionId = typeof ctx?.tenant === 'string' ? ctx.tenant
            : (typeof ctx?.tenantId === 'string' ? ctx.tenantId : 'root');
        const res = mayaRateLimitMod?.checkOutbound?.({
            sessionId,
            kind: typeof ctx?.rateKind === 'string' ? ctx.rateKind : 'text',
            tier: ctx?.isOwner ? 0 : 1,
            // No loopKey here: matching has not happened yet at stage 8,
            // so there is no command identity to loop on.
            enforce: false // warn-only phase: never block
        });
        if (res?.warn) {
            try { console.warn(`[mayaRateLimit] stage-8 warn-only (${res.reason}): ${String(res.warn).slice(0, 120)}`); } catch {}
        }
    } catch {}
    return undefined;
}

// Default stage 10 — permission guard (built-in; injectable via stages[10]).
// Runs AFTER the match (stage 9) and BEFORE execute (stage 11).
// D4-2 — delegates to mayaRbac.checkRouterPermission (same rules as
// the old inline guard below, which stays as the fallback when the
// module is absent — live dispatch behaviour is unchanged).
function defaultPermissionGuard(ctx, entry) {
    if (!entry) return undefined;
    if (mayaRbacMod?.checkRouterPermission) {
        if (mayaRbacMod.checkRouterPermission(ctx, entry)) return undefined;
        return { stop: true, reason: 'permission-denied' };
    }
    const permission = entry.permission || 'any';
    if (permission === 'any') return undefined;
    if (permission === 'owner' && ctx.isOwner) return undefined;
    if (permission === 'admin' && (ctx.isAdmin || ctx.isOwner)) return undefined;
    if (permission === 'bot-admin' && (ctx.isBotAdmin || ctx.isOwner)) return undefined;
    return { stop: true, reason: 'permission-denied' };
}

// Default stage 11 — execute (built-in; injectable via stages[11]).
// The try/catch lives in dispatch(); this only invokes the command.
function defaultExecute(ctx, entry) {
    if (!entry || typeof entry.execute !== 'function') {
        return { stop: true, reason: 'no-execute' };
    }
    return entry.execute(ctx);
}

const DEFAULT_STAGES = Object.freeze({
    1: passThrough, // tenant resolve + kill-switch (Phase B)
    2: passThrough, // mode check (Phase B)
    3: passThrough, // mute/negation firewall (Phase B)
    4: passThrough, // fake-owner firewall (Phase B)
    5: passThrough, // pingPongGuard (Phase B)
    6: passThrough, // onMessage hook (Phase C)
    7: defaultDedupStage, // dedup (Phase B, B9 — real)
    8: defaultRateLimitStage, // rate-limit (Final Directive D3-5 — warn-only)
    9: null,        // prefix + dispatch — built into dispatch(), not a stage fn
    10: defaultPermissionGuard,
    11: defaultExecute
});

class MayaCommandRouter {
    constructor(options = {}) {
        this._byName = new Map(); // name -> entry
        this._byAlias = new Map(); // alias -> name
        // Stages: caller-supplied fns override defaults per slot (1..11).
        // Stage 9 has no fn (matching is built into dispatch).
        this._stages = {};
        const given = isPlainObject(options.stages) ? options.stages : {};
        for (let n = 1; n <= STAGE_COUNT; n++) {
            if (n === STAGE.PREFIX_DISPATCH) {
                this._stages[n] = null;
                continue;
            }
            const fn = given[n];
            if (fn === undefined || fn === null) {
                this._stages[n] = DEFAULT_STAGES[n];
            } else if (typeof fn !== 'function') {
                throw new Error(`[mayaCommandRouter] stage ${n} must be a function`);
            } else {
                this._stages[n] = fn;
            }
        }
    }

    // Register one command. Throws on any invalid shape or duplicate.
    // Bare-function export is forbidden: register() takes an OBJECT, never fn.
    register(cmd) {
        if (typeof cmd === 'function' || !isPlainObject(cmd)) {
            throw new Error('[mayaCommandRouter] register() takes a command object, never a bare function');
        }
        const name = validateName(cmd.name, 'name');
        if (typeof cmd.execute !== 'function') {
            throw new Error(`[mayaCommandRouter] command ${name} needs an execute function`);
        }
        if (cmd.onMessage !== undefined && cmd.onMessage !== null && typeof cmd.onMessage !== 'function') {
            throw new Error(`[mayaCommandRouter] command ${name}: onMessage must be a function`);
        }
        const aliases = Array.isArray(cmd.aliases) ? cmd.aliases : [];
        for (const alias of aliases) validateName(alias, 'alias');
        const permission = validatePermission(cmd.permission);
        if (this._byName.has(name)) {
            throw new Error(`[mayaCommandRouter] duplicate command name: ${name}`);
        }
        if (this._byAlias.has(name)) {
            throw new Error(`[mayaCommandRouter] duplicate command name: ${name} (collides with an alias)`);
        }
        for (const alias of aliases) {
            if (this._byName.has(alias) || this._byAlias.has(alias)) {
                throw new Error(`[mayaCommandRouter] duplicate alias ${alias} (collides with a command or alias)`);
            }
        }
        const entry = Object.freeze({
            name,
            aliases: Object.freeze([...aliases]),
            category: typeof cmd.category === 'string' ? cmd.category : 'general',
            permission,
            execute: cmd.execute,
            // Stored for Phase C (onMessage hooks run at stage 6); Phase A
            // never calls it — the stage-6 slot is a pass-through stub.
            onMessage: cmd.onMessage || null
        });
        this._byName.set(name, entry);
        for (const alias of aliases) this._byAlias.set(alias, name);
        return entry;
    }

    // Metadata only (no execute fns) — basis for Phase C's .menu-from-registry.
    getRegisteredCommands() {
        return [...this._byName.values()].map((e) => ({
            name: e.name,
            aliases: [...e.aliases],
            category: e.category,
            permission: e.permission
        }));
    }

    has(name) {
        return this._byName.has(name) || this._byAlias.has(name);
    }

    // Tests only: clear the registry (fresh router per test is preferred).
    resetForTests() {
        this._byName.clear();
        this._byAlias.clear();
        return true;
    }

    // Match ctx.text against registered names/aliases (stage 9).
    // Returns the entry or null. Prefix defaults to '.'.
    // Canonical identity is the dot-name (D-6): ctx.prefix is only the
    // trigger character(s) — '!ping' with prefix '!' resolves to the
    // registered '.ping'. A message not starting with the prefix never matches.
    _match(ctx) {
        const prefix = typeof ctx.prefix === 'string' && ctx.prefix ? ctx.prefix : '.';
        const text = typeof ctx.text === 'string' ? ctx.text : '';
        const trimmed = text.trim();
        if (!trimmed.startsWith(prefix)) return null;
        const firstToken = trimmed.slice(prefix.length).split(/\s+/, 1)[0];
        if (!firstToken) return null;
        const name = '.' + firstToken;
        if (this._byName.has(name)) return this._byName.get(name);
        if (this._byAlias.has(name)) return this._byName.get(this._byAlias.get(name));
        return null;
    }

    // Run the pipeline for one message ctx.
    //   ctx = { sock, m, args, text, tenant, isOwner, isAdmin, isBotAdmin, prefix }
    // Returns:
    //   null                            — no registered command matched (legacy path)
    //   { ok:true, value }              — execute ran, value is its return
    //   { ok:true, stopped:true, stage, reason } — a stage consumed the message
    //   { ok:false, reason:'permission-denied', stage:10 } — guard blocked execute
    //   { ok:false, error, stage? }     — execute (or a stage) threw; never throws out
    dispatch(ctx) {
        try {
            if (!isPlainObject(ctx)) {
                throw new TypeError('[mayaCommandRouter] dispatch(ctx) needs a context object');
            }
            const safeCtx = ctx;
            // Stages 1..8 (pre-match): each may stop the pipeline.
            for (let n = 1; n <= 8; n++) {
                const fn = this._stages[n];
                if (typeof fn !== 'function') continue;
                const res = fn(safeCtx, null);
                if (res && res.stop === true) {
                    return { ok: true, stopped: true, stage: n, reason: res.reason || 'stopped' };
                }
            }
            // Stage 9 — prefix + dispatch (match). No match => legacy path.
            const entry = this._match(safeCtx);
            if (!entry) return null;
            // Stage 10 — permission guard (after match, before execute).
            const guard = this._stages[STAGE.PERMISSION_GUARD];
            if (typeof guard === 'function') {
                const res = guard(safeCtx, entry);
                if (res && res.stop === true) {
                    return { ok: false, reason: res.reason || 'permission-denied', stage: STAGE.PERMISSION_GUARD };
                }
            }
            // Stage 11 — execute (per-command try/catch lives here).
            // execute may be async: a returned thenable is awaited into
            // { ok:true, value } / { ok:false, error } (dispatch then returns
            // a Promise). Sync results stay synchronous. Stages 1–10 are sync.
            const execFn = this._stages[STAGE.EXECUTE];
            if (typeof execFn === 'function') {
                const value = execFn(safeCtx, entry);
                if (value && typeof value.then === 'function') {
                    return value.then(
                        (v) => ({ ok: true, value: v }),
                        (err) => ({ ok: false, error: err })
                    );
                }
                return { ok: true, value };
            }
            return { ok: false, reason: 'no-execute', stage: STAGE.EXECUTE };
        } catch (err) {
            return { ok: false, error: err };
        }
    }
}

// Default (module-level) router — the §3.4 literal API delegates to it.
// Prefer createRouter() for isolated instances (tests, Phase C wiring).
const _defaultRouter = new MayaCommandRouter();

function createRouter(options = {}) {
    return new MayaCommandRouter(options);
}

module.exports = {
    STAGE,
    STAGE_COUNT,
    NAME_RE,
    createRouter,
    MayaCommandRouter,
    // §3.4 literal API (default router instance).
    register: (cmd) => _defaultRouter.register(cmd),
    dispatch: (ctx) => _defaultRouter.dispatch(ctx),
    getRegisteredCommands: () => _defaultRouter.getRegisteredCommands(),
    has: (name) => _defaultRouter.has(name),
    resetForTests: () => _defaultRouter.resetForTests(),
    _defaultRouter
};
