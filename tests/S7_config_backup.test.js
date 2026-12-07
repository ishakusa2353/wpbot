'use strict';
/**
 * Maya D7-2 (§7, Q18) — safe backup: config-only allowlist, full-local
 * (never-list enforced, local file only, NO sends), restore mtime-guard.
 *
 * Run: node tests/S7_config_backup.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const backup = require('../lib/mayaConfigBackup');

function fakeRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-backup-s7-'));
    const write = (rel, content, mtimeMs) => {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, 'utf8');
        if (mtimeMs) fs.utimesSync(full, new Date(mtimeMs), new Date(mtimeMs));
    };
    // Allowlist files (present).
    write('data/autoStatus.json', '{"on":true}', 1000);
    write('data/autoread.json', '{"on":false}', 1000);
    write('data/messageCount.json', '{"isPublic":true}', 1000);
    write('data/tenants/t1/toggles.json', '{"mode":"on"}', 1000);
    write('data/tenants/t1/group_settings.json', '{"x":1}', 1000);
    // Other data files (full-local only).
    write('data/premium.json', '{"p":1}', 1000);
    // Never-list files (must NEVER appear in any bundle).
    write('data/buttonTokenSecret.json', '{"secret":"HMACSECRET"}', 1000);
    write('data/voice_prefs.json', '{"globalMode":"auto"}', 1000);
    write('data/dynamic_owners.json', '{"owners":[]}', 1000);
    write('data/maya_error_reports.json', '{"reports":[]}', 1000);
    write('data/tenants/t1/auth/creds.json', '{"creds":"SESSIONCREDS"}', 1000);
    write('data/backups/old.json.gz', 'old', 1000);
    write('vv_vault/abc.jpg', 'jpeg', 1000);
    write('baileys_store.json', '{}', 1000);
    write('.env', 'TOKEN=SECRET', 1000);
    write('session/creds.json', '{"creds":"SESSIONCREDS"}', 1000);
    write('data/foo.tmp', 'tmp', 1000);
    write('data/foo.bak', 'bak', 1000);
    write('data/foo.corrupt-1', 'corrupt', 1000);
    return root;
}

function readEnvelope(file) {
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
}

const NEVER_PRESENT = [
    'data/buttonTokenSecret.json', 'data/voice_prefs.json', 'data/dynamic_owners.json',
    'data/maya_error_reports.json', 'data/tenants/t1/auth/creds.json',
    'data/backups/old.json.gz', 'vv_vault/abc.jpg', 'baileys_store.json',
    '.env', 'session/creds.json', 'data/foo.tmp', 'data/foo.bak', 'data/foo.corrupt-1'
];

test('config backup: allowlist only, every never-list item absent', () => {
    const root = fakeRoot();
    const res = backup.createConfigBackup({ rootDir: root });
    assert.equal(res.ok, true);
    assert.match(res.fileName, /^config-.*\.json\.gz$/);
    assert.equal(res.file.startsWith(path.join(root, 'data', 'backups')), true);
    const env = readEnvelope(res.file);
    assert.equal(env.meta.kind, 'config-only');
    const keys = Object.keys(env.files);
    for (const rel of ['data/autoStatus.json', 'data/autoread.json', 'data/messageCount.json', 'data/tenants/t1/toggles.json', 'data/tenants/t1/group_settings.json']) {
        assert.ok(keys.includes(rel), 'allowlist file missing: ' + rel);
    }
    // One negative assertion per never-list item present in the root.
    for (const rel of NEVER_PRESENT) {
        assert.equal(keys.includes(rel), false, 'NEVER-list item leaked into config backup: ' + rel);
    }
    assert.equal(keys.includes('data/premium.json'), false);
    // sha256 matches the file on disk.
    const crypto = require('node:crypto');
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(res.file)).digest('hex'), res.sha256);
});

test('full-local backup: all data/*.json except never-list; still local-only', () => {
    const root = fakeRoot();
    const res = backup.createFullLocalBackup({ rootDir: root });
    assert.equal(res.ok, true);
    assert.match(res.fileName, /^full-.*\.json\.gz$/);
    const env = readEnvelope(res.file);
    assert.equal(env.meta.kind, 'full-local');
    const keys = Object.keys(env.files);
    assert.ok(keys.includes('data/premium.json'));
    assert.ok(keys.includes('data/autoStatus.json'));
    for (const rel of NEVER_PRESENT) {
        assert.equal(keys.includes(rel), false, 'NEVER-list item leaked into full backup: ' + rel);
    }
});

test('no network: backups succeed even when fetch throws (module has no send path)', () => {
    const root = fakeRoot();
    const origFetch = global.fetch;
    global.fetch = () => { throw new Error('network called!'); };
    try {
        assert.equal(backup.createConfigBackup({ rootDir: root }).ok, true);
        assert.equal(backup.createFullLocalBackup({ rootDir: root }).ok, true);
    } finally { global.fetch = origFetch; }
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaConfigBackup.js'), 'utf8');
    assert.doesNotMatch(src, /fetch\s*\(/);
    assert.doesNotMatch(src, /axios/);
    assert.doesNotMatch(src, /require\(['"]https?['"]\)/);
    assert.doesNotMatch(src, /sendMessage/);
    assert.doesNotMatch(src, /uploadBackup/);
});

test('restore mtime-guard: stale backup never overwrites newer live config', () => {
    const root = fakeRoot();
    const res = backup.createConfigBackup({ rootDir: root, nowMs: 5000 });
    assert.equal(res.ok, true);
    const live = path.join(root, 'data', 'autoread.json');
    // Live file is NEWER than the backup copy -> skipped, content kept.
    fs.writeFileSync(live, '{"on":true,"live":1}', 'utf8');
    fs.utimesSync(live, new Date(9000), new Date(9000));
    const r1 = backup.restoreConfigBackup({ file: res.file, rootDir: root });
    assert.equal(r1.ok, true);
    assert.ok(r1.skippedStale.includes('data/autoread.json'));
    assert.equal(fs.readFileSync(live, 'utf8'), '{"on":true,"live":1}');
    // Live file is OLDER than the backup copy -> restored.
    fs.utimesSync(live, new Date(500), new Date(500));
    const r2 = backup.restoreConfigBackup({ file: res.file, rootDir: root });
    assert.ok(r2.restored.includes('data/autoread.json'));
    assert.equal(fs.readFileSync(live, 'utf8'), '{"on":false}');
});

test('restore rejects a crafted never-list entry', () => {
    const root = fakeRoot();
    const envelope = {
        meta: { kind: 'config-only', createdAt: new Date().toISOString(), files: 2 },
        files: {
            'data/buttonTokenSecret.json': { raw: '{"secret":"EVIL"}', mtimeMs: 9999999999999 },
            'data/autoread.json': { raw: '{"on":true}', mtimeMs: 9999999999999 }
        }
    };
    const file = path.join(root, 'crafted.json.gz');
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(JSON.stringify(envelope), 'utf8')));
    const res = backup.restoreConfigBackup({ file, rootDir: root });
    assert.equal(res.ok, true);
    assert.ok(res.rejected.includes('data/buttonTokenSecret.json'));
    assert.ok(res.restored.includes('data/autoread.json'));
    assert.equal(fs.existsSync(path.join(root, 'data', 'buttonTokenSecret.json')), true); // pre-existing file untouched
    assert.equal(fs.readFileSync(path.join(root, 'data', 'buttonTokenSecret.json'), 'utf8'), '{"secret":"HMACSECRET"}');
});

test('wiring: main.js .backup branch is safe; selfHealer skips the HMAC secret', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(mainSrc, /createConfigBackup/);
    assert.match(mainSrc, /createFullLocalBackup/);
    assert.match(mainSrc, /startsWith\('full'\)/);
    assert.match(mainSrc, /লোকাল-শুধু/);
    // The .backup BRANCH no longer calls the old vault; the scheduled
    // caller (main.js ~2531) still does — residual risk, separate decision.
    const branchIdx = mainSrc.indexOf("if (base === '.backup')");
    assert.ok(branchIdx > 0);
    const branch = mainSrc.slice(branchIdx, branchIdx + 1500);
    assert.doesNotMatch(branch, /runFullBackup/);
    assert.doesNotMatch(branch, /persistentDataMod\?\.backup/);
    assert.equal((mainSrc.match(/await runFullBackup\(\); persistentDataMod\?\.backup/g) || []).length, 1);
    const healerSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'selfHealer.js'), 'utf8');
    assert.match(healerSrc, /'buttonTokenSecret\.json'/);
    const gi = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
    assert.match(gi, /^data\/backups\/$/m);
});
