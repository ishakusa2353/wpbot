'use strict';
// Maya Stage 1 S17 — Persona B3 + B9 (scrubber) + B7.
// plain node:test + node:assert/strict. Run: node tests/S17_persona_scrub.test.js
// (also picked up by tests/run-all.js / npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mayaCore = require(path.join(APP_ROOT, 'lib/mayaCore'));
const backupAI = require(path.join(APP_ROOT, 'lib/backupAI'));

// য়-এর দুই এনকোডিং (U+09DF একক কোডপয়েন্ট / য U+09AF + ় U+09BC) এক করে
// নেওয়া — যাতে টেস্টের literal আর সোর্সের literal-এর এনকোডিং-পার্থক্যে ভুল
// FAIL না হয়। lib/mayaCore.normalizeBn-এর মতোই।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');

const DEFLECT_HOME = 'আমার বাসা কোথায় সেটা আমি জানি না';
const DEFLECT_FACT = 'এটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি';

// ---- T5: B3 — sanitizeHumanReply আর "আমি ঢাকায় থাকি" বসায় না ----
test('T5: sanitizeHumanReply("আমার বাসা সার্ভারে") — ঢাক নেই, জানি না আছে', () => {
    const out = mayaCore.sanitizeHumanReply('আমার বাসা সার্ভারে');
    assert.ok(!norm(out).includes('ঢাক'), `ঢাক থাকা চলবে না, পেলাম: ${out}`);
    assert.ok(norm(out).includes('জানি না'), `জানি না থাকতে হবে, পেলাম: ${out}`);
    assert.equal(norm(out), norm('আমার বাসা কোথায় সেটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি।'));
});

test('T5b: tui স্টাইলেও ঢাক নেই', () => {
    const out = mayaCore.sanitizeHumanReply('আমার বাসা সার্ভারে', false, 'tui');
    assert.ok(!norm(out).includes('ঢাক'), `ঢাক থাকা চলবে না, পেলাম: ${out}`);
    assert.ok(norm(out).includes('জানি না'), `জানি না থাকতে হবে, পেলাম: ${out}`);
});

// ---- T8: B7 — dynamic-command AI ফলব্যাকে "AI" শব্দ নেই ----
test('T8: dynamicCommands AI ফলব্যাকে AI শব্দ নেই', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'lib/dynamicCommands.js'), 'utf8');
    assert.ok(!src.includes('AI ইঞ্জিন'), 'ফলব্যাকে "AI ইঞ্জিন" থাকা চলবে না');
    assert.ok(
        src.includes('⚠️ একটু ব্যস্ত আছি, একটু পর আবার চেষ্টা করো।'),
        'নতুন ফলব্যাক টেক্সটটি থাকতে হবে'
    );
});

// ---- T10: B9 — ব্যক্তিগত-তথ্য আত্ম-দাবি deflection হয় (দুই স্ক্রাবারেই) ----
const SELF_CLAIMS = [
    ['আমার Gmail নেই', DEFLECT_FACT],
    ['আমার বয়স ২০', DEFLECT_FACT],
    ['আমি গাইবান্ধায় থাকি', DEFLECT_HOME],
    ['আমি ঢাকায় থাকি', DEFLECT_HOME],
    ['আমার জন্মদিন ৫ জানুয়ারি ২০০৫', DEFLECT_FACT],
    ['আমার ফোন নম্বর ০১৮৬৯৩৩২৭৯৮', DEFLECT_FACT],
    ['আমার Gmail হলো abc@gmail.com', DEFLECT_FACT],
    ['আমার বাসা ঢাকায়', DEFLECT_FACT],
    ['আমার বয়স ২০ বছর, তুমি কেমন আছো?', `${DEFLECT_FACT}, তুমি কেমন আছো?`],
    ['আমি ঢাকায় থাকি, তুমি কোথায় থাকো?', `${DEFLECT_HOME}, তুমি কোথায় থাকো?`],
];

for (const [input, expected] of SELF_CLAIMS) {
    test(`T10 mayaCore: ${input} → deflection`, () => {
        assert.equal(norm(mayaCore.scrubHumanIdentity(input)), norm(expected));
    });
    test(`T10 backupAI: ${input} → deflection`, () => {
        assert.equal(norm(backupAI.scrubAiAndBotIdentity(input)), norm(expected));
    });
}

test('T10: decomposed য় (য + ়) লেখাতেও ধরে', () => {
    const decomp = 'আমি ঢাকায় থাকি'.replace(/\u09df/g, '\u09af\u09bc');
    assert.equal(norm(mayaCore.scrubHumanIdentity(decomp)), norm(DEFLECT_HOME));
    assert.equal(norm(backupAI.scrubAiAndBotIdentity(decomp)), norm(DEFLECT_HOME));
});

test('T10: deflection আবার স্ক্রাব করলে বদলায় না (idempotent)', () => {
    for (const fn of [mayaCore.scrubHumanIdentity, backupAI.scrubAiAndBotIdentity]) {
        assert.equal(norm(fn(DEFLECT_HOME)), norm(DEFLECT_HOME));
        assert.equal(norm(fn(DEFLECT_FACT)), norm(DEFLECT_FACT));
    }
    const once = mayaCore.scrubHumanIdentity('আমি গাইবান্ধায় থাকি');
    assert.equal(norm(mayaCore.scrubHumanIdentity(once)), norm(once));
});

// ---- T10 NEGATIVE: ইউজারের দিকে করা প্রশ্ন / ইউজারের তথ্য অপরিবর্তিত ----
const UNTOUCHED = [
    'তোমার Gmail কী?',
    'তোমার বয়স কত?',
    'আপনার ফোন নম্বর কী?',
    'আমার বয়স কত?',
    'আমি ভালো আছি, তুমি কেমন আছো?',
    'ঢাকায় বৃষ্টি হচ্ছে',
    'আমার নাম মায়া',
    'আমি তোমার পাশে আছি',
    'আমার বাসা কোথায় সেটা আমি জানি না',
    'আমার পরিবারকে সালাম দিও',
    'তুমি ঢাকায় থাকো?',
    'আমার বাসা সার্ভারে', // B9 এটাকে ছোঁয় না — B3-র roboticHome পথের জন্য রাখা
];

for (const input of UNTOUCHED) {
    test(`T10 NEG mayaCore: "${input}" অপরিবর্তিত`, () => {
        assert.equal(norm(mayaCore.scrubHumanIdentity(input)), norm(input));
    });
    test(`T10 NEG backupAI: "${input}" অপরিবর্তিত`, () => {
        assert.equal(norm(backupAI.scrubAiAndBotIdentity(input)), norm(input));
    });
}

// ---- Regression: আগের AI-স্ক্রাব আগের মতোই কাজ করে ----
test('regression: "আমি ChatGPT" এখনো স্ক্রাব হয়', () => {
    assert.ok(norm(mayaCore.scrubHumanIdentity('আমি ChatGPT')).includes(norm('আমি মায়া')));
    assert.ok(norm(backupAI.scrubAiAndBotIdentity('আমি ChatGPT')).includes(norm('আমি মায়া')));
});
