'use strict';
/**
 * v8.0 U14 — live-test fixes (tests/V80_unit14_live_test_fixes.test.js).
 *
 * What this pins (live 2026-12-03, Humayra-chat screenshots + Railway logs):
 *  (item 1) settings "2 on" pending-key canonicalization — lives in
 *      tests/V80_unit7_settings.test.js (U14/1–U14/5) + S7 (C-16 pin
 *      re-derived); not repeated here.
 *  (item 2) SEND-GUARD (U15 redesign — Prime 2026-12-03): the guard no
 *      longer drops on lease-abort alone — a COMPLETE file on disk is
 *      ALWAYS delivered late (live: 65s timeout, DOC arrived 22s later
 *      with the file 100% done; U14's guard threw that finished file
 *      away). Only a missing/empty file is dropped. The execMod
 *      timeout message is a STATUS now ("taking a little longer, the
 *      file is coming"), never a failure.
 *  (item 3) VIDEO BUDGET TIER: video 300s, play/apk 200s — verified:
 *      the 200s media cap NEVER reached play/video (early dispatch gave
 *      no timeoutMs → 65s HEAVY fallback; the enqueue detector missed
 *      HMX1-signed button taps, which carry no literal 'M4.').
 *  (item 4) PROGRESS TOTAL never shrinks on tick() + setFinalTotal(sizeBytes)
 *      (v8.0 U16 A5: tick still never shrinks; setFinalTotal MAY decrease —
 *      the real final size is the truth).
 *  (item 5) COMPACT-CARD THUMB: the .video compact card carries the real
 *      video thumbnail (was: brand banner fallback).
 *  (item 6) AUDIO BITRATE GATE: <64kbps → one retry without that provider;
 *      cached low-bitrate files are not served; [PLAY] Sent logs bitrate.
 *  (item 7) NORMALIZED ARGS: the router's 4th args are the query
 *      (`.paly paisa` → 'paisa', not the raw '.paly paisa').
 *  (item 8) .play final card: console.warn when cardThumb is null.
 *  (item 9) MUSIC LINK-PREVIEW: the real thumbnail (never the brand
 *      banner) — buildRichAdReply no longer substitutes the cached banner.
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. The ffprobe
 * test skips where ffprobe is absent (the GitHub runner has none).
 * All JIDs are fake (1234567890-style test domains).
 */

// Test-isolated media dir + token store (never touch the real data/).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
// v8.0 U15 — CI fix: the scratch lives under the REPO ROOT (same M4
// precedent: tests/M4_media_v4.test.js:28-30). The old path joined
// os.homedir() + 'workspace', which exists ONLY on this VM — on the
// GitHub runner os.homedir() is /home/runner with no `workspace`
// subdir, so mkdtempSync threw ENOENT at require time and the whole
// suite exited 1 (run 47087783454). The repo root exists on every
// machine and is real disk, not tmpfs, so the governor accepts it;
// it is removed in after() below.
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v80-u14-test-tmp-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

// ── ffmpeg passthrough stub (probeAudio overridden per-test-file) ────────
// Installed BEFORE requiring audioEngine (which requires ./ffmpeg): the
// real module is kept whole, only probeAudio is replaced by a
// content-marker stub (files containing 'LOW47' probe at 47kbps, every
// other file at 128kbps) — so the bitrate gate can be tested without a
// real encoder. The real module is kept for the probeAudio truth test.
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
const progressEngine = require('../lib/ui/progressEngine');
const { createProgressTracker, createThumbTracker } = progressEngine;
const thumbProgress = require('../lib/ui/thumbProgress');
const videoCommand = require('../commands/video');
const playCommand = require('../commands/play');
const main = require('../main');
const buttonEngine = require('../lib/buttonEngine');
const audioEngine = require('../lib/media/audioEngine');
const governor = require('../lib/media/resourceGovernor');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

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

// Minimal valid JPEG (SOI + JFIF + filler, 412 bytes) — passes
// isValidImageBuffer (magic check, ≥200 bytes).
function fakeJpeg(size = 412) {
    const head = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x11)]);
}
const JPEG = fakeJpeg();
const JPEG_SHA256_B64 = crypto.createHash('sha256').update(JPEG).digest('base64');

// globalThis.fetch stub: `map` matches URL substrings → response.
// Unmatched URLs 404. Restored after every test via test.afterEach.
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

