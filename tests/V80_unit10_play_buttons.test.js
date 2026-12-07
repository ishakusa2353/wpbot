'use strict';
/**
 * v8.0 U10 — play-buttons + .apkgit alias + delete-retry + 428
 * send-retry + failure-URL logging (tests/V80_unit10_play_buttons.test.js).
 *
 * What this pins (PLAY-BUTTONS-AUDIT §6 + Prime's 08:33 expansion):
 *  (a) .play final card is a NEW sendInteractiveCard (never a caption
 *      edit): same HD thumb Buffer as image header, final caption text
 *      IDENTICAL to today's (only the mechanism changed), FOUR buttons
 *      (Video / Download-DOC / Voice-note-PTT / YouTube cta_url), M4
 *      tokens in the quick_reply ids, ids ≤220 chars.
 *  (b) The loading thumb is deleted BEFORE the card is sent (no double
 *      card); relay failure degrades to plain delivery — audio still sent.
 *  (c) No-thumb path still sends the card (headerImage null).
 *  (d) `.play doc M4.<token>` / `.play ptt M4.<token>` taps resolve to
 *      the real URL (doc → document send, ptt → Opus voice note).
 *  (e) 428 end-to-end: audio send dying on 'Connection Closed' is
 *      retried ONCE from disk on the live sock — delivered exactly once.
 *  (f) Swap-delete retry: a delete that throws once is retried once
 *      (text tracker + thumb tracker).
 *  (g) `.apkgit karnelsu` normalizes to `.apk karnelsu` (no 🤔).
 *  (h) YtDlp 'finished but produced no file' (audio + video) logs the
 *      REAL stderr tail.
 *  (i) FormatAPI 403: probe + download log the REAL URL as host+path
 *      (query stripped — it may carry a signed token) and the download
 *      error carries httpStatus/downloadUrl.
 *  (j) sendPlayFileWithRetry guards: success → 1 send; non-retryable →
 *      no retry; file gone → no retry; live sock appears after a wait
 *      → retried on it; same-sock retry when the original sock is alive.
 *
 * Fake/stub fixtures only — no live WhatsApp. The two M4-tap tests do
 * one real yt-search lookup each (videoId path, 6.5s cap) because the
 * URL path resolves metadata via yts; the assertion only needs the
 * canonical URL reaching fetchAudio. All JIDs are fake test domains.
 */

// Test-isolated media dir + token store (never touch the real data/).
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'v80-u10-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

const progressEngine = require('../lib/ui/progressEngine');
const { createProgressTracker, createThumbTracker } = progressEngine;
const thumbProgress = require('../lib/ui/thumbProgress');
const { buildThumbCaption } = thumbProgress;
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const mediaTokens = require('../lib/media/mediaTokens');
const ytdlp = require('../lib/ytdlp');
const mediaProviders = require('../lib/mediaProviders');
const audioEngine = require('../lib/media/audioEngine');
const main = require('../main');
const playCommand = require('../commands/play');

const THUMB = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, ...Buffer.alloc(400, 0x11)]);
const CANONICAL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

function captureConsole() {
    const lines = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    console.error = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; console.error = origErr; } };
}

// Mock sock: records every send in call order (shared `order` array
// lets tests assert delete-before-card). `fail` controls which sends
// throw: { deleteOnce, audioOnce, wsDead }.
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
            const entry = { chatId, content, opts, id };
            calls.push(entry);
            if (order) order.push({ type: 'send', entry });
            if (content && content.delete && deleteFailsLeft > 0) {
                deleteFailsLeft -= 1;
                throw new Error('delete failed once');
            }
            if ((content && (content.audio || content.document)) && audioFailsLeft > 0) {
                audioFailsLeft -= 1;
                throw new Error('Connection Closed');
            }
            return { key: { id, remoteJid: chatId, fromMe: true } };
        },
        relayMessage: async (chatId, message, opts) => {
            const entry = { chatId, content: { relayed: true, message }, opts, id: `relay-${++n}` };
            calls.push(entry);
            if (order) order.push({ type: 'relay', entry });
            return { key: { id: entry.id } };
        },
        waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' }),
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
    };
    return { sock, calls };
}

