'use strict';
/**
 * v7.5 U3 — §2 ffprobe hard-assertion + cache isolation tests.
 *
 *  - ffmpeg.probeVideo: real ffprobe WxH on generated fixtures; {0,0}
 *    (never throws) on a non-video file / missing path.
 *  - probedQualityOf: honest buckets from the §1.4 selector floors.
 *  - videoEngine.fetchVideo gate: a 360p file is REJECTED for a 720p
 *    request (next provider runs; the [MEDIA] line proves the gate ran
 *    with the real ffprobe value); when only 360p exists it is served
 *    honestly (quality '360p', honestFallback, `আসল কোয়ালিটি` caption);
 *    an unprovable file is rejected with NO fallback (fail-closed).
 *  - FormatAPI hard rule: backupAI.pickMediaFormat serves nothing for
 *    a ≥720p request from a 360p-only pool; mediaProviders keeps the
 *    returned quality and skips FormatAPI for HD.
 *  - Cache contract: `${videoId}:${height}p:video` keys, probed meta
 *    round-trip, boot purge of un-scoped entries.
 *  - qualityLine + command run summary carry the probed truth.
 *
 * Live-network free: providers stubbed; the chain download runs
 * against a loopback HTTP server serving local fixtures (NO_PROXY
 * covers 127.0.0.1). Fixtures are generated with the real ffmpeg.
 */
process.env.CI = 'true';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

// Test-isolated media dir (never touch the real data/).
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v75u3-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const ffmpeg = require('../lib/media/ffmpeg');
const videoEngine = require('../lib/media/videoEngine');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const governor = require('../lib/media/resourceGovernor');
const mediaProviders = require('../lib/mediaProviders');
const backupAI = require('../lib/backupAI');
const mediaLog = require('../lib/media/mediaLog');
const videoCommand = require('../commands/video');

const STRUCTURED = /^\[MEDIA\] cmd=(\.video|\.play) provider=(\S+) req=(\S+) ffprobe=(\S+) size=(\S+) edits=(\S+) ms=(\d+)$/;

let HAS_FFMPEG = false;
let FIX_360 = '';
let FIX_720 = '';
let FIX_1080 = '';
let SERVER = null;
let SERVER_PORT = 0;

function runFfmpeg(args) {
    const r = spawnSync('ffmpeg', ['-y', ...args], { stdio: 'ignore' });
    return r.status === 0;
}
function makeClip(file, size) {
    return runFfmpeg([
        '-f', 'lavfi', '-i', `testsrc=duration=1:size=${size}:rate=10`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ]);
}

