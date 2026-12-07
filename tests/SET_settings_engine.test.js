'use strict';
/**
 * Maya v6.0 Unit 7 (SET-A) — Settings v2.0 schema engine tests.
 *
 * tests/SET_settings_engine.test.js: the typed schema table (23 global
 * + 14 group keys, every field present, descriptions ≤72 chars);
 * validateValue per type (boolean / enum / number 0–5 / string);
 * linklimit range agreement between the engine schema and the store
 * constants; global writes go through the atomic toggle store
 * (file content verified); group writes go through the userGroupData
 * store (dedicated setters where they exist, direct record mutation
 * elsewhere — fake store, never the repo's real data/); footer =
 * brandFooter constant (Unit 6, no second footer invented).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = require('../lib/settings/engine');
const store = require('../lib/mayaToggleStore');
const cache = require('../lib/mayaSettingsCache');

function scratchStore() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-set-engine-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    return dir;
}

function makeFakeGroupStore() {
    const data = {
        chatbot: {}, safeMode: {}, antilink: {}, antibadword: {}, antitag: {},
        antibot: {}, welcome: {}, goodbye: {}, antidemote: {}, antipromote: {},
        antiforeign: {}, antistatusmention: {}, events: {}, gcpresence: {}
    };
    const calls = [];
    const fake = {
        data, calls,
        loadUserGroupData: () => data,
        saveUserGroupData: async (d, immediate) => { calls.push(['save', immediate]); return true; },
        setChatbot: async (gid, enabled, opts) => {
            calls.push(['setChatbot', gid, enabled]);
            data.chatbot[gid] = { enabled, ownerLocked: !enabled && Boolean(opts?.byOwner) };
        },
        setAntilink: async (gid, type, action) => {
            calls.push(['setAntilink', gid, type, action]);
            data.antilink[gid] = { enabled: true, action, type };
        },
        removeAntilink: async (gid) => { calls.push(['removeAntilink', gid]); delete data.antilink[gid]; },
        setAntibadword: async (gid, type, action) => {
            calls.push(['setAntibadword', gid, type, action]);
            data.antibadword[gid] = { enabled: true, action, type };
        },
        removeAntibadword: async (gid) => { calls.push(['removeAntibadword', gid]); delete data.antibadword[gid]; },
        setAntitag: async (gid, type, action) => {
            calls.push(['setAntitag', gid, type, action]);
            data.antitag[gid] = { enabled: true, action, type };
        },
        removeAntitag: async (gid) => { calls.push(['removeAntitag', gid]); delete data.antitag[gid]; },
        addWelcome: async (gid, enabled) => { calls.push(['addWelcome', gid, enabled]); data.welcome[gid] = { enabled }; },
        delWelcome: async (gid) => { calls.push(['delWelcome', gid]); delete data.welcome[gid]; },
        addGoodbye: async (gid, enabled) => { calls.push(['addGoodbye', gid, enabled]); data.goodbye[gid] = { enabled }; },
        delGoodbye: async (gid) => { calls.push(['delGoodbye', gid]); delete data.goodbye[gid]; },
        setGroupSafeMode: async (gid, enabled) => {
            calls.push(['setGroupSafeMode', gid, enabled]);
            data.safeMode[gid] = { enabled, updatedAt: Date.now() };
        }
    };
    return fake;
}

test('schema: 23 global + 14 group keys; every entry fully specified', () => {
    const schema = engine.getSchema();
    assert.equal(schema.length, 37);
    const global = schema.filter((s) => s.scope === 'global');
    const group = schema.filter((s) => s.scope === 'group');
    assert.equal(global.length, 23);
    assert.equal(group.length, 14);
    // The 23 global keys are exactly the toggle-store keys.
    assert.deepEqual(global.map((s) => s.key).sort(), [...store.TOGGLE_KEYS].sort());
    for (const s of schema) {
        assert.ok(s.id && s.key && s.category && s.type, s.key);
        assert.ok('default' in s, s.key);
        assert.equal(s.ownerOnly, true, s.key);
        assert.ok(s.label && s.label.length <= 24, s.key);
        assert.ok(s.desc && s.desc.length <= 72, `${s.key}: ${s.desc}`);
        if (s.type === 'enum') assert.ok(Array.isArray(s.options) && s.options.length >= 2, s.key);
        if (s.type === 'number') assert.ok(Number.isInteger(s.min) && Number.isInteger(s.max) && s.min < s.max, s.key);
    }
    // Categories: 5 (4 display + group).
    assert.deepEqual(engine.CATEGORIES.map((c) => c.id), ['core', 'security', 'ai', 'media', 'group']);
    assert.deepEqual(engine.listByCategory('core').map((s) => s.key), [
        'mode', 'autostatus', 'autoread', 'autotyping', 'autoreact',
        'autostatusReact', 'autobio', 'autolike', 'presence', 'reaction', 'startmessage'
    ]);
    assert.deepEqual(engine.listByCategory('media').map((s) => s.key), ['stickerwm', 'linklimit']);
    assert.equal(engine.getSetting('nope'), null);
    assert.equal(engine.getSetting('antilink').scope, 'group');
    assert.equal(engine.getSetting('mode').type, 'enum');
});

test('validateValue: boolean / enum / number / string per type', () => {
    assert.deepEqual(engine.validateValue('autostatus', true), { ok: true, value: true });
    assert.deepEqual(engine.validateValue('autostatus', 'চালু'), { ok: true, value: true });
    assert.deepEqual(engine.validateValue('autostatus', 'off'), { ok: true, value: false });
    assert.equal(engine.validateValue('autostatus', 'maybe').ok, false);
    assert.deepEqual(engine.validateValue('mode', 'private'), { ok: true, value: 'private' });
    assert.deepEqual(engine.validateValue('mode', 'PUBLIC'), { ok: true, value: 'public' });
    assert.equal(engine.validateValue('mode', 'bogus').ok, false);
    assert.deepEqual(engine.validateValue('linklimit', 3), { ok: true, value: 3 });
    assert.deepEqual(engine.validateValue('linklimit', '5'), { ok: true, value: 5 });
    assert.equal(engine.validateValue('linklimit', 6).ok, false);
    assert.equal(engine.validateValue('linklimit', -1).ok, false);
    assert.equal(engine.validateValue('linklimit', 2.5).ok, false);
    assert.equal(engine.validateValue('linklimit', 'abc').ok, false);
    assert.deepEqual(engine.validateValue('antistatusmention', 'kick'), { ok: true, value: 'kick' });
    assert.equal(engine.validateValue('antistatusmention', 'ban').ok, false);
    assert.deepEqual(engine.validateValue('reaction', 'random'), { ok: true, value: 'random' });
    assert.deepEqual(engine.validateValue('reaction', '❤️'), { ok: true, value: '❤️' });
    assert.equal(engine.validateValue('reaction', 'hello').ok, false);
    assert.equal(engine.validateValue('nope', true).ok, false);
});

test('linklimit range: engine schema and store constants agree (0–5)', () => {
    const entry = engine.getSetting('linklimit');
    assert.equal(entry.min, store.LINKLIMIT_MIN);
    assert.equal(entry.max, store.LINKLIMIT_MAX);
    assert.equal(entry.min, 0);
    assert.equal(entry.max, 5);
    assert.equal(entry.default, store.DEFAULTS.linklimit);
});

test('setSetting (global): writes through the atomic toggle store — file content verified', async () => {
    const dir = scratchStore();
    const r1 = await engine.setSetting('root', 'autostatus', true);
    assert.deepEqual(r1, { key: 'autostatus', value: true, source: 'tenant' });
    const r2 = await engine.setSetting('root', 'linklimit', 3);
    assert.deepEqual(r2, { key: 'linklimit', value: 3, source: 'tenant' });
    const r3 = await engine.setSetting('root', 'mode', 'private');
    assert.deepEqual(r3, { key: 'mode', value: 'private', source: 'tenant' });
    const written = JSON.parse(fs.readFileSync(path.join(dir, 'tenants', 'root', 'toggles.json'), 'utf8'));
    assert.equal(written.autostatus, true);
    assert.equal(written.linklimit, 3);
    assert.equal(written.mode, 'private');
    // No torn write: the file parses as clean JSON with exactly our keys.
    assert.deepEqual(Object.keys(written).sort(), ['autostatus', 'linklimit', 'mode']);
    await assert.rejects(() => engine.setSetting('root', 'linklimit', 9), /0–5/);
    await assert.rejects(() => engine.setSetting('root', 'nope', true), /unknown setting/);
    // Group key without a chat -> throws (never silently writes global).
    await assert.rejects(() => engine.setSetting('root', 'antilink', true), /শুধু গ্রুপে/);
});

test('setGroupSetting: dedicated setters where they exist (fake store)', async () => {
    const fake = makeFakeGroupStore();
    const gid = '120363000000000001@g.us';
    assert.deepEqual(await engine.setGroupSetting(gid, 'chatbot', true, fake), { key: 'chatbot', value: true, source: 'group' });
    assert.equal(fake.data.chatbot[gid].enabled, true);
    assert.deepEqual(await engine.setGroupSetting(gid, 'chatbot', false, fake), { key: 'chatbot', value: false, source: 'group' });
    assert.equal(fake.data.chatbot[gid].ownerLocked, true, 'owner turning chatbot off locks it (existing semantic)');
    assert.deepEqual(await engine.setGroupSetting(gid, 'antilink', true, fake), { key: 'antilink', value: true, source: 'group' });
    assert.equal(fake.data.antilink[gid].enabled, true);
    assert.deepEqual(await engine.setGroupSetting(gid, 'antilink', false, fake), { key: 'antilink', value: false, source: 'group' });
    assert.equal(fake.data.antilink[gid], undefined);
    assert.deepEqual(await engine.setGroupSetting(gid, 'welcome', true, fake), { key: 'welcome', value: true, source: 'group' });
    assert.deepEqual(await engine.setGroupSetting(gid, 'goodbye', true, fake), { key: 'goodbye', value: true, source: 'group' });
    assert.deepEqual(await engine.setGroupSetting(gid, 'safe', false, fake), { key: 'safe', value: false, source: 'group' });
    assert.equal(fake.data.safeMode[gid].enabled, false);
    assert.deepEqual(await engine.setGroupSetting(gid, 'antistatusmention', 'warn', fake), { key: 'antistatusmention', value: 'warn', source: 'group' });
    assert.equal(fake.data.antistatusmention[gid], 'warn');
    await assert.rejects(() => engine.setGroupSetting(gid, 'antistatusmention', 'ban', fake), /off\/warn\/kick/);
    await assert.rejects(() => engine.setGroupSetting(gid, 'nope', true, fake), /unknown setting/);
    await assert.rejects(() => engine.setGroupSetting(gid, 'mode', 'private', fake), /not a group setting/);
});

test('setGroupSetting: direct record mutation when no dedicated setter exists', async () => {
    // A store with ONLY load/save: every group key falls back to the
    // direct-mutation path (reader-expected shape + immediate persist).
    const data = {};
    const calls = [];
    const bare = {
        loadUserGroupData: () => data,
        saveUserGroupData: async (d, immediate) => { calls.push(['save', immediate]); return true; }
    };
    const gid = '120363000000000002@g.us';
    assert.deepEqual(await engine.setGroupSetting(gid, 'antibot', true, bare), { key: 'antibot', value: true, source: 'group' });
    assert.equal(data.antibot[gid].enabled, true);
    assert.deepEqual(calls, [['save', true]]);
    assert.deepEqual(await engine.setGroupSetting(gid, 'antidemote', true, bare), { key: 'antidemote', value: true, source: 'group' });
    assert.deepEqual(await engine.setGroupSetting(gid, 'antilink', true, bare), { key: 'antilink', value: true, source: 'group' });
    assert.equal(data.antilink[gid].enabled, true);
    // Reads round-trip through the same shape.
    assert.equal(engine.getGroupSetting(gid, 'antibot', bare), true);
    assert.equal(engine.getGroupSetting(gid, 'antidemote', bare), true);
    assert.equal(engine.getGroupSetting(gid, 'events', bare), false, 'unset group key -> schema default');
    assert.equal(engine.getGroupSetting(gid, 'antistatusmention', bare), 'off');
});

test('describeValue: badges / enum upper / number / text', () => {
    assert.equal(engine.describeValue('autostatus', true), '🟢 ON');
    assert.equal(engine.describeValue('autostatus', false), '⚪ OFF');
    assert.equal(engine.describeValue('mode', 'private'), 'PRIVATE');
    assert.equal(engine.describeValue('linklimit', 3), '3');
    assert.equal(engine.describeValue('presence', 'typing'), 'TYPING');
    assert.equal(engine.describeValue('stickerwm', 'Maya'), '"Maya"');
    assert.equal(engine.describeValue('stickerwm', ''), '—');
});

test('footer: settings uses the ONE brandFooter constant (Unit 6) — no second footer', () => {
    const settings = require('../settings');
    const brand = require('../lib/ui/brandFooter');
    assert.equal(settings.maya?.ui?.footerText, brand.BRAND_FOOTER);
    assert.equal(brand.BRAND_FOOTER, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    // The settings command reads the same constant (no own literal).
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'settings.js'), 'utf8');
    assert.match(src, /settings\.maya\?\.ui\?\.footerText/);
    assert.doesNotMatch(src, /Maya v1\.0\.0 ULTRA/);
});
