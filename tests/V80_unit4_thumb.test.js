'use strict';
/**
 * v8.0 U4 — thumbnail-first progress (tests/V80_unit4_thumb.test.js).
 *
 * What this pins (audit §4 / §9 V8-U4, directive §2):
 *  (a) Caption template: the directive's exact layout (✦ header,
 *      ◈ শিরোনাম, ▸ চ্যানেল/⏱️, ▸ 👁️ ভিউস, ⚡ স্ট্যাটাস, ▰/▱ live
 *      bar + %, 🚀 speed/ETA, footer) — D4: NO likes/comments anywhere
 *      (they do not exist in the metadata pipeline).
 *  (b) Thumb tracker: image sent FIRST (no text status), caption edited
 *      in place through the 5 directive steps in order, final card on
 *      success (or auto-cleanup delete when no final caption).
 *  (c) R1 graceful degradation: a failed caption edit latches
 *      captionEditBroken + notifies once; the download never crashes;
 *      the switchboard discards the frozen thumb and continues on a
 *      text tracker.
 *  (d) D2 fallback: no metadata/thumbnail in hand → the existing
 *      text-status flow runs (no fake thumbnail, no blocked download);
 *      when metadata + thumb arrive later, the switchboard swaps to
 *      the thumbnail (progress preserved).
 *  (e) HD thumbnail: maxresdefault rewrite + 256KB cap for the
 *      thumb-first path (the 75KB adReply default is untouched);
 *      HD 404 falls back to hqdefault.
 *  (f) .play / .video wiring: the reorder actually happens in the
 *      commands (thumb-first on the token/preview path, swap on the
 *      search path, text-only when no thumbnail exists).
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. The fetch
 * layer is stubbed via globalThis.fetch (mayaFetch reads it at call
 * time). All JIDs are fake (1234567890-style test domains).
 */

// Test-isolated media dir + token store (never touch the real data/).
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'v80-u4-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

const progressEngine = require('../lib/ui/progressEngine');
const { buildThumbCaption, thumbBar, THUMB_STEP_LABELS, createThumbTracker, createProgressTracker } = progressEngine;
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const thumbProgress = require('../lib/ui/thumbProgress');
const buttonEngine = require('../lib/buttonEngine');
const playCommand = require('../commands/play');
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

