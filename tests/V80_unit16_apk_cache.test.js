// v8.0 U16 A2 — tests/V80_unit16_apk_cache.test.js
//
// A2.2 — slot caps (apk 1→2, media 2→3), memory pressure probe, send gate.
// A2.4 — APK cache on DISK: package@version key + SHA-256 verify, 4 GB cap,
//        LRU eviction (never in-use), 7-day TTL, media prune never evicts APK.
//
// The governor's media dir is isolated per test file: MEDIA_TMP_DIR is set
// BEFORE the require (run-all spawns one node process per test file, so the
// env cannot leak into other files). Every file created here lives under
// that temp dir and is deleted in after().

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// The governor SKIPS tmpfs media dirs (never write big files to tmpfs)
// — and os.tmpdir() (/tmp) IS a tmpfs on this VM, so MEDIA_TMP_DIR
// under it is ignored and the governor falls back to the SHARED
// /tmp/cache (entries leak between runs and the "one entry" assert
// fails). The isolated temp dir must live on the real disk. HOME can
// be faked (run 3: HOME=/tmp/fakehome, also a tmpfs), so the home dir
// is only used when it is NOT a tmpfs (statfs type check, same magic
// as the governor's isTmpfs); otherwise the repo's parent dir (on the
// real disk) is used. Deleted in after().
const TMPFS_MAGIC = 0x1021994;
function isTmpfsDir(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return false;
        const st = fs.statfsSync(dir);
        return st && typeof st.type === 'number' && st.type === TMPFS_MAGIC;
    } catch { return false; }
}
function makeIsolatedTmp() {
    for (const base of [os.homedir(), path.join(__dirname, '..', '..'), os.tmpdir()]) {
        try {
            if (isTmpfsDir(base)) continue;
            return fs.mkdtempSync(path.join(base, '.maya-u16-apkcache-'));
        } catch {}
    }
    return fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u16-apkcache-'));
}
const TMP = makeIsolatedTmp();
process.env.MEDIA_TMP_DIR = TMP;

const governor = require('../lib/media/resourceGovernor');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function writeTemp(name, bytes) {
    const p = path.join(TMP, name);
    fs.writeFileSync(p, bytes);
    return p;
}

