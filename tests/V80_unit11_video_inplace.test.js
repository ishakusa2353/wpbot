'use strict';
/**
 * v8.0 U11 — video in-place swap, Shape A (tests/V80_unit11_video_inplace.test.js).
 *
 * What this pins (VIDEO-INPLACE-SWAP-DESIGN-2026-12-03.md):
 *  (a) At `.video` delivery the progress thumbnail card is DELETED
 *      before the video-header card is sent — the video lands where
 *      the card was (delete-then-send, same mechanism as U10 .play).
 *      The deleted key is exactly the progress card's key, and the
 *      delete happens strictly BEFORE the video card send.
 *  (b) Delete-failure fallback: if the delete fails on both attempts
 *      (deleteMessageWithRetry, 1 retry), the video is STILL delivered
 *      below the card — the video is never lost. Honest corner: the
 *      card then keeps its last progress caption (finish() marks the
 *      tracker done, so the trailing final-caption edit cannot run —
 *      same accepted behaviour as U10 .play).
 *  (c) Same treatment for the DOC branch: the progress card is deleted
 *      before the document is sent.
 *  (d) Text-only flow (no thumbnail): the text status is deleted
 *      before the video card, exactly once.
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. The fetch
 * layer is stubbed via globalThis.fetch (mayaFetch reads it at call
 * time). All JIDs are fake (1234567890-style test domains).
 */

// Test-isolated media dir + token store (never touch the real data/).
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'v80-u11-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

const videoCommand = require('../commands/video');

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

// Mock sock that records the returned key per call (so the test can
// prove the delete targeted the progress card's key) and whether a
// call threw (so failed deletes are visible as attempts, not sends).
function mockSock() {
    const calls = [];
    const ctl = { failEdits: false, failSends: false, failDeletes: false };
    let n = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            const rec = { chatId, content, opts, resultKey: { id, remoteJid: chatId, fromMe: true }, failed: false };
            calls.push(rec);
            if (ctl.failSends) { rec.failed = true; throw new Error('send failed'); }
            if (ctl.failDeletes && content && content.delete) { rec.failed = true; throw new Error('delete rejected by server'); }
            if (ctl.failEdits && content && content.edit) { rec.failed = true; throw new Error('edit rejected by server'); }
            return { key: rec.resultKey };
        },
        relayMessage: async (chatId, message, opts) => {
            const rec = { chatId, content: { relayed: true, message }, opts, resultKey: { id: `relay-${++n}` }, failed: false };
            calls.push(rec);
            return { key: rec.resultKey };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls, ctl };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u11-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u11-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

const imageSends = (calls) => calls.filter((c) => c.content && c.content.image);
const textSends = (calls) => calls.filter((c) => c.content && typeof c.content.text === 'string');
const editSends = (calls) => calls.filter((c) => c.content && c.content.edit);
const deleteSends = (calls) => calls.filter((c) => c.content && c.content.delete);
const captionOf = (c) => String(c?.content?.caption || '');
const cardBodies = (calls) => calls
    .filter((c) => c.content && c.content.relayed)
    .map((c) => c.content.message?.viewOnceMessage?.message?.interactiveMessage?.body?.text || '');

test.afterEach(() => {
    globalThis.fetch = origFetch;
    try { videoCommand._clearTestDeps(); } catch {}
});
test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

function makeVideoStubs() {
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
    const dummyMp4 = path.join(TMP_ROOT, 'dummy.mp4');
    fs.writeFileSync(dummyMp4, Buffer.alloc(2048, 0x42));
    return {
        fetchCalls, gates, gateFor,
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
                    return { kind: 'video', filePath: dummyMp4, sizeBytes: 8000000, mime: 'video/mp4', provider: 'Stub', title, quality: '360p', remuxed: false, cacheHit: false, cleanupFile: async () => {} };
                },
            },
        },
    };
}

