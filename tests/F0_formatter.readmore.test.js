'use strict';
/**
 * Maya U2-F0 — Read More: থ্রেশহোল্ড-সীমানা (plan §3.4 (2))
 *   999/1000/1001 visible-অক্ষর; 14/15/16 লাইন; AI-1500।
 * U2-Q3: 1000 অক্ষর / 15 লাইন (AI-উত্তরে 1500)।
 * গোনা visibleLength()-এ — markdown-marker ও invisible-অক্ষর ধরা হয় না।
 *
 * Run: node tests/F0_formatter.readmore.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('../lib/mayaFormatter');

function countReadMoreMarkers(s) {
    return s.split(f.READ_MORE).length - 1;
}

test('chars: 999 → নয়, 1000 → নয়, 1001 → হ্যাঁ', () => {
    assert.equal(f.shouldReadMore('অ'.repeat(999)), false);
    assert.equal(f.shouldReadMore('অ'.repeat(1000)), false);
    assert.equal(f.shouldReadMore('অ'.repeat(1001)), true);
    assert.equal(f.applyReadMore('অ'.repeat(1000)), 'অ'.repeat(1000));
    const cut = f.applyReadMore('অ'.repeat(1001));
    assert.equal(countReadMoreMarkers(cut), 1);
    assert.ok(cut.startsWith('অ'.repeat(1000)));
    assert.ok(cut.endsWith('অ')); // বাকি 1 অক্ষর tail-এ থাকে
});

test('chars: marker গোনায় ধরা হয় না — *…* মোড়া 1001 অক্ষরও Read More পায়', () => {
    const bolded = '*' + 'অ'.repeat(1001) + '*';
    assert.equal(f.visibleLength(bolded), 1001);
    assert.equal(f.shouldReadMore(bolded), true);
});

test('lines: 14 → নয়, 15 → নয়, 16 → হ্যাঁ', () => {
    const mk = (n) => Array.from({ length: n }, (_, i) => 'লাইন ' + (i + 1)).join('\n');
    assert.equal(f.shouldReadMore(mk(14)), false);
    assert.equal(f.shouldReadMore(mk(15)), false);
    assert.equal(f.shouldReadMore(mk(16)), true);
    assert.equal(f.applyReadMore(mk(15)), mk(15)); // byte-identical
    const cut = f.applyReadMore(mk(16));
    assert.equal(countReadMoreMarkers(cut), 1);
    assert.ok(cut.startsWith('লাইন 1\nলাইন 2'));
    assert.ok(cut.includes('লাইন 15'));
    assert.ok(cut.endsWith('লাইন 16')); // tail অক্ষত
});

test('lines: 16 লাইন কিন্তু মোট অক্ষর কম হলেও লাইন-নিয়মে কাটে', () => {
    const text = Array.from({ length: 16 }, () => 'অ').join('\n');
    assert.ok(f.visibleLength(text) < 1000);
    assert.equal(f.shouldReadMore(text), true);
});

test('AI: 1500 → নয়, 1501 → হ্যাঁ (সাধারণ পথে 1500 আগেই কাটে)', () => {
    assert.equal(f.shouldReadMore('অ'.repeat(1500), { ai: true }), false);
    assert.equal(f.shouldReadMore('অ'.repeat(1501), { ai: true }), true);
    assert.equal(f.shouldReadMore('অ'.repeat(1500)), true); // ai নয় → 1000-সীমা
    assert.equal(f.applyReadMore('অ'.repeat(1500), { ai: true }), 'অ'.repeat(1500));
    const cut = f.applyReadMore('অ'.repeat(1501), { ai: true });
    assert.equal(countReadMoreMarkers(cut), 1);
    assert.ok(cut.startsWith('অ'.repeat(1500)));
});

test('Read More মার্কার: buttonEngine-এর READ_MORE-এর সমান (LRM ×4001)', () => {
    assert.equal(f.READ_MORE.length, 4001);
    assert.ok([...f.READ_MORE].every((ch) => ch === '\u200E')); // U+200E LRM
    assert.equal(f.READ_MORE.charCodeAt(0), 0x200E);
});

test('থ্রেশহোল্ড না পেরোলে আউটপুট byte-identical (kill-switch OFF-এর সমতুল্য)', () => {
    const short = 'ছোট বার্তা — কোনো Read More নয়।';
    assert.strictEqual(f.applyReadMore(short), short);
    assert.strictEqual(f.applyReadMore('', ), '');
    assert.strictEqual(f.applyReadMore('এক লাইন', { ai: true }), 'এক লাইন');
});

test('বাক্য-থামায় কাটা: head বাক্যের শেষে নামে, tail হারায় না', () => {
    const sentence = 'প্রথম বাক্য। ';
    const text = sentence.repeat(90); // ~1080 অক্ষর
    assert.equal(f.shouldReadMore(text), true);
    const cut = f.applyReadMore(text);
    const head = cut.split(f.READ_MORE)[0];
    assert.ok(head.trimEnd().endsWith('।'), 'head বাক্যের থামায় শেষ হবে');
    const tail = cut.split(f.READ_MORE)[1];
    assert.ok(tail.includes('প্রথম বাক্য'), 'tail-এ বাকি বাক্য থাকবে');
});