test.before(async () => {
    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
    if (!HAS_FFMPEG) return;
    FIX_360 = path.join(TMP_ROOT, 'clip360.mp4');
    FIX_720 = path.join(TMP_ROOT, 'clip720.mp4');
    FIX_1080 = path.join(TMP_ROOT, 'clip1080.mp4');
    // A present ffmpeg that cannot encode (no libx264/lavfi) must degrade
    // to skips, not to missing fixtures — every fixture test below is
    // guarded on HAS_FFMPEG, and §5 uses synthetic files instead.
    const made = makeClip(FIX_360, '640x360') && makeClip(FIX_720, '1280x720') && makeClip(FIX_1080, '1920x1080');
    if (!made || !fs.existsSync(FIX_360) || !fs.existsSync(FIX_720) || !fs.existsSync(FIX_1080)) {
        HAS_FFMPEG = false;
        return;
    }
    // Loopback file server for the provider-chain download path.
    SERVER = http.createServer((req, res) => {
        const name = decodeURIComponent(String(req.url || '').replace(/^\//, ''));
        const file = path.join(TMP_ROOT, name);
        if (!file.startsWith(TMP_ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
        const size = fs.statSync(file).size;
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(size) });
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((resolve) => SERVER.listen(0, '127.0.0.1', resolve));
    SERVER_PORT = SERVER.address().port;
});
test.after(async () => {
    try { if (SERVER) await new Promise((r) => SERVER.close(r)); } catch {}
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
    videoCommand._clearTestDeps();
});

function captureLogs() {
    const lines = [];
    const orig = console.log;
    console.log = (...args) => {
        try { lines.push(args.map((a) => String(a)).join(' ')); } catch {}
        return orig.apply(console, args);
    };
    return { lines, restore: () => { console.log = orig; } };
}
function structuredLines(lines) {
    return lines.filter((l) => STRUCTURED.test(l));
}
function freshCopy(fixture) {
    const p = path.join(TMP_ROOT, `stub-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
    fs.copyFileSync(fixture, p);
    return p;
}
function mockSock() {
    const calls = { sendMessage: [], relayMessage: [] };
    let n = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            calls.sendMessage.push({ chatId, content, opts });
            return { key: { id, remoteJid: chatId } };
        },
        relayMessage: async (chatId, message, opts) => {
            calls.relayMessage.push({ chatId, message, opts });
            return { key: { id: `relay-${++n}` } };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
    };
    return { sock, calls };
}
function mockMessage(text, chatId = 'v75u3@s.whatsapp.net') {
    return { key: { remoteJid: chatId, id: 'msg-1', fromMe: false }, message: { conversation: text } };
}
const PREVIEW = {
    url: 'https://www.youtube.com/watch?v=Banjaara11X',
    id: 'Banjaara11X',
    title: 'Banjaara — Full Video',
    timestamp: '4:32',
    views: '45.2M',
    ago: '2 years ago',
    author: 'T-Series',
    thumbnail: 'https://i.ytimg.com/vi/Banjaara11X/hqdefault.jpg',
};
const FORMATS = {
    title: 'Banjaara — Full Video',
    uploadDate: '01 Dec 2026',
    durationSec: 272,
    formats: [
        { formatId: '18', quality: '360p', height: 360, ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', hasAudio: true, filesize: 8000000, sizeText: '7.6 MB' },
    ],
};

// ---------------------------------------------------------------------------
// §1 — probeVideo: real ffprobe truth, never throws
// ---------------------------------------------------------------------------
test('U3/1.1: probeVideo returns the REAL 1280x720 of a 720p file', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const r = await ffmpeg.probeVideo(FIX_720);
    assert.equal(r.width, 1280);
    assert.equal(r.height, 720);
});

test('U3/1.2: probeVideo returns the REAL 640x360 of a 360p file', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const r = await ffmpeg.probeVideo(FIX_360);
    assert.equal(r.width, 640);
    assert.equal(r.height, 360);
});

test('U3/1.3: probeVideo never throws — non-video file and missing path give {0,0}', async () => {
    const garbage = path.join(TMP_ROOT, 'garbage.mp4');
    fs.writeFileSync(garbage, Buffer.alloc(50000, 0x42));
    assert.deepEqual(await ffmpeg.probeVideo(garbage), { width: 0, height: 0 });
    assert.deepEqual(await ffmpeg.probeVideo(path.join(TMP_ROOT, 'no-such-file.mp4')), { width: 0, height: 0 });
    assert.deepEqual(await ffmpeg.probeVideo(''), { width: 0, height: 0 });
});

// ---------------------------------------------------------------------------
// §2 — probedQualityOf buckets (§1.4 selector floors, never rounded up)
// ---------------------------------------------------------------------------
test('U3/2.1: probedQualityOf floors honestly; gate floor is 650', () => {
    assert.equal(videoEngine.HD_GATE_MIN_HEIGHT, 650);
    const q = videoEngine.probedQualityOf;
    assert.equal(q(1440), '1440p');
    assert.equal(q(1200), '1440p');
    assert.equal(q(1080), '1080p');
    assert.equal(q(900), '1080p');
    assert.equal(q(720), '720p');
    assert.equal(q(700), '720p');
    assert.equal(q(650), '720p');
    assert.equal(q(649), '480p');
    assert.equal(q(480), '480p');
    assert.equal(q(400), '480p');
    assert.equal(q(360), '360p');
    assert.equal(q(240), '240p', 'below 360 the raw height is kept, never rounded up');
    assert.equal(q(0), null);
    assert.equal(q(null), null);
});

// ---------------------------------------------------------------------------
// §3 — the ffprobe gate inside fetchVideo
// ---------------------------------------------------------------------------
test('U3/3.1: gate REJECTS a 360p file for a 720p request — chain serves real 720p, both attempts log real ffprobe', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const cap = captureLogs();
    let r = null;
    try {
        r = await videoEngine.fetchVideo({
            url: 'https://www.youtube.com/watch?v=U3Gate720OK',
            quality: '720p',
            title: 'Banjaara',
            deps: {
                ytdlpVideo: async () => {
                    const f = freshCopy(FIX_360);
                    return { kind: 'file', filePath: f, sizeBytes: fs.statSync(f).size, title: 'Banjaara' };
                },
                mediaProviders: {
                    resolveYouTubeVideo: async () => ({
                        url: `http://127.0.0.1:${SERVER_PORT}/clip720.mp4`,
                        download: `http://127.0.0.1:${SERVER_PORT}/clip720.mp4`,
                        provider: 'Knight', title: 'Banjaara',
                    }),
                },
            },
        });
    } finally { cap.restore(); }
    assert.equal(r.provider, 'Knight', 'the rejected yt-dlp file never becomes the answer');
    assert.equal(r.quality, '720p', 'returned quality is the PROBED height');
    assert.equal(r.probedHeight, 720);
    assert.equal(r.probedWidth, 1280);
    assert.equal(r.honestFallback, false);
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /provider=YtDlp req=720p ffprobe=640x360 size=\d+\.\dMB/.test(l)),
        `rejected yt-dlp attempt logged with its real ffprobe (got: ${lines.join(' | ')})`);
    assert.ok(lines.some((l) => /provider=Knight req=720p ffprobe=1280x720 size=\d+\.\dMB/.test(l)),
        `accepted chain attempt logged with its real ffprobe (got: ${lines.join(' | ')})`);
    await r.cleanupFile();
});

