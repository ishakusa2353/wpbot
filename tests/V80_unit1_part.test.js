'use strict';
/**
 * v8.0 U1 — `.part` permanent fix (§1.1, approved D3).
 *
 * Pins:
 *   - buildYoutubeArgs / buildYoutubeVideoArgs carry
 *     `--print after_move:filepath` (final path after the move);
 *   - findDownloaded / findDownloadedIn never return a `.part` /
 *     fragment file, even when it is the largest prefix match;
 *   - after_move path is preferred when present on disk, finder is
 *     the fallback (pickDownloadedFile);
 *   - moveIntoDir refuses a `.part` source (honest throw, never a
 *     bogus ENOENT copyfile);
 *   - sweeper: 30-min rule kept for the governor dir, active files
 *     (<10 min old or in-use-marked) are never deleted, and sweeping
 *     extends to os.tmpdir() (/app/temp) for bot-owned temp files
 *     (`maya-*` prefix or `.part`) only.
 *
 * No network, no real yt-dlp binary (fake-binary fixtures only),
 * no cookies value anywhere.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const ytdlp = require('../lib/ytdlp');
const governor = require('../lib/media/resourceGovernor');
const { moveIntoDir } = require('../lib/media/audioEngine');

const VIDEO_URL = 'https://www.youtube.com/watch?v=Banjaara11X';

/** Restore TMPDIR after a test that redirected it (unset was unset). */
function restoreTmpdir(prev) {
    if (prev === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prev;
}

// ---------------------------------------------------------------------------
// §1.1 — args carry `--print after_move:filepath`.
// ---------------------------------------------------------------------------
test('V80/u1-1: buildYoutubeArgs + buildYoutubeVideoArgs print after_move:filepath', () => {
    const audioArgs = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/maya-ytdlp-x-%(ext)s');
    assert.ok(audioArgs.includes('--print'), 'audio args carry --print');
    assert.equal(audioArgs[audioArgs.indexOf('--print') + 1], 'after_move:filepath');
    assert.ok(audioArgs.includes('--quiet'), '--quiet kept (print line still flows)');

    const videoArgs = ytdlp.buildYoutubeVideoArgs(VIDEO_URL, '/tmp/maya-ytv-x-%(ext)s', { quality: '720p' });
    assert.ok(videoArgs.includes('--print'), 'video args carry --print');
    assert.equal(videoArgs[videoArgs.indexOf('--print') + 1], 'after_move:filepath');
    assert.ok(videoArgs.includes('--merge-output-format'), 'merge-output-format kept');
});

// ---------------------------------------------------------------------------
// §1.1 — pure helpers: final-name filter + after_move line parsing.
// ---------------------------------------------------------------------------
test('V80/u1-2: isFinalDownloadName — final extensions pass, .part never', () => {
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-mp4.mp4'), true);
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-mp4.m4a'), true);
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-audio.opus'), true);
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-audio.webm'), true);
    // Bare form from `-o ...%(ext)s` (no dot) — the 21:30 path proves it.
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-mp4'), true, 'bare mp4 is final');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-m4a'), true, 'bare m4a is final');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytv-1-webm'), true, 'bare webm is final');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-mp4.mp4.part'), false, '.part rejected');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-f123.mp4.part'), false, 'DASH .part rejected');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-f123.part-Frag42'), false, 'fragment rejected');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytv-1-mp4.f136.mp4'), false, 'DASH merge intermediate rejected');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-mp4.txt'), false, 'non-media rejected');
    assert.equal(ytdlp.isFinalDownloadName('maya-ytdlp-1-foo'), false, 'unknown bare suffix rejected');
    assert.equal(ytdlp.isFinalDownloadName(''), false);
});

