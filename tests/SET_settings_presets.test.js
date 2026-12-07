'use strict';
// v6.0 Unit 8 (SET-B) — Settings v2.0 presets.
// Pins: each of the 4 Prime-confirmed bundles applies EXACTLY its
// specified values (flat `values` map, global + group keys together),
// aliases resolve, one-tap apply goes through the SET-A engine +
// atomic store, and only CHANGED keys record a history entry
// (type 'preset', via 'preset:<id>'). Unknown keys / values are
// rejected BEFORE anything is written (whole-bundle validation).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const presets = require('../lib/settings/presets');
const history = require('../lib/settings/history');
const store = require('../lib/mayaToggleStore');
const engine = require('../lib/settings/engine');

function freshTmp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-presets-'));
    store.setDataDirForTests(dir);
    history.setDataDirForTests(dir);
    return dir;
}

// The four bundles, exactly as Prime confirmed 2026-12-02 14:38.
// Keys NOT listed in a bundle must be left untouched (stickerwm and
// linklimit are in no bundle; reaction is set only by Standard).
const EXPECTED = {
    stealth: {
        mode: 'private', presence: 'offline',
        autostatus: false, autoread: false, autotyping: false,
        autoreact: false, autostatusReact: false, autobio: false,
        autolike: false, startmessage: false,
        anticall: true, pmblocker: true, stealth: true,
        antidelete: false, antiedit: false, antiviewonce: false,
        human: true, voice: true, autoai: false, chatbotpm: false,
        chatbot: false, safe: true, antilink: false, antibadword: false,
        antitag: false, antibot: false, welcome: false, goodbye: false,
        antidemote: false, antipromote: false, antiforeign: false,
        antistatusmention: 'off', events: false, gcpresence: false
    },
    fortress: {
        mode: 'private', presence: 'offline',
        anticall: true, pmblocker: true, antidelete: true,
        antiedit: true, antiviewonce: true, stealth: false,
        autostatus: false, autoread: false, autotyping: false,
        autoreact: false, autostatusReact: false, autobio: false,
        autolike: false,
        human: true, voice: true, autoai: false, chatbotpm: false,
        chatbot: false, safe: true, antilink: true, antibadword: true,
        antitag: true, antibot: true, welcome: true, goodbye: true,
        antidemote: true, antipromote: true, antiforeign: true,
        antistatusmention: 'kick', events: true, gcpresence: false
    },
    standard: {
        mode: 'public', presence: 'online',
        autostatus: false, autoread: true, autotyping: true,
        autoreact: true, autostatusReact: false, autobio: false,
        autolike: false, reaction: 'random', startmessage: true,
        anticall: false, pmblocker: false, antidelete: false,
        antiedit: false, antiviewonce: false, stealth: false,
        human: true, voice: true, autoai: false, chatbotpm: false,
        chatbot: false, safe: true, antilink: false, antibadword: false,
        antitag: false, antibot: false, welcome: true, goodbye: true,
        antidemote: false, antipromote: false, antiforeign: false,
        antistatusmention: 'warn', events: true, gcpresence: true
    },
    'owner-only': {
        mode: 'private', presence: 'offline',
        autostatus: false, autoread: false, autotyping: false,
        autoreact: false, autostatusReact: false, autobio: false,
        autolike: false, startmessage: false,
        anticall: true, pmblocker: true, stealth: true,
        antidelete: false, antiedit: false, antiviewonce: false,
        human: true, voice: true, autoai: false, chatbotpm: false,
        chatbot: false, safe: true, antilink: false, antibadword: false,
        antitag: false, antibot: false, welcome: false, goodbye: false,
        antidemote: false, antipromote: false, antiforeign: false,
        antistatusmention: 'off', events: false, gcpresence: false
    }
};

function scopeOf(key) {
    return engine.getSetting(key)?.scope || 'global';
}

test('presets: exactly 4 bundles, Prime-confirmed contents match the spec', () => {
    const list = presets.listPresets();
    assert.deepEqual(list.map((p) => p.id), ['stealth', 'fortress', 'standard', 'owner-only']);
    for (const [id, want] of Object.entries(EXPECTED)) {
        const got = presets.getPreset(id);
        assert.ok(got, id);
        assert.deepEqual(got.values, want, `${id} values`);
    }
    // No bundle touches keys outside the 37-entry schema.
    const schemaKeys = new Set(engine.getSchema().map((e) => e.key));
    assert.equal(schemaKeys.size, 37, 'schema has 37 entries');
    for (const p of list) {
        for (const key of Object.keys(p.values)) {
            assert.ok(schemaKeys.has(key), `${p.id} unknown key ${key}`);
        }
    }
    // Every bundle covers all 14 group keys + its global keys.
    for (const p of list) {
        const groupKeys = Object.keys(p.values).filter((k) => scopeOf(k) === 'group');
        assert.equal(groupKeys.length, 14, `${p.id} group keys`);
    }
});