function mockMessage(text, { fromMe = false, remoteJid = 'u10-user@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, id: `u10-${Math.random().toString(36).slice(2, 8)}`, fromMe },
        message: { conversation: text },
    };
}

const dummyMp3 = path.join(TMP_ROOT, 'dummy.mp3');
fs.writeFileSync(dummyMp3, Buffer.from('ID3' + 'x'.repeat(100)));
const dummyOpus = path.join(TMP_ROOT, 'dummy.opus');
fs.writeFileSync(dummyOpus, Buffer.from('OpusHead' + 'x'.repeat(100)));

function makePlayStubs(order, { cardThrows = false, thumbThrows = false, thumbUrl = 'https://i.ytimg.com/vi/stub-6/hqdefault.jpg' } = {}) {
    const cards = [];
    const fetchCalls = [];
    const searchCalls = [];
    return {
        cards, fetchCalls, searchCalls,
        deps: {
            mediaResolve: {
                searchYouTube: async (query) => {
                    searchCalls.push(query);
                    return [{ url: `https://www.youtube.com/watch?v=stub-${query.length}`, title: query, timestamp: '3:00', views: '1', author: 'Tester', thumbnail: thumbUrl }];
                },
                normalizeSearchItem: (v) => v,
                formatResolveError: () => 'test error',
            },
            audioEngine: {
                fetchAudio: async ({ url, query }) => {
                    fetchCalls.push({ url, query });
                    return { filePath: dummyMp3, sizeBytes: 12345, mime: 'audio/mpeg', provider: 'Stub', title: query, cleanupFile: async () => {} };
                },
                toVoiceNote: async () => ({ ok: true, filePath: dummyOpus, seconds: 180, cleanupFile: async () => {} }),
            },
            buttonEngine: {
                fetchHdThumbnailBuffer: async () => {
                    if (thumbThrows) throw new Error('thumb fetch failed');
                    return THUMB;
                },
                fetchThumbnailBuffer: async () => THUMB,
                buildRichAdReply: () => ({ externalAdReply: { title: 'x' } }),
                sendInteractiveCard: async (sock, chatId, card) => {
                    if (cardThrows) throw new Error('relay failed');
                    cards.push(card);
                    if (order) order.push({ type: 'card', card });
                    return { key: { id: 'card-1' } };
                },
            },
            // 428 tests override these per-test; default: no live sock.
            getLiveSock: () => null,
            sleepMs: () => Promise.resolve(),
        },
    };
}

function expectedFinalCaption(mode = 'audio') {
    const quality = mode === 'ptt' ? 'ভয়েস নোট' : mode === 'doc' ? 'MP3 ফাইল' : 'MP3';
    const sizeText = mediaCardBuilder.sizeMbText(12345);
    return buildThumbCaption({
        title: 'Song A', channel: 'Tester', duration: '3:00', views: '1',
        mode: 'final', qualityText: `🎧 ${quality} • ▣ ${sizeText}`,
    });
}

