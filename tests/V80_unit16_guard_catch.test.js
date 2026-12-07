'use strict';
/**
 * v8.0 U16 A1.7 — deliver-from-catch (tests/V80_unit16_guard_catch.test.js).
 *
 * The U15 send-guard runs only AFTER the fetch returns. A fetch that
 * THROWS (axios CanceledError when the lease signal aborts) skips it —
 * and so does a post-guard throw (the SEND itself aborting, or a card /
 * thumbnail step throwing after the file is complete). Live Banjaara
 * 2026-12-03: JioSaavn OK, then "[PLAY] Failed: canceled" 3ms later —
 * the file was COMPLETE on disk and was thrown away.
 *
 * What this pins:
 *  (a) .play — fetch returns a complete file, the FIRST audio send
 *      throws CanceledError → the catch delivers it late (exactly 2
 *      audio sends), log "delivering late (from catch)" + "[PLAY] Sent
 *      (late, from catch)".
 *  (b) .video — same shape on the DOC branch (the video-card send
 *      swallows its own error via .catch(() => null), so the DOC branch
 *      is the abort-through-send path): 2 document sends, "[VIDEO]
 *      Sent (late, from catch)".
 *  (c) .apk — stub engine returns a REAL temp file, the FIRST document
 *      send throws CanceledError → 2 document sends + "[apk] delivering
 *      late (from catch)".
 *  (d) abort-with-no-file fails honestly (.play: fetch returns a missing
 *      filePath + send throws → NO late delivery, failure message sent,
 *      no "delivering late" line).
 *  (e) thumbnail-abort does not kill delivery (.play: buttonEngine.
 *      fetchThumbnailBuffer throws CanceledError → wrapped → null →
 *      audio still sent once, no failure).
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. All JIDs are
 * fake (1234567890-style test domains). The CanceledError is thrown by
 * the mock sock itself (NOT 'Connection Closed' — that one IS in
 * sendPlayFileWithRetry's retry family and would be retried internally,
 * never reaching the catch).
 */

// Test-isolated media dir (never touch the real data/).
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
// v8.0 U15 — CI fix: the scratch lives under the REPO ROOT (same M4
// precedent as tests/V80_unit14_live_test_fixes.test.js). os.homedir()
// + 'workspace' exists ONLY on this VM.
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v80-u16-test-tmp-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

// ── ffmpeg passthrough stub (same as the U14 file) ───────────────────────
// Installed BEFORE requiring audioEngine: only probeAudio is replaced
// (files containing 'LOW47' probe at 47kbps, every other file at 128kbps).
const FFMPEG_PATH = require.resolve('../lib/media/ffmpeg');
const realFfmpeg = require(FFMPEG_PATH);
function probeAudioStub(file) {
    try {
        const buf = fs.readFileSync(file);
        if (buf.includes(Buffer.from('LOW47'))) return Promise.resolve({ bitrateKbps: 47, durationSec: 187 });
        return Promise.resolve({ bitrateKbps: 128, durationSec: 187 });
    } catch {
        return Promise.resolve({ bitrateKbps: 0, durationSec: 0 });
    }
}
require.cache[FFMPEG_PATH] = {
    id: FFMPEG_PATH, filename: FFMPEG_PATH, loaded: true,
    exports: { ...realFfmpeg, probeAudio: probeAudioStub },
};

const mediaTimeout = require('../lib/mediaTimeout');
const videoCommand = require('../commands/video');
const playCommand = require('../commands/play');