function mockSock() {
    const calls = [];
    const ctl = { failEdits: false, failSends: false };
    let n = 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        sendMessage: async (chatId, content, opts) => {
            const id = `mock-${++n}`;
            calls.push({ chatId, content, opts });
            if (ctl.failSends) throw new Error('send failed');
            if (ctl.failEdits && content && content.edit) throw new Error('edit rejected by server');
            return { key: { id, remoteJid: chatId, fromMe: true } };
        },
        relayMessage: async (chatId, message, opts) => {
            calls.push({ chatId, content: { relayed: true, message }, opts });
            return { key: { id: `relay-${++n}` } };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls, ctl };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u4-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u4-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

const imageSends = (calls) => calls.filter((c) => c.content && c.content.image);
const textSends = (calls) => calls.filter((c) => c.content && typeof c.content.text === 'string');
const editSends = (calls) => calls.filter((c) => c.content && c.content.edit);
const deleteSends = (calls) => calls.filter((c) => c.content && c.content.delete);
const captionOf = (c) => String(c?.content?.caption || '');

test.afterEach(() => {
    globalThis.fetch = origFetch;
    try { playCommand._clearTestDeps(); } catch {}
    try { videoCommand._clearTestDeps(); } catch {}
});
test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// ─────────────────────────────────────────────────────────────────────
// (a) Caption template (directive §2.1, D4)
// ─────────────────────────────────────────────────────────────────────

const FULL_META = {
    title: 'Banjaara (From "Ek Villain")',
    channel: 'T-Series',
    duration: '5:37',
    views: '45.2M',
};

test('V80/U4-A1: buildThumbCaption — directive template fields, D4 no likes/comments', () => {
    const cap = buildThumbCaption({
        ...FULL_META, step: 'download', pct: 72,
        received: 14300000, total: 19900000,
        speedBps: 34200000, etaSec: 2, elapsedSec: 5,
    });
    assert.ok(cap.includes('✦ 𝐌𝐀𝐘𝐀 𝐌𝐄𝐃𝐈𝐀 𝐒𝐓𝐔𝐃𝐈𝐎 ✦'), 'header');
    assert.ok(cap.includes('◈ *শিরোনাম:* Banjaara'), 'title line');
    assert.ok(cap.includes('👤 *চ্যানেল:* T-Series'), 'channel');
    assert.ok(cap.includes('⏱️ 5:37'), 'duration');
    assert.ok(cap.includes('👁️ *ভিউস:* 45.2M'), 'views');
    assert.ok(cap.includes('⚡ *স্ট্যাটাস:* ⬇ ডাউনলোড চলছে'), 'status line');
    assert.ok(cap.includes('▰▰▰▰▰▰▰▱▱▱ *72%*'), 'live bar 72%');
    assert.ok(cap.includes('14.3 MB / 19.9 MB'), 'received / total');
    assert.ok(cap.includes('🚀 গতি:'), 'speed line');
    assert.ok(cap.includes('আনুমানিক'), 'ETA');
    assert.ok(cap.includes('_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'), 'footer');
    // D4 — likes/comments must NEVER appear (no source exists).
    assert.ok(!cap.includes('লাইক'), 'no likes field');
    assert.ok(!cap.includes('কমেন্ট'), 'no comments field');
    assert.ok(!cap.includes('❤️'), 'no likes emoji');
    assert.ok(!cap.includes('💬'), 'no comments emoji');
});

test('V80/U4-A2: buildThumbCaption — unknown fields are omitted, never blank', () => {
    const cap = buildThumbCaption({ step: 'search' });
    assert.ok(cap.includes('✦ 𝐌𝐀𝐘𝐀 𝐌𝐄𝐃𝐈𝐀 𝐒𝐓𝐔𝐃𝐈𝐎 ✦'), 'header stays');
    assert.ok(cap.includes('🔎 সোর্স যাচাই হচ্ছে'), 'search step');
    assert.ok(!cap.includes('◈'), 'no empty title line');
    assert.ok(!cap.includes('চ্যানেল:'), 'no empty channel line');
    assert.ok(!cap.includes('ভিউস:'), 'no empty views line');
    assert.ok(!cap.includes('undefined'), 'no undefined leak');
    assert.ok(!cap.includes('—'), 'no dash placeholder');
});

test('V80/U4-A3: THUMB_STEP_LABELS — the 5 directive steps, in order', () => {
    assert.deepEqual(
        ['search', 'connect', 'download', 'merge', 'upload'].map((s) => THUMB_STEP_LABELS[s]),
        ['🔎 সোর্স যাচাই হচ্ছে', '⚡ স্ট্রিম কানেক্ট হচ্ছে', '⬇ ডাউনলোড চলছে', '🎬 HD প্রসেসিং', '📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে'],
        'step labels match directive §2.2 verbatim, in order',
    );
    for (const s of ['search', 'connect', 'download', 'merge', 'upload']) {
        assert.ok(buildThumbCaption({ ...FULL_META, step: s }).includes(THUMB_STEP_LABELS[s]), `${s} label renders`);
    }
});

test('V80/U4-A4: buildThumbCaption final mode — no status/bar/speed, has ✅ + quality/size', () => {
    const cap = buildThumbCaption({
        ...FULL_META, mode: 'final',
        qualityText: '🎚️ 720P HD • 💾 19.9 MB',
    });
    assert.ok(cap.includes('✅ ডেলিভারি সম্পন্ন'), 'done line');
    assert.ok(cap.includes('🎚️ 720P HD • 💾 19.9 MB'), 'quality/size line');
    assert.ok(cap.includes('Banjaara'), 'title stays');
    assert.ok(!cap.includes('স্ট্যাটাস:'), 'no status line');
    assert.ok(!cap.includes('▰'), 'no progress bar');
    assert.ok(!cap.includes('গতি:'), 'no speed line');
    assert.ok(cap.includes('_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'), 'footer stays');
});

test('V80/U4-A5: mediaCardBuilder re-exports the same caption builder', () => {
    assert.equal(typeof mediaCardBuilder.buildThumbCaption, 'function', 're-export exists');
    const opts = { ...FULL_META, step: 'merge', pct: 50, received: 10000000, total: 20000000 };
    assert.equal(mediaCardBuilder.buildThumbCaption(opts), buildThumbCaption(opts), 'identical output');
});

test('V80/U4-A6: thumbBar — 10 cells, ▰/▱', () => {
    assert.equal(thumbBar(72), '▰▰▰▰▰▰▰▱▱▱');
    assert.equal(thumbBar(0), '▱▱▱▱▱▱▱▱▱▱');
    assert.equal(thumbBar(100), '▰▰▰▰▰▰▰▰▰▰');
    assert.equal(thumbBar(5), '▰' + '▱'.repeat(9), '5% rounds to 1 cell');
});

// ─────────────────────────────────────────────────────────────────────
// (b) Thumb tracker (fake sock, controllable clock)
// ─────────────────────────────────────────────────────────────────────

test('V80/U4-B1: thumb tracker — image first, caption edits in order, final card', async () => {
    const { sock, calls } = mockSock();
    let now = 1000000;
    const tracker = createThumbTracker(sock, 'u4-chat@test', {
        ...FULL_META, thumbnail: JPEG, now: () => now,
    });
    const sent = await tracker.start('search');
    assert.ok(sent && sent.key, 'start returns the sent thumb message');
    assert.equal(imageSends(calls).length, 1, 'first send is the image');
    assert.equal(textSends(calls).length, 0, 'no plain-text status first');
    assert.ok(captionOf(imageSends(calls)[0]).includes('🔎 সোর্স যাচাই হচ্ছে'), 'search caption');
    assert.equal(tracker.mode, 'thumb');

    await tracker.setStep('download');
    now += 3000;
    // 14.3 / 19.9 MB = 71.85% → floor 71% (the directive's "72%" is
    // its rounded display; the tracker reports the floored value).
    await tracker.tick(14300000, 19900000);
    await tracker.uploading();
    const edits = editSends(calls);
    assert.ok(edits.length >= 3, `caption edits happened (got ${edits.length})`);
    assert.ok(edits.every((c) => c.content.image === JPEG), 'every edit re-sends the same thumb buffer');
    assert.ok(edits.every((c) => c.content.edit && c.content.edit.id === sent.key.id), 'every edit targets the thumb message key');
    const captions = edits.map(captionOf);
    assert.ok(captions.some((c) => c.includes('⬇ ডাউনলোড চলছে')), 'download step edited');
    assert.ok(captions.some((c) => c.includes('*71%*')), '71% bar edited');
    assert.ok(captions.some((c) => c.includes('📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে')), 'upload step edited');

    const finalCaption = buildThumbCaption({ ...FULL_META, mode: 'final', qualityText: '🎧 MP3 • 💾 14.3 MB' });
    await tracker.finish(finalCaption);
    const lastEdit = editSends(calls).pop();
    assert.ok(captionOf(lastEdit).includes('✅ ডেলিভারি সম্পন্ন'), 'final card edit');
    assert.ok(captionOf(lastEdit).includes('🎧 MP3 • 💾 14.3 MB'), 'final quality/size');
    assert.ok(!captionOf(lastEdit).includes('স্ট্যাটাস:'), 'final card has no loading line');
    assert.equal(deleteSends(calls).length, 0, 'final card is kept, not deleted');
});

test('V80/U4-B2: thumb tracker finish() without a final caption deletes (auto-cleanup)', async () => {
    const { sock, calls } = mockSock();
    const tracker = createThumbTracker(sock, 'u4-chat@test', { ...FULL_META, thumbnail: JPEG });
    const sent = await tracker.start('download');
    assert.ok(sent && sent.key);
    await tracker.finish();
    assert.equal(deleteSends(calls).length, 1, 'status message deleted');
    assert.equal(deleteSends(calls)[0].content.delete.id, sent.key.id, 'deleted key is the thumb message');
});

test('V80/U4-B3: R1 — edit failure latches + notifies once, never throws', async () => {
    const { sock, calls, ctl } = mockSock();
    ctl.failEdits = true;
    let notified = 0;
    const tracker = createThumbTracker(sock, 'u4-chat@test', {
        ...FULL_META, thumbnail: JPEG,
        onCaptionEditFailed: () => { notified += 1; },
    });
    const sent = await tracker.start('search');
    assert.ok(sent, 'start (plain send) still works when edits fail');
    const r1 = await tracker.setStep('download');
    assert.equal(r1, false, 'failed edit returns false');
    assert.equal(tracker.captionEditBroken, true, 'broken latch set');
    assert.equal(notified, 1, 'notified exactly once');
    const r2 = await tracker.tick(1000, 2000);
    assert.equal(r2, false, 'later ticks do not retry the broken edit');
    assert.equal(notified, 1, 'still exactly once');
    // finish() with a final caption must NOT try the broken edit —
    // it deletes instead.
    await tracker.finish('final caption');
    assert.equal(deleteSends(calls).length, 1, 'finish deletes the frozen thumb');
    assert.ok(!editSends(calls).some((c) => captionOf(c) === 'final caption'), 'no final-caption edit attempted');
});

test('V80/U4-B4: thumb tracker start failure returns null (no crash)', async () => {
    const { sock, ctl } = mockSock();
    ctl.failSends = true;
    const tracker = createThumbTracker(sock, 'u4-chat@test', { ...FULL_META, thumbnail: JPEG });
    assert.equal(await tracker.start('search'), null, 'send failure → null');
    const noThumb = createThumbTracker(sock, 'u4-chat@test', { ...FULL_META, thumbnail: null });
    assert.equal(await noThumb.start('search'), null, 'no buffer → null');
});

test('V80/U4-B5: thumb tracker fail() edits the error caption; on edit failure deletes + sends text', async () => {
    // Happy path: error caption edit.
    const { sock, calls } = mockSock();
    const t1 = createThumbTracker(sock, 'u4-chat@test', { ...FULL_META, thumbnail: JPEG });
    await t1.start('download');
    await t1.fail('❌ গান ডাউনলোড করা যায়নি');
    assert.ok(editSends(calls).some((c) => captionOf(c).includes('ডাউনলোড করা যায়নি')), 'error edited into the caption');
    assert.equal(deleteSends(calls).length, 0, 'no delete on the happy path');
    assert.equal(textSends(calls).length, 0, 'no separate text error on the happy path');
    // Broken-edit path: delete + text error.
    const bad = mockSock();
    bad.ctl.failEdits = true;
    const t2 = createThumbTracker(bad.sock, 'u4-chat@test', { ...FULL_META, thumbnail: JPEG });
    await t2.start('download');
    await t2.fail('❌ গান ডাউনলোড করা যায়নি');
    assert.equal(deleteSends(bad.calls).length, 1, 'frozen thumb deleted');
    assert.ok(textSends(bad.calls).some((c) => String(c.content.text).includes('ডাউনলোড করা যায়নি')), 'error still reaches the user as text');
});

// ─────────────────────────────────────────────────────────────────────
// (c) Switchboard (createThumbFirstTracker)
// ─────────────────────────────────────────────────────────────────────

test('V80/U4-C1: D2 — no thumb promise → text-only flow', async () => {
    const { sock, calls } = mockSock();
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u4-chat@test', { title: 'Banjaara' });
    assert.ok(tracker, 'helper exists');
    const sent = await tracker.start('search');
    assert.ok(sent && sent.key, 'text status starts');
    assert.equal(tracker.mode, 'text', 'text mode');
    assert.equal(textSends(calls).length, 1, 'one text status');
    assert.ok(textSends(calls)[0].content.text.includes('খোঁজা হচ্ছে'), 'search step text');
    assert.equal(imageSends(calls).length, 0, 'no image without metadata');
    await tracker.finish();
    assert.equal(deleteSends(calls).length, 1, 'finish deletes the text status');
});

test('V80/U4-C2: thumbFirst race win → image first, NO text status', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const { sock, calls } = mockSock();
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u4-chat@test', { title: 'Banjaara' });
    const sent = await tracker.start('search', {
        thumbFirst: { meta: FULL_META, thumbPromise: buttonEngine.fetchHdThumbnailBuffer('https://i.ytimg.com/vi/abc12345678/hqdefault.jpg') },
    });
    assert.ok(sent && sent.key, 'thumb starts');
    assert.equal(tracker.mode, 'thumb', 'thumb mode');
    assert.equal(imageSends(calls).length, 1, 'first send is the image');
    assert.equal(textSends(calls).length, 0, 'no plain-text status message at all');
    assert.ok(captionOf(imageSends(calls)[0]).includes('🔎 সোর্স যাচাই হচ্ছে'), 'search caption on the thumb');
});

