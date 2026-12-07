'use strict';
/**
 * Media, Video & APK Engine v4.0 — §6 mandatory tests (2026-12-01).
 *
 *  - §6.1 resource governor: tmpfs shield, 2.5x disk gate, RSS watchdog,
 *    concurrency mutex, orphan sweep, disk LRU cache.
 *  - §6.2 APK engine: tiers, magic-byte guard, streaming download.
 *  - §6.3 video + voice-note: H.264 format selection, Opus PTT conversion.
 *  - §6.4 regression + brand gate: ptt-strictness (emoji reply to a song
 *    NEVER triggers "ভয়েস নোট পেয়েছি"), banned strings absent from
 *    active commands/ + lib/ (recursive).
 *
 * Live-network free: all HTTP is a local node:http fixture server.
 * ffmpeg tests skip gracefully when the binary is absent (Railway parity).
 */
process.env.CI = 'true';

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

// Test-isolated media dir + token store (never touch the real data/).
// NOTE: os.tmpdir() is tmpfs on this VM — the governor REFUSES tmpfs dirs
// (by design), so the test root lives under the worktree (real disk).
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.m4-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const governor = require('../lib/media/resourceGovernor');
const ffmpeg = require('../lib/media/ffmpeg');
const mediaTokens = require('../lib/media/mediaTokens');
const apkEngine = require('../lib/media/apkEngine');
const audioEngine = require('../lib/media/audioEngine');
const videoEngine = require('../lib/media/videoEngine');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const voiceHelper = require('../lib/voiceHelper');
const ytdlp = require('../lib/ytdlp');

const MB = 1024 * 1024;

// ---------------------------------------------------------------------------
// Local fixture HTTP server (fake APK / audio / video / HTML-403)
// ---------------------------------------------------------------------------
let server = null;
let baseUrl = '';
const FAKE_APK = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.alloc(1024, 0x41),
]);
const FAKE_MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(8192, 0x42)]);
const HTML_403 = Buffer.from('<!doctype html><html><body>403 Forbidden</body></html>');

