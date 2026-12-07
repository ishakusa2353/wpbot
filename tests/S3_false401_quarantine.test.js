'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-1 false-401 quarantine tests.
 *
 * S3_false401_quarantine: 3-snapshot rotation + 401 -> quarantine +
 * verify + restore; NEVER delete auth on a single 401; confirmed
 * logout (repeated 401s) is the only purge path. tmpDir isolation —
 * nothing is written to the repo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const q = require('../lib/authQuarantine');

const VALID = (me) => ({ registered: true, me: { id: me || '8801000000000@s.whatsapp.net' }, noiseKey: 'k', signedIdentityKey: 's' });
const isValid = (p) => Boolean(p && typeof p === 'object' && p.registered === true && p.me?.id && p.noiseKey && p.signedIdentityKey);

function tmpSession() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s3q-'));
    return { dir, creds: path.join(dir, 'creds.json') };
}

function writeCreds(credsPath, obj) {
    fs.writeFileSync(credsPath, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
}

test('rotate: valid live creds create .bak.1', () => {
    q._clearThrottle();
    const { dir, creds } = tmpSession();
    writeCreds(creds, VALID());
    const r = q.rotateSnapshots(creds, { isValid, minGapMs: 0 });
    assert.equal(r.rotated, true);
    assert.equal(JSON.parse(fs.readFileSync(`${creds}.bak.1`, 'utf8')).me.id, '8801000000000@s.whatsapp.net');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('rotate: chain shifts .bak.1 -> .bak.2 -> .bak.3 and drops .bak.4', () => {
    q._clearThrottle();
    const { dir, creds } = tmpSession();
    writeCreds(`${creds}.bak.1`, VALID('8801000000001@s.whatsapp.net'));
    writeCreds(`${creds}.bak.2`, VALID('8801000000002@s.whatsapp.net'));
    writeCreds(`${creds}.bak.3`, VALID('8801000000003@s.whatsapp.net'));
    writeCreds(creds, VALID('8801000000009@s.whatsapp.net'));
    const r = q.rotateSnapshots(creds, { isValid, minGapMs: 0, snapshots: 3 });
    assert.equal(r.rotated, true);
    assert.equal(JSON.parse(fs.readFileSync(`${creds}.bak.1`, 'utf8')).me.id, '8801000000009@s.whatsapp.net');
    assert.equal(JSON.parse(fs.readFileSync(`${creds}.bak.2`, 'utf8')).me.id, '8801000000001@s.whatsapp.net');
    assert.equal(JSON.parse(fs.readFileSync(`${creds}.bak.3`, 'utf8')).me.id, '8801000000002@s.whatsapp.net');
    assert.equal(fs.existsSync(`${creds}.bak.4`), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('rotate: snapshots:2 keeps only .bak.1/.bak.2', () => {
    q._clearThrottle();
    const { dir, creds } = tmpSession();
    writeCreds(`${creds}.bak.1`, VALID('8801000000001@s.whatsapp.net'));
    writeCreds(`${creds}.bak.2`, VALID('8801000000002@s.whatsapp.net'));
    writeCreds(creds, VALID());
    const r = q.rotateSnapshots(creds, { isValid, minGapMs: 0, snapshots: 2 });
    assert.equal(r.rotated, true);
    assert.equal(fs.existsSync(`${creds}.bak.3`), false);
    assert.equal(JSON.parse(fs.readFileSync(`${creds}.bak.2`, 'utf8')).me.id, '8801000000001@s.whatsapp.net');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('rotate: invalid live creds are never snapshotted', () => {
    q._clearThrottle();
    const { dir, creds } = tmpSession();
    writeCreds(creds, '{not json');
    const r = q.rotateSnapshots(creds, { isValid, minGapMs: 0 });
    assert.equal(r.rotated, false);
    assert.equal(r.reason, 'live-invalid');
    assert.equal(fs.existsSync(`${creds}.bak.1`), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('rotate: second call inside minGapMs is throttled', () => {
    q._clearThrottle();
    const { dir, creds } = tmpSession();
    writeCreds(creds, VALID());
    assert.equal(q.rotateSnapshots(creds, { isValid, minGapMs: 3600000 }).rotated, true);
    const second = q.rotateSnapshots(creds, { isValid, minGapMs: 3600000 });
    assert.equal(second.rotated, false);
    assert.equal(second.reason, 'throttled');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 #1 valid live + valid .bak.1: quarantine + restore from .bak.1, original kept', () => {
    const { dir, creds } = tmpSession();
    const liveRaw = JSON.stringify(VALID('8801000000009@s.whatsapp.net'));
    const snapRaw = JSON.stringify(VALID('8801000000001@s.whatsapp.net'));
    writeCreds(creds, liveRaw);
    writeCreds(`${creds}.bak.1`, snapRaw);
    const r = q.handle401(creds, { isValid, consecutive401s: 1, maxFalse401s: 2 });
    assert.equal(r.action, 'quarantine-restore');
    assert.equal(r.restoredFrom, '.bak.1');
    assert.equal(fs.readFileSync(creds, 'utf8'), snapRaw);
    assert.ok(r.quarantineDir && fs.existsSync(r.quarantineDir));
    assert.equal(fs.readFileSync(path.join(r.quarantineDir, 'creds.json'), 'utf8'), liveRaw);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 #1 valid live, no snapshot: live creds put back, never lost', () => {
    const { dir, creds } = tmpSession();
    const liveRaw = JSON.stringify(VALID());
    writeCreds(creds, liveRaw);
    const r = q.handle401(creds, { isValid, consecutive401s: 1, maxFalse401s: 2 });
    assert.equal(r.action, 'quarantine-restore');
    assert.equal(r.restoredFrom, 'quarantined-live');
    assert.equal(fs.readFileSync(creds, 'utf8'), liveRaw);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 repeated (>= maxFalse401s) with valid live: purge-confirmed, files untouched', () => {
    const { dir, creds } = tmpSession();
    const liveRaw = JSON.stringify(VALID());
    writeCreds(creds, liveRaw);
    writeCreds(`${creds}.bak.1`, JSON.stringify(VALID('8801000000001@s.whatsapp.net')));
    const r = q.handle401(creds, { isValid, consecutive401s: 2, maxFalse401s: 2 });
    assert.equal(r.action, 'purge-confirmed');
    assert.equal(r.reason, 'repeated-401');
    assert.equal(fs.readFileSync(creds, 'utf8'), liveRaw);
    assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('.quarantine-')).length, 0);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 corrupt live + valid .bak.1: corrupt renamed (never deleted) + restored', () => {
    const { dir, creds } = tmpSession();
    writeCreds(creds, '{torn json');
    const snapRaw = JSON.stringify(VALID('8801000000001@s.whatsapp.net'));
    writeCreds(`${creds}.bak.1`, snapRaw);
    const r = q.handle401(creds, { isValid, consecutive401s: 1 });
    assert.equal(r.action, 'quarantine-restore');
    assert.equal(fs.readFileSync(creds, 'utf8'), snapRaw);
    const corrupt = fs.readdirSync(dir).filter((f) => f.startsWith('creds.json.corrupt-'));
    assert.equal(corrupt.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, corrupt[0]), 'utf8'), '{torn json');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 corrupt live + no snapshot: fresh-pairing, corrupt file kept', () => {
    const { dir, creds } = tmpSession();
    writeCreds(creds, '{torn json');
    const r = q.handle401(creds, { isValid, consecutive401s: 1 });
    assert.equal(r.action, 'fresh-pairing');
    assert.equal(fs.existsSync(creds), false);
    const corrupt = fs.readdirSync(dir).filter((f) => f.startsWith('creds.json.corrupt-'));
    assert.equal(corrupt.length, 1);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('401 missing live + valid legacy .bak: restored from .bak', () => {
    const { dir, creds } = tmpSession();
    const snapRaw = JSON.stringify(VALID());
    writeCreds(`${creds}.bak`, snapRaw);
    const r = q.handle401(creds, { isValid, consecutive401s: 1 });
    assert.equal(r.action, 'quarantine-restore');
    assert.equal(r.restoredFrom, '.bak');
    assert.equal(fs.readFileSync(creds, 'utf8'), snapRaw);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('verifyLiveCreds: ok for valid, false for torn/missing', () => {
    const { dir, creds } = tmpSession();
    assert.equal(q.verifyLiveCreds(creds, { isValid }).ok, false);
    writeCreds(creds, '{torn');
    assert.equal(q.verifyLiveCreds(creds, { isValid }).ok, false);
    writeCreds(creds, VALID());
    const v = q.verifyLiveCreds(creds, { isValid });
    assert.equal(v.ok, true);
    assert.equal(v.parsed.registered, true);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('wiring: sessionManager + index.js call authQuarantine.handle401 on purge-401', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(sm, /authQuarantine\?\.handle401\?/);
    assert.match(sm, /false401Count/);
    assert.match(ix, /authQuarantineMod\?\.handle401\?/);
    assert.match(ix, /primaryFalse401Count/);
});

test('settings: auth.quarantine knob exists with snapshots 3 default', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /auth:\s*\{/);
    assert.match(src, /quarantine:\s*\{/);
    assert.match(src, /AUTH_QUARANTINE_SNAPSHOTS',\s*3/);
    assert.match(src, /AUTH_MAX_FALSE_401',\s*2/);
});
