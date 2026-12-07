'use strict';
/**
 * Media v5.0 §2 — .VIDEO / .PLAY v5.0 tests (tests/V5_s2_media_v5.test.js).
 *
 *  - .pl Banjaara twice (stubbed providers): 2nd resolve <1000ms,
 *    provider fetch count stays 1 (in-memory result cache).
 *  - .video single-card (mocked sock/search/videoEngine): ONE interactive
 *    send, quality buttons 360/480/720/1080 (+1440 when the source has
 *    it), real preview.title (never 'YouTube Video').
 *  - Error text never ends mid-paren / never contains the truncated
 *    `(Samplecut: cooldown-এ` fragment.
 *  - Token metadata round-trip (full fields + 48h TTL).
 *  - 1080p selector picks a >=1080 format and does not downscale.
 *  - Caption-label snapshot (`▸ কোয়ালিটি: 🎚️ 720P HD • ▣ 19.9 MB`).
 *  - Cache TTL expiry (stale entry re-fetched) + stored mime.
 *  - Railway follow-up (2026-12-01 23:35 → 2026-12-02 07:05):
 *    all-cooling error (no fake "N servers tried"), timeout cooldown
 *    60s (not 3 min), yt-dlp binary-broken never cools down + negative
 *    cache, ChatQueue overflow returns a dropped sentinel (not silent
 *    null), .video formats branch (live 1440p, logged), >95MB video
 *    goes DOC with a clear note.
 *
 * Live-network free: all HTTP is a local node:http fixture server;
 * ffmpeg tests skip gracefully when the binary is absent.
 */
process.env.CI = 'true';

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

// Test-isolated media dir + token store (never touch the real data/).
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v5-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const governor = require('../lib/media/resourceGovernor');
const ffmpeg = require('../lib/media/ffmpeg');
const formatPicker = require('../lib/media/formatPicker');
const mediaTokens = require('../lib/media/mediaTokens');
const mediaResolve = require('../lib/mediaResolve');
const ytdlp = require('../lib/ytdlp');
const audioEngine = require('../lib/media/audioEngine');
const videoEngine = require('../lib/media/videoEngine');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const videoCommand = require('../commands/video');
const { ChatQueueEngine } = require('../lib/chatQueue');

const MB = 1024 * 1024;

let server = null;
let baseUrl = '';
// NOTE: probeMediaUrl rejects files <10240 bytes as 'নষ্ট ছোট ফাইল' —
// the fixture must clear that bar (M4's 8195-byte fixture is for the
// download path only, whose floor is 4096).
const FAKE_MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(16381, 0x42)]);

let HAS_FFMPEG = false;
let FIXTURE_MP4 = '';
let FIXTURE_720P = '';

function runFfmpeg(args) {
    return new Promise((resolve) => {
        const c = spawn('ffmpeg', ['-y', ...args], { stdio: 'ignore' });
        c.on('error', () => resolve(false));
        c.on('close', (code) => resolve(code === 0));
    });
}

function mockSock() {
    const calls = { sendMessage: [], relayMessage: [], uploads: 0 };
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
        waUploadToServer: async () => {
            calls.uploads += 1;
            return { mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' };
        },
    };
    return { sock, calls };
}

function mockMessage(text) {
    return {
        key: { remoteJid: 'v5test@s.whatsapp.net', id: 'msg-1', fromMe: false },
        message: { conversation: text },
    };
}

test.before(async () => {
    server = http.createServer((req, res) => {
        if (req.url === '/audio.mp3') {
            res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': FAKE_MP3.length });
            return res.end(FAKE_MP3);
        }
        res.writeHead(404);
        res.end('not found');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
    if (!HAS_FFMPEG) return;
    FIXTURE_MP4 = path.join(TMP_ROOT, 'clip.mp4');
    await runFfmpeg([
        '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', FIXTURE_MP4,
    ]);
    FIXTURE_720P = path.join(TMP_ROOT, 'clip720.mp4');
    await runFfmpeg([
        '-f', 'lavfi', '-i', 'testsrc=duration=1:size=1280x720:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', FIXTURE_720P,
    ]);
});

test.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
    videoCommand._clearTestDeps();
});

