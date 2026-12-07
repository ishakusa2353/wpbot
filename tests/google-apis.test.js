'use strict';
/**
 * Maya Google APIs — tests/google-apis.test.js — YouTube Data API v3 +
 * Google Books API (lib/googleApis.js + .ytinfo/.ytchannel/.book +
 * .ytplaylist API-আপগ্রেড)। mock fetch/sock; কোনো লাইভ নেটওয়ার্ক নেই।
 * চাবি env থেকে (টেস্টে ফেক মান); কোটা ফাইল tmp-তে (override)।
 * node:test + node:assert/strict।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const g = require('../lib/googleApis');
const ytinfo = require('../commands/ytinfo');
const ytchannel = require('../commands/ytchannel');
const book = require('../commands/book');
const ytplaylist = require('../commands/ytplaylist');

// কোটা ফাইল — এই ফাইলের টেস্টেই সীমাবদ্ধ (real data/ ছোঁয়া নয়)।
const QUOTA_TMP = path.join(os.tmpdir(), 'maya-google-apis-test-' + process.pid + '.json');
g.setQuotaPathOverride(QUOTA_TMP);
function freshQuota() { try { fs.unlinkSync(QUOTA_TMP); } catch {} }

function makeSock() {
    const sent = [];
    const sock = {
        sent,
        sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'x' } }; }
    };
    return sock;
}
function makeMessage(text) {
    return { key: { remoteJid: '120363000000000001@g.us', participant: '8801711111111@s.whatsapp.net', fromMe: true }, message: { conversation: text } };
}
function lastText(sock) {
    const s = sock.sent[sock.sent.length - 1];
    return s ? s.content.text || '' : '';
}

// env সেভ/রিস্টোর (টেস্ট চাবি ফেক মান)।
const savedEnv = { YT: process.env.YOUTUBE_API_KEY, BK: process.env.GOOGLE_CLOUD_API_KEY };
function setKeys() {
    process.env.YOUTUBE_API_KEY = 'TEST_YT_KEY';
    process.env.GOOGLE_CLOUD_API_KEY = 'TEST_BOOKS_KEY';
}
function clearKeys() {
    delete process.env.YOUTUBE_API_KEY;
    delete process.env.GOOGLE_CLOUD_API_KEY;
}
function restoreKeys() {
    if (savedEnv.YT === undefined) delete process.env.YOUTUBE_API_KEY; else process.env.YOUTUBE_API_KEY = savedEnv.YT;
    if (savedEnv.BK === undefined) delete process.env.GOOGLE_CLOUD_API_KEY; else process.env.GOOGLE_CLOUD_API_KEY = savedEnv.BK;
}

// fetch স্টাব: URL-রাউটার (endpoint অনুযায়ী canned JSON)।
function stubFetch(routes) {
    const real = globalThis.fetch;
    globalThis.fetch = async (url) => {
        const u = String(url);
        for (const [needle, body] of routes) {
            if (u.includes(needle)) {
                return { ok: true, status: 200, json: async () => body };
            }
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    return () => { globalThis.fetch = real; };
}

const VIDEO_JSON = { items: [{ id: 'dQw4w9WgXcQ', snippet: { title: 'Test Video', channelTitle: 'Test Channel', channelId: 'UCtestchannelid000000001', publishedAt: '2023-05-01T10:00:00Z' }, contentDetails: { duration: 'PT1H2M3S' }, statistics: { viewCount: '1234567', likeCount: '45600', commentCount: '123' } }] };
const CHANNEL_JSON = { items: [{ id: 'UCtestchannelid000000001', snippet: { title: 'Test Channel', customUrl: '@testchan', description: 'desc' }, statistics: { subscriberCount: '1500', viewCount: '123456', videoCount: '42' }, contentDetails: { relatedPlaylists: { uploads: 'UUtestuploads00000001' } } }] };
const PLAYLIST_ITEMS_JSON = { pageInfo: { totalResults: 12 }, items: Array.from({ length: 5 }, (_, i) => ({ snippet: { title: 'Upload ' + (i + 1), publishedAt: '2024-01-0' + (i + 1) + 'T00:00:00Z', resourceId: { videoId: 'vid0000000' + (i + 1) } } })) };
const PLAYLIST_JSON = { items: [{ snippet: { title: 'Test Playlist' } }] };
const BOOKS_JSON = { totalItems: 2, items: [
    { volumeInfo: { title: 'Test Book One', authors: ['Author A', 'Author B'], publisher: 'Test Pub', publishedDate: '2020-05-01', pageCount: 320, averageRating: 4.5, description: 'First book description here.', previewLink: 'https://books.google.com/preview1', infoLink: 'https://books.google.com/info1' } },
    { volumeInfo: { title: 'Test Book Two', authors: ['Author C'], publisher: '', publishedDate: '2019', pageCount: 0, averageRating: null, description: '', previewLink: '', infoLink: '' } }
] };

// ── পার্সার ─────────────────────────────────────────────────────────────

test('parseVideoId: watch / youtu.be / shorts / embed / খালি ID / ভুল', () => {
    assert.equal(g.parseVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(g.parseVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(g.parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(g.parseVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(g.parseVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(g.parseVideoId('https://www.youtube.com/watch?v=short'), null);
    assert.equal(g.parseVideoId('not a link'), null);
    assert.equal(g.parseVideoId(''), null);
});

test('parseChannelInput: @handle / UC ID / লিংক / ভুল', () => {
    assert.deepEqual(g.parseChannelInput('@pm-tech01'), { type: 'handle', handle: '@pm-tech01' });
    assert.deepEqual(g.parseChannelInput('UCtestchannelid000000001'), { type: 'id', id: 'UCtestchannelid000000001' });
    assert.deepEqual(g.parseChannelInput('https://www.youtube.com/channel/UCtestchannelid000000001'), { type: 'id', id: 'UCtestchannelid000000001' });
    assert.deepEqual(g.parseChannelInput('https://www.youtube.com/@pm-tech01'), { type: 'handle', handle: '@pm-tech01' });
    assert.equal(g.parseChannelInput('https://www.youtube.com/c/legacyname'), null);
    assert.equal(g.parseChannelInput('random text'), null);
    assert.equal(g.parseChannelInput(''), null);
});

test('formatDuration: PT1H2M3S / PT5M30S / PT45S / PT0S / দিন', () => {
    assert.equal(g.formatDuration('PT1H2M3S'), '1:02:03');
    assert.equal(g.formatDuration('PT5M30S'), '5:30');
    assert.equal(g.formatDuration('PT45S'), '0:45');
    assert.equal(g.formatDuration('PT0S'), '0:00');
    assert.equal(g.formatDuration('PT2H'), '2:00:00');
    assert.equal(g.formatDuration('P1DT2H3M4S'), '26:03:04');
});

test('formatCount: 999 / 1K / 1.5K / 45.6K / 1.2M', () => {
    assert.equal(g.formatCount(999), '999');
    assert.equal(g.formatCount(1000), '1K');
    assert.equal(g.formatCount(1500), '1.5K');
    assert.equal(g.formatCount(45600), '45.6K');
    assert.equal(g.formatCount(1234567), '1.2M');
    assert.equal(g.formatCount(1000000), '1M');
    assert.equal(g.formatCount(0), '0');
});

// ── pure রেসপন্স-পার্স ─────────────────────────────────────────────────

test('parseVideoResponse: ফিল্ড + সংখ্যা + সময়কাল', () => {
    const d = g.parseVideoResponse(VIDEO_JSON);
    assert.equal(d.title, 'Test Video');
    assert.equal(d.channelTitle, 'Test Channel');
    assert.equal(d.duration, '1:02:03');
    assert.equal(d.viewCount, 1234567);
    assert.equal(d.viewCountText, '1.2M');
    assert.equal(d.likeCountText, '45.6K');
    assert.equal(g.parseVideoResponse({ items: [] }), null);
    assert.equal(g.parseVideoResponse({}), null);
});

test('parseChannelResponse + parsePlaylistItemsResponse', () => {
    const ch = g.parseChannelResponse(CHANNEL_JSON);
    assert.equal(ch.title, 'Test Channel');
    assert.equal(ch.handle, '@testchan');
    assert.equal(ch.subscriberCountText, '1.5K');
    assert.equal(ch.uploadsPlaylistId, 'UUtestuploads00000001');
    const pl = g.parsePlaylistItemsResponse(PLAYLIST_ITEMS_JSON);
    assert.equal(pl.totalResults, 12);
    assert.equal(pl.items.length, 5);
    assert.equal(pl.items[0].title, 'Upload 1');
    assert.equal(g.parseChannelResponse({ items: [] }), null);
});

test('parseBooksResponse: ৫-এর মধ্যে, লেখক/রেটিং/বছর', () => {
    const d = g.parseBooksResponse(BOOKS_JSON);
    assert.equal(d.items.length, 2);
    assert.equal(d.items[0].title, 'Test Book One');
    assert.deepEqual(d.items[0].authors, ['Author A', 'Author B']);
    assert.equal(d.items[0].year, '2020');
    assert.equal(d.items[0].averageRating, 4.5);
    assert.equal(d.items[1].averageRating, null);
    assert.equal(g.parseBooksResponse({ totalItems: 0, items: [] }).items.length, 0);
});

// ── API ফাংশন (stub fetch) ───────────────────────────────────────────

test('youtubeVideoInfo: সফল — ১ ইউনিট, ফিল্ড ঠিক', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/videos?', VIDEO_JSON]]);
    try {
        const res = await g.youtubeVideoInfo('https://youtu.be/dQw4w9WgXcQ');
        assert.equal(res.ok, true);
        assert.equal(res.data.title, 'Test Video');
        assert.equal(res.data.duration, '1:02:03');
        const q = g.loadQuota();
        assert.equal(q.youtubeUnits, 1);
    } finally { restore(); restoreKeys(); }
});

test('youtubeVideoInfo: চাবি নেই — fetch ডাকা হয় না', async () => {
    freshQuota(); clearKeys();
    let called = false;
    const real = globalThis.fetch;
    globalThis.fetch = async () => { called = true; return { ok: true, json: async () => ({}) }; };
    try {
        const res = await g.youtubeVideoInfo('dQw4w9WgXcQ');
        assert.equal(res.ok, false);
        assert.equal(res.reason, 'no-key');
        assert.equal(res.message, g.MSG_NO_YT_KEY);
        assert.equal(called, false);
    } finally { globalThis.fetch = real; restoreKeys(); }
});

test('youtubeVideoInfo: ভিডিও নেই + 403 → কোটা-বার্তা + দিনের জন্য বন্ধ', async () => {
    freshQuota(); setKeys();
    let restore = stubFetch([['/videos?', { items: [] }]]);
    try {
        const nf = await g.youtubeVideoInfo('dQw4w9WgXcQ');
        assert.equal(nf.ok, false);
        assert.equal(nf.reason, 'not-found');
    } finally { restore(); }
    freshQuota();
    const real = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: { errors: [{ reason: 'quotaExceeded' }] } }) });
    try {
        const q = await g.youtubeVideoInfo('dQw4w9WgXcQ');
        assert.equal(q.ok, false);
        assert.equal(q.reason, 'quota');
        assert.equal(g.loadQuota().youtubeUnits, g.YOUTUBE_DAILY_CAP);
    } finally { globalThis.fetch = real; restoreKeys(); }
});

test('youtubeChannelInfo: সফল — ২ ইউনিট, সর্বশেষ ৫', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/channels?', CHANNEL_JSON], ['/playlistItems?', PLAYLIST_ITEMS_JSON]]);
    try {
        const res = await g.youtubeChannelInfo('@testchan');
        assert.equal(res.ok, true);
        assert.equal(res.data.title, 'Test Channel');
        assert.equal(res.data.subscriberCountText, '1.5K');
        assert.equal(res.data.latest.length, 5);
        assert.equal(res.data.latest[0].title, 'Upload 1');
        assert.equal(g.loadQuota().youtubeUnits, 2);
    } finally { restore(); restoreKeys(); }
});

test('youtubeChannelInfo: ভুল ইনপুট — API ডাকা হয় না', async () => {
    freshQuota(); setKeys();
    const res = await g.youtubeChannelInfo('random text');
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'invalid');
    restoreKeys();
});

test('youtubePlaylistItems: শিরোনাম + আইটেম + মোট সংখ্যা', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/playlists?', PLAYLIST_JSON], ['/playlistItems?', PLAYLIST_ITEMS_JSON]]);
    try {
        const res = await g.youtubePlaylistItems('PLabc1234567890');
        assert.equal(res.ok, true);
        assert.equal(res.data.title, 'Test Playlist');
        assert.equal(res.data.totalResults, 12);
        assert.equal(res.data.items.length, 5);
        assert.equal(g.loadQuota().youtubeUnits, 2);
    } finally { restore(); restoreKeys(); }
});

test('booksSearchVolumes: সফল — ১ রিকোয়েস্ট, ২ বই', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/volumes?', BOOKS_JSON]]);
    try {
        const res = await g.booksSearchVolumes('test book');
        assert.equal(res.ok, true);
        assert.equal(res.data.items.length, 2);
        assert.equal(res.data.items[0].authors.join(', '), 'Author A, Author B');
        assert.equal(g.loadQuota().booksRequests, 1);
    } finally { restore(); restoreKeys(); }
});

test('booksSearchVolumes: চাবি নেই / বই নেই', async () => {
    freshQuota(); clearKeys();
    const nk = await g.booksSearchVolumes('x');
    assert.equal(nk.ok, false);
    assert.equal(nk.reason, 'no-key');
    assert.equal(nk.message, g.MSG_NO_BOOKS_KEY);
    setKeys();
    const restore = stubFetch([['/volumes?', { totalItems: 0, items: [] }]]);
    try {
        const nf = await g.booksSearchVolumes('zzzznothing');
        assert.equal(nf.ok, false);
        assert.equal(nf.reason, 'not-found');
    } finally { restore(); restoreKeys(); }
});

// ── কোটা গার্ড ────────────────────────────────────────────────────────

test('quota guard: ৮০% ক্যাপে থামে + তারিখ বদলে রিসেট', () => {
    freshQuota();
    const q = g.loadQuota();
    q.youtubeUnits = g.YOUTUBE_DAILY_CAP - 1;
    q.booksRequests = g.BOOKS_DAILY_CAP - 1;
    g.saveQuota(q);
    assert.equal(g.checkYoutubeBudget(1).ok, true);
    assert.equal(g.checkYoutubeBudget(1).ok, false, 'YouTube ক্যাপে থামতে হবে');
    assert.equal(g.checkBooksBudget().ok, true);
    assert.equal(g.checkBooksBudget().ok, false, 'Books ক্যাপে থামতে হবে');
    // গতকালের তারিখ → নতুন দিন, শূন্য থেকে শুরু।
    const yesterday = new Date(Date.now() - 86400000);
    const old = { date: g.dhakaDate(yesterday), youtubeUnits: g.YOUTUBE_DAILY_CAP, booksRequests: g.BOOKS_DAILY_CAP };
    g.saveQuota(old);
    const fresh = g.loadQuota();
    assert.equal(fresh.youtubeUnits, 0);
    assert.equal(fresh.booksRequests, 0);
    freshQuota();
});

// ── হ্যান্ডলার (stub sock) ────────────────────────────────────────────

test('handler .ytinfo: সফল + usage + চাবি-নেই + কোটা-শেষ', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/videos?', VIDEO_JSON]]);
    try {
        const sock = makeSock();
        await ytinfo(sock, '8801711111111@s.whatsapp.net', makeMessage('.ytinfo https://youtu.be/dQw4w9WgXcQ'), 'https://youtu.be/dQw4w9WgXcQ');
        const t = lastText(sock);
        assert.match(t, /Test Video/);
        assert.match(t, /Test Channel/);
        assert.match(t, /1:02:03/);
        assert.match(t, /✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ/); // v6.0 Unit 6 (§6) — formatter-কার্ডের ফুটার এখন brandFooter
    } finally { restore(); }
    const sock2 = makeSock();
    await ytinfo(sock2, '8801711111111@s.whatsapp.net', makeMessage('.ytinfo'), '');
    assert.match(lastText(sock2), /ব্যবহার: `.ytinfo/);
    clearKeys();
    const sock3 = makeSock();
    await ytinfo(sock3, '8801711111111@s.whatsapp.net', makeMessage('.ytinfo dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.match(lastText(sock3), /YOUTUBE_API_KEY/);
    // কোটা শেষ।
    freshQuota(); setKeys();
    const q = g.loadQuota();
    q.youtubeUnits = g.YOUTUBE_DAILY_CAP;
    g.saveQuota(q);
    const sock4 = makeSock();
    await ytinfo(sock4, '8801711111111@s.whatsapp.net', makeMessage('.ytinfo dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.match(lastText(sock4), /কোটা শেষ/);
    restoreKeys(); freshQuota();
});

test('handler .ytchannel: সফল + usage', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/channels?', CHANNEL_JSON], ['/playlistItems?', PLAYLIST_ITEMS_JSON]]);
    try {
        const sock = makeSock();
        await ytchannel(sock, '8801711111111@s.whatsapp.net', makeMessage('.ytchannel @testchan'), '@testchan');
        const t = lastText(sock);
        assert.match(t, /Test Channel/);
        assert.match(t, /1\.5K/);
        assert.match(t, /Upload 1/);
        assert.match(t, /✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ/); // v6.0 Unit 6 (§6) — formatter-কার্ডের ফুটার এখন brandFooter
    } finally { restore(); }
    const sock2 = makeSock();
    await ytchannel(sock2, '8801711111111@s.whatsapp.net', makeMessage('.ytchannel'), '');
    assert.match(lastText(sock2), /ব্যবহার: `.ytchannel/);
    restoreKeys(); freshQuota();
});

test('handler .book: সফল + usage + চাবি-নেই', async () => {
    freshQuota(); setKeys();
    const restore = stubFetch([['/volumes?', BOOKS_JSON]]);
    try {
        const sock = makeSock();
        await book(sock, '8801711111111@s.whatsapp.net', makeMessage('.book test book'), 'test book');
        const t = lastText(sock);
        assert.match(t, /Test Book One/);
        assert.match(t, /Author A, Author B/);
        assert.match(t, /preview1/);
        assert.match(t, /✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ/); // v6.0 Unit 6 (§6) — formatter-কার্ডের ফুটার এখন brandFooter
    } finally { restore(); }
    const sock2 = makeSock();
    await book(sock2, '8801711111111@s.whatsapp.net', makeMessage('.book'), '');
    assert.match(lastText(sock2), /ব্যবহার: `.book/);
    clearKeys();
    const sock3 = makeSock();
    await book(sock3, '8801711111111@s.whatsapp.net', makeMessage('.book x'), 'x');
    assert.match(lastText(sock3), /GOOGLE_CLOUD_API_KEY/);
    restoreKeys(); freshQuota();
});

test('handler .ytplaylist: API পথ (চাবি থাকলে) + ব্যর্থতায় yt-search ফলব্যাক', async () => {
    freshQuota(); setKeys();
    ytplaylist.setSearch(async () => ({ title: 'Fallback Playlist', videos: [{ title: 'FB Video', videoId: 'fb000000001' }] }));
    const restore = stubFetch([['/playlists?', PLAYLIST_JSON], ['/playlistItems?', PLAYLIST_ITEMS_JSON]]);
    try {
        const sock = makeSock();
        await ytplaylist(sock, '8801711111111@s.whatsapp.net', makeMessage('.ytplaylist PLabc1234567890'), 'PLabc1234567890');
        const t = lastText(sock);
        assert.match(t, /Test Playlist/);
        assert.match(t, /Upload 1/);
        assert.match(t, /মোট ভিডিও: 12/);
    } finally { restore(); }
    // API ৫০০ দিলে yt-search ফলব্যাকে পড়বে।
    const real = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    try {
        const sock2 = makeSock();
        await ytplaylist(sock2, '8801711111111@s.whatsapp.net', makeMessage('.ytplaylist PLabc1234567890'), 'PLabc1234567890');
        const t2 = lastText(sock2);
        assert.match(t2, /Fallback Playlist/);
        assert.match(t2, /FB Video/);
    } finally { globalThis.fetch = real; restoreKeys(); freshQuota(); }
});

test('meta: ৩ নতুন কমান্ডের meta + রেজিস্ট্রি এন্ট্রি', () => {
    assert.equal(ytinfo.meta.name, '.ytinfo');
    assert.equal(ytchannel.meta.name, '.ytchannel');
    assert.equal(book.meta.name, '.book');
    assert.equal(ytinfo.meta.category, 'search');
    assert.equal(book.meta.perm, 'any');
    const reg = require('../lib/mayaCommandRegistry');
    assert.ok(reg.FALLBACK_META.book, 'book FALLBACK_META-এ নেই');
    assert.ok(reg.FALLBACK_META.ytinfo, 'ytinfo FALLBACK_META-এ নেই');
    assert.ok(reg.FALLBACK_META.ytchannel, 'ytchannel FALLBACK_META-এ নেই');
    g.resetQuotaPathOverride();
});
