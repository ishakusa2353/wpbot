'use strict';
/**
 * v7.5 U1 — §0 cleanup + unified [MEDIA] logging tests.
 *
 *  - formatMediaLine: exact structured shape, '-' for unknown fields,
 *    decimal SI MB, never 'undefined'/'NaN'.
 *  - videoEngine.fetchVideo: ONE structured [MEDIA] line per attempt
 *    (success AND failure both log); failure carries lastProvider.
 *  - commands/video: run summary line at every send/fail site; no
 *    `M4.` substring in ANY sent text/caption/card body (tokens live
 *    only in hidden button ids).
 *  - lib/mediaResolve logAttempt: old `[MEDIA] attempt ...` line is
 *    unchanged (PIPE/7 pin) AND the new structured line is emitted too.
 *
 * Live-network free: all providers stubbed; the only file the engine
 * touches is a local fake mp4 in an isolated media dir.
 */
process.env.CI = 'true';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

// Test-isolated media dir + token store (never touch the real data/).
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v75u1-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const mediaLog = require('../lib/media/mediaLog');
const videoEngine = require('../lib/media/videoEngine');
const mediaResolve = require('../lib/mediaResolve');
const videoCommand = require('../commands/video');

const STRUCTURED = /^\[MEDIA\] cmd=(\.video|\.play) provider=(\S+) req=(\S+) ffprobe=(\S+) size=(\S+) edits=(\S+) ms=(\d+)$/;
const OLD_ATTEMPT = /^\[MEDIA\] attempt provider=\S+ status=(ok|HTTP \d{3}|timeout|dns|error) ms=\d+( reason=.+)?$/;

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

function mockSock({ relayThrows = false } = {}) {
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
            if (relayThrows) throw new Error('relay down (test)');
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

function mockMessage(text, chatId = 'v75u1@s.whatsapp.net') {
    return {
        key: { remoteJid: chatId, id: 'msg-1', fromMe: false },
        message: { conversation: text },
    };
}

// Every sent VISIBLE text: plain texts, captions, interactive card bodies.
// Button ids are NOT scanned — tokens live there by design (hidden id:).
function allSentTexts(calls) {
    const out = [];
    for (const c of calls.sendMessage) {
        if (typeof c.content?.text === 'string') out.push(c.content.text);
        if (typeof c.content?.caption === 'string') out.push(c.content.caption);
    }
    for (const r of calls.relayMessage) {
        const body = r.message?.viewOnceMessage?.message?.interactiveMessage?.body?.text
            || r.message?.interactiveMessage?.body?.text;
        if (typeof body === 'string') out.push(body);
    }
    return out;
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

let FAKE_MP4 = '';
test.before(() => {
    // Engine floor is 4096 bytes; probeMediaUrl's 10240 floor is for the
    // download path only — a 50KB fake file clears the engine floor.
    FAKE_MP4 = path.join(MEDIA_DIR, 'fake.mp4');
    fs.writeFileSync(FAKE_MP4, Buffer.alloc(50000, 0x42));
});
test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
    videoCommand._clearTestDeps();
});

// ---------------------------------------------------------------------------
// §1 — formatMediaLine shape
// ---------------------------------------------------------------------------
test('V75/1.1: formatMediaLine — exact shape, decimal SI MB, unknown fields are "-"', () => {
    assert.equal(
        mediaLog.formatMediaLine({ cmd: '.video', provider: 'YtDlp', req: '720p', ffprobe: '1920x1080', sizeBytes: 53200000, edits: 3, ms: 1234 }),
        '[MEDIA] cmd=.video provider=YtDlp req=720p ffprobe=1920x1080 size=53.2MB edits=3 ms=1234'
    );
    assert.equal(
        mediaLog.formatMediaLine({ cmd: '.video', provider: '-', req: '360p' }),
        '[MEDIA] cmd=.video provider=- req=360p ffprobe=- size=- edits=- ms=-'
    );
    assert.equal(mediaLog.mbText(53200000), '53.2MB');
    assert.equal(mediaLog.mbText(0), '-');
    assert.equal(mediaLog.mbText(null), '-');
    assert.equal(mediaLog.mbText(undefined), '-');
});

