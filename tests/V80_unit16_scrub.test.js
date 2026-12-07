'use strict';
/**
 * v8.0 U16 A1.9 — yt-dlp লগ থেকে কুকি-ভ্যালু স্ক্রাব (lib/ytdlp.js).
 *
 * Live 2026-12-03 18:21: yt-dlp-র কুকি-ওয়ার্নিং লাইনে একটি লাইভ
 * সেশন-কুকির ভ্যালু Railway লগে উঠে গিয়েছিল। Railway লগ এক্সপোজার
 * সারফেস — কোনো কুকি ভ্যালু কোনো লগ লাইনে আর উঠতে পারবে না।
 *   - /cookie/i লাইন পুরো বাদ (stderrTail, mapYtDlpError) — সংখ্যা
 *     হিসেবে `+[N] cookie warning(s) suppressed` লাইন আসে।
 *   - redactForLog এখন `key=value` আকৃতির সিক্রেটও ঢাকে
 *     (cookie/session/token/secret/password/api-key/auth)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ytdlp = require('../lib/ytdlp');

const FAKE_COOKIE = 'abc123SECRETcookieValue';
const FAKE_STDERR = [
    'WARNING: Cookie "VISITOR_INFO1_LIVE" has value ' + FAKE_COOKIE + ' and is invalid',
    'ERROR: Sign in to confirm you\u2019re not a bot',
    'WARNING: another cookie line with token=xyz987',
    'ERROR: video unavailable',
].join('\n');

test('V80/U16-A1.9: splitCookieLines — কুকি-লাইন বাদ, সংখ্যা গোনা', () => {
    const { kept, dropped } = ytdlp.splitCookieLines(FAKE_STDERR);
    assert.equal(dropped, 2);
    assert.equal(kept.length, 2);
    assert.ok(kept.every((l) => !/cookie/i.test(l)));
    assert.ok(!kept.join('\n').includes(FAKE_COOKIE), 'kept-লাইনে কুকি-ভ্যালু থাকবে না');
    assert.deepEqual(ytdlp.splitCookieLines('').kept, [''], 'খালি স্ট্রিং → একটা খালি লাইন');
    assert.equal(ytdlp.splitCookieLines('').dropped, 0);
});

test('V80/U16-A1.9: stderrTail — কুকি-লাইন বাদ, আসল কারণ থাকে', () => {
    const tail = ytdlp.stderrTail(FAKE_STDERR, 3);
    assert.ok(!tail.includes(FAKE_COOKIE), 'tail-এ কুকি-ভ্যালু নয়');
    assert.ok(!tail.includes('xyz987'), 'tail-এ টোকেন-ভ্যালু নয়');
    assert.ok(tail.includes('video unavailable'), 'আসল কারণ (শেষ লাইন) থাকা উচিত');
    assert.ok(tail.includes('Sign in to confirm'), 'বট-চেক লাইন থাকা উচিত');
});

test('V80/U16-A1.9: mapYtDlpError — কুকি-লাইন স্কিপ করে প্রথম আসল লাইন', () => {
    const cookieFirst = 'WARNING: Cookie VISITOR_INFO1_LIVE value ' + FAKE_COOKIE + '\nERROR: Sign in to confirm you\u2019re not a bot';
    const msg = ytdlp.mapYtDlpError(cookieFirst, false);
    assert.equal(msg, 'YTDLP bot-check (cookies needed?)', 'কুকি-লাইন নয়, বট-চেক ম্যাপ হওয়া উচিত');
    assert.ok(!msg.includes(FAKE_COOKIE));
    // শুধু কুকি-লাইন থাকলে ফেলব্যাক 'YtDlp failed' — ভ্যালু নয়।
    assert.equal(ytdlp.mapYtDlpError('Cookie foo=' + FAKE_COOKIE, false), 'YtDlp failed');
    assert.ok(!ytdlp.mapYtDlpError('Cookie foo=' + FAKE_COOKIE, false).includes(FAKE_COOKIE));
});

test('V80/U16-A1.9: redactForLog — key=value সিক্রেট ঢাকা', () => {
    const red = ytdlp.redactForLog('session=abcdef123456 token=tok987 secret=shh api-key=ak123 password=pw9');
    assert.ok(!red.includes('abcdef123456'), 'session ভ্যালু ঢাকা উচিত');
    assert.ok(!red.includes('tok987'));
    assert.ok(!red.includes('shh'));
    assert.ok(!red.includes('ak123'));
    assert.ok(!red.includes('pw9'));
    assert.ok(red.includes('session=[redacted]'));
    assert.ok(red.includes('token=[redacted]'));
    // URL-নিয়ম অপরিবর্তিত: হোস্ট মাত্র।
    assert.equal(ytdlp.redactForLog('https://example.com/path?token=abc'), 'example.com');
});

test('V80/U16-A1.9: logFailureTail — tail + suppressed-count, ভ্যালু নয়', () => {
    const lines = [];
    const orig = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    try {
        ytdlp.logFailureTail(FAKE_STDERR);
    } finally { console.log = orig; }
    const joined = lines.join('\n');
    assert.ok(!joined.includes(FAKE_COOKIE), 'কোনো লগ লাইনে কুকি-ভ্যালু নয়');
    assert.ok(!joined.includes('xyz987'), 'কোনো লগ লাইনে টোকেন-ভ্যালু নয়');
    assert.ok(joined.includes('+2 cookie warning(s) suppressed'), 'suppressed-সংখ্যা লাইন থাকা উচিত: ' + joined);
    assert.ok(joined.includes('video unavailable'), 'tail লাইন থাকা উচিত');
});