function mockSock(order, fail = {}) {
    const calls = [];
    let n = 0;
    let deleteFailsLeft = fail.deleteOnce ? 1 : 0;
    let audioFailsLeft = fail.audioOnce ? 1 : 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        ws: { readyState: fail.wsDead ? 3 : 1 },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            const entry = { chatId, content, opts, id, resultKey: { id, remoteJid: chatId, fromMe: true }, failed: false };
            calls.push(entry);
            if (order) order.push({ type: 'send', entry });
            if (content && content.delete && deleteFailsLeft > 0) {
                deleteFailsLeft -= 1;
                entry.failed = true;
                throw new Error('delete failed once');
            }
            if ((content && (content.audio || content.document)) && audioFailsLeft > 0) {
                audioFailsLeft -= 1;
                entry.failed = true;
                throw new Error('Connection Closed');
            }
            return { key: entry.resultKey };
        },
        relayMessage: async (chatId, message, opts) => {
            const entry = { chatId, content: { relayed: true, message }, opts, id: `relay-${++n}`, resultKey: { id: `relay-${n}` }, failed: false };
            calls.push(entry);
            if (order) order.push({ type: 'relay', entry });
            return { key: entry.resultKey };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u14-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u14-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

// ─────────────────────────────────────────────────────────────────────
// (item 3) VIDEO BUDGET TIER
// ─────────────────────────────────────────────────────────────────────

test('V80/U14-T1: tiered budgets — video 300s, play/apk/sgit 200s, non-media undefined', () => {
    assert.equal(mediaTimeout.MEDIA_VIDEO_TIMEOUT_MS, 300000, 'video tier is 300s');
    assert.equal(mediaTimeout.MEDIA_PIPELINE_TIMEOUT_MS, 200000, '200s fallback unchanged (V5/QTO-4 pin)');
    for (const cmd of ['video', 'vd', 'yt', 'ytmp4']) {
        assert.equal(mediaTimeout.mediaTimeoutForCommand(cmd), 300000, `.${cmd} gets 300s`);
    }
    for (const cmd of ['play', 'pl', 'ytmp3', 'song', 'apk', 'sgit', 'sg']) {
        assert.equal(mediaTimeout.mediaTimeoutForCommand(cmd), 200000, `.${cmd} stays 200s`);
    }
    for (const cmd of ['ping', 'menu', 'alive', 'sticker', 'settings', '']) {
        assert.equal(mediaTimeout.mediaTimeoutForCommand(cmd), undefined, `.${cmd || '(empty)'} gets no media budget`);
    }
});

function hmx1(id) {
    const payload = Buffer.from(JSON.stringify({ id, exp: Date.now() + 60000, jid: '', t: '', n: 'abcdef' }))
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `HMX1.${payload}.deadbeefdeadbeefdeadbeef`;
}

test('V80/U14-T2: detector — HMX1-signed button taps resolve to the right tier (the live 65s hole)', () => {
    // A .video button tap arrives as an interactiveResponseMessage whose
    // paramsJson carries the HMX1 token — the payload's id is the real
    // command ('.video 360p M4.…'), NOT the literal string 'M4.'.
    const videoTap = { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: hmx1('.video 360p M4.0123456789abcdef') }) } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(videoTap), 300000, 'HMX1 .video tap gets 300s');
    assert.equal(mediaTimeout.isMediaPipelineMessage(videoTap), true, 'HMX1 .video tap is a media job');
    const playTap = { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: hmx1('.play M4.0123456789abcdef') }) } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(playTap), 200000, 'HMX1 .play tap gets 200s');
    const apkTap = { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: hmx1('.apk magisk') }) } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(apkTap), 200000, 'HMX1 .apk tap gets 200s');
    // A generic HMX1 token is still NOT proof of a media job (V5/QTO-7).
    const genericTap = { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'HMX1.abcdef' }) } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(genericTap), undefined, 'malformed HMX1 payload → no budget');
    assert.equal(mediaTimeout.isMediaPipelineMessage(genericTap), false);
    const settingsTap = { message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: hmx1('settings:theme') }) } } } };
    assert.equal(mediaTimeout.mediaTimeoutForMessage(settingsTap), undefined, 'HMX1 settings tap is not media');
    assert.equal(mediaTimeout.isMediaPipelineMessage(settingsTap), false);
});

test('V80/U14-T3: detector — text commands keep their tier; plain M4 ids keep the 200s default', () => {
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.video Banjaara' } }), 300000);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.play paisa' } }), 200000);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.apk magisk' } }), 200000);
    assert.equal(mediaTimeout.mediaTimeoutForMessage({ message: { conversation: '.ping' } }), undefined);
    assert.equal(mediaTimeout.isMediaPipelineMessage({ message: { conversation: '.ping' } }), false);
    assert.equal(
        mediaTimeout.mediaTimeoutForMessage({ message: { buttonsResponseMessage: { selectedButtonId: 'M4.9f2c41ab77d0e3f1' } } }),
        200000,
        'bare M4 id (no command inside) keeps the 200s default'
    );
});

test('V80/U14-T4: main.js wires the tier at BOTH 65s caps (static — same pattern as S7 wiring tests)', () => {
    assert.ok(MAIN_SRC.includes("timeoutMs: mediaTimeoutFor('play')"), 'early dispatch passes the play tier to execMod');
    assert.ok(MAIN_SRC.includes("timeoutMs: mediaTimeoutFor('video')"), 'early dispatch + .dl pass the video tier to execMod');
    assert.ok(MAIN_SRC.includes('mediaTimeoutForMessage(msg)'), 'enqueue site uses the tiered per-message budget');
    assert.ok(MAIN_SRC.includes('mediaTimeoutForCommand'), 'main.js mediaTimeoutFor delegates to the tier helper');
});

// ─────────────────────────────────────────────────────────────────────
// (item 4) PROGRESS TOTAL never shrinks + setFinalTotal
// ─────────────────────────────────────────────────────────────────────

test('V80/U14-P1: text tracker tick — total never shrinks, received clamps to total', async () => {
    const { sock } = mockSock();
    const tracker = createProgressTracker(sock, 'u14-p1@test', { title: 'x' });
    await tracker.start('download');
    // Stream 1 (video): 50 MB of 121.4 MB.
    await tracker.tick(50000000, 121400000);
    assert.equal(tracker.total, 121400000, 'total from the first stream');
    assert.equal(tracker.received, 50000000);
    // Stream 2 (audio) reports its own smaller total — the card must NOT
    // drop to it (live bug: 100% at 35.9 MB while the file was 121.4 MB).
    await tracker.tick(60000000, 35900000);
    assert.equal(tracker.total, 121400000, 'total never shrinks to the second stream total');
    assert.equal(tracker.received, 60000000, 'received keeps growing');
    // Received past the total clamps (never >100% on the bar).
    await tracker.tick(130000000, 35900000);
    assert.equal(tracker.total, 121400000, 'total still the max');
    assert.equal(tracker.received, 121400000, 'received clamps to total');
    await tracker.finish();
});

test('V80/U14-P2: thumb tracker tick — same never-shrinks rule', async () => {
    const { sock } = mockSock();
    const tracker = createThumbTracker(sock, 'u14-p2@test', { title: 'x', thumbnail: JPEG });
    await tracker.start('download');
    await tracker.tick(50000000, 121400000);
    await tracker.tick(60000000, 35900000);
    assert.equal(tracker.total, 121400000, 'total never shrinks');
    await tracker.tick(130000000, 35900000);
    assert.equal(tracker.received, 121400000, 'received clamps to total');
    await tracker.finish();
});