// ---------------------------------------------------------------------------
// §2 — engine per-attempt lines (success + failure)
// ---------------------------------------------------------------------------
test('V75/1.2: engine success — ONE structured line, provider=YtDlp, real size, no undefined/NaN', async (t) => {
    const cap = captureLogs();
    try {
        const r = await videoEngine.fetchVideo({
            url: 'https://www.youtube.com/watch?v=V75U1OK01',
            quality: '360p',
            title: 'Banjaara',
            deps: {
                ytdlpVideo: async () => ({ kind: 'file', filePath: FAKE_MP4, sizeBytes: fs.statSync(FAKE_MP4).size, title: 'Banjaara' }),
            },
        });
        assert.equal(r.kind, 'video');
        assert.equal(r.provider, 'YtDlp');
    } finally { cap.restore(); }
    const lines = structuredLines(cap.lines);
    assert.equal(lines.length, 1, `exactly ONE structured line (got ${lines.length}: ${lines.join(' | ')})`);
    const m = lines[0].match(STRUCTURED);
    assert.equal(m[1], '.video');
    assert.equal(m[2], 'YtDlp');
    assert.equal(m[3], '360p');
    assert.equal(m[4], '-');
    assert.match(m[5], /^\d+\.\dMB$/, 'size is a real decimal MB value');
    assert.equal(m[6], '-');
    assert.ok(!/undefined|NaN/.test(lines[0]), 'no invented/undefined values');
});

test('V75/1.3: engine failure — BOTH attempts log, lastProvider rides the error', async (t) => {
    const cap = captureLogs();
    let err = null;
    try {
        await videoEngine.fetchVideo({
            url: 'https://www.youtube.com/watch?v=V75U1FAIL1',
            quality: '360p',
            title: 'Banjaara',
            deps: {
                ytdlpVideo: async () => { throw new Error('yt-dlp bot-check'); },
                mediaProviders: {
                    resolveYouTubeVideo: async () => {
                        const e = new Error('chain down');
                        e.failures = [{ provider: 'Knight' }, { provider: 'Hector' }];
                        throw e;
                    },
                },
            },
        });
    } catch (e) { err = e; } finally { cap.restore(); }
    assert.ok(err, 'fetchVideo throws');
    assert.equal(err.code, 'NO_PROVIDER');
    assert.equal(err.lastProvider, 'Hector', 'last chain failure names the provider');
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /provider=YtDlp req=360p.*size=- /.test(l)), 'yt-dlp attempt logged with size=-');
    assert.ok(lines.some((l) => /provider=Hector req=360p.*size=- /.test(l)), 'chain attempt logged as Hector with size=-');
});

// ---------------------------------------------------------------------------
// §3 — command run summary + no raw M4 token in any sent text
// ---------------------------------------------------------------------------
test('V75/1.4: .video doc — summary line logged; M4 token only in button ids, never in text', async (t) => {
    const { sock, calls } = mockSock();
    const stubSize = fs.statSync(FAKE_MP4).size;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW }),
        fetchFormats: async () => ({ ...FORMATS }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'document', filePath: FAKE_MP4, sizeBytes: stubSize,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '360p', remuxed: false, cacheHit: false,
                cleanupFile: async () => {},
            }),
        },
    });
    const cap = captureLogs();
    try {
        await videoCommand(sock, 'v75u1-doc@s.whatsapp.net', mockMessage('.video doc 360p Banjaara', 'v75u1-doc@s.whatsapp.net'));
    } finally { cap.restore(); videoCommand._clearTestDeps(); }
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /cmd=\.video provider=YtDlp req=360p ffprobe=- size=\d+\.\dMB edits=- ms=\d+$/.test(l)),
        `run summary logged (got: ${lines.join(' | ')})`);
    const texts = allSentTexts(calls);
    assert.ok(texts.length > 0, 'some text was sent');
    for (const txt of texts) assert.doesNotMatch(txt, /M4\./, 'no raw M4 token in sent text');
    // The token IS present — but only inside hidden button ids.
    const buttonIds = [];
    for (const r of calls.relayMessage) {
        const im = r.message?.viewOnceMessage?.message?.interactiveMessage || r.message?.interactiveMessage;
        for (const b of im?.nativeFlowMessage?.buttons || []) {
            try { buttonIds.push(JSON.parse(b.buttonParamsJson || '{}').id || ''); } catch {}
        }
    }
    assert.ok(buttonIds.some((id) => id.includes('M4.')), 'compact controls card carries the token in a button id');
    assert.ok(texts.some((x) => x.includes('✦ *অন্য কিছু চাইলে:*')), 'compact controls card body sent');
});