// ---------------------------------------------------------------------------
// §2.1 — .pl Banjaara twice: 2nd resolve <1000ms, provider fetch count 1
// ---------------------------------------------------------------------------
test('V5/1.1: .pl Banjaara twice — 2nd resolve <1000ms, provider fetch count stays 1', async () => {
    mediaResolve.clearMediaResolveCaches();
    mediaResolve._resolveCacheClear();
    const VIDEO_URL = 'https://www.youtube.com/watch?v=Banjaara11X';
    let samplecutCalls = 0;
    // Tail runners are stubbed to fail FAST — a live-network leak here
    // would hit real Mahiru/Knight/Ytdl services (V5/1.1 must stay offline).
    const tailFail = async () => { throw new Error('tail stub: not reached'); };
    const deps = {
        fetchImpl: fetch,
        samplecut: async () => {
            samplecutCalls += 1;
            return { url: `${baseUrl}/audio.mp3`, provider: 'Samplecut' };
        },
        ytdlp: async () => { throw new Error('YtDlp not reached in this test'); },
        formats: tailFail,
        jiosaavn: tailFail,
        soundcloud: tailFail,
    };
    const t0 = Date.now();
    const first = await mediaResolve.resolveAudio(VIDEO_URL, {
        title: 'Banjaara', query: 'Banjaara', deps, resultCache: true,
    });
    const firstMs = Date.now() - t0;
    assert.equal(first.kind, 'url');
    assert.equal(first.url, `${baseUrl}/audio.mp3`);
    assert.equal(samplecutCalls, 1, '1st resolve calls the provider once');

    const t1 = Date.now();
    const second = await mediaResolve.resolveAudio(VIDEO_URL, {
        title: 'Banjaara', query: 'Banjaara', deps, resultCache: true,
    });
    const secondMs = Date.now() - t1;
    assert.equal(second.url, first.url, '2nd resolve returns the cached result');
    assert.equal(samplecutCalls, 1, '2nd resolve makes ZERO provider calls');
    assert.ok(secondMs < 1000, `2nd resolve <1000ms (got ${secondMs}ms; 1st took ${firstMs}ms)`);
    assert.equal(mediaResolve._resolveCacheSize(), 1, 'one cached resolve result');
    mediaResolve._resolveCacheClear();
});

// ---------------------------------------------------------------------------
// §2.2 — .video single-card (mocked sock/search/videoEngine)
// ---------------------------------------------------------------------------
const PREVIEW_1440 = {
    url: 'https://www.youtube.com/watch?v=Banjaara11X',
    id: 'Banjaara11X',
    title: 'Banjaara — Full Video',
    timestamp: '4:32',
    views: '45.2M',
    ago: '2 years ago',
    author: 'T-Series',
    thumbnail: 'https://i.ytimg.com/vi/Banjaara11X/hqdefault.jpg',
};
const FORMATS_1440 = {
    title: 'Banjaara — Full Video',
    uploadDate: '01 Dec 2026',
    durationSec: 272,
    formats: [
        { formatId: '18', quality: '360p', height: 360, ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', hasAudio: true, filesize: 8000000, sizeText: '7.6 MB' },
        { formatId: '135', quality: '480p', height: 480, ext: 'mp4', vcodec: 'avc1', acodec: 'none', hasAudio: false, filesize: 15000000, sizeText: '14.3 MB' },
        { formatId: '136', quality: '720p', height: 720, ext: 'mp4', vcodec: 'avc1', acodec: 'none', hasAudio: false, filesize: 30000000, sizeText: '28.6 MB' },
        { formatId: '137', quality: '1080p', height: 1080, ext: 'mp4', vcodec: 'avc1', acodec: 'none', hasAudio: false, filesize: 60000000, sizeText: '57.2 MB' },
        { formatId: '401', quality: '1440p', height: 1440, ext: 'mp4', vcodec: 'avc1', acodec: 'none', hasAudio: false, filesize: 90000000, sizeText: '85.8 MB' },
    ],
};

test('V5/2.1: .video single-card — ONE interactive send, 360–1440p buttons, real title', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const { sock, calls } = mockSock();
    const stubSize = fs.statSync(FIXTURE_MP4).size;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW_1440 }),
        fetchFormats: async () => ({ ...FORMATS_1440 }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'video', filePath: FIXTURE_MP4, sizeBytes: stubSize,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '720p', remuxed: false, cacheHit: false,
                cleanupFile: async () => {},
            }),
        },
    });
    try {
        await videoCommand(sock, 'v5-single@s.whatsapp.net', mockMessage('.video Banjaara'));
    } finally {
        videoCommand._clearTestDeps();
    }
    // ONE interactive send (the video+control card) — no separate step-4 card.
    assert.equal(calls.relayMessage.length, 1, 'exactly ONE interactive relay (single-message card)');
    const relayed = calls.relayMessage[0].message;
    const interactive = relayed?.viewOnceMessage?.message?.interactiveMessage;
    assert.ok(interactive, 'relayed message is an interactive message');
    assert.ok(interactive.header?.videoMessage, 'header carries a playable videoMessage (not an image)');
    assert.equal(interactive.header?.videoMessage?.url, 'https://mmg.whatsapp.net/fake', 'header video uploaded via waUploadToServer');
    const bodyText = String(interactive.body?.text || '');
    assert.ok(bodyText.includes('Banjaara — Full Video'), 'card body shows the REAL title');
    assert.doesNotMatch(bodyText, /YouTube Video/, 'never the placeholder title');
    assert.ok(bodyText.includes('▸ কোয়ালিটি:'), 'card body has its own quality field');
    assert.doesNotMatch(bodyText, /2 years ago/, 'relative ago-string never printed as upload date');
    assert.ok(bodyText.includes('01 Dec 2026'), 'real upload date from yt-dlp -J is shown');
    // Buttons: single_select quality rows 360–1440 + MP3 + DOC + YouTube.
    const buttons = interactive.nativeFlowMessage?.buttons || [];
    const selectBtn = buttons.find((b) => b.name === 'single_select');
    assert.ok(selectBtn, 'quality single_select present');
    const params = JSON.parse(selectBtn.buttonParamsJson);
    const rows = params.sections?.[0]?.rows || [];
    const rowIds = rows.map((r) => r.id).join(' ');
    for (const q of ['360p', '480p', '720p', '1080p', '1440p']) {
        assert.ok(rowIds.includes(q), `quality row offers ${q}`);
    }
    const quickIds = buttons.filter((b) => b.name === 'quick_reply').map((b) => JSON.parse(b.buttonParamsJson).id).join(' ');
    assert.ok(quickIds.includes('.play ') || quickIds.includes('play '), 'MP3 quick_reply present');
    assert.ok(quickIds.includes('doc 720p'), 'HD FILE (DOC) quick_reply present');
    assert.ok(buttons.some((b) => b.name === 'cta_url'), 'YouTube CTA present');
    // No second card / duplicate thumbnail: only the animator text + reacts
    // went through plain sendMessage (no image message, no second card).
    const imageSends = calls.sendMessage.filter((c) => c.content && (c.content.image || c.content.video || c.content.document));
    assert.equal(imageSends.length, 0, 'no separate video/thumbnail message — the card IS the delivery');
});