test('U3/3.2: only 360p exists — served HONESTLY (quality 360p, honestFallback, আসল কোয়ালিটি caption)', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const cap = captureLogs();
    let r = null;
    try {
        r = await videoEngine.fetchVideo({
            url: 'https://www.youtube.com/watch?v=U3Gate360FB',
            quality: '720p',
            title: 'Banjaara',
            deps: {
                ytdlpVideo: async () => {
                    const f = freshCopy(FIX_360);
                    return { kind: 'file', filePath: f, sizeBytes: fs.statSync(f).size, title: 'Banjaara' };
                },
                mediaProviders: {
                    resolveYouTubeVideo: async () => { throw new Error('chain down'); },
                },
            },
        });
    } finally { cap.restore(); }
    assert.equal(r.quality, '360p', 'caption quality is the probed 360p, never the requested 720p');
    assert.equal(r.probedHeight, 360);
    assert.equal(r.honestFallback, true);
    assert.ok(fs.existsSync(r.filePath), 'the fallback file is really there to send');
    const line = mediaCardBuilder.qualityLine(r.quality, r.sizeBytes, { honestFallback: r.honestFallback });
    assert.ok(line.includes('360P • আসল কোয়ালিটি'), `fallback caption names the real quality (got: ${line})`);
    assert.doesNotMatch(line, /720P|1080P/, 'fallback caption never lies HD');
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /provider=YtDlp req=720p ffprobe=640x360/.test(l)), 'rejected attempt still logged with real ffprobe');
    await r.cleanupFile();
});

test('U3/3.3: 1080p request with a real 720p file — accepted, quality is probed 720p (never 1080p)', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const r = await videoEngine.fetchVideo({
        url: 'https://www.youtube.com/watch?v=U3Gate1080p',
        quality: '1080p',
        title: 'Banjaara',
        deps: {
            ytdlpVideo: async () => {
                const f = freshCopy(FIX_720);
                return { kind: 'file', filePath: f, sizeBytes: fs.statSync(f).size, title: 'Banjaara' };
            },
        },
    });
    assert.equal(r.quality, '720p', '720p file served for a 1080p request is labelled 720p');
    assert.equal(r.probedHeight, 720);
    assert.equal(r.honestFallback, false, '720p is honest, not a 360p fallback');
    await r.cleanupFile();
});

test('U3/3.4: unprovable file (probe 0) for an HD request — rejected with NO fallback, fetchVideo throws', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const garbage = path.join(TMP_ROOT, 'garbage-hd.mp4');
    fs.writeFileSync(garbage, Buffer.alloc(50000, 0x42));
    let err = null;
    try {
        await videoEngine.fetchVideo({
            url: 'https://www.youtube.com/watch?v=U3GateUnprov',
            quality: '720p',
            title: 'Banjaara',
            deps: {
                ytdlpVideo: async () => ({ kind: 'file', filePath: garbage, sizeBytes: fs.statSync(garbage).size, title: 'Banjaara' }),
                mediaProviders: {
                    resolveYouTubeVideo: async () => { throw new Error('chain down'); },
                },
            },
        });
    } catch (e) { err = e; }
    assert.ok(err, 'an HD request with no provable file must fail, not serve garbage');
    assert.equal(err.code, 'NO_PROVIDER');
    assert.equal(fs.existsSync(garbage), false, 'the unprovable file is deleted, never kept as fallback');
});