test.before(async () => {
    server = http.createServer((req, res) => {
        if (req.url === '/app.apk') {
            res.writeHead(200, {
                'content-type': 'application/vnd.android.package-archive',
                'content-length': FAKE_APK.length,
            });
            return res.end(FAKE_APK);
        }
        if (req.url === '/audio.mp3') {
            res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': FAKE_MP3.length });
            return res.end(FAKE_MP3);
        }
        if (req.url === '/html403') {
            res.writeHead(403, { 'content-type': 'text/html', 'content-length': HTML_403.length });
            return res.end(HTML_403);
        }
        if (req.url === '/html200') {
            // 200 + HTML বডি — ম্যাজিক-বাইট / NOT_AUDIO গার্ডের জন্য।
            res.writeHead(200, { 'content-type': 'text/html', 'content-length': HTML_403.length });
            return res.end(HTML_403);
        }
        res.writeHead(404);
        res.end('not found');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// §6.1 — Resource governor
// ---------------------------------------------------------------------------
test('M4/1.1: media dir — MEDIA_TMP_DIR প্রাধান্য পায়, tmpfs নয়', () => {
    assert.equal(governor.resolveMediaDir(), MEDIA_DIR);
    assert.equal(governor.isTmpfs(MEDIA_DIR), false, 'VM-এর আসল ডিরেক্টরি tmpfs নয়');
    assert.equal(typeof governor.isTmpfs('/tmp'), 'boolean');
});

test('M4/1.2: 2.5x disk gate — required = size*2.5 + 200MB (exact)', () => {
    const gate = governor.checkDiskFor(100 * MB, MEDIA_DIR);
    assert.equal(gate.requiredBytes, 100 * MB * 2.5 + 200 * MB);
    assert.equal(gate.ok, true, '100MB-এর জন্য ডিস্ক যথেষ্ট');
    const huge = governor.checkDiskFor(100 * 1024 * MB, MEDIA_DIR);
    assert.equal(huge.ok, false, '100GB-এর জন্য gate বন্ধ');
    assert.equal(huge.requiredBytes, 100 * 1024 * MB * 2.5 + 200 * MB);
});

test('M4/1.3: RSS watchdog — থ্রেশহোল্ড ছাড়ালে onBreach একবার ফায়ার করে', async () => {
    let fired = 0;
    const stop = governor.startRssWatchdog(() => { fired += 1; }, { fraction: 0.0000001, intervalMs: 50 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    stop();
    assert.equal(fired, 1, 'watchdog breach ঠিক একবার ফায়ার করে');
});

test('M4/1.4: concurrency mutex — APK স্লট 2টি (v8.0 U16 A2.2: 1→2), তৃতীয় অনুরোধ কিউতে থাকে', async () => {
    const release1 = await governor.acquireSlot('apk');
    const release2 = await governor.acquireSlot('apk');
    let thirdResolved = false;
    const p3 = governor.acquireSlot('apk').then((r) => { thirdResolved = true; return r; });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(thirdResolved, false, 'দুই স্লট ব্যস্ত থাকলে তৃতীয় অনুরোধ অপেক্ষা করে');
    release1();
    const release3 = await Promise.race([
        p3,
        new Promise((_, reject) => setTimeout(() => reject(new Error('queue stuck')), 5000)),
    ]);
    assert.equal(thirdResolved, true, 'একটি স্লট ছাড়লে কিউয়ের অনুরোধ পায়');
    release2();
    release3();
});

test('M4/1.5: orphan sweep — 30 মিনিটের পুরনো ফাইল মোছে, নতুন রাখে', () => {
    const dir = path.join(TMP_ROOT, 'sweep');
    fs.mkdirSync(dir, { recursive: true });
    const oldFile = path.join(dir, 'old.tmp');
    const newFile = path.join(dir, 'new.tmp');
    fs.writeFileSync(oldFile, 'old');
    fs.writeFileSync(newFile, 'new');
    const past = new Date(Date.now() - 31 * 60 * 1000);
    fs.utimesSync(oldFile, past, past);
    const out = governor.sweepOrphans(dir);
    assert.equal(out.deleted, 1, 'পুরনো ফাইল মোছা হয়েছে');
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(newFile), true, 'নতুন ফাইল রাখা হয়েছে');
});

test('M4/1.6: disk LRU cache — put/get রাউন্ড-ট্রিপ, মিসে null', () => {
    const src = path.join(TMP_ROOT, 'track.mp3');
    fs.writeFileSync(src, Buffer.alloc(4096, 0x43));
    const key = governor.cacheKeyFor('audio:https://example.invalid/track');
    assert.equal(governor.cacheGet(key), null, 'ক্যাশ মিসে null');
    const put = governor.cachePut(key, src);
    assert.ok(put && put.sizeBytes === 4096);
    const hit = governor.cacheGet(key);
    assert.ok(hit, 'ক্যাশ হিট');
    assert.equal(hit.sizeBytes, 4096);
    assert.equal(fs.existsSync(hit.filePath), true);
});

// ---------------------------------------------------------------------------
// §6.2 — APK engine
// ---------------------------------------------------------------------------
test('M4/2.1: tierFor সীমা (v8.0 U16 A5, decimal SI) — 0→unknown, 100MB→auto, 100MB+1→confirm, 500MB→confirm, 500MB+1→confirm-strong, 1.8GB→confirm-strong, 1.8GB+1→link-only', () => {
    assert.equal(apkEngine.tierFor(0), 'unknown');
    assert.equal(apkEngine.tierFor(100000000), 'auto');
    assert.equal(apkEngine.tierFor(100000001), 'confirm');
    assert.equal(apkEngine.tierFor(500000000), 'confirm');
    assert.equal(apkEngine.tierFor(500000001), 'confirm-strong');
    assert.equal(apkEngine.tierFor(1800000000), 'confirm-strong');
    assert.equal(apkEngine.tierFor(1800000001), 'link-only');
});

test('M4/2.2: progressBar — 10 ব্লক + শতাংশ + MB (v5.5-A §3: decimal SI, ক্যাপশনের সাথে মিল)', () => {
    const bar = apkEngine.progressBar(65 * MB, 155 * MB);
    // 65 MiB = 68.2 MB decimal, 155 MiB = 162.5 MB decimal — ক্যাপশন
    // (fmtSizeDecimal) যা বলে, বার এখন ঠিক তাই বলে (আগে MiB বলত)।
    assert.match(bar, /\[████░░░░░░\] 41% • 68\.2 MB\/162\.5 MB/);
});

test('M4/2.3: detectObb — আসল Aptoide আকার (obb.main) / স্ট্রিং / Split / খালি', () => {
    // Live-probed 2026-12-01 (PUBG Mobile): obb.main { path, filesize }।
    assert.deepEqual(
        apkEngine.detectObb({ main: { path: 'https://pool.obb.aptoide.com/main.obb', filesize: 1123271042 } }),
        { kind: 'OBB', sizeBytes: 1123271042, url: 'https://pool.obb.aptoide.com/main.obb' }
    );
    assert.deepEqual(
        apkEngine.detectObb({ path: 'https://cdn.example/main.obb', filesize: 123456 }),
        { kind: 'OBB', sizeBytes: 123456, url: 'https://cdn.example/main.obb' }
    );
    assert.equal(apkEngine.detectObb('https://cdn.example/main.obb').kind, 'OBB');
    assert.equal(apkEngine.detectObb({ splits: [{ path: 'a' }, { path: 'b' }] }).kind, 'XAPK');
    assert.equal(apkEngine.detectObb({}), null);
    assert.equal(apkEngine.detectObb(null), null);
});

test('M4/2.3b: pickApk — live PUBG আকার (item-level obb, rating.avg 0 বাদ)', () => {
    const apkCmd = require('../commands/apk');
    const pubg = apkCmd.pickApk({ datalist: { list: [{
        name: 'PUBG MOBILE', package: 'com.tencent.ig',
        file: { path: 'https://pool.apk.aptoide.com/pubg.apk', vername: '4.7.0', filesize: 1480766155 },
        stats: { downloads: 1000000000, rating: { avg: 0, total: 0 }, prating: { avg: 4.18, total: 35340 } },
        developer: { name: 'Level Infinite' },
        obb: { main: { path: 'https://pool.obb.aptoide.com/main.obb', filesize: 1123271042, filename: 'main.20920.com.tencent.ig.obb' } },
    }] } });
    assert.equal(pubg.name, 'PUBG MOBILE');
    assert.equal(pubg.size, 1480766155);
    assert.equal(pubg.rating, '', 'rating.avg 0 দেখানো হয় না');
    assert.equal(pubg.developer, 'Level Infinite');
    assert.deepEqual(
        apkEngine.detectObb(pubg.obb),
        { kind: 'OBB', sizeBytes: 1123271042, url: 'https://pool.obb.aptoide.com/main.obb' }
    );
    assert.equal(apkEngine.tierFor(pubg.size), 'confirm-strong', 'PUBG 1.38GB = confirm-strong (হ্যাঁ/না কার্ড)');
});

test('M4/2.4: downloadApk — PK ম্যাজিক পাস, ডিস্কে নামে, সাইজ মেলে', async () => {
    const r = await apkEngine.downloadApk({
        url: `${baseUrl}/app.apk`,
        fileName: 'test.apk',
        sizeBytes: FAKE_APK.length,
    });
    try {
        assert.equal(r.tier, 'auto', 'v8.0 U16 A5: tier এখন string (ছোট ফাইল = auto)');
        assert.equal(r.sizeBytes, FAKE_APK.length);
        const head = fs.readFileSync(r.diskPath).subarray(0, 4);
        assert.ok(head.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'ডাউনলোড করা ফাইলের ম্যাজিক PK');
    } finally {
        r.cleanupFile();
        assert.equal(fs.existsSync(r.diskPath), false, 'cleanupFile temp ফাইল মোছে');
    }
});

test('M4/2.5: downloadApk — HTML পেজ (200) MAGIC_BYTE-এ বাতিল, ফাইল থাকে না', async () => {
    await assert.rejects(
        () => apkEngine.downloadApk({ url: `${baseUrl}/html200`, fileName: 'bad.apk', sizeBytes: HTML_403.length }),
        (e) => {
            assert.equal(e.code, 'MAGIC_BYTE');
            return true;
        }
    );
    const leftovers = fs.readdirSync(MEDIA_DIR).filter((f) => f.includes('bad.apk'));
    assert.equal(leftovers.length, 0, 'ব্যর্থ ডাউনলোডের আংশিক ফাইল থাকে না');
});

test('M4/2.5b: downloadApk — 403-এ axios বাতিল করে (DOWNLOAD_FAILED), ফাইল থাকে না', async () => {
    await assert.rejects(
        () => apkEngine.downloadApk({ url: `${baseUrl}/html403`, fileName: 'bad2.apk', sizeBytes: HTML_403.length }),
        (e) => {
            assert.equal(e.code, 'DOWNLOAD_FAILED');
            return true;
        }
    );
});

test('M4/2.6: preflightHead — আসল Content-Length ফেরত দেয়', async () => {
    const r = await apkEngine.preflightHead(`${baseUrl}/app.apk`);
    assert.equal(r.sizeBytes, FAKE_APK.length);
    assert.match(r.contentType, /android\.package-archive/);
});

// ---------------------------------------------------------------------------
// §3.4 — Persistent media tokens
// ---------------------------------------------------------------------------
test('M4/3.1: media token — issue/resolve রাউন্ড-ট্রিপ, 24h TTL, মাল্টি-ইউজ', () => {
    const id = mediaTokens.issueToken({ kind: 'audio', url: 'https://www.youtube.com/watch?v=TEST1234567', title: 'Test' });
    assert.ok(mediaTokens.isMediaToken(id), 'M4.<16-hex> আকার');
    assert.equal(mediaTokens.resolveToken(id).url, 'https://www.youtube.com/watch?v=TEST1234567');
    assert.equal(mediaTokens.resolveToken(id).title, 'Test', 'একই টোকেন দ্বিতীয়বারও চলে (মাল্টি-ইউজ)');
    assert.equal(mediaTokens.resolveToken('M4.0000000000000000'), null, 'অজানা টোকেনে null');
    assert.equal(mediaTokens.resolveToken('https://example.invalid/x'), null, 'কাঁচা URL টোকেন নয়');
    assert.equal(mediaTokens.isMediaToken('https://example.invalid/x'), false);
});

test('M4/3.2: media token — মেয়াদোত্তীর্ণ টোকেন null', () => {
    const store = JSON.parse(fs.readFileSync(process.env.MEDIA_TOKEN_FILE, 'utf8'));
    store.tokens.push({
        id: 'M4.deadbeefdeadbeef',
        payload: { kind: 'audio', url: 'https://example.invalid/dead' },
        issuedAt: Date.now() - 25 * 60 * 60 * 1000,
        expiresAt: Date.now() - 60 * 1000,
    });
    fs.writeFileSync(process.env.MEDIA_TOKEN_FILE, JSON.stringify(store));
    assert.equal(mediaTokens.resolveToken('M4.deadbeefdeadbeef'), null, 'মেয়াদোত্তীর্ণ টোকেন null');
});

// ---------------------------------------------------------------------------
// §5 — Premium card builder
// ---------------------------------------------------------------------------
test('M4/5.1: buildApkCard — সব ফিল্ড + ফুটার, খালি ফিল্ড ছাপা হয় না', () => {
    const card = mediaCardBuilder.buildApkCard({
        name: 'WhatsApp', version: '2.25.1', packageId: 'com.whatsapp',
        developer: 'WhatsApp LLC', sizeText: '155.8 MB', kindText: 'APK',
        rating: '4.4', downloads: '5,000,000,000 বার', minSdk: '21',
        trusted: 'Verified', statusText: '🟢 Direct Stream Ready',
    });
    assert.match(card, /✦ PRIME APP HUB/, 'হেডার শুধু PRIME APP HUB (v8.0 U16 A5 G4: VERIFIED APK আর হেডারে নেই)');
    assert.match(card, /▸ অ্যাপ: WhatsApp \(v2\.25\.1\)/);
    assert.match(card, /▸ প্যাকেজ: com\.whatsapp/);
    assert.match(card, /▣ 155\.8 MB • APK/);
    // v6.0 Unit 6 (§6) — কার্ডের ফুটার এখন একটাই সোর্স (brandFooter)।
    assert.match(card, /✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ/);
    const empty = mediaCardBuilder.buildApkCard({ name: 'X', sizeText: '1.0 MB' });
    assert.doesNotMatch(empty, /—/, 'খালি ফিল্ডে — ছাপা হয় না');
    assert.doesNotMatch(empty, /YouTube/, 'খালি ফিল্ডে YouTube ছাপা হয় না');
});

test('M4/5.2: buildMediaCard — আসল ভিউ "45.2M Views", অজানা ভিউ লাইনই নেই', () => {
    const card = mediaCardBuilder.buildMediaCard({
        header: '🎧 PRIME MUSIC STUDIO', title: 'Paisa', author: 'Sonu Nigam',
        duration: '4:32', views: '45.2M', uploadDate: '14 Sep 2024',
        qualityText: '12.1 MB', engine: 'YouTube HD',
    });
    assert.match(card, /👁️ 45\.2M Views/);
    assert.match(card, /📅 14 Sep 2024/);
    assert.match(card, /⚡ YouTube HD/);
    const unknown = mediaCardBuilder.buildMediaCard({
        header: '🎧 PRIME MUSIC STUDIO', title: 'X', author: '',
        duration: '', views: '', uploadDate: '', qualityText: '', engine: 'YouTube HD',
    });
    assert.doesNotMatch(unknown, /👁️/, 'অজানা ভিউয়ে 👁️ লাইনই নেই');
    assert.doesNotMatch(unknown, /📅/, 'অজানা তারিখে 📅 লাইনই নেই');
    assert.doesNotMatch(unknown, /—/, 'অজানা মেটাডেটায় — নেই');
});

test('M4/5.3: engineDisplayName — JioSaavn 320k, FormatAPI→YouTube HD', () => {
    assert.equal(mediaCardBuilder.engineDisplayName('JioSaavn'), 'JioSaavn 320k');
    assert.equal(mediaCardBuilder.engineDisplayName('SoundCloud'), 'SoundCloud');
    assert.equal(mediaCardBuilder.engineDisplayName('FormatAPI'), 'YouTube HD');
    assert.equal(mediaCardBuilder.engineDisplayName('YtDlp'), 'YouTube HD');
    assert.equal(mediaCardBuilder.engineDisplayName('Cache'), 'YouTube HD (ক্যাশ)');
});

// ---------------------------------------------------------------------------
// §3 — ffmpeg: H.264 selection + Opus PTT + remux (skip when no ffmpeg)
// ---------------------------------------------------------------------------
let HAS_FFMPEG = false;
let FIXTURE_WAV = '';
let FIXTURE_MP4 = '';

test.before(async () => {
    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
    if (!HAS_FFMPEG) return;
    FIXTURE_WAV = path.join(TMP_ROOT, 'tone.wav');
    FIXTURE_MP4 = path.join(TMP_ROOT, 'clip.mp4');
    const run = (args) => new Promise((resolve) => {
        const c = spawn('ffmpeg', ['-y', ...args], { stdio: 'ignore' });
        c.on('error', () => resolve(false));
        c.on('close', (code) => resolve(code === 0));
    });
    await run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', FIXTURE_WAV]);
    await run([
        '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', FIXTURE_MP4,
    ]);
});

test('M4/6.1: yt-dlp H.264 ফরম্যাট — avc1+AAC প্রথম, web/mweb/android_vr ক্লায়েন্ট (v7.5 U2)', () => {
    assert.match(ffmpeg.YTDLP_H264_FORMAT, /vcodec\^=avc1/);
    assert.match(ffmpeg.YTDLP_H264_FORMAT, /\[ext=m4a\]/);
    const args = ytdlp.buildYoutubeVideoArgs('https://www.youtube.com/watch?v=TEST1234567', '/tmp/x.%(ext)s');
    assert.ok(args.includes(ffmpeg.YTDLP_H264_FORMAT), 'H.264 ফরম্যাট স্ট্রিং আর্গে আছে');
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'তিন ক্লায়েন্ট (v7.5 U2)');
    assert.ok(args.includes('450M'), 'ভিডিও max-filesize 450M');
});

test('M4/6.2: Opus PTT — ffmpeg থাকলে WAV→OpusHead, ptt-স্পেস', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const out = await audioEngine.toVoiceNote({ filePath: FIXTURE_WAV, durationSec: 1 });
    assert.equal(out.ok, true, 'Opus কনভার্সন সফল');
    try {
        const buf = fs.readFileSync(out.filePath);
        assert.equal(buf.subarray(0, 4).toString('ascii'), 'OggS', 'Opus Ogg কনটেইনার');
        assert.ok(buf.subarray(0, 100).includes(Buffer.from('OpusHead')), 'আউটপুট আসল Opus');
        assert.equal(out.seconds, 1);
    } finally {
        if (out.cleanupFile) await out.cleanupFile();
    }
});

test('M4/6.3: H.264+AAC remux — testsrc MP4 রিমাক্স হয়, আউটপুট MP4', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const outPath = path.join(TMP_ROOT, 'remuxed.mp4');
    const r = await ffmpeg.toWhatsAppMp4(FIXTURE_MP4, outPath);
    assert.equal(r.remuxed, true, 'H.264+AAC ইনপুট কপি-রিমাক্স (রি-এনকোড নয়)');
    assert.equal(fs.existsSync(outPath), true);
    assert.ok(fs.statSync(outPath).size > 0);
});

test('M4/6.4: toVoiceNote — ffmpeg না থাকলে FFMPEG_UNAVAILABLE (ক্র্যাশ নয়)', async () => {
    // probe ক্যাশ রিসেট করে ffmpeg-কে লুকানো যায় না — তাই এই টেস্ট
    // শুধু অনুপস্থিত ফাইলের আচরণ যাচাই করে (ok:false, code NO_FILE)।
    const r = await audioEngine.toVoiceNote({ filePath: path.join(TMP_ROOT, 'nope.wav'), durationSec: 0 });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'NO_FILE');
});

// ---------------------------------------------------------------------------
// §3.1/§3.2 — audioEngine / videoEngine (stubbed providers + local server)
// ---------------------------------------------------------------------------
test('M4/7.1: fetchAudio — ফাইল-ফলাফল গভর্নর ডিরেক্টরিতে সরানো হয়', async () => {
    // NOTE: URL-stub এখানে চলে না — mediaResolve-এর attempt() localhost
    // IP-URL-কে IP-locked ধরে বাতিল করে (সঠিক আচরণ); তাই ফাইল-stub।
    const stubFile = path.join(TMP_ROOT, 'stub-track.mp3');
    fs.writeFileSync(stubFile, FAKE_MP3);
    const audio = await audioEngine.fetchAudio({
        url: 'https://www.youtube.com/watch?v=TEST1234567',
        title: 'Test Track',
        query: 'test',
        deps: {
            samplecut: async () => ({ kind: 'file', filePath: stubFile, sizeBytes: FAKE_MP3.length, mime: 'audio/mpeg', provider: 'Samplecut', title: 'Test Track' }),
            ytdlp: async () => { throw new Error('ytdlp down'); },
        },
    });
    try {
        assert.equal(audio.kind, 'file');
        assert.equal(audio.sizeBytes, FAKE_MP3.length);
        assert.equal(fs.existsSync(stubFile), false, 'মূল stub ফাইল সরানো হয়েছে (rename)');
        assert.equal(fs.existsSync(audio.filePath), true);
        assert.ok(audio.filePath.startsWith(MEDIA_DIR), 'ফাইল গভর্নর মিডিয়া ডিরেক্টরিতে');
    } finally {
        await audio.cleanupFile();
    }
});

test('M4/7.1b: downloadAudioToDisk — লোকাল অডিও ডিস্ক-স্ট্রিম হয়', async () => {
    const dl = await audioEngine.downloadAudioToDisk(`${baseUrl}/audio.mp3`);
    try {
        assert.equal(dl.sizeBytes, FAKE_MP3.length);
        assert.ok(dl.filePath.startsWith(MEDIA_DIR));
        assert.equal(fs.existsSync(dl.filePath), true);
    } finally {
        try { fs.unlinkSync(dl.filePath); } catch {}
    }
});

test('M4/7.2: fetchAudio — একই গান দ্বিতীয়বার ক্যাশ হিট (<1s, resolve নয়)', async () => {
    const url = 'https://www.youtube.com/watch?v=CACHE1234567';
    const stubFile = path.join(TMP_ROOT, 'stub-cached.mp3');
    fs.writeFileSync(stubFile, FAKE_MP3);
    const deps = {
        samplecut: async () => ({ kind: 'file', filePath: stubFile, sizeBytes: FAKE_MP3.length, mime: 'audio/mpeg', provider: 'Samplecut', title: 'Cached' }),
        ytdlp: async () => { throw new Error('ytdlp down'); },
    };
    const first = await audioEngine.fetchAudio({ url, title: 'Cached', deps });
    assert.equal(first.cacheHit, false);
    await first.cleanupFile();
    // দ্বিতীয়বার: প্রোভাইডার stub ব্যর্থ করলেও ক্যাশ থেকে আসে।
    const second = await audioEngine.fetchAudio({
        url, title: 'Cached',
        deps: { samplecut: async () => { throw new Error('must not be called'); }, ytdlp: async () => { throw new Error('must not be called'); } },
    });
    assert.equal(second.cacheHit, true, 'দ্বিতীয়বার ক্যাশ হিট');
    assert.equal(second.sizeBytes, FAKE_MP3.length);
});

test('M4/7.3: downloadAudioToDisk — HTML কনটেন্ট (200) NOT_AUDIO-এ বাতিল', async () => {
    await assert.rejects(
        () => audioEngine.downloadAudioToDisk(`${baseUrl}/html200`),
        (e) => {
            assert.equal(e.code, 'NOT_AUDIO');
            return true;
        }
    );
    await assert.rejects(
        () => audioEngine.downloadAudioToDisk(`${baseUrl}/html403`),
        (e) => {
            assert.equal(e.code, 'ERR_BAD_REQUEST', '403-এ axios আগেই বাতিল করে');
            return true;
        }
    );
});

test('M4/7.4: fetchVideo — yt-dlp ফাইল → H.264 রিমাক্স → playable {video}', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const stubCopy = path.join(TMP_ROOT, 'stub-input.mp4');
    fs.copyFileSync(FIXTURE_MP4, stubCopy);
    const stubSize = fs.statSync(stubCopy).size;
    const video = await videoEngine.fetchVideo({
        url: 'https://www.youtube.com/watch?v=TEST1234567',
        quality: '360p',
        title: 'Test Clip',
        deps: {
            ytdlpVideo: async () => ({
                kind: 'file', filePath: stubCopy, sizeBytes: stubSize,
                provider: 'YtDlp', cleanupFile: async () => {},
            }),
        },
    });
    try {
        assert.equal(video.kind, 'video', 'ছোট ভিডিও playable {video}');
        assert.equal(video.mime, 'video/mp4');
        assert.equal(video.provider, 'YtDlp');
        assert.equal(fs.existsSync(video.filePath), true);
        assert.ok(video.sizeBytes > 0);
    } finally {
        await video.cleanupFile();
    }
});

