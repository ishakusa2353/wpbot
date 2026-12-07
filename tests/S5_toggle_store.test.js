'use strict';
/**
 * Maya FINAL DIRECTIVE §5 — D5-1 toggle store tests.
 *
 * S5_toggle_store: per-tenant isolation; legacy read-through; write
 * invalidates the cache; bad key/value throws; atomic write (no .tmp
 * leftovers); MODE legacy sync (Q23); Q28 security scope; defaults.
 * tmpDir-isolated (never touches the repo data/ dir).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require('../lib/mayaToggleStore');
const mayaSettingsCache = require('../lib/mayaSettingsCache');

function tmpData() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s5-store-'));
    store.setDataDirForTests(dir);
    mayaSettingsCache.resetForTests();
    return dir;
}

function writeLegacy(dir, file, obj) {
    fs.writeFileSync(path.join(dir, file), JSON.stringify(obj), 'utf8');
}

test('defaults: fresh tenant resolves mode public, human/voice on, rest off', async () => {
    const dir = tmpData();
    assert.equal(await store.getToggle('root', 'mode'), 'public');
    assert.equal(await store.getToggle('root', 'human'), true);
    assert.equal(await store.getToggle('root', 'voice'), true);
    for (const k of ['autostatus', 'autoread', 'autotyping', 'autoreact', 'anticall', 'pmblocker', 'antidelete', 'autostatusReact']) {
        assert.equal(await store.getToggle('root', k), false, k);
    }
    assert.equal(dir.length > 0, true);
});

test('per-tenant isolation: A on, B still default; getAllToggles returns 23 keys', async () => {
    tmpData();
    await store.setToggle('tenantA', 'autostatus', true);
    assert.equal(await store.getToggle('tenantA', 'autostatus'), true);
    assert.equal(await store.getToggle('tenantB', 'autostatus'), false);
    const all = await store.getAllToggles('tenantA');
    assert.equal(Object.keys(all).length, 23, '22 keys + linklimit (v6.0 Unit 7 SET-A)');
    assert.equal(all.autostatus, true);
    assert.equal(all.mode, 'public');
    assert.equal(all.linklimit, 1, 'linklimit default 1/day');
});

test('legacy read-through: global files answer when no tenant file exists', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoStatus.json', { enabled: true });
    writeLegacy(dir, 'autoread.json', { enabled: true });
    writeLegacy(dir, 'userGroupData.json', { autoReaction: true, humanPersona: false });
    assert.equal(await store.getToggle('root', 'autostatus'), true);
    assert.equal(await store.getToggle('root', 'autoread'), true);
    assert.equal(await store.getToggle('root', 'autoreact'), true);
    assert.equal(await store.getToggle('root', 'human'), false);
    // voice: no top-level `enabled` in voice_prefs.json -> default on.
    writeLegacy(dir, 'voice_prefs.json', { chats: {} });
    assert.equal(await store.getToggle('root', 'voice'), true);
    writeLegacy(dir, 'voice_prefs.json', { enabled: false });
    mayaSettingsCache.resetForTests();
    assert.equal(await store.getToggle('root', 'voice'), false);
});

test('tenant write wins over legacy; cache invalidated on write', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoStatus.json', { enabled: true });
    assert.equal(await store.getToggle('root', 'autostatus'), true);
    assert.equal(mayaSettingsCache._cachedCountForTests() >= 1, true);
    await store.setToggle('root', 'autostatus', false);
    assert.equal(mayaSettingsCache._cachedCountForTests(), 0);
    assert.equal(await store.getToggle('root', 'autostatus'), false);
});

test('invalid key / value / tenantId throws (never a silent default)', async () => {
    tmpData();
    await assert.rejects(store.getToggle('root', 'nope'), /unknown toggle key/);
    await assert.rejects(store.setToggle('root', 'nope', true), /unknown toggle key/);
    await assert.rejects(store.setToggle('root', 'autostatus', 'maybe'), /invalid value/);
    await assert.rejects(store.setToggle('root', 'mode', 'loud'), /invalid value for 'mode'/);
    await assert.rejects(store.getToggle('../evil', 'autostatus'), /invalid tenantId/);
    await assert.rejects(store.getToggle('', 'autostatus'), /invalid tenantId/);
    // 'on'/'off' strings are accepted and normalised.
    const r = await store.setToggle('root', 'autostatus', 'on');
    assert.equal(r.value, true);
    assert.equal(await store.setToggle('root', 'autostatus', 'off').then((x) => x.value), false);
});

test('atomic write: valid JSON on disk, no .tmp leftovers', async () => {
    const dir = tmpData();
    await store.setToggle('root', 'pmblocker', true);
    const file = path.join(dir, 'tenants', 'root', 'toggles.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(parsed.pmblocker, true);
    const leftovers = fs.readdirSync(path.join(dir, 'tenants', 'root')).filter((f) => f.includes('.tmp-'));
    assert.equal(leftovers.length, 0);
});

test('MODE (Q23): write syncs legacy messageCount.json isPublic; read follows it', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'messageCount.json', { isPublic: false });
    assert.equal(await store.getToggle('root', 'mode'), 'private');
    await store.setToggle('root', 'mode', 'public');
    const legacy = JSON.parse(fs.readFileSync(path.join(dir, 'messageCount.json'), 'utf8'));
    assert.equal(legacy.isPublic, true);
    mayaSettingsCache.resetForTests();
    assert.equal(await store.getToggle('root', 'mode'), 'public');
    const flipped = await store.flipToggle('root', 'mode');
    assert.equal(flipped.value, 'private');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'messageCount.json'), 'utf8')).isPublic, false);
});

test('Q28 scope: security keys read fail-closed, ui keys fall back', () => {
    assert.equal(store.scopeForKey('anticall'), 'security');
    assert.equal(store.scopeForKey('pmblocker'), 'security');
    assert.equal(store.scopeForKey('antidelete'), 'security');
    for (const k of ['mode', 'autostatus', 'autoread', 'autotyping', 'autoreact', 'human', 'voice', 'autostatusReact']) {
        assert.equal(store.scopeForKey(k), 'ui', k);
    }
});

test('security scope actually throws on load timeout (fail-closed), ui returns default', async () => {
    tmpData();
    // Slow loader: cache timeout is 300ms by default; use a 5ms timeout
    // override so the test is fast.
    const slow = () => new Promise((r) => setTimeout(() => r(true), 200));
    await assert.rejects(
        mayaSettingsCache.get('root', 'security', 'toggles:anticall', slow, { timeoutMs: 5 }),
        /fail-closed/
    );
    const ui = await mayaSettingsCache.get('root', 'ui', 'toggles:autostatus', slow, {
        timeoutMs: 5, defaultValue: false
    });
    assert.equal(ui, false);
    mayaSettingsCache.resetForTests();
});

test('HF1-B autostatusReact: 11th key, legacy autoStatus.json reactOn read-through', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoStatus.json', { enabled: false, reactOn: true });
    assert.equal(await store.getToggle('root', 'autostatusReact'), true);
    assert.equal(await store.getToggle('root', 'autostatus'), false);
    await store.setToggle('root', 'autostatusReact', false);
    assert.equal(await store.getToggle('root', 'autostatusReact'), false);
    const det = await store.getToggleDetailed('root', 'autostatusReact');
    assert.equal(det.source, 'tenant');
    assert.equal((await store.getAllToggles('root')).autostatusReact, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'autoStatus.json'), 'utf8')).reactOn, true, 'legacy file never rewritten');
});

test('getToggleDetailed reports provenance (tenant vs legacy vs default)', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoStatus.json', { enabled: true });
    const legacy = await store.getToggleDetailed('root', 'autostatus');
    assert.equal(legacy.source, 'legacy:autoStatus.json');
    assert.equal(legacy.value, true);
    await store.setToggle('root', 'autostatus', false);
    const tenant = await store.getToggleDetailed('root', 'autostatus');
    assert.equal(tenant.source, 'tenant');
    const def = await store.getToggleDetailed('root', 'autoread');
    assert.equal(def.source, 'default');
    assert.equal(def.value, false);
});
