// ─────────────────────────────────────────────────────────────────────────────
// Stage 3 Phase A — A5: mayaCommandRouter tests (plan §6 A5 row + §4 stages).
//
// Plain node:test + node:assert/strict. No file I/O, no process.chdir, no
// repo writes — the router is pure in-memory (fresh instance per test).
// ─────────────────────────────────────────────────────────────────────────────

const assert = require('node:assert/strict');
const { test } = require('node:test');

const routerMod = require('../lib/mayaCommandRouter');
const { createRouter, STAGE } = routerMod;

let _midSeq = 0;

function baseCtx(overrides = {}) {
    // B9: every baseCtx is a DISTINCT message — a fixed id would trip
    // the real stage-7 dedup on the second dispatch in a test.
    const mid = `mid-${++_midSeq}`;
    return {
        sock: { fake: 'sock' },
        m: { key: { id: mid } },
        args: [],
        text: '.ping',
        tenant: 'root',
        isOwner: false,
        isAdmin: false,
        isBotAdmin: false,
        prefix: '.',
        ...overrides
    };
}

function pingCmd(overrides = {}) {
    return {
        name: '.ping',
        category: 'utility',
        permission: 'any',
        execute: () => 'pong',
        ...overrides
    };
}

// ---------------- T1: stage order 1..11 (mock stages, firewall before execute) ----------------
test('T1: stage order — 1..8 run in order, permission (10) before execute (11)', () => {
    const order = [];
    const stages = {};
    for (let n = 1; n <= 8; n++) {
        stages[n] = () => { order.push(n); return undefined; };
    }
    const router = createRouter({ stages });
    let executed = false;
    router.register(pingCmd({
        name: '.ping',
        permission: 'owner',
        execute: () => { executed = true; return 'pong'; }
    }));
    // Non-owner: stages 1..8 run, then stage 10 denies, stage 11 never runs.
    const denied = router.dispatch(baseCtx({ text: '.ping', isOwner: false }));
    assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8], 'stages 1..8 in order');
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'permission-denied');
    assert.equal(denied.stage, 10);
    assert.equal(executed, false, 'execute must not run after a denied guard');
    // Owner: same order, then execute runs last.
    order.length = 0;
    const ok = router.dispatch(baseCtx({ text: '.ping', isOwner: true }));
    assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8], 'stages 1..8 in order (owner)');
    assert.equal(ok.ok, true);
    assert.equal(ok.value, 'pong');
    assert.equal(executed, true, 'execute runs last');
});

// ---------------- T2: hook { stop:true } stops the pipeline ----------------
test('T2: stage returning { stop:true } consumes the message — execute never runs', () => {
    const router = createRouter({ stages: { 3: () => ({ stop: true, reason: 'muted' }) } });
    let executed = false;
    router.register(pingCmd({ execute: () => { executed = true; } }));
    const res = router.dispatch(baseCtx({ text: '.ping' }));
    assert.equal(res.ok, true);
    assert.equal(res.stopped, true);
    assert.equal(res.stage, 3);
    assert.equal(res.reason, 'muted');
    assert.equal(executed, false);
    // Stage 6 (onMessage hook slot) stopping also works.
    const router6 = createRouter({ stages: { 6: () => ({ stop: true }) } });
    let executed6 = false;
    router6.register(pingCmd({ execute: () => { executed6 = true; } }));
    const res6 = router6.dispatch(baseCtx({ text: '.ping' }));
    assert.equal(res6.stopped, true);
    assert.equal(res6.stage, 6);
    assert.equal(executed6, false);
});

// ---------------- T3: duplicate names/aliases rejected ----------------
test('T3: duplicate command name or alias throws', () => {
    const router = createRouter();
    router.register(pingCmd());
    assert.throws(() => router.register(pingCmd()), /duplicate command name/);
    assert.throws(() => router.register(pingCmd({ name: '.pong', aliases: ['.ping'] })), /duplicate alias/);
    router.register(pingCmd({ name: '.pong', aliases: ['.p'] }));
    assert.throws(() => router.register(pingCmd({ name: '.p2', aliases: ['.p'] })), /duplicate alias/);
    assert.throws(() => router.register(pingCmd({ name: '.p' })), /duplicate command name/);
});

