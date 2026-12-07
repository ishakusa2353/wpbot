'use strict';
/**
 * মেগা-ল্যান্ডিং — M1 Settings ফ্র্যাগমেন্ট টেস্ট।
 *
 * কভার: টগল স্টোরের নতুন B-পরিবার কী (৮ বুলিয়ান + ৩ টেক্সট-মান),
 * ডিফল্ট, set/flip + টেক্সট-মানের যাচাই ও সাইকেল; parseSetArgs-এ
 * টেক্সট-মান; ২১-সারির প্যানেল; messageConfig TOGGLE-এ ১৭টি নতুন
 * বাক্য; গ্রুপ-কার্ডে A1–A6 সারি; .presence মোডের সিঙ্গেল-সোর্স
 * (টগল স্টোর)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require('../lib/mayaToggleStore');
const cache = require('../lib/mayaSettingsCache');
const panel = require('../lib/mayaSettingsPanel');
const messageConfig = require('../lib/messageConfig');

function freshStoreDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s5frag-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    return dir;
}

test('B-পরিবার ডিফল্ট: ৮ বুলিয়ান false; presence online; reaction random; stickerwm খালি', async () => {
    freshStoreDir();
    for (const k of ['antiedit', 'antiviewonce', 'autoai', 'autobio', 'autolike', 'chatbotpm', 'startmessage', 'stealth']) {
        assert.equal(await store.getToggle('root', k), false, k);
    }
    assert.equal(await store.getToggle('root', 'presence'), 'online');
    assert.equal(await store.getToggle('root', 'reaction'), 'random');
    assert.equal(await store.getToggle('root', 'stickerwm'), '');
});

test('B-পরিবার বুলিয়ান: set + flip; অচেনা কীতে throw', async () => {
    freshStoreDir();
    assert.deepEqual(await store.setToggle('root', 'autoai', true), { key: 'autoai', value: true, source: 'tenant' });
    assert.equal(await store.getToggle('root', 'autoai'), true);
    assert.equal((await store.flipToggle('root', 'autoai')).value, false);
    assert.throws(() => store.normalizeValue('autoai', 'maybe'), /invalid value/);
    await assert.rejects(store.setToggle('root', 'nopekey', true), /unknown toggle key/);
});

test('টেক্সট-মান যাচাই: presence শুধু ৪ মোড; reaction random/ইমোজি; stickerwm ≤৪০', async () => {
    freshStoreDir();
    assert.equal((await store.setToggle('root', 'presence', 'typing')).value, 'typing');
    assert.equal((await store.setToggle('root', 'reaction', '🔥')).value, '🔥');
    assert.equal((await store.setToggle('root', 'stickerwm', 'Maya')).value, 'Maya');
    assert.throws(() => store.normalizeValue('presence', 'dancing'), /invalid value for 'presence'/);
    assert.throws(() => store.normalizeValue('reaction', 'hello'), /invalid value for 'reaction'/);
    assert.throws(() => store.normalizeValue('stickerwm', 'x'.repeat(41)), /too long/);
});

test('টেক্সট-মান flip সাইকেল: presence ৪ মোড; reaction random↔❤️; stickerwm খালি↔Maya', async () => {
    freshStoreDir();
    assert.equal((await store.flipToggle('root', 'presence')).value, 'offline');
    assert.equal((await store.flipToggle('root', 'presence')).value, 'typing');
    assert.equal((await store.flipToggle('root', 'presence')).value, 'paused');
    assert.equal((await store.flipToggle('root', 'presence')).value, 'online');
    assert.equal((await store.flipToggle('root', 'reaction')).value, '❤️');
    assert.equal((await store.flipToggle('root', 'reaction')).value, 'random');
    assert.equal((await store.flipToggle('root', 'stickerwm')).value, 'Maya');
    assert.equal((await store.flipToggle('root', 'stickerwm')).value, '');
});

test('parseSetArgs: টেক্সট-মানে {action:set, value}; বুলিয়ানে on/off; alias', () => {
    assert.deepEqual(panel.parseSetArgs('presence typing'), { key: 'presence', action: 'set', value: 'typing' });
    assert.deepEqual(panel.parseSetArgs('reaction ❤️'), { key: 'reaction', action: 'set', value: '❤️' });
    assert.deepEqual(panel.parseSetArgs('stickerwm Maya'), { key: 'stickerwm', action: 'set', value: 'Maya' });
    assert.deepEqual(panel.parseSetArgs('antiedit on'), { key: 'antiedit', action: 'on' });
    assert.deepEqual(panel.parseSetArgs('anti-edit off'), { key: 'antiedit', action: 'off' });
    assert.deepEqual(panel.parseSetArgs('auto-ai'), { key: 'autoai', action: 'toggle' });
    assert.equal(panel.parseSetArgs('autobio maybe').error, 'bad-action');
});

test('প্যানেল ২৩ সারি: টেক্সট-মানের সারি মান দেখায় (presence/reaction/stickerwm)', () => {
    const rows = panel.buildPanelRows({
        mode: 'public', presence: 'typing', reaction: '🔥', stickerwm: 'Maya',
        antiedit: true, startmessage: false
    });
    // ২৩ সারি: ১০ বেস + AUTO STATUS REACT (সারি ১১) + ১১ B-কী + LINK LIMIT (সারি ২৩, SET-A)।
    assert.equal(rows.length, 23);
    assert.equal(rows[17].label, 'PRESENCE');
    assert.equal(rows[17].value, 'TYPING');
    assert.equal(rows[18].value, '🔥');
    assert.equal(rows[21].value, '"Maya"');
    assert.equal(rows[11].value, '🟢 ON');
    assert.equal(rows[19].value, '⚪ OFF');
    // ২৩তম সারি: LINK LIMIT (ডিফল্ট ১)।
    assert.equal(rows[22].label, 'LINK LIMIT');
    assert.equal(rows[22].value, '1/day');
});

test('messageConfig TOGGLE: ১৭টি নতুন কীতে status/changed বাংলা বাক্য আছে', () => {
    const keys = [
        'antiedit', 'antiviewonce', 'autoai', 'autobio', 'autolike', 'chatbotpm',
        'presence', 'reaction', 'startmessage', 'stealth', 'stickerwm',
        'antidemote', 'antipromote', 'antiforeign', 'antistatusmention', 'events', 'gcpresence'
    ];
    const TOGGLE = messageConfig.TOGGLE || null;
    assert.ok(TOGGLE, 'TOGGLE catalog পাওয়া যায়নি');
    const sample = {
        presence: 'typing', reaction: '🔥', stickerwm: 'Maya', antistatusmention: 'kick'
    };
    for (const k of keys) {
        const e = TOGGLE[k];
        assert.ok(e, k + ' ক্যাটালগে নেই');
        assert.equal(typeof e.status, 'function', k + '.status');
        assert.equal(typeof e.changed, 'function', k + '.changed');
        const v = sample[k] !== undefined ? sample[k] : true;
        assert.match(String(e.status(v)), /চালু|typing|🔥|Maya|kick/);
        assert.match(String(e.changed(false)), /✅/);
    }
    assert.match(TOGGLE.presence.status('typing'), /typing/);
    assert.match(TOGGLE.antistatusmention.status('kick'), /kick/);
    assert.match(TOGGLE.stickerwm.status('Maya'), /Maya/);
});

test('গ্রুপ-কার্ড: commands/settings.js-এ A1–A6 সারি আছে', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'settings.js'), 'utf8');
    for (const label of ['ANTI DEMOTE', 'ANTI PROMOTE', 'ANTI FOREIGN', 'STATUS MENTION', 'GROUP EVENTS', 'GROUP PRESENCE']) {
        assert.ok(src.includes(label), label + ' সারি নেই');
    }
    assert.match(src, /antistatusmention/);
});

test('.presence মোড সিঙ্গেল-সোর্স: টগল স্টোরের মান .presence getMode-এ দেখা যায়', async () => {
    freshStoreDir();
    const presenceCmd = require('../commands/presence');
    await store.setToggle('root', 'presence', 'typing');
    cache.resetForTests();
    assert.equal(presenceCmd.getMode(null), 'typing');
    await store.setToggle('root', 'presence', 'offline');
    cache.resetForTests();
    assert.equal(presenceCmd.getMode(null), 'offline');
    await store.setToggle('root', 'presence', 'online');
    cache.resetForTests();
    assert.equal(presenceCmd.getMode(null), 'online');
});

test('.backup skip: maya_webhooks.json কখনো ব্যাকআপে যায় না (M5 W7)', () => {
    const backup = require('../lib/mayaConfigBackup');
    assert.equal(backup.isNeverListed('data/tenants/root/maya_webhooks.json'), true);
    assert.equal(backup.isNeverListed('data/tenants/root/toggles.json'), false);
});