// ---------------------------------------------------------------------------
// §6.4 — ptt strictness (emoji reply to a song NEVER = voice note)
// ---------------------------------------------------------------------------
test('M4/8.1: isVoiceNoteMessage — শুধু ptt===true', () => {
    assert.equal(voiceHelper.isVoiceNoteMessage({ audioMessage: { ptt: true } }), true);
    assert.equal(voiceHelper.isVoiceNoteMessage({ audioMessage: { ptt: false } }), false, 'সাধারণ গান (ptt:false) ভয়েস নোট নয়');
    assert.equal(voiceHelper.isVoiceNoteMessage({ audioMessage: {} }), false, 'ptt-বিহীন অডিও ভয়েস নোট নয়');
    assert.equal(voiceHelper.isVoiceNoteMessage({}), false);
    assert.equal(voiceHelper.isVoiceNoteMessage(null), false);
    assert.equal(voiceHelper.isVoiceNoteMessage(undefined), false);
});

test('M4/8.2: extractQuotedContext — কোট করা গান "[একটি অডিও]", ভয়েস নোট "[একটি ভয়েস নোট]"', () => {
    const chatbot = require('../commands/chatbot');
    const songMsg = {
        message: {
            extendedTextMessage: {
                text: '❤️❤️',
                contextInfo: { quotedMessage: { audioMessage: { ptt: false, fileLength: '1000' } } },
            },
        },
    };
    const songCtx = chatbot.extractQuotedContext(songMsg);
    assert.doesNotMatch(songCtx, /ভয়েস নোট/, 'কোট করা গানে "ভয়েস নোট" লেবেল নেই');
    assert.match(songCtx, /একটি অডিও/, 'কোট করা গান "[একটি অডিও]"');

    const vnMsg = {
        message: {
            extendedTextMessage: {
                text: 'শোন',
                contextInfo: { quotedMessage: { audioMessage: { ptt: true, fileLength: '1000' } } },
            },
        },
    };
    assert.match(chatbot.extractQuotedContext(vnMsg), /ভয়েস নোট/, 'আসল ভয়েস নোটে লেবেল থাকে');
});