// ---------------------------------------------------------------------------
// §4 — FormatAPI hard rule (backupAI + mediaProviders)
// ---------------------------------------------------------------------------
test('U3/4.1: pickMediaFormat serves NOTHING for a 720p request from a 360p-only pool; 360p still works', () => {
    const payload360 = {
        formats: [
            { label: '360p MP4', kind: 'video+audio', download: 'https://xrahat-devv.vercel.app/dugjboukha', ext: 'm4a', mimeType: '' },
            { label: 'M4A Audio · 49 kbps', kind: 'audio', download: 'https://xrahat-devv.vercel.app/gcfebrdbsk', ext: 'm4a', mimeType: '' },
        ],
    };
    assert.deepEqual(backupAI.pickMediaFormat(payload360, false, '720'), { url: '', quality: null },
        'FormatAPI must not downgrade 720p → 360p');
    assert.deepEqual(backupAI.pickMediaFormat(payload360, false, '1080'), { url: '', quality: null });
    const hit360 = backupAI.pickMediaFormat(payload360, false, '360');
    assert.equal(hit360.url, 'https://xrahat-devv.vercel.app/dugjboukha');
    assert.equal(hit360.quality, '360p');
    // A real 720p entry in the pool IS served.
    const payload720 = { formats: [
        { label: '360p MP4', kind: 'video+audio', download: 'https://example.invalid/v360.mp4', ext: 'mp4', mimeType: 'video/mp4' },
        { label: '720p MP4', kind: 'video+audio', download: 'https://example.invalid/v720.mp4', ext: 'mp4', mimeType: 'video/mp4' },
    ] };
    const hit720 = backupAI.pickMediaFormat(payload720, false, '720');
    assert.equal(hit720.url, 'https://example.invalid/v720.mp4');
    assert.equal(hit720.quality, '720p');
});

test('U3/4.2: formatApiCanServe — FormatAPI caps at 360p video; audio is unaffected', () => {
    assert.equal(mediaProviders.FORMATAPI_MAX_HEIGHT_P, 360);
    assert.equal(mediaProviders.formatApiCanServe({ mode: 'video', quality: '720p' }), false);
    assert.equal(mediaProviders.formatApiCanServe({ mode: 'video', quality: '1080p' }), false);
    assert.equal(mediaProviders.formatApiCanServe({ mode: 'video', quality: '480p' }), true);
    assert.equal(mediaProviders.formatApiCanServe({ mode: 'video', quality: '360p' }), true);
    assert.equal(mediaProviders.formatApiCanServe({ mode: 'audio', quality: '720p' }), true);
});

test('U3/4.3: mediaProviders chain — 360p-only FormatAPI is skipped for 720p (no URL served); 360p keeps quality', async () => {
    const formats360 = {
        formats: [
            { label: '360p MP4', kind: 'video+audio', download: 'https://example.invalid/v360.mp4', ext: 'mp4', mimeType: 'video/mp4' },
        ],
    };
    const fakeFetch = async () => ({
        ok: true, status: 200,
        headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? 'video/mp4' : (String(n).toLowerCase() === 'content-length' ? '8000000' : null)) },
        body: null,
    });
    const deps = {
        backupAI: { getYoutubeFormatsMahiru: async () => formats360 },
        api: {
            knightVideoDownload: async () => { throw new Error('knight down'); },
            hectorVideoDownload: async () => { throw new Error('hector down'); },
        },
        fetchImpl: fakeFetch,
    };
    // 720p: FormatAPI must not serve the 360p file — the whole chain fails.
    let err = null;
    try {
        await mediaProviders.resolveYouTubeVideo('https://www.youtube.com/watch?v=U3Fmt720xxx', '720p', deps);
    } catch (e) { err = e; }
    assert.ok(err, '720p request must not be satisfied by a 360p FormatAPI file');
    assert.equal(err.name, 'MediaDownloadError');
    // 360p: the same branch serves AND keeps the quality (the old code discarded it).
    const ok = await mediaProviders.resolveYouTubeVideo('https://www.youtube.com/watch?v=U3Fmt360xxx', '360p', deps);
    assert.equal(ok.provider, 'FormatAPI');
    assert.equal(ok.quality, '360p', 'returned quality is kept, never discarded');
    assert.equal(ok.url, 'https://example.invalid/v360.mp4');
});