// ---------------- T4: name validation (D-6: English names only) ----------------
test('T4: name validation — D-6 English names only, bare-function register rejected', () => {
    const router = createRouter();
    // Valid boundaries.
    router.register(pingCmd({ name: '.a' }));
    router.register(pingCmd({ name: '.a-b-c-123' }));
    router.register(pingCmd({ name: '.' + 'x'.repeat(28) })); // exactly 28 after dot
    // Invalid names.
    for (const bad of ['ping', '.Ping', '.PING', '.with space', '.with.dot', '.বাংলা', '', '.', '.a_b', '.a/b', null, 123, undefined]) {
        assert.throws(() => router.register(pingCmd({ name: bad })), /invalid name/, `must reject ${JSON.stringify(bad)}`);
    }
    assert.throws(() => router.register(pingCmd({ name: '.' + 'x'.repeat(29) })), /invalid name/, '29 chars after dot rejected');
    // Bare-function export is forbidden.
    assert.throws(() => router.register(() => 'pong'), /bare function/);
    assert.throws(() => router.register(null), /command object/);
    assert.throws(() => router.register('ping'), /command object/);
    // execute must be a function; onMessage must be a function if present.
    assert.throws(() => router.register({ name: '.noexec' }), /execute/);
    assert.throws(() => router.register(pingCmd({ onMessage: 'yes' })), /onMessage/);
    // Bad permission.
    assert.throws(() => router.register(pingCmd({ permission: 'superuser' })), /invalid permission/);
    // Alias validation.
    assert.throws(() => router.register(pingCmd({ name: '.ok1', aliases: ['bad'] })), /invalid alias/);
});

// ---------------- T5: permission guard before execute ----------------
test('T5: permission guard runs before execute (owner/admin/bot-admin)', () => {
    const router = createRouter();
    const calls = [];
    router.register(pingCmd({ name: '.own', permission: 'owner', execute: () => { calls.push('own'); return 'o'; } }));
    router.register(pingCmd({ name: '.adm', permission: 'admin', execute: () => { calls.push('adm'); return 'a'; } }));
    router.register(pingCmd({ name: '.ba', permission: 'bot-admin', execute: () => { calls.push('ba'); return 'b'; } }));
    router.register(pingCmd({ name: '.any', permission: 'any', execute: () => { calls.push('any'); return 'n'; } }));
    // Stranger: only 'any' runs.
    assert.equal(router.dispatch(baseCtx({ text: '.own' })).reason, 'permission-denied');
    assert.equal(router.dispatch(baseCtx({ text: '.adm' })).reason, 'permission-denied');
    assert.equal(router.dispatch(baseCtx({ text: '.ba' })).reason, 'permission-denied');
    assert.equal(router.dispatch(baseCtx({ text: '.any' })).ok, true);
    assert.deepEqual(calls, ['any']);
    // Group admin (not owner): admin + any run; owner-only still denied.
    assert.equal(router.dispatch(baseCtx({ text: '.own', isAdmin: true })).reason, 'permission-denied');
    assert.equal(router.dispatch(baseCtx({ text: '.adm', isAdmin: true })).ok, true);
    assert.equal(router.dispatch(baseCtx({ text: '.ba', isAdmin: true })).reason, 'permission-denied');
    // Bot admin: bot-admin + any run.
    assert.equal(router.dispatch(baseCtx({ text: '.ba', isBotAdmin: true })).ok, true);
    // Owner: everything runs (owner implies admin + bot-admin).
    assert.equal(router.dispatch(baseCtx({ text: '.own', isOwner: true })).ok, true);
    assert.equal(router.dispatch(baseCtx({ text: '.adm', isOwner: true })).ok, true);
    assert.equal(router.dispatch(baseCtx({ text: '.ba', isOwner: true })).ok, true);
    assert.deepEqual(calls, ['any', 'adm', 'ba', 'own', 'adm', 'ba']);
});

// ---------------- T6: execute throw -> { ok:false } (sync + async) ----------------
test('T6: execute throw becomes { ok:false, error } — dispatch never throws', async () => {
    const router = createRouter();
    const boom = new Error('kaboom');
    router.register(pingCmd({ name: '.boom', execute: () => { throw boom; } }));
    const res = router.dispatch(baseCtx({ text: '.boom' }));
    assert.equal(res.ok, false);
    assert.equal(res.error, boom);
    // Async execute rejection -> { ok:false, error } via the returned promise.
    router.register(pingCmd({ name: '.aboom', execute: async () => { throw boom; } }));
    const asyncRes = await router.dispatch(baseCtx({ text: '.aboom' }));
    assert.equal(asyncRes.ok, false);
    assert.equal(asyncRes.error, boom);
    // Async execute success -> { ok:true, value }.
    router.register(pingCmd({ name: '.aok', execute: async () => 'async-pong' }));
    const asyncOk = await router.dispatch(baseCtx({ text: '.aok' }));
    assert.equal(asyncOk.ok, true);
    assert.equal(asyncOk.value, 'async-pong');
});