test('V80/u1-3: parseAfterMoveLine — final path only', () => {
    assert.equal(ytdlp.parseAfterMoveLine('/app/temp/maya-ytdlp-1-mp4.mp4'), '/app/temp/maya-ytdlp-1-mp4.mp4');
    assert.equal(ytdlp.parseAfterMoveLine('/app/temp/maya-ytdlp-1-mp4'), '/app/temp/maya-ytdlp-1-mp4', 'bare form (no dot) is a final path');
    assert.equal(ytdlp.parseAfterMoveLine('  /app/temp/maya-ytdlp-1-mp4.m4a  '), '/app/temp/maya-ytdlp-1-mp4.m4a', 'trims');
    assert.equal(ytdlp.parseAfterMoveLine(' 12.3%|1234567|12345678|1234567.0'), null, 'progress line is not a path');
    assert.equal(ytdlp.parseAfterMoveLine('/app/temp/maya-ytdlp-1-mp4.mp4.part'), null, '.part line rejected');
    assert.equal(ytdlp.parseAfterMoveLine('maya-ytdlp-1-mp4.mp4'), null, 'relative path rejected');
    assert.equal(ytdlp.parseAfterMoveLine(''), null);
    assert.equal(ytdlp.parseAfterMoveLine(null), null);
});

test('V80/u1-4: createStdoutCollector — progress forwarded, after_move captured', () => {
    const ticks = [];
    const c = ytdlp.createStdoutCollector((received, total) => ticks.push([received, total]));
    c.onLine(' 12.3%|1234567|12345678|1234567.0');
    assert.deepEqual(ticks, [[1234567, 12345678]], 'progress tick forwarded');
    assert.equal(c.state.afterMovePath, null, 'progress line is not an after_move path');
    c.onLine('/app/temp/maya-ytdlp-1-mp4.mp4');
    assert.equal(c.state.afterMovePath, '/app/temp/maya-ytdlp-1-mp4.mp4');
    c.onLine('/app/temp/maya-ytdlp-1-other.mp4.part');
    assert.equal(c.state.afterMovePath, '/app/temp/maya-ytdlp-1-mp4.mp4', '.part line does not overwrite');
    c.onLine('/app/temp/maya-ytdlp-1-final.m4a');
    assert.equal(c.state.afterMovePath, '/app/temp/maya-ytdlp-1-final.m4a', 'last final path wins');
});