test('V80/U4-C3: race loss → text first, swap to thumb when the buffer arrives', async () => {
    const { sock, calls } = mockSock();
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u4-chat@test', { title: 'Banjaara' });
    // Buffer arrives at ~1300ms — after the 1200ms race bound.
    const slowThumb = new Promise((r) => setTimeout(() => r(JPEG), 1300));
    const startedAt = Date.now();
    const sent = await tracker.start('search', { thumbFirst: { meta: FULL_META, thumbPromise: slowThumb } });
    assert.ok(sent && sent.key, 'text status starts after the race is lost');
    assert.ok(Date.now() - startedAt >= 1100, 'start waited out the race bound instead of blocking on the fetch');
    assert.equal(tracker.mode, 'text', 'text mode while the thumb is slow');
    assert.equal(textSends(calls).length, 1, 'text status sent');
    await waitFor(() => imageSends(calls).length === 1, 'thumb swap after the buffer arrives');
    assert.equal(tracker.mode, 'thumb', 'swapped to thumb');
    assert.equal(deleteSends(calls).length, 1, 'old text status deleted on swap');
    assert.ok(captionOf(imageSends(calls)[0]).includes('🔎 সোর্স যাচাই হচ্ছে'), 'thumb keeps the search step');
});

test('V80/U4-C4: attachThumb swaps mid-download, progress preserved', async () => {
    const { sock, calls } = mockSock();
    let now = 2000000;
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u4-chat@test', { title: 'Banjaara', now: () => now });
    await tracker.start('search');
    await tracker.setStep('download');
    now += 3000;
    await tracker.tick(5000000, 20000000); // 25%
    assert.equal(tracker.received, 5000000, 'progress tracked on text');
    tracker.attachThumb(FULL_META, Promise.resolve(JPEG));
    await waitFor(() => imageSends(calls).length === 1, 'thumb swap');
    assert.equal(tracker.mode, 'thumb', 'thumb mode after attach');
    assert.equal(tracker.received, 5000000, 'received bytes preserved across the swap');
    assert.equal(tracker.total, 20000000, 'total preserved across the swap');
    assert.equal(tracker.step, 'download', 'step preserved across the swap');
    assert.ok(captionOf(imageSends(calls)[0]).includes('*25%*'), 'thumb caption shows the live 25%');
    assert.equal(deleteSends(calls).length, 1, 'text status deleted on swap');
    // Later ticks keep editing the THUMB caption.
    now += 3000;
    await tracker.tick(10000000, 20000000);
    assert.ok(editSends(calls).some((c) => captionOf(c).includes('*50%*')), '50% tick edited the thumb caption');
});