test('V5/2.2: .video formats branch — live 1440p offered, logged, no download', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const { sock, calls } = mockSock();
    let downloadCalled = false;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW_1440 }),
        fetchFormats: async () => ({ ...FORMATS_1440 }),
        videoEngine: {
            fetchVideo: async () => { downloadCalled = true; throw new Error('formats branch must not download'); },
        },
    });
    try {
        await videoCommand(sock, 'v5-formats@s.whatsapp.net', mockMessage('.video formats https://www.youtube.com/watch?v=Banjaara11X'));
    } finally {
        videoCommand._clearTestDeps();
    }
    assert.equal(downloadCalled, false, 'formats branch never downloads a video');
    assert.equal(calls.relayMessage.length, 1, 'formats card sent once (dead end fixed: logged + delivered)');
    const interactive = calls.relayMessage[0].message?.viewOnceMessage?.message?.interactiveMessage;
    assert.ok(interactive, 'formats card is interactive');
    const selectBtn = (interactive.nativeFlowMessage?.buttons || []).find((b) => b.name === 'single_select');
    const rows = JSON.parse(selectBtn.buttonParamsJson).sections?.[0]?.rows || [];
    assert.ok(rows.map((r) => r.id).join(' ').includes('1440p'), 'formats picker offers 1440p when the source has it');
});

test('V5/2.3: .video >95MB (154.41 MiB = 161.9 MB decimal, Railway case) — DOC with a clear note, no video header (v7.5 U1: compact controls are buttons now)', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const { sock, calls } = mockSock();
    const bigBytes = Math.round(154.41 * MB);
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW_1440 }),
        fetchFormats: async () => ({ ...FORMATS_1440 }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'document', filePath: FIXTURE_MP4, sizeBytes: bigBytes,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '1080p', remuxed: false, cacheHit: false,
                cleanupFile: async () => {},
            }),
        },
    });
    try {
        await videoCommand(sock, 'v5-big@s.whatsapp.net', mockMessage('.video 1080p Banjaara'));
    } finally {
        videoCommand._clearTestDeps();
    }
    // v7.5 U1 — doc পথে compact কন্ট্রোল এখন বাটন-শুধু (ইন্টার‌্যাক্টিভ
    // কার্ড), তাই relay থাকবে — তবে ভিডিও-হেডার কার্ড কখনো নয়।
    const videoHeaderRelays = calls.relayMessage.filter((r) => {
        const im = r.message?.viewOnceMessage?.message?.interactiveMessage || r.message?.interactiveMessage;
        return Boolean(im?.header?.videoMessage);
    });
    assert.equal(videoHeaderRelays.length, 0, 'no video-header attempt for a >95MB file');
    const docSend = calls.sendMessage.find((c) => c.content && c.content.document);
    assert.ok(docSend, '154MB video sent as {document}');
    assert.match(String(docSend.content.caption || ''), /ফাইল \(DOC\)/, 'caption carries the clear DOC note');
    assert.match(String(docSend.content.caption || ''), /161\.9 MB/, 'caption shows the real size (v8.0 U16 A5 G0: decimal — 154.41 MiB = 161.9 MB)');
    // Compact controls: বাটন-কার্ড (MP3/360p/720p quick_reply + YouTube CTA) —
    // কাঁচা M4 টোকেন আর কোনো প্লেইন টেক্সটে যায় না।
    const compactCard = calls.relayMessage.find((r) => {
        const im = r.message?.viewOnceMessage?.message?.interactiveMessage || r.message?.interactiveMessage;
        const btns = im?.nativeFlowMessage?.buttons || [];
        return btns.some((b) => {
            try { return String(JSON.parse(b.buttonParamsJson || '{}').id || '').includes('play '); } catch { return false; }
        });
    });
    assert.ok(compactCard, 'compact controls follow as buttons (no second video card, no raw-token text)');
    for (const c of calls.sendMessage) {
        if (typeof c.content?.text === 'string') assert.doesNotMatch(c.content.text, /M4\./, 'no raw M4 token in sent text');
        if (typeof c.content?.caption === 'string') assert.doesNotMatch(c.content.caption, /M4\./, 'no raw M4 token in caption');
    }
});

