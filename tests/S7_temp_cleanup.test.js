'use strict';
/**
 * Maya D7-4 (§7) — temp cleanup: 1h age-floor, tmp/temp allowlist only,
 * counts + sizes reported. (The plan required no new test file; this one
 * exists anyway because the command DELETES files — shipping the new
 * delete logic untested would be worse than the extra file.)
 *
 * lib/tempCleanup.js is dead code but NOT deleted here (Q20 — deletion
 * needs separate approval); asserted still present.
 *
 * Run: node tests/S7_temp_cleanup.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Fake repo root FIRST — cleartmp resolves tmp/temp against process.cwd()
// and startAutoClear() runs on require.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-cleartmp-s7-'));
process.chdir(ROOT);
for (const d of ['tmp', 'temp']) fs.mkdirSync(path.join(ROOT, d), { recursive: true });

const cleartmp = require('../commands/cleartmp');

const NOW = Date.now();
const HOUR = 60 * 60 * 1000;

function write(rel, content, ageMs) {
    const full = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    const mtime = new Date(NOW - ageMs);
    fs.utimesSync(full, mtime, mtime);
    return full;
}

test('1h age-floor: old files go, fresh files stay (counts + sizes reported)', () => {
    write('tmp/old.txt', '0123456789', 2 * HOUR);      // 10 B, 2h old -> delete
    write('tmp/fresh.txt', '0123456789', 10 * 60 * 1000); // 10 B, 10m old -> keep
    write('tmp/edge59.txt', 'x', 59 * 60 * 1000);      // 59m -> keep
    write('tmp/edge61.txt', 'yy', 61 * 60 * 1000);      // 61m -> delete
    const res = cleartmp.clearDirectory(path.join(ROOT, 'tmp'), NOW);
    assert.equal(res.success, true);
    assert.equal(res.count, 2);
    assert.equal(res.bytes, 12);
    assert.equal(res.kept, 2);
    assert.equal(res.keptBytes, 11);
    assert.equal(fs.existsSync(path.join(ROOT, 'tmp', 'old.txt')), false);
    assert.equal(fs.existsSync(path.join(ROOT, 'tmp', 'edge61.txt')), false);
    assert.equal(fs.existsSync(path.join(ROOT, 'tmp', 'fresh.txt')), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'tmp', 'edge59.txt')), true);
    assert.match(res.message, /Cleared 2 files/);
    assert.match(res.message, /kept 2 fresh/);
});

test('subdirs: old empty-after-clean removed, fresh kept; symlinks never touched', () => {
    write('temp/sub-old/inner.txt', 'abcdef', 3 * HOUR);
    write('temp/sub-fresh/inner.txt', 'abcdef', 5 * 60 * 1000);
    // Age the DIRECTORIES themselves: the dir's own mtime decides removal.
    fs.utimesSync(path.join(ROOT, 'temp', 'sub-old'), new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
    const target = write('temp/real.txt', 'target', 3 * HOUR);
    fs.symlinkSync(target, path.join(ROOT, 'temp', 'link.txt'));
    const res = cleartmp.clearDirectory(path.join(ROOT, 'temp'), NOW);
    assert.equal(res.success, true);
    assert.equal(res.count, 2); // sub-old/inner.txt + real.txt
    assert.equal(fs.existsSync(path.join(ROOT, 'temp', 'sub-old')), false); // emptied + old -> removed
    assert.equal(res.dirsRemoved, 1);
    assert.equal(fs.existsSync(path.join(ROOT, 'temp', 'sub-fresh', 'inner.txt')), true);
    // existsSync follows the link — a dangling link reads false even
    // though the link itself survives; lstat is the real check.
    assert.equal(fs.lstatSync(path.join(ROOT, 'temp', 'link.txt')).isSymbolicLink(), true);
    // The link TARGET was an old temp file, so it was correctly deleted;
    // only the link itself must survive (now dangling, never followed).
    assert.equal(fs.existsSync(target), false);
});

test('allowlist: any dir outside tmp/temp is REFUSED, nothing deleted', () => {
    const other = write('other/old.txt', 'keepme', 5 * HOUR);
    const res = cleartmp.clearDirectory(path.join(ROOT, 'other'), NOW);
    assert.equal(res.success, false);
    assert.match(res.message, /Refused/);
    assert.equal(res.count, 0);
    assert.equal(fs.existsSync(other), true);
    const res2 = cleartmp.clearDirectory(path.join(ROOT, 'data'), NOW);
    assert.equal(res2.success, false);
    assert.equal(res2.count, 0);
});

test('clearTmpDirectory aggregates both dirs; lib/tempCleanup.js still exists (Q20)', async () => {
    // Self-contained: wipe earlier tests' leftovers first.
    for (const d of ['tmp', 'temp']) {
        fs.rmSync(path.join(ROOT, d), { recursive: true, force: true });
        fs.mkdirSync(path.join(ROOT, d), { recursive: true });
    }
    write('tmp/a.txt', 'a', 2 * HOUR);
    write('temp/b.txt', 'bb', 2 * HOUR);
    write('tmp/c.txt', 'ccc', 5 * 60 * 1000);
    const res = await cleartmp.clearTmpDirectory(NOW);
    assert.equal(res.success, true);
    assert.equal(res.count, 2);
    assert.equal(res.bytes, 3);
    assert.equal(res.kept, 1);
    assert.equal(fs.existsSync(path.join(ROOT, 'tmp', 'c.txt')), true);
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'lib', 'tempCleanup.js')), true);
});

test('exports: AGE_FLOOR_MS is 1h and the allowlist is tmp/temp only', () => {
    assert.equal(cleartmp.AGE_FLOOR_MS, 60 * 60 * 1000);
    assert.deepEqual([...cleartmp.ALLOWED_DIR_NAMES].sort(), ['temp', 'tmp']);
});