function captureConsole() {
    const lines = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    console.warn = (...a) => { lines.push(a.map(String).join(' ')); };
    console.error = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; console.warn = origWarn; console.error = origErr; } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond, label, timeoutMs = 5000) {
    const start = Date.now();
    for (;;) {
        if (cond()) return;
        if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for: ${label}`);
        await sleep(10);
    }
}

// Minimal valid JPEG (SOI + JFIF + filler, 412 bytes).
function fakeJpeg(size = 412) {
    const head = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x11)]);
}
const JPEG = fakeJpeg();

// globalThis.fetch stub: `map` matches URL substrings → response.
const origFetch = globalThis.fetch;
function stubFetch(map) {
    globalThis.fetch = async (url) => {
        for (const [needle, res] of Object.entries(map)) {
            if (String(url).includes(needle)) {
                const body = res.body || JPEG;
                return {
                    ok: res.ok !== false,
                    status: res.status || 200,
                    headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? (res.contentType || 'image/jpeg') : null) },
                    arrayBuffer: async () => {
                        const b = Buffer.from(body);
                        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
                    },
                };
            }
        }
        return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    };
}

test.afterEach(() => {
    globalThis.fetch = origFetch;
    try { videoCommand._clearTestDeps(); } catch {}
    try { playCommand._clearTestDeps(); } catch {}
});
test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// A real audio file on disk (fake MP3 bytes — never decoded here).
const dummyMp3 = path.join(TMP_ROOT, 'dummy.mp3');
fs.writeFileSync(dummyMp3, Buffer.concat([Buffer.from('ID3'), Buffer.alloc(12340, 0x41)]));
// A real video file on disk (fake MP4 bytes — never decoded here).
const dummyMp4 = path.join(TMP_ROOT, 'dummy.mp4');
fs.writeFileSync(dummyMp4, Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.alloc(8000000 - 8, 0x42)]));
const missingMp3 = path.join(TMP_ROOT, 'missing.mp3');

// ── mock sock: `cancelOnce` throws ONE axios-style CanceledError ─────────
// on the first media send (audio/document/video via sendMessage, or any
// relayMessage call — the video-card path). Text/progress/delete/react
// sends are never touched. 'canceled' is NOT in sendPlayFileWithRetry's
// retry family (SEND_RETRYABLE_RX), so it propagates to the outer catch.
function canceledError() {
    const e = new Error('canceled');
    e.name = 'CanceledError';
    e.code = 'ERR_CANCELED';
    return e;
}
function mockSock(fail = {}) {
    const calls = [];
    let n = 0;
    let cancelLeft = fail.cancelOnce ? 1 : 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        ws: { readyState: 1 },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            const entry = { chatId, content, opts, id, resultKey: { id, remoteJid: chatId, fromMe: true }, failed: false };
            calls.push(entry);
            if (content && (content.audio || content.document || content.video) && cancelLeft > 0) {
                cancelLeft -= 1;
                entry.failed = true;
                throw canceledError();
            }
            return { key: entry.resultKey };
        },
        relayMessage: async (chatId, message, opts) => {
            const entry = { chatId, content: { relayed: true, message }, opts, id: `relay-${++n}`, resultKey: { id: `relay-${n}` }, failed: false };
            calls.push(entry);
            if (cancelLeft > 0) {
                cancelLeft -= 1;
                entry.failed = true;
                throw canceledError();
            }
            return { key: entry.resultKey };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u16-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u16-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

// ── gated stubs (U14 harness pattern, no lease needed here) ──────────────
function makeGatedPlayStubs({ filePath = dummyMp3, thumbThrows = false } = {}) {
    const fetchCalls = [];
    const gates = new Map();
    const gateFor = (query) => {
        if (!gates.has(query)) {
            let release;
            const promise = new Promise((r) => { release = r; });
            gates.set(query, { promise, release });
        }
        return gates.get(query);
    };
    const cards = [];
    let cleanupCalled = 0;
    return {
        fetchCalls, gates, gateFor, cards,
        get cleanupCalled() { return cleanupCalled; },
        deps: {
            mediaResolve: {
                searchYouTube: async (query) => {
                    return [{ url: `https://www.youtube.com/watch?v=stub-${query.length}`, title: query, timestamp: '3:00', views: '1', author: 'Tester', thumbnail: 'https://i.ytimg.com/vi/stub-6/hqdefault.jpg' }];
                },
                normalizeSearchItem: (v) => v,
                formatResolveError: () => 'test error',
            },
            audioEngine: {
                fetchAudio: async ({ url, query }) => {
                    fetchCalls.push({ url, query });
                    await gateFor(query).promise;
                    return { filePath, sizeBytes: 12345, mime: 'audio/mpeg', provider: 'Stub', title: query, cleanupFile: async () => { cleanupCalled += 1; } };
                },
                toVoiceNote: async () => ({ ok: true, filePath: dummyMp3, seconds: 180, cleanupFile: async () => {} }),
            },
            buttonEngine: {
                fetchHdThumbnailBuffer: async () => JPEG,
                fetchThumbnailBuffer: async () => {
                    if (thumbThrows) throw canceledError();
                    return JPEG;
                },
                buildRichAdReply: () => ({ externalAdReply: { title: 'x' } }),
                sendInteractiveCard: async (sock, chatId, card) => {
                    cards.push(card);
                    return { key: { id: 'card-1' } };
                },
            },
            getLiveSock: () => null,
            sleepMs: () => Promise.resolve(),
        },
    };
}