test('V80/U14-P3: setFinalTotal — the engine result is the truth (both trackers)', async () => {
    const { sock } = mockSock();
    const text = createProgressTracker(sock, 'u14-p3a@test', { title: 'x' });
    await text.start('download');
    await text.tick(10000000, 35900000);
    assert.equal(text.setFinalTotal(121400000), true, 'final total accepted');
    assert.equal(text.total, 121400000, 'total raised to the real file size');
    // v8.0 U16 A5 — setFinalTotal MAY decrease: the real final size is
    // the truth (the 54.4MB video whose progress said 15.6MB). tick()
    // still never shrinks (P1/P2 pin that); only the FINAL total may.
    assert.equal(text.setFinalTotal(5000000), true, 'final total may decrease to the real size');
    assert.equal(text.total, 5000000, 'setFinalTotal sets the real final total');
    assert.equal(text.setFinalTotal(0), false, 'zero is not a total');
    assert.equal(text.setFinalTotal(-5), false, 'negative is not a total');
    await text.finish();
    assert.equal(text.setFinalTotal(200000000), false, 'done tracker refuses');

    const { sock: sock2 } = mockSock();
    const thumb = createThumbTracker(sock2, 'u14-p3b@test', { title: 'x', thumbnail: JPEG });
    await thumb.start('download');
    await thumb.tick(10000000, 35900000);
    assert.equal(thumb.setFinalTotal(121400000), true);
    assert.equal(thumb.total, 121400000);
    await thumb.finish();
});

test('V80/U14-P4: thumb-first wrapper forwards setFinalTotal to the active tracker', async () => {
    const { sock } = mockSock();
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u14-p4@test', { title: 'x' });
    await tracker.start('download', {
        thumbFirst: {
            meta: { title: 'x', channel: '', duration: '', views: '' },
            thumbPromise: Promise.resolve(JPEG),
        },
    });
    await tracker.tick(10000000, 35900000);
    assert.equal(tracker.total, 35900000, 'wrapper total follows the active tracker');
    assert.equal(await tracker.setFinalTotal(121400000), true, 'wrapper forwards setFinalTotal');
    assert.equal(tracker.total, 121400000, 'wrapper total is the final size');
    await tracker.finish();
});

// ─────────────────────────────────────────────────────────────────────
// (item 2) SEND-GUARD — U15 redesign: a complete file on disk ALWAYS
// delivers late, even after the lease aborted; only a missing/empty
// file is dropped (the fetch throwing is the other drop path, and the
// command catch then sends the failure — video: 360p tip).
// ─────────────────────────────────────────────────────────────────────

const dummyMp4 = path.join(TMP_ROOT, 'dummy.mp4');
fs.writeFileSync(dummyMp4, Buffer.alloc(2048, 0x42));
const dummyMp3 = path.join(TMP_ROOT, 'dummy.mp3');
fs.writeFileSync(dummyMp3, Buffer.from('ID3' + 'x'.repeat(5000)));
const dummyOpus = path.join(TMP_ROOT, 'dummy.opus');
fs.writeFileSync(dummyOpus, Buffer.from('OpusHead' + 'x'.repeat(5000)));
// v8.0 U15 — 0-byte file: exists, but incomplete — the guard must drop it.
const emptyMp3 = path.join(TMP_ROOT, 'empty.mp3');
fs.writeFileSync(emptyMp3, Buffer.alloc(0));
// v8.0 U15 — a path that never exists on disk (missing-file drop case).
const missingMp4 = path.join(TMP_ROOT, 'missing.mp4');
const missingMp3 = path.join(TMP_ROOT, 'missing.mp3');
const missingApk = path.join(TMP_ROOT, 'missing.apk');

function makeGatedVideoStubs({ filePath = dummyMp4 } = {}) {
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
                    return { kind: 'video', filePath, sizeBytes: 8000000, mime: 'video/mp4', provider: 'Stub', title, quality: '360p', remuxed: false, cacheHit: false, cleanupFile: async () => { cleanupCalled += 1; } };
                },
            },
        },
    };
}

test('V80/U14-G1: .video send-guard (U15) — lease aborted but file COMPLETE on disk → delivered late, temp cleaned, progress card gone', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeGatedVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    const chatId = 'u14-g1@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 300000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, chatId, mockMessage('.video Banjaara', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'fetchVideo started (signal captured)');
        // The execMod timeout fires here in production (abortJobLease):
        // the download already finished, fetchVideo returns a COMPLETE
        // file — U15: the guard delivers it late instead of dropping it
        // (live Banjaara: 65s timeout, DOC arrived 22s later, 100% done).
        lease.abort('exec-timeout');
        stubs.gateFor('Banjaara').release();
        await job;
        const delivered = calls.some((c) => c.content && (c.content.video || c.content.document || c.content.relayed));
        assert.ok(delivered, 'complete file is delivered late despite the abort');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally (after the send)');
        const deletes = calls.filter((c) => c.content && c.content.delete);
        assert.equal(deletes.length, 1, 'the progress card is removed by the in-place swap (no stale card)');
        assert.ok(cap.lines.some((l) => l.includes('[VIDEO] send-guard') && l.includes('delivering late')), 'guard logged the late delivery');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        videoCommand._clearTestDeps();
    }
});

test('V80/U14-G4: .video send-guard (U15) — lease aborted + file MISSING on disk → NO delivery, temp cleaned, progress card gone', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeGatedVideoStubs({ filePath: missingMp4 });
    videoCommand._setTestDeps(stubs.deps);
    const chatId = 'u14-g4@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 300000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, chatId, mockMessage('.video Banjaara', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'fetchVideo started (signal captured)');
        // fetch returns a result, but the file is not on disk (the
        // download died mid-flight) — the guard drops the delivery.
        lease.abort('exec-timeout');
        stubs.gateFor('Banjaara').release();
        await job;
        const videoSends = calls.filter((c) => c.content && (c.content.video || c.content.document));
        const relaySends = calls.filter((c) => c.content && c.content.relayed);
        assert.equal(videoSends.length, 0, 'no video/document sent — the file is missing');
        assert.equal(relaySends.length, 0, 'no interactive card sent after the drop');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally');
        const deletes = calls.filter((c) => c.content && c.content.delete);
        assert.equal(deletes.length, 1, 'the progress card is removed by finally (no stale card)');
        assert.ok(cap.lines.some((l) => l.includes('[VIDEO] send-guard') && l.includes('missing/incomplete')), 'guard logged the drop');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        videoCommand._clearTestDeps();
    }
});

