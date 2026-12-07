'use strict';
/**
 * Maya U2-F0 — composition-order (plan §3.4 (4) + U2-Q6)
 *   (a) formatter -> persona-scrub (AI-টেক্সটে) -> sanitizer
 *       -> Read More (sanitizer-এর 3500-cap-এর পরে) -> send
 *       — আসল lib/textSanitizer.js দিয়ে প্রমাণ: >3500-অক্ষরের ইনপুট
 *       sanitizer-এ ≤3500-এ কাটে, তারপর Read More বসে (আগে বসালে
 *       Read More-মার্কার/tail cap-এ কাটা পড়ত)।
 *   (b) kill-switch OFF-সমতুল্য: formatting না চাইলে formatter-আউটপুট
 *       ইনপুটের byte-identical (F1-এর flag এখনো আসেনি — pure-সমতুল্য)।
 *   (c) U2-Q6 Baileys ভার্সন-লক: lockfile pinned == expected (rc14);
 *       installed জানা গেলে সেটাও মিলতে হবে; node_modules না থাকলে
 *       installed অজানা (null) — বানানো হয় না, লক-পা-টাই সত্যের উৎস।
 *
 * Run: node tests/F0_formatter.composition.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('../lib/mayaFormatter');
const { textSanitizer } = require('../lib/textSanitizer');

test('composition-order ঘোষণা: formatter→scrub→sanitizer→Read More→send', () => {
    assert.deepEqual(f.COMPOSITION_ORDER, ['formatter', 'personaScrub', 'sanitizer', 'readMore', 'send']);
});

test('sanitizer cap: >3500-অক্ষরের ইনপুট sanitizeReply-এ ≤3500-এ কাটে', () => {
    const long = 'অ'.repeat(5000);
    const out = textSanitizer.sanitizeReply(long, {});
    assert.ok(out && typeof out.text === 'string');
    assert.ok(out.text.length <= 3500, 'sanitized দৈর্ঘ্য: ' + out.text.length);
    assert.ok(out.text.length > 3000, 'cap-এর কাছাকাছি থাকবে, পুরো মুছে যাবে না');
});

test('Read More cap-এর পরে: sanitized (≤3500) টেক্সটে Read More বসে, tail অক্ষত', () => {
    const long = 'প্রথম বাক্য। '.repeat(400); // ~5200 অক্ষর
    const formatted = f.card({ title: 'লম্বা বার্তা', rows: [long] });
    // persona-scrub ধাপ (AI-টেক্সটে) — F0-এ scrubber-এর অস্তিত্ব ধরা হয় না;
    // এখানে scrub = identity (AI-টেক্সট নয়) — ক্রমের অবস্থানটাই প্রমাণ।
    const scrubbed = formatted;
    const sanitized = textSanitizer.sanitizeReply(scrubbed, {}).text;
    assert.ok(sanitized.length <= 3500, 'Read More-এর আগে sanitizer cap: ' + sanitized.length);
    assert.equal(f.shouldReadMore(sanitized), true);
    const final = f.applyReadMore(sanitized);
    assert.ok(final.includes(f.READ_MORE), 'Read More মার্কার থাকবে');
    // Read More-মার্কার cap-এ কাটা পড়েনি: মার্কার-পরের tail-এ বাকি বাক্য আছে
    const tail = final.split(f.READ_MORE)[1];
    assert.ok(tail && tail.includes('প্রথম বাক্য'), 'tail cap-এ হারায়নি');
    const head = final.split(f.READ_MORE)[0];
    assert.ok(f.visibleLength(head) <= 1000, 'head ≤1000 visible-অক্ষর: ' + f.visibleLength(head));
});

test('Read More cap-এর আগে বসালে ভাঙত — ভুল ক্রমের প্রমাণ (negative control)', () => {
    const long = 'প্রথম বাক্য। '.repeat(400);
    const wrongOrder = textSanitizer.sanitizeReply(f.applyReadMore(long), {}).text;
    // আগে Read More বসালে sanitizer 3500-cap-এ LRM-ব্লক/tail কাটে —
    // হয় মার্কার হারায়, নয়তো tail ছোট হয়।
    const hasMarker = wrongOrder.includes(f.READ_MORE);
    const tailAfter = hasMarker ? wrongOrder.split(f.READ_MORE)[1] : '';
    assert.ok(!hasMarker || tailAfter.length < 100,
        'ভুল ক্রমে Read More টেকে না (marker=' + hasMarker + ', tail=' + tailAfter.length + ')');
});

test('kill-switch OFF-সমতুল্য: formatting না চাইলে আউটপুট byte-identical', () => {
    const plain = 'সাধারণ বার্তা — কোনো ফরম্যাটিং চাওয়া হয়নি।';
    assert.strictEqual(f.applyReadMore(plain), plain);
    assert.equal(f.shouldReadMore(plain), false);
    // plain-সারির card = সারিগুলোই (কোনো সাজসজ্জা যোগ হয় না)
    assert.strictEqual(f.card({ rows: ['এক', 'দুই'] }), 'এক\nদুই');
    assert.strictEqual(f.bullet(['এক']), '• এক'); // bullet চাইলে তবেই bullet
    // enabled=false-এও pure-ফাংশন একই আউটপুট দেয় (flag শুধু wiring-এ,
    // F1-এর কাজ — F0-এর pure-স্তরে কোনো আচরণ-পরিবর্তন নেই)
    assert.equal(f.getFormatterConfig().enabled, true);
});

test('U2-Q6 Baileys লক: lockfile pinned ভার্সন expected-এর সমান', () => {
    const v = f.checkBaileysVersion();
    assert.equal(v.expected, '7.0.0-rc14', 'formatter যে ভার্সনে বানানো');
    assert.equal(v.declared, '^v7.0.0-rc.9', 'package.json range');
    assert.equal(v.locked, '7.0.0-rc14', 'package-lock pinned ভার্সন');
    assert.equal(v.lockOk, true, 'lock মিলেছে');
    assert.equal(v.ok, true, 'লক সবুজ — লকফাইল বদলালে এই টেস্ট জোরে ব্যর্থ হবে');
});

test('U2-Q6 installed ভার্সন: জানা গেলে মিলতে হবে; না জানা গেলে অজানা', () => {
    const v = f.getBaileysVersion();
    if (v.installed === null) {
        // এই work-ডিরে node_modules নেই — installed নির্ধারণ করা যায় না।
        // এটা ব্যর্থতা নয়, তবে রিপোর্টে plainly জানাতে হবে।
        assert.equal(v.installedSource, null);
        console.log('NOTE: node_modules অনুপস্থিত — installed Baileys ভার্সন অযাচাইকৃত (lockfile rc14-ই সত্যের উৎস)।');
    } else {
        assert.equal(v.installed, v.expected,
            'installed (' + v.installed + ') != expected (' + v.expected + ')');
    }
});