function makeGatedVideoStubs({ filePath = dummyMp4, kind = 'document' } = {}) {
    const fetchCalls = [];
    const gates = new Map();
    const gateFor = (title) => {
        if (!gates.has(title)) {
            let release;
            const promise = new Promise((r) => { release = r; });
            gates.set(title, { promise, release });
        }
        return gates.get(title);
    };
    let cleanupCalled = 0;
    return {
        fetchCalls, gates, gateFor,
        get cleanupCalled() { return cleanupCalled; },
        deps: {
            searchPreview: async (query) => ({
                url: 'https://www.youtube.com/watch?v=stubvideo', id: 'stubvideo',
                title: query, timestamp: '4:32', views: '45.2M', ago: '', author: 'Tester',
                thumbnail: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg', uploadDate: '01 Dec 2026',
            }),
            fetchFormats: async () => ({
                title: 'Stub Video', uploadDate: '01 Dec 2026', durationSec: 272,
                formats: [{ formatId: '18', quality: '360p', height: 360, ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', hasAudio: true, filesize: 8000000, sizeText: '7.6 MB' }],
            }),
            videoEngine: {
                fetchVideo: async ({ title }) => {
                    fetchCalls.push(title);
                    await gateFor(title).promise;
                    return { kind, filePath, sizeBytes: 8000000, mime: 'video/mp4', provider: 'Stub', title, quality: '360p', remuxed: false, cacheHit: false, cleanupFile: async () => { cleanupCalled += 1; } };
                },
            },
        },
    };
}

// ─────────────────────────────────────────────────────────────────────
// (a) .play — complete file + CanceledError on the first audio send
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-GC1: .play deliver-from-catch — complete file + send throws CanceledError → delivered late (2 audio sends)', async () => {
    const stubs = makeGatedPlayStubs();
    playCommand._setTestDeps(stubs.deps);
    const chatId = 'u16-gc1@test';
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock({ cancelOnce: true });
        const job = playCommand(sock, chatId, mockMessage('.play Song A', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.some((f) => f.query === 'Song A'), 'fetchAudio started');
        stubs.gateFor('Song A').release();
        await job;
        const audioSends = calls.filter((c) => c.content && (c.content.audio || c.content.document));
        assert.equal(audioSends.length, 2, 'first send throws, catch delivers late — exactly 2 audio sends');
        assert.equal(audioSends.filter((c) => c.failed).length, 1, 'exactly one failed send');
        assert.equal(stubs.cards.length, 1, 'final card still sent (the first send happened after the card)');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally (after the late send)');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] delivering late (from catch)')), 'catch logged the late delivery');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] Sent (late, from catch)')), 'late send logged');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] Failed:') && l.includes('canceled') && l.includes('phase=send')), 'catch logged the abort + phase');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (b) .video — same shape on the DOC branch
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-GC2: .video deliver-from-catch — complete file + send throws CanceledError → minimal DOC delivered late (2 document sends)', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeGatedVideoStubs({ kind: 'document' });
    videoCommand._setTestDeps(stubs.deps);
    const chatId = 'u16-gc2@test';
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock({ cancelOnce: true });
        const job = videoCommand(sock, chatId, mockMessage('.video Banjaara', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'fetchVideo started');
        stubs.gateFor('Banjaara').release();
        await job;
        const docSends = calls.filter((c) => c.content && c.content.document);
        assert.equal(docSends.length, 2, 'first document send throws, catch delivers late — exactly 2 document sends');
        assert.equal(docSends.filter((c) => c.failed).length, 1, 'exactly one failed send');
        assert.ok(String(docSends[1].content.caption || '').startsWith('🎬 Banjaara'), 'late delivery uses the minimal plain caption');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally (after the late send)');
        assert.ok(cap.lines.some((l) => l.includes('[VIDEO] delivering late (from catch)')), 'catch logged the late delivery');
        assert.ok(cap.lines.some((l) => l.includes('[VIDEO] Sent (late, from catch)')), 'late send logged');
        assert.ok(cap.lines.some((l) => l.includes('[VIDEO] Failed:') && l.includes('canceled') && l.includes('phase=send')), 'catch logged the abort + phase');
    } finally {
        cap.restore();
        videoCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (c) .apk — stub engine returns a REAL temp file, first doc send throws
// ─────────────────────────────────────────────────────────────────────

let axios;
try {
    axios = require('axios');
} catch {
    console.log('[v80-u16-guard-catch] skip: axios not installed');
    process.exit(0);
}
const APK_PATH = require.resolve('../commands/apk');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');
const CHAT = '8801999999999@s.whatsapp.net';

const realApkPath = path.join(TMP_ROOT, 'real.apk');
fs.writeFileSync(realApkPath, Buffer.concat([Buffer.from([0x50, 0x4B, 0x03, 0x04]), Buffer.alloc(12340, 0x43)]));
const REAL_APK_SIZE = fs.statSync(realApkPath).size;

function aptoideHit(pkg, name = 'App') {
    return { data: { datalist: { list: [{ name, package: pkg, file: { path: 'https://cdn.example/app.apk', vername: '1.0.0', filesize: REAL_APK_SIZE }, stats: { downloads: 100 } }] } } };
}
function stubApkEngineRealFile() {
    return {
        tierFor: (s) => {
            if (s <= 0) return 1;
            if (s <= 450 * 1024 * 1024) return 1;
            if (s <= 1800 * 1024 * 1024) return 2;
            return 3;
        },
        preflightHead: async () => ({
            sizeBytes: REAL_APK_SIZE,
            contentType: 'application/vnd.android.package-archive',
            finalUrl: 'https://cdn.example/wa.apk',
        }),
        downloadApk: async ({ onProgress } = {}) => {
            if (typeof onProgress === 'function') {
                onProgress(Math.floor(REAL_APK_SIZE * 0.3), REAL_APK_SIZE);
                onProgress(REAL_APK_SIZE, REAL_APK_SIZE);
            }
            return {
                diskPath: realApkPath,
                sizeBytes: REAL_APK_SIZE,
                tier: 1,
                contentType: 'application/vnd.android.package-archive',
                cleanupFile: () => {},
            };
        },
        progressBar: (r, t) => `progress ${r}/${t}`,
        fmtSize(n) {
            n = Number(n) || 0;
            if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
            return `${n} B`;
        },
        fmtSizeDecimal(n) {
            n = Number(n) || 0;
            if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
            if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
            if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
            return `${n} B`;
        },
        detectObb: () => null,
    };
}
function stubAnimator() {
    return {
        message: { key: { id: 'anim-1' } },
        key: { id: 'anim-1' },
        startAuto() {},
        async finish() {},
        async fail() {},
        stop() {},
    };
}
function loadApkRealFile() {
    delete require.cache[APK_PATH];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: { createLiveAnimator: async () => stubAnimator() } };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngineRealFile() };
    return require('../commands/apk');
}
function fakeApkMsg(text) {
    return { key: { remoteJid: CHAT, fromMe: false, id: 'm1' }, message: { conversation: text } };
}