// ---------------------------------------------------------------------------
// §2.3 — error text: never cut mid-paren
// ---------------------------------------------------------------------------
test('V5/3.1: error text never ends mid-paren — the exact 00:03 cut is gone', () => {
    // The Railway log parenthetical CLOSES; the USER message was sliced
    // at 140 chars mid-first-reason. Reproduce the old slice, then prove
    // the new formatter never does that.
    const full = 'এই মুহূর্তে গান পাওয়া যায়নি — 6টি সার্ভার চেষ্টা করা হয়েছে, কোনোটিই অডিও দেয়নি। কয়েক সেকেন্ড পর আবার চেষ্টা করো। (Samplecut: cooldown-এ আছে (3 মিনিট বাকি); YtDlp: cooldown-এ আছে (3 মিনিট বাকি); FormatAPI: cooldown-এ আছে (3 মিনিট বাকি))';
    const oldSlice = full.slice(0, 140);
    assert.ok(oldSlice.includes('(Samplecut: cooldown-এ'), 'old slice reproduces the exact cut Prime saw');
    assert.ok(!oldSlice.endsWith(')') && oldSlice.includes('('), 'old slice ends mid-paren (the bug)');

    const err = new Error(full);
    err.failures = [
        { provider: 'Samplecut', reason: 'cooldown-এ আছে (3 মিনিট বাকি)' },
        { provider: 'YtDlp', reason: 'cooldown-এ আছে (3 মিনিট বাকি)' },
        { provider: 'FormatAPI', reason: 'cooldown-এ আছে (3 মিনিট বাকি)' },
    ];
    const text = mediaResolve.formatResolveError(err, { prefix: '❌ *গান ডাউনলোড করা যায়নি*' });
    assert.doesNotMatch(text, /\(Samplecut: cooldown-এ$/, 'no line ends with the truncated fragment');
    let open = 0;
    for (const ch of text) { if (ch === '(') open++; else if (ch === ')') open--; }
    assert.equal(open, 0, 'parentheses balance in the whole message');
    assert.ok(text.includes('(3 মিনিট বাকি)'), 'remaining cooldown survives in full');
    assert.ok(!text.includes('6টি সার্ভার চেষ্টা করা হয়েছে'), 'structured lines do not repeat the sliced bracket');

    // truncateBalanced itself: long parenthetical input never ends mid-paren.
    const cut = mediaResolve.truncateBalanced('a '.repeat(30) + '(Samplecut: cooldown-এ আছে (3 মিনিট বাকি); YtDlp: timeout)', 140);
    let open2 = 0;
    for (const ch of cut) { if (ch === '(') open2++; else if (ch === ')') open2--; }
    assert.equal(open2, 0, 'truncateBalanced output has balanced parens');
    assert.ok(!cut.endsWith('(Samplecut: cooldown-এ'), 'truncateBalanced drops the dangling fragment');
});

// ---------------------------------------------------------------------------
// §2.4 — tokens: full metadata round-trip + 48h TTL
// ---------------------------------------------------------------------------
test('V5/4.1: token metadata round-trip — full fields, 48h TTL, 500-cap', () => {
    assert.equal(mediaTokens.TOKEN_TTL_MS, 48 * 60 * 60 * 1000, 'TTL is 48h (was 24h)');
    assert.equal(mediaTokens.MAX_TOKENS, 500, '500-token LRU cap kept');
    const payload = {
        kind: 'video', url: 'https://www.youtube.com/watch?v=Banjaara11X',
        title: 'Banjaara — Full Video', channel: 'T-Series', duration: '4:32',
        views: '45.2M', uploadDate: '01 Dec 2026',
        thumbnail: 'https://i.ytimg.com/vi/Banjaara11X/hqdefault.jpg',
        sizeBytes: 20866662, quality: '720p',
    };
    const id = mediaTokens.issueToken(payload);
    assert.ok(mediaTokens.isMediaToken(id), 'M4.<16-hex> shape');
    const back = mediaTokens.resolveToken(id);
    for (const key of Object.keys(payload)) {
        assert.equal(back[key], payload[key], `token keeps ${key}`);
    }
    const store = JSON.parse(fs.readFileSync(mediaTokens.tokenFilePath(), 'utf8'));
    const entry = store.tokens.find((e) => e.id === id);
    assert.ok(entry, 'token persisted to disk');
    assert.equal(entry.expiresAt - entry.issuedAt, 48 * 60 * 60 * 1000, 'stored TTL is exactly 48h');
});

// ---------------------------------------------------------------------------
// §2.5 — 1080p selector + quality-aware ffmpeg (no 720p downscale)
// ---------------------------------------------------------------------------
test('V5/5.1: 1080p selector picks >=1080 formats; selectors now carry height floors (v7.5 U2)', () => {
    const sel1080 = formatPicker.formatSelectorForQuality('1080p');
    assert.ok(sel1080.includes('height<=1080'), '1080p selector caps at 1080');
    assert.ok(sel1080.includes('[height>=900]'), '1080p selector has the >=900 floor');
    assert.ok(sel1080.includes('[vcodec^=avc1]'), 'avc1 video first');
    assert.ok(sel1080.includes('ba[ext=m4a]'), 'm4a audio for merge');
    const sel1440 = formatPicker.formatSelectorForQuality('1440p');
    assert.ok(sel1440.includes('height<=1440'), '1440p selector caps at 1440');
    const args = ytdlp.buildYoutubeVideoArgs('https://www.youtube.com/watch?v=Banjaara11X', '/tmp/x.%(ext)s', { quality: '1080p' });
    assert.ok(args.includes(sel1080), '1080p args carry the 1080p selector');
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'three-client list (v7.5 U2)');
    // 720p/360p are the directive §1.4 strings now (v4.0 floor-less selectors replaced).
    assert.equal(formatPicker.formatSelectorForQuality('720p'), 'bv*[height<=720][height>=650][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=720][height>=650]+ba');
    assert.equal(formatPicker.formatSelectorForQuality('360p'), 'bv*[height<=360][vcodec^=avc1]+ba[ext=m4a]/b[height<=360][ext=mp4]');
    // pickFormatForQuality: 1080p from a real -J list needs a merge when
    // no combined 1080p exists.
    const picked = formatPicker.pickFormatForQuality(FORMATS_1440.formats, '1080p');
    assert.equal(picked.videoFormatId, '137', '1080p video stream picked');
    assert.equal(picked.needsMerge, true, 'no combined 1080p → merge needed');
    assert.deepEqual(formatPicker.pickQualities(FORMATS_1440.formats), ['360p', '480p', '720p', '1080p', '1440p'], '1440p offered only when the source has it');
    const no1440 = FORMATS_1440.formats.filter((f) => f.height < 1440);
    assert.deepEqual(formatPicker.pickQualities(no1440), ['360p', '480p', '720p', '1080p'], 'no 1440p stream → no 1440p button');
});

