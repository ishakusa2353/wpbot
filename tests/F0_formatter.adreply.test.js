'use strict';
/**
 * Maya U2-F0 — adReply-ভ্যালিডেশন (plan §3.4 (3), U2-Q4 / U2-Q5)
 *   title/body সীমা, https-only, allowlist accept/reject,
 *   thumbnail magic + ≤75KB, thumbnailUrl reject।
 *
 * সব fixture স্পষ্টভাবে ভুয়া (কোনো আসল নম্বর/চাবি নয়); thumbnail
 * শুধু magic-byte হেডার + শূন্য-বাইট — কোনো আসল ছবি নয়।
 * Run: node tests/F0_formatter.adreply.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('../lib/mayaFormatter');

function pngThumb(size) {
    const buf = Buffer.alloc(size);
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0);
    return buf;
}
function jpegThumb(size) {
    const buf = Buffer.alloc(size);
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]).copy(buf, 0);
    return buf;
}
function webpThumb(size) {
    const buf = Buffer.alloc(size);
    buf.write('RIFF', 0, 'ascii');
    buf.write('WEBP', 8, 'ascii');
    return buf;
}

const BASE = {
    title: 'মায়া — প্রিমিয়াম সহকারী',
    body: 'Prime Monir-এর অফিসিয়াল বট',
    sourceUrl: 'https://prime-web.netlify.app/'
};

test('valid: allowlist-এর প্রতিটি নিজের ডোমেইন/চ্যানেল accept', () => {
    const urls = [
        'https://prime-web.netlify.app/',
        'https://prime-monir.netlify.app/',
        'https://prime-bro.netlify.app/',
        'https://prime-tube-bd.firebaseapp.com/',
        'https://youtube.com/@pm-tech01',
        'https://t.me/Primemonir',
        'https://t.me/primemonir22'
    ];
    for (const url of urls) {
        const out = f.adReply({ ...BASE, sourceUrl: url });
        assert.ok(out, 'accept হবে: ' + url);
        assert.equal(out.contextInfo.externalAdReply.sourceUrl, url);
    }
});

test('title/body সীমা: 65/85 ছাড়ায় না — বাড়তি … দিয়ে কাটা', () => {
    const out = f.adReply({ ...BASE, title: 'অ'.repeat(100), body: 'আ'.repeat(100) });
    assert.ok(out);
    assert.equal(f.visibleLength(out.contextInfo.externalAdReply.title), 65);
    assert.equal(f.visibleLength(out.contextInfo.externalAdReply.body), 85);
    assert.ok(out.contextInfo.externalAdReply.title.endsWith('…'));
    assert.ok(out.contextInfo.externalAdReply.body.endsWith('…'));
    assert.equal(f.visibleLength(f.adReply({ ...BASE, title: 'অ'.repeat(65) }).contextInfo.externalAdReply.title), 65);
});

test('title/body খালি হলে null (কখনো খালি adReply নয়)', () => {
    assert.equal(f.adReply({ ...BASE, title: '' }), null);
    assert.equal(f.adReply({ ...BASE, body: '   ' }), null);
    assert.equal(f.adReply({ sourceUrl: 'https://prime-web.netlify.app/' }), null);
    assert.equal(f.adReply({}), null);
});

test('https-only: http ও অন্য scheme reject', () => {
    assert.equal(f.adReply({ ...BASE, sourceUrl: 'http://prime-web.netlify.app/' }), null);
    assert.equal(f.adReply({ ...BASE, sourceUrl: 'ftp://prime-web.netlify.app/' }), null);
    assert.equal(f.adReply({ ...BASE, sourceUrl: 'prime-web.netlify.app' }), null);
    assert.equal(f.adReply({ ...BASE, sourceUrl: '' }), null);
});

test('allowlist: বাইরের লিংক reject — সাবডোমেইন/lookalike-ও নয়', () => {
    const bad = [
        'https://example.com/',
        'https://evil-prime-web.netlify.app/',
        'https://prime-web.netlify.app.evil.example/',
        'https://youtube.com/@someone-else',
        'https://t.me/someone-else',
        'https://t.me/primemonir22/extra/path'
    ];
    for (const url of bad) {
        assert.equal(f.adReply({ ...BASE, sourceUrl: url }), null, 'reject হবে: ' + url);
    }
    // Media v5.0 §2 — YouTube watch-URL এখন allowlist-এ (.play/.video-র
    // আসল ট্র্যাক-লিংক): /watch?v=… accept, /@someone-else এখনো reject।
    assert.ok(f.adReply({ ...BASE, sourceUrl: 'https://youtube.com/watch?v=FAKE1234567' }), 'watch-URL accept (v5.0)');
    assert.ok(f.adReply({ ...BASE, sourceUrl: 'https://www.youtube.com/watch?v=FAKE1234567' }), 'www watch-URL accept (v5.0)');
    assert.ok(f.adReply({ ...BASE, sourceUrl: 'https://youtu.be/FAKE1234567' }), 'youtu.be accept (v5.0)');
    assert.equal(f.adReply({ ...BASE, sourceUrl: 'https://youtube.com/watchtower' }), null, 'watch-lookalike reject');
    // allowlist-পথের নিচে query থাকলেও চ্যানেল-পথ মিললে accept
    assert.ok(f.adReply({ ...BASE, sourceUrl: 'https://youtube.com/@pm-tech01?si=FAKE' }));
});

test('thumbnail: JPEG/PNG/WebP magic-valid accept; ভুল magic reject', () => {
    assert.ok(f.adReply({ ...BASE, thumbnail: pngThumb(100) }));
    assert.ok(f.adReply({ ...BASE, thumbnail: jpegThumb(100) }));
    assert.ok(f.adReply({ ...BASE, thumbnail: webpThumb(100) }));
    assert.equal(f.adReply({ ...BASE, thumbnail: Buffer.from('hello-world-fake', 'utf8') }), null);
    assert.equal(f.adReply({ ...BASE, thumbnail: Buffer.alloc(5) }), null);
    assert.equal(f.adReply({ ...BASE, thumbnail: 'not-a-buffer' }), null);
    // thumbnail না দিলেও adReply valid (thumbnail optional)
    assert.ok(f.adReply({ ...BASE }));
});

test('thumbnail: ≤75KB accept, 75KB+1 reject; ঠিক 75KB accept', () => {
    const max = 75 * 1024;
    assert.ok(f.adReply({ ...BASE, thumbnail: pngThumb(max) }));
    assert.equal(f.adReply({ ...BASE, thumbnail: pngThumb(max + 1) }), null);
    assert.equal(f.adReply({ ...BASE, thumbnail: jpegThumb(max + 1000) }), null);
});

test('thumbnailUrl FORBIDDEN: থাকলেই null — বাইরের URL কখনো নয়', () => {
    assert.equal(f.adReply({ ...BASE, thumbnailUrl: 'https://prime-web.netlify.app/thumb.jpg' }), null);
    assert.equal(f.adReply({ ...BASE, thumbnailUrl: 'https://example.com/x.jpg' }), null);
    assert.equal(f.adReply({ ...BASE, thumbnail: pngThumb(50), thumbnailUrl: 'https://prime-web.netlify.app/t.jpg' }), null);
});

test('iOS fallback (U2-Q5): title/body plain-টেক্সট — fallbackText-এ তথ্য অক্ষত', () => {
    const out = f.adReply({ ...BASE });
    assert.ok(out);
    assert.ok(out.fallbackText.includes(BASE.title));
    assert.ok(out.fallbackText.includes(BASE.body));
    assert.ok(!out.fallbackText.includes('*') && !out.fallbackText.includes('_'));
    assert.ok(!out.contextInfo.externalAdReply.title.includes('*'));
    assert.equal(out.contextInfo.externalAdReply.renderLargerThumbnail, false);
});

test('never-throw: ভুল ইনপুটে null, throw নয়', () => {
    assert.doesNotThrow(() => {
        f.adReply(null); f.adReply(42); f.adReply({ sourceUrl: 123 });
        f.adReply({ ...BASE, thumbnail: { length: 10 } });
    });
});
