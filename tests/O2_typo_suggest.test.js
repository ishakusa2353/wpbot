'use strict';
/**
 * Shotfix O — টাইপো-সাজেশন র‍্যাঙ্কিং টেস্ট (lib/typoSuggest.js + main.js)।
 *   বাগ: `.ve 360p ...` → "তুমি কি .vv বোঝাতে চেয়েছো?" (ভুল — .ve হলো
 *   .video/.vd-এর টাইপো)। কারণ: পুরনো লুপ প্রথম distance-1 প্রার্থীতে
 *   break করত, আর পুলে .vd ছিলই না।
 *   ফিক্স: সব প্রার্থী র‍্যাঙ্ক করা হয় — সমান দূরত্বে ডাউনলোডার আগে।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { rankClosestCommand, isDownloaderCommand } = require('../lib/typoSuggest');

const POOL = [
    '.menu', '.help', '.alive', '.ping', '.play', '.pl', '.sg', '.song',
    '.video', '.vd', '.yt', '.dl', '.t', '.vv', '.vv2', '.tiktok', '.tt',
    '.facebook', '.fb', '.instagram', '.ig', '.twitter', '.spotify',
    '.mediafire', '.sticker', '.imagine', '.news', '.anime', '.ram'
];

test('O2/1: .ve → .vd (.vv নয়) — স্ক্রিনশটের বাগ', () => {
    assert.equal(rankClosestCommand('.ve', POOL), '.vd');
});

test('O2/2: ভুল-টাইপ করা ডাউনলোডার → নিজের ডাউনলোডার', () => {
    assert.equal(rankClosestCommand('.vidoe', POOL), '.video');
    assert.equal(rankClosestCommand('.tiktokk', POOL), '.tiktok');
    assert.equal(rankClosestCommand('.facbook', POOL), '.facebook');
    assert.equal(rankClosestCommand('.instagrm', POOL), '.instagram');
    assert.equal(rankClosestCommand('.spotfy', POOL), '.spotify');
    assert.equal(rankClosestCommand('.twiter', POOL), '.twitter');
    assert.equal(rankClosestCommand('.vidio', POOL), '.video');
});

test('O2/3: .ply/.sng — play/song/sgit-এর alias বা মূল নাম (দুটোই সঠিক)', () => {
    assert.ok(['.pl', '.play'].includes(rankClosestCommand('.ply', POOL)));
    assert.ok(['.sg', '.song'].includes(rankClosestCommand('.sng', POOL)));
});

test('O2/4: আসল কমান্ডে সাজেশন নেই; দূরত্ব > 2 হলে সাজেশন নেই', () => {
    assert.equal(rankClosestCommand('.vv', POOL), '');
    assert.equal(rankClosestCommand('.video', POOL), '');
    assert.equal(rankClosestCommand('.play', POOL), '');
    assert.equal(rankClosestCommand('.zzzzz', POOL), '');
    assert.equal(rankClosestCommand('.ve', []), '');
});

test('O2/5: ডাউনলোডার-সেট — .vd/.video/.play/.sg/.sgit ডাউনলোডার, .vv নয়', () => {
    assert.ok(isDownloaderCommand('.vd'));
    assert.ok(isDownloaderCommand('.video'));
    assert.ok(isDownloaderCommand('.play'));
    assert.ok(isDownloaderCommand('.sg'));
    assert.ok(isDownloaderCommand('.sgit'));
    assert.ok(!isDownloaderCommand('.vv'));
    assert.ok(!isDownloaderCommand('.vv2'));
});

// --- main.js ইন্টিগ্রেশন (আসল পুল + SHORT_CMD_ALIASES-সহ) ------------------
const main = require('../main');

test('O2/6: main.findClosestCommand(".ve") → .vd (লাইভ রাউটার পুল)', () => {
    assert.equal(main.findClosestCommand('.ve'), '.vd');
});

test('O2/7: main.findClosestCommand — অন্যান্য ভুল-টাইপ ডাউনলোডার', () => {
    assert.equal(main.findClosestCommand('.vidoe'), '.video');
    assert.equal(main.findClosestCommand('.tiktokk'), '.tiktok');
    assert.equal(main.findClosestCommand('.facbook'), '.facebook');
    assert.equal(main.findClosestCommand('.spotfy'), '.spotify');
});

test('O2/8: main.findClosestCommand — আসল কমান্ডে সাজেশন নেই', () => {
    assert.equal(main.findClosestCommand('.vv'), '');
    assert.equal(main.findClosestCommand('.video'), '');
    assert.equal(main.findClosestCommand('.play'), '');
});