test('V80/U4-C5: R1 degrade — caption edit fails → frozen thumb discarded, text takes over', async () => {
    const { sock, calls, ctl } = mockSock();
    const tracker = thumbProgress.createThumbFirstTracker(sock, 'u4-chat@test', { title: 'Banjaara' });
    await tracker.start('search', { thumbFirst: { meta: FULL_META, thumbPromise: Promise.resolve(JPEG) } });
    assert.equal(tracker.mode, 'thumb', 'starts on thumb');
    const thumbKey = tracker.key;
    assert.ok(thumbKey, 'thumb key tracked');
    // Break caption edits from now on.
    ctl.failEdits = true;
    await tracker.setStep('download'); // forced edit → fails → degrade
    await waitFor(() => tracker.mode === 'text', 'degraded back to text');
    assert.ok(deleteSends(calls).some((c) => c.content.delete && c.content.delete.id === thumbKey.id), 'frozen thumb deleted on degrade');
    assert.ok(textSends(calls).some((c) => String(c.content.text).includes('ডাউনলোড চলছে')), 'fresh text status takes over');
    // The download continues on the text tracker.
    const textKey = tracker.key;
    assert.ok(textKey, 'text key tracked after degrade');
    await tracker.setStep('upload');
    assert.ok(editSends(calls).some((c) => c.content.edit && c.content.edit.id === textKey.id && String(c.content.text).includes('হোয়াটসঅ্যাপে পাঠানো হচ্ছে')), 'upload step edited on the text status');
});