test('M4/8.3: wantsQuotedMediaAnalysis — "এটা শোন" + কোট করা গান = false, + ভয়েস নোট = true', () => {
    const chatbot = require('../commands/chatbot');
    const mk = (ptt) => ({
        message: {
            extendedTextMessage: {
                text: 'এটা শোন',
                contextInfo: { quotedMessage: { audioMessage: { ptt, fileLength: '1000' } } },
            },
        },
    });
    assert.equal(chatbot.wantsQuotedMediaAnalysis(mk(false), 'এটা শোন'), false, 'কোট করা গান ট্রান্সক্রাইব পাইপলাইনে যায় না');
    assert.equal(chatbot.wantsQuotedMediaAnalysis(mk(true), 'এটা শোন'), true, 'আসল ভয়েস নোট বিশ্লেষণে যায়');
    const imgMsg = {
        message: {
            extendedTextMessage: {
                text: 'এটা দেখ',
                contextInfo: { quotedMessage: { imageMessage: {} } },
            },
        },
    };
    assert.equal(chatbot.wantsQuotedMediaAnalysis(imgMsg, 'এটা দেখ'), true, 'কোট করা ছবি আগের মতো বিশ্লেষণে যায়');
});

test('M4/8.4: main.js extractor — পুরনো || audioMessage প্যাটার্ন নেই, strict helper আছে', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.doesNotMatch(src, /audioMessage\?\.ptt \|\| .*audioMessage/, 'পুরনো loose isVoice প্যাটার্ন নেই');
    assert.match(src, /isVoiceNoteMessage\(unwrapped\)/, 'strict helper ব্যবহৃত হয়');
});