function makeGatedPlayStubs({ filePath = dummyMp3 } = {}) {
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
                toVoiceNote: async () => ({ ok: true, filePath: dummyOpus, seconds: 180, cleanupFile: async () => {} }),
            },
            buttonEngine: {
                fetchHdThumbnailBuffer: async () => JPEG,
                fetchThumbnailBuffer: async () => JPEG,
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

test('V80/U14-G2: .play send-guard (U15) — lease aborted but file COMPLETE on disk → audio + final card delivered late', async () => {
    const stubs = makeGatedPlayStubs();
    playCommand._setTestDeps(stubs.deps);
    const chatId = 'u14-g2@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 200000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = playCommand(sock, chatId, mockMessage('.play Song A', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.some((f) => f.query === 'Song A'), 'fetchAudio started (signal captured)');
        lease.abort('exec-timeout');
        stubs.gateFor('Song A').release();
        await job;
        const audioSends = calls.filter((c) => c.content && (c.content.audio || c.content.document));
        assert.equal(audioSends.length, 1, 'complete audio is delivered late despite the abort');
        assert.equal(stubs.cards.length, 1, 'final card still sent');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally (after the send)');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] send-guard') && l.includes('delivering late')), 'guard logged the late delivery');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        playCommand._clearTestDeps();
    }
});

test('V80/U14-G5: .play send-guard (U15) — lease aborted + file EMPTY (0 bytes) on disk → NO audio, NO final card', async () => {
    const stubs = makeGatedPlayStubs({ filePath: emptyMp3 });
    playCommand._setTestDeps(stubs.deps);
    const chatId = 'u14-g5@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 200000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = playCommand(sock, chatId, mockMessage('.play Song A', { remoteJid: chatId }));
        await waitFor(() => stubs.fetchCalls.some((f) => f.query === 'Song A'), 'fetchAudio started (signal captured)');
        // fetch returns a result, but the file on disk is 0 bytes — an
        // incomplete download. The guard drops the delivery.
        lease.abort('exec-timeout');
        stubs.gateFor('Song A').release();
        await job;
        const audioSends = calls.filter((c) => c.content && (c.content.audio || c.content.document));
        assert.equal(audioSends.length, 0, 'no audio/document sent — the file is empty');
        assert.equal(stubs.cards.length, 0, 'no final card sent after the drop');
        assert.equal(stubs.cleanupCalled, 1, 'temp file cleaned up by finally');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] send-guard') && l.includes('missing/incomplete')), 'guard logged the drop');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 2) SEND-GUARD — .apk
// ─────────────────────────────────────────────────────────────────────

const APK_CMD_PATH = require.resolve('../commands/apk');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');
const APK_SOURCES_PATH = require.resolve('../lib/media/apkSources');
const APK_BE_PATH = require.resolve('../lib/buttonEngine');
const dummyApk = path.join(TMP_ROOT, 'dummy.apk');
fs.writeFileSync(dummyApk, Buffer.alloc(5000, 0x50));

function loadApkCmdForGuard({ downloadGate, onDownloadStart, diskPath = dummyApk, version = '27.0' }) {
    const saved = {};
    for (const p of [APK_CMD_PATH, APK_ENGINE_PATH, APK_SOURCES_PATH, APK_BE_PATH]) {
        saved[p] = require.cache[p] || null;
    }
    let cleanupCalled = 0;
    delete require.cache[APK_CMD_PATH];
    require.cache[APK_BE_PATH] = { id: APK_BE_PATH, filename: APK_BE_PATH, loaded: true, exports: {} };
    require.cache[APK_SOURCES_PATH] = {
        id: APK_SOURCES_PATH, filename: APK_SOURCES_PATH, loaded: true,
        exports: {
            resolveApk: async () => ({
                name: 'Magisk', version, package: 'com.topjohnwu.magisk',
                url: 'https://example.com/magisk.apk', source: 'aptoide',
                developer: 'topjohnwu', rating: 4.8, downloads: 1000000, size: 1000000,
            }),
        },
    };
    require.cache[APK_ENGINE_PATH] = {
        id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true,
        exports: {
            preflightHead: async () => ({ sizeBytes: 1000000, finalUrl: 'https://example.com/magisk.apk', acceptRanges: false }),
            tierFor: (n) => (n > 1800 * 1024 * 1024 ? 3 : n > 450 * 1024 * 1024 ? 2 : 1),
            detectObb: () => null,
            downloadApk: async () => {
                onDownloadStart();
                await downloadGate;
                return { sizeBytes: 1000000, diskPath, cleanupFile: async () => { cleanupCalled += 1; } };
            },
        },
    };
    const cmd = require(APK_CMD_PATH);
    return {
        cmd,
        get cleanupCalled() { return cleanupCalled; },
        restore() {
            delete require.cache[APK_CMD_PATH];
            for (const [p, entry] of Object.entries(saved)) {
                if (entry) require.cache[p] = entry;
                else delete require.cache[p];
            }
        },
    };
}

test('V80/U14-G3: .apk send-guard (U15) — lease aborted but file COMPLETE on disk → document delivered late', async () => {
    let releaseDownload;
    const downloadGate = new Promise((r) => { releaseDownload = r; });
    let downloadStarted = false;
    const loaded = loadApkCmdForGuard({ downloadGate, onDownloadStart: () => { downloadStarted = true; } });
    const chatId = 'u14-g3@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 200000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = loaded.cmd(sock, chatId, mockMessage('.apk magisk', { remoteJid: chatId }), 'magisk');
        await waitFor(() => downloadStarted, 'downloadApk started (signal captured)');
        lease.abort('exec-timeout');
        releaseDownload();
        await job;
        const docs = calls.filter((c) => c.content && c.content.document);
        assert.equal(docs.length, 1, 'complete APK is delivered late despite the abort');
        assert.equal(loaded.cleanupCalled, 1, 'downloaded file cleaned up by finally (after the send)');
        assert.ok(cap.lines.some((l) => l.includes('[apk]') && l.includes('send-guard') && l.includes('delivering late')), 'guard logged the late delivery');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        loaded.restore();
    }
});