// ---------------- T7: unknown command -> null (legacy path) ----------------
test('T7: unknown command returns null — legacy path in Phase C', () => {
    const router = createRouter();
    router.register(pingCmd());
    assert.equal(router.dispatch(baseCtx({ text: '.unknown' })), null);
    assert.equal(router.dispatch(baseCtx({ text: 'ping' })), null); // no prefix
    assert.equal(router.dispatch(baseCtx({ text: '' })), null);
    assert.equal(router.dispatch(baseCtx({ text: '   ' })), null);
    assert.equal(router.dispatch(baseCtx({ text: '.pingx' })), null); // not a prefix-match
    // But the registered command still matches with args.
    assert.equal(router.dispatch(baseCtx({ text: '.ping hello world' })).ok, true);
    // Non-object ctx throws a TypeError out of dispatch? No — dispatch catches
    // it into { ok:false } (never throws out).
    const bad = router.dispatch(null);
    assert.equal(bad.ok, false);
    assert.ok(bad.error instanceof TypeError);
});

// ---------------- T8: ctx shape + custom prefix + aliases ----------------
test('T8: execute receives the full ctx; custom prefix; aliases resolve', () => {
    const router = createRouter();
    let seen = null;
    router.register(pingCmd({
        name: '.ping',
        aliases: ['.p'],
        execute: (ctx) => { seen = ctx; return 'pong'; }
    }));
    const ctx = baseCtx({ text: '.ping a b c', args: ['a', 'b', 'c'] });
    assert.equal(router.dispatch(ctx).ok, true);
    assert.equal(seen, ctx, 'execute gets the exact ctx object');
    assert.equal(seen.sock.fake, 'sock');
    assert.equal(seen.m.key.id, ctx.m.key.id, 'execute gets the ctx message id');
    assert.deepEqual(seen.args, ['a', 'b', 'c']);
    assert.equal(seen.text, '.ping a b c');
    assert.equal(seen.tenant, 'root');
    assert.equal(seen.prefix, '.');
    // Alias resolves to the same command.
    assert.equal(router.dispatch(baseCtx({ text: '.p' })).ok, true);
    // Custom prefix: '!' matches '!ping', '.' does not match '!ping'.
    const bang = createRouter();
    bang.register(pingCmd({ execute: () => 'bang' }));
    assert.equal(bang.dispatch(baseCtx({ text: '!ping', prefix: '!' })).ok, true);
    assert.equal(bang.dispatch(baseCtx({ text: '.ping', prefix: '!' })), null);
    assert.equal(bang.dispatch(baseCtx({ text: '!ping', prefix: '.' })), null);
});

// ---------------- T9: registry metadata + has + reset ----------------
test('T9: getRegisteredCommands returns metadata only; has/reset work', () => {
    const router = createRouter();
    const onMessage = () => {};
    router.register(pingCmd({ name: '.ping', aliases: ['.p'], category: 'utility', permission: 'owner', onMessage }));
    router.register(pingCmd({ name: '.pong', category: 'fun' }));
    const list = router.getRegisteredCommands();
    assert.equal(list.length, 2);
    const pingMeta = list.find((c) => c.name === '.ping');
    assert.deepEqual(pingMeta, { name: '.ping', aliases: ['.p'], category: 'utility', permission: 'owner' });
    assert.equal('execute' in pingMeta, false, 'execute fn must not leak into metadata');
    assert.equal(router.has('.ping'), true);
    assert.equal(router.has('.p'), true);
    assert.equal(router.has('.nope'), false);
    assert.equal(router.resetForTests(), true);
    assert.deepEqual(router.getRegisteredCommands(), []);
    assert.equal(router.dispatch(baseCtx({ text: '.ping' })), null);
});

// ---------------- T10: stage throw -> { ok:false } (dispatch never throws) ----------------
test('T10: a throwing stage becomes { ok:false, error } — dispatch never throws', () => {
    const router = createRouter({ stages: { 2: () => { throw new Error('stage-2 boom'); } } });
    router.register(pingCmd());
    const res = router.dispatch(baseCtx({ text: '.ping' }));
    assert.equal(res.ok, false);
    assert.match(res.error.message, /stage-2 boom/);
    // Module-level API (default router, §3.4 literal): register/dispatch work
    // and resetForTests clears it.
    routerMod.resetForTests();
    routerMod.register({ name: '.mod', execute: () => 'mod-ok' });
    assert.equal(routerMod.dispatch(baseCtx({ text: '.mod' })).value, 'mod-ok');
    assert.equal(routerMod.getRegisteredCommands().length, 1);
    assert.equal(routerMod.resetForTests(), true);
    assert.deepEqual(routerMod.getRegisteredCommands(), []);
});
