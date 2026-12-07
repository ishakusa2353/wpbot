'use strict';
/**
 * Maya Stage 3 Phase B — B2 atomic auth.
 *
 * Verifies lib/atomicAuth.js directly (tmp-dir isolation; nothing is
 * written to the repo) plus source-level wiring checks for the
 * sessionManager / index.js surgical edits.
 *
 * HONEST LIMIT (PB-2 — also documented in lib/atomicAuth.js header):
 * Baileys writes creds.json INSIDE saveCreds(); no fsync can go inside
 * that call. A crash mid-write can still leave a torn file. This module
 * guarantees lock -> save -> fsync -> read-back verify -> .bak restore,
 * not write-atomicity inside Baileys. The test below asserts the module
 * DOCUMENTS that limit — never claim more.
 *
 * Plain node:test + node:assert/strict.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const atomicAuth = require('../lib/atomicAuth');

const REPO_ROOT = path.join(__dirname, '..');
const SM_SRC = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'sessionManager.js'), 'utf8');
const INDEX_SRC = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');

function tmpDir(t) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-b2-'));
    t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} });
    return d;
}

const VALID = { registered: true, me: { id: '8801@s.whatsapp.net' }, noiseKey: 'nk', signedIdentityKey: 'sik' };
const isValid = (p) => Boolean(p && p.registered === true && p.me?.id && p.noiseKey && p.signedIdentityKey);

function writeJson(p, obj) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
}

test('B2: PB-2 honest limit is documented in the module header', () => {
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'lib', 'atomicAuth.js'), 'utf8');
    // Header comment wraps lines — collapse continuation markers first.
    const src = raw.replace(/\n \* /g, ' ');
    assert.ok(src.includes('HONEST LIMIT (PB-2'), 'PB-2 limit comment missing');
    assert.ok(src.includes('no fsync can go inside'), 'PB-2 wording missing');
    assert.ok(src.includes('auth-state provider itself is NOT swapped'), 'provider limit missing');
});

test('B2: saveCredsAtomic — happy path saves + fsyncs + verifies true', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    const reports = [];
    const ok = await atomicAuth.saveCredsAtomic(async () => { writeJson(creds, VALID); }, creds, { isValid, onReport: (m) => reports.push(m) });
    assert.equal(ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(creds, 'utf8')), VALID);
    assert.deepEqual(reports, []);
});

test('B2: saveCredsAtomic — fsync runs (fsyncSync spy)', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    let fsyncCalls = 0;
    const orig = fs.fsyncSync;
    fs.fsyncSync = (...a) => { fsyncCalls++; return orig(...a); };
    t.after(() => { fs.fsyncSync = orig; });
    const ok = await atomicAuth.saveCredsAtomic(async () => { writeJson(creds, VALID); }, creds, { isValid });
    assert.equal(ok, true);
    assert.ok(fsyncCalls >= 1, `expected fsyncSync to run, got ${fsyncCalls} calls`);
});

test('B2: saveCredsAtomic — torn write restores .bak + returns false + reports', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    writeJson(`${creds}.bak`, VALID);
    const reports = [];
    const ok = await atomicAuth.saveCredsAtomic(async () => {
        // Simulate a torn Baileys write: truncated JSON on disk.
        fs.writeFileSync(creds, '{"registered":true,"me":{"id":"8801@s', 'utf8');
    }, creds, { isValid, onReport: (m) => reports.push(m) });
    assert.equal(ok, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(creds, 'utf8')), VALID, 'live file must be restored from .bak');
    assert.ok(reports.some((m) => m.includes('.bak')), 'restore must be reported');
});

test('B2: saveCredsAtomic — no valid .bak => false, live stays torn (no purge)', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    const ok = await atomicAuth.saveCredsAtomic(async () => {
        fs.writeFileSync(creds, 'not-json{{{', 'utf8');
    }, creds, { isValid });
    assert.equal(ok, false);
    assert.ok(fs.existsSync(creds), 'torn file must NOT be deleted');
    assert.equal(fs.readFileSync(creds, 'utf8'), 'not-json{{{');
});

test('B2: saveCredsAtomic — saveCredsFn throw still verifies + returns false, never throws', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    writeJson(`${creds}.bak`, VALID);
    const ok = await atomicAuth.saveCredsAtomic(async () => { throw new Error('boom'); }, creds, { isValid });
    assert.equal(ok, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(creds, 'utf8')), VALID);
});

test('B2: saveCredsAtomic — bad args throw (programmer error)', async () => {
    await assert.rejects(() => atomicAuth.saveCredsAtomic(null, '/x/creds.json'));
    await assert.rejects(() => atomicAuth.saveCredsAtomic(async () => {}, ''));
});

test('B2: backupCredsThrottled — backs up once, throttles within 6h', async (t) => {
    atomicAuth._clearThrottle();
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    writeJson(creds, VALID);
    const r1 = atomicAuth.backupCredsThrottled(creds, { isValid });
    assert.equal(r1.backedUp, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${creds}.bak`, 'utf8')), VALID);
    const r2 = atomicAuth.backupCredsThrottled(creds, { isValid });
    assert.equal(r2.skipped, true);
    assert.equal(r2.reason, 'throttled');
    // minGapMs: 0 => allowed again.
    const r3 = atomicAuth.backupCredsThrottled(creds, { isValid, minGapMs: 0 });
    assert.equal(r3.backedUp, true);
});

test('B2: backupCredsThrottled — .bak rotates to .prev.bak (valid only)', async (t) => {
    atomicAuth._clearThrottle();
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    const OLD = { ...VALID, me: { id: '8800@s.whatsapp.net' } };
    writeJson(`${creds}.bak`, OLD);
    writeJson(creds, VALID);
    const r = atomicAuth.backupCredsThrottled(creds, { isValid, minGapMs: 0 });
    assert.equal(r.backedUp, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${creds}.prev.bak`, 'utf8')), OLD);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${creds}.bak`, 'utf8')), VALID);
});

test('B2: backupCredsThrottled — invalid live creds are never backed up', async (t) => {
    atomicAuth._clearThrottle();
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    fs.writeFileSync(creds, '{"registered":false}', 'utf8');
    const r = atomicAuth.backupCredsThrottled(creds, { isValid });
    assert.equal(r.skipped, true);
    assert.equal(r.reason, 'live-invalid');
    assert.ok(!fs.existsSync(`${creds}.bak`));
});

test('B2: restoreCredsQuarantine — corrupt live quarantined, .bak restored', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    fs.writeFileSync(creds, 'corrupt{{{', 'utf8');
    writeJson(`${creds}.bak`, VALID);
    const q = atomicAuth.restoreCredsQuarantine(creds, { isValid });
    assert.equal(q.restored, true);
    assert.ok(q.quarantined && q.quarantined.includes('.corrupt-'), 'quarantine path expected');
    assert.ok(fs.existsSync(q.quarantined), 'corrupt file must still exist (renamed, not deleted)');
    assert.equal(fs.readFileSync(q.quarantined, 'utf8'), 'corrupt{{{');
    assert.deepEqual(JSON.parse(fs.readFileSync(creds, 'utf8')), VALID);
});

test('B2: restoreCredsQuarantine — valid live is untouched', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    writeJson(creds, VALID);
    const q = atomicAuth.restoreCredsQuarantine(creds, { isValid });
    assert.equal(q.alreadyValid, true);
    assert.equal(q.quarantined, null);
});

test('B2: restoreCredsQuarantine — no valid .bak => fresh pairing, never purge', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    fs.writeFileSync(creds, 'corrupt{{{', 'utf8');
    const q = atomicAuth.restoreCredsQuarantine(creds, { isValid });
    assert.equal(q.restored, false);
    assert.equal(q.freshPairing, true);
    assert.ok(fs.existsSync(q.quarantined), 'corrupt file must survive as .corrupt-<ts>');
    assert.ok(!fs.existsSync(creds), 'no live file after failed restore (fresh pairing path)');
});

test('B2: concurrent saves serialize — 10 parallel saves never corrupt', async (t) => {
    const d = tmpDir(t);
    const creds = path.join(d, 'creds.json');
    writeJson(creds, VALID);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
        atomicAuth.saveCredsAtomic(async () => {
            const v = { ...VALID, me: { id: `880${i}@s.whatsapp.net` } };
            writeJson(creds, v);
        }, creds, { isValid })));
    assert.ok(results.every(Boolean), 'all parallel saves must verify true');
    assert.ok(JSON.parse(fs.readFileSync(creds, 'utf8')).me.id.startsWith('880'));
});

test('B2: sessionManager wires atomicAuth (fsync + saveCreds wrap + quarantine)', () => {
    assert.ok(SM_SRC.includes("require('./atomicAuth')"), 'atomicAuth require missing');
    assert.ok(SM_SRC.includes('fs.fsyncSync(fd)'), 'atomicWriteFile fsync missing');
    assert.ok(SM_SRC.includes('saveCredsAtomic(saveCreds'), 'saveCreds chain not wrapped');
    assert.ok(SM_SRC.includes('backupCredsThrottled'), 'backup throttle missing');
    assert.ok(SM_SRC.includes('restoreCredsQuarantine'), 'quarantine restore missing');
});

test('B2: index.js wires atomicAuth (fsync + quarantine-before-restore)', () => {
    assert.ok(INDEX_SRC.includes("'./lib/atomicAuth'"), 'atomicAuth require missing in index.js');
    assert.ok(INDEX_SRC.includes('fs.fsyncSync(fd)'), 'index atomicWriteFile fsync missing');
    assert.ok(INDEX_SRC.includes('quarantineCorruptFile(CREDS_PATH)'), 'corrupt live must be quarantined, not unlinked');
    assert.ok(!INDEX_SRC.includes('fs.unlinkSync(CREDS_PATH)'), 'unlink of live creds must be gone');
    assert.ok(INDEX_SRC.includes('saveCredsAtomic(saveCreds'), 'primary saveCreds chain not wrapped');
});