test('V80/u1-5: pickDownloadedFile — after_move preferred, finder fallback', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-pick-'));
    try {
        const real = path.join(dir, 'a.mp4');
        const decoy = path.join(dir, 'b.mp4');
        fs.writeFileSync(real, Buffer.alloc(1024, 0x41));
        fs.writeFileSync(decoy, Buffer.alloc(4096, 0x42));
        const got = ytdlp.pickDownloadedFile({ afterMovePath: real, finderResult: { filePath: decoy, sizeBytes: 4096 } });
        assert.equal(got.filePath, real, 'after_move wins over a bigger finder result');
        assert.equal(got.sizeBytes, 1024);
        const fallback = ytdlp.pickDownloadedFile({ afterMovePath: null, finderResult: { filePath: decoy, sizeBytes: 4096 } });
        assert.equal(fallback.filePath, decoy, 'no after_move → finder result');
        const missing = ytdlp.pickDownloadedFile({ afterMovePath: path.join(dir, 'gone.mp4'), finderResult: { filePath: decoy, sizeBytes: 4096 } });
        assert.equal(missing.filePath, decoy, 'after_move not on disk → finder result');
        assert.equal(ytdlp.pickDownloadedFile({ afterMovePath: null, finderResult: null }), null);
        const partPath = path.join(dir, 'c.mp4.part');
        fs.writeFileSync(partPath, Buffer.alloc(8192, 0x43));
        const partIgnored = ytdlp.pickDownloadedFile({ afterMovePath: partPath, finderResult: { filePath: decoy, sizeBytes: 4096 } });
        assert.equal(partIgnored.filePath, decoy, '.part after_move is ignored');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// §1.1 — finders reject `.part` even when it is the largest file.
// ---------------------------------------------------------------------------
test('V80/u1-6: findDownloaded rejects a bigger .part file (21:30 class)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-tmpdir-'));
    const prevTmpdir = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try {
        const prefix = 'maya-ytdlp-test-';
        // The 21:30 shape: a stale .part BIGGER than the real final file.
        fs.writeFileSync(path.join(dir, `${prefix}mp4.part`), Buffer.alloc(8192, 0x50));
        fs.writeFileSync(path.join(dir, `${prefix}f123.mp4.part`), Buffer.alloc(4096, 0x51));
        fs.writeFileSync(path.join(dir, `${prefix}mp4`), Buffer.alloc(1024, 0x52));
        const found = ytdlp.findDownloaded(prefix);
        assert.ok(found, 'finder returns the final file');
        assert.ok(found.filePath.endsWith(`${prefix}mp4`), 'final .mp4 picked, not the .part files');
        assert.equal(found.sizeBytes, 1024);
    } finally {
        restoreTmpdir(prevTmpdir);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V80/u1-7: findDownloaded returns null when only .part files exist', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-tmpdir-'));
    const prevTmpdir = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try {
        const prefix = 'maya-ytdlp-test-';
        fs.writeFileSync(path.join(dir, `${prefix}mp4.part`), Buffer.alloc(8192, 0x50));
        assert.equal(ytdlp.findDownloaded(prefix), null, 'only .part → null, never a .part path');
    } finally {
        restoreTmpdir(prevTmpdir);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V80/u1-8: findDownloadedIn rejects .part in a given dir (video path)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-vdir-'));
    try {
        const prefix = 'maya-ytv-test-';
        fs.writeFileSync(path.join(dir, `${prefix}f136.mp4.part`), Buffer.alloc(16384, 0x50));
        fs.writeFileSync(path.join(dir, `${prefix}mp4`), Buffer.alloc(2048, 0x52));
        const found = ytdlp.findDownloadedIn(dir, prefix);
        assert.ok(found);
        assert.ok(found.filePath.endsWith(`${prefix}mp4`));
        assert.equal(found.sizeBytes, 2048);
        assert.equal(ytdlp.findDownloadedIn(path.join(dir, 'no-such-dir'), prefix), null, 'missing dir → null');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// §1.1 — moveIntoDir refuses a `.part` source.
// ---------------------------------------------------------------------------
test('V80/u1-9: moveIntoDir refuses .part (honest throw, source untouched)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-move-'));
    try {
        const part = path.join(dir, 'track.mp4.part');
        fs.writeFileSync(part, Buffer.alloc(512, 0x50));
        assert.throws(
            () => moveIntoDir(part, path.join(dir, 'dest')),
            (e) => e && e.code === 'PART_FILE_REFUSED',
            '.part source throws PART_FILE_REFUSED',
        );
        assert.equal(fs.existsSync(part), true, 'refused source is left untouched');
        assert.equal(fs.existsSync(path.join(dir, 'dest', 'track.mp4.part')), false, 'nothing copied');
        const good = path.join(dir, 'track.mp4');
        fs.writeFileSync(good, Buffer.alloc(512, 0x52));
        const dest = moveIntoDir(good, path.join(dir, 'dest'));
        assert.equal(fs.existsSync(dest), true, 'a final file still moves');
        assert.equal(fs.existsSync(good), false, 'source moved away');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// D3 — sweeper: 30-min rule kept, active files never deleted.
// ---------------------------------------------------------------------------
test('V80/u1-10: sweepOrphans keeps active files even with maxAgeMs=0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-sweep-'));
    try {
        const young = path.join(dir, 'young.tmp');
        const old = path.join(dir, 'old.tmp');
        const marked = path.join(dir, 'marked.tmp');
        fs.writeFileSync(young, 'young');
        fs.writeFileSync(old, 'old');
        fs.writeFileSync(marked, 'marked');
        const past = new Date(Date.now() - 31 * 60 * 1000);
        fs.utimesSync(old, past, past);
        fs.utimesSync(marked, past, past);
        governor.markFileInUse(marked);
        try {
            // maxAgeMs=0 would delete everything old without the guard.
            const out = governor.sweepOrphans(dir, 0);
            assert.equal(fs.existsSync(young), true, '<10-min file never deleted');
            assert.equal(fs.existsSync(marked), true, 'in-use-marked file never deleted');
            assert.equal(fs.existsSync(old), false, 'old + inactive file deleted');
            assert.equal(out.deleted, 1);
        } finally {
            governor.unmarkFileInUse(marked);
        }
        // After unmark, the same old file is deletable.
        fs.writeFileSync(marked, 'marked');
        fs.utimesSync(marked, past, past);
        const out2 = governor.sweepOrphans(dir, 0);
        assert.equal(fs.existsSync(marked), false, 'unmarked old file deletes');
        assert.equal(out2.deleted, 1);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V80/u1-11: isFileActive — 10-min floor + in-use marker', () => {
    const now = Date.now();
    assert.equal(governor.isFileActive('/x/a.mp4', now - 9 * 60 * 1000, now), true, '9 min old is active');
    assert.equal(governor.isFileActive('/x/a.mp4', now - 11 * 60 * 1000, now), false, '11 min old is not active');
    assert.equal(governor.isFileActive('/x/a.mp4', now - 60 * 60 * 1000, now), false, '1 h old is not active');
    governor.markFileInUse('/x/a.mp4');
    try {
        assert.equal(governor.isFileActive('/x/a.mp4', now - 60 * 60 * 1000, now), true, 'in-use beats age');
    } finally {
        governor.unmarkFileInUse('/x/a.mp4');
    }
    assert.equal(governor.isFileActive('/x/a.mp4', now - 60 * 60 * 1000, now), false, 'unmarked again');
    assert.equal(governor.ACTIVE_MIN_AGE_MS, 10 * 60 * 1000, '10-min floor is the directive value');
});