test('V5/5.2: ffmpeg is quality-aware — 1080p request keeps 720p, 360p request downscales', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const out1080 = path.join(TMP_ROOT, 'out1080.mp4');
    const r1080 = await ffmpeg.toWhatsAppMp4(FIXTURE_720P, out1080, { quality: '1080p' });
    assert.equal(r1080.remuxed, true, '1080p request remuxes a 720p file (no downscale)');
    const info1080 = await ffmpeg.inspectMedia(out1080);
    assert.equal(info1080.height, 720, '720p height kept under a 1080p request');
    const out360 = path.join(TMP_ROOT, 'out360.mp4');
    await ffmpeg.toWhatsAppMp4(FIXTURE_720P, out360, { quality: '360p' });
    const info360 = await ffmpeg.inspectMedia(out360);
    assert.equal(info360.height, 360, '360p request downscales to 360p');
    // mergeVideoAudio: video-only + audio → one file with both streams.
    const silentMp4 = path.join(TMP_ROOT, 'silent.mp4');
    await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', silentMp4]);
    const audioOnly = path.join(TMP_ROOT, 'tone.m4a');
    await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', audioOnly]);
    const merged = path.join(TMP_ROOT, 'merged.mp4');
    await ffmpeg.mergeVideoAudio(silentMp4, audioOnly, merged);
    const infoMerged = await ffmpeg.inspectMedia(merged);
    assert.equal(infoMerged.video, 'h264', 'merged file has video');
    assert.equal(infoMerged.audio, 'aac', 'merged file has audio');
});