test('presets: aliases resolve (Bengali names + short forms)', () => {
    assert.equal(presets.getPreset('স্টেলথ')?.id, 'stealth');
    assert.equal(presets.getPreset('দুর্গ')?.id, 'fortress');
    assert.equal(presets.getPreset('স্ট্যান্ডার্ড')?.id, 'standard');
    assert.equal(presets.getPreset('শুধু মালিক')?.id, 'owner-only');
    assert.equal(presets.getPreset('owneronly')?.id, 'owner-only');
    assert.equal(presets.getPreset('owner-only')?.id, 'owner-only');
    assert.equal(presets.getPreset('STEALTH')?.id, 'stealth');
    assert.equal(presets.getPreset('নেই'), null);
    assert.equal(presets.getPreset(''), null);
});

test('presets: apply writes exactly the bundle values + history, untouched keys stay', async () => {
    const dir = freshTmp();
    const tenant = 'root';
    // Prime one key OUTSIDE every bundle (linklimit) + one key the
    // bundle will change, so "untouched" and "changed" are both pinned.
    await store.setToggle(tenant, 'linklimit', 4);
    await store.setToggle(tenant, 'autostatus', true);
    const res = await presets.applyPreset(tenant, 'standard', { actor: 'owner' });
    assert.equal(res.preset.id, 'standard');
    assert.ok(res.changed >= 1, 'something must change');
    const groupKeys = Object.keys(EXPECTED.standard).filter((k) => scopeOf(k) === 'group');
    assert.deepEqual(res.skippedGroup.sort(), groupKeys.sort());
    const all = await store.getAllToggles(tenant);
    for (const [key, want] of Object.entries(EXPECTED.standard)) {
        if (scopeOf(key) === 'global') assert.deepEqual(all[key], want, `standard global ${key}`);
    }
    // Untouched keys keep their primed values.
    assert.equal(all.linklimit, 4, 'linklimit is in no bundle');
    // History: one entry per CHANGED key only, via preset:standard.
    const entries = history.list(tenant, 100).filter((e) => e.via === 'preset:standard');
    const changedKeys = new Set(entries.map((e) => e.key));
    assert.ok(changedKeys.has('autostatus'), 'autostatus true -> false recorded');
    assert.ok(!changedKeys.has('linklimit'), 'unchanged key has no entry');
    assert.ok(!changedKeys.has('mode'), 'already-correct key has no entry');
    assert.ok(entries.every((e) => e.type === 'preset' && e.actor === 'owner'));
    assert.equal(entries.length, res.changed, 'one entry per changed key');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('presets: group keys apply in a group, skip (reported) in DM', async () => {
    const dir = freshTmp();
    const tenant = 'root';
    // Minimal in-memory group store (the engine's direct-mutation path
    // only needs loadUserGroupData/saveUserGroupData).
    const groupData = {};
    const groupStore = {
        loadUserGroupData: () => groupData,
        saveUserGroupData: (next) => { Object.assign(groupData, next); }
    };
    const gid = '120363000000000001@g.us';
    const inGroup = await presets.applyPreset(tenant, 'fortress', { chatId: gid, groupStore });
    assert.equal(inGroup.skippedGroup.length, 0, 'group apply must not skip');
    for (const [key, want] of Object.entries(EXPECTED.fortress)) {
        if (scopeOf(key) === 'group') {
            assert.deepEqual(engine.getGroupSetting(gid, key, groupStore), want, `fortress group ${key}`);
        }
    }
    const inDm = await presets.applyPreset(tenant, 'fortress', {});
    const groupKeys = Object.keys(EXPECTED.fortress).filter((k) => scopeOf(k) === 'group');
    assert.deepEqual(inDm.skippedGroup.sort(), groupKeys.sort());
    fs.rmSync(dir, { recursive: true, force: true });
});

test('presets: unknown preset throws, nothing is written', async () => {
    const dir = freshTmp();
    const tenant = 'root';
    await store.setToggle(tenant, 'autostatus', true);
    await assert.rejects(() => presets.applyPreset(tenant, 'nope'), /অচেনা প্রিসেট/);
    assert.equal(await store.getToggle(tenant, 'autostatus'), true, 'failed apply writes nothing');
    assert.equal(history.list(tenant, 100).length, 0, 'failed apply records nothing');
    fs.rmSync(dir, { recursive: true, force: true });
});
