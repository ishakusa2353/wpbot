'use strict';
/**
 * Maya FINAL DIRECTIVE §6 — D6-3 (+D6-4) view-once refresh tests.
 *
 * S6_viewonce_refresh (D6-3 half): DirectPath-rescue on download
 * failure (403-like -> retry with directPath only, never silent);
 * cap-exceeded -> NO rescue; recoverViewOnceMedia layers (DISK-VAULT,
 * VAULT-KEYS, QUOTED-LIVE) + `.vv last/list`; main.js dead branch is
 * live; orphan file NOT deleted (Q20). D6-4 adds eviction/recovery
 * tests to this file.
 * tmpDir-isolated vault (never the repo vv_vault/).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const vault = require('../lib/viewOnceVault');

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 0x41)]);
const DEFAULT_VAULT_DIR = path.join(__dirname, '..', 'vv_vault');

function tmpVault() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s6-vault-'));
    vault.setVaultDirForTests(dir);
    return dir;
}

function restoreVault() {
    vault.setDownloaderForTests(null);
    vault.setVaultDirForTests(DEFAULT_VAULT_DIR);
}

// Fake Baileys downloader: yields JPEG bytes. Options:
//   failWithUrl: throw on any node that still carries `url` (expired token).
//   alwaysThrow: throw on every call (with this message).
function fakeDownloader({ failWithUrl = false, alwaysThrow = '' } = {}) {
    const calls = [];
    const fn = async (node, kind) => {
        calls.push({ hasUrl: Boolean(node?.url), hasDirectPath: Boolean(node?.directPath), kind });
        if (alwaysThrow) throw new Error(alwaysThrow);
        if (failWithUrl && node?.url) throw new Error('403 Forbidden');
        async function* gen() { yield JPEG; }
        return gen();
    };
    fn.calls = calls;
    return fn;
}

function fakeMek(id, chatId, { withKeys = true } = {}) {
    const node = { viewOnce: true, mimetype: 'image/jpeg', caption: 'test' };
    if (withKeys) {
        node.mediaKey = Buffer.from('fake-key-32-bytes-0123456789abcdef');
        node.directPath = '/fake/direct/path';
        node.url = 'https://mmg.whatsapp.net/fake-expired-token';
    }
    return {
        key: { id, remoteJid: chatId, fromMe: false },
        messageTimestamp: Math.floor(Date.now() / 1000) - 5,
        message: { viewOnceMessageV2: { message: { imageMessage: node } } }
    };
}

async function waitFor(fn, timeoutMs = 5000) {
    const start = Date.now();
    for (;;) {
        if (fn()) return true;
        if (Date.now() - start > timeoutMs) return false;
        await new Promise((r) => setTimeout(r, 50));
    }
}

test('DirectPath-rescue: expired-URL failure retries with directPath only', async () => {
    tmpVault();
    try {
        const dl = fakeDownloader({ failWithUrl: true });
        vault.setDownloaderForTests(dl);
        const before = vault.getVaultStats().directPathRescues;
        const buf = await vault.downloadBufferFromNode({
            mtype: 'imageMessage', kind: 'image',
            node: {
                mediaKey: Buffer.from('k'), directPath: '/x',
                url: 'https://mmg.whatsapp.net/expired', mimetype: 'image/jpeg'
            }
        });
        assert.ok(Buffer.isBuffer(buf) && buf.length > 100);
        assert.equal(dl.calls.length, 2);
        assert.equal(dl.calls[0].hasUrl, true);
        assert.equal(dl.calls[1].hasUrl, false);
        assert.equal(dl.calls[1].hasDirectPath, true);
        assert.equal(vault.getVaultStats().directPathRescues, before + 1);
    } finally { restoreVault(); }
});

test('download failure is NOT a silent drop: both paths fail -> original error throws', async () => {
    tmpVault();
    try {
        const dl = fakeDownloader({ alwaysThrow: '410 Gone' });
        vault.setDownloaderForTests(dl);
        const before = vault.getVaultStats().directPathRescues;
        await assert.rejects(
            vault.downloadBufferFromNode({
                mtype: 'imageMessage', kind: 'image',
                node: { mediaKey: Buffer.from('k'), directPath: '/x', url: 'https://u', mimetype: 'image/jpeg' }
            }),
            /410 Gone/
        );
        assert.equal(vault.getVaultStats().directPathRescues, before);
    } finally { restoreVault(); }
});

test('cap-exceeded -> NO DirectPath rescue (one call only)', async () => {
    tmpVault();
    try {
        const calls = [];
        const big = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(17 * 1024 * 1024, 0x41)]);
        vault.setDownloaderForTests(async (node) => {
            calls.push(Boolean(node?.url));
            async function* gen() { yield big; }
            return gen();
        });
        await assert.rejects(
            vault.downloadBufferFromNode({
                mtype: 'imageMessage', kind: 'image',
                node: { mediaKey: Buffer.from('k'), directPath: '/x', url: 'https://u', mimetype: 'image/jpeg' }
            }),
            /16MB cap/
        );
        assert.equal(calls.length, 1);
    } finally { restoreVault(); }
});

test('capture + recover: DISK-VAULT layer, `.vv last` (useLast) and `.vv list`', async () => {
    const dir = tmpVault();
    try {
        vault.setDownloaderForTests(fakeDownloader());
        const chatId = '8801000000001@s.whatsapp.net';
        assert.equal(vault.captureIncomingViewOnce(null, fakeMek('vv-d63-1', chatId)), true);
        assert.equal(vault.captureIncomingViewOnce(null, fakeMek('vv-d63-2', chatId)), true);
        // Fire-and-forget disk write must land.
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 2), true);
        const list = vault.listRecentEntries(chatId, 6);
        assert.equal(list.length, 2);
        assert.equal(list[0].hasDisk, true);
        assert.equal(list[0].msgId, 'vv-d63-2');
        // By quoted stanza id -> DISK-VAULT (no download needed).
        const msg = {
            key: { id: 'cmd-1', remoteJid: chatId },
            message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'vv-d63-1', quotedMessage: { imageMessage: { viewOnce: true } } } } }
        };
        const byId = await vault.recoverViewOnceMedia(null, chatId, msg, {});
        assert.equal(byId.ok, true);
        assert.equal(byId.source, 'DISK-VAULT');
        assert.equal(byId.msgId, 'vv-d63-1');
        // `.vv last` -> newest entry.
        const last = await vault.recoverViewOnceMedia(null, chatId, { key: { id: 'cmd-2', remoteJid: chatId }, message: { conversation: '.vv last' } }, { useLast: true, lastOffset: 1 });
        assert.equal(last.ok, true);
        assert.equal(last.msgId, 'vv-d63-2');
        const last2 = await vault.recoverViewOnceMedia(null, chatId, { key: { id: 'cmd-3', remoteJid: chatId }, message: { conversation: '.vv last 2' } }, { useLast: true, lastOffset: 2 });
        assert.equal(last2.ok, true);
        assert.equal(last2.msgId, 'vv-d63-1');
        // Index file on disk carries chatId now.
        const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
        assert.equal(index.every((e) => e.chatId === chatId), true);
    } finally { restoreVault(); }
});

test('recover with an empty vault -> {ok:false} with a Bengali error, never a throw', async () => {
    tmpVault();
    try {
        vault.setDownloaderForTests(fakeDownloader());
        const res = await vault.recoverViewOnceMedia(null, 'nobody@s.whatsapp.net', {
            key: { id: 'cmd-x', remoteJid: 'nobody@s.whatsapp.net' },
            message: { conversation: '.vv last' }
        }, { useLast: true });
        assert.equal(res.ok, false);
        assert.match(res.error, /ভল্ট খালি/);
        const res2 = await vault.recoverViewOnceMedia(null, 'nobody@s.whatsapp.net', {
            key: { id: 'cmd-y', remoteJid: 'nobody@s.whatsapp.net' },
            message: { conversation: '.vv' }
        }, {});
        assert.equal(res2.ok, false);
        assert.match(res2.error, /রিপ্লাই দাও/);
    } finally { restoreVault(); }
});

test('sendUnlockedMedia: mock sock receives the image payload', async () => {
    tmpVault();
    try {
        vault.setDownloaderForTests(fakeDownloader());
        const sent = [];
        const sock = { sendMessage: async (jid, payload, opts) => { sent.push({ jid, payload, opts }); return { key: { id: 's1' } }; } };
        await vault.sendUnlockedMedia(sock, 'dest@s.whatsapp.net', {
            filePath: '', buffer: JPEG, kind: 'image', mimetype: 'image/jpeg', caption: 'hi'
        }, { quoted: { key: { id: 'q' } } });
        assert.equal(sent.length, 1);
        assert.ok(Buffer.isBuffer(sent[0].payload.image));
        assert.equal(sent[0].payload.caption, 'hi');
        await assert.rejects(
            vault.sendUnlockedMedia(sock, 'dest@s.whatsapp.net', { filePath: '', buffer: null, kind: 'image' }),
            /পাওয়া যায়নি/
        );
    } finally { restoreVault(); }
});

test('main.js dead branch is LIVE: lib exports the functions main.js calls', () => {
    assert.equal(typeof vault.recoverViewOnceMedia, 'function');
    assert.equal(typeof vault.sendUnlockedMedia, 'function');
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /recoverViewOnceMedia\(sock, chatId, message/);
    assert.match(src, /sendUnlockedMedia\(sock, dest/);
    assert.match(src, /lastOffset/);
});

test('orphan NOT deleted (Q20): commands/viewOnceVault.js still exists; lib never requires it', () => {
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'commands', 'viewOnceVault.js')), true);
    const libSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'viewOnceVault.js'), 'utf8');
    assert.doesNotMatch(libSrc, /require\(['"]\.\.\/commands\/viewOnceVault['"]\)/);
    const cmdSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'viewonce.js'), 'utf8');
    assert.match(cmdSrc, /listRecentEntries/);
    assert.match(cmdSrc, /recoverViewOnceMedia/);
});

test('`.vv list` via viewonceCommand: mock sock gets the recent-entries text', async () => {
    const dir = tmpVault();
    try {
        vault.setDownloaderForTests(fakeDownloader());
        const chatId = '8801000000002@s.whatsapp.net';
        vault.captureIncomingViewOnce(null, fakeMek('vv-d63-list', chatId));
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true);
        const viewonceCommand = require('../commands/viewonce');
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        const message = {
            key: { id: 'm-list', remoteJid: chatId, fromMe: true },
            message: { conversation: '.vv list' }
        };
        await viewonceCommand(sock, chatId, message);
        assert.equal(sent.length, 1);
        assert.match(sent[0].payload.text, /সাম্প্রতিক View-Once/);
        assert.match(sent[0].payload.text, /ছবি/);
    } finally { restoreVault(); }
});

// ── D6-4: 24h age-eviction (RAM) + restart disk-recovery ──

test('D6-4 RAM age-eviction: 25h-old entry goes, 23h-old entry stays', async () => {
    tmpVault();
    try {
        vault.setDownloaderForTests(fakeDownloader());
        const chatId = '8801000000003@s.whatsapp.net';
        vault.captureIncomingViewOnce(null, fakeMek('vv-d64-old', chatId));
        vault.captureIncomingViewOnce(null, fakeMek('vv-d64-fresh', chatId));
        vault.captureIncomingViewOnce(null, fakeMek('vv-d64-mid', chatId));
        const ram = global.__MAYA_VV_VAULT__;
        assert.ok(ram instanceof Map);
        const now = Date.now();
        ram.get('vv-d64-old').ts = now - 25 * 60 * 60 * 1000;
        ram.get('vv-d64-mid').ts = now - 23 * 60 * 60 * 1000;
        const res = vault.evictAgedRamEntries(now);
        assert.equal(res.evicted, 1);
        assert.equal(ram.has('vv-d64-old'), false);
        assert.equal(ram.has('vv-d64-mid'), true);
        assert.equal(ram.has('vv-d64-fresh'), true);
        // The evicted id is gone from last/list too.
        const recent = vault.listRecentEntries(chatId, 6);
        assert.equal(recent.some((e) => e.msgId === 'vv-d64-old'), false);
        assert.equal(recent.some((e) => e.msgId === 'vv-d64-mid'), true);
        // "Latest" = last ARRIVED among survivors (insertion order, not
        // timestamp — the mid entry was captured last even though its ts
        // was aged to 23h ago).
        const latest = vault.getLatestEntryForChat(chatId, { offset: 1 });
        assert.equal(latest.msgId, 'vv-d64-mid');
    } finally { restoreVault(); }
});

test('D6-4 restart disk-recovery: missing file pruned, 25h-old file pruned, good entry kept + indexed', async () => {
    const dir = tmpVault();
    try {
        vault.resetRecoveryForTests();
        const chatId = '8801000000004@s.whatsapp.net';
        const now = Date.now();
        fs.writeFileSync(path.join(dir, 'good.jpg'), JPEG);
        fs.writeFileSync(path.join(dir, 'old.jpg'), JPEG);
        const index = [
            { id: 'vv-d64-good', file: 'good.jpg', kind: 'image', mtype: 'imageMessage', bytes: JPEG.length, ts: now - 1000, chatId, senderJid: 's@s.whatsapp.net' },
            { id: 'vv-d64-gone', file: 'gone.jpg', kind: 'image', mtype: 'imageMessage', bytes: 10, ts: now - 1000, chatId, senderJid: 's@s.whatsapp.net' },
            { id: 'vv-d64-aged', file: 'old.jpg', kind: 'image', mtype: 'imageMessage', bytes: JPEG.length, ts: now - 25 * 60 * 60 * 1000, chatId, senderJid: 's@s.whatsapp.net' }
        ];
        fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 2));
        const res = vault.recoverFromDisk();
        assert.equal(res.recovered, 1);
        assert.equal(res.pruned, 2);
        const kept = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
        assert.deepEqual(kept.map((e) => e.id), ['vv-d64-good']);
        assert.equal(fs.existsSync(path.join(dir, 'old.jpg')), false);
        // Rebuilt latest index serves the good entry.
        const recent = vault.listRecentEntries(chatId, 6);
        assert.equal(recent.length, 1);
        assert.equal(recent[0].msgId, 'vv-d64-good');
        // Idempotent: second recovery prunes nothing.
        const res2 = vault.recoverFromDisk();
        assert.equal(res2.pruned, 0);
        assert.equal(res2.recovered, 1);
    } finally { restoreVault(); }
});

test('D6-4 recovery merges RAM captures (never wipes live entries) + getVaultStats triggers it once', async () => {
    const dir = tmpVault();
    try {
        vault.resetRecoveryForTests();
        const chatId = '8801000000005@s.whatsapp.net';
        // No downloader -> RAM-only capture (nothing on disk).
        vault.setDownloaderForTests(null);
        vault.captureIncomingViewOnce(null, fakeMek('vv-d64-ramonly', chatId, { withKeys: false }));
        assert.equal(vault.getVaultStats().totalEntries >= 1, true);
        // Disk index holds one other entry for the same chat.
        fs.writeFileSync(path.join(dir, 'disk.jpg'), JPEG);
        fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify([
            { id: 'vv-d64-disk', file: 'disk.jpg', kind: 'image', mtype: 'imageMessage', bytes: JPEG.length, ts: Date.now() - 1000, chatId, senderJid: 's@s.whatsapp.net' }
        ]));
        vault.resetRecoveryForTests();
        const stats = vault.getVaultStats();
        assert.equal(stats.recoveredFromDisk, 1);
        const recent = vault.listRecentEntries(chatId, 6);
        assert.equal(recent.some((e) => e.msgId === 'vv-d64-ramonly'), true);
        assert.equal(recent.some((e) => e.msgId === 'vv-d64-disk'), true);
    } finally { restoreVault(); }
});

// ── HF3 (§1.3): .vv/.v2 management subcommands + auto-forward ──

test('HF3/1: vault config defaults + setAutoForward persists to vault_config.json', () => {
    const dir = tmpVault();
    try {
        assert.deepEqual(vault.getVaultConfig(), { autoForward: false, autoForwardGroups: true });
        assert.equal(vault.getVaultStats().autoForward, false);
        const on = vault.setAutoForward(true, { includeGroups: false });
        assert.deepEqual(on, { autoForward: true, autoForwardGroups: false });
        const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'vault_config.json'), 'utf8'));
        assert.deepEqual(onDisk, { autoForward: true, autoForwardGroups: false });
        assert.equal(vault.getVaultStats().autoForward, true);
        assert.equal(vault.getVaultStats().autoForwardGroups, false);
        const off = vault.setAutoForward(false);
        assert.deepEqual(off, { autoForward: false, autoForwardGroups: false });
        assert.equal(vault.getVaultStats().autoForward, false);
    } finally { restoreVault(); }
});

test('HF3/2: auto-forward ON — DM view-once is sent to the owner DM after disk capture', async () => {
    const dir = tmpVault();
    try {
        vault.resetAutoForwardForTests();
        vault.setDownloaderForTests(fakeDownloader());
        vault.setAutoForward(true, { includeGroups: true });
        const mayaCore = require('../lib/mayaCore');
        const sent = [];
        const sock = {
            user: { id: '8801869332798@s.whatsapp.net' },
            sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; }
        };
        const ownerJid = mayaCore.getOwnerJid(sock);
        assert.ok(ownerJid && ownerJid.endsWith('@s.whatsapp.net'), 'owner JID resolves');
        const contactChat = '8801000000007@s.whatsapp.net';
        assert.notEqual(contactChat, ownerJid);
        vault.captureIncomingViewOnce(sock, fakeMek('vv-hf3-fwd-dm', contactChat));
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true, 'disk capture must finish first');
        assert.equal(await waitFor(() => sent.length >= 1), true, 'owner DM must receive the forwarded media');
        assert.equal(sent[0].jid, ownerJid);
        assert.ok(sent[0].payload.image, 'forwarded payload is the image');
        assert.match(String(sent[0].payload.caption || ''), /AUTO-SAVED VIEW-ONCE/);
    } finally { restoreVault(); }
});

test('HF3/3: auto-forward OFF — capture saves to disk but nothing is sent', async () => {
    tmpVault();
    try {
        vault.resetAutoForwardForTests();
        vault.setDownloaderForTests(fakeDownloader());
        vault.setAutoForward(false);
        const sent = [];
        const sock = {
            user: { id: '8801869332798@s.whatsapp.net' },
            sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; }
        };
        vault.captureIncomingViewOnce(sock, fakeMek('vv-hf3-fwd-off', '8801000000007@s.whatsapp.net'));
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true);
        await new Promise((r) => setTimeout(r, 400));
        assert.deepEqual(sent, [], 'auto-forward OFF must send nothing');
    } finally { restoreVault(); }
});

test('HF3/4: auto-forward ON, groups excluded — group view-once is NOT forwarded; groups included — it is', async () => {
    tmpVault();
    try {
        vault.resetAutoForwardForTests();
        vault.setDownloaderForTests(fakeDownloader());
        const sent = [];
        const sock = {
            user: { id: '8801869332798@s.whatsapp.net' },
            sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; }
        };
        const groupChat = '120363999888777@g.us';
        vault.setAutoForward(true, { includeGroups: false });
        vault.captureIncomingViewOnce(sock, fakeMek('vv-hf3-fwd-grp-off', groupChat));
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true);
        await new Promise((r) => setTimeout(r, 400));
        assert.deepEqual(sent, [], 'group must not forward when groups are excluded');
        vault.resetAutoForwardForTests();
        vault.setAutoForward(true, { includeGroups: true });
        vault.captureIncomingViewOnce(sock, fakeMek('vv-hf3-fwd-grp-on', groupChat));
        assert.equal(await waitFor(() => sent.length >= 1), true, 'group forwards when groups are included');
    } finally { restoreVault(); }
});

test('HF3/5: auto-forward skips own messages + entries already in the owner DM', async () => {
    tmpVault();
    try {
        vault.resetAutoForwardForTests();
        vault.setDownloaderForTests(fakeDownloader());
        vault.setAutoForward(true, { includeGroups: true });
        const sent = [];
        const sock = {
            user: { id: '8801869332798@s.whatsapp.net' },
            sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; }
        };
        // Own (fromMe) view-once.
        const ownMek = fakeMek('vv-hf3-fwd-own', '8801000000007@s.whatsapp.net');
        ownMek.key.fromMe = true;
        vault.captureIncomingViewOnce(sock, ownMek);
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 1), true);
        await new Promise((r) => setTimeout(r, 400));
        assert.deepEqual(sent, [], 'own view-once must not forward to self');
        // Entry already in the owner DM.
        vault.captureIncomingViewOnce(sock, fakeMek('vv-hf3-fwd-already', '8801869332798@s.whatsapp.net'));
        assert.equal(await waitFor(() => vault.getVaultStats().diskReadyCount >= 2), true);
        await new Promise((r) => setTimeout(r, 400));
        assert.deepEqual(sent, [], 'view-once already in the owner DM must not forward');
    } finally { restoreVault(); }
});

test('HF3/6: `.vv status` answers STATUS (owner) — and with a quoted view-once it must NOT unlock it', async () => {
    const dir = tmpVault();
    try {
        vault.setAutoForward(true, { includeGroups: false });
        const viewonceCommand = require('../commands/viewonce');
        const chatId = '8801000000007@s.whatsapp.net';
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        // Plain `.vv status` (no quote).
        await viewonceCommand(sock, chatId, {
            key: { id: 'm-st1', remoteJid: chatId, fromMe: true },
            message: { conversation: '.vv status' }
        });
        assert.equal(sent.length, 1);
        assert.match(sent[0].payload.text, /স্ট্যাটাস/);
        assert.match(sent[0].payload.text, /শুধু DM/);
        // `.vv status` WITH a quoted view-once — the §1.3 regression: it
        // used to silently UNLOCK the quoted media instead of toggling.
        sent.length = 0;
        const quoted = { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg', mediaKey: Buffer.from('k'), directPath: '/x', url: 'https://x' } } } };
        await viewonceCommand(sock, chatId, {
            key: { id: 'm-st2', remoteJid: chatId, fromMe: true },
            message: { extendedTextMessage: { text: '.vv status', contextInfo: { stanzaId: 'q1', quotedMessage: quoted } } }
        });
        assert.equal(sent.length, 1, 'exactly one reply (the status card)');
        assert.match(sent[0].payload.text, /স্ট্যাটাস/);
        assert.ok(!sent.some((s) => s.payload.image || s.payload.video || s.payload.audio), 'no media must be unlocked for a status query');
        assert.ok(fs.existsSync(path.join(dir, 'vault_config.json')), 'status must not wipe the config');
    } finally { restoreVault(); }
});

test('HF3/7: `.vv auto on|dm|off` toggles the config + confirms; bad arg shows usage, config unchanged', async () => {
    tmpVault();
    try {
        const viewonceCommand = require('../commands/viewonce');
        const chatId = '8801000000007@s.whatsapp.net';
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        const run = async (text) => {
            sent.length = 0;
            await viewonceCommand(sock, chatId, {
                key: { id: `m-${text}`, remoteJid: chatId, fromMe: true },
                message: { conversation: text }
            });
            return sent[0]?.payload?.text || '';
        };
        let t = await run('.vv auto dm');
        assert.match(t, /শুধু DM/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: true, autoForwardGroups: false });
        t = await run('.vv auto on');
        assert.match(t, /সব চ্যাট/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: true, autoForwardGroups: true });
        t = await run('.vv auto off');
        assert.match(t, /বন্ধ/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: false, autoForwardGroups: true });
        t = await run('.vv auto xyz');
        assert.match(t, /auto on/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: false, autoForwardGroups: true }, 'bad arg must not change the config');
        t = await run('.vv dm');
        assert.match(t, /শুধু DM/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: true, autoForwardGroups: false });
    } finally { restoreVault(); }
});

test('HF3/8: non-owner `.vv auto on` is denied and the config is untouched', async () => {
    tmpVault();
    try {
        const viewonceCommand = require('../commands/viewonce');
        const chatId = '8801000000009@s.whatsapp.net';
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        await viewonceCommand(sock, chatId, {
            key: { id: 'm-deny', remoteJid: chatId, fromMe: false, participant: chatId },
            message: { conversation: '.vv auto on' }
        });
        assert.equal(sent.length, 1);
        assert.match(sent[0].payload.text, /শুধুমাত্র বট ওনার/);
        assert.deepEqual(vault.getVaultConfig(), { autoForward: false, autoForwardGroups: true });
    } finally { restoreVault(); }
});

test('HF3/9: `.v2 status` works through the shared handler (vv2 management branch)', async () => {
    tmpVault();
    try {
        const vv2Command = require('../commands/vv2');
        const chatId = '8801000000007@s.whatsapp.net';
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        await vv2Command(sock, chatId, {
            key: { id: 'm-v2st', remoteJid: chatId, fromMe: true },
            message: { conversation: '.v2 status' }
        });
        assert.equal(sent.length, 1);
        assert.match(sent[0].payload.text, /স্ট্যাটাস/);
    } finally { restoreVault(); }
});

test('HF3/10: bare `.vv` usage card now lists status + auto', async () => {
    tmpVault();
    try {
        const viewonceCommand = require('../commands/viewonce');
        const chatId = '8801000000007@s.whatsapp.net';
        const sent = [];
        const sock = { sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 's1' } }; } };
        await viewonceCommand(sock, chatId, {
            key: { id: 'm-usage', remoteJid: chatId, fromMe: true },
            message: { conversation: '.vv' }
        });
        assert.equal(sent.length, 1);
        assert.match(sent[0].payload.text, /\.vv status/);
        assert.match(sent[0].payload.text, /\.vv auto on \| dm \| off/);
    } finally { restoreVault(); }
});

test('HF3/11: main.js — vv2 wrapper passes senderId (not args); management lives in viewonce.js', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(
        mainSrc,
        /if \(toSelf && commandFileExists\('vv2'\)\) \{\s*\n\s*return await execMod\('vv2', null, \(fn\) => fn\(sock, chatId, message, senderId\),/,
        'vv2Command must receive senderId in its 4th slot (HF3 arg-shift fix)'
    );
    assert.doesNotMatch(mainSrc, /fn\(sock, chatId, message, args, senderId\)/, 'the old args-into-senderId call must be gone');
    const vvSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'viewonce.js'), 'utf8');
    assert.match(vvSrc, /handleVvManagement\(sock, chatId, message, _vvArgs\)/, 'viewonce parses management before the RAM guard');
    const v2Src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'vv2.js'), 'utf8');
    assert.match(v2Src, /handleVvManagement\?\.?\(sock, chatId, message, _v2Args\)/, 'vv2 shares the same management handler');
});