// ---------------------------------------------------------------------------
// §2.6 — caption label snapshot
// ---------------------------------------------------------------------------
test('V5/6.1: caption-label snapshot — quality is its own field, real size, no ago-date', () => {
    assert.equal(mediaCardBuilder.qualityLine('720p', 20866662), '🎚️ 720P HD • ▣ 20.9 MB', 'qualityLine: decimal MB from actual bytes, toFixed(1)');
    assert.equal(mediaCardBuilder.sizeMbText(20866662), '20.9 MB');
    const card = mediaCardBuilder.buildMediaCard({
        header: '🎬 PRIME VIDEO HUB',
        title: 'Banjaara — Full Video',
        author: 'T-Series',
        duration: '4:32',
        views: '45.2M',
        uploadDate: '2 years ago',
        qualityText: '🎚️ 720P HD • ▣ 19.9 MB',
        engine: 'YouTube HD',
    });
    assert.ok(card.includes('▸ কোয়ালিটি: 🎚️ 720P HD • ▣ 19.9 MB'), 'snapshot: quality line exact');
    assert.doesNotMatch(card, /▸ আপলোড:.*🎚️/, 'quality is NOT under the আপলোড field anymore');
    assert.doesNotMatch(card, /2 years ago/, 'relative ago-string is never printed as a date');
    assert.ok(card.includes('▸ শিরোনাম: Banjaara — Full Video'), 'title kept');
    const realDateCard = mediaCardBuilder.buildMediaCard({
        header: '🎬 PRIME VIDEO HUB', title: 'Banjaara', uploadDate: '01 Dec 2026',
        qualityText: '🎚️ 720P HD • ▣ 19.9 MB',
    });
    assert.ok(realDateCard.includes('▸ আপলোড: 📅 01 Dec 2026'), 'a REAL date still prints under আপলোড');
});

// ---------------------------------------------------------------------------
// §2.7 — disk cache TTL + stored mime; video disk cache
// ---------------------------------------------------------------------------
test('V5/7.1: disk cache TTL — stale entry (25h) is dropped and re-fetched', async () => {
    const src = path.join(TMP_ROOT, 'song.mp3');
    fs.writeFileSync(src, FAKE_MP3);
    const key = governor.cacheKeyFor('audio:https://www.youtube.com/watch?v=Banjaara11X');
    const put = governor.cachePut(key, src, { mime: 'audio/mpeg' });
    assert.ok(put, 'cachePut stores');
    const hit = governor.cacheGet(key);
    assert.ok(hit, 'fresh entry hits');
    assert.equal(hit.mime, 'audio/mpeg', 'stored mime comes back');
    // Age the entry 25h in the index.
    const indexPath = path.join(governor.cacheDir(), 'cache-index.json');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const entry = index.entries.find((e) => e.key === key);
    entry.createdAt = Date.now() - 25 * 60 * 60 * 1000;
    entry.lastUsed = entry.createdAt;
    fs.writeFileSync(indexPath, JSON.stringify(index), 'utf8');
    const stale = governor.cacheGet(key);
    assert.equal(stale, null, '25h-old entry is stale → null (re-fetch)');
    assert.equal(fs.existsSync(path.join(governor.cacheDir(), `${key}.bin`)), false, 'stale file deleted');
    assert.equal(governor.CACHE_TTL_MS, 24 * 60 * 60 * 1000, 'TTL is 24h');
});

test('V5/7.2: audio cache-hit returns the STORED mime (m4a stays m4a, not audio/mpeg)', async () => {
    const src = path.join(TMP_ROOT, 'song.m4a');
    fs.writeFileSync(src, FAKE_MP3);
    const url = 'https://www.youtube.com/watch?v=MimeTest123';
    const key = governor.cacheKeyFor(`audio:${url}`);
    governor.cachePut(key, src, { mime: 'audio/mp4' });
    const audio = await audioEngine.fetchAudio({ url, title: 'Mime Test' });
    assert.equal(audio.cacheHit, true, 'disk cache hit');
    assert.equal(audio.mime, 'audio/mp4', 'stored mime returned, not hardcoded audio/mpeg');
});

test('V5/7.3: video disk cache — 2nd fetchVideo is a cache hit, no re-download', async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    // v7.5 U3 — the stub MUST be a real 720p file: a 240p clip fails
    // the ffprobe gate for a 720p request (that is the whole point of
    // U3 — the old 240p fixture silently "passed" as 720p/1080p).
    const stubCopy = path.join(TMP_ROOT, 'stub-video.mp4');
    fs.copyFileSync(FIXTURE_720P, stubCopy);
    const stubSize = fs.statSync(stubCopy).size;
    let ytdlpCalls = 0;
    // The engine CONSUMES the stub's file (conversion unlinks it), so
    // each stub call copies the fixture fresh — a shared path would be
    // gone on the 2nd call and the test would fall through to the live
    // provider chain.
    const deps = {
        ytdlpVideo: async () => {
            ytdlpCalls += 1;
            const fresh = path.join(TMP_ROOT, `stub-video-${ytdlpCalls}.mp4`);
            fs.copyFileSync(FIXTURE_720P, fresh);
            return {
                kind: 'file', filePath: fresh, sizeBytes: stubSize,
                provider: 'YtDlp', title: 'Banjaara — Full Video',
                cleanupFile: async () => {},
            };
        },
    };
    const url = 'https://www.youtube.com/watch?v=VideoCache1';
    const first = await videoEngine.fetchVideo({ url, quality: '720p', title: '', deps });
    assert.equal(first.cacheHit, false, '1st fetch downloads');
    assert.equal(first.title, 'Banjaara — Full Video', 'provider title kept (not input passthrough)');
    assert.equal(first.quality, '720p');
    assert.equal(first.probedHeight, 720, 'probed height is the real 720p');
    await first.cleanupFile();
    const second = await videoEngine.fetchVideo({ url, quality: '720p', title: '', deps });
    assert.equal(second.cacheHit, true, '2nd fetch is a video cache hit');
    assert.equal(ytdlpCalls, 1, 'yt-dlp called once total (video had ZERO cache in v4.0)');
    assert.equal(second.kind, 'video', '<=95MB cache hit stays playable {video}');
    assert.equal(second.probedHeight, 720, 'cache hit re-probes the real height');
    await second.cleanupFile();
    // 1080p is a DIFFERENT cache key (quality is in the key).
    const third = await videoEngine.fetchVideo({ url, quality: '1080p', title: '', deps });
    assert.equal(third.cacheHit, false, 'different quality misses the cache');
    // v7.5 U3 — the file is really 720p, so the returned quality is
    // the PROBED 720p, never the requested 1080p (the old assertion
    // '1080p' was the false-HD lie this unit kills).
    assert.equal(third.quality, '720p', 'probed quality, never requested');
    assert.equal(third.probedHeight, 720);
    assert.equal(third.honestFallback, false, '720p for a 1080p request is honest, not a 360p fallback');
    await third.cleanupFile();
});