test('V80/U11-1: .video thumb-first — progress card deleted BEFORE the video card, same key, video lands in its place', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u11-video@test', mockMessage('.video Banjaara'));
        await waitFor(() => imageSends(calls).length === 1, 'thumb sent first');
        const thumbKey = imageSends(calls)[0].resultKey;
        assert.ok(thumbKey && thumbKey.id, 'thumb card has a key to delete');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(
            calls.some((c) => c.content && (c.content.video || c.content.relayed)),
            'video delivered (interactive video card via relay, or plain fallback)',
        );
        assert.equal(deleteSends(calls).length, 1, 'exactly one delete (the swap; finally is a no-op after it)');
        const del = deleteSends(calls)[0];
        assert.equal(del.content.delete.id, thumbKey.id, 'deleted key is the progress thumb card key');
        assert.equal(del.content.delete.remoteJid, 'u11-video@test', 'delete targets the same chat');
        assert.equal(del.failed, false, 'the swap delete landed');
        const deleteIdx = calls.findIndex((c) => c.content && c.content.delete);
        const videoIdx = calls.findIndex((c) => c.content && (c.content.video || c.content.relayed));
        assert.ok(deleteIdx !== -1 && videoIdx !== -1 && deleteIdx < videoIdx, 'delete happens BEFORE the video card send');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit — the card was swapped away');
        assert.ok(cardBodies(calls).some((t) => t.includes('Banjaara')), 'final caption lives on the video card itself');
    } finally {
        videoCommand._clearTestDeps();
    }
});

test('V80/U11-2: delete fails twice — video STILL delivered below the card (never lost)', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls, ctl } = mockSock();
        ctl.failDeletes = true;
        const job = videoCommand(sock, 'u11-video-delfail@test', mockMessage('.video Banjaara'));
        await waitFor(() => imageSends(calls).length === 1, 'thumb sent first');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(
            calls.some((c) => c.content && (c.content.video || c.content.relayed)),
            'video delivered even though the swap delete failed',
        );
        assert.equal(deleteSends(calls).length, 2, 'delete retried exactly once (deleteMessageWithRetry, 1 retry)');
        assert.ok(deleteSends(calls).every((c) => c.failed), 'both delete attempts failed');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit on the failed swap (honest degraded fallback: card keeps its last progress caption)');
    } finally {
        videoCommand._clearTestDeps();
    }
});

test('V80/U11-3: .video doc — progress card deleted BEFORE the document send', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u11-video-doc@test', mockMessage('.video doc 360p Banjaara'));
        await waitFor(() => imageSends(calls).length === 1, 'thumb sent first');
        const thumbKey = imageSends(calls)[0].resultKey;
        stubs.gateFor('Banjaara').release();
        await job;
        const docSend = calls.find((c) => c.content && c.content.document);
        assert.ok(docSend, 'document delivered');
        assert.equal(deleteSends(calls).length, 1, 'exactly one delete (the swap; finally is a no-op after it)');
        assert.equal(deleteSends(calls)[0].content.delete.id, thumbKey.id, 'deleted key is the progress thumb card key');
        const deleteIdx = calls.findIndex((c) => c.content && c.content.delete);
        const docIdx = calls.findIndex((c) => c.content && c.content.document);
        assert.ok(deleteIdx !== -1 && docIdx !== -1 && deleteIdx < docIdx, 'delete happens BEFORE the document send');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit — the card was swapped away');
    } finally {
        videoCommand._clearTestDeps();
    }
});

test('V80/U11-4: .video text-only (no thumbnail) — text status deleted BEFORE the video card, exactly once', async () => {
    stubFetch({ 'i.ytimg.com': { ok: false, status: 404 } });
    const stubs = makeVideoStubs();
    stubs.deps.searchPreview = async (query) => ({
        url: 'https://www.youtube.com/watch?v=stubvideo', id: 'stubvideo',
        title: query, timestamp: '4:32', views: '', ago: '', author: 'Tester',
        thumbnail: '', uploadDate: '',
    });
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u11-video-notumb@test', mockMessage('.video Banjaara'));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'download started without a thumbnail');
        assert.equal(imageSends(calls).length, 0, 'no fake thumbnail invented');
        assert.ok(textSends(calls).length >= 1, 'text status ran instead');
        const statusKey = textSends(calls)[0].resultKey;
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(
            calls.some((c) => c.content && (c.content.video || c.content.relayed)),
            'video delivered on the text-only flow',
        );
        assert.equal(deleteSends(calls).length, 1, 'exactly one delete (the swap; finally is a no-op after it)');
        assert.equal(deleteSends(calls)[0].content.delete.id, statusKey.id, 'deleted key is the text status key');
        const deleteIdx = calls.findIndex((c) => c.content && c.content.delete);
        const videoIdx = calls.findIndex((c) => c.content && (c.content.video || c.content.relayed));
        assert.ok(deleteIdx !== -1 && videoIdx !== -1 && deleteIdx < videoIdx, 'delete happens BEFORE the video card send');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit — the status was swapped away');
    } finally {
        videoCommand._clearTestDeps();
    }
});