test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// ─────────────────────────────────────────────────────────────────────
// (a/b) Final card: new interactive card, 4 buttons, delete-before-card
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-A1: .play final card is a NEW interactive card — same thumb, identical caption, 4 buttons', async () => {
    const order = [];
    const stubs = makePlayStubs(order);
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock(order);
        await playCommand(sock, 'u10-a1@test', mockMessage('.play Song A'));
        assert.equal(stubs.cards.length, 1, 'exactly one final card (no double card)');
        const card = stubs.cards[0];
        assert.equal(card.headerType, 'image', 'image header');
        assert.equal(card.headerImage, THUMB, 'header is the SAME thumb Buffer (no re-fetch)');
        assert.equal(card.body, expectedFinalCaption('audio'), 'final caption text identical to today');
        assert.ok(card.headerTitle.includes('MUSIC STUDIO'), 'header title carries MUSIC STUDIO');
        assert.equal(card.headerSubtitle, '✦ Song A', 'header subtitle is the song title');
        assert.equal(card.buttons.length, 4, 'four buttons');
        const [videoBtn, docBtn, pttBtn, ytBtn] = card.buttons;
        assert.equal(videoBtn.text, '❖ ভিডিও');
        assert.equal(docBtn.text, '▸ ডাউনলোড (DOC)');
        assert.equal(pttBtn.text, '✧ ভয়েস নোট');
        assert.equal(ytBtn.text, '➤ YouTube');
        assert.equal(ytBtn.type, 'cta_url');
        assert.equal(ytBtn.url, 'https://www.youtube.com/watch?v=stub-6', 'cta_url is the canonical watch URL');
        const tokenRe = /^M4\.[0-9a-f]{16}$/;
        for (const [btn, cmd] of [[videoBtn, '.video 360p'], [docBtn, '.play doc'], [pttBtn, '.play ptt']]) {
            assert.equal(btn.type, 'quick_reply', `${btn.text} is quick_reply`);
            assert.ok(btn.id.length <= 220, `${btn.text} id fits the 220-char cap`);
            const m = String(btn.id).match(/^(.*) (M4\.[0-9a-f]{16})$/);
            assert.ok(m, `${btn.text} id carries an M4 token: ${btn.id}`);
            assert.equal(m[1], cmd, `${btn.text} command prefix`);
            assert.ok(tokenRe.test(m[2]), 'token shape M4.<16-hex>');
        }
        // All three quick_reply buttons share ONE token, resolving to the song URL.
        const tokens = new Set(card.buttons.slice(0, 3).map((b) => b.id.split(' ').pop()));
        assert.equal(tokens.size, 1, 'one control token shared by all three buttons');
        const payload = mediaTokens.resolveToken([...tokens][0]);
        assert.equal(payload?.url, 'https://www.youtube.com/watch?v=stub-6', 'token resolves to the song URL');
        // Audio was still sent (after the card).
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio sent');
        void cap;
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