test('V75/1.5: .video card fails — fallback video + token-free controls text, summary still logged', async (t) => {
    const { sock, calls } = mockSock({ relayThrows: true });
    const stubSize = fs.statSync(FAKE_MP4).size;
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW }),
        fetchFormats: async () => ({ ...FORMATS }),
        videoEngine: {
            fetchVideo: async () => ({
                kind: 'video', filePath: FAKE_MP4, sizeBytes: stubSize,
                mime: 'video/mp4', provider: 'YtDlp', title: 'Banjaara — Full Video',
                quality: '360p', remuxed: false, cacheHit: false,
                cleanupFile: async () => {},
            }),
        },
    });
    const cap = captureLogs();
    try {
        await videoCommand(sock, 'v75u1-fallback@s.whatsapp.net', mockMessage('.video 360p Banjaara', 'v75u1-fallback@s.whatsapp.net'));
    } finally { cap.restore(); videoCommand._clearTestDeps(); }
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /cmd=\.video provider=YtDlp req=360p/.test(l)), 'run summary logged on the fallback path');
    assert.ok(calls.sendMessage.some((c) => c.content && c.content.video), 'plain video sent as fallback');
    const texts = allSentTexts(calls);
    // sendCompactControls-এর কার্ড-চেষ্টাও relay-এ ব্যর্থ হয় — F2 টেক্সট
    // ফলব্যাক যায় (বডি + বাটন-লেবেল, টোকেন ছাড়া); 'YouTube:' লিংক
    // শুধু গভীর ফলব্যাকে (compactFallbackText) থাকে, এখানে নয়।
    assert.ok(texts.some((x) => x.includes('✦ *অন্য কিছু চাইলে:*')), 'compact controls body reached the user as text');
    for (const txt of texts) assert.doesNotMatch(txt, /M4\./, 'no raw M4 token in fallback text');
});

test('V75/1.6: .video failure — summary line with the failing provider, size=-', async (t) => {
    const { sock, calls } = mockSock();
    videoCommand._setTestDeps({
        searchPreview: async () => ({ ...PREVIEW }),
        fetchFormats: async () => ({ ...FORMATS }),
        videoEngine: {
            fetchVideo: async () => {
                throw Object.assign(new Error('ভিডিও ডাউনলোড ব্যর্থ: chain down'), { code: 'NO_PROVIDER', lastProvider: 'Hector' });
            },
        },
    });
    const cap = captureLogs();
    try {
        await videoCommand(sock, 'v75u1-fail@s.whatsapp.net', mockMessage('.video Banjaara', 'v75u1-fail@s.whatsapp.net'));
    } finally { cap.restore(); videoCommand._clearTestDeps(); }
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /cmd=\.video provider=Hector req=360p ffprobe=- size=- edits=- ms=\d+$/.test(l)),
        `failure summary logged (got: ${lines.join(' | ')})`);
    const texts = allSentTexts(calls);
    for (const txt of texts) assert.doesNotMatch(txt, /M4\./, 'no raw M4 token in failure text');
});

// ---------------------------------------------------------------------------
// §4 — audio logAttempt: old line unchanged + new structured line
// ---------------------------------------------------------------------------
test('V75/1.7: .play resolveAudio — old [MEDIA] attempt line kept AND structured line emitted', async (t) => {
    mediaResolve.clearMediaResolveCaches();
    const AUDIO_URL = 'https://cdn.example.com/audio.mp3';
    const fetchImpl = async (url) => {
        const u = String(url);
        if (u.includes('/v1/downloads')) {
            return { ok: true, status: 200, headers: { get: () => null }, body: { cancel: async () => {} }, json: async () => ({}) };
        }
        return {
            ok: true, status: 200,
            headers: {
                get: (h) => {
                    const k = String(h).toLowerCase();
                    if (k === 'content-type') return 'audio/mpeg';
                    if (k === 'content-length') return String(1024 * 1024);
                    return null;
                },
            },
            body: { cancel: async () => {} },
            json: async () => ({}),
        };
    };
    const failFast = (name) => async () => { throw new Error(`${name} down`); };
    const deps = {
        fetchImpl,
        samplecut: failFast('Samplecut'),
        ytdlp: failFast('YtDlp'),
        formats: async () => ({ url: AUDIO_URL, title: 'FormatAPI track', provider: 'FormatAPI' }),
        jiosaavn: failFast('JioSaavn'),
        soundcloud: failFast('SoundCloud'),
        innertube: failFast('Innertube'),
    };
    const cap = captureLogs();
    let audio = null;
    try {
        audio = await mediaResolve.resolveAudio('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { title: 'Paisa', deps });
    } finally { cap.restore(); }
    assert.equal(audio.kind, 'url');
    assert.equal(audio.provider, 'FormatAPI');
    // Old line: exact PIPE/7 shape, still there.
    assert.ok(cap.lines.some((l) => OLD_ATTEMPT.test(l)), 'old [MEDIA] attempt line kept');
    // New structured lines: failures carry size=-, success carries 1.0MB.
    const lines = structuredLines(cap.lines);
    assert.ok(lines.some((l) => /cmd=\.play provider=FormatAPI req=- ffprobe=- size=1\.0MB edits=- ms=\d+$/.test(l)),
        `structured success line (got: ${lines.join(' | ')})`);
    assert.ok(lines.some((l) => /cmd=\.play provider=Samplecut .* size=- /.test(l)), 'failed Samplecut attempt logged with size=-');
    assert.ok(lines.some((l) => /cmd=\.play provider=YtDlp .* size=- /.test(l)), 'failed YtDlp attempt logged with size=-');
    for (const l of lines) assert.ok(!/undefined|NaN/.test(l), 'no invented values');
});