// ---------------------------------------------------------------------------
// D3 — temp sweep extends to os.tmpdir(), bot-owned files only.
// ---------------------------------------------------------------------------
test('V80/u1-12: sweepTempDir deletes stale bot temp files, ignores the rest', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-tempdir-'));
    const prevTmpdir = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try {
        const stalePart = path.join(dir, 'maya-ytdlp-1-mp4.part');
        const staleMaya = path.join(dir, 'maya-cookies-1.txt');
        const youngMaya = path.join(dir, 'maya-ytdlp-2-mp4.mp4');
        const stranger = path.join(dir, 'someone-else.log');
        const strangerPart = path.join(dir, 'other-tool.tmp.part');
        for (const f of [stalePart, staleMaya, youngMaya, stranger, strangerPart]) fs.writeFileSync(f, 'x');
        const past = new Date(Date.now() - 31 * 60 * 1000);
        for (const f of [stalePart, staleMaya, stranger, strangerPart]) fs.utimesSync(f, past, past);
        const out = governor.sweepTempDir();
        assert.equal(out.dir, dir, 'sweeps os.tmpdir()');
        assert.equal(fs.existsSync(stalePart), false, 'stale bot .part deleted');
        assert.equal(fs.existsSync(staleMaya), false, 'stale bot temp file deleted');
        assert.equal(fs.existsSync(youngMaya), true, 'young bot file kept (10-min guard)');
        assert.equal(fs.existsSync(stranger), true, 'unrelated file untouched');
        assert.equal(fs.existsSync(strangerPart), false, 'stale .part from any name deleted');
        assert.equal(out.deleted, 3);
    } finally {
        restoreTmpdir(prevTmpdir);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V80/u1-13: isTempSweepCandidate scopes the temp sweep', () => {
    assert.equal(governor.isTempSweepCandidate('maya-ytdlp-1-mp4.mp4'), true);
    assert.equal(governor.isTempSweepCandidate('maya-cookies-9.txt'), true);
    assert.equal(governor.isTempSweepCandidate('video.mp4.part'), true);
    assert.equal(governor.isTempSweepCandidate('notes.txt'), false);
    assert.equal(governor.isTempSweepCandidate('video.mp4'), false);
    assert.equal(governor.isTempSweepCandidate(''), false);
});