test('V80/U10-A2: loading thumb is deleted BEFORE the card is sent', async () => {
    const order = [];
    const stubs = makePlayStubs(order);
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock } = mockSock(order);
        await playCommand(sock, 'u10-a2@test', mockMessage('.play Song A'));
        assert.equal(stubs.cards.length, 1, 'one card');
        const cardIdx = order.findIndex((o) => o.type === 'card');
        const deleteIdxs = order
            .map((o, i) => ({ o, i }))
            .filter(({ o }) => o.type === 'send' && o.entry.content && o.entry.content.delete)
            .map(({ i }) => i);
        assert.ok(deleteIdxs.length >= 1, 'at least one delete happened (loading thumb cleanup)');
        assert.ok(Math.max(...deleteIdxs) < cardIdx, 'every delete lands BEFORE the card');
        const audioIdx = order.findIndex((o) => o.type === 'send' && o.entry.content && o.entry.content.audio);
        assert.ok(cardIdx < audioIdx, 'card sits above the audio (card first, audio after)');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-A3: relay failure degrades — plain delivery, audio still sent', async () => {
    const order = [];
    const stubs = makePlayStubs(order, { cardThrows: true });
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock(order);
        await playCommand(sock, 'u10-a3@test', mockMessage('.play Song A'));
        assert.equal(stubs.cards.length, 0, 'card never recorded (relay threw)');
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio still sent despite relay failure');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-A4: no-thumb path still sends the card (headerImage null)', async () => {
    const order = [];
    const stubs = makePlayStubs(order, { thumbThrows: true, thumbUrl: '' });
    playCommand._setTestDeps(stubs.deps);
    try {
        const { sock, calls } = mockSock(order);
        await playCommand(sock, 'u10-a4@test', mockMessage('.play Song A'));
        assert.equal(stubs.cards.length, 1, 'card sent even with no thumbnail anywhere');
        assert.equal(stubs.cards[0].headerImage, null, 'headerImage null — no fake thumb invented');
        assert.ok(calls.some((c) => c.content && c.content.audio), 'audio sent');
    } finally {
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (d) M4-token taps: doc + ptt resolve to the real URL
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-A5: .play doc M4.<token> tap resolves to the real URL and sends a document', async () => {
    const order = [];
    const stubs = makePlayStubs(order);
    playCommand._setTestDeps(stubs.deps);
    try {
        const token = mediaTokens.issueToken({ kind: 'audio', url: CANONICAL, title: 'Tap Song', channel: 'Tester', duration: '3:00', views: '1', thumbnail: '' });
        assert.match(token, /^M4\.[0-9a-f]{16}$/, 'issued token shape');
        const { sock, calls } = mockSock(order);
        await playCommand(sock, 'u10-a5@test', mockMessage(`.play doc ${token}`));
        assert.ok(stubs.fetchCalls.some((f) => f.url === CANONICAL), 'fetchAudio got the real canonical URL from the token');
        const doc = calls.find((c) => c.content && c.content.document);
        assert.ok(doc, 'document sent (DOC mode)');
        assert.equal(stubs.cards.length, 1, 'final card sent for the tap too');
        assert.ok(stubs.cards[0].body.includes('MP3 ফাইল'), 'final caption says MP3 file in doc mode');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-A6: .play ptt M4.<token> tap resolves to the real URL and sends a voice note', async () => {
    const order = [];
    const stubs = makePlayStubs(order);
    playCommand._setTestDeps(stubs.deps);
    try {
        const token = mediaTokens.issueToken({ kind: 'audio', url: CANONICAL, title: 'Tap Song', channel: 'Tester', duration: '3:00', views: '1', thumbnail: '' });
        const { sock, calls } = mockSock(order);
        await playCommand(sock, 'u10-a6@test', mockMessage(`.play ptt ${token}`));
        assert.ok(stubs.fetchCalls.some((f) => f.url === CANONICAL), 'fetchAudio got the real canonical URL from the token');
        const audio = calls.find((c) => c.content && c.content.audio);
        assert.ok(audio, 'audio sent (PTT mode)');
        assert.equal(audio.content.ptt, true, 'sent as a real voice note (ptt:true)');
        assert.ok(stubs.cards[0].body.includes('ভয়েস নোট'), 'final caption says voice note in ptt mode');
    } finally {
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (e) 428 end-to-end: send dies, retried once from disk on the live sock
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-A7: audio send dying on Connection Closed is retried ONCE on the live sock, delivered once', async () => {
    const order = [];
    const stubs = makePlayStubs(order);
    const liveOrder = [];
    const { sock: liveSock, calls: liveCalls } = mockSock(liveOrder);
    stubs.deps.getLiveSock = () => liveSock;
    playCommand._setTestDeps(stubs.deps);
    const cap = captureConsole();
    try {
        const { sock, calls } = mockSock(order, { audioOnce: true, wsDead: true });
        await playCommand(sock, 'u10-a7@test', mockMessage('.play Song A'));
        const origAudio = calls.filter((c) => c.content && c.content.audio);
        const liveAudio = liveCalls.filter((c) => c.content && c.content.audio);
        assert.equal(origAudio.length, 1, 'original dead sock attempted the send exactly once (and threw)');
        assert.equal(liveAudio.length, 1, 'live sock delivered the audio exactly once');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] send-retry 428')), 'retry attempt logged');
        assert.ok(cap.lines.some((l) => l.includes('[PLAY] send-retry-ok') && l.includes('live-sock')), 'retry success logged via live-sock');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (f) Swap-delete retry (text tracker + thumb tracker)
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-B1: text tracker finish() retries a delete that throws once', async () => {
    const { sock, calls } = mockSock(null, { deleteOnce: true });
    const tracker = createProgressTracker(sock, 'u10-b1@test', { title: 'x' });
    await tracker.start('search');
    const ok = await tracker.finish();
    assert.equal(ok, true, 'finish reports success after the retry');
    const deletes = calls.filter((c) => c.content && c.content.delete);
    assert.equal(deletes.length, 2, 'delete attempted exactly twice (fail once, retry once)');
});

test('V80/U10-B2: thumb tracker finish() retries a delete that throws once', async () => {
    const { sock, calls } = mockSock(null, { deleteOnce: true });
    const tracker = createThumbTracker(sock, 'u10-b2@test', { title: 'x', thumbnail: THUMB });
    await tracker.start('search');
    const ok = await tracker.finish();
    assert.equal(ok, true, 'finish reports success after the retry');
    const deletes = calls.filter((c) => c.content && c.content.delete);
    assert.equal(deletes.length, 2, 'delete attempted exactly twice (fail once, retry once)');
});

// ─────────────────────────────────────────────────────────────────────
// (g) .apkgit alias
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-C1: .apkgit normalizes to .apk git (GitHub path, no unknown-command reply)', () => {
    // v8.0 U16 .apk git LAW (T4) — `.apkgit <নাম>` ≡ `.apk git <নাম>`
    // (GitHub-মাত্র); আগের U10 আচরণ (plain `.apk` = স্টোর-পথ) বদলে
    // গেছে — ইচ্ছাকৃত পিন-পরিবর্তন, রিগ্রেশন নয়।
    const parsed = main.normalizeIncomingCommand('.apkgit karnelsu');
    assert.equal(parsed.base, '.apk', 'base is .apk');
    assert.equal(parsed.args, 'git karnelsu', 'git subcommand injected');
    assert.equal(parsed.normalized, '.apk git karnelsu', 'normalized form');
    const bare = main.normalizeIncomingCommand('.apkgit');
    assert.equal(bare.base, '.apk', 'bare .apkgit also maps');
    assert.equal(bare.args, 'git', 'bare .apkgit → bare git subcommand (USAGE path)');
});

// ─────────────────────────────────────────────────────────────────────
// (h) YtDlp no-file logs the REAL stderr tail (fake binary)
// ─────────────────────────────────────────────────────────────────────

const FAKE_NOFILE_SRC = `#!/usr/bin/env node
'use strict';
// Fake yt-dlp for V80 U10: answers --version, then exits 0 WITHOUT
// producing any file — but prints a distinctive stderr tail (the
// Ek Villain shape: "finished but produced no file").
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2026.11.23'); process.exit(0); }
console.error('ERROR: U10-PROBE-7F3A no formats found for this video id');
process.exit(0);
`;

function writeFakeYtdlp(dir) {
    const bin = path.join(dir, 'fake-ytdlp');
    fs.writeFileSync(bin, FAKE_NOFILE_SRC, { mode: 0o755 });
    try { fs.chmodSync(bin, 0o755); } catch {}
    return bin;
}

function withFakeYtdlp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v80u10-fake-'));
    const prevTmpdir = process.env.TMPDIR;
    const prevYtdlpPath = process.env.YTDLP_PATH;
    process.env.TMPDIR = dir;
    process.env.YTDLP_PATH = writeFakeYtdlp(dir);
    return {
        dir,
        restore() {
            if (prevTmpdir === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = prevTmpdir;
            if (prevYtdlpPath === undefined) delete process.env.YTDLP_PATH;
            else process.env.YTDLP_PATH = prevYtdlpPath;
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        },
    };
}

test('V80/U10-D1: YtDlp audio exit-0-no-file throws AND logs the real stderr tail', async () => {
    const fake = withFakeYtdlp();
    const cap = captureConsole();
    try {
        await assert.rejects(
            ytdlp.downloadYouTubeAudio(CANONICAL, { timeoutMs: 20000 }),
            /finished but produced no file/,
        );
        assert.ok(
            cap.lines.some((l) => l.includes('[ytdlp] fail tail:') && l.includes('U10-PROBE-7F3A')),
            `stderr tail must be in the log; got: ${cap.lines.join(' | ')}`,
        );
    } finally {
        cap.restore();
        fake.restore();
    }
});

test('V80/U10-D2: YtDlp video exit-0-no-file throws AND logs the real stderr tail', async () => {
    const fake = withFakeYtdlp();
    const cap = captureConsole();
    try {
        await assert.rejects(
            ytdlp.downloadYouTubeVideo(CANONICAL, { timeoutMs: 20000, outDir: fake.dir }),
            /finished but produced no video file/,
        );
        assert.ok(
            cap.lines.some((l) => l.includes('[ytdlp] fail tail:') && l.includes('U10-PROBE-7F3A')),
            `stderr tail must be in the log; got: ${cap.lines.join(' | ')}`,
        );
    } finally {
        cap.restore();
        fake.restore();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (i) FormatAPI 403: the REAL URL, host+path only (query stripped)
// ─────────────────────────────────────────────────────────────────────

test('V80/U10-D3: probeMediaUrl 403 logs host+path, never the query token', async () => {
    const secretUrl = 'https://cdn.example.com/files/song.mp3?token=SECRET123&exp=999';
    const calls = [];
    const fetchStub = async (url, opts) => {
        calls.push({ url, method: opts?.method });
        return { ok: false, status: 403, headers: { get: () => '' }, body: { cancel: async () => {} } };
    };
    const cap = captureConsole();
    try {
        const res = await mediaProviders.probeMediaUrl(secretUrl, { kind: 'audio', fetchImpl: fetchStub, timeoutMs: 4500 });
        assert.equal(res.ok, false, 'probe fails on 403');
        assert.equal(res.reason, 'HTTP 403', 'reason carries the status');
        assert.equal(res.url, 'cdn.example.com/files/song.mp3', 'result carries host+path only');
        const line = cap.lines.find((l) => l.includes('[MEDIA] probe HTTP 403'));
        assert.ok(line, `probe 403 log line must exist; got: ${cap.lines.join(' | ')}`);
        assert.ok(line.includes('cdn.example.com/files/song.mp3'), 'log line has the real host+path');
        assert.ok(!cap.lines.some((l) => l.includes('SECRET123')), 'query token never reaches the log');
    } finally {
        cap.restore();
    }
});

test('V80/U10-D4: downloadAudioToDisk 403 logs host+path and attaches httpStatus/downloadUrl', async () => {
    const secretUrl = 'https://files.example.com/a/song.mp3?sig=SECRET999&exp=1';
    const axiosErr = new Error('Request failed with status code 403');
    axiosErr.code = 'ERR_BAD_REQUEST';
    axiosErr.response = { status: 403 };
    const httpGet = async () => { throw axiosErr; };
    const cap = captureConsole();
    try {
        await assert.rejects(
            audioEngine.downloadAudioToDisk(secretUrl, { httpGet, timeoutMs: 5000 }),
            (err) => {
                assert.equal(err.httpStatus, 403, 'error carries the HTTP status');
                assert.equal(err.downloadUrl, 'files.example.com/a/song.mp3', 'error carries host+path only');
                return true;
            },
        );
        const line = cap.lines.find((l) => l.includes('[MEDIA] download HTTP 403'));
        assert.ok(line, `download 403 log line must exist; got: ${cap.lines.join(' | ')}`);
        assert.ok(line.includes('files.example.com/a/song.mp3'), 'log line has the real host+path');
        assert.ok(!cap.lines.some((l) => l.includes('SECRET999')), 'query token never reaches the log');
    } finally {
        cap.restore();
    }
});

// ─────────────────────────────────────────────────────────────────────
// (j) sendPlayFileWithRetry guards (direct unit tests)
// ─────────────────────────────────────────────────────────────────────

function retrySock(failures = {}) {
    // failures: { times: N, message } — first N sends throw, then succeed.
    const calls = [];
    let n = 0;
    let left = failures.times || 0;
    const sock = {
        user: { id: '1234567890@s.whatsapp.net' },
        ws: { readyState: failures.wsDead ? 3 : 1 },
        sendMessage: async (chatId, content, opts) => {
            const id = `retry-${++n}`;
            calls.push({ chatId, content, opts, id });
            if (left > 0) {
                left -= 1;
                throw new Error(failures.message || 'Connection Closed');
            }
            return { key: { id, remoteJid: chatId } };
        },
    };
    return { sock, calls };
}

const RETRY_PAYLOAD = { audio: { url: dummyMp3 }, mimetype: 'audio/mpeg', fileName: 'x.mp3' };

test('V80/U10-E1: first send succeeds → exactly one send, no retry', async () => {
    const { sock, calls } = retrySock();
    playCommand._setTestDeps({ getLiveSock: () => null, sleepMs: () => Promise.resolve() });
    try {
        const sent = await playCommand.sendPlayFileWithRetry(sock, 'u10-e1@test', RETRY_PAYLOAD, {}, { sendPath: dummyMp3, kind: 'audio', provider: 'Stub' });
        assert.ok(sent?.key?.id, 'message id returned');
        assert.equal(calls.length, 1, 'exactly one send');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-E2: Connection Closed + live sock appears → retried once on the live sock', async () => {
    const { sock, calls } = retrySock({ times: 1, message: 'Connection Closed', wsDead: true });
    const live = retrySock();
    playCommand._setTestDeps({ getLiveSock: () => live.sock, sleepMs: () => Promise.resolve() });
    try {
        const sent = await playCommand.sendPlayFileWithRetry(sock, 'u10-e2@test', RETRY_PAYLOAD, {}, { sendPath: dummyMp3, kind: 'audio', provider: 'Stub' });
        assert.ok(sent?.key?.id, 'retry delivered');
        assert.equal(calls.length, 1, 'original sock tried once');
        assert.equal(live.calls.length, 1, 'live sock sent exactly once');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-E3: non-retryable error → throws, no retry', async () => {
    const { sock, calls } = retrySock({ times: 5, message: 'Something broke' });
    playCommand._setTestDeps({ getLiveSock: () => null, sleepMs: () => Promise.resolve() });
    try {
        await assert.rejects(
            playCommand.sendPlayFileWithRetry(sock, 'u10-e3@test', RETRY_PAYLOAD, {}, { sendPath: dummyMp3, kind: 'audio', provider: 'Stub' }),
            /Something broke/,
        );
        assert.equal(calls.length, 1, 'no retry on a non-retryable error');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-E4: file gone from disk → no retry', async () => {
    const { sock, calls } = retrySock({ times: 5, message: 'Connection Closed', wsDead: true });
    playCommand._setTestDeps({ getLiveSock: () => null, sleepMs: () => Promise.resolve() });
    const cap = captureConsole();
    try {
        await assert.rejects(
            playCommand.sendPlayFileWithRetry(sock, 'u10-e4@test', RETRY_PAYLOAD, {}, { sendPath: path.join(TMP_ROOT, 'gone.mp3'), kind: 'audio', provider: 'Stub' }),
            /Connection Closed/,
        );
        assert.equal(calls.length, 1, 'no retry when the file is gone');
        assert.ok(cap.lines.some((l) => l.includes('send-retry skipped') && l.includes('file-gone')), 'skip logged');
    } finally {
        cap.restore();
        playCommand._clearTestDeps();
    }
});

test('V80/U10-E5: live sock appears after a wait → retried on it (poll loop)', async () => {
    const { sock, calls } = retrySock({ times: 1, message: '428 Stream Errored', wsDead: true });
    const live = retrySock();
    let polls = 0;
    playCommand._setTestDeps({
        getLiveSock: () => {
            polls += 1;
            return polls >= 3 ? live.sock : null;
        },
        sleepMs: () => Promise.resolve(),
    });
    try {
        const sent = await playCommand.sendPlayFileWithRetry(sock, 'u10-e5@test', RETRY_PAYLOAD, {}, { sendPath: dummyMp3, kind: 'audio', provider: 'Stub' });
        assert.ok(sent?.key?.id, 'retry delivered after the wait');
        assert.ok(polls >= 3, 'waited through the dead polls');
        assert.equal(live.calls.length, 1, 'live sock sent exactly once');
        assert.equal(calls.length, 1, 'original sock tried once');
    } finally {
        playCommand._clearTestDeps();
    }
});

test('V80/U10-E6: original sock still open + no live sock → same-sock retry', async () => {
    const { sock, calls } = retrySock({ times: 1, message: 'socket hang up' });
    playCommand._setTestDeps({ getLiveSock: () => null, sleepMs: () => Promise.resolve() });
    try {
        const sent = await playCommand.sendPlayFileWithRetry(sock, 'u10-e6@test', RETRY_PAYLOAD, {}, { sendPath: dummyMp3, kind: 'audio', provider: 'Stub' });
        assert.ok(sent?.key?.id, 'same-sock retry delivered');
        assert.equal(calls.length, 2, 'exactly two sends on the same sock (fail + retry)');
    } finally {
        playCommand._clearTestDeps();
    }
});