test('V5/7.4: videoEngine 95MB threshold — 64MB rule is gone (v8.0 U16 A5: decimal SI)', () => {
    assert.equal(videoEngine.VIDEO_DIRECT_MAX_BYTES, 95000000, '<=95MB is playable {video}');
    assert.equal(videoEngine.VIDEO_DOC_MAX_BYTES, 1800000000, '1.8GB hard cap (decimal)');
    assert.equal(videoEngine.parseQuality('1080p'), '1080p');
    assert.equal(videoEngine.parseQuality('1440'), '1440p');
    assert.equal(videoEngine.parseQuality('480p'), '480p');
    assert.equal(videoEngine.parseQuality('bogus'), '360p', 'unknown quality falls back to 360p');
});

// ---------------------------------------------------------------------------
// §2.8 — Railway follow-up: cooldown by kind, all-cooling, binary-broken,
// ChatQueue overflow sentinel
// ---------------------------------------------------------------------------
test('V5/8.1: all-cooling — all providers skipped WITHOUT attempting says so plainly', async () => {
    mediaResolve.clearMediaResolveCaches();
    const VIDEO_URL = 'https://www.youtube.com/watch?v=AllCooling1';
    let calls = 0;
    const fail429 = async () => { calls += 1; throw new Error('HTTP 429 Too Many Requests'); };
    const deps = {
        samplecut: fail429, ytdlp: fail429, formats: fail429,
        jiosaavn: fail429, soundcloud: fail429, innertube: fail429,
    };
    // 1st attempt poisons every provider with a hard (15-min) cooldown.
    await assert.rejects(
        () => mediaResolve.resolveAudio(VIDEO_URL, { title: 'Banjaara', query: 'Banjaara', deps }),
        (e) => e.triedCount === 6
    );
    assert.equal(calls, 6, '1st attempt really tried all 6');
    // 2nd attempt inside the cooldown: ZERO attempts, honest message.
    const callsBefore = calls;
    const err = await mediaResolve.resolveAudio(VIDEO_URL, { title: 'Banjaara', query: 'Banjaara', deps })
        .then(() => null, (e) => e);
    assert.ok(err, '2nd attempt still fails (all cooling)');
    assert.equal(err.allCooling, true, 'flagged allCooling');
    assert.equal(err.attemptedCount, 0, 'ZERO providers attempted');
    assert.equal(calls, callsBefore, '2nd attempt made zero provider calls');
    assert.ok(err.message.includes('একটাও চেষ্টা করা হয়নি'), 'message says plainly nothing was tried');
    assert.doesNotMatch(err.message, /6টি সার্ভার চেষ্টা করা হয়েছে/, 'no fake "6 servers tried"');
    const text = mediaResolve.formatResolveError(err, {});
    assert.ok(text.startsWith('⏳ *সব সার্ভার এখন cooldown-এ আছে'), 'user text leads with the cooldown truth');
    assert.ok(text.includes('মিনিট বাকি'), 'remaining cooldown times shown per provider');
    mediaResolve.clearMediaResolveCaches();
});