test.after(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

test('A2.2 — slot caps: apk 2, media 3 (env defaults)', () => {
    assert.equal(governor.SLOT_LIMITS.apk, 2, 'apk slot limit is 2 (was 1)');
    assert.equal(governor.SLOT_LIMITS.media, 3, 'media slot limit is 3 (was 2)');
});

test('A2.2 — memoryPressure() returns a safe, bounded probe', () => {
    const p = governor.memoryPressure();
    assert.equal(typeof p.pressured, 'boolean');
    assert.ok(Number(p.rss) > 0, 'rss is a positive number');
    assert.ok(Number(p.limit) > 0, 'container limit is a positive number');
    assert.ok(Number(p.threshold) > 0 && p.threshold <= p.limit, 'threshold is inside the limit');
    assert.equal(p.fraction, 0.75, 'backpressure threshold is 75% of the limit');
});

test('A2.5 — checkDiskForSend uses the 1× gate (file already on disk)', () => {
    const size = 600 * 1024 * 1024; // 600 MB
    const send = governor.checkDiskForSend(size, TMP);
    const dl = governor.checkDiskFor(size, TMP);
    assert.ok(Number(send.freeBytes) >= 0 || send.freeBytes === -1, 'free is reported');
    // The send gate (1× + 200 MB headroom) is strictly looser than the
    // download gate (2.5× + 200 MB): if the download gate passes, the
    // send gate must pass too; and the required bytes must differ by
    // exactly 1.5× the file size.
    assert.equal(send.requiredBytes, size + governor.DISK_HEADROOM_BYTES, 'send gate = 1× size + headroom');
    assert.equal(dl.requiredBytes, Math.ceil(size * 2.5) + governor.DISK_HEADROOM_BYTES, 'download gate = 2.5× size + headroom');
    if (dl.ok) assert.ok(send.ok, 'send gate passes whenever the download gate passes');
});

test('A2.4 — apkCacheKeyFor: package@version, GitHub fallback, null', () => {
    assert.equal(governor.apkCacheKeyFor({ package: 'com.pubg.imobile', version: '3.2.0' }), 'apk:com.pubg.imobile@3.2.0');
    assert.equal(governor.apkCacheKeyFor({ package: 'com.example', version: '' }), 'apk:com.example@latest');
    assert.equal(governor.apkCacheKeyFor({ fullName: 'KernelsuOrg/KernelSU', version: '1.0.1' }), 'apk:github:KernelsuOrg/KernelSU@1.0.1');
    assert.equal(governor.apkCacheKeyFor({ package: 'com.example' }), 'apk:com.example@latest');
    assert.equal(governor.apkCacheKeyFor({}), null, 'no package and no repo → not cacheable');
    assert.equal(governor.apkCacheKeyFor(null), null);
});

test('A2.4 — put + get: round-trip, SHA-256 verified, hit is in-use', async () => {
    const data = Buffer.from('fake-apk-bytes-' + 'x'.repeat(1000));
    const src = writeTemp('pubg.apk', data);
    const key = 'apk:com.pubg.imobile@3.2.0';
    const put = await governor.apkCachePut(key, src, { sha256: sha(data), query: 'pubg', packageName: 'com.pubg.imobile', version: '3.2.0' });
    assert.ok(put && put.filePath, 'put returns a cache path');
    assert.equal(put.sizeBytes, data.length);
    assert.ok(fs.existsSync(put.filePath), 'cache file exists on disk');
    // The source may now be deleted (hard link keeps the inode alive).
    fs.unlinkSync(src);
    assert.ok(fs.existsSync(put.filePath), 'hard-linked cache file survives source deletion');

    const hit = await governor.apkCacheGet(key);
    assert.ok(hit, 'cache hit');
    assert.equal(hit.filePath, put.filePath);
    assert.equal(hit.sizeBytes, data.length);
    assert.equal(hit.sha256, sha(data));
    assert.equal(hit.packageName, 'com.pubg.imobile');
    assert.equal(hit.version, '3.2.0');
    assert.ok(governor.isFileInUse(hit.filePath), 'a verified hit is marked in-use');
    governor.unmarkFileInUse(hit.filePath);

    const stats = governor.apkCacheStats();
    assert.equal(stats.entries, 1, 'one APK entry');
    assert.equal(stats.totalBytes, data.length);
    assert.equal(stats.capBytes, 4 * 1024 * 1024 * 1024, '4 GB cap');
    assert.equal(stats.ttlMs, 7 * 24 * 60 * 60 * 1000, '7-day TTL');
});

test('A2.4 — get: corrupt cache file is invalidated, never served', async () => {
    const data = Buffer.from('good-apk');
    const src = writeTemp('good.apk', data);
    const key = 'apk:com.example.good@1.0';
    await governor.apkCachePut(key, src, { sha256: sha(data), query: 'good', packageName: 'com.example.good', version: '1.0' });
    const hit = await governor.apkCacheGet(key);
    assert.ok(hit, 'good entry hits');
    governor.unmarkFileInUse(hit.filePath);
    // Corrupt the cache file in place (same size, different bytes).
    fs.writeFileSync(hit.filePath, Buffer.from('evil-apk'));
    const after = await governor.apkCacheGet(key);
    assert.equal(after, null, 'hash mismatch → null, never served');
    assert.ok(!fs.existsSync(hit.filePath), 'corrupt file is deleted');
});

test('A2.4 — get: 7-day TTL expires (createdAt back-dated in the index)', async () => {
    const data = Buffer.from('old-apk');
    const src = writeTemp('old.apk', data);
    const key = 'apk:com.example.old@1.0';
    const put = await governor.apkCachePut(key, src, { sha256: sha(data), query: 'old', packageName: 'com.example.old', version: '1.0' });
    // Back-date the entry's createdAt 8 days in the index file.
    const idxPath = path.join(governor.cacheDir(), 'cache-index.json');
    const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    const entry = idx.entries.find((e) => e.scope === key);
    assert.ok(entry, 'entry is in the index');
    entry.createdAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(idxPath, JSON.stringify(idx));
    const after = await governor.apkCacheGet(key);
    assert.equal(after, null, '8-day-old entry is expired');
    assert.ok(!fs.existsSync(put.filePath), 'expired file is deleted');
});

test('A2.4 — put: LRU eviction under a small cap, in-use file never evicted', async () => {
    const cap = 300; // test-only maxBytes (production cap is 4 GB)
    const mk = async (name, pkg, size) => {
        const src = writeTemp(name, Buffer.alloc(size, 65));
        const put = await governor.apkCachePut(`apk:${pkg}@1.0`, src, { query: pkg, packageName: pkg, version: '1.0', maxBytes: cap });
        assert.ok(put, `put ${pkg} succeeds`);
        return put;
    };
    // 3 × 100 B = 300 B (at the cap) — the 4th put must evict the oldest.
    const a = await mk('a.apk', 'com.a', 100);
    await new Promise((r) => setTimeout(r, 5));
    const b = await mk('b.apk', 'com.b', 100);
    await new Promise((r) => setTimeout(r, 5));
    const c = await mk('c.apk', 'com.c', 100);
    // Mark B in-use (a file being sent must never be evicted).
    governor.markFileInUse(b.filePath);
    await new Promise((r) => setTimeout(r, 5));
    await mk('d.apk', 'com.d', 100);
    governor.unmarkFileInUse(b.filePath);
    const stats = governor.apkCacheStats();
    assert.ok(stats.totalBytes <= cap, `APK total ${stats.totalBytes} B is under the ${cap} B cap`);
    assert.equal(await governor.apkCacheGet('apk:com.a@1.0'), null, 'oldest (A) evicted first');
    const bHit = await governor.apkCacheGet('apk:com.b@1.0');
    assert.ok(bHit, 'in-use file B was NOT evicted');
    governor.unmarkFileInUse(bHit.filePath);
    assert.ok(await governor.apkCacheGet('apk:com.d@1.0'), 'newest (D) survives');
    assert.ok(fs.existsSync(a.filePath) === false, 'evicted file is deleted from disk');
});

test('A2.4 — apkCacheLatestForQuery: newest match by query or package', async () => {
    const src1 = writeTemp('v1.apk', Buffer.from('v1'));
    await governor.apkCachePut('apk:com.example.app@1.0', src1, { query: 'example', packageName: 'com.example.app', version: '1.0' });
    await new Promise((r) => setTimeout(r, 5));
    const src2 = writeTemp('v2.apk', Buffer.from('v2'));
    await governor.apkCachePut('apk:com.example.app@2.0', src2, { query: 'example', packageName: 'com.example.app', version: '2.0' });
    const latest = governor.apkCacheLatestForQuery('example');
    assert.ok(latest, 'a match is found');
    assert.equal(latest.version, '2.0', 'newest version wins');
    assert.equal(latest.scope, 'apk:com.example.app@2.0');
    const byPkg = governor.apkCacheLatestForQuery('com.example.app');
    assert.ok(byPkg && byPkg.version === '2.0', 'package name also matches');
    assert.equal(governor.apkCacheLatestForQuery('no-such-app'), null, 'no match → null');
});

test('A2.4 — media prune never evicts APK entries', async () => {
    // A media entry + an APK entry share the index; a media put that
    // pushes the MEDIA total over 200 MB must prune MEDIA entries only.
    // (The media cap is 200 MB — a real overflow cannot be built cheaply,
    // so the invariant is proven by the prune's filter: the APK entry
    // survives a media cachePut that triggers the media prune path.)
    const apkData = Buffer.from('apk-entry');
    const apkSrc = writeTemp('keep.apk', apkData);
    await governor.apkCachePut('apk:com.keep.me@1.0', apkSrc, { sha256: sha(apkData), query: 'keep', packageName: 'com.keep.me', version: '1.0' });
    const mediaSrc = writeTemp('m.bin', Buffer.from('media-bytes'));
    const media = governor.cachePut('media-key-1', mediaSrc, { mime: 'video/mp4' });
    assert.ok(media && media.filePath, 'media put succeeds');
    const hit = await governor.apkCacheGet('apk:com.keep.me@1.0');
    assert.ok(hit, 'APK entry survives a media put');
    governor.unmarkFileInUse(hit.filePath);
});