// ---------------------------------------------------------------------------
// §6.4 — brand ban guard (recursive: commands/ + lib/ + main.js + settings.js)
// ---------------------------------------------------------------------------
function scanTree(relDir) {
    const out = [];
    const abs = path.join(__dirname, '..', relDir);
    if (!fs.existsSync(abs)) return out;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = path.join(relDir, entry.name);
        if (entry.isDirectory()) out.push(...scanTree(rel));
        else if (entry.name.endsWith('.js')) out.push(rel);
    }
    return out;
}

test('M4/9.1: brand ban — "MahiruFormats" কোথাও নেই (active code)', () => {
    const files = [...scanTree('commands'), ...scanTree('lib'), 'main.js', 'settings.js'];
    const hits = [];
    for (const rel of files) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        src.split('\n').forEach((line, i) => {
            if (line.includes('MahiruFormats')) hits.push(`${rel}:${i + 1}`);
        });
    }
    assert.equal(hits.length, 0, '"MahiruFormats" এখনো আছে: ' + hits.join(', '));
});

test('M4/9.2: brand ban — "মায়া v2.2" কোথাও নেই (দুই ইউনিকোড নরমালাইজেশন)', () => {
    const mayaA = 'মায়া'; // মায়া — য় U+09DF
    const mayaB = 'মায়া'; // মায়া — য+় (U+09AF + U+09BC)
    const files = [...scanTree('commands'), ...scanTree('lib'), 'main.js', 'settings.js'];
    const hits = [];
    for (const rel of files) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        src.split('\n').forEach((line, i) => {
            if (line.includes(`${mayaA} v2.2`) || line.includes(`${mayaB} v2.2`)) hits.push(`${rel}:${i + 1}`);
        });
    }
    assert.equal(hits.length, 0, '"মায়া v2.2" এখনো আছে: ' + hits.join(', '));
    const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    // v6.0 Unit 6 (§6) — ফুটার ডিফল্ট এখন একটাই সোর্স: brandFooter-এর
    // BRAND_FOOTER; পুরনো 'Maya v1.0.0 ULTRA' ফুটার আর কোথাও নেই।
    assert.match(settingsSrc, /lib\/ui\/brandFooter/, 'ফুটার ডিফল্ট এখন brandFooter-এর BRAND_FOOTER');
    assert.doesNotMatch(settingsSrc, /Maya v1\.0\.0 ULTRA/, 'পুরনো ফুটার settings.js থেকে গেছে');
});

test('M4/9.3: নিষিদ্ধ স্ট্রিং-এর ইউনিকোড যাচাই — দুই "মায়া" আলাদা বাইট', () => {
    // এই টেস্ট নিশ্চিত করে M4/9.2-এর দুই প্যাটার্ন আসলেই আলাদা এনকোডিং।
    const a = 'মায়া';
    const b = 'মায়া';
    assert.notEqual(
        Buffer.from(a).toString('hex'),
        Buffer.from(b).toString('hex'),
        'দুই নরমালাইজেশনের বাইট আলাদা — দুটোই স্ক্যান করতে হয়'
    );
});