test('V80/U4-C6: finish delegates — final caption to thumb, delete to text', async () => {
    // Thumb mode: final caption edit, no delete.
    const t1 = mockSock();
    const thumb = thumbProgress.createThumbFirstTracker(t1.sock, 'u4-chat@test', { title: 'Banjaara' });
    await thumb.start('search', { thumbFirst: { meta: FULL_META, thumbPromise: Promise.resolve(JPEG) } });
    thumb.setFinalCaption(buildThumbCaption({ ...FULL_META, mode: 'final', qualityText: '🎧 MP3 • 💾 10.0 MB' }));
    await thumb.finish();
    assert.ok(editSends(t1.calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'final caption edited on the thumb');
    assert.equal(deleteSends(t1.calls).length, 0, 'thumb final card is kept');
    // Text mode: delete (final caption ignored).
    const t2 = mockSock();
    const text = thumbProgress.createThumbFirstTracker(t2.sock, 'u4-chat@test', { title: 'Banjaara' });
    await text.start('search');
    text.setFinalCaption(buildThumbCaption({ ...FULL_META, mode: 'final' }));
    await text.finish();
    assert.equal(deleteSends(t2.calls).length, 1, 'text status deleted on finish');
});

// ─────────────────────────────────────────────────────────────────────
// (d) HD thumbnail helpers (buttonEngine)
// ─────────────────────────────────────────────────────────────────────

test('V80/U4-D1: hdThumbnailUrl — hq/mq/sd/default → maxresdefault; others unchanged', () => {
    assert.equal(
        buttonEngine.hdThumbnailUrl('https://i.ytimg.com/vi/abc12345678/hqdefault.jpg'),
        'https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg',
    );
    assert.equal(
        buttonEngine.hdThumbnailUrl('https://i.ytimg.com/vi/abc12345678/mqdefault.jpg'),
        'https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg',
    );
    assert.equal(
        buttonEngine.hdThumbnailUrl('https://i.ytimg.com/vi/abc12345678/sddefault.jpg'),
        'https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg',
    );
    assert.equal(
        buttonEngine.hdThumbnailUrl('https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg'),
        'https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg',
        'already HD — unchanged',
    );
    assert.equal(
        buttonEngine.hdThumbnailUrl('https://example.com/thumb.jpg'),
        'https://example.com/thumb.jpg',
        'non-ytimg URL — unchanged',
    );
    assert.equal(buttonEngine.hdThumbnailUrl(''), '', 'empty — unchanged');
});

test('V80/U4-D2: fetchThumbnailBuffer maxBytes — >75KB accepted at 256KB, rejected at default', async () => {
    const big = fakeJpeg(100 * 1024); // 100KB — over the adReply default
    stubFetch({ 'i.ytimg.com': { body: big } });
    const url = 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg';
    assert.equal(await buttonEngine.fetchThumbnailBuffer(url), null, 'default 75KB cap still rejects 100KB (adReply contract)');
    const got = await buttonEngine.fetchThumbnailBuffer(url, { maxBytes: 256 * 1024 });
    assert.ok(Buffer.isBuffer(got) && got.length === 100 * 1024, '256KB cap accepts the HD thumb');
    assert.equal(await buttonEngine.fetchThumbnailBuffer(url, { maxBytes: 50 * 1024 }), null, 'smaller cap rejects');
});

test('V80/U4-D3: fetchHdThumbnailBuffer — HD 404 falls back to hqdefault; both fail → null', async () => {
    stubFetch({
        maxresdefault: { ok: false, status: 404 },
        hqdefault: { body: JPEG },
    });
    const got = await buttonEngine.fetchHdThumbnailBuffer('https://i.ytimg.com/vi/abc12345678/hqdefault.jpg');
    assert.ok(Buffer.isBuffer(got) && got.length === JPEG.length, 'fell back to the hqdefault buffer');
    stubFetch({ 'i.ytimg.com': { ok: false, status: 404 } });
    assert.equal(await buttonEngine.fetchHdThumbnailBuffer('https://i.ytimg.com/vi/abc12345678/hqdefault.jpg'), null, 'both fail → null');
    assert.equal(await buttonEngine.fetchHdThumbnailBuffer(''), null, 'empty URL → null');
});

// ─────────────────────────────────────────────────────────────────────
// (e) .play / .video wiring
// ─────────────────────────────────────────────────────────────────────

function makePlayStubs() {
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
    const dummyMp3 = path.join(TMP_ROOT, 'dummy.mp3');
    fs.writeFileSync(dummyMp3, Buffer.from('ID3' + 'x'.repeat(100)));
    return {
        fetchCalls, gates, gateFor,
        deps: {
            mediaResolve: {
                searchYouTube: async (query) => [{
                    url: `https://www.youtube.com/watch?v=stub-${query.length}`,
                    title: query, timestamp: '3:00', views: '1.2M', author: 'Tester',
                    thumbnail: 'https://i.ytimg.com/vi/abc12345678/hqdefault.jpg',
                }],
                normalizeSearchItem: (v) => v,
                formatResolveError: () => 'test error',
            },
            audioEngine: {
                fetchAudio: async ({ query, onProgress }) => {
                    fetchCalls.push(query);
                    await gateFor(query).promise;
                    if (typeof onProgress === 'function') onProgress(5000000, 20000000);
                    return { filePath: dummyMp3, sizeBytes: 12345678, mime: 'audio/mpeg', provider: 'Stub', title: query, cleanupFile: async () => {} };
                },
            },
        },
    };
}

test('V80/U4-E1: .play search path — text status first, swap to thumb, final card on success', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makePlayStubs();
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = playCommand(sock, 'u4-play@test', mockMessage('.play Banjaara'));
        await waitFor(() => textSends(calls).length >= 1, 'text status sent (search step)');
        assert.ok(textSends(calls)[0].content.text.includes('খোঁজা হচ্ছে'), 'search step on the text status');
        await waitFor(() => imageSends(calls).length === 1, 'thumb swap after metadata');
        assert.ok(captionOf(imageSends(calls)[0]).includes('Banjaara'), 'thumb caption carries the title');
        assert.ok(captionOf(imageSends(calls)[0]).includes('👁️ *ভিউস:* 1.2M'), 'thumb caption carries views');
        assert.equal(deleteSends(calls).length, 1, 'text status deleted on swap');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio delivered');
        // v8.0 U10 — final card is a NEW interactive card now, not a
        // caption edit (PLAY-BUTTONS-AUDIT §2: edits never carry
        // buttons). Caption TEXT unchanged — only the mechanism moved
        // (U10-A1 pins the buttons + identical text at play level).
        const cardBodies = calls
            .filter((c) => c.content && c.content.relayed)
            .map((c) => c.content.message?.viewOnceMessage?.message?.interactiveMessage?.body?.text || '');
        assert.ok(cardBodies.some((t) => t.includes('✅ ডেলিভারি সম্পন্ন')), 'final card body after delivery');
        assert.ok(cardBodies.some((t) => t.includes('🎧 MP3 • ▣ 12.3 MB')), 'final card carries MP3 + size (v8.0 U16 A5 G0: decimal — 12345678 B = 12.3 MB)');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit anymore');
        assert.equal(deleteSends(calls).length, 2, 'text status (swap) + loading thumb (before card) deleted');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U4-E2: .play D2 — no thumbnail anywhere → text-only flow, download still completes', async () => {
    stubFetch({ 'i.ytimg.com': { ok: false, status: 404 } });
    const stubs = makePlayStubs();
    stubs.deps.mediaResolve.searchYouTube = async (query) => [{
        url: `https://www.youtube.com/watch?v=stub-${query.length}`,
        title: query, timestamp: '3:00', views: '', author: 'Tester', thumbnail: '',
    }];
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = playCommand(sock, 'u4-play-notumb@test', mockMessage('.play Banjaara'));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'download started without a thumbnail');
        assert.equal(imageSends(calls).length, 0, 'no fake thumbnail invented');
        assert.ok(textSends(calls).length >= 1, 'text status ran instead');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio delivered on the text-only flow');
        assert.equal(deleteSends(calls).length, 1, 'text status cleaned up on finish');
    } finally {
        playCommand._clearTestDeps();
    }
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