test('V80/U14-G6: .apk send-guard (U15) — lease aborted + file MISSING on disk → NO document sent', async () => {
    let releaseDownload;
    const downloadGate = new Promise((r) => { releaseDownload = r; });
    let downloadStarted = false;
    // v8.0 U16 A2.4 — G6 resolves a DIFFERENT version (27.1) than G5
    // (27.0): G5's download puts magisk@27.0 in the APK cache, and a
    // cache hit would serve the file instead of downloading — G6 needs
    // the download to run (to test the send-guard on a missing file).
    const loaded = loadApkCmdForGuard({ downloadGate, onDownloadStart: () => { downloadStarted = true; }, diskPath: missingApk, version: '27.1' });
    const chatId = 'u14-g6@test';
    const lease = mediaTimeout.createHeartbeatLease({ budgetMs: 200000, stallMs: 60000 });
    mediaTimeout.installJobLease(chatId, lease);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = loaded.cmd(sock, chatId, mockMessage('.apk magisk', { remoteJid: chatId }), 'magisk');
        await waitFor(() => downloadStarted, 'downloadApk started (signal captured)');
        // downloadApk returns a result, but the file is not on disk.
        lease.abort('exec-timeout');
        releaseDownload();
        await job;
        const docs = calls.filter((c) => c.content && c.content.document);
        assert.equal(docs.length, 0, 'no APK document sent — the file is missing');
        assert.equal(loaded.cleanupCalled, 1, 'downloaded file cleaned up by finally');
        assert.ok(cap.lines.some((l) => l.includes('[apk]') && l.includes('send-guard') && l.includes('missing/incomplete')), 'guard logged the drop');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
        loaded.restore();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 2b) TIMEOUT MESSAGE — execMod: media → STATUS, others → failure
// ─────────────────────────────────────────────────────────────────────

test('V80/U15-T2a: execMod timeout on a MEDIA command sends a STATUS ("ফাইল আসছে"), never a failure', async () => {
    const { sock, calls } = mockSock();
    const chatId = 'u15-t2a@test';
    const cap = captureConsole();
    try {
        // Never settles before the 30ms budget (resolves at 200ms, after
        // the timeout) — the handler keeps running in the background,
        // exactly like a real media job sitting in upload phase.
        const slowRun = () => new Promise((r) => setTimeout(r, 200));
        const ok = await main.execMod('video', null, slowRun, sock, chatId, mockMessage('.video Banjaara', { remoteJid: chatId }), '.video', { heavy: true, timeoutMs: 30, owner: true });
        assert.equal(ok, false, 'execMod reports the timeout');
        const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
        assert.ok(texts.some((t) => t.includes('একটু সময় লাগছে') && t.includes('ফাইল আসছে')), 'media timeout is a status message');
        assert.ok(!texts.some((t) => t.includes('নির্ধারিত সময়ে শেষ হয়নি')), 'no failure wording while the job may still deliver');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
    }
});

test('V80/U15-T2b: execMod timeout on a NON-media command keeps the old failure message', async () => {
    const { sock, calls } = mockSock();
    const chatId = 'u15-t2b@test';
    const cap = captureConsole();
    try {
        const slowRun = () => new Promise((r) => setTimeout(r, 200));
        const ok = await main.execMod('ping', null, slowRun, sock, chatId, mockMessage('.ping', { remoteJid: chatId }), '.ping', { heavy: false, timeoutMs: 30 });
        assert.equal(ok, false, 'execMod reports the timeout');
        const texts = calls.filter((c) => c.content && typeof c.content.text === 'string').map((c) => c.content.text);
        assert.ok(texts.some((t) => t.includes('নির্ধারিত সময়ে শেষ হয়নি')), 'non-media timeout keeps the failure message');
        assert.ok(!texts.some((t) => t.includes('ফাইল আসছে')), 'no file-coming promise for a command with no file');
    } finally {
        cap.restore();
        mediaTimeout.cancelJobLease(chatId);
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 6) AUDIO BITRATE GATE
// ─────────────────────────────────────────────────────────────────────

function writeDummyAudio(name, marker) {
    const p = path.join(TMP_ROOT, name);
    const body = Buffer.concat([Buffer.from(marker), Buffer.alloc(5000 - marker.length, 0x41)]);
    fs.writeFileSync(p, body);
    return p;
}

// The Wave race is the honest way to reach a chosen provider without any
// failure (a throwing stub would cool that provider down for 60s–15min
// and poison the immediate retry): YtDlp wins the race at once, Samplecut
// resolves a beat later and is race-cancelled — no cooldown anywhere.
function makeBitrateDeps({ samplecutMarker }) {
    let ytdlpCalls = 0;
    let samplecutCalls = 0;
    const deps = {
        samplecut: async () => {
            samplecutCalls += 1;
            await sleep(50);
            return { kind: 'file', filePath: writeDummyAudio(`sc-${samplecutCalls}.mp3`, samplecutMarker), sizeBytes: 5000, provider: 'Samplecut', title: 'Test Song' };
        },
        ytdlp: async () => {
            ytdlpCalls += 1;
            return { kind: 'file', filePath: writeDummyAudio(`yt-${ytdlpCalls}.mp3`, 'LOW47'), sizeBytes: 5000, provider: 'YtDlp', title: 'Test Song' };
        },
        jiosaavn: async () => { throw new Error('jiosaavn down'); },
        formats: async () => { throw new Error('formats down'); },
        soundcloud: async () => { throw new Error('soundcloud down'); },
        innertube: async () => { throw new Error('innertube down'); },
    };
    return { deps, get ytdlpCalls() { return ytdlpCalls; }, get samplecutCalls() { return samplecutCalls; } };
}

test('V80/U14-B1: fetchAudio bitrate gate — 47kbps YtDlp file retried without YtDlp, Samplecut 128kbps delivered', async () => {
    // Keep the returned object intact: rest-destructuring would evaluate
    // the ytdlpCalls/samplecutCalls getters ONCE (0) at destructure time.
    const bitrate = makeBitrateDeps({ samplecutMarker: 'GOOD128' });
    const { deps } = bitrate;
    const url = 'https://www.youtube.com/watch?v=u14bitrate1';
    const cap = captureConsole();
    try {
        const res = await audioEngine.fetchAudio({ url, title: 'Test Song', query: 'Test Song', deps });
        assert.equal(res.provider, 'Samplecut', 'retry serves the good provider');
        assert.equal(res.bitrateKbps, 128, 'delivered file probes at 128kbps');
        assert.equal(res.cacheHit, false);
        assert.equal(bitrate.ytdlpCalls, 1, 'YtDlp ran only in the first attempt (excluded from the retry)');
        // Samplecut ran twice: once in the first Wave race (cancelled after
        // YtDlp won — the stub ignores the abort signal) and once in the retry.
        assert.equal(bitrate.samplecutCalls, 2, 'Samplecut ran in the first race (cancelled) and again in the retry');
        assert.ok(cap.lines.some((l) => l.includes('[AUDIO] low-bitrate') && l.includes('YtDlp')), 'low-bitrate retry logged');
    } finally {
        cap.restore();
    }
});

test('V80/U14-B2: fetchAudio bitrate gate — retry also low → the ORIGINAL is delivered (best-effort)', async () => {
    const { deps } = makeBitrateDeps({ samplecutMarker: 'LOW47' });
    const url = 'https://www.youtube.com/watch?v=u14bitrate2';
    const cap = captureConsole();
    try {
        const res = await audioEngine.fetchAudio({ url, title: 'Test Song', query: 'Test Song', deps });
        assert.equal(res.provider, 'YtDlp', 'original delivered when the retry is also low');
        assert.equal(res.bitrateKbps, 47, 'original bitrate reported');
        assert.ok(cap.lines.some((l) => l.includes('retry also low-bitrate')), 'best-effort fallback logged');
    } finally {
        cap.restore();
    }
});

test('V80/U14-B3: fetchAudio bitrate gate — cached low-bitrate file is NOT served', async () => {
    const url = 'https://www.youtube.com/watch?v=u14bitrate3';
    const lowFile = writeDummyAudio('cache-low.mp3', 'LOW47');
    governor.cachePut(governor.cacheKeyFor(`audio:${url}`), lowFile, { mime: 'audio/mpeg', scope: 'audio' });
    const { deps } = makeBitrateDeps({ samplecutMarker: 'GOOD128' });
    const cap = captureConsole();
    try {
        const res = await audioEngine.fetchAudio({ url, title: 'Test Song', query: 'Test Song', deps });
        assert.notEqual(res.provider, 'Cache', 'the cached low-bitrate file must not be served');
        assert.equal(res.cacheHit, false, 'fresh resolve instead of the cache');
        assert.equal(res.bitrateKbps, 128, 'fresh file probes good');
        assert.ok(cap.lines.some((l) => l.includes('cached file low-bitrate')), 'cache skip logged');
    } finally {
        cap.restore();
    }
});

// ── probeAudio truth (real ffprobe; skips where ffprobe is absent) ──────
const HAS_FFPROBE = (() => {
    try {
        const r = spawnSync('ffprobe', ['-version'], { encoding: 'utf8' });
        return !r.error && r.status === 0;
    } catch {
        return false;
    }
})();

test('V80/U14-B4: probeAudio — real ffprobe on a real 32kbps MP3 (skipped without ffprobe)', { skip: !HAS_FFPROBE }, async () => {
    const outPath = path.join(TMP_ROOT, 'probe-32k.mp3');
    const gen = spawnSync('ffmpeg', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-b:a', '32k', '-y', outPath], { encoding: 'utf8' });
    assert.equal(gen.status, 0, 'ffmpeg must generate the fixture');
    const probe = await realFfmpeg.probeAudio(outPath);
    assert.ok(probe.bitrateKbps >= 24 && probe.bitrateKbps <= 40, `32k file probes ~32kbps, got ${probe.bitrateKbps}`);
    assert.ok(probe.durationSec >= 1.5 && probe.durationSec <= 2.5, `duration ~2s, got ${probe.durationSec}`);
});

test('V80/U14-B5: probeAudio — missing file / non-audio never throws (0 = unknown)', async () => {
    assert.deepEqual(await realFfmpeg.probeAudio(''), { bitrateKbps: 0, durationSec: 0 });
    assert.deepEqual(await realFfmpeg.probeAudio(path.join(TMP_ROOT, 'does-not-exist.mp3')), { bitrateKbps: 0, durationSec: 0 });
    const fakePath = path.join(TMP_ROOT, 'not-audio.mp3');
    fs.writeFileSync(fakePath, Buffer.from('ID3' + 'x'.repeat(5000)));
    assert.deepEqual(await realFfmpeg.probeAudio(fakePath), { bitrateKbps: 0, durationSec: 0 });
});

// ─────────────────────────────────────────────────────────────────────
// (item 7) NORMALIZED ARGS — chunk 5
// ─────────────────────────────────────────────────────────────────────

test('V80/U14-N1: router normalizer — `.paly paisa` → base .play, args paisa', () => {
    const r1 = main.normalizeIncomingCommand('.paly paisa');
    assert.deepEqual({ base: r1.base, args: r1.args }, { base: '.play', args: 'paisa' });
    const r2 = main.normalizeIncomingCommand('.pley tumi');
    assert.deepEqual({ base: r2.base, args: r2.args }, { base: '.play', args: 'tumi' });
    const r3 = main.normalizeIncomingCommand('.video 720p Banjaara');
    assert.deepEqual({ base: r3.base, args: r3.args }, { base: '.video', args: '720p Banjaara' });
    const r4 = main.normalizeIncomingCommand('.play Banjaara');
    assert.deepEqual({ base: r4.base, args: r4.args }, { base: '.play', args: 'Banjaara' });
});

// U10 makePlayStubs pattern, adapted: the 4th-arg (routerArgs) path is the
// thing under test, so searchYouTube + fetchAudio record exactly what
// query they received.
// dummyMp3 / dummyMp4 are already defined above (item-2 chunk) — reused here.

function makePlayStubs14({ thumbThrows = false, thumbBuf = JPEG, buttonEngineOverride = null } = {}) {
    const cards = [];
    const fetchCalls = [];
    const searchCalls = [];
    const deps = {
        mediaResolve: {
            searchYouTube: async (query) => {
                searchCalls.push(query);
                return [{ url: `https://www.youtube.com/watch?v=stub-${query.length}`, title: query, timestamp: '3:00', views: '1', author: 'Tester', thumbnail: 'https://i.ytimg.com/vi/stub-6/hqdefault.jpg' }];
            },
            normalizeSearchItem: (v) => v,
            formatResolveError: () => 'test error',
        },
        audioEngine: {
            fetchAudio: async ({ url, query }) => {
                fetchCalls.push({ url, query });
                return { filePath: dummyMp3, sizeBytes: 12345, mime: 'audio/mpeg', provider: 'Stub', title: query, cleanupFile: async () => {} };
            },
            toVoiceNote: async () => ({ ok: false, code: 'FFMPEG_UNAVAILABLE' }),
        },
        buttonEngine: buttonEngineOverride || {
            fetchHdThumbnailBuffer: async () => {
                if (thumbThrows) throw new Error('thumb fetch failed');
                return JPEG;
            },
            fetchThumbnailBuffer: async () => thumbBuf,
            buildRichAdReply: () => ({ externalAdReply: { title: 'x' } }),
            sendInteractiveCard: async (sock, chatId, card) => {
                cards.push(card);
                return { key: { id: 'card-1' } };
            },
        },
        getLiveSock: () => null,
        sleepMs: () => Promise.resolve(),
    };
    return { cards, fetchCalls, searchCalls, deps };
}

test('V80/U14-N2: .play 4th arg wins — `.paly paisa` + routerArgs paisa → search gets paisa', async () => {
    const stubs = makePlayStubs14();
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        await playCommand(sock, 'u14-n2@test', mockMessage('.paly paisa'), 'paisa');
        assert.equal(stubs.searchCalls.length, 1, 'exactly one search');
        assert.equal(stubs.searchCalls[0], 'paisa', 'router args are the query — raw .paly text never reaches the search');
        assert.equal(stubs.fetchCalls[0].query, 'paisa', 'fetchAudio got the normalized query too');
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio delivered');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

function makeVideoStubs14({ kind = 'video' } = {}) {
    const fetchCalls = [];
    const searchCalls = [];
    const gates = new Map();
    const gateFor = (title) => {
        if (!gates.has(title)) {
            let release;
            const promise = new Promise((r) => { release = r; });
            gates.set(title, { promise, release });
        }
        return gates.get(title);
    };
    return {
        fetchCalls, searchCalls, gates, gateFor,
        deps: {
            searchPreview: async (query) => {
                searchCalls.push(query);
                return {
                    url: 'https://www.youtube.com/watch?v=stubvideo', id: 'stubvideo',
                    title: query, timestamp: '4:32', views: '45.2M', ago: '', author: 'Tester',
                    thumbnail: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg', uploadDate: '01 Dec 2026',
                };
            },
            fetchFormats: async () => ({
                title: 'Stub Video', uploadDate: '01 Dec 2026', durationSec: 272,
                formats: [{ formatId: '18', quality: '360p', height: 360, ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', hasAudio: true, filesize: 8000000, sizeText: '7.6 MB' }],
            }),
            videoEngine: {
                fetchVideo: async (opts) => {
                    fetchCalls.push(opts);
                    await gateFor(opts.title || 'Banjaara').promise;
                    return { kind, filePath: dummyMp4, sizeBytes: 8000000, mime: 'video/mp4', provider: 'Stub', title: opts.title || 'Banjaara', quality: opts.quality || '360p', remuxed: false, cacheHit: false, cleanupFile: async () => {} };
                },
            },
        },
    };
}

test('V80/U14-N3: .video 4th arg wins — `720p Banjaara` → search Banjaara, fetchVideo quality 720p', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs14();
    videoCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u14-n3@test', mockMessage('.video 720p Banjaara'), '720p Banjaara');
        await waitFor(() => calls.some((c) => c.content && c.content.image), 'thumb card sent');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.deepEqual(stubs.searchCalls, ['Banjaara'], 'search got the query without the quality flag');
        assert.equal(stubs.fetchCalls.length, 1, 'one fetch');
        assert.equal(stubs.fetchCalls[0].quality, '720p', 'router args parsed the 720p flag (not the raw text)');
        assert.ok(calls.some((c) => c.content && (c.content.video || c.content.relayed)), 'video delivered');
    } finally {
        cap.restore();
        videoCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 8) .play final card — cardThumb null → console.warn
// ─────────────────────────────────────────────────────────────────────

test('V80/U14-W1: .play with no thumbnail anywhere — console.warn fires, audio + card still go out', async () => {
    // No stubFetch here: the tracker thumbnail fetch fails in the sandbox,
    // fetchHdThumbnailBuffer throws, fetchThumbnailBuffer returns null —
    // cardThumb is null on every path.
    const stubs = makePlayStubs14({ thumbThrows: true, thumbBuf: null });
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        await playCommand(sock, 'u14-w1@test', mockMessage('.play Song A'));
        assert.ok(
            cap.lines.some((l) => l.includes('[PLAY] final card: no thumbnail')),
            'warn names the silent banner fallback',
        );
        assert.equal(stubs.cards.length, 1, 'final card still sent (header falls back, delivery not blocked)');
        assert.equal(stubs.cards[0].headerImage, null, 'card got a null header image, not a banner Buffer');
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio still delivered');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 9) MUSIC LINK-PREVIEW — real thumbnail, never the brand banner
// ─────────────────────────────────────────────────────────────────────

test('V80/U14-R1: buildRichAdReply — no thumbnail → adReply WITHOUT a thumbnail key (banner never substituted)', async () => {
    // Populate the brand cache first (assets/banner.jpg + bot_image.jpg):
    // even with the banner cached, it must NOT become the adReply thumbnail.
    await buttonEngine.ensureBrandAssetsReady();
    const banner = buttonEngine.getCachedThumbnail();
    const out = buttonEngine.buildRichAdReply({
        title: 'fake-song-title', body: 'fake-author • 3:21 • fake-bot',
        sourceUrl: 'https://www.youtube.com/watch?v=fake0000000',
        thumbnail: null, renderLargerThumbnail: true,
    });
    assert.ok(out, 'adReply still built without a thumbnail');
    assert.equal('thumbnail' in out.externalAdReply, false, 'no thumbnail key at all — no banner substituted');
    assert.equal(out.externalAdReply.sourceUrl, 'https://www.youtube.com/watch?v=fake0000000');
    // And with a real thumbnail: the real buffer goes through, never the banner.
    const real = buttonEngine.buildRichAdReply({
        title: 'fake-song-title', body: 'fake-author • 3:21 • fake-bot',
        sourceUrl: 'https://www.youtube.com/watch?v=fake0000000',
        thumbnail: JPEG, renderLargerThumbnail: true,
    });
    assert.ok(real, 'adReply with a real thumbnail');
    assert.ok(Buffer.isBuffer(real.externalAdReply.thumbnail), 'thumbnail is a Buffer');
    assert.ok(real.externalAdReply.thumbnail.equals(JPEG), 'the adReply thumbnail IS the real thumbnail');
    if (Buffer.isBuffer(banner)) {
        assert.ok(!real.externalAdReply.thumbnail.equals(banner), 'the adReply thumbnail is never the cached brand banner');
    }
});

test('V80/U14-R2: .play end-to-end — audio adReply thumbnail IS the fetched real thumbnail', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    // Real buttonEngine for the adReply path (real fetchThumbnailBuffer +
    // real buildRichAdReply); only the card relay is stubbed so the card
    // itself is inspectable without a live WhatsApp upload.
    const cards = [];
    const realBE = { ...buttonEngine, sendInteractiveCard: async (sock, chatId, card) => { cards.push(card); return { key: { id: 'card-1' } }; } };
    const stubs = makePlayStubs14({ buttonEngineOverride: realBE });
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        await playCommand(sock, 'u14-r2@test', mockMessage('.play Song A'));
        const audioCall = calls.find((c) => c.content && c.content.audio);
        assert.ok(audioCall, 'audio sent');
        const ad = audioCall.content.contextInfo?.externalAdReply;
        assert.ok(ad, 'audio carries an externalAdReply');
        assert.ok(Buffer.isBuffer(ad.thumbnail), 'adReply has a thumbnail Buffer');
        assert.ok(ad.thumbnail.equals(JPEG), 'adReply thumbnail equals the fetched real thumbnail');
        assert.equal(cards.length, 1, 'one final card');
        assert.ok(Buffer.isBuffer(cards[0].headerImage) && cards[0].headerImage.equals(JPEG), 'final card header is the real thumbnail too');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

test('V80/U14-R3: .play with no thumbnail at all — adReply goes out WITHOUT a thumbnail (never the banner)', async () => {
    // No stubFetch: every thumbnail fetch 404s/fails in the sandbox.
    const cards = [];
    const realBE = { ...buttonEngine, sendInteractiveCard: async (sock, chatId, card) => { cards.push(card); return { key: { id: 'card-1' } }; } };
    const stubs = makePlayStubs14({ thumbThrows: true, thumbBuf: null, buttonEngineOverride: realBE });
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        await playCommand(sock, 'u14-r3@test', mockMessage('.play Song A'));
        const audioCall = calls.find((c) => c.content && c.content.audio);
        assert.ok(audioCall, 'audio sent');
        const ad = audioCall.content.contextInfo?.externalAdReply;
        assert.ok(ad, 'adReply still present (title/body/sourceUrl intact)');
        assert.equal('thumbnail' in ad, false, 'no thumbnail key — the Maya banner is never substituted');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (item 5) COMPACT-CARD THUMB — chunk 5
// ─────────────────────────────────────────────────────────────────────

function relayedInteractive(calls) {
    return calls
        .filter((c) => c.content && c.content.relayed)
        .map((c) => c.content.message?.viewOnceMessage?.message?.interactiveMessage
            || c.content.message?.interactiveMessage || null)
        .filter(Boolean);
}

test('V80/U14-C1: .video DOC compact card carries the REAL video thumbnail (fileSha256 proves it)', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs14({ kind: 'document' });
    videoCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u14-c1@test', mockMessage('.video Banjaara'));
        await waitFor(() => calls.some((c) => c.content && c.content.image), 'thumb card sent');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(calls.some((c) => c.content && c.content.document), 'DOC delivered');
        const cards = relayedInteractive(calls);
        assert.equal(cards.length, 1, 'exactly one relayed card (the compact controls card)');
        const compact = cards[0];
        assert.ok(String(compact.body?.text || '').includes('অন্য কিছু চাইলে'), 'it is the compact controls card');
        const sha = compact.header?.imageMessage?.fileSha256;
        assert.ok(sha, 'compact card header has an imageMessage with fileSha256');
        // Baileys stores fileSha256 as raw bytes (Buffer), not base64.
        assert.equal(Buffer.from(sha).toString('base64'), JPEG_SHA256_B64, 'header image is the REAL video thumbnail (sha256 matches the fetched JPEG, not the brand banner)');
    } finally {
        cap.restore();
        videoCommand._clearTestDeps();
    }
});
