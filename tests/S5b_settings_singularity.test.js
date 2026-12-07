'use strict';
/**
 * Maya Step 1 §1.1 — HF1-A settings singularity tests.
 *
 * One source of truth: every toggle command writes the per-tenant
 * toggle store (tenant 'root' — the .mode pattern) and every live
 * reader reads the store. Legacy data/*.json files are never written
 * again — a pre-existing value carries over through the store's legacy
 * read-through, then the first store write wins. The panel
 * (getAllToggles) sees command writes immediately (setToggle
 * invalidates the settings cache).
 *
 * Also pins the autostatus args-shape bug HF1-A fixed: the router
 * passes `args` as a STRING, but autoStatusCommand indexed it like an
 * array (args[0] = first character), so `.autostatus on` and
 * `.autostatus react on` printed the usage text instead of toggling.
 *
 * tmpDir-isolated (never touches the repo data/ dir).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const store = require('../lib/mayaToggleStore');
const mayaSettingsCache = require('../lib/mayaSettingsCache');

const OWNER = '8801869332798@s.whatsapp.net';
const CHAT = OWNER;

function tmpData() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s5b-'));
    store.setDataDirForTests(dir);
    mayaSettingsCache.resetForTests();
    return dir;
}

function writeLegacy(dir, file, obj) {
    fs.writeFileSync(path.join(dir, file), JSON.stringify(obj), 'utf8');
}

function readLegacy(dir, file) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { return null; }
}

function makeSock() {
    const sent = [];
    return {
        sent,
        sendMessage: async (chatId, content) => {
            sent.push({ chatId, text: String(content?.text || '') });
            return { key: { id: 'sent-' + sent.length } };
        }
    };
}

function ownerMsg(text) {
    return {
        key: { remoteJid: CHAT, id: 'm1', fromMe: true, participant: OWNER },
        message: { conversation: text }
    };
}

test('HF1-A autoread: command writes the store, reader follows, legacy file untouched', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoread.json', { enabled: true });
    const { autoreadCommand, isAutoreadEnabled } = require('../commands/autoread');
    assert.equal(isAutoreadEnabled(), true, 'legacy read-through: true carries over');
    const sock = makeSock();
    await autoreadCommand(sock, CHAT, ownerMsg('.autoread'));
    assert.equal(store.resolveToggleSync('root', 'autoread').value, false);
    assert.equal(isAutoreadEnabled(), false);
    assert.deepEqual(readLegacy(dir, 'autoread.json'), { enabled: true }, 'legacy file never rewritten');
    assert.equal(sock.sent.length, 1);
    await autoreadCommand(sock, CHAT, ownerMsg('.autoread on'));
    assert.equal(store.resolveToggleSync('root', 'autoread').value, true);
    assert.equal(isAutoreadEnabled(), true);
    // Panel sees the command write immediately (cache invalidated by setToggle).
    assert.equal((await store.getAllToggles('root')).autoread, true);
});

test('HF1-A autotyping: command writes the store, reader follows, legacy file untouched', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autotyping.json', { enabled: true });
    const { autotypingCommand, isAutotypingEnabled } = require('../commands/autotyping');
    assert.equal(isAutotypingEnabled(), true);
    const sock = makeSock();
    await autotypingCommand(sock, CHAT, ownerMsg('.autotyping'));
    assert.equal(store.resolveToggleSync('root', 'autotyping').value, false);
    assert.equal(isAutotypingEnabled(), false);
    assert.deepEqual(readLegacy(dir, 'autotyping.json'), { enabled: true });
    await autotypingCommand(sock, CHAT, ownerMsg('.autotyping off'));
    assert.equal(store.resolveToggleSync('root', 'autotyping').value, false);
    await autotypingCommand(sock, CHAT, ownerMsg('.autotyping on'));
    assert.equal(isAutotypingEnabled(), true);
});

test('HF1-A antidelete: command writes the store, live store/revoke readers follow, legacy untouched', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'antidelete.json', { enabled: true });
    const ad = require('../commands/antidelete');
    const sock = makeSock();
    // Bare = status card (enabled).
    await ad.handleAntideleteCommand(sock, CHAT, ownerMsg('.antidelete'), '');
    assert.match(sock.sent[0].text, /Enabled/);
    await ad.handleAntideleteCommand(sock, CHAT, ownerMsg('.antidelete off'), 'off');
    assert.equal(store.resolveToggleSync('root', 'antidelete').value, false);
    assert.deepEqual(readLegacy(dir, 'antidelete.json'), { enabled: true });
    await ad.handleAntideleteCommand(sock, CHAT, ownerMsg('.antidelete'), '');
    assert.match(sock.sent[2].text, /Disabled/);
    await ad.handleAntideleteCommand(sock, CHAT, ownerMsg('.antidelete on'), 'on');
    assert.equal(store.resolveToggleSync('root', 'antidelete').value, true);
    assert.equal((await store.getAllToggles('root')).antidelete, true);
});

test('HF1-A autostatus: string args actually toggle (args-shape regression) + react via the store (HF1-B)', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'autoStatus.json', { enabled: true, reactOn: true });
    const as = require('../commands/autostatus');
    const sock = makeSock();
    // `.autostatus on` with a STRING arg (what the router passes) must
    // toggle — before HF1-A it printed the usage text (args[0] = 'o').
    await as.autoStatusCommand(sock, CHAT, ownerMsg('.autostatus on'), 'on');
    assert.equal(store.resolveToggleSync('root', 'autostatus').value, true);
    assert.match(sock.sent[0].text, /চালু/);
    // HF1-B — `react on/off` writes the 11th store key now; the legacy
    // file is never touched again (its reactOn:true is only the
    // read-through source until the first store write).
    await as.autoStatusCommand(sock, CHAT, ownerMsg('.autostatus react off'), 'react off');
    assert.equal(store.resolveToggleSync('root', 'autostatusReact').value, false);
    assert.deepEqual(readLegacy(dir, 'autoStatus.json'), { enabled: true, reactOn: true });
    // Bare status card reflects both flags (both from the store now).
    await as.autoStatusCommand(sock, CHAT, ownerMsg('.autostatus'), '');
    assert.match(sock.sent[2].text, /চালু/);
    assert.match(sock.sent[2].text, /বন্ধ/);
    await as.autoStatusCommand(sock, CHAT, ownerMsg('.autostatus react on'), 'react on');
    assert.equal(store.resolveToggleSync('root', 'autostatusReact').value, true);
    assert.equal((await store.getAllToggles('root')).autostatusReact, true);
    await as.autoStatusCommand(sock, CHAT, ownerMsg('.autostatus off'), 'off');
    assert.equal(store.resolveToggleSync('root', 'autostatus').value, false);
    assert.deepEqual(readLegacy(dir, 'autoStatus.json'), { enabled: true, reactOn: true });
});

test('HF1-A anticall: command writes the store, call-event reader follows, legacy untouched', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'anticall.json', { enabled: true });
    const { anticallCommand, readState } = require('../commands/anticall');
    assert.equal(readState().enabled, true, 'legacy read-through: true carries over');
    const sock = makeSock();
    await anticallCommand(sock, CHAT, ownerMsg('.anticall off'), 'off');
    assert.equal(store.resolveToggleSync('root', 'anticall').value, false);
    assert.equal(readState().enabled, false);
    assert.deepEqual(readLegacy(dir, 'anticall.json'), { enabled: true });
    await anticallCommand(sock, CHAT, ownerMsg('.anticall on'), 'on');
    assert.equal(readState().enabled, true);
    assert.equal((await store.getAllToggles('root')).anticall, true);
});

test('HF1-A pmblocker: flag via store, custom message stays in its file, CWD-independent path', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'pmblocker.json', { enabled: true, message: 'CUSTOM BLOCK' });
    const { pmblockerCommand, readState, setDataDirForTests } = require('../commands/pmblocker');
    setDataDirForTests(dir);
    assert.equal(readState().enabled, true);
    assert.equal(readState().message, 'CUSTOM BLOCK');
    const sock = makeSock();
    await pmblockerCommand(sock, CHAT, ownerMsg('.pmblocker off'), 'off');
    assert.equal(store.resolveToggleSync('root', 'pmblocker').value, false);
    assert.equal(readState().enabled, false);
    assert.equal(readState().message, 'CUSTOM BLOCK', 'custom message survives the flag flip');
    await pmblockerCommand(sock, CHAT, ownerMsg('.pmblocker setmsg NEW MSG'), 'setmsg NEW MSG');
    assert.equal(readState().message, 'NEW MSG');
    assert.equal(readState().enabled, false, 'setmsg never flips the flag');
    assert.equal(readLegacy(dir, 'pmblocker.json').message, 'NEW MSG');
    await pmblockerCommand(sock, CHAT, ownerMsg('.pmblocker on'), 'on');
    assert.equal(readState().enabled, true);
    assert.equal(readState().message, 'NEW MSG');
});

test('HF1-A autoreact: .areact writes the store, both live readers follow, legacy untouched', async () => {
    const dir = tmpData();
    writeLegacy(dir, 'userGroupData.json', { autoReaction: true });
    const reactions = require('../lib/reactions');
    assert.equal(reactions.isAutoReactionOn(), true, 'legacy read-through: true carries over');
    const sock = makeSock();
    await reactions.handleAreactCommand(sock, CHAT, ownerMsg('.areact off'), true);
    assert.equal(store.resolveToggleSync('root', 'autoreact').value, false);
    assert.equal(reactions.isAutoReactionOn(), false);
    assert.deepEqual(readLegacy(dir, 'userGroupData.json'), { autoReaction: true });
    await reactions.handleAreactCommand(sock, CHAT, ownerMsg('.areact on'), true);
    assert.equal(reactions.isAutoReactionOn(), true);
    assert.equal((await store.getAllToggles('root')).autoreact, true);
});

test('HF1-B aliases: .setting -> .settings, .autoreact -> .areact (source pins)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /'\.setting': '\.settings'/);
    assert.match(src, /'\.autoreact': '\.areact'/);
});

test('HF1-B reload: .settings reload invalidates the per-tenant settings cache', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'settings.js'), 'utf8');
    assert.match(src, /mayaSettingsCache/);
    assert.match(src, /invalidate\?\.?\(reloadTenantId\)/);
});

test('HF1-A panel parity: after command flips, getAllToggles matches the live readers', async () => {
    tmpData();
    const { autoreadCommand } = require('../commands/autoread');
    const { autotypingCommand } = require('../commands/autotyping');
    const sock = makeSock();
    await autoreadCommand(sock, CHAT, ownerMsg('.autoread on'));
    await autotypingCommand(sock, CHAT, ownerMsg('.autotyping on'));
    const all = await store.getAllToggles('root');
    assert.equal(all.autoread, true);
    assert.equal(all.autotyping, true);
    assert.equal(all.mode, 'public');
    assert.equal(Object.keys(all).length, 23, 'HF1-B added the 11th key (autostatusReact); mega M1 added 11 B-keys -> 22; SET-A added linklimit -> 23');
});