// ---------------------------------------------------------------------------
// §1.1 — fake-binary end-to-end: after_move wins over a bigger .part.
// ---------------------------------------------------------------------------
const FAKE_YTDLP_SRC = `#!/usr/bin/env node
'use strict';
// Fake yt-dlp for V80 U1: answers --version, then "downloads" the -o
// template as a small final file, prints a progress line + the
// after_move path — while ALSO leaving a BIGGER decoy .part and a
// bigger same-prefix junk .mp4 behind (the 21:30 shape).
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2026.11.23'); process.exit(0); }
const oIdx = args.indexOf('-o');
if (oIdx < 0) { console.error('no -o'); process.exit(1); }
const template = args[oIdx + 1];
const out = template.replace('%(ext)s', 'mp4');
const prefix = out.slice(0, out.length - 'mp4'.length);
fs.writeFileSync(out, Buffer.alloc(2048, 0x41));
fs.writeFileSync(prefix + 'mp4.part', Buffer.alloc(8192, 0x50));
fs.writeFileSync(prefix + 'junk.mp4', Buffer.alloc(4096, 0x4a));
process.stdout.write(' 50.0%|1024|2048|512.0\\n');
process.stdout.write(out + '\\n');
`;

function writeFakeYtdlp(dir) {
    const bin = path.join(dir, 'fake-ytdlp');
    fs.writeFileSync(bin, FAKE_YTDLP_SRC, { mode: 0o755 });
    try { fs.chmodSync(bin, 0o755); } catch {}
    return bin;
}

test('V80/u1-14: downloadYouTubeAudio (fake binary) serves after_move, not the bigger .part', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-fake-'));
    const prevTmpdir = process.env.TMPDIR;
    const prevYtdlpPath = process.env.YTDLP_PATH;
    process.env.TMPDIR = dir;
    process.env.YTDLP_PATH = writeFakeYtdlp(dir);
    try {
        let ticks = 0;
        const res = await ytdlp.downloadYouTubeAudio(VIDEO_URL, {
            timeoutMs: 20000,
            onProgress: () => { ticks += 1; },
        });
        assert.equal(res.provider, 'YtDlp');
        assert.ok(res.filePath.endsWith('mp4'), 'served file is the final mp4 (bare form, no dot)');
        assert.equal(res.sizeBytes, 2048, 'after_move file (2KB), not the 8KB .part or 4KB junk');
        assert.ok(fs.existsSync(res.filePath), 'served file exists on disk');
        assert.ok(!/\.part/i.test(res.filePath), 'never a .part path');
        assert.ok(ticks >= 1, 'progress ticks still flow with --print present');
        await res.cleanupFile();
    } finally {
        restoreTmpdir(prevTmpdir);
        if (prevYtdlpPath === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prevYtdlpPath;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V80/u1-15: downloadYouTubeVideo (fake binary) serves after_move, not the bigger .part', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u1-fakev-'));
    const prevTmpdir = process.env.TMPDIR;
    const prevYtdlpPath = process.env.YTDLP_PATH;
    process.env.TMPDIR = dir;
    process.env.YTDLP_PATH = writeFakeYtdlp(dir);
    try {
        const res = await ytdlp.downloadYouTubeVideo(VIDEO_URL, {
            timeoutMs: 20000,
            outDir: dir,
            quality: '720p',
        });
        assert.equal(res.provider, 'YtDlp');
        assert.ok(res.filePath.endsWith('mp4'), 'served file is the final mp4 (bare form, no dot)');
        assert.equal(res.sizeBytes, 2048, 'after_move file (2KB), not the 8KB .part or 4KB junk');
        assert.ok(fs.existsSync(res.filePath), 'served file exists on disk');
        assert.ok(!/\.part/i.test(res.filePath), 'never a .part path');
        await res.cleanupFile();
    } finally {
        restoreTmpdir(prevTmpdir);
        if (prevYtdlpPath === undefined) delete process.env.YTDLP_PATH;
        else process.env.YTDLP_PATH = prevYtdlpPath;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