// ---------------------------------------------------------------------------
// §5 — cache-key contract + boot purge
// ---------------------------------------------------------------------------
test('U3/5.1: buildVideoCacheKey follows the contract ${videoId}:${height}p:${mode}', () => {
    const k360 = videoEngine.buildVideoCacheKey('https://www.youtube.com/watch?v=0NFxcNheoLc', '360p');
    const k1080 = videoEngine.buildVideoCacheKey('https://www.youtube.com/watch?v=0NFxcNheoLc', '1080p');
    assert.equal(k360, '0NFxcNheoLc:360p:video');
    assert.equal(k1080, '0NFxcNheoLc:1080p:video');
    assert.notEqual(k360, k1080, 'same video at two qualities = two keys');
    assert.equal(videoEngine.buildVideoCacheKey('https://www.youtube.com/watch?v=0NFxcNheoLc', '360p'), k360, 'deterministic');
    const nonYt = videoEngine.buildVideoCacheKey('https://cdn.example.invalid/v.mp4', '720p');
    assert.match(nonYt, /^url-[0-9a-f]{12}:720p:video$/, 'non-YouTube URL gets a stable hash id');
});

test('U3/5.2: cache round-trip carries the probed truth + scope', () => {
    // The cache never probes content (cachePut only stats + copies), so
    // this test uses a synthetic file and runs on every machine — it must
    // not depend on the ffmpeg fixtures (CI has no ffmpeg).
    const src = path.join(TMP_ROOT, 'cache-src.mp4');
    fs.writeFileSync(src, Buffer.alloc(50000, 0x42));
    const key = governor.cacheKeyFor('0NFxcNheoLc:720p:video');
    const put = governor.cachePut(key, src, { mime: 'video/mp4', scope: '0NFxcNheoLc:720p:video', probedHeight: 720, probedWidth: 1280 });
    assert.ok(put, 'cachePut stores');
    const hit = governor.cacheGet(key);
    assert.ok(hit, 'cacheGet hits');
    assert.equal(hit.probedHeight, 720);
    assert.equal(hit.probedWidth, 1280);
    assert.equal(hit.scope, '0NFxcNheoLc:720p:video');
});

test('U3/5.3: purgeUnscopedCache deletes pre-U3 entries + orphans, keeps scoped ones (incl. audio)', () => {
    const dir = governor.cacheDir();
    // Synthetic file — same reason as U3/5.2: the purge logic never probes.
    const src = path.join(TMP_ROOT, 'purge-src.mp4');
    fs.writeFileSync(src, Buffer.alloc(50000, 0x42));
    // New scoped video entry + scoped audio entry.
    const kNew = governor.cacheKeyFor('0NFxcNheoLc:720p:video');
    governor.cachePut(kNew, src, { mime: 'video/mp4', scope: '0NFxcNheoLc:720p:video', probedHeight: 720, probedWidth: 1280 });
    const kAudio = governor.cacheKeyFor('audio:https://example.invalid/track');
    governor.cachePut(kAudio, src, { mime: 'audio/mpeg', scope: 'audio' });
    // Old pre-U3 entry: same shape, but no scope field.
    const kOld = governor.cacheKeyFor('video:https://example.invalid/old|360p');
    governor.cachePut(kOld, src, { mime: 'video/mp4' });
    const indexPath = path.join(dir, 'cache-index.json');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const oldEntry = index.entries.find((e) => e.key === kOld);
    assert.ok(oldEntry && !oldEntry.scope, 'old entry really has no scope');
    // Orphan .bin with no index row.
    const orphan = path.join(dir, 'deadbeef.bin');
    fs.writeFileSync(orphan, Buffer.alloc(100));
    const out = governor.purgeUnscopedCache();
    assert.equal(out.purgedEntries, 1, 'exactly the un-scoped entry is purged');
    assert.equal(out.purgedFiles, 2, 'old file + orphan file are deleted');
    assert.ok(!fs.existsSync(path.join(dir, `${kOld}.bin`)), 'old file gone');
    assert.ok(!fs.existsSync(orphan), 'orphan file gone');
    assert.ok(governor.cacheGet(kNew), 'scoped video entry kept');
    assert.ok(governor.cacheGet(kAudio), 'scoped audio entry kept');
    assert.equal(governor.cacheGet(kOld), null, 'purged entry no longer resolves');
    const out2 = governor.purgeUnscopedCache();
    assert.equal(out2.purgedEntries, 0, 'second purge is a no-op');
});