test('V80/U4-E3: .video — preview metadata in hand → thumb first (race win), in-place swap on success (U11)', async () => {
    stubFetch({ 'i.ytimg.com': { body: JPEG } });
    const stubs = makeVideoStubs();
    videoCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock();
        const job = videoCommand(sock, 'u4-video@test', mockMessage('.video Banjaara'));
        await waitFor(() => imageSends(calls).length === 1, 'thumb sent first');
        assert.equal(textSends(calls).length, 0, 'no plain-text status message at all on the preview path');
        assert.ok(captionOf(imageSends(calls)[0]).includes('⚡ স্ট্রিম কানেক্ট হচ্ছে'), 'connect step on the thumb caption');
        assert.ok(captionOf(imageSends(calls)[0]).includes('👁️ *ভিউস:* 45.2M'), 'views on the thumb caption');
        stubs.gateFor('Banjaara').release();
        await job;
        // The video card goes out via sock.relayMessage (Baileys
        // interactive path) in the mock; the plain fallback uses
        // { video }. Either one proves delivery.
        // v8.0 U11 (in-place swap, Shape A) — the OLD final-caption
        // edit is gone: the progress thumb is DELETED before the video
        // card is sent, so the video lands where the card was. The
        // final caption now lives on the video card itself.
        assert.ok(
            calls.some((c) => c.content && (c.content.video || c.content.relayed)),
            'video delivered (interactive video card via relay, or plain fallback)',
        );
        assert.equal(deleteSends(calls).length, 1, 'progress thumb deleted exactly once (swap; finally is a no-op after it)');
        const deleteIdx = calls.findIndex((c) => c.content && c.content.delete);
        const videoIdx = calls.findIndex((c) => c.content && (c.content.video || c.content.relayed));
        assert.ok(deleteIdx !== -1 && videoIdx !== -1 && deleteIdx < videoIdx, 'delete happens BEFORE the video card send');
        assert.ok(!editSends(calls).some((c) => captionOf(c).includes('✅ ডেলিভারি সম্পন্ন')), 'no final caption edit anymore — the card was swapped away');
    } finally {
        videoCommand._clearTestDeps();
    }
});

test('V80/U4-E4: .video D2 — preview without thumbnail → text-only flow', async () => {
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
        const job = videoCommand(sock, 'u4-video-notumb@test', mockMessage('.video Banjaara'));
        await waitFor(() => stubs.fetchCalls.includes('Banjaara'), 'download started without a thumbnail');
        assert.equal(imageSends(calls).length, 0, 'no fake thumbnail invented');
        assert.ok(textSends(calls).length >= 1, 'text status ran instead');
        stubs.gateFor('Banjaara').release();
        await job;
        assert.ok(calls.some((c) => c.content && (c.content.video || c.content.relayed)), 'video delivered on the text-only flow');
        assert.equal(deleteSends(calls).length, 1, 'text status cleaned up on finish');
    } finally {
        videoCommand._clearTestDeps();
    }
});