test('V80/U16-GC3: .apk deliver-from-catch — complete file + send throws CanceledError → delivered late (2 document sends)', async () => {
    const apkCmd = loadApkRealFile();
    const origAxiosGet = axios.get;
    axios.get = async () => aptoideHit('com.whatsapp', 'WhatsApp');
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock({ cancelOnce: true });
        // NOTE: apkCommand returns undefined by design (it never returns
        // deliverApk's result — V5 tests never assert it either); the
        // delivery is proven by the document sends + log lines below.
        await apkCmd(sock, CHAT, fakeApkMsg('.apk whatsapp'), 'whatsapp');
        const docSends = calls.filter((c) => c.content && c.content.document);
        assert.equal(docSends.length, 2, 'first document send throws, catch delivers late — exactly 2 document sends');
        assert.equal(docSends.filter((c) => c.failed).length, 1, 'exactly one failed send');
        assert.ok(cap.lines.some((l) => l.includes('[apk] delivering late (from catch)')), 'catch logged the late delivery');
        assert.ok(cap.lines.some((l) => l.includes('[apk] document sent (late, from catch)')), 'late send logged');
    } finally {
        cap.restore();
        axios.get = origAxiosGet;
    }
});

// ─────────────────────────────────────────────────────────────────────
// (d) abort-with-no-file fails honestly (.play)
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-GC4: .play deliver-from-catch — file MISSING on disk + send throws → NO late delivery, honest failure', async () => {
    const stubs = makeGatedPlayStubs({ filePath: missingMp3 });
    playCommand._setTestDeps(stubs.deps);
    const chatId = 'u16-gc4@test';
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock({ cancelOnce: true });
        const job = playCommand(sock, chatId, mockMessage('.play Song A', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.some((f) => f.query === 'Song A'), 'fetchAudio started');
        stubs.gateFor('Song A').release();
        await job;
        const audioSends = calls.filter((c) => c.content && (c.content.audio || c.content.document));
        assert.equal(audioSends.length, 1, 'only the first (failed) send — no late delivery without a file');
        assert.equal(audioSends.filter((c) => c.failed).length, 1, 'the one send failed');
        assert.ok(!cap.lines.some((l) => l.includes('delivering late (from catch)')), 'no late delivery without a file');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] Failed:') && l.includes('canceled')), 'the failure is logged');
        // The honest failure message reaches the user (not a silent drop)
        // — via tracker.fail (edit-in-place on the progress card). The
        // stubbed mediaResolve.formatResolveError returns the literal
        // 'test error' (U14 harness stub); in production the text is
        // '❌ *গান ডাউনলোড করা যায়নি* …' (play.js catch, same code path).
        const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
        assert.ok(texts.some((t) => t.includes('test error')), 'honest failure text sent');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (e) thumbnail-abort does not kill delivery (.play)
// ─────────────────────────────────────────────────────────────────────

test('V80/U16-GC5: .play thumbnail-abort — fetchThumbnailBuffer throws CanceledError → wrapped to null, audio still sent once', async () => {
    const stubs = makeGatedPlayStubs({ thumbThrows: true });
    playCommand._setTestDeps(stubs.deps);
    const chatId = 'u16-gc5@test';
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = playCommand(sock, chatId, mockMessage('.play Song A', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.some((f) => f.query === 'Song A'), 'fetchAudio started');
        stubs.gateFor('Song A').release();
        await job;
        const audioSends = calls.filter((c) => c.content && (c.content.audio || c.content.document));
        assert.equal(audioSends.length, 1, 'audio sent exactly once despite the thumbnail abort');
        assert.equal(stubs.cards.length, 1, 'final card still sent');
        assert.ok(!cap.lines.some((l) => l.includes('delivering late (from catch)')), 'no late delivery — the send itself succeeded');
        assert.ok(!cap.lines.some((l) => l.includes('[PLAY] Failed:')), 'no failure logged');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});