// ---------------------------------------------------------------------------
// §6 — caption + command run summary carry the probed truth
// ---------------------------------------------------------------------------
test('U3/6.1: qualityLine — honest fallback names the real quality; default path unchanged', () => {
    assert.equal(
        mediaCardBuilder.qualityLine('360p', 20866662, { honestFallback: true }),
        '🎚️ 360P • আসল কোয়ালিটি • ▣ 20.9 MB'
    );
    assert.equal(mediaCardBuilder.qualityLine('720p', 20866662), '🎚️ 720P HD • ▣ 20.9 MB', 'V5/6.1 pin (v8.0 U16 A5 G0: decimal)');
    assert.equal(
        mediaCardBuilder.qualityLine('720p', 20866662, { honestFallback: true }),
        '🎚️ 720P HD • ▣ 20.9 MB', 'the flag only matters for the 360p case'
    );
    assert.equal(mediaCardBuilder.qualityLine('1080p', 53200000), '🎚️ 1080P HD • ▣ 53.2 MB');
});

test('U3/6.2: command run summary logs the REAL ffprobe; fallback caption says আসল কোয়ালিটি', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const { sock, calls } = mockSock();
    const stubSize = fs.statSync(FIX_720).size;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW }),
        fetchFormats: async () => ({ ...FORMATS }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'video', filePath: FIX_720, sizeBytes: stubSize,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '720p', probedWidth: 1280, probedHeight: 720, honestFallback: false,
                remuxed: false, cacheHit: false, cleanupFile: async () => {},
            }),
        },
    });
    const cap = captureLogs();
    try {
        await videoCommand(sock, 'v75u3-hd@s.whatsapp.net', mockMessage('.video 720p Banjaara', 'v75u3-hd@s.whatsapp.net'));
    } finally { cap.restore(); videoCommand._clearTestDeps(); }
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /cmd=\.video provider=YtDlp req=720p ffprobe=1280x720 size=\d+\.\dMB edits=- ms=\d+$/.test(l)),
        `run summary carries real ffprobe (got: ${lines.join(' | ')})`);
    const texts = [];
    for (const c of calls.sendMessage) {
        if (typeof c.content?.text === 'string') texts.push(c.content.text);
        if (typeof c.content?.caption === 'string') texts.push(c.content.caption);
    }
    for (const r of calls.relayMessage) {
        const body = r.message?.viewOnceMessage?.message?.interactiveMessage?.body?.text
            || r.message?.interactiveMessage?.body?.text;
        if (typeof body === 'string') texts.push(body);
    }
    assert.ok(texts.some((x) => x.includes('720P HD')), 'HD caption shows the probed 720p');
    assert.ok(!texts.some((x) => x.includes('আসল কোয়ালিটি')), 'no fallback suffix when the file really is HD');

    // Fallback stub: 360p file for a 720p request → caption says so.
    const { sock: sock2, calls: calls2 } = mockSock();
    const stub360 = fs.statSync(FIX_360).size;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW }),
        fetchFormats: async () => ({ ...FORMATS }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'video', filePath: FIX_360, sizeBytes: stub360,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '360p', probedWidth: 640, probedHeight: 360, honestFallback: true,
                remuxed: false, cacheHit: false, cleanupFile: async () => {},
            }),
        },
    });
    const cap2 = captureLogs();
    try {
        await videoCommand(sock2, 'v75u3-fb@s.whatsapp.net', mockMessage('.video 720p Banjaara', 'v75u3-fb@s.whatsapp.net'));
    } finally { cap2.restore(); videoCommand._clearTestDeps(); }
    const lines2 = structuredLines(cap2.lines);
    assert.ok(lines2.some((l) => /cmd=\.video provider=YtDlp req=720p ffprobe=640x360/.test(l)),
        'fallback run summary logs the real 640x360');
    const texts2 = [];
    for (const c of calls2.sendMessage) {
        if (typeof c.content?.text === 'string') texts2.push(c.content.text);
        if (typeof c.content?.caption === 'string') texts2.push(c.content.caption);
    }
    for (const r of calls2.relayMessage) {
        const body = r.message?.viewOnceMessage?.message?.interactiveMessage?.body?.text
            || r.message?.interactiveMessage?.body?.text;
        if (typeof body === 'string') texts2.push(body);
    }
    assert.ok(texts2.some((x) => x.includes('360P • আসল কোয়ালিটি')), 'fallback caption names the real quality');
    assert.ok(!texts2.some((x) => x.includes('720P HD')), 'fallback caption never claims HD');
});