test('V5/8.2: timeout cooldown is 60s (not 3 min) — a slow provider does not poison the chain', async () => {
    mediaResolve.clearMediaResolveCaches();
    const VIDEO_URL = 'https://www.youtube.com/watch?v=TimeoutCool1';
    const tailFail = async () => { throw new Error('tail stub: not reached'); };
    const deps = {
        fetchImpl: fetch,
        samplecut: async () => { throw new Error('Samplecut timeout after 20000ms'); },
        ytdlp: async () => {
            await new Promise((r) => setTimeout(r, 50));
            return { url: `${baseUrl}/audio.mp3`, provider: 'YtDlp' };
        },
        formats: tailFail,
        jiosaavn: tailFail,
        soundcloud: tailFail,
    };
    const hit = await mediaResolve.resolveAudio(VIDEO_URL, { title: 'Banjaara', query: 'Banjaara', deps });
    assert.equal(hit.provider, 'YtDlp', 'wave still wins via YtDlp');
    const until = mediaResolve._cooldownUntil('Samplecut');
    assert.ok(until > 0, 'Samplecut cooled down after its timeout');
    const remainMs = until - Date.now();
    assert.ok(remainMs > 30 * 1000 && remainMs <= 65 * 1000, `timeout cooldown ~60s (got ${Math.round(remainMs / 1000)}s, was 180s)`);
    assert.equal(mediaResolve._cooldownUntil('YtDlp'), 0, 'the WINNING provider is not cooled');
    mediaResolve.clearMediaResolveCaches();
});

test('V5/8.3: yt-dlp binary-broken never cools down + negative cache fails fast', async () => {
    mediaResolve.clearMediaResolveCaches();
    ytdlp._resetBinaryBrokenCache();
    // (a) resolveAudio: a binary-broken YtDlp error cools NOTHING.
    const VIDEO_URL = 'https://www.youtube.com/watch?v=BinBroken12';
    const tailFail = async () => { throw new Error('tail stub: not reached'); };
    const deps = {
        fetchImpl: fetch,
        samplecut: async () => {
            await new Promise((r) => setTimeout(r, 50));
            return { url: `${baseUrl}/audio.mp3`, provider: 'Samplecut' };
        },
        ytdlp: async () => {
            const e = new Error('downloaded yt-dlp failed --version check');
            e.code = 'YTDLP_BINARY_BROKEN';
            throw e;
        },
        formats: tailFail,
        jiosaavn: tailFail,
        soundcloud: tailFail,
    };
    const hit = await mediaResolve.resolveAudio(VIDEO_URL, { title: 'Banjaara', query: 'Banjaara', deps });
    assert.equal(hit.provider, 'Samplecut');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(mediaResolve._cooldownUntil('YtDlp'), 0, 'binary-broken YtDlp gets NO cooldown');
    assert.ok(mediaResolve.isBinaryBrokenError({ code: 'YTDLP_BINARY_BROKEN' }), 'binary-broken detector');
    mediaResolve.clearMediaResolveCaches();

    // (b) ytdlp.resolveBinary: a bad download is cached — 2nd call fails
    // fast WITHOUT re-fetching (no ~3MB re-download per .play attempt).
    let fetchCalls = 0;
    const badFetch = async () => {
        fetchCalls += 1;
        return { ok: true, arrayBuffer: async () => Buffer.from('<html>not a binary</html>') };
    };
    const firstErr = await ytdlp.resolveBinary({ fetchImpl: badFetch }).then(() => null, (e) => e);
    assert.ok(firstErr, 'bad download fails');
    assert.equal(firstErr.code, 'YTDLP_BINARY_BROKEN', 'bad download is a binary-broken error');
    assert.equal(fetchCalls, 1, 'download attempted once');
    const secondErr = await ytdlp.resolveBinary({ fetchImpl: badFetch }).then(() => null, (e) => e);
    assert.ok(secondErr, '2nd resolve fails too');
    assert.equal(secondErr.code, 'YTDLP_BINARY_BROKEN', '2nd failure is the cached fast-fail');
    assert.equal(fetchCalls, 1, '2nd resolve did NOT re-download');
    assert.ok(secondErr.message.includes('cached failure'), 'cached-failure message');
    ytdlp._resetBinaryBrokenCache();
});

test('V5/8.4: ChatQueue overflow returns a dropped sentinel (not silent null)', async () => {
    const engine = new ChatQueueEngine({ maxPendingPerChat: 1, taskTimeoutMs: 5000 });
    const chatId = 'v5-overflow@s.whatsapp.net';
    let firstDone = false;
    const first = engine.enqueue(chatId, async () => {
        await new Promise((r) => setTimeout(r, 150));
        firstDone = true;
        return 'first-ok';
    });
    const dropped = await engine.enqueue(chatId, async () => 'second-never-runs');
    assert.ok(dropped && dropped.dropped === true, 'overflow returns a dropped sentinel');
    assert.equal(dropped.reason, 'per-chat-overflow');
    assert.equal(dropped.chatId, chatId);
    const rec = engine.getOverflowDrops(chatId);
    assert.equal(rec.count, 1, 'drop recorded per chat');
    assert.ok(rec.lastAt > 0, 'drop timestamp recorded');
    assert.equal((await first), 'first-ok', 'the first task still completes');
    assert.equal(firstDone, true);
    assert.ok(engine.getStats().totalDroppedOverflow >= 1, 'metrics count the drop');
    assert.ok(engine.getStats().overflowDroppedChats >= 1, 'stats expose dropped chats');
    engine.shutdown();
});
