'use strict';
/**
 * .getsession — SESSION_ID export, Tier-0 ONLY + owner's Self-Chat ONLY.
 *
 * - Happy path: Tier-0 sender in Self-Chat gets the value; decoding it
 *   (base64 -> gunzip) reproduces session/creds.json byte-for-byte.
 * - Refusals: group chat, non-owner DM, spoofed non-owner sender in
 *   Self-Chat, missing creds, unregistered creds — all refused, and
 *   the value is never sent on a refusal.
 * - B0: the value never appears in logs (source check: no console.log /
 *   logEvent in the file; the reply never contains 'creds.json' or
 *   'SESSION_ID=').
 * - Wiring: registry meta + resolvable export shape; main.js dispatch
 *   branch behind requireOwner(true).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('zlib');

const getsession = require('../commands/getsession');
const { createRegistry } = require('../lib/mayaCommandRegistry');

const ROOT_JID = '8801869332798@s.whatsapp.net';
const ROOT_LID = '214401160331317@lid';
const OTHER_JID = '8801000000000@s.whatsapp.net';

const VALID_CREDS = {
    registered: true,
    me: { id: ROOT_JID },
    noiseKey: { private: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', public: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
    signedIdentityKey: { private: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', public: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }
};

function makeSock() {
    const sent = [];
    return {
        sent,
        user: { id: ROOT_JID, lid: ROOT_LID },
        sendMessage: async (jid, content) => {
            sent.push({ jid, text: content?.text });
            return { key: { id: 'sent1' } };
        }
    };
}

function makeMessage({ remoteJid, participant, fromMe = false } = {}) {
    return {
        key: { remoteJid, participant, id: 'msg1', fromMe },
        message: { conversation: '.getsession' }
    };
}

async function withTempCwd(files, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-getsession-'));
    for (const [rel, content] of Object.entries(files)) {
        const p = path.join(dir, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
    }
    const prev = process.cwd();
    process.chdir(dir);
    try {
        return await fn(dir);
    } finally {
        process.chdir(prev);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('happy path: Tier-0 in Self-Chat gets the value; round-trip matches creds.json bytes', async () => {
    const credsBytes = Buffer.from(JSON.stringify(VALID_CREDS), 'utf8');
    await withTempCwd({ 'session/creds.json': credsBytes }, async () => {
        const sock = makeSock();
        await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        assert.equal(sock.sent.length, 1);
        const text = sock.sent[0].text;
        assert.equal(sock.sent[0].jid, ROOT_JID);
        assert.ok(!text.includes('creds.json'), 'reply must not name the creds file');
        assert.ok(!text.includes('SESSION_ID='), 'reply must not look like an env assignment');
        const lines = text.split('\n');
        const value = lines[lines.length - 1].trim();
        assert.ok(value.length > 100, 'value looks like a gzip+base64 blob');
        assert.ok(!value.includes(' '), 'value is a single token on its own line');
        const decoded = zlib.gunzipSync(Buffer.from(value, 'base64'));
        assert.ok(decoded.equals(credsBytes), 'decoded value must equal creds.json bytes');
    });
});

test('happy path: fromMe in Self-Chat (bot identity is root) also passes', async () => {
    const credsBytes = Buffer.from(JSON.stringify(VALID_CREDS), 'utf8');
    await withTempCwd({ 'session/creds.json': credsBytes }, async () => {
        const sock = makeSock();
        await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID, fromMe: true }));
        assert.equal(sock.sent.length, 1);
        assert.ok(sock.sent[0].text.split('\n').length >= 2);
    });
});

test('refusal: group chat is refused and gets no value', async () => {
    await withTempCwd({ 'session/creds.json': JSON.stringify(VALID_CREDS) }, async () => {
        const sock = makeSock();
        await getsession(sock, '120363000000000000@g.us', makeMessage({ remoteJid: '120363000000000000@g.us', participant: ROOT_JID }));
        assert.equal(sock.sent.length, 1);
        assert.match(sock.sent[0].text, /শুধু বসের নিজের চ্যাটে/);
        assert.ok(!sock.sent[0].text.includes('H4sI'), 'no session blob on a refusal');
    });
});

test('refusal: non-owner DM is refused and gets no value', async () => {
    await withTempCwd({ 'session/creds.json': JSON.stringify(VALID_CREDS) }, async () => {
        const sock = makeSock();
        await getsession(sock, OTHER_JID, makeMessage({ remoteJid: OTHER_JID }));
        assert.equal(sock.sent.length, 1);
        assert.match(sock.sent[0].text, /শুধু বসের নিজের চ্যাটে/);
    });
});

test('refusal: spoofed non-owner sender inside Self-Chat is refused (Tier-0 gate)', async () => {
    await withTempCwd({ 'session/creds.json': JSON.stringify(VALID_CREDS) }, async () => {
        const sock = makeSock();
        await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID, participant: OTHER_JID }));
        assert.equal(sock.sent.length, 1);
        assert.match(sock.sent[0].text, /শুধু বসের নিজের চ্যাটে/);
    });
});

test('refusal: no creds file (fresh boot before pairing) — clean refusal, no crash', async () => {
    await withTempCwd({}, async () => {
        const sock = makeSock();
        await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        assert.equal(sock.sent.length, 1);
        assert.match(sock.sent[0].text, /সেশন এখনো তৈরি হয়নি/);
    });
});

test('refusal: unregistered creds — clean refusal, no value', async () => {
    const bad = { ...VALID_CREDS, registered: false };
    await withTempCwd({ 'session/creds.json': JSON.stringify(bad) }, async () => {
        const sock = makeSock();
        await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        assert.equal(sock.sent.length, 1);
        assert.match(sock.sent[0].text, /রেজিস্টার্ড নয়/);
    });
});

test('registry: getsession.js has owner meta and a resolvable export shape', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-getsession-reg-'));
    try {
        fs.writeFileSync(
            path.join(dir, 'getsession.js'),
            fs.readFileSync(path.join(__dirname, '..', 'commands', 'getsession.js'), 'utf8')
        );
        const reg = createRegistry();
        const report = reg.scanCommands(dir);
        assert.equal(report.scanned, 1);
        const entry = reg.get('.getsession');
        assert.ok(entry, 'registry must list .getsession');
        assert.equal(entry.source, 'meta');
        assert.equal(entry.category, 'owner');
        assert.equal(entry.perm, 'owner');
        assert.equal(reg.broken().length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('wiring: main.js dispatches .getsession behind requireOwner(true)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(src.includes("if (base === '.getsession')"), 'dispatch branch missing');
    const branch = src.slice(src.indexOf("if (base === '.getsession')"), src.indexOf("if (base === '.getsession')") + 600);
    assert.match(branch, /requireOwner\(true\)/);
    assert.ok(branch.includes("execMod('getsession'"), 'must route through execMod');
});

test('B0: the value is never logged — no console.log( / logEvent( call in the file', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'getsession.js'), 'utf8');
    // (The header comment NAMES console.log/logEvent to forbid them —
    // only actual calls count, so the check is on the call form.)
    assert.ok(!src.includes('console.log('), 'getsession must never console.log');
    assert.ok(!src.includes('logEvent('), 'getsession must never logEvent');
    assert.ok(!src.includes('SESSION_ID='), 'file must not contain the env-assignment literal');
});
